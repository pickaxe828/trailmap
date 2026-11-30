import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { useCallback } from 'react';
import { useCompanionStatus } from '../../companion/useCompanionStatus';
import type { TrailmapDb } from '../../db/db';
import { useLiveData } from '../../expeditions/data';
import { RecordingControls } from '../../privacy/RecordingControls';
import { readPickingUp } from '../../threads/picking-up';
import { useLiveTrail } from '../../trail/useLiveTrail';
import { ModelJobAttention } from '../../ui/ModelJobAttention';
import { useTour } from '../../onboarding/useTour';
import { TrailmapNavigation } from '../../ui/TrailmapNavigation';
import { AiNotesStatus } from './AiNotesStatus';
import { LiveTrail } from './LiveTrail';
import { CompanionAttention } from './CompanionStatus';
import { FieldNotes } from './FieldNotes';
import { SummarizePage } from './SummarizePage';
import { ThisPage } from './ThisPage';
import { PickingUpCard } from './PickingUpCard';
import { useCurrentVisit } from './corrections-client';

/** Live open expeditions and the remaining Visits from today. */
export function App() {
  const trail = useLiveTrail();
  const companion = useCompanionStatus();
  const { visitId: currentVisitId, aiModeWaiting } = useCurrentVisit(trail);
  const tour = useTour('sidepanel', { ready: !!trail });
  const expeditionId = trail?.open.find(({ visits }) => visits.some((visit) =>
    visit.id === currentVisitId && !visit.privacyBlocked,
  ))?.expedition.id;
  const pickingUp = useLiveData(useCallback((db: TrailmapDb) =>
    expeditionId ? readPickingUp(db, expeditionId) : Promise.resolve(undefined), [expeditionId],
  ))?.data;
  return (
    <VStack className="min-h-dvh bg-body">
      <header><TrailmapNavigation compact /></header>
      <VStack as="main" gap={3} padding={4}>
        <ModelJobAttention />
        <AiNotesStatus />
        <CompanionAttention status={companion} />
        <ThisPage visitId={currentVisitId} aiModeWaiting={aiModeWaiting} />
        <VStack gap={2} data-tour="live-trail">
          {trail && trail.open.length === 0 && trail.today.length === 0 && (
            <Text type="supporting">Your trail will appear here as you browse.</Text>
          )}
          {trail && <LiveTrail trail={trail} currentVisitId={currentVisitId} priorReads={pickingUp?.priorReads} />}
        </VStack>
        {pickingUp && <PickingUpCard {...pickingUp} />}
        <RecordingControls />
        {companion.state === 'connected' && (
          <VStack gap={2}>
            <Text role="status" type="supporting">Companion connected</Text>
            <SummarizePage />
          </VStack>
        )}
        {trail && <FieldNotes expeditions={trail.finished} />}
      </VStack>
      {tour.element}
    </VStack>
  );
}
