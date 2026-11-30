import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { TOUR_IDS } from './progress';
import { GLOSSARY_TERMS, tourSteps } from './tours';

const glossary = readFileSync(new URL('../../../../GLOSSARY.md', import.meta.url), 'utf8');

/** `**Term**:` followed by its definition on the next line. */
function glossaryDefinition(term: string) {
  const match = glossary.match(new RegExp(`\\*\\*${term}\\*\\*:\\n(.+)`));
  return match?.[1];
}

describe('tour text', () => {
  test('each term is introduced with its definition from GLOSSARY.md, word for word', () => {
    for (const [term, definition] of Object.entries(GLOSSARY_TERMS)) expect<string>(definition).toBe(glossaryDefinition(term) as string);
  });

  test('every page has a short tour with its own targets', () => {
    for (const id of TOUR_IDS) {
      const steps = tourSteps[id];
      expect(steps.length).toBeGreaterThanOrEqual(3);
      expect(steps.length).toBeLessThanOrEqual(5);
      expect(new Set(steps.map(({ target }) => target)).size).toBe(steps.length);
    }
  });

  test('copy uses the current page names and Non-learning', () => {
    const copy = TOUR_IDS.flatMap((id) => tourSteps[id].flatMap(({ title, body }) => [title, body])).join('\n');
    for (const old of [/\bAtlas\b/, /\bJournal\b/, /Not learning/i, /errand/i, /page note/i, /stop note/i]) expect(copy).not.toMatch(old);
    expect(copy).toContain('Non-learning');
    expect(copy).toContain('Expeditions page');
    expect(copy).toContain('Concepts page');
  });
});
