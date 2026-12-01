import { describe, expect, test } from 'bun:test';
import { buildExampleConceptMap } from './example-concept-map';
import { EXAMPLE_CONCEPTS, EXAMPLE_EXPEDITIONS, EXAMPLE_ID_PREFIX, EXAMPLE_THREAD, EXAMPLE_TRAIL, exampleIds } from './examples';

describe('example content', () => {
  test('every example id carries the Example prefix, which no real id has', () => {
    const real = [crypto.randomUUID(), `thread:${crypto.randomUUID()}`, 'recovered-my-notes', 'my-notes-migration:abc'];
    const ids = exampleIds();
    expect(ids.length).toBeGreaterThan(8);
    for (const id of ids) expect(id.startsWith(EXAMPLE_ID_PREFIX)).toBe(true);
    for (const id of real) expect(ids).not.toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('it tells the CRDT story: Learning and Non-learning Expeditions, a Thread, a Trail and linked Concepts', () => {
    expect(EXAMPLE_EXPEDITIONS.some(({ kind }) => kind === 'learning')).toBe(true);
    expect(EXAMPLE_EXPEDITIONS.some(({ kind }) => kind === 'non_learning')).toBe(true);
    expect(EXAMPLE_THREAD.title).toContain('CRDT');
    expect(EXAMPLE_TRAIL.length).toBeGreaterThanOrEqual(4);
    expect(EXAMPLE_CONCEPTS.map(({ name }) => name)).toEqual(expect.arrayContaining(['CRDT', 'Tombstone']));
    const conceptIds = new Set(EXAMPLE_CONCEPTS.map(({ id }) => id));
    for (const { links } of EXAMPLE_CONCEPTS) for (const link of links) expect(conceptIds.has(link.to)).toBe(true);
  });

  test('the Example map draws the CRDT links and marks Operational Transform as only seen', () => {
    const graph = buildExampleConceptMap();
    expect(graph.nodes().sort()).toEqual(['example:concept-crdt', 'example:concept-ot', 'example:concept-tombstone']);
    expect(graph.neighbors('example:concept-crdt').sort()).toEqual(['example:concept-ot', 'example:concept-tombstone']);
    expect(graph.getNodeAttributes('example:concept-ot')).toMatchObject({ label: 'Operational Transform', strength: 'seen' });
    expect(graph.edges().every((key) => key.startsWith(EXAMPLE_ID_PREFIX))).toBe(true);
  });

  test('Trail stops point at earlier stops only', () => {
    EXAMPLE_TRAIL.forEach(({ parentId }, index) => {
      if (parentId) expect(EXAMPLE_TRAIL.findIndex(({ id }) => id === parentId)).toBeLessThan(index);
    });
  });
});
