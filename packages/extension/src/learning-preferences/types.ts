import type { ExpeditionKind } from '@trailmap/shared';
import type { SourceProvenance } from '../privacy/sources';

type Preference = {
  id: string;
  statement: string;
  /** Expeditions cited by the model, not every source in the prompt. */
  basedOn: string[];
  sources: SourceProvenance;
  reclassifications: ReclassificationRef[];
  mergeFeedbacks?: MergeFeedbackRef[];
  removed?: true;
};

export type LearningPreference = Preference & { kind: 'learning'; side: ExpeditionKind };
export type MergingPreference = Preference & { kind: 'merging'; side?: never; mergeFeedbacks: MergeFeedbackRef[] };
export type OrganisingPreference = LearningPreference | MergingPreference;
export type MergeFeedbackRef = { correctionId: string; expeditionIds: [string, string] };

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
  processedMerges?: MergeFeedbackRef[];
  rebuild?: true;
  rebuildMerging?: true;
};

export type RelabelSuggestion = {
  expeditionId: string;
  endedAt: number;
  from: ExpeditionKind;
  side: ExpeditionKind;
  preferenceIds: string[];
  sources: SourceProvenance;
};