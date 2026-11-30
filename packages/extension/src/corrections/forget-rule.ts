import type { Table } from 'dexie';
import type { TrailmapDb } from '../db/db';
import type { ForgetImpact } from './forget-impact';
import type { ForgetIntent, ForgetOptions } from './forget-intent';

export type ForgetCounts = {
  pages: number;
  highlights: number;
  notes: number;
  jobs: number;
  auditRows: number;
  edges: number;
  concepts: number;
  digests: number;
  reviewCards: number;
  reviewLogs: number;
};

export type ForgetRule = {
  tables: (db: TrailmapDb) => readonly Table[];
  apply: (db: TrailmapDb, impact: ForgetImpact, context: ForgetOptions & { intent: ForgetIntent; counts: ForgetCounts }) => Promise<void>;
};
