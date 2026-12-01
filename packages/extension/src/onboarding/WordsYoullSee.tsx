import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { TERM_INTROS } from './tours';

/** The last setup step: short introductions to the words you’ll see as you browse. */
export function WordsYoullSee() {
  return (
    <Card padding={4}>
      <VStack as="section" aria-labelledby="words-youll-see" gap={2}>
        <Heading level={2} id="words-youll-see">Words you’ll see</Heading>
        <VStack as="ul" gap={2} className="m-0 list-none p-0">
          {Object.entries(TERM_INTROS).map(([word, intro]) => (
            <VStack as="li" key={word} gap={0}>
              <Text type="label">{word}</Text>
              <Text type="supporting">{intro}</Text>
            </VStack>
          ))}
        </VStack>
        <Text type="supporting">Each page also has a short tour the first time you open it.</Text>
      </VStack>
    </Card>
  );
}
