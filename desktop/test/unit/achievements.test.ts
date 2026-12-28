import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newAwards, QUIPS, quipKey } from '../../src/shared/achievements.ts';
import { achievements, type CollectionStats, STEPS, TIERS } from '../../src/shared/collection.ts';
import type { SourceView } from '../../src/shared/types.ts';

const v = (id: string, group: SourceView['group'], section: SourceView['section'], records = 0) => ({ id, name: id, group, section, records }) as SourceView;
const stats = (over: Partial<CollectionStats> = {}): CollectionStats => ({
  sources: {}, records: 0, messages: 0, photos: 0, mine: { messages: 0, hours: Array(24).fill(0), streak: [0, null, null] }, first: null, last: null, ...over,
});
const all = [v('imessage', 'mac', 'done', 500), v('notes', 'mac', 'todo'), v('iphone_backup', 'iphone', 'done', 3)];

test('every tier of every medal, and every one-off, has a name and a line of its own', () => {
  const medals = Object.entries(STEPS).flatMap(([id, steps]) => steps.map((n) => `${id}:${n}`));
  assert.equal(medals.length, Object.keys(STEPS).length * TIERS.length);
  assert.deepEqual(Object.keys(QUIPS).sort(), [...medals, 'mac', 'iphone', 'account', 'night', 'early'].sort(), 'none without, and none for a tier there isn\'t');
  for (const what of ['name', 'line'] as const) {
    const said = Object.values(QUIPS).map((q) => q[what]);
    assert.equal(new Set(said).size, said.length, `no ${what} twice`);
  }
  for (const [k, q] of Object.entries(QUIPS)) {
    assert.ok(q.name.length <= 30 && q.line.length <= 100, `${k}: short enough to get at a glance`);
    assert.doesNotMatch(q.name + q.line, /['"]|—/, `${k}: curly quotes, no dashes`);
  }
});

test('new ones: a card for each medal at its highest tier, counting the ones on the way; the grandest last', () => {
  const won = achievements(all, stats({ messages: 60_000, photos: 150 }), 1500);
  const first = newAwards(won, new Set());
  assert.deepEqual(first.map((a) => quipKey(a)), ['iphone', 'sources:1', 'records:1000', 'photos:100', 'messages:50000']);
  assert.deepEqual(first.at(-1)!.fresh, ['messages:1000', 'messages:10000', 'messages:50000']);
  assert.equal(first.at(-1)!.takes[2], '50,000 messages');
  assert.equal(first.reduce((n, a) => n + a.fresh.length, 0), won.earned, 'as many as Collected counts');
  // Shown once: only what's been earned since comes back.
  const seen = new Set(first.flatMap((a) => a.fresh));
  assert.deepEqual(newAwards(won, seen), []);
  const later = newAwards(achievements(all, stats({ messages: 60_000, photos: 1500 }), 1500), seen);
  assert.deepEqual(later.map((a) => [quipKey(a), a.fresh]), [['photos:1000', ['photos:1000']]]);
  // A source taken out and put back earns nothing twice.
  assert.deepEqual(newAwards(achievements(all, stats({ messages: 10 }), 1500), seen), []);
});
