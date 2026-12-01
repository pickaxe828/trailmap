import Dexie, { type Table } from 'dexie';
import { CompanionRequestError } from '../companion/client';
import type { TrailmapDb } from '../db/db';
import { ownsJobLease, type JobDisposition, type JobResult } from '../jobs/queue';
import type { Job, QueueHold } from '../jobs/types';
import { requestModel, type ModelAuditSources } from './dispatch';
import type { ModelRoute } from './settings';

export type ModelRequester = (...args: Parameters<typeof requestModel>) => Promise<{ output: unknown }>;

export type SnapshotReader<T> = {
  /** Include nested readers' tables here. `current` repeats the privacy read, not initial-only readiness checks. */
  tables: readonly Table[];
  read: (phase: 'initial' | 'current') => Promise<T>;
};

export function readSnapshot<T>(db: TrailmapDb, reader: SnapshotReader<T>): Promise<T> {
  return db.transaction('r', reader.tables, async () => await reader.read('initial'));
}

type Prepared = { input: string; audit: ModelAuditSources; localOutput?: unknown };
type Skipped = { skip: unknown };
type ReadResult = Prepared | Skipped | undefined;
type Ready<R> = Extract<R, Prepared>;
const isReady = <R extends ReadResult>(value: R): value is Ready<R> => !!value && 'input' in value;
const isSkipped = <R extends ReadResult>(value: R): value is Extract<R, Skipped> => !!value && 'skip' in value;

type ModelSpec = Omit<Parameters<ModelRequester>[1], 'input'>;

type Options<R extends ReadResult> = {
  reader: SnapshotReader<R>;
  fingerprint: (prepared: Ready<R>) => string;
  /** A task may tailor instructions to the same snapshot that supplied its input. */
  model: ModelSpec | ((prepared: Ready<R>) => ModelSpec);
  request?: ModelRequester;
};

type Admission =
  | { job: Pick<Job, 'id' | 'lease'>; route?: ModelRoute; now?: () => number }
  | { readRoute: () => Promise<ModelRoute>; checkDispatch?: () => Promise<boolean> };

async function run<R extends ReadResult>(db: TrailmapDb, options: Options<R>, admission: Admission) {
  const { reader, fingerprint, model, request = requestModel } = options;
  const prepared = await readSnapshot(db, reader);
  if (!isReady(prepared)) return { status: 'skipped', skipped: isSkipped(prepared) ? prepared : undefined } as const;
  const identity = fingerprint(prepared);
  const current = async () => {
    const latest = await reader.read('current');
    return isReady(latest) && fingerprint(latest) === identity ? latest : undefined;
  };
  const complete = (output: unknown, local = false) => ({ status: 'complete', output, prepared, current, local } as const);
  if (prepared.localOutput !== undefined) return complete(prepared.localOutput, true);

  const queued = 'job' in admission;
  const route = queued ? admission.route : await admission.readRoute();
  // JobQueue owns admission for queued calls: a due usage-limit probe may run despite a hold.
  const checksHold = !queued && route?.provider === 'chatgpt';
  const hold = () => checksHold ? db.queueHolds.get('ai') : undefined;
  const held = await hold();
  if (held) return { status: 'held', reason: held.reason } as const;
  const tables = [...new Set([...reader.tables, ...(queued ? [db.jobs] : checksHold ? [db.queueHolds] : [])])];
  try {
    const { output } = await request(db, { ...(typeof model === 'function' ? model(prepared) : model), input: prepared.input }, {
      sources: prepared.audit, jobId: queued ? admission.job.id : undefined, tables,
      // requestModel runs this inside the same transaction as the audit insert. The nested read
      // uses that snapshot (and also gives injected request adapters a transactional check).
      allow: () => db.transaction('r', tables, async () => {
        if (queued && !ownsJobLease(await db.jobs.get(admission.job.id), admission.job, (admission.now ?? Date.now)())) return false;
        return !await hold() && !!await current() && (queued || !admission.checkDispatch || await Dexie.waitFor(admission.checkDispatch()));
      }),
    }, route);
    return complete(output);
  } catch (error) {
    return { status: 'failed', error } as const;
  }
}

/** Return a deferred commit: JobQueue verifies the lease and calls it in the same write transaction that settles the job. */
export async function queuedModelCall<R extends ReadResult>(db: TrailmapDb,
  options: Options<R> & Extract<Admission, { job: unknown }>,
) {
  const result = await run(db, options, options);
  if (result.status === 'skipped') return result;
  if (result.status === 'failed') {
    if (result.error instanceof CompanionRequestError && result.error.code === 'dispatch_cancelled') {
      return { status: 'retry', retry: { retryAt: (options.now ?? Date.now)() + 30_000 } } as const;
    }
    throw result.error;
  }
  if (result.status === 'held') throw new Error('Queued model admission belongs to JobQueue');
  return {
    status: 'complete', prepared: result.prepared, output: result.output,
    commit(write: (current: Ready<R>) => Promise<JobDisposition>, stale?: JobDisposition | (() => JobDisposition | Promise<JobDisposition>)): JobResult {
      return { tables: options.reader.tables, localOnly: result.local ? true : undefined, commit: async () => {
        const latest = await result.current();
        return latest ? write(latest) : typeof stale === 'function' ? stale() : stale;
      } };
    },
  } as const;
}

/** Interactive calls have no lease. Cancellation remains a request error, not a retry. */
export async function interactiveModelCall<R extends ReadResult>(db: TrailmapDb,
  options: Options<R> & Extract<Admission, { readRoute: unknown }>,
) {
  const result = await run(db, options, options);
  if (result.status !== 'complete') return result;
  return {
    status: 'complete', prepared: result.prepared, output: result.output,
    // For batches with independent items: the writer decides freshness per item, atomically with each write.
    commitItems<T>(tables: readonly Table[], write: (prepared: Ready<R>) => Promise<T>): Promise<T> {
      return db.transaction('rw', tables, () => write(result.prepared));
    },
    // For read-only replies that must still match the source by the time they are delivered.
    async deliverIfCurrent<R>(deliver: () => R, stale: R): Promise<R> {
      return await db.transaction('r', options.reader.tables, result.current) ? deliver() : stale;
    },
  } as const;
}
