// Core Memories' share pictures (shared/share_core.ts): which memories one starts with, putting them in and leaving them
// out, how they stand on shelves, and that nothing in the sky touches anything else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Feeling } from '../../src/shared/explore.ts';
import { CORE_MOST, coreYears, NO_PICKS, pickCore, type Pickable, shelves, shortTitle, SKY, skySlots, starField, togglePick } from '../../src/shared/share_core.ts';

const m = (id: string, glow: number, shown: Feeling = 'joy', o: Partial<Pickable> = {}): Pickable => ({ id, start: `20${id.slice(0, 2)}-05-01`, kind: 'day', glow, cover: 1, shown, ...o });
const ids = (ms: Pickable[]) => ms.map((x) => x.id);
const ALL = [m('20a', 0.4), m('21b', 0.9), m('21c', 1, 'joy', { cover: null }), m('22d', 0.95, 'anger'), m('23e', 0.8, 'love', { kind: 'talk', cover: null }), m('24f', 0.2, 'calm')];

test('a picture starts with the ones that stand out, photos first; conversations and what was hard start left out', () => {
  assert.deepEqual(ids(pickCore(ALL, NO_PICKS, 12, false)), ['21b', '20a', '24f', '21c']);
  assert.deepEqual(ids(pickCore(ALL, NO_PICKS, 2, false)), ['21b', '20a'], 'at most so many');
  // The page showing one feeling: all of that feeling's are in.
  assert.deepEqual(ids(pickCore([ALL[3]], NO_PICKS, 12, true)), ['22d']);
  // Nothing but those: shown, rather than an empty picture.
  assert.deepEqual(ids(pickCore([ALL[3], ALL[4]], NO_PICKS, 12, false)), ['22d', '23e']);
  assert.deepEqual(pickCore([], NO_PICKS, 12, false), []);
});

test('put in and left out by hand: exactly those, kept to what a style holds, and minded when the years change', () => {
  const start = ids(pickCore(ALL, NO_PICKS, 12, false));
  const without = togglePick(start, NO_PICKS, '20a', 12)!;
  assert.deepEqual(ids(pickCore(ALL, without, 12, false)), ['21b', '24f', '21c'], 'none comes in its place');
  const plus = togglePick(['21b', '24f', '21c'], without, '22d', 12)!;
  assert.deepEqual(new Set(ids(pickCore(ALL, plus, 12, false))), new Set(['21b', '24f', '21c', '22d']));
  assert.ok(ids(pickCore(ALL, plus, 2, false)).includes('22d'), 'the one you put in stays in where there\'s room for fewer');
  // Other years (`on` cleared): chosen again, without the one left out and with the one put in.
  assert.deepEqual(new Set(ids(pickCore(ALL, { ...plus, on: null }, 12, false))), new Set(['21b', '24f', '21c', '22d']));
  // Full, and the last one: nothing changes.
  assert.equal(togglePick(['a', 'b'], NO_PICKS, 'c', 2), null);
  assert.equal(togglePick(['a'], NO_PICKS, 'a', 2), null);
  // Back in: no longer minded as left out.
  assert.deepEqual(togglePick(['21b'], without, '20a', 12), { on: ['21b', '20a'], added: ['20a'], left: [] });
  // Picked ones none of which are in these years: chosen again rather than none.
  assert.deepEqual(ids(pickCore([ALL[0]], { on: ['24f'], added: [], left: [] }, 12, false)), ['20a']);
});

test('on shelves: every one of them, at most three shelves and four to each', () => {
  for (let n = 1; n <= CORE_MOST.shelf; n++) {
    const rows = shelves(n);
    assert.equal(rows.reduce((a, b) => a + b, 0), n);
    assert.ok(rows.length <= 3 && Math.max(...rows) <= 4, `${n}`);
  }
});

test('in the sky: for any number, no orb or title touches another, all inside the picture, the first the biggest', () => {
  for (let n = 1; n <= CORE_MOST.sky; n++) {
    const s = skySlots(n);
    assert.equal(s.length, n);
    assert.ok(s.every((q) => q.d <= s[0].d), 'the first the biggest');
    const label = s.map((q) => ({ x0: q.x - q.w / 2, x1: q.x + q.w / 2, y0: q.y + q.d / 2 + SKY.gap, y1: q.y + q.d / 2 + SKY.gap + SKY.caption }));
    s.forEach((q, i) => {
      assert.ok(q.x - q.d / 2 >= 16 && q.x + q.d / 2 <= SKY.w - 16 && label[i].x0 >= 16 && label[i].x1 <= SKY.w - 16, `${n}: ${i} inside, side to side`);
      assert.ok(q.y - q.d / 2 >= SKY.top && label[i].y1 <= SKY.bottom + 8, `${n}: ${i} between the title and the foot (${label[i].y1})`);
      s.forEach((o, j) => {
        if (j === i) return;
        if (j > i) {
          assert.ok(Math.hypot(q.x - o.x, q.y - o.y) >= (q.d + o.d) / 2 + 8, `${n}: orbs ${i} and ${j}`);
          assert.ok(label[i].x1 <= label[j].x0 || label[j].x1 <= label[i].x0 || label[i].y1 <= label[j].y0 || label[j].y1 <= label[i].y0, `${n}: titles ${i} and ${j}`);
        }
        const b = label[j], dx = Math.max(b.x0 - q.x, 0, q.x - b.x1), dy = Math.max(b.y0 - q.y, 0, q.y - b.y1);
        assert.ok(Math.hypot(dx, dy) >= q.d / 2 + 2, `${n}: orb ${i} and title ${j}`);
      });
    });
  }
});

test('its words: a trip without its country where there\'s little room, and the years they cover', () => {
  assert.equal(shortTitle({ kind: 'trip', title: 'Porto and Lisbon, Portugal', country: 'Portugal' }), 'Porto and Lisbon');
  assert.equal(shortTitle({ kind: 'trip', title: 'London and Paris', country: 'United Kingdom' }), 'London and Paris');
  assert.equal(shortTitle({ kind: 'day', title: 'Lunch, Portugal', country: 'Portugal' }), 'Lunch, Portugal');
  assert.deepEqual(coreYears([m('24a', 1), m('20b', 1), m('22c', 1)]), ['2020', '2024']);
  assert.deepEqual(coreYears([m('24a', 1), m('24b', 1)]), ['2024']);
  assert.deepEqual(coreYears([]), []);
});

test('the stars: the same every time, none on the words', () => {
  const clear = [{ x: 50, y: 50, w: 200, h: 200 }];
  const s = starField(80, 400, 700, clear);
  assert.deepEqual(s, starField(80, 400, 700, clear));
  assert.ok(s.length > 40 && s.every((p) => p.x + p.size < 50 || p.x > 250 || p.y + p.size < 50 || p.y > 250));
});
