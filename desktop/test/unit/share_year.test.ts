// Your Year's share pictures (shared/share_year.ts): what its cover says, its photos and months, how much a photo is
// shaded, and that a board fills its frame whatever the year has.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { YearStory } from '../../src/shared/explore.ts';
import { andList, boardRows, boardTiles, coverLines, farSaid, scrim, sharesYear, type Tile, twelve, yearPhotos } from '../../src/shared/share_year.ts';

const NONE = {
  year: '2024', years: ['2024'], so_far: false, through: null, counts: {}, days: {}, timeline: [], trips: [], trip_count: 0, listening: null, steps: null,
  travel: { km: 0, flights: 0, countries: [], new_countries: [], legs: [] }, people: { count: 0, top: [], circle: [] }, messages: { sent: 0, received: 0, apps: [], months: [] },
  photos: { count: 0, months: [], best: [] }, made: { days: 0, totals: {} }, rhythm: { peak_hour: null, hours: [] },
} as unknown as YearStory;
const y = (o: object): YearStory => ({ ...NONE, ...o }) as YearStory;
const trip = (place: string | null, start: string, days: number, o: object = {}) => ({ id: start, start, end: start, days, places: place ? [place] : [], countries: ['Somewhere'], sample: [], ...o });
const leg = { from: { lat: 0, lon: 0 }, to: { lat: 10, lon: 10 }, km: 1500 };
const travel = (km: number, o: object = {}) => ({ travel: { km, flights: 0, countries: ['A'], new_countries: [], legs: [leg], ...o } });

test('the cover: where you went, how far, who you played most, each true, and at most three', () => {
  const full = y({ trips: [trip('Oslo', '2024-09-01', 9), trip('Lima', '2024-02-01', 12), trip('Rome', '2024-05-01', 3), trip('Bath', '2024-06-01', 2)], trip_count: 4, ...travel(40000, { flights: 6 }), listening: { minutes: 1, artists: 1, artist: { name: 'The Example Band', plays: 212 } }, steps: { total: 3_000_000, days: 365, average: 8219, best: { date: '2024-01-01', steps: 1 } } });
  assert.deepEqual(coverLines(full), [
    { id: 'places', big: 'Lima, Rome and Oslo', small: '4 trips away from home' }, // the longest three, in the order they happened
    { id: 'km', big: '40,000 km', small: 'About once around the Earth' },
    { id: 'artist', big: 'The Example Band', small: 'My most played, 212 times' },
  ]);
  // One trip says how long it was; one without a place's name isn't a line; short trips aren't a distance to say.
  assert.deepEqual(coverLines(y({ trips: [trip('Oslo', '2024-09-01', 1)], trip_count: 1, ...travel(300) })), [{ id: 'places', big: 'Oslo', small: '1 day away from home' }]);
  assert.deepEqual(coverLines(y({ trips: [trip(null, '2024-09-01', 5)], trip_count: 1 })), []);
  // Without those, what it does have.
  assert.deepEqual(coverLines(y({ people: { count: 1, top: [] }, photos: { count: 12, months: [], best: [] } })).map((l) => l.big), ['1 person', '12 photos']);
  assert.deepEqual(coverLines(NONE), []);
  assert.equal(andList(['A']), 'A');
  assert.equal(andList([]), '');
});

test('how far is said around the Earth once it\'s near it, else in flights, else by country', () => {
  const far = (km: number, o = {}) => farSaid(y(travel(km, o)).travel);
  assert.equal(far(33_000), 'About once around the Earth');
  assert.equal(far(100_000), '2.5 times around the Earth');
  assert.equal(far(9000, { flights: 1 }), '1 flight');
  assert.equal(far(900, { countries: ['A', 'B'] }), 'Across 2 countries');
  assert.equal(far(900), 'traveled');
});

test('its photos: each month\'s best, the fullest months first, none twice; twelve frames, blank where there\'s none', () => {
  const d = y({ photos: { count: 60, months: [{ month: '2024-03', rowid: 3, count: 10 }, { month: '2024-11', rowid: 11, count: 50 }], best: [11, 7, 3, 8] } });
  assert.deepEqual(yearPhotos(d), [11, 3, 7, 8]);
  assert.deepEqual(twelve(d), [null, null, 3, null, null, null, null, null, null, null, 11, null]);
  assert.deepEqual(yearPhotos(NONE), []);
});

test('a photo is shaded only as much as white words need', () => {
  assert.equal(scrim(0.2, 0.5), 0.1, 'a dark one hardly at all');
  assert.equal(scrim(0, 0.5), 0.1);
  assert.equal(scrim(1, 0.5), 0.5);
  assert.equal(scrim(1, 0.2), 0.66, 'never so much that the photo is lost');
  assert.ok(scrim(0.9, 0.5) > scrim(0.7, 0.5));
});

// Every mix of widgets a year may have, with and without photos.
const HAS: object[] = [
  travel(2000), { people: { count: 4, top: [] } }, { trips: [trip('Oslo', '2024-09-01', 5)], trip_count: 1 }, { counts: { 'songs played': 10 } }, { steps: { total: 1, days: 1, average: 1, best: { date: '2024-01-01', steps: 1 } } },
  { rhythm: { peak_hour: 9, hours: Array(24).fill(1) } }, { messages: { sent: 1, received: 1, apps: [], months: Array(12).fill([1, 1]) } }, { made: { days: 3, totals: {} } },
];
test('a board has at least one photo where there are any, six tiles at most, and fills its frame whatever the year has', () => {
  for (let mix = 0; mix < 2 ** HAS.length; mix++) {
    const d = y(Object.assign({}, ...HAS.filter((_, i) => mix & (1 << i))));
    for (const photos of [0, 1, 2, 4]) for (const away of [true, false]) {
      const tiles = boardTiles(d, photos, away), say = `${tiles.join(' ')} (${photos} photos)`;
      assert.ok(tiles.length <= 6, say);
      assert.equal(new Set(tiles).size, tiles.length, say);
      assert.ok(tiles.filter((t) => t.startsWith('photo')).length >= Math.min(1, photos), say);
      assert.equal(tiles.includes('trips') || tiles.includes('line'), (mix & 4) > 0, say);
      if (!tiles.length) continue;
      const rows = boardRows(tiles, 572, 8);
      assert.deepEqual(rows.flatMap((r) => r.tiles).sort(), [...tiles].sort(), `each once: ${say}`);
      assert.ok(Math.abs(rows.reduce((a, r) => a + r.h, 8 * (rows.length - 1)) - 572) < 1e-6, `to the bottom: ${say}`);
      for (const r of rows) {
        assert.ok(r.tiles.length === 1 || (r.tiles.length === 2 && !r.tiles.some((t) => ['globe', 'trips', 'line', 'made', 'messages'].includes(t))), say);
        assert.ok(r.h >= 78, `tall enough to read: ${r.tiles} ${r.h}, ${say}`);
      }
    }
  }
  assert.deepEqual(boardRows(['people', 'record', 'photo0'] as Tile[], 100, 8).map((r) => r.tiles.length), [1, 1, 1], 'three or fewer have a row each');
  assert.deepEqual(boardRows(['made', 'photo0', 'photo1'] as Tile[], 572, 8)[0], { tiles: ['made'], h: 128 }, 'a low one stays low, the rest take what it leaves');
});

test('a year with nothing to draw has nothing to share', () => {
  assert.equal(sharesYear(NONE), false);
  assert.equal(sharesYear(y({ made: { days: 1, totals: {} } })), true);
  assert.equal(sharesYear(y({ photos: { count: 1, months: [], best: [4] } })), true);
});
