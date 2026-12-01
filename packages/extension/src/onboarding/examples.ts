/**
 * Example content for the onboarding tours (the CRDT story from PLAN §3).
 *
 * It exists only in memory while a tour runs. Nothing here is a database row or has a database type, and nothing here
 * is ever written to IndexedDB, so it cannot reach search, Ask, the digest, the vault export, a model call,
 * Sent-to-model or Forget. Its ids all start with `EXAMPLE_ID_PREFIX`, which no real id has.
 */
export const EXAMPLE_ID_PREFIX = 'example:';
const id = (name: string) => `${EXAMPLE_ID_PREFIX}${name}`;

export type ExampleExpedition = {
  id: string; title: string; drivingQuestion: string; date: string; kind: 'learning' | 'non_learning'; myNotes: boolean;
};
export type ExampleThread = { id: string; title: string; question: string; sessions: number; lastActive: string };
export type ExampleTrailStop = { id: string; parentId?: string; label: string; detail: string };
export type ExampleConcept = {
  id: string; name: string; gloss: string; strength: 'learned' | 'studied' | 'seen';
  links: { to: string; relation: string }[];
};

export const EXAMPLE_EXPEDITIONS: readonly ExampleExpedition[] = [
  { id: id('expedition-deletes'), title: 'How do CRDTs handle deletes?', drivingQuestion: 'How do CRDTs handle deletes?',
    date: 'Today', kind: 'learning', myNotes: true },
  { id: id('expedition-sync'), title: 'Why do collaborative editors need CRDTs?', drivingQuestion: 'When is a CRDT better than Operational Transform?',
    date: 'Yesterday', kind: 'learning', myNotes: false },
  { id: id('expedition-shoes'), title: 'Trail running shoes', drivingQuestion: 'Which trail running shoes are on sale?',
    date: 'Yesterday', kind: 'non_learning', myNotes: false },
];

export const EXAMPLE_THREAD: ExampleThread = {
  id: id('thread-crdts'), title: 'CRDTs', question: 'How do collaborative editors stay in sync?', sessions: 2, lastActive: 'Today',
};

export const EXAMPLE_TRAIL: readonly ExampleTrailStop[] = [
  { id: id('stop-search'), label: 'crdt delete tombstone', detail: 'Search' },
  { id: id('stop-wikipedia'), parentId: id('stop-search'), label: 'Conflict-free replicated data type', detail: 'Wikipedia · read' },
  { id: id('stop-paper'), parentId: id('stop-wikipedia'), label: 'A comprehensive study of CRDTs', detail: 'Paper · read' },
  { id: id('stop-hn'), parentId: id('stop-search'), label: 'Show HN: a CRDT library', detail: 'Hacker News · skimmed' },
];

export const EXAMPLE_CONCEPTS: readonly ExampleConcept[] = [
  { id: id('concept-crdt'), name: 'CRDT', strength: 'learned',
    gloss: 'A data structure that replicas can edit independently and merge without conflicts.',
    links: [{ to: id('concept-ot'), relation: 'is an alternative to' }] },
  { id: id('concept-tombstone'), name: 'Tombstone', strength: 'studied',
    gloss: 'A marker that stands in for a deleted item so every replica agrees it is gone.',
    links: [{ to: id('concept-crdt'), relation: 'is part of' }] },
  { id: id('concept-ot'), name: 'Operational Transform', strength: 'seen',
    gloss: 'A way to merge edits by rewriting them against each other, used by older editors.', links: [] },
];

/** Every example id, for the collision test. */
export function exampleIds(): string[] {
  return [
    ...EXAMPLE_EXPEDITIONS.map((item) => item.id), EXAMPLE_THREAD.id,
    ...EXAMPLE_TRAIL.map((item) => item.id), ...EXAMPLE_CONCEPTS.map((item) => item.id),
  ];
}
