import type { LlmModel, LlmTaskGroup } from '@trailmap/shared';

const SLUG = /^gemini-(\d+(?:\.\d+)*)-(flash-lite|flash)$/;
const NOTES_PREFERRED = 'gemini-helium';
const GEMINI_NOT_TEXT = /embedding|tts|image|live|transcribe|omni|robotics|decision|nano-banana|veo|lyria|genie|native-audio|computer-use/;
const versionOrder = new Intl.Collator('en', { numeric: true });

/** Keeps only first-party Gemini text-generation model ids, shared by Gemini API and Gemini platform (Vertex AI). */
export function isGeminiTextModel(id: string): boolean {
  return id.startsWith('gemini-') && !GEMINI_NOT_TEXT.test(id);
}

function newest(models: readonly LlmModel[], tier: 'flash-lite' | 'flash') {
  let best: { model: LlmModel; version: string } | undefined;
  for (const model of models) {
    const [, version, family] = SLUG.exec(model.slug) ?? [];
    if (!version || family !== tier) continue;
    if (!best || versionOrder.compare(version, best.version) > 0) best = { model, version };
  }
  return best?.model;
}

/**
 * Extraction: newest stable Flash-Lite, else newest Flash. Notes: `gemini-helium` when listed, else newest Flash,
 * else newest Flash-Lite. Preview and codename models are never picked. No match means the user must choose.
 */
export function resolveGeminiDefault(models: readonly LlmModel[], group: LlmTaskGroup): LlmModel | undefined {
  if (group === 'extraction') return newest(models, 'flash-lite') ?? newest(models, 'flash');
  return models.find(({ slug }) => slug === NOTES_PREFERRED) ?? newest(models, 'flash') ?? newest(models, 'flash-lite');
}
