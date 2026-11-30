import { localDateKey } from '../digest/week';

export type ExpeditionsSection<T> = { key: string; label: string; collapsed: boolean; items: T[] };
const DAY_MS = 86_400_000;
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Represent local calendar dates as UTC midnights so every date is one day apart, even over DST.
const calendarDay = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Bucket newest-first cards without changing their order. */
export function expeditionsSections<T>(items: readonly T[], time: (item: T) => number, now: number, zone: string): ExpeditionsSection<T>[] {
  const today = calendarDay(localDateKey(now, zone));
  const sections = new Map<string, { day: number; section: ExpeditionsSection<T> }>();
  for (const item of items) {
    const date = localDateKey(time(item), zone);
    const day = calendarDay(date);
    const age = (today - day) / DAY_MS;
    const [key, label] = age <= 0 ? ['today', 'Today'] : age === 1 ? ['yesterday', 'Yesterday'] :
      age <= 7 ? ['week', 'Earlier this week'] : age <= 30 ? ['month', 'Earlier this month'] : [date.slice(0, 7), undefined];
    let entry = sections.get(key);
    if (!entry) {
      entry = { day, section: { key, label: label ?? monthLabel.format(day), collapsed: age > 30, items: [] } };
      sections.set(key, entry);
    }
    entry.section.items.push(item);
  }
  // An offset change near midnight can put the sections out of calendar order even when the cards are sorted.
  return [...sections.values()].sort((a, b) => b.day - a.day).map(({ section }) => section);
}
