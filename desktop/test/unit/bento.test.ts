import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOME_TILES, pack, type Placed, type Shape } from '../../src/shared/bento.ts';

// Every cell of the grid's rows taken by exactly one tile.
function assertNoGaps(placed: Placed[], cols: number, what: string) {
  const rows = Math.max(0, ...placed.map((p) => p.row + p.h));
  const seen = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (const p of placed) {
    assert.ok(p.col >= 0 && p.col + p.w <= cols, `${what}: inside the grid`);
    for (let y = p.row; y < p.row + p.h; y++) for (let x = p.col; x < p.col + p.w; x++) seen[y][x]++;
  }
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) assert.equal(seen[y][x], 1, `${what}: cell ${y},${x}`);
}

const shapes = (ids: string[]) => ids.map((id) => HOME_TILES[id]);
const ALL = Object.keys(HOME_TILES);

test('the home in its own order fits three columns as it always has: no tile grows', () => {
  const placed = pack(shapes(ALL), 3);
  assertNoGaps(placed, 3, 'home');
  ALL.forEach((id, i) => {
    const s = HOME_TILES[id];
    assert.deepEqual([placed[i].w, placed[i].h], [s.w === 'full' ? 3 : s.w, s.h], id);
  });
});

test('in two columns, the one gap the home used to leave is closed', () => {
  const placed = pack(shapes(ALL), 2);
  assertNoGaps(placed, 2, 'narrow home');
  assert.equal(placed[ALL.indexOf('firsts')].w, 2, 'Firsts takes the whole row it was alone on');
});

test('tiles placed as the dense grid places them', () => {
  const s = (w: Shape['w'], h = 1): Shape => ({ w, h });
  // a wide tile that can't fit beside a narrow one goes below it, and a later narrow one fills in beside
  assert.deepEqual(pack([s(1), s(3), s(1)], 3).map((p) => [p.row, p.col]), [[0, 0], [1, 0], [0, 1]]);
  // too wide for the grid: as wide as the grid
  assert.deepEqual(pack([s(5)], 2)[0], { w: 2, h: 1, row: 0, col: 0 });
  assert.deepEqual(pack([], 3), []);
});

test('a gap is closed by widening the tile to its left, or else lengthening the one above', () => {
  // People alone: as wide as the row, both rows tall
  assert.deepEqual(pack(shapes(['people']), 3)[0], { w: 3, h: 2, row: 0, col: 0 });
  // People, then Curiosity beside it: Curiosity widens, then grows down beside People
  const [people, curiosity] = pack(shapes(['people', 'curiosity']), 3);
  assert.deepEqual(people, { w: 1, h: 2, row: 0, col: 0 });
  assert.deepEqual(curiosity, { w: 2, h: 2, row: 0, col: 1 });
});

test('whatever is pinned, the pinned tiles and the rest each fill their grid with no gaps', () => {
  // Every set of one or two pinned tiles, in either order, and a few longer ones.
  const sets: string[][] = [];
  for (const a of ALL) {
    sets.push([a]);
    for (const b of ALL) if (b !== a) sets.push([a, b]);
  }
  sets.push(['curiosity', 'people', 'watching'], ['stream', 'firsts', 'on-this-day', 'groups'], [...ALL].reverse(), ALL.filter((_, i) => i % 2));
  for (const pinned of sets) {
    const rest = ALL.filter((id) => !pinned.includes(id));
    for (const cols of [3, 2]) {
      assertNoGaps(pack(shapes(pinned), cols), cols, `pinned ${pinned.join(', ')} in ${cols}`);
      assertNoGaps(pack(shapes(rest), cols), cols, `the rest, with ${pinned.join(', ')} pinned, in ${cols}`);
    }
  }
});
