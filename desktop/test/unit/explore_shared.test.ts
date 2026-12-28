// shared/explore.ts: the stream's order and its search, and longitudes either side of the date line.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endOf, madeGroups, overDateLine, type StreamEvent, streamDays, streamMatches } from '../../src/shared/explore.ts';

const event = (title: string, start: string, more: Partial<StreamEvent> = {}) => ({ title, start, end: null, kind: 'chat', app: 'Messages', people: [], lines: [], rowids: [], ...more }) as unknown as StreamEvent;

test('a day\'s events stay in the order they come, all-day ones first', () => {
  // The hour that comes twice in the fall: asked at 1:50, answered at 1:10, twenty minutes later.
  const days = streamDays([event('asked', '2024-11-03T01:50:00-07:00'), event('answered', '2024-11-03T01:10:00-08:00'), event('a holiday', '2024-11-03T00:00:00-07:00', { all_day: true }),
    event('the day before', '2024-11-02T09:00:00-07:00')]);
  assert.deepEqual(days.map((d) => [d.date, d.events.map((e) => e.title)]), [['2024-11-02', ['the day before']], ['2024-11-03', ['a holiday', 'asked', 'answered']]]);
});

test('a search finds an event by what its records say, past the few lines it shows', () => {
  const e = event('Texted Bo', '2024-05-01T09:00:00Z', { lines: ['hello'], rowids: [4, 5, 6] });
  assert.equal(streamMatches(e, 'pottery'), false);
  assert.equal(streamMatches(e, 'pottery', new Map([['pottery', new Set([6])]])), true);
  assert.equal(streamMatches(e, 'Bo pottery', new Map([['bo', new Set()], ['pottery', new Set([6])]])), true, 'each word, wherever it is');
  assert.equal(streamMatches(e, 'pottery', new Map([['pottery', new Set([9])]])), false, 'another event\'s');
  for (const w of ['constructor', '__proto__', 'error']) assert.equal(streamMatches(e, w), false, 'a word like any other');
});

test('places either side of the date line are beside each other', () => {
  const at = (lons: number[]) => lons.map(overDateLine(lons));
  assert.deepEqual(at([178, -172]), [178, 188]); // Fiji and Samoa
  assert.deepEqual(at([174.8, -118.2]), [174.8, 241.8]); // Auckland and Los Angeles
  assert.deepEqual(at([-118.2, 2.3, 139.7]), [-118.2, 2.3, 139.7]); // Los Angeles, Paris, Tokyo
  assert.deepEqual(at([-122.4, -74]), [-122.4, -74]);
  assert.deepEqual(at([10]), [10]);
  assert.equal(overDateLine([])(-5), -5);
});

test('an event that ends on another day says which', () => {
  const at = (start: string, end: string | null, more = {}) => event('Texted Mira', start, { end, ...more });
  const [evening, night, days] = [at('2025-05-01T22:00:00-07:00', '2025-05-01T23:20:00-07:00'), at('2025-05-01T22:00:00-07:00', '2025-05-02T01:10:00-07:00'), at('2025-05-01T22:00:00-07:00', '2025-05-02T23:20:00-07:00')];
  assert.deepEqual([evening, night, days].map((e) => endOf(e)), ['11:20 PM', 'May 2, 1:10 AM', 'May 2, 11:20 PM']);
  assert.deepEqual([evening, night, days].map((e) => endOf(e, true)), ['11:20 PM', '1:10 AM', 'May 2, 11:20 PM'], 'in its row, a night goes without');
  assert.equal(endOf(at('2025-05-01T22:00:00-07:00', '2025-05-02T22:00:00-07:00')), 'May 2, 10:00 PM', 'a day later to the minute');
  assert.deepEqual([at('2025-05-01T22:00:00-07:00', null), at('2025-05-01T22:00:10-07:00', '2025-05-01T22:00:50-07:00'), at('2025-05-01', '2025-05-03', { all_day: true })].map((e) => endOf(e)), [null, null, null]);
});

test('a day with a lot of one kind shows a few of it, and how many more', () => {
  const made = (kind: 'code' | 'writing', ...titles: string[]) => titles.map((title, i) => ({ kind, title, rowid: (kind === 'code' ? 100 : 200) + i }));
  const events = ['Dentist', 'Lunch'].map((title, i) => ({ title, rowid: 300 + i }));
  const said = (y: Parameters<typeof madeGroups>[0]) => madeGroups(y).map((g) => [g.kind, g.first.map((x) => x.title), g.rest.length]);
  assert.deepEqual(said({ made: [...made('code', 'a', 'b', 'c', 'd', 'e', 'f'), ...made('writing', 'Notes')], events }),
    [['code', ['a', 'b', 'c'], 3], ['writing', ['Notes'], 0], ['event', ['Dentist', 'Lunch'], 0]]);
  assert.deepEqual(said({ made: made('code', 'a', 'b', 'c', 'd'), events: [] }), [['code', ['a', 'b', 'c', 'd'], 0]], 'one more is just shown');
  assert.deepEqual(said({ made: made('code', 'a', 'a', 'b', 'b', 'c', 'd'), events: [] }), [['code', ['a', 'b', 'c'], 3]], 'none twice in the first few');
  assert.deepEqual(said({ made: made('code', 'a', 'a', 'a', 'a', 'a'), events: [] }), [['code', ['a'], 4]]);
  const all = madeGroups({ made: made('code', 'a', 'a', 'b', 'c', 'd', 'd'), events: [] })[0];
  assert.deepEqual([...all.first, ...all.rest].map((x) => x.rowid).sort(), [100, 101, 102, 103, 104, 105], 'every one is there');
  assert.deepEqual(madeGroups({ made: [], events: [] }), []);
});
