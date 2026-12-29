import assert from 'node:assert/strict';
import { test } from 'node:test';
import { achievements, cardBars, type CollectionStats, collected, type SourceStats, TIERS } from '../../src/shared/collection.ts';
import type { SourceView } from '../../src/shared/types.ts';

const v = (id: string, group: SourceView['group'], section: SourceView['section'], records = 0) => ({ id, name: id, group, section, records }) as SourceView;
const stats = (over: Partial<CollectionStats> = {}): CollectionStats => ({
  sources: {}, records: 0, messages: 0, photos: 0, mine: { messages: 0, hours: Array(24).fill(0), streak: [0, null, null] }, first: null, last: null, ...over,
});
const tracks = (a: ReturnType<typeof achievements>) => Object.fromEntries(a.tracks.map((t) => [t.id, t]));
const ones = (a: ReturnType<typeof achievements>) => Object.fromEntries(a.oneOffs.map((o) => [o.id, o]));

test('collected: in the library with records, not a setup check', () => {
  const all = [v('imessage', 'mac', 'done', 10), v('fda', 'setup', 'done', 0), v('notes', 'mac', 'done', 0), v('x', 'web', 'todo')];
  assert.deepEqual(collected(all).map((x) => x.id), ['imessage']);
});

test('tracks climb Bronze to Diamond+, saying how far to the next tier; one-offs are earned or not, and lead to what would earn them', () => {
  const all = [v('imessage', 'mac', 'done', 500), v('notes', 'mac', 'todo'), v('safari', 'mac', 'unavailable'), v('iphone_backup', 'iphone', 'todo'), v('x', 'web', 'todo')];
  const won = achievements(all, null, 500);
  const t = tracks(won);
  assert.deepEqual(Object.keys(t), ['sources', 'records'], 'what needs the stats waits for them');
  assert.deepEqual([t.sources.tier, TIERS[t.sources.tier], t.sources.detail, t.sources.goal], [0, 'Bronze', '1 source', 'Silver at 10 sources']);
  assert.ok(won.tracks.every((x) => !('next' in x)), 'a medal goes nowhere: any source would bring more records');
  assert.equal(t.sources.progress, 0, 'Bronze at 1, Silver at 10: none of the way yet');
  assert.deepEqual([t.records.tier, t.records.goal, t.records.progress], [-1, 'Bronze at 1,000 records', 0.5], 'not yet Bronze: half way to it');
  const o = ones(won);
  assert.deepEqual([o.mac.earned, o.mac.detail, o.mac.next], [false, '1 of 2 from this Mac', { source: 'notes' }], 'what isn\'t on this Mac doesn\'t count; the one left opens');
  assert.deepEqual([o.iphone.earned, o.iphone.next], [false, { source: 'iphone_backup' }]);
  assert.deepEqual([o.account.earned, o.account.next], [false, { source: 'x' }]);
  // Any of several would do: the tab they're in, not the first of them.
  const later = (id: string) => ({ ...v(id, 'web', 'todo'), later: true }) as SourceView;
  assert.deepEqual(ones(achievements([v('discord', 'web', 'todo'), v('x', 'web', 'todo')], null, 0)).account.next, { tab: 'progress' }, 'on your list: in your queue');
  assert.deepEqual(ones(achievements([later('discord'), later('x')], null, 0)).account.next, { tab: 'more' }, 'none added yet');
  assert.equal(ones(achievements([v('x', 'web', 'unavailable')], null, 0)).account.next, undefined);
  // Counted: a tier reached is one, a one-off earned is one; out of six a track, and one a one-off.
  assert.deepEqual([won.earned, won.of], [1, 2 * TIERS.length + 3]);
});

test('from the stats: years back, messages, photos, emails, a writing streak, and when you write (only once it\'s yours)', () => {
  const all = [v('imessage', 'mac', 'done', 200_000), v('photos', 'mac', 'done', 20_000)];
  const hours = Array(24).fill(0);
  hours[23] = 300;
  hours[14] = 700;
  const s = stats({ records: 220_000, messages: 150_000, photos: 120_000, emails: 50, first: '2012-03-01', last: '2026-12-01', mine: { messages: 1000, hours, streak: [120, '2020-01-01', '2020-04-29'] } });
  const won = achievements(all, s, 1_200_000);
  const t = tracks(won);
  assert.deepEqual(won.tracks.map((x) => x.id), ['sources', 'records', 'years', 'messages', 'photos', 'emails', 'streak']);
  assert.deepEqual([TIERS[t.years.tier], t.years.detail, t.years.goal], ['Platinum', 'Back to 2012, 14 years', 'Diamond at 15 years']);
  assert.deepEqual([TIERS[t.messages.tier], t.messages.detail, t.messages.goal], ['Platinum', '150,000 messages', 'Diamond at 250,000 messages']);
  assert.deepEqual([TIERS[t.photos.tier], t.photos.goal, t.photos.progress], ['Diamond+', undefined, undefined], 'the top tier: nothing after it');
  assert.deepEqual([t.emails.tier, t.emails.goal], [-1, 'Bronze at 100 emails']);
  assert.deepEqual([TIERS[t.streak.tier], t.streak.detail], ['Gold', '120 days in a row']);
  assert.deepEqual([TIERS[t.records.tier], t.records.detail], ['Diamond', '1,200,000 records']);
  const o = ones(won);
  assert.deepEqual([o.night.earned, o.night.detail], [true, '1 in 3 of your messages after 11 pm']);
  assert.equal(o.early, undefined, 'not an early bird: not shown at all');
  assert.deepEqual(won.oneOffs.map((x) => [x.id, x.earned]), [['mac', true], ['night', true], ['account', false]], 'earned one-offs first');
  // Only days still to come (a calendar of next year's): no years back, though they have dates.
  assert.deepEqual([tracks(achievements(all, stats({ first: '2199-03-01', last: '2199-03-18' }), 18)).years].map((x) => [x.tier, x.detail]), [[-1, 'All still to come']]);
  assert.equal(tracks(achievements(all, stats(), 18)).years.detail, 'Nothing dated yet');
  // Too few messages to say when you write; no messages of yours, no streak.
  const quiet = achievements(all, stats({ first: '2021-01-01', last: '2026-01-01', messages: 4000, mine: { messages: 0, hours: Array(24).fill(0), streak: [0, null, null] } }), 10);
  assert.equal(tracks(quiet).streak, undefined);
  assert.equal(ones(quiet).night, undefined);
  assert.deepEqual([TIERS[tracks(quiet).years.tier], tracks(quiet).years.goal], ['Gold', 'Platinum at 10 years']);
  // Years back go to today at the latest, though a calendar holds days to come.
  const y = new Date().getFullYear();
  const first = new Date(Date.now() - 6.5 * 365.25 * 864e5).toISOString().slice(0, 10);
  const ahead = tracks(achievements(all, stats({ first, last: `${y + 4}-01-01` }), 10)).years;
  assert.equal(ahead.detail, `Back to ${first.slice(0, 4)}, 6 years`);
});

test('a card\'s bars: a bar a year, the last 15; a bar a month when it covers a year or two', () => {
  const src = (over: Partial<SourceStats>): SourceStats => ({ total: 1, count: 1, unit: ['record', 'records'], years: {}, first: null, last: null, fact: null, ...over });
  assert.deepEqual(cardBars(src({})), { bars: [], span: ' ' }, 'nothing dated yet');
  const long = cardBars(src({ years: { '1998': 2, '2010': 5, '2026': 9 }, first: '1998-04-01', last: '2026-11-30' }));
  assert.deepEqual([long.bars.length, long.bars[0].key, long.bars.at(-1)!.n, long.span], [15, '2012', 9, '1998–2026'], 'years with nothing still get a bar');
  const short = cardBars(src({ years: { '2025': 3, '2026': 4 }, months: { '2025-11': 3, '2026-02': 4 }, first: '2025-11-03', last: '2026-02-10' }));
  assert.deepEqual(short.bars.map((b) => [b.label, b.n]), [['Nov 2025', 3], ['Dec 2025', 0], ['Jan 2026', 0], ['Feb 2026', 4]]);
  assert.equal(short.span, 'Nov 2025–Feb 2026');
  assert.equal(cardBars(src({ years: { '2026': 4 }, months: { '2026-03': 1, '2026-11': 3 }, first: '2026-03-01', last: '2026-11-02' })).span, 'Mar–Nov 2026');
  assert.equal(cardBars(src({ years: { '2026': 4 }, months: { '2026-11': 4 }, first: '2026-11-01', last: '2026-11-02' })).span, 'Nov 2026');
});
