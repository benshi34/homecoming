// Home's choices (shared/home.ts): the greeting, the day's question, the moment shown, the yous on Query a Past You's
// card, and the things to try. Invented data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { agoText, ASK_IDEAS, askIdea, greeting, momentOf, pastYous, thingsToTry } from '../../src/shared/home.ts';
import type { OnThisDay, OnThisDayYear } from '../../src/shared/explore.ts';
import type { Snapshot, SourceView } from '../../src/shared/types.ts';

const year = (y: number, photos: number, messages: number, ago = 2026 - y): OnThisDayYear => ({
  year: y, date: `${y}-12-20`, ago,
  photos: { count: photos, sample: Array.from({ length: Math.min(photos, 3) }, (_, i) => y * 10 + i), places: [] },
  messages: { count: messages, conversations: messages ? 1 : 0, threads: messages ? [{ name: 'Robin Vale', app: 'imessage', messages, rowid: 1 }] : [] },
  calls: [], searches: [], search_count: 0, watched: [],
} as unknown as OnThisDayYear);
const day = (years: OnThisDayYear[]): OnThisDay => ({ date: '12-20', label: 'December 20', years });

test('greeting: by the time of day, with the first name when there is one', () => {
  assert.equal(greeting(new Date(2026, 11, 20, 8), ['Alex Rivera']), 'Good morning, Alex');
  assert.equal(greeting(new Date(2026, 11, 20, 13), []), 'Good afternoon');
  assert.equal(greeting(new Date(2026, 11, 20, 21), undefined), 'Good evening');
  assert.equal(greeting(new Date(2026, 11, 20, 2), ['  ', 'Sam']), 'Good evening, Sam');
});

test('the day\'s question: one of the few, the same all day, another the next', () => {
  const a = askIdea(new Date(2026, 11, 20, 1)), b = askIdea(new Date(2026, 11, 20, 23)), c = askIdea(new Date(2026, 11, 21, 12));
  assert.ok(ASK_IDEAS.includes(a));
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('the moment: the year with the most photos, the latest of a tie; else the most messages; none on an empty day', () => {
  assert.equal(momentOf(day([year(2019, 4, 10), year(2022, 12, 0), year(2024, 12, 3)]))?.year, 2024);
  assert.equal(momentOf(day([year(2018, 0, 40), year(2023, 0, 5)]))?.year, 2018);
  assert.equal(momentOf(day([])), null);
  assert.equal(momentOf(null), null);
  assert.equal(agoText(year(2025, 1, 0)), 'A year ago today');
  assert.equal(agoText(year(2019, 1, 0)), '7 years ago today');
});

test('Query a Past You\'s card: the oldest you, the one nearest five years back to text, and you now', () => {
  const now = new Date(2026, 11, 20);
  assert.deepEqual(pastYous(['now', '2025', '2024', '2022', '2021', '2015'], now), { shown: ['2015', '2021', 'now'], pick: '2021' });
  assert.deepEqual(pastYous(['now', '2025', '2024'], now), { shown: ['2024', 'now'], pick: '2024' }, 'the oldest is the nearest');
  assert.deepEqual(pastYous(['now'], now), { shown: ['now'], pick: null });
  assert.deepEqual(pastYous(['now', '2023', '2019'], now), { shown: ['2019', 'now'], pick: '2019' }, 'a tie goes to the older');
});

test('things to try: ticked as kept, Ask by a conversation too, the iPhone by its source, and no iPhone when it can\'t be', () => {
  const src = (section: SourceView['section']) => [{ id: 'iphone_backup', section } as SourceView];
  const snap = (tried: string[] | undefined, section: SourceView['section'] = 'todo') => ({ settings: { tried } as Snapshot['settings'], sources: src(section) });
  const done = (x: ReturnType<typeof thingsToTry>) => x.filter((t) => t.done).map((t) => t.id);
  assert.deepEqual(thingsToTry(snap(undefined)).map((t) => t.id), ['ask', 'yourself', 'people', 'share', 'day', 'iphone']);
  assert.deepEqual(done(thingsToTry(snap(['people', 'day']))), ['people', 'day']);
  assert.deepEqual(done(thingsToTry(snap([]), true)), ['ask']);
  assert.deepEqual(done(thingsToTry(snap([], 'done'))), ['iphone']);
  assert.equal(thingsToTry(snap([], 'unavailable')).length, 5);
  assert.equal(thingsToTry({ settings: {} as Snapshot['settings'], sources: [] }).length, 5);
});
