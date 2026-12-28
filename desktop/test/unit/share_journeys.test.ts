// Journeys' share pictures (shared/share_journeys.ts): how far, the routes and their lights, a name on a board, and the
// board's lines, from one journey to a hundred.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Leg } from '../../src/shared/explore.ts';
import { boardLines, boardName, howFar, legKey, legPlace, longestFirst, routesOf } from '../../src/shared/share_journeys.ts';

const PLACES: Record<string, [number, number, string]> = {
  Chicago: [41.9, -87.6, 'United States'], Oslo: [59.9, 10.7, 'Norway'], Madison: [43.1, -89.4, 'United States'], Lima: [-12, -77, 'Peru'],
};
const end = (place: string) => ({ place, lat: PLACES[place][0], lon: PLACES[place][1], country: PLACES[place][2] });
let row = 1;
const leg = (from: string, to: string, arrived: string, km: number, flew = km > 700): Leg => ({ from: end(from), to: end(to), left: arrived, arrived, km, flew, from_rowid: row++, to_rowid: row++ });

test('an end is a city, or its country: never a street', () => {
  assert.equal(legPlace(end('Oslo')), 'Oslo');
  assert.equal(legPlace({ ...end('Oslo'), place: '12 Example Street' }), 'Norway');
  assert.equal(legPlace({ ...end('Oslo'), place: null, country: null }), 'Somewhere');
});

test('how far, and how many times around the Earth once it\'s at least one', () => {
  assert.deepEqual(howFar([leg('Chicago', 'Madison', '2024-01-02', 196.4), leg('Madison', 'Chicago', '2024-01-05', 196.4)]), { km: 393, laps: null });
  assert.deepEqual(howFar([leg('Chicago', 'Oslo', '2024-01-02', 40074)]).laps, null);
  assert.equal(howFar([leg('Chicago', 'Oslo', '2024-01-02', 40100)]).laps, 1);
  assert.equal(howFar([leg('Chicago', 'Oslo', '2024-01-02', 80000)]).laps, 2);
});

test('the longest first, the newer of two as long', () => {
  const a = leg('Chicago', 'Oslo', '2023-01-02', 6500), b = leg('Oslo', 'Chicago', '2023-02-02', 6500), c = leg('Chicago', 'Madison', '2024-01-02', 196);
  assert.deepEqual(longestFirst([c, b, a]).map(legKey), [b, a, c].map(legKey));
  assert.deepEqual(longestFirst([a, c, b]).map(legKey), [b, a, c].map(legKey), 'whatever order they come in');
});

test('the routes once each, however often and either way; the lights by how often', () => {
  const { routes, lights } = routesOf([leg('Chicago', 'Oslo', '2024-01-02', 6500), leg('Oslo', 'Chicago', '2024-01-09', 6500), leg('Chicago', 'Madison', '2024-02-02', 196), leg('Madison', 'Chicago', '2024-02-05', 196, true)]);
  assert.deepEqual(routes.map((r) => [legPlace(r.from), legPlace(r.to), r.n, r.flew]), [['Chicago', 'Oslo', 2, true], ['Chicago', 'Madison', 2, true]]);
  assert.deepEqual(lights.map((l) => [l.name, l.n]), [['Chicago', 4], ['Oslo', 2], ['Madison', 2]]);
});

test('a name on the board: whole words that fit, no small word left hanging, and one long word cut short', () => {
  assert.equal(boardName('San Francisco', 14), 'SAN FRANCISCO');
  assert.equal(boardName('San Cristóbal de las Casas', 14), 'SAN CRISTÓBAL');
  assert.equal(boardName('Santiago de Compostela', 14), 'SANTIAGO');
  assert.equal(boardName('Saint Vincent and the Grenadines', 14), 'SAINT VINCENT');
  assert.equal(boardName('Llanfairpwllgwyngyll', 14), 'LLANFAIRPWLLG.');
  for (const n of ['A', 'Ho Chi Minh City', 'Trinidad and Tobago', 'Newcastle upon Tyne', 'Petropavlovsk-Kamchatsky', 'München']) assert.ok([...boardName(n, 14)].length <= 14, n);
});

test('the board: in the order you went, a line for each year when there\'s more than one, the latest kept', () => {
  const year = [leg('Chicago', 'Oslo', '2024-03-02', 6500), leg('Oslo', 'Chicago', '2024-03-12', 6500), leg('Chicago', 'Madison', '2024-05-01', 196)];
  const one = boardLines([...year].reverse(), 21);
  assert.deepEqual(one.lines.map((l) => ('year' in l ? l.year : l.place)), ['Oslo', 'Chicago', 'Madison'], 'one year needs no line of its own');
  assert.equal(one.left, 0);
  const two = boardLines([leg('Madison', 'Lima', '2025-01-02', 6100), ...[...year].reverse()], 21);
  assert.deepEqual(two.lines.map((l) => ('year' in l ? l.year : l.place)), ['2024', 'Oslo', 'Chicago', 'Madison', '2025', 'Lima']);
  // A hundred journeys over ten years, on boards of every length: never more lines than there are, each year's over its
  // own, the newest at the foot, and every one counted.
  const names = Object.keys(PLACES);
  const many = Array.from({ length: 100 }, (_, i) => leg(names[i % 4], names[(i + 1) % 4], new Date(Date.UTC(2016, 0, 3 + i * 37)).toISOString().slice(0, 10), 1000 + i)).reverse();
  for (let max = 2; max <= 130; max++) {
    const { lines, left } = boardLines(many, max);
    assert.ok(lines.length <= max && lines.length >= Math.min(max - 1, 100), `${lines.length} of ${max}`);
    assert.equal(lines.filter((l) => 'date' in l).length + left, 100);
    assert.ok('year' in lines[0], 'a year first');
    let y = '', was = '';
    for (const l of lines) {
      if ('year' in l) {
        assert.ok(l.year > y);
        y = l.year;
      } else {
        assert.equal(l.date.slice(0, 4), y);
        assert.ok(l.date > was);
        was = l.date;
      }
    }
    assert.equal(was, many[0].arrived, 'the newest last');
  }
  assert.deepEqual(boardLines([], 21), { lines: [], left: 0 });
});
