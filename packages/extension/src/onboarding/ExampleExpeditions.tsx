import { Card } from '@astryxdesign/core/Card';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';
import { VStack } from '@astryxdesign/core/VStack';
import type { ReactNode } from 'react';
import { EXAMPLE_EXPEDITIONS, EXAMPLE_THREAD, EXAMPLE_TRAIL } from './examples';

/** A card that looks like the real one but is plain text: no link, no menu, no drag, not selectable. */
function ExampleCard({ tour, children }: { tour?: string; children: ReactNode }) {
  return (
    <VStack as="article" data-tour={tour} data-example="" className="min-w-0">
      <Card padding={4}>
        <VStack gap={2}>
          <HStack><Token label="Example" size="sm" color="blue" /></HStack>
          {children}
        </VStack>
      </Card>
    </VStack>
  );
}

/**
 * Sample Expeditions, a Thread and a Trail for an empty Expeditions page while its tour runs. They live in memory only:
 * nothing here reads or writes the database, so the Example cards can never reach search, Ask, the digest, the vault
 * export, a model call, Sent-to-model or Forget.
 */
export function ExampleExpeditions() {
  const learning = EXAMPLE_EXPEDITIONS.filter(({ kind }) => kind === 'learning');
  const nonLearning = EXAMPLE_EXPEDITIONS.filter(({ kind }) => kind === 'non_learning');
  return (
    <VStack as="section" aria-label="Example Expeditions" gap={4}>
      <Heading level={2}>Example: Browse by date</Heading>
      <Text type="supporting">Sample content for the tour. It is never saved and disappears when the tour ends.</Text>
      <Heading level={3}>Today</Heading>
      <Grid columns={2} gap={4}>
        {learning.map((expedition, index) => (
          <ExampleCard key={expedition.id} tour={index === 0 ? 'expedition-card' : undefined}>
            <HStack gap={2} justify="between" wrap="wrap">
              <Text type="supporting">{expedition.date}</Text>
              <Text type="label">Learning</Text>
            </HStack>
            <Heading level={4} maxLines={2}>{expedition.title}</Heading>
            <Text type="supporting" maxLines={2}>{expedition.drivingQuestion}</Text>
            {expedition.myNotes ? <Text type="label" color="accent">My notes</Text> : <Text type="supporting">No notes yet</Text>}
          </ExampleCard>
        ))}
        <ExampleCard tour="thread-card">
          <HStack gap={2} justify="between" wrap="wrap">
            <Text type="label">Thread</Text>
            <Text type="supporting">{EXAMPLE_THREAD.sessions} sessions</Text>
          </HStack>
          <Heading level={4}>{EXAMPLE_THREAD.title}</Heading>
          <Text type="supporting" maxLines={2}>{EXAMPLE_THREAD.question}</Text>
          <Text type="supporting">Last active {EXAMPLE_THREAD.lastActive}</Text>
        </ExampleCard>
        <ExampleCard>
          <Text type="label">Trail</Text>
          <VStack as="ul" gap={1} className="m-0 list-none p-0">
            {EXAMPLE_TRAIL.map(({ id, parentId, label, detail }) => (
              <VStack as="li" key={id} gap={0} paddingInlineStart={parentId ? 4 : 0}>
                <Text maxLines={1}>{label}</Text>
                <Text type="supporting">{detail}</Text>
              </VStack>
            ))}
          </VStack>
        </ExampleCard>
      </Grid>
      <VStack data-tour="non-learning">
        <Collapsible defaultIsOpen={false} trigger={<Heading level={4}>Example: Non-learning ({nonLearning.length})</Heading>}>
          <VStack paddingBlockStart={2}>
            {nonLearning.map((expedition) => (
              <ExampleCard key={expedition.id}>
                <Text type="supporting">{expedition.date}</Text>
                <Heading level={4} maxLines={2}>{expedition.title}</Heading>
                <Text type="label">Non-learning</Text>
              </ExampleCard>
            ))}
          </VStack>
        </Collapsible>
      </VStack>
    </VStack>
  );
}
