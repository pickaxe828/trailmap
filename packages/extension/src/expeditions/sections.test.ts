import { expect, test } from 'bun:test';
import { expeditionsSections } from './sections';

function sections(now: string, zone: string, dates: string[]) {
  return expeditionsSections(dates, Date.parse, Date.parse(now), zone)
    .map(({ label, items }) => [label, items]);
}

test('Expeditions sections change at local midnight, not at UTC midnight', () => {
  const midnight = '2026-05-13T07:00:00.000Z';
  const justBefore = '2026-05-13T06:59:59.999Z';
  expect(sections(midnight, 'America/Los_Angeles', [midnight, justBefore])).toEqual([
    ['Today', [midnight]],
    ['Yesterday', [justBefore]],
  ]);
});

test('Expeditions sections count calendar days across a 23-hour DST day', () => {
  const sunday = '2026-03-09T06:59:59Z'; // Sunday 23:59 in Los Angeles
  const saturday = '2026-03-08T07:59:59Z';
  const sevenDaysAgo = '2026-03-02T08:00:00Z';
  const eightDaysAgo = '2026-03-02T07:59:59Z';
  expect(sections('2026-03-09T07:00:00Z', 'America/Los_Angeles', [sunday, saturday, sevenDaysAgo, eightDaysAgo])).toEqual([
    ['Yesterday', [sunday]],
    ['Earlier this week', [saturday, sevenDaysAgo]],
    ['Earlier this month', [eightDaysAgo]],
  ]);
});

test('Expeditions headings stay newest-date first when clocks roll back across midnight', () => {
  // Newfoundland briefly reached November 1 before its clocks went back to October 31.
  const yesterday = '2009-11-01T03:00:00Z';
  const today = '2009-11-01T02:30:30Z';
  expect(sections('2009-11-01T04:00:00Z', 'America/St_Johns', [yesterday, today])).toEqual([
    ['Today', [today]],
    ['Yesterday', [yesterday]],
  ]);
});

test('Expeditions archives begin after day 30 and group by local calendar month across a year change', () => {
  const thirtyDaysAgo = '2025-12-21T15:00:00Z'; // December 22 in Tokyo
  const december = '2025-12-21T14:59:59Z';
  const novemberEnd = '2025-11-30T14:59:59Z';
  const novemberStart = '2025-10-31T15:00:00Z';
  expect(expeditionsSections([thirtyDaysAgo, december, novemberEnd, novemberStart], Date.parse,
    Date.parse('2026-01-21T03:00:00Z'), 'Asia/Tokyo').map(({ label, collapsed, items }) => [label, collapsed, items])).toEqual([
    ['Earlier this month', false, [thirtyDaysAgo]],
    ['December 2025', true, [december]],
    ['November 2025', true, [novemberEnd, novemberStart]],
  ]);
});
