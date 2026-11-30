import type { RecordingSettings } from '../privacy/policy';

// Opt-outs also retry the legacy deny-list/password cleanup. Use the policy after the change
// so captures from other opted-in sites survive, even while recording is paused.
type CapturePolicy = Pick<RecordingSettings, 'chatCapture' | 'redditThreads'>;
type PolicyPurge = { kind: 'purge-denied' | 'chat-opt-out' | 'reddit-opt-out'; policy: CapturePolicy };
export type PrivacyForgetIntent = { kind: 'skip-site'; host: string } | PolicyPurge;

export type ForgetIntent = PrivacyForgetIntent
  | { kind: 'forget-page'; canonicalUrl: string }
  | { kind: 'forget-expedition'; expeditionId: string }
  | { kind: 'forget-site'; host: string }
  | { kind: 'forget-visits'; visitIds: readonly string[] }
  | { kind: 'delete-everything' };

export type ForgetOptions = { now: () => number; newId: () => string };

// Only user corrections are logged; policy purges and the password veto are silent.
export function forgetCorrectionKind(intent: ForgetIntent) {
  switch (intent.kind) {
    case 'forget-page':
    case 'forget-expedition':
    case 'forget-site': return intent.kind;
  }
}
