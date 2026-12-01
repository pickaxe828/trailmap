import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';
import { VStack } from '@astryxdesign/core/VStack';
import { useMemo } from 'react';
import { ConceptMap } from '../concepts/map/ConceptMap';
import { topConceptIds } from '../concepts/map/graph';
import { buildExampleConceptMap } from './example-concept-map';
import { EXAMPLE_CONCEPTS } from './examples';

const strengthLabel = { learned: 'Learned', studied: 'Studied', seen: 'Seen' } as const;

/**
 * Sample Concepts and the links between them for an empty Concepts page while its tour runs. Memory only: it never
 * touches the database, and nothing here can be opened, starred, dismissed or reviewed.
 */
export function ExampleConcepts() {
  const { graph, filter } = useMemo(() => {
    const graph = buildExampleConceptMap();
    return { graph, filter: { top: topConceptIds(graph), cutoff: 0, labelAll: true } };
  }, []);
  const names = new Map(EXAMPLE_CONCEPTS.map(({ id, name }) => [id, name]));
  return (
    <VStack as="section" aria-label="Example Concepts" gap={4} className="lg:grid! lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <Card padding={0} data-tour="concept-map" data-example="">
        <VStack gap={1}>
          <HStack paddingInline={4} paddingBlockStart={3} gap={2} align="center" wrap="wrap" data-tour="concept-strength">
            <Token label="Example" size="sm" color="blue" />
            <Text type="supporting">Solid: learned or studied · Faded: only seen on pages</Text>
          </HStack>
          <ConceptMap graph={graph} filter={filter} />
          <VStack as="ul" aria-label="Concepts and their connections" className="sr-only">
            {EXAMPLE_CONCEPTS.map(({ id, name, gloss, strength, links }) => (
              <VStack as="li" key={id}>
                <Text>{name} — {strengthLabel[strength]}. {gloss}</Text>
                {links.map(({ to, relation }) => <Text key={to}>{name} {relation} {names.get(to)}</Text>)}
              </VStack>
            ))}
          </VStack>
        </VStack>
      </Card>
      <VStack data-tour="concept-details" data-example="">
        <Card padding={5}>
          <VStack gap={2}>
            <HStack><Token label="Example" size="sm" color="blue" /></HStack>
            <Heading level={2}>Where did I learn this?</Heading>
            <Text type="supporting">Pick a Concept to see its evidence pages. If one is wrong, “I didn’t learn this” hides it from the map.</Text>
          </VStack>
        </Card>
      </VStack>
    </VStack>
  );
}
