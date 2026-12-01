import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { useState } from 'react';
import { resetTours, writeTourProgress } from './progress';

/** Settings → Tours: bring every page's tour back, including after "Skip all tours". */
export function ToursSettings() {
  const [state, setState] = useState<'idle' | 'done' | 'error'>('idle');
  async function reset() {
    try { await writeTourProgress(resetTours()); setState('done'); } catch { setState('error'); }
  }
  return (
    <VStack as="section" id="tours" gap={3}>
      <Heading level={2}>Tours</Heading>
      <Text as="p" type="supporting">
        Each page shows a short tour the first time you open it. Use the ? button in the top bar to replay the tour of the page you are on.
      </Text>
      <VStack align="start" gap={2}>
        <Button label="Show all tours again" variant="secondary" size="sm" onClick={() => void reset()} />
        {state === 'done' && <Text role="status">Every tour will show again the next time you open its page.</Text>}
        {state === 'error' && <Text role="alert">Could not reset the tours.</Text>}
      </VStack>
    </VStack>
  );
}
