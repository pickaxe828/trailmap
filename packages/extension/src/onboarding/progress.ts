/** Which onboarding tours the user has finished or skipped, kept in `chrome.storage.local` under `trailmap.tours`. */
export const TOURS_KEY = 'trailmap.tours';

/** One tour per page, shown the first time the page opens. */
export const TOUR_IDS = ['sidepanel', 'expeditions', 'expedition', 'concepts', 'thread', 'settings'] as const;
export type TourId = typeof TOUR_IDS[number];

export type TourProgress = { seen: TourId[]; skipAll: boolean };

/** The part of `chrome.storage.local` this module needs, so tests can pass a fake. */
export type StorageArea = {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
};

const isTourId = (value: unknown): value is TourId => TOUR_IDS.includes(value as TourId);

export function parseTourProgress(stored: unknown): TourProgress {
  if (typeof stored !== 'object' || stored === null) return { seen: [], skipAll: false };
  const { seen, skipAll } = stored as { seen?: unknown; skipAll?: unknown };
  return {
    seen: Array.isArray(seen) ? [...new Set(seen.filter(isTourId))] : [],
    skipAll: skipAll === true,
  };
}

export const tourDue = (progress: TourProgress, id: TourId) => !progress.skipAll && !progress.seen.includes(id);
export const markTourSeen = (progress: TourProgress, id: TourId): TourProgress =>
  ({ ...progress, seen: progress.seen.includes(id) ? progress.seen : [...progress.seen, id] });
export const skipAllTours = (progress: TourProgress): TourProgress => ({ ...progress, skipAll: true });
export const resetTours = (): TourProgress => ({ seen: [], skipAll: false });

export async function readTourProgress(area: StorageArea = chrome.storage.local): Promise<TourProgress> {
  try {
    return parseTourProgress((await area.get(TOURS_KEY))[TOURS_KEY]);
  } catch {
    return { seen: [], skipAll: false };
  }
}

export function writeTourProgress(progress: TourProgress, area: StorageArea = chrome.storage.local): Promise<void> {
  return area.set({ [TOURS_KEY]: progress });
}
