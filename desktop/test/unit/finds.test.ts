// What Home found in Explore (shared/finds.ts): which of each page's things come up, a different few each day, and their
// places as they come. Invented data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CoreMemories, Firsts, Journeys, Listening, Movement, OnThisDay, People, Places, YearStory } from '../../src/shared/explore.ts';
import { dailyOrder, type FindId, findsOf, type Library, ofDay, placeFinds } from '../../src/shared/finds.ts';

const TODAY = '2026-12-23';
const trip = (id: string, start: string, end: string, days: number, photos = 40) => ({ id, start, end, days, photos, places: [id], countries: ['Peru'], sample: photos ? [1, 2] : [] });
const memory = (id: string, feeling: string, score: number, more = {}) => ({ id, kind: 'day', start: '2024-05-02', end: '2024-05-02', days: 1, title: id, feeling, score, cover: 5, trip: null, ...more });
const lib: Required<Library> = {
  onThisDay: { date: '12-23', label: 'December 23', years: [{ year: 2024, ago: 2, photos: { count: 9, sample: [1] }, messages: { count: 3, threads: [] } }] } as unknown as OnThisDay,
  places: { trips: [trip('Lima', '2023-04-01', '2023-04-09', 9), trip('Cusco', '2025-02-01', '2025-02-05', 5), trip('Day out', '2025-03-01', '2025-03-01', 1), trip('Going on', '2026-12-20', TODAY, 4)] } as unknown as Places,
  year: { year: '2026', years: ['2026', '2025'], so_far: true } as unknown as YearStory,
  core: { moments: [memory('A lake', 'calm', 9), memory('A row', 'anger', 99), memory('A goodbye', 'sadness', 98), memory('A long talk', 'love', 97, { kind: 'talk' }), memory('No photo', 'joy', 96, { cover: null }), memory('A party', 'joy', 8)] } as unknown as CoreMemories,
  people: { people: ['Robin Vale', 'Ana Cole', 'Kit Moss', 'Lee Dunn'].map((name, i) => ({ key: name, name, messages: 900 - i, years: { 2024: 100 + i, 2025: i < 2 ? 50 : 2 } })) } as unknown as People,
  listening: { plays: 400, years: { 2024: { top_artists: [{ name: 'The Lanterns', plays: 60, rowid: 1 }] }, 2025: { top_artists: [{ name: 'Once Heard', plays: 2, rowid: 2 }] } } } as unknown as Listening,
  movement: { days: 300, goal: 10000, years: { 2024: { days: 200, best: { date: '2024-07-04', steps: 31000 }, top_days: [{ date: '2024-07-04', steps: 31000, place: 'Lima' }] }, 2025: { days: 9, best: { date: '2025-01-02', steps: 40000 } } } } as unknown as Movement,
  journeys: { by_year: { 2023: { km: 9000, flights: 2 }, 2024: { km: 40, flights: 0 } }, legs: [{ arrived: '2023-04-01', km: 4500 }, { arrived: '2024-04-01', km: 40 }] } as unknown as Journeys,
  firsts: { items: [['country', 'United States', '2019'], ['country', 'Peru', '2023'], ['place', 'Home', '2019'], ['place', 'Oakland', '2019-06'], ['place', 'Lima', '2023'], ['place', 'Cusco', '2025'], ['app', 'Notes', '2020']].map(([kind, what, ts], rowid) => ({ kind, what, ts, rowid, detail: null })) } as unknown as Firsts,
};
const DAYS = Array.from({ length: 60 }, (_, i) => 20_800 + i);

test('each find is one worth coming across: no hard days, nor a first that was only where you live', () => {
  const all = DAYS.map((d) => findsOf(lib, d, TODAY));
  const names = (f: (x: ReturnType<typeof findsOf>) => string | undefined) => [...new Set(all.map(f))].sort();
  assert.deepEqual(names((x) => x.trip?.id), ['Cusco', 'Lima'], 'a real trip, and over');
  assert.deepEqual(names((x) => x.core?.id), ['A lake', 'A party'], 'warm, with a photo, and not a conversation');
  assert.deepEqual(names((x) => x.people?.year), ['2024'], 'a year with a few people in it');
  assert.deepEqual(all[0].people!.who.map((p) => p.name), ['Lee Dunn', 'Kit Moss', 'Ana Cole', 'Robin Vale'], 'by that year\'s messages');
  assert.deepEqual(names((x) => x.listening?.name), ['The Lanterns']);
  assert.deepEqual(all[0].movement, { year: '2024', day: { date: '2024-07-04', steps: 31000 }, place: 'Lima', goal: 10000 });
  assert.deepEqual([all[0].journeys!.year, all[0].journeys!.legs.length], ['2023', 1]);
  assert.deepEqual(names((x) => x.firsts?.what), ['Cusco', 'Lima', 'Peru'], 'not the country and the place your photos begin in, nor Home');
});

test('the memory isn\'t the trip that\'s there already', () => {
  const at = { ...lib, places: { trips: [trip('Lima', '2023-04-01', '2023-04-09', 9)] } as unknown as Places,
    core: { moments: [memory('Lima', 'joy', 9, { trip: 'Lima' }), memory('A day in it', 'joy', 8, { start: '2023-04-03', end: '2023-04-03' }), memory('A lake', 'calm', 1)] } as unknown as CoreMemories };
  for (const d of DAYS) assert.equal(findsOf(at, d, TODAY).core?.id, 'A lake');
});

test('nothing to find, or not yet: null when its page has none, undefined while it\'s on its way', () => {
  assert.deepEqual(Object.values(findsOf({}, 20_800, TODAY)).filter((x) => x !== undefined), []);
  const none = findsOf({ onThisDay: null, places: { trips: [] } as unknown as Places, year: { years: [] } as unknown as YearStory, core: { moments: [] }, people: { people: [] } as unknown as People,
    listening: { plays: 3, years: {} } as unknown as Listening, movement: { days: 1, years: {} } as unknown as Movement, journeys: { by_year: {}, legs: [] } as unknown as Journeys, firsts: { items: [], counts: {} } }, 20_800, TODAY);
  assert.deepEqual(Object.values(none).filter((x) => x !== null), []);
  assert.deepEqual(placeFinds([], dailyOrder(20_800), none), []);
});

test('the day\'s order: the same all day, another the next; the big one of each kind in turn; On This Day near the top', () => {
  assert.deepEqual(dailyOrder(20_800), dailyOrder(20_800));
  assert.equal(new Set(DAYS.map((d) => dailyOrder(d).join())).size > 50, true);
  assert.equal(new Set(DAYS.slice(0, 4).map((d) => dailyOrder(d)[0])).size, 4);
  for (const d of DAYS) {
    const o = dailyOrder(d);
    assert.equal(new Set(o).size, 9);
    assert.ok(o.indexOf('on-this-day') <= 2);
  }
  for (const id of dailyOrder(0)) assert.ok(DAYS.some((d) => dailyOrder(d).indexOf(id) < 6), `${id} comes around`);
  const ten = [...'abcdefghij'], picks = DAYS.map((d) => ofDay(ten, d));
  assert.equal(new Set(picks).size, 10);
  for (let i = 1; i < picks.length; i++) assert.notEqual(picks[i], picks[i - 1]);
  assert.equal(ofDay([], 3), null);
});

test('places: six, or three, two or one; one shown stays put, and one that came to nothing is filled by the next', () => {
  const order: FindId[] = ['trip', 'people', 'on-this-day', 'journeys', 'core', 'firsts', 'year', 'listening', 'movement'];
  const all = findsOf(lib, 20_800, TODAY);
  const first = placeFinds([], order, {}); // all on their way: their room is kept
  assert.deepEqual(first, order.slice(0, 6));
  assert.deepEqual(placeFinds([], order, {}, 'none'), [], 'or not, while this Mac is first read');
  // The journeys come to nothing: the next takes its place, and the rest stay.
  assert.deepEqual(placeFinds(first, order, { ...all, journeys: null }), ['trip', 'people', 'on-this-day', 'year', 'core', 'firsts']);
  // The big one does: another that can be big, not one that's in its place already.
  assert.deepEqual(placeFinds(first, order, { ...all, trip: null }), ['year', 'people', 'on-this-day', 'journeys', 'core', 'firsts']);
  // Some slow to come: after a while a place goes to one that's ready, the ones shown staying put, and the rest wait.
  const { 'on-this-day': day, people, listening, movement, firsts } = all;
  const early = { 'on-this-day': day, people, listening };
  assert.deepEqual(placeFinds(first, order, early), first, 'held at first');
  const later = placeFinds(first, order, early, 'spare');
  assert.deepEqual(later, ['trip', 'people', 'on-this-day', 'listening', 'journeys', 'core'], 'the big place waits for one that can be big');
  assert.deepEqual(placeFinds(later, order, { ...early, movement, firsts, year: all.year }, 'spare'), ['year', 'people', 'on-this-day', 'listening', 'firsts', 'movement']);
  assert.deepEqual(placeFinds(later, order, { ...early, trip: null, year: null, core: null }, 'spare')[0], 'on-this-day', 'which is the day itself, when there\'s no other');
  const some = (...ids: FindId[]) => placeFinds([], order, Object.fromEntries(order.map((id) => [id, ids.includes(id) ? all[id] : null])));
  assert.deepEqual(some('people', 'core', 'firsts', 'listening', 'year'), ['core', 'people', 'firsts']);
  assert.deepEqual(some('people', 'firsts'), ['people', 'firsts']);
  assert.deepEqual(some('listening'), ['listening']);
});
