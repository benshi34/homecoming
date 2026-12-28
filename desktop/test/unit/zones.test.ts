// The zones this Mac has been in (main/zones.ts), and that every Python gets them (connectors/zones.py reads UMP_ZONES).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalize } from '../../src/main/store.ts';
import { type Been, macZone, noteZone, zoneSet } from '../../src/main/zones.ts';

test('the zone this Mac is in, or the one a test gives it', () => {
  assert.equal(macZone({}, () => '/private/var/db/timezone/tz/2026a.1.0/zoneinfo/Asia/Shanghai'), 'Asia/Shanghai');
  assert.equal(macZone({ UMP_TZ: 'America/Chicago' }, () => '/zoneinfo/Asia/Shanghai'), 'America/Chicago');
  assert.equal(macZone({}, () => '/etc/localtime'), null);
  assert.equal(macZone({}, () => { throw new Error('gone'); }), null);
});

test('a zone is noted when it changes, and only then', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 9, 8, h));
  const home = noteZone([], 'America/Chicago', at(1));
  assert.deepEqual(home, [['2026-10-08T01:00:00.000Z', 'America/Chicago']]);
  assert.equal(noteZone(home, 'America/Chicago', at(2)), home, 'the same list: nothing to save');
  assert.equal(noteZone(home, null, at(2)), home, 'not known just now');
  const away = noteZone(home, 'Asia/Shanghai', at(3));
  assert.deepEqual(away.map(([, z]) => z), ['America/Chicago', 'Asia/Shanghai']);
  assert.deepEqual(noteZone(away, 'America/Chicago', at(4)).map(([, z]) => z), ['America/Chicago', 'Asia/Shanghai', 'America/Chicago'], 'and back');
});

test('it\'s dated from when macOS set it, with Homecoming open or not', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 9, 8, h)), iso = (h: number) => at(h).toISOString();
  const home: Been[] = [[iso(1), 'America/Chicago']];
  assert.deepEqual(noteZone(home, 'Asia/Shanghai', at(9), at(4)), [...home, [iso(4), 'Asia/Shanghai']], 'moved while it was closed');
  assert.deepEqual(noteZone([], 'Asia/Shanghai', at(9), at(4)), [[iso(4), 'Asia/Shanghai']], 'and before it was ever opened');
  assert.deepEqual(noteZone([[iso(9), 'Asia/Shanghai']], 'Asia/Shanghai', at(10), at(4)), [[iso(4), 'Asia/Shanghai']], 'noted late: given its start');
  const away: Been[] = [...home, [iso(4), 'Asia/Shanghai']];
  assert.equal(noteZone(away, 'Asia/Shanghai', at(9), at(4)), away, 'the same list: nothing to save');
  assert.equal(noteZone(away, 'Asia/Shanghai', at(9), at(6)), away, 'set to the same one again');
  assert.equal(noteZone(away, 'Asia/Shanghai', at(9), at(1)), away, 'never before the zone it left');
  assert.deepEqual(noteZone(home, 'Asia/Shanghai', at(9), at(0)), [...home, [iso(9), 'Asia/Shanghai']], 'a time that can\'t be: from now');
  assert.deepEqual(noteZone(home, 'Asia/Shanghai', at(9), at(12)), [...home, [iso(9), 'Asia/Shanghai']], 'nor one still to come');
  assert.equal(zoneSet({}, () => at(4))?.toISOString(), iso(4));
  assert.equal(zoneSet({ UMP_TZ: 'America/Chicago' }, () => at(4)), null, 'a zone a test gives has no time');
  assert.equal(zoneSet({}, () => { throw new Error('gone'); }), null);
});

test('they\'re kept with what the app remembers; what isn\'t one is dropped', () => {
  const zones: Been[] = [['2026-10-08T01:00:00.000Z', 'America/Chicago']];
  assert.deepEqual(normalize({ version: 2, zones }).zones, zones);
  assert.deepEqual(normalize({ version: 2, zones: [...zones, 'Asia/Shanghai', [1, 2], ['2026-10-09T01:00:00.000Z']] }).zones, zones);
  assert.equal(normalize({ version: 2 }).zones, undefined);
});
