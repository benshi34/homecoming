import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offerMove, place } from '../../src/main/place.ts';

const at = (over: Partial<Parameters<typeof place>[0]>, installed: string | null = null) =>
  place({ downloaded: true, inApplications: false, no: false, version: '0.6.0', ...over }, () => installed);

test('a downloaded copy opened outside Applications offers to move there, once', () => {
  assert.equal(at({}), 'move');
  assert.equal(at({ no: true }), 'fine');
  assert.equal(at({ inApplications: true }), 'fine');
  assert.equal(at({ downloaded: false }), 'fine', 'one built on this Mac');
});

test('with one in Applications already, it takes an older one\'s place, and opens one as new', () => {
  assert.equal(at({}, '0.5.0'), 'older');
  assert.match(offerMove('older').detail, /place of the older one/);
  assert.equal(at({}, '0.6.0'), 'there');
  assert.equal(at({}, '0.10.0'), 'there', 'never replaced by an older one');
  assert.equal(at({ no: true }, '0.6.0'), 'there', 'whatever was said before it was installed');
});
