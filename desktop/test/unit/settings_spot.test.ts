import assert from 'node:assert/strict';
import { test } from 'node:test';
import { besideSettings, readSpot } from '../../src/shared/settings_spot.ts';

const SCREEN = { x: 0, y: 33, width: 1710, height: 1000 };
const PANEL = { width: 400, height: 84 };

test('where System Settings is, as it\'s told', () => {
  assert.deepEqual(readSpot('24 52 723 600 1'), { x: 24, y: 52, width: 723, height: 600, front: true });
  assert.equal(readSpot('24 52 723 600 0')!.front, false);
  for (const none of ['-', '', '24 52', '24 52 0 600 1', 'a b c d e']) assert.equal(readSpot(none), null, none);
});

test('the panel goes under the list, over its bottom edge when there\'s no room, and never off the screen', () => {
  const at = besideSettings({ x: 300, y: 80, width: 723, height: 600 }, PANEL, SCREEN);
  assert.deepEqual(at, { x: 300 + 215 + (723 - 215 - 400) / 2, y: 690, ...PANEL });
  const tall = besideSettings({ x: 300, y: 52, width: 723, height: 960 }, PANEL, SCREEN);
  assert.equal(tall.y, 52 + 960 - 84 - 10);
  for (const x of [-500, 1500]) {
    const edge = besideSettings({ x, y: 80, width: 723, height: 600 }, PANEL, SCREEN);
    assert.ok(edge.x >= 0 && edge.x + edge.width <= 1710, String(edge.x));
  }
  // A second screen to the left has its own corner.
  assert.ok(besideSettings({ x: -1400, y: 80, width: 723, height: 600 }, PANEL, { x: -1440, y: 0, width: 1440, height: 900 }).x < 0);
});
