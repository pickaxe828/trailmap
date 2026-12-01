import type { TrailmapDb } from '../db/db';
import { enqueueJob, jobId, JOB_PRIORITY } from '../jobs/queue';
import type { RecordingSettings } from '../privacy/policy';
import { learningInputTables, readRelabelInput, readSummaryInput } from './input';
import { DAY_MS, learningState, RELABEL_WINDOW_MS } from './state';

export type LearningJob = 'learning_preferences' | 'learning_relabels';
export const attemptField = (kind: LearningJob) => kind === 'learning_preferences' ? 'lastSummaryAttempt' : 'lastRelabelAttempt';
export const learningJobTables = (db: TrailmapDb) => [...learningInputTables(db), db.jobs];
export const turnDue = (at: number, previous: number | undefined) => previous === undefined || at >= previous + DAY_MS;

/** One fixed queued slot per task. The durable attempt clock, not the alarm, is the daily limit. */
async function enqueueLearningJob(db: TrailmapDb, kind: LearningJob, at: number) {
  const id = jobId(kind, 'daily');
  const job = await db.jobs.get(id);
  if (job?.status === 'pending' || job?.status === 'leased') return;
  if (job) await db.jobs.delete(id);
  await enqueueJob(db, { kind, key: 'daily', priority: JOB_PRIORITY.organisingPreferences, payload: {} }, at);
}

/** Also called at summary commit so the two calls can run on the same wake. */
export async function scheduleRelabels(db: TrailmapDb, settings: RecordingSettings, at: number) {
  const state = await learningState(db);
  if (turnDue(at, state.lastRelabelAttempt) && await readRelabelInput(db, settings, state, at)) {
    await enqueueLearningJob(db, 'learning_relabels', at);
  }
}

export async function scheduleLearningPreferences(db: TrailmapDb, settings: RecordingSettings, at: number) {
  await db.transaction('rw', learningJobTables(db), async () => {
    await db.relabelSuggestions.where('endedAt').below(at - RELABEL_WINDOW_MS).delete();
    const state = await learningState(db);
    if (settings.paused || !state.enabled) return;
    if (turnDue(at, state.lastSummaryAttempt) && await readSummaryInput(db, settings, state, at)) {
      await enqueueLearningJob(db, 'learning_preferences', at);
    } else await scheduleRelabels(db, settings, at);
  });
}