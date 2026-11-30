import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';
import { VStack } from '@astryxdesign/core/VStack';
import { EXAMPLE_CONCEPTS } from './examples';

const strengthLabel = { learned: 'Learned', studied: 'Studied', seen: 'Seen' } as const;

/**
 * Sample Concepts and the links between them for an empty Concepts page while its tour runs. Memory only: it never
 * touches the database, and nothing here can be opened, starred, dismissed or reviewed.
 */
export function ExampleConcepts() {
  const names = new Map(EXAMPLE_CONCEPTS.map(({ id, name }) => [id, name]));
  return (
    <VStack as="section" aria-label="Example Concepts" gap={4} className="lg:grid! lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <VStack gap={2} data-tour="concept-map">
        <Text type="supporting">Sample content for the tour. It is never saved and disappears when the tour ends.</Text>
        <Card padding={5}>
          <VStack gap={4} as="ul" className="m-0 list-none p-0" data-tour="concept-strength">
            {EXAMPLE_CONCEPTS.map(({ id, name, gloss, strength, links }) => (
              <VStack as="li" key={id} gap={1} data-example="">
                <HStack gap={2} align="center" wrap="wrap">
                  <Token label="Example" size="sm" color="blue" />
                  <Heading level={3}>{name}</Heading>
                  <Text type="label">{strengthLabel[strength]}</Text>
                </HStack>
                <Text type="supporting">{gloss}</Text>
                {links.map(({ to, relation }) => <Text key={to} type="supporting">{name} {relation} {names.get(to)}</Text>)}
              </VStack>
            ))}
          </VStack>
        </Card>
      </VStack>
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
