// The tutorial after setting up: what's locked and until when, which account it asks for, and that its steps for asking
// say what the account's own page says (catalog.ts), so one can't change without the other.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { BY_ID } from '../../src/shared/catalog.ts';
import { SOURCE_STOPS, STEPS, towardStop } from '../../src/shared/collection.ts';
import { guideFor, hasGuide, leaveOut, stepsFor } from '../../src/shared/guides.ts';
import { FIRST_ACCOUNTS, firstAccount, locked, minutesLeft, nextPart, tutorialOn, withPart } from '../../src/shared/tutorial.ts';
import type { SourceView } from '../../src/shared/types.ts';
import { normalize } from '../../src/main/store.ts';

const v = (id: string, o: Partial<SourceView> = {}) => ({ id, group: 'web', section: 'todo', status: '', records: 0, ...o }) as SourceView;

test('locked from the end of setting up until it\'s done or skipped; never for someone set up before there was one', () => {
  const on = { done: true, tutorial: { done: [] } };
  assert.deepEqual(['home', 'ask', 'yourself', 'explore', 'done', 'more', 'general', 'ai'].filter((n) => locked(on, n as never)), ['ask', 'yourself', 'explore']);
  assert.equal(tutorialOn({ done: false, tutorial: { done: [] } }), false, 'not before setting up is over');
  assert.equal(tutorialOn({ done: true }), false, 'set up by a version without it');
  assert.equal(tutorialOn({ done: true, tutorial: { done: [], skippedAt: 'x' } }), false);
  assert.equal(tutorialOn({ done: true, tutorial: { done: ['tour', 'export', 'sources'], doneAt: 'x' } }), false);
});

test('its parts in order, picked up where they were left', () => {
  let t = withPart({ done: [] }, 'tour');
  assert.deepEqual([nextPart({ done: [] }), minutesLeft({ done: [] }), nextPart(t), minutesLeft(t)], ['tour', 5, 'export', 4]);
  assert.equal(withPart(t, 'tour'), t, 'once');
  t = withPart(withPart(t, 'export'), 'sources');
  assert.deepEqual([nextPart(t), minutesLeft(t)], [null, 0]);
});

test('the account it opens on: Google, unless one is picked, under way, or Google is set aside', () => {
  const all = FIRST_ACCOUNTS.map((id) => v(id));
  assert.equal(firstAccount(all), 'google_takeout');
  assert.equal(firstAccount(all, 'facebook'), 'facebook');
  assert.equal(firstAccount(all, 'none'), 'google_takeout');
  assert.equal(firstAccount([v('google_takeout'), v('instagram', { requestedAt: '2026-12-27T00:00:00Z' }), v('facebook')]), 'instagram');
  assert.equal(firstAccount([v('google_takeout', { section: 'unavailable' }), v('instagram'), v('facebook')]), 'instagram');
});

const GB = 1e9;
const words = (id: string, free?: number) => stepsFor(BY_ID[id], free)!.map((s) => `${s.text} ${s.detail ?? ''}`).join(' ');
const beside = (id: string, free?: number) => guideFor(id, free)!.steps.map((s) => `${s.title} ${s.text}`).join(' ');

test('the steps beside the browser say what each account\'s own page does', () => {
  for (const id of FIRST_ACCOUNTS) {
    assert.ok(hasGuide(id), id);
    assert.ok(BY_ID[id].url, `${id} has a page to open`);
  }
  assert.equal(hasGuide('spotify'), false);
  for (const free of [undefined, 20 * GB, 120 * GB, 900 * GB]) {
    for (const w of ['50 GB', 'every month', 'ticked', 'Next step', 'Create export']) assert.ok(words('google_takeout', free).includes(w) && beside('google_takeout', free).includes(w), `${w}, ${free}`);
  }
  for (const id of ['instagram', 'facebook']) {
    for (const t of guideFor(id)!.steps.flatMap((s) => s.ticks ?? [])) assert.ok(words(id).includes(t), `${id}: ${t}`);
    for (const w of ['Create export', 'Export to device']) assert.ok(words(id).includes(w) && beside(id).includes(w), `${id}: ${w}`);
  }
});

test('each step is one thing to do, in a few words, and its pictures are there', () => {
  for (const id of FIRST_ACCOUNTS) for (const free of [20 * GB, 900 * GB]) {
    for (const s of guideFor(id, free)!.steps) {
      assert.ok(s.title.split(' ').length <= 7 && s.text.split(' ').length <= 17, `${id}: ${s.title}. ${s.text}`);
      if (typeof s.picture === 'string') continue;
      for (const f of [s.picture.file, s.picture.then]) if (f) assert.ok(fs.existsSync(new URL(`../../src/renderer/guide_pictures/${f}.png`, import.meta.url)), f);
      const [x, y, w, h] = s.picture.ring;
      assert.ok(x >= 0 && y >= 0 && x + w <= 100 && y + h <= 100, `${s.title}: ringed on its picture`);
    }
  }
});

test('Google\'s export is everything, less Photos, then Drive too, when this Mac is short of room for them', () => {
  assert.deepEqual([undefined, 900 * GB, 200 * GB, 199 * GB, 50 * GB, 49 * GB].map(leaveOut), [[], [], [], ['Google Photos'], ['Google Photos'], ['Google Photos', 'Drive']]);
  const all = (say: string) => assert.doesNotMatch(say, /Deselect|untick/i);
  all(words('google_takeout', 900 * GB));
  all(beside('google_takeout', 900 * GB));
  assert.match(words('google_takeout', 120 * GB), /Untick Google Photos, and leave everything else ticked\..*this Mac has 120 GB free/);
  assert.match(beside('google_takeout', 120 * GB), /Untick Google Photos Scroll down to find it\. It can be very large, and this Mac has 120 GB free/);
  assert.doesNotMatch(beside('google_takeout', 120 * GB), /Untick Drive/);
  assert.match(words('google_takeout', 20 * GB), /Untick Google Photos and Drive, and/);
  assert.match(beside('google_takeout', 20 * GB), /Untick Drive .*Untick Google Photos /, 'one at a time, in the order they\'re in there');
  // Not known yet: said both ways, and the others' steps are as they are.
  assert.match(words('google_takeout'), /Leave everything ticked.*Short of space on this Mac\? Untick Google Photos and Drive/);
  assert.deepEqual(stepsFor(BY_ID.instagram, 20 * GB), BY_ID.instagram.steps);
  assert.equal(stepsFor(BY_ID.imessage, 20 * GB), undefined);
});

test('the bar in Collected: a third of it to each of 50, 100 and 200, which are the top medals too', () => {
  const at = (n: number) => towardStop(n);
  assert.deepEqual(at(0), { share: 0, next: 50, left: 50, reached: 0 });
  assert.deepEqual([at(25).share.toFixed(3), at(25).left], ['0.167', 25]);
  assert.deepEqual([at(50).reached, at(50).next, at(50).share.toFixed(3)], [1, 100, '0.333']);
  assert.deepEqual([at(150).next, at(150).left, at(150).share.toFixed(3)], [200, 50, '0.833']);
  assert.deepEqual(at(260), { share: 1, next: null, left: 0, reached: 3 });
  assert.deepEqual(STEPS.sources.slice(-3), SOURCE_STOPS);
});

test('kept between launches, and only what it knows', () => {
  const kept = (tutorial: unknown) => normalize({ version: 2, onboarding: { done: true, tutorial } }).onboarding.tutorial;
  assert.equal(kept(undefined), undefined);
  assert.equal(kept('yes'), undefined);
  assert.deepEqual(kept({ done: ['tour', 'dance'], pick: 'instagram', skippedAt: 3 }), { done: ['tour'], pick: 'instagram', doneAt: undefined, skippedAt: undefined });
});
