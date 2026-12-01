import { UndirectedGraph } from 'graphology';
import type { ConceptMapGraph } from '../concepts/map/graph';
import { EXAMPLE_CONCEPTS, EXAMPLE_ID_PREFIX } from './examples';

// Static positions leave room for all three labels, including the longer Operational Transform.
const EXAMPLE_POINTS = [
  { x: 0, y: 0, size: 16, community: 0 },
  { x: 0.8, y: 0.7, size: 11, community: 0 },
  { x: -0.9, y: -0.55, size: 8, community: 1 },
] as const;

/** Build renderer data only; the examples never become Concept or Edge rows. */
export function buildExampleConceptMap(): ConceptMapGraph {
  const graph: ConceptMapGraph = new UndirectedGraph({ allowSelfLoops: false });
  for (const [index, { id, name, strength }] of EXAMPLE_CONCEPTS.entries()) {
    graph.addNode(id, { ...EXAMPLE_POINTS[index]!, label: name, firstSeen: 0, strength });
  }
  for (const { id, links } of EXAMPLE_CONCEPTS) {
    for (const { to } of links) graph.addEdgeWithKey(`${id}:${to.slice(EXAMPLE_ID_PREFIX.length)}`, id, to, { weight: 1 });
  }
  return graph;
}
