import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { createContext, useContext, type KeyboardEvent } from 'react';
import type { TooltipRenderProps } from 'react-joyride';

/** What the tooltip needs from the tour host that joyride does not provide. */
export const TourActionsContext = createContext<{ skipAll: () => void }>({ skipAll: () => {} });

/** Step data the host attaches to each joyride step. */
export type TourStepData = { examples: boolean };

/** One joyride step drawn with Astryx: title, body, Back / Next / Skip all tours and a step count. */
export function TourTooltip({ index, size, step, isLastStep, backProps, primaryProps, controls, tooltipProps }: TooltipRenderProps) {
  const { skipAll } = useContext(TourActionsContext);
  const examples = (step.data as TourStepData | undefined)?.examples === true;
  function keydown(event: KeyboardEvent) {
    // Escape ends this tour only; "Skip all tours" is the explicit button.
    if (event.key === 'Escape') { event.stopPropagation(); controls.skip('button_close'); }
  }
  return (
    <VStack {...tooltipProps} gap={3} padding={4} onKeyDown={keydown}
      className="w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-popover text-primary shadow-lg">
      <VStack gap={1}>
        <Text type="supporting">Step {index + 1} of {size}</Text>
        <Heading level={2}>{step.title}</Heading>
      </VStack>
      <Text as="p">{step.content}</Text>
      {examples && <Text as="p" type="supporting">The cards marked Example are only for this tour. They are not saved and disappear when it ends.</Text>}
      <HStack gap={2} align="center" justify="between" wrap="wrap">
        <Button label="Skip all tours" size="sm" variant="secondary" onClick={() => { skipAll(); controls.skip('button_skip'); }}
          />
        <HStack gap={2}>
          {index > 0 && <Button label="Back" size="sm" variant="secondary" onClick={backProps.onClick} />}
          <Button label={isLastStep ? 'Done' : 'Next'} size="sm" variant="primary" onClick={primaryProps.onClick} />
        </HStack>
      </HStack>
    </VStack>
  );
}
