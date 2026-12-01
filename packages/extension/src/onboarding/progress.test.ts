import { describe, expect, test } from 'bun:test';
import { markTourSeen, parseTourProgress, readTourProgress, resetTours, skipAllTours, tourDue, TOURS_KEY, TOUR_IDS, writeTourProgress, type StorageArea } from './progress';

function fakeArea(initial: Record<string, unknown> = {}): StorageArea & { data: Record<string, unknown> } {
  const data = { ...initial };
  return {
    data,
    async get(key) { return { [key]: data[key] }; },
    async set(items) { Object.assign(data, items); },
  };
}

describe('tour progress', () => {
  test('a new user is due every tour', () => {
    const progress = parseTourProgress(undefined);
    for (const id of TOUR_IDS) expect(tourDue(progress, id)).toBe(true);
  });

  test('finishing a tour hides only that tour', () => {
    const progress = markTourSeen(parseTourProgress(undefined), 'expeditions');
    expect(tourDue(progress, 'expeditions')).toBe(false);
    expect(tourDue(progress, 'concepts')).toBe(true);
  });

  test('Skip all tours hides every tour, including ones added later', () => {
    const progress = skipAllTours(parseTourProgress(undefined));
    for (const id of TOUR_IDS) expect(tourDue(progress, id)).toBe(false);
  });

  test('Show all tours again makes every tour due', () => {
    const progress = resetTours();
    for (const id of TOUR_IDS) expect(tourDue(progress, id)).toBe(true);
  });

  test('stored junk is ignored, unknown tour ids are dropped', () => {
    expect(parseTourProgress('nope')).toEqual({ seen: [], skipAll: false });
    expect(parseTourProgress({ seen: ['concepts', 'gone', 7], skipAll: 'yes' })).toEqual({ seen: ['concepts'], skipAll: false });
  });

  test('progress round-trips through chrome.storage.local under trailmap.tours', async () => {
    const area = fakeArea();
    expect(TOURS_KEY).toBe('trailmap.tours');
    expect(await readTourProgress(area)).toEqual({ seen: [], skipAll: false });
    await writeTourProgress(markTourSeen(skipAllTours(parseTourProgress(undefined)), 'thread'), area);
    expect(area.data[TOURS_KEY]).toEqual({ seen: ['thread'], skipAll: true });
    expect(await readTourProgress(area)).toEqual({ seen: ['thread'], skipAll: true });
  });

  test('an unreadable storage area counts as nothing seen', async () => {
    const broken: StorageArea = { get: () => Promise.reject(new Error('no storage')), set: () => Promise.resolve() };
    expect(await readTourProgress(broken)).toEqual({ seen: [], skipAll: false });
  });
});
