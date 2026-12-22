import assert from 'node:assert/strict';
import { test } from 'node:test';

import { edgeFades } from '../../src/renderer/edge_fades.ts';

const cards = Array.from({ length: 6 }, (_, i) => ({ x: 14 + i * 242, w: 228 }));

test('A whole card at an edge doesn\'t fade; one going out of sight does, up to 56px', () => {
  assert.deepEqual(edgeFades(cards, 0, 740), [0, 0], 'at the start: the first card is whole, and so is the third');
  assert.equal(edgeFades(cards, 24, 700)[0], 10, 'a little cut off, a little faded');
  assert.equal(edgeFades(cards, 114, 854)[0], 56);
  assert.equal(edgeFades(cards, 232, 972)[0], 24, 'nearly gone: only what\'s left of it, and the gap');
  assert.equal(edgeFades(cards, 256, 996)[0], 0, 'the next card at the edge, whole');
  assert.equal(edgeFades(cards, 0, 600)[1], 56, 'cut off at the right');
});

test('Going by, it never covers the card after the one that\'s cut off', () => {
  for (let x = 0; x < 900; x++) {
    const [l] = edgeFades(cards, x, x + 740);
    const next = cards.find((c) => c.x >= x)!;
    assert.ok(l <= next.x - x + 1e-9 || !cards.some((c) => c.x < x && c.x + c.w > x), `${x}: ${l}`);
  }
});
