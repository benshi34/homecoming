// Moving and Sleep's share pictures (shared/share_moving.ts): what a year's picture shows, which months are still to
// come and which have no steps, what a big day is called, and the globe's land.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Movement } from '../../src/shared/explore.ts';
import { dayTitle, globeLand, movedIn } from '../../src/shared/share_moving.ts';

const day = (date: string, steps: number, km: number | null = 8) => ({ date, steps, km, rowid: 1, place: null, trip: false });
const data = {
  days: 400, avg: 8100, km: 3000, goal: 10000,
  years: {
    2025: { days: 300, avg: 9000, steps: 1, km: 2400, flights: 0, best: day('2025-05-03', 21000), top_days: [day('2025-05-03', 21000), day('2025-08-09', 17000)] },
    2024: { days: 100, avg: 5400, steps: 1, km: null, flights: 0, best: day('2024-12-24', 14000) },
  },
  months: { '2024-11': 5000, '2024-12': 5800, '2025-01': 9000, '2025-02': 0, '2025-03': 12000 },
  top_days: [day('2025-05-03', 21000), day('2025-08-09', 17000), day('2024-12-24', 14000)],
  sleep: { nights: 90 },
} as unknown as Movement;

test('a year\'s steps: its months, the ones without steps, and the ones still to come', () => {
  const y = movedIn(data, '2025', '2025-04');
  assert.deepEqual([y.title, y.years, y.avg, y.km, y.goal], ['2025', ['2025'], 9000, 2400, 10000]);
  assert.deepEqual(y.rows, [{ year: '2025', months: [9000, null, 12000, null, ...Array(8).fill('ahead')] }]);
  assert.deepEqual(y.days.map((d) => d.date), ['2025-05-03', '2025-08-09']);
});

test('every year, the oldest first', () => {
  const all = movedIn(data, 'all', '2026-01');
  assert.deepEqual([all.title, all.years, all.avg, all.km], ['2024–2025', ['2024', '2025'], 8100, 3000]);
  assert.deepEqual(all.rows.map((r) => r.year), ['2024', '2025']);
  assert.ok(all.rows.every((r) => r.months.length === 12 && !r.months.includes('ahead')));
  assert.equal(all.days.length, 3);
  assert.equal(movedIn({ ...data, years: { 2025: data.years[2025] } }, 'all', '2026-01').title, '2025', 'one year is that year');
});

test('a year with no list of days has its biggest; one with no distance says none', () => {
  const y = movedIn(data, '2024', '2026-01');
  assert.deepEqual(y.days.map((d) => d.steps), [14000]);
  assert.equal(y.km, null);
  assert.ok(!JSON.stringify([y, movedIn(data, 'all', '2026-01')]).includes('nights'), 'nothing about sleep');
});

test('what a big day is called', () => {
  assert.equal(dayTitle(0, null), 'My biggest day');
  assert.equal(dayTitle(2, '2025'), 'My third biggest day of 2025');
});

test('the globe: land in front is drawn, land behind isn\'t, and land over the edge is cut there', () => {
  const box = (lon: number, lat: number, half: number): [number, number][] => [[lon - half, lat - half], [lon - half, lat + half], [lon + half, lat + half], [lon + half, lat - half], [lon - half, lat - half]];
  const front = globeLand([box(0, 0, 10)], 0, 0, 100);
  assert.match(front, /^M-17\.\d,17\.\dL[^A]*Z$/);
  assert.equal(globeLand([box(180, 0, 10)], 0, 0, 100), '');
  assert.equal(globeLand([box(0, 0, 0.3)], 0, 0, 100), '', 'too small to see');
  const over = globeLand([box(90, 0, 20)], 0, 0, 100);
  assert.match(over, /A100,100 0 0 /, 'it follows the edge');
  const far = [...over.matchAll(/(-?[\d.]+),(-?[\d.]+)(?=[LAZ ]|$)/g)].map((m) => Math.hypot(+m[1], +m[2])).filter((d) => d < 141);
  assert.ok(far.length > 3 && Math.max(...far) <= 100.2, `nothing outside it: ${Math.max(...far)}`);
});
