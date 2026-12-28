import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ago, byClock, bytes, count, day, hours, list, moment, range, starts, toCome, waitRange, wall, year } from '../../src/shared/format.ts';
import { inZone } from './helpers.ts';

const NOW = new Date('2026-10-08T12:00:00Z');

test('count and bytes', () => {
  assert.equal(count(1234567), '1,234,567');
  assert.equal(count(3.6), '4');
  assert.equal(bytes(0), '0 B');
  assert.equal(bytes(999), '999 B');
  assert.equal(bytes(6_000_000), '6.0 MB');
  assert.equal(bytes(12_345_678_901), '12 GB');
  assert.equal(bytes(NaN), '0 B');
});

test('waits', () => {
  assert.equal(hours(0.5), 'under an hour');
  assert.equal(hours(1), 'about an hour');
  assert.equal(hours(20), 'about 20 hours');
  assert.equal(hours(30), 'about 30 hours');
  assert.equal(hours(48), 'about 2 days');
  assert.equal(hours(24 * 1.2), 'about 29 hours');
  assert.equal(waitRange([1, 48]), 'an hour to 2 days');
  assert.equal(waitRange([4, 720]), '4 hours to 30 days');
  assert.equal(waitRange([24, 24]), 'a day');
  assert.equal(waitRange([1, 24]), 'an hour to a day', 'not "an hour to 24 hours"');
});

test('a range over New Year is in this Mac\'s days, both ends', () => {
  const local = (y: number, m: number, d: number, h: number) => new Date(y, m, d, h, 20).toISOString();
  assert.equal(range(local(2023, 11, 31, 16), local(2023, 11, 31, 20), NOW), 'Dec 31, 2023', '4 pm to 8 pm on the last day is one day');
  assert.equal(range(local(2023, 11, 31, 16), local(2024, 0, 5, 9), NOW), '2023 to Jan 5, 2024');
});

test('midnight at Greenwich is a whole day, unless it\'s a moment', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    assert.equal(day('2025-01-15T00:00:00Z'), 'Jan 15, 2025', 'an all-day event');
    assert.equal(day(moment('2025-01-15T00:00:00Z')), 'Jan 14, 2025', 'a message sent at 4 pm');
    assert.equal(range('2025-01-15T00:00:00.000000Z', '2025-01-15T00:00:00.002Z', NOW), 'Jan 14, 2025');
    assert.equal(moment('2025-01-15'), '2025-01-15', 'a date stays one');
    assert.equal(moment(null), null);
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});

test('a record\'s time is the clock\'s where it was, wherever this Mac is now', () => {
  const how = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } as const;
  for (const tz of ['Asia/Shanghai', 'America/Los_Angeles', 'Europe/London']) {
    inZone(tz, () => {
      assert.equal(byClock('2024-02-14T22:05:00-06:00', how, 'en-US'), 'Feb 14, 10:05 PM');
      assert.equal(byClock('2024-02-15T04:05:09.250000+00:00', how, 'en-US'), 'Feb 15, 4:05 AM', 'in London in winter, with an offset of none');
      assert.equal(byClock('2024-03-10T02:30:00+09:00', how, 'en-US'), 'Mar 10, 2:30 AM', 'an hour California\'s clocks skipped');
      assert.equal(byClock('2024-02-14T22:05', how, 'en-US'), 'Feb 14, 10:05 PM', 'a clock\'s time alone');
      assert.equal(byClock('2024-02-14', { weekday: 'long' }, 'en-US'), 'Wednesday', 'a day alone');
      assert.deepEqual([day('2023-12-31T22:05:00-06:00'), year('2023-12-31T22:05:00-06:00')], ['Dec 31, 2023', '2023']);
      assert.equal(toCome('2024-02-14T23:59:00-10:00', new Date(2024, 1, 14, 9)), false, 'later today isn\'t a day to come');
      assert.equal(toCome('2024-02-15T00:01:00+14:00', new Date(2024, 1, 14, 9)), true);
      assert.deepEqual([byClock(null, how), byClock('', how), byClock('never', how), wall('2024-13-45')], ['', '', '', null]);
    });
  }
  // A moment alone (the app's own times) is by this Mac's clock.
  assert.equal(inZone('Asia/Shanghai', () => byClock('2024-02-15T04:05:00Z', how, 'en-US')), 'Feb 15, 12:05 PM');
  assert.equal(inZone('America/Chicago', () => byClock('2024-02-15T04:05:00.000Z', how, 'en-US')), 'Feb 14, 10:05 PM');
});

test('ago', () => {
  assert.equal(ago(new Date(NOW.getTime() - 30_000).toISOString(), NOW), 'just now');
  assert.equal(ago(new Date(NOW.getTime() - 20 * 60_000).toISOString(), NOW), '20 min ago');
  assert.equal(ago(new Date(NOW.getTime() - 5 * 3600_000).toISOString(), NOW), '5 h ago');
  assert.equal(ago(new Date(NOW.getTime() - 40 * 3600_000).toISOString(), NOW), 'yesterday');
  assert.equal(ago(new Date(NOW.getTime() - 7 * 86400_000).toISOString(), NOW), '7 days ago');
  assert.equal(ago('nonsense', NOW), '');
  assert.equal(ago(undefined, NOW), '');
  assert.equal(ago(new Date(NOW.getTime() + 60_000).toISOString(), NOW), 'just now', 'clock skew is not negative time');
});

test('dates and ranges', () => {
  assert.equal(day('2026-09-01T10:00:00+00:00'), 'Sep 1, 2026');
  assert.equal(range('2015-03-01T00:00:00Z', '2026-10-06T00:00:00Z', NOW), '2015 to now');
  assert.equal(range('2032-03-01T12:00:00Z', '2032-03-18T12:00:00Z', NOW), 'Mar 1 to Mar 18, 2032', 'all still to come');
  assert.equal(range('2015-03-01T00:00:00Z', '2026-01-05T12:00:00Z', NOW), '2015 to Jan 5, 2026');
  assert.equal(range(null, null, NOW), '');
  assert.equal(range('2015-03-01T00:00:00Z', null, NOW), '2015');
  assert.equal(range('2024-01-01T12:00:00Z', '2024-01-01T12:00:00Z', NOW), 'Jan 1, 2024', 'one day: said once');
  assert.equal(range('2024-03-03T12:00:00Z', '2024-06-01T12:00:00Z', NOW), 'Mar 3 to Jun 1, 2024', 'one year: the year said once');
});

test('list', () => {
  assert.equal(list([]), '');
  assert.equal(list(['a']), 'a');
  assert.equal(list(['a', 'b']), 'a and b');
  assert.equal(list(['a', 'b', 'c']), 'a, b and c');
});

test('where a history starts, or when it\'s all still to come', () => inZone('America/Los_Angeles', () => {
  assert.deepEqual(starts('2015-03-01T12:00:00Z', NOW), { label: 'Since', value: '2015' });
  assert.deepEqual(starts('2032-03-01T17:00:00Z', NOW, 'Going back to'), { label: 'Coming up', value: 'Mar 1, 2032' });
  assert.deepEqual(starts('2032-03-01', NOW), { label: 'Coming up', value: 'Mar 1, 2032' }, 'a whole day');
  assert.deepEqual(starts('2026-10-08', NOW), { label: 'Since', value: '2026' }, 'today isn\'t still to come');
  assert.deepEqual(starts(null, NOW), { label: 'Since', value: '' });
}));
