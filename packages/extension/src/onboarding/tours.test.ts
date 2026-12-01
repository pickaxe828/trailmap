import { describe, expect, test } from 'bun:test';
import { TOUR_IDS } from './progress';
import { tourSteps } from './tours';

const tourCopy = (id: (typeof TOUR_IDS)[number]) => tourSteps[id].flatMap(({ title, body }) => [title, body]).join('\n');

describe('tour text', () => {
  test('each tour introduces the terms that belong on its page', () => {
    const terms = {
      sidepanel: [/\bTrail\b/, /\bMy notes\b/],
      expeditions: [/\bExpedition\b/, /\bThreads?\b/, /(?<!Non-)\bLearning\b/, /\bNon-learning\b/],
      expedition: [/\bTrail\b/, /\bMy notes\b/, /\bfield notes\b/i],
      concepts: [/\bConcept\b/],
      thread: [/\bThread\b/, /\bliving note\b/i],
      settings: [/What Trailmap learned from you/, /Learning/, /merge two Expeditions/, /Remove/, /Restore/],
    };
    for (const id of TOUR_IDS) for (const term of terms[id]) expect(tourCopy(id)).toMatch(term);
  });

  test('tour steps address the reader instead of referring to “the user”', () => {
    for (const id of TOUR_IDS) {
      for (const { body } of tourSteps[id]) expect(body).toMatch(/\byou(?:r)?\b/i);
      expect(tourCopy(id)).not.toMatch(/\bthe user\b/i);
    }
  });

  test('the Expeditions tour explains which date is used', () => {
    const card = tourSteps.expeditions.find(({ target }) => target === 'expedition-card');
    expect(card?.body).toMatch(/grouped by when you finished/i);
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
    const copy = TOUR_IDS.map(tourCopy).join('\n');
    for (const old of [/\bAtlas\b/, /\bJournal\b/, /Not learning/i, /errand/i, /page note/i, /stop note/i]) expect(copy).not.toMatch(old);
    expect(copy).toContain('Non-learning');
    expect(copy).toContain('Visits');
    expect(copy).toContain('Expeditions page');
    expect(copy).toContain('Concepts page');
  });
});
