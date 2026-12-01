import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import type { SVGProps } from 'react';
import { restartCurrentTour, useHasTour } from './registry';

function QuestionIcon(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
    <circle cx="12" cy="12" r="9" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.5v.2M12 16.5h.01" />
  </svg>;
}

/** The "?" in the headers. It appears only on pages that have a tour, and replays that page's tour. */
export function TourHelpButton() {
  const hasTour = useHasTour();
  if (!hasTour) return null;
  return <Button label="Show this page’s tour" tooltip="Show this page’s tour" isIconOnly size="sm" variant="secondary"
    icon={<Icon icon={QuestionIcon} />} onClick={restartCurrentTour} />;
}
