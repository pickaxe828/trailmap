import { localDateKey } from '../digest/week';

export type ExpeditionsSection<T> = { key: string; label: string; collapsed: boolean; items: T[] };
const DAY_MS = 86_400_000;
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Represent local calendar dates as UTC midnights so every date is one day apart, even over DST.
const calendarDay = (date: string) => Date.parse(`${date}T00:00:00Z`);

export type ExpeditionsDateSection<T, N> = ExpeditionsSection<T> & { nonLearning: N[] };
type Bucket = { key: string; label: string; collapsed: boolean; day: number };

function bucket(at: number, now: number, zone: string): Bucket {
  const today = calendarDay(localDateKey(now, zone));
  const date = localDateKey(at, zone);
  const day = calendarDay(date);
  const age = (today - day) / DAY_MS;
  const [key, label] = age <= 0 ? ['today', 'Today'] : age === 1 ? ['yesterday', 'Yesterday'] :
    age <= 7 ? ['week', 'Earlier this week'] : age <= 30 ? ['month', 'Earlier this month'] : [date.slice(0, 7), undefined];
  return { key, label: label ?? monthLabel.format(day), collapsed: age > 30, day };
}

/**
 * Bucket newest-first cards without changing their order. Non-learning Expeditions land in the section of their own
 * date, so a date that holds only Non-learning Expeditions still gets a section (with no `items`).
 */
export function expeditionsDateSections<T, N>(items: readonly T[], time: (item: T) => number, nonLearning: readonly N[],
  nonLearningTime: (item: N) => number, now: number, zone: string): ExpeditionsDateSection<T, N>[] {
  const sections = new Map<string, { day: number; section: ExpeditionsDateSection<T, N> }>();
  const entry = (at: number) => {
    const { day, ...head } = bucket(at, now, zone);
    let found = sections.get(head.key);
    if (!found) {
      found = { day, section: { ...head, items: [], nonLearning: [] } };
      sections.set(head.key, found);
    }
    return found.section;
  };
  for (const item of items) entry(time(item)).items.push(item);
  for (const item of nonLearning) entry(nonLearningTime(item)).nonLearning.push(item);
  // An offset change near midnight can put the sections out of calendar order even when the cards are sorted.
  return [...sections.values()].sort((a, b) => b.day - a.day).map(({ section }) => section);
}

export function expeditionsSections<T>(items: readonly T[], time: (item: T) => number, now: number, zone: string): ExpeditionsSection<T>[] {
  return expeditionsDateSections(items, time, [], () => 0, now, zone).map(({ nonLearning: _, ...section }) => section);
}
