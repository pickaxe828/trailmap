import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { GLOSSARY_TERMS } from './tours';

const WORDS = ['Expedition', 'Trail', 'Thread', 'Concept', 'Concepts page'] as const;

/** The last setup step: the five words Trailmap uses most, each with its glossary definition. */
export function WordsYoullSee() {
  return (
    <Card padding={4}>
      <VStack as="section" aria-labelledby="words-youll-see" gap={2}>
        <Heading level={2} id="words-youll-see">Words you’ll see</Heading>
        <VStack as="ul" gap={2} className="m-0 list-none p-0">
          {WORDS.map((word) => (
            <VStack as="li" key={word} gap={0}>
              <Text type="label">{word}</Text>
              <Text type="supporting">{GLOSSARY_TERMS[word]}</Text>
            </VStack>
          ))}
        </VStack>
        <Text type="supporting">Each page also has a short tour the first time you open it.</Text>
      </VStack>
    </Card>
  );
}
