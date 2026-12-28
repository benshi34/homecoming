import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gettingReady, howFar, leftText, steady, stillComing, stuck } from '../../src/shared/ready.ts';
import type { JobView, SourceView } from '../../src/shared/types.ts';

const T0 = Date.parse('2026-12-27T12:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const job = (o: Partial<JobView>): JobView => ({ id: 'job-1', kind: 'connectors', label: '', sourceIds: [], connectors: ['imessage', 'photos'], state: 'running',
  plan: { imessage: 10, photos: 20, build_index: 10 }, took: {}, startedAt: at(0), ...o });

test('how far: by what each reader takes, the index last', () => {
  assert.equal(howFar(job({ plan: undefined }), T0), null, 'not said yet');
  assert.equal(howFar(job({ state: 'queued' }), T0), null);
  assert.deepEqual(howFar(job({}), T0), { share: 0, left: 40 });
  const half = howFar(job({ current: 'photos', currentAt: at(10), took: { imessage: 10 } }), T0 + 20_000)!;
  assert.equal(half.share, 0.5);
  assert.equal(Math.round(half.left), 20);
});

test('a Mac twice as slow: the time left says so', () => {
  const slow = howFar(job({ current: 'photos', currentAt: at(20), took: { imessage: 20 } }), T0 + 20_000)!;
  assert.equal(slow.share, 0.25);
  assert.ok(slow.left > 40 && slow.left < 60, String(slow.left)); // 30 at a recent Mac's speed
});

test('one that takes longer than it should: still moving, never done, and time left', () => {
  const s = [10, 20, 60, 600].map((t) => howFar(job({ current: 'imessage', currentAt: at(0) }), T0 + t * 1000)!);
  for (let i = 1; i < s.length; i++) assert.ok(s[i].share >= s[i - 1].share);
  assert.ok(s[3].share <= 0.25 && s[3].left >= 29, JSON.stringify(s[3]));
});

test('one that says how far it is: by its own count', () => {
  const mail = (done: number, t: number) => howFar(job({ connectors: ['mail_app'], plan: { mail_app: 100, build_index: 10 }, current: 'mail_app', currentAt: at(0), through: { done, total: 1000 } }), T0 + t * 1000)!;
  assert.ok(Math.abs(mail(500, 50).left - 60) < 1);
  assert.ok(mail(500, 100).left > 100, 'at half the speed');
});

test('one that failed is over', () => {
  assert.equal(howFar(job({ current: 'photos', currentAt: at(3), took: { imessage: 3 } }), T0 + 3000)!.share, 0.25);
});

test('what\'s shown never goes back, and its time only up when it was well out', () => {
  assert.deepEqual(steady({ share: 0.5, left: 30 }, { share: 0.4, left: 34 }), { share: 0.5, left: 30 });
  assert.deepEqual(steady({ share: 0.5, left: 30 }, { share: 0.5, left: 90 }), { share: 0.5, left: 90 });
  assert.deepEqual(steady({ share: 0.5, left: 30 }, { share: 0.6, left: 20 }), { share: 0.6, left: 20 });
  assert.deepEqual(steady({ share: 0.5, left: 30 }, null), { share: 0.5, left: 30 }, 'between two runs: as it was');
});

test('the time left, in words', () => {
  assert.deepEqual([200, 91, 80, 51, 50, 31, 8, 4, 0].map(leftText), ['About 3 minutes left', 'About 2 minutes left', 'About a minute left', 'About a minute left',
    'About 50 seconds left', 'About 40 seconds left', 'About 10 seconds left', 'Almost done', 'Almost done']);
});

test('what setting up waits for: this Mac\'s first read, not Mail\'s own run after it, nor one read again', () => {
  const v = (id: string, o: Partial<SourceView>) => ({ id, group: 'mac', section: 'working', records: 0, ...o }) as SourceView;
  assert.equal(gettingReady([], [job({ first: true })], true), true);
  assert.equal(gettingReady([v('imessage', { section: 'done' }), v('apple_mail', {})], [job({ connectors: ['mail_app'] })], true), false);
  assert.equal(gettingReady([v('imessage', { section: 'todo' })], [], true), true, 'about to be read');
  assert.equal(gettingReady([v('imessage', { section: 'todo' })], [], false), false, 'reading by itself is off');
  assert.equal(gettingReady([v('imessage', { section: 'todo', blockedBy: 'fda' })], [], true), false);
  assert.match(stillComing([v('apple_mail', {})]), /^Mail is still being read/);
  assert.equal(stillComing([v('apple_mail', { ranAt: at(0) })]), '', 'read again');
  assert.match(stillComing([v('iphone_backup', { group: 'iphone' })]), /^Your iPhone is still being read/);
  assert.match(stillComing([v('apple_mail', {}), v('iphone_backup', { group: 'iphone' })]), /^Mail and your iPhone are still being read/);
  assert.equal(stillComing([v('iphone_backup', { group: 'iphone', needsYou: true })]), '', 'it needs you: not coming by itself');
});

test('stuck: the first read, on the same source for far longer than it should take', () => {
  const on = (o: Partial<JobView>, minutes: number) => stuck([job({ first: true, current: 'photos', currentAt: at(0), ...o })], T0 + minutes * 60_000);
  assert.equal(on({}, 9), false);
  assert.equal(on({}, 11), true);
  assert.equal(on({ plan: { photos: 600 } }, 60), false, 'a big library, said to take ten minutes');
  assert.equal(on({ plan: { photos: 600 } }, 81), true);
  assert.equal(on({ first: false }, 60), false, 'not what setting up waits for');
  assert.equal(on({ state: 'queued' }, 60), false);
});
