import { expect, test } from 'bun:test';
import { CompanionClient } from '../companion/client';
import { FakeConnection, FakeScheduler } from '../companion/testing';
import { openTrailmapDb, type TrailmapDb } from '../db/db';
import { JobQueue } from '../jobs/queue';
import { discardJobs } from '../jobs/testing';
import { modelDispatcher } from './dispatch';
import { interactiveModelCall, queuedModelCall } from './guarded-model-call';

const NOW = 100;
const route = { provider: 'chatgpt' } as const;
const model = { task: 'notes_enrichment', instructions: 'Summarize the note.', schema: {}, schemaName: 'test' };

/** The fake host does not send to the model unless the real dispatch code acknowledges the attempt. */
class ModelHost extends FakeConnection {
  readonly completion = Promise.withResolvers<Record<string, unknown>>();
  readonly ack = Promise.withResolvers<Record<string, unknown>>();
  readonly dispatchId = crypto.randomUUID();

  override send(message: unknown) {
    super.send(message);
    const entry = this.sent.at(-1)!;
    if (entry.type === 'llm.complete') this.completion.resolve(entry);
    if (entry.type === 'llm.dispatchAck') this.ack.resolve(entry);
  }

  async dispatch() {
    const { auditId, instructions, input } = await this.completion.promise;
    this.receive({ type: 'event', name: 'llm.dispatch', id: this.dispatchId, auditId, provider: 'ChatGPT plan', model: 'test',
      instructions, input: [{ role: 'user', content: input }] });
    const { id, allow } = await this.ack.promise;
    this.receive({ type: 'llm.dispatchAck', id });
    return allow;
  }

  async finish(allow: unknown) {
    const { id } = await this.completion.promise;
    this.receive(allow ? { type: 'llm.complete', id, output: 'derived result' }
      : { type: 'error', id, code: 'dispatch_cancelled', message: 'Refused' });
  }
}

async function withCall(run: (db: TrailmapDb, host: ModelHost, request: ReturnType<typeof modelDispatcher>) => Promise<void>) {
  const db = openTrailmapDb(`guarded-model-${crypto.randomUUID()}`);
  const host = new ModelHost();
  const client = new CompanionClient({ transport: { connect: () => host }, scheduler: new FakeScheduler() });
  client.start();
  host.receive({ type: 'companion.hello', id: host.lastId, version: 'test', modelAudit: true });
  try {
    await db.highlights.add({ id: 'source', visitId: 'visit', canonicalUrl: 'https://learn.test/a', text: 'original', at: NOW, source: 'selection' });
    await run(db, host, modelDispatcher({ getClient: () => client, readRoutes: async () => ({ notes: route, extraction: route }) }));
  } finally {
    client.stop();
    await db.delete();
  }
}

function noteReader(db: TrailmapDb, paused: () => boolean = () => false) {
  return { tables: [db.highlights], read: async () => {
    if (paused()) return;
    const note = await db.highlights.get('source');
    return note && { input: note.text, audit: { visitIds: [note.visitId] } };
  } };
}
const fingerprint = ({ input, audit }: { input: string; audit: { visitIds: string[] } }) => JSON.stringify([input, audit.visitIds]);

for (const change of ['edit', 'forget', 'pause', 'replace provenance', 'expire lease', 'replace lease'] as const) {
  for (const phase of ['before dispatch', 'after dispatch'] as const) {
    test(`${change} ${phase}: no stale result can commit`, () => withCall(async (db, host, request) => {
      let now = NOW;
      let paused = false;
      const queue = new JobQueue(db, () => now, {
        ...discardJobs,
        async notes_enrichment(job, route) {
          const result = await queuedModelCall(db, { job, route, now: () => now, request, reader: noteReader(db, () => paused), model, fingerprint });
          if (result.status === 'retry') return result.retry;
          if (result.status === 'skipped') return 'discard';
          return result.commit(async () => { await db.highlights.add({ id: 'derived', visitId: 'visit', canonicalUrl: 'https://learn.test/a', text: String(result.output), at: NOW, source: 'selection' }); }, 'discard');
        },
      }); // The reader's table is included in the queue's result transaction automatically.
      await db.jobs.add({ id: 'j', key: 'key', kind: 'notes_enrichment', payload: { expeditionId: 'e' }, priority: 1,
        status: 'pending', createdAt: NOW, availableAt: NOW, failures: 0 });
      const running = queue.runNext();
      await host.completion.promise;
      async function mutate() {
        switch (change) {
          case 'edit': await db.highlights.update('source', { text: 'edited' }); break;
          case 'forget': await db.highlights.delete('source'); break;
          case 'pause': paused = true; break;
          case 'replace provenance': await db.highlights.update('source', { visitId: 'other' }); break;
          case 'expire lease': now += 10 * 60_000; break;
          case 'replace lease': await db.jobs.update('j', { lease: { token: 'other', until: NOW + 5_000 } }); break;
        }
      }
      if (phase === 'before dispatch') await mutate();
      const allow = await host.dispatch();
      expect(allow).toBe(phase === 'after dispatch');
      if (allow) expect(await db.sentToModel.get(host.dispatchId)).toMatchObject({ outcome: 'pending', visitIds: ['visit'], jobId: 'j' });
      if (phase === 'after dispatch') await mutate();
      await host.finish(allow);
      await running;
      expect(await db.highlights.get('derived')).toBeUndefined();
      expect(await db.sentToModel.count()).toBe(allow ? 1 : 0);
      const job = await db.jobs.get('j');
      if (change.endsWith('lease')) expect(job?.status).toBe('leased');
      else if (allow) expect(job).toBeUndefined();
      else expect(job).toMatchObject({ status: 'pending', availableAt: 30_100 });
    }));
  }
}

test('an unchanged source commits with its leased job', () => withCall(async (db, host, request) => {
  const queue = new JobQueue(db, () => NOW, { ...discardJobs, async notes_enrichment(job, route) {
    const result = await queuedModelCall(db, { job, route, now: () => NOW, request, reader: noteReader(db), model, fingerprint });
    if (result.status !== 'complete') return 'discard';
    return result.commit(async () => { await db.highlights.update('source', { text: String(result.output) }); });
  } });
  await db.jobs.add({ id: 'j', key: 'key', kind: 'notes_enrichment', payload: { expeditionId: 'e' }, priority: 1,
    status: 'pending', createdAt: NOW, availableAt: NOW, failures: 0 });
  const running = queue.runNext();
  const allow = await host.dispatch();
  expect(allow).toBe(true);
  await host.finish(allow);
  await running;
  expect(await db.highlights.get('source')).toMatchObject({ text: 'derived result' });
  expect(await db.jobs.get('j')).toMatchObject({ status: 'done' });
}));

test('an interactive ChatGPT request reports a hold before preparing a companion request', () => withCall(async (db, host, request) => {
  await db.queueHolds.add({ id: 'ai', reason: 'not_signed_in' });
  const result = await interactiveModelCall(db, { request, readRoute: async () => route, reader: noteReader(db), model, fingerprint });
  expect(result).toEqual({ status: 'held', reason: 'not_signed_in' });
  expect(host.sent.map(({ type }) => type)).toEqual(['companion.hello']);
}));

test('a hold added before interactive dispatch refuses the send without a lease or retry', () => withCall(async (db, host, request) => {
  const running = interactiveModelCall(db, { request, readRoute: async () => route, reader: noteReader(db), model, fingerprint });
  await host.completion.promise;
  await db.queueHolds.add({ id: 'ai', reason: 'not_signed_in' });
  const allow = await host.dispatch();
  expect(allow).toBe(false);
  await host.finish(allow);
  expect(await running).toMatchObject({ status: 'failed', error: { code: 'dispatch_cancelled' } });
  expect(await db.sentToModel.count()).toBe(0);
}));
