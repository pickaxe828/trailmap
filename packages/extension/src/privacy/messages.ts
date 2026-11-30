import { z } from 'zod';
import { CHAT_SITE_IDS } from '../capture/chat-sites';
import { validExpeditionMinutes } from '../segmentation/config';
import type { RecordingState } from './policy';

export const RECORDING_MESSAGE = 'trailmap.recording';
export const PASSWORD_STATUS_CHANGED = 'trailmap.passwordStatusChanged';
export const TOGGLE_RECORDING_COMMAND = 'toggle-recording';

const type = z.literal(RECORDING_MESSAGE);
const tabId = z.number().refine(Number.isInteger);
export const RecordingRequest = z.discriminatedUnion('action', [
  z.object({ type, action: z.literal('status'), tabId: tabId.optional() }),
  z.object({ type, action: z.literal('set-pause'), paused: z.boolean() }),
  z.object({ type, action: z.literal('set-site'), tabId, host: z.string(), skip: z.boolean() }),
  z.object({ type, action: z.literal('edit-skip-list'), site: z.string(), skip: z.boolean() }),
  z.object({ type, action: z.literal('set-expedition-threshold'),
    threshold: z.enum(['expeditionInactivityMinutes', 'topicSwitchMinutes']), minutes: z.number().refine(validExpeditionMinutes) }),
  z.object({ type, action: z.literal('set-use-my-notes'), enabled: z.boolean() }),
  z.object({ type, action: z.literal('set-chat-capture'), site: z.enum(CHAT_SITE_IDS), enabled: z.boolean() }),
  z.object({ type, action: z.literal('set-reddit-threads'), enabled: z.boolean() }),
]);
export type RecordingRequest = z.infer<typeof RecordingRequest>;

export type RecordingStatus = {
  paused: boolean;
  site?: { tabId: number; host: string; state: RecordingState; skipped: boolean; editable: boolean };
};
