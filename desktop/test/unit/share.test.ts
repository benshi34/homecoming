// Share pictures (shared/share.ts): first names, which years show and the timeline's stretch, the ribbons, the file's name.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstNames, fitPack, fitRange, longestFirst, packCircles, ribbons, runs, shareFileName, yearsShown } from '../../src/shared/share.ts';

test('first names, told apart when two share one', () => {
  const names = ['Grace Hopper', 'Sam Okafor', 'Sam Kim', 'Mom', '+1 (415) 555-0134', '🌸 Hana Sato', 'Ada'];
  assert.deepEqual([...firstNames(names).values()], ['Grace', 'Sam O.', 'Sam K.', 'Mom', '+1 (415) 555-0134', 'Hana', 'Ada']);
  // The same person twice on a picture (closest in two years) isn't two people with one first name.
  assert.equal(firstNames(['Sam Okafor', 'Sam Okafor']).get('Sam Okafor'), 'Sam');
});

test('years: a range, either way round, at most so many, the latest kept', () => {
  const all = ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026'];
  assert.deepEqual(yearsShown(all, null, null, 10), all);
  assert.deepEqual(yearsShown(all, null, null, 3), ['2024', '2025', '2026']);
  assert.deepEqual(yearsShown(all, '2020', '2022', 10), ['2020', '2021', '2022']);
  assert.deepEqual(yearsShown(all, '2022', '2020', 10), ['2020', '2021', '2022'], 'from after to');
  assert.deepEqual(yearsShown(all, '1999', null, 2), ['2025', '2026'], 'a year it doesn\'t have is the end');
});

test('the timeline\'s stretch: the end moved stays inside, and pushes the other rather than pass it or stretch too far', () => {
  assert.deepEqual(fitRange(2, 5, 'from', 8, 8), [2, 5]);
  assert.deepEqual(fitRange(-3, 5, 'from', 8, 8), [0, 5], 'inside the timeline');
  assert.deepEqual(fitRange(2, 11, 'to', 8, 8), [2, 7]);
  assert.deepEqual(fitRange(6, 4, 'from', 8, 8), [6, 6], 'the first year past the last pushes it');
  assert.deepEqual(fitRange(3, 1, 'to', 8, 8), [1, 1], 'and the other way');
  assert.deepEqual(fitRange(0, 7, 'from', 8, 5), [0, 4], 'five years at most: the last year comes along');
  assert.deepEqual(fitRange(0, 7, 'to', 8, 5), [3, 7], 'or the first');
  assert.deepEqual(fitRange(0.4, 6.8, 'from', 8, 5), [0.4, 4.4], 'part way, while dragged');
});

test('ribbons: each person in a top, where they were each year, and the runs a ribbon is drawn through', () => {
  const p = (key: string, messages: number) => ({ key, name: key.toUpperCase(), messages });
  const circle = { 2020: [p('a', 9), p('b', 5), p('c', 1)], 2021: [p('b', 8), p('a', 7)], 2022: [p('c', 6), p('a', 2)], 2023: [p('a', 4), p('c', 3)] };
  const r = ribbons(circle, ['2020', '2021', '2022', '2023'], 2);
  assert.deepEqual(r.map((x) => x.key), ['a', 'b', 'c'], 'in the order they first come in');
  const a = r.find((x) => x.key === 'a')!;
  assert.deepEqual(a.at, [{ col: 0, rank: 0 }, { col: 1, rank: 1 }, { col: 2, rank: 1 }, { col: 3, rank: 0 }]);
  assert.equal(a.messages, 22);
  const c = r.find((x) => x.key === 'c')!;
  assert.deepEqual(c.at, [{ col: 2, rank: 0 }, { col: 3, rank: 1 }], 'third in 2020 is out of a top two');
  assert.deepEqual(runs([{ col: 0, rank: 1 }, { col: 1, rank: 0 }, { col: 3, rank: 2 }]).map((x) => x.map((y) => y.col)), [[0, 1], [3]], 'a year out breaks it');
});

test('file name: what it is and its years', () => {
  assert.equal(shareFileName('My People', ['2019', '2020', '2026']), 'My People 2019–2026.png');
  assert.equal(shareFileName('My People', ['2026']), 'My People 2026.png');
  assert.equal(shareFileName('A/B: C', []), 'A-B- C.png');
});

test('circles packed: none overlapping, each touching the pack, the largest in the middle, and fitted to a frame', () => {
  const rs = [40, 30, 28, 22, 20, 18, 15, 12, 10, 9, 8, 6];
  const at = packCircles(rs, 2, 1.4);
  assert.deepEqual(at[0], { x: 0, y: 0 });
  for (let i = 0; i < rs.length; i++) {
    for (let j = i + 1; j < rs.length; j++) assert.ok(Math.hypot(at[i].x - at[j].x, at[i].y - at[j].y) >= rs[i] + rs[j] + 2 - 1e-6, `${i} and ${j} apart`);
    if (i) assert.ok(at.some((q, j) => j !== i && Math.abs(Math.hypot(at[i].x - q.x, at[i].y - q.y) - rs[i] - rs[j] - 2) < 1e-6), `${i} touches another`);
  }
  assert.deepEqual(packCircles(rs, 2, 1.4), at, 'the same every time');
  const { k, at: fit } = fitPack(at, rs, 480, 360);
  for (let i = 0; i < rs.length; i++) {
    assert.ok(fit[i].x - rs[i] * k >= -1e-6 && fit[i].x + rs[i] * k <= 480 + 1e-6, 'inside across');
    assert.ok(fit[i].y - rs[i] * k >= -1e-6 && fit[i].y + rs[i] * k <= 360 + 1e-6, 'inside down');
  }
  assert.deepEqual(packCircles([], 2), []);
  assert.deepEqual(fitPack([], [], 100, 100), { k: 1, at: [] });
});

test('the longest run of years one person was closest', () => {
  const p = (key: string) => ({ key, name: key.toUpperCase(), messages: 1 });
  const circle = { 2020: [p('a')], 2021: [p('b')], 2022: [p('b')], 2023: [p('b')], 2024: [p('a')], 2025: [] };
  assert.deepEqual(longestFirst(circle, ['2020', '2021', '2022', '2023', '2024']), { key: 'b', name: 'B', years: 3 });
  assert.deepEqual(longestFirst(circle, ['2023', '2024']), { key: 'b', name: 'B', years: 1 }, 'a tie: the first');
  assert.equal(longestFirst(circle, ['2025']), null);
});
