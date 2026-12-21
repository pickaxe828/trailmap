import { LLM_PROVIDER_NAMES, type LlmProviderId } from '@trailmap/shared';
import type { RequestErrorCode } from '../companion/client';
import { providerShortName } from '../llm/providers';
import { isModelJob, type ModelJobKind } from './types';

export const MODEL_JOB_LABELS: Record<ModelJobKind, string> = {
  page_enrichment: 'Page summary',
  expedition_wrap_up: 'Expedition wrap-up',
  field_notes: 'Field notes',
  merge_verdict: 'Concept matching',
  living_note: 'Living notes',
  notes_enrichment: 'My notes',
  weekly_digest: 'Weekly digest',
  learning_preferences: 'Organising preferences',
  learning_relabels: 'Expedition relabel suggestions',
};

export function modelTaskLabel(task: string) {
  if (isModelJob(task)) return MODEL_JOB_LABELS[task];
  if (task === 'page_summary') return 'Page summary (on demand)';
  if (task === 'ask') return 'Ask';
  if (task === 'review_questions') return 'Review questions';
  if (task === 'forgotten') return 'Entries removed by Forget';
  return 'Model call';
}

export function modelFailureMessage(code: RequestErrorCode, provider?: LlmProviderId) {
  const name = provider ? LLM_PROVIDER_NAMES[provider] : 'The model provider';
  switch (code) {
    case 'usage_unavailable': return provider === 'chatgpt' ? 'ChatGPT plan usage is temporarily unavailable.' : `${name} is temporarily unavailable.`;
    case 'usage_limit_exceeded': return 'The ChatGPT plan limit was reached.';
    case 'not_signed_in': return provider === 'vertex' ? 'Sign in with Google Cloud to continue.' : 'Sign in with ChatGPT to use your plan.';
    case 'plan_usage_not_granted': return 'Enable ChatGPT plan usage to continue.';
    case 'not_eligible': return 'This ChatGPT account cannot use plan usage.';
    case 'project_required': return 'Choose a Google Cloud project in Settings.';
    case 'api_not_enabled': return 'Enable the Vertex AI API in your Google Cloud project.';
    case 'region_not_supported': return 'Gemini API is not available in your region. Use Gemini platform (Vertex AI) instead.';
    case 'api_key_missing': {
      if (!provider) return 'Save an API key in Settings.';
      if (provider === 'vertex') return 'Sign in with Google Cloud or save a Gemini platform (Vertex AI) API key in Settings.';
      const short = providerShortName(provider);
      return `Save ${/^[AEIOU]/.test(short) ? 'an' : 'a'} ${short} API key in Settings.`;
    }
    case 'invalid_api_key': return `${name} did not accept the saved API key or its permissions.`;
    case 'provider_quota_exceeded': return 'Check the model provider’s billing and spend limits.';
    case 'provider_rate_limited': return `${name} is receiving too many requests.`;
    case 'provider_unreachable': return `${name} could not be reached.`;
    case 'model_not_found': return provider ? `The selected model is not available from ${name}.` : 'The selected model is not available.';
    case 'not_connected': return 'The companion is not connected.';
    case 'timeout': return 'The model call timed out.';
    case 'invalid_output': return 'The model returned a reply Trailmap could not use.';
    case 'provider_rejected': return `${name} rejected the model request.`;
    case 'dispatch_cancelled': return 'Trailmap cancelled the model call.';
    default: return 'Trailmap could not complete the model job.';
  }
}
