import type { ExpeditionKind } from '@trailmap/shared';
import type { SourceProvenance } from '../privacy/sources';

export type LearningPreference = {
  id: string;
  kind: 'learning';
  statement: string;
  side: ExpeditionKind;
  /** Expeditions cited by the model, not every source in the prompt. */
  basedOn: string[];
  sources: SourceProvenance;
  reclassifications: ReclassificationRef[];
  removed?: true;
};

export type ReclassificationRef = { correctionId: string; expeditionId: string };

export type LearningPreferenceState = {
  id: 'learning';
  enabled: boolean;
  /** Invalidates work in flight when the user changes preferences or a source is forgotten. */
  revision: number;
  preferenceVersion: number;
  checkedVersion?: number;
  checkedAt?: number;
  lastSummaryAttempt?: number;
  lastRelabelAttempt?: number;
  processed: ReclassificationRef[];
  rebuild?: true;
};

export type RelabelSuggestion = {
  expeditionId: string;
  endedAt: number;
  from: ExpeditionKind;
  side: ExpeditionKind;
  preferenceIds: string[];
  sources: SourceProvenance;
};