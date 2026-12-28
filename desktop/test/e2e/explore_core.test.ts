// Core Memories, end to end: the real app over a made-up corpus (make_fixtures.core_corpus) in UTC. The tile, the
// feelings back and forth, the roll-in the first time (not with Reduce Motion) and again from Roll In Again, what was
// said as Messages shows a group chat, a moment's sheet and everything it opens, recoloring one, a conversation (its bubbles, its
// texts, opening it) and hiding it, and the assistant reading them (the stand-in for Claude Code): its data settings
// confirmed first, a hidden one not sent, your color over its, Use Rules, Stop, and AI turned off part way stopping it.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Locator } from 'playwright-core';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv, shot, until } from './harness.ts';

let sb: Sandbox;
let run: Running;
import { PY } from '../python.ts';
const plan = (p: unknown) => fs.writeFileSync(path.join(sb.root, 'claude-plan.json'), JSON.stringify(p));
const READ = { moments: [
  { id: '2025-05-11', feeling: 'joy', line: 'Sun and sea, all day 🌊' },
  { id: '2024-09-14', feeling: 'love', line: 'Katherine’s wedding day' },
  { id: '2025-06-21', feeling: 'joy', line: 'The job came through' },
] };

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'core-corpus', sb.corpus]);
  plan({ answer: JSON.stringify(READ) });
  run = await launch(sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC', UMP_ASK_ANTHROPIC_KEY: 'sk-ant-test',
    UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), FAKE_CLAUDE_PLAN: path.join(sb.root, 'claude-plan.json'), FAKE_CLAUDE_LOG: path.join(sb.root, 'claude.json'),
  }), { intros: true }); // the roll-in not played yet
  // With Reduce Motion the orbs hold still and numbers land at once.
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await run.page.click('[data-testid=nav-explore]');
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const orbs = () => run.page.locator('[data-testid=core-orb]');
const feelingsShown = () => orbs().evaluateAll((els) => els.map((e) => `${e.getAttribute('data-id')}:${e.getAttribute('data-feeling')}`));
const sheet = () => run.page.locator('[data-testid=core-sheet]');
async function openMoment(id: string) {
  await run.page.locator(`[data-testid=core-orb][data-id="${id}"]`).click();
  await sheet().waitFor();
}
async function closeTop(testId: string) {
  await run.page.keyboard.press('Escape');
  await run.page.locator(`[data-testid=${testId}]`).waitFor({ state: 'detached' });
}
const kept = () => JSON.parse(fs.readFileSync(path.join(sb.userData, 'core-feelings.json'), 'utf8'));
// A conversation's orb, by its day (its id is its day and who).
const talkId = (day: string) => run.page.locator(`[data-testid=core-orb][data-id^="${day}~"]`).first().getAttribute('data-id') as Promise<string>;
const day = (id: string | null) => (id ?? '').slice(0, 10);

test('the tile, then the page: the brightest in the sky, each year\'s orbs, and the feelings back and forth', async () => {
  const p = run.page;
  const card = p.locator('[data-testid=explore-card-core]');
  await card.locator('[data-testid=core-tile-orbs] .core-orb').first().waitFor({ timeout: 120_000 });
  assert.match(await card.innerText(), /10\s+core memories/);
  assert.match(await card.innerText(), /Mostly love · since 2024/);
  await card.click();
  await p.locator('[data-testid=explore-core]').waitFor();
  assert.match(await p.locator('[data-testid=core-hero]').innerText(), /10\s+core memories/);
  assert.equal(await p.locator('[data-testid=core-bright]').count(), 5);
  assert.equal(await p.locator('[data-testid=core-bright]').first().getAttribute('data-id'), '2024-09-14', 'the wedding shines brightest');
  const years = p.locator('[data-testid=core-year]');
  assert.deepEqual(await years.evaluateAll((els) => els.map((e) => e.getAttribute('data-year'))), ['2025', '2024']);
  assert.match(await years.nth(1).innerText(), /3 core memories · mostly\s*love/);
  // In the order they happened within a year.
  assert.deepEqual(await years.nth(0).locator('[data-testid=core-orb]').evaluateAll((els) => els.map((e) => (e.getAttribute('data-id') ?? '').slice(0, 10))),
    ['2025-03-20', '2025-04-06', '2025-05-11', '2025-06-21', '2025-08-13', '2025-10-04', '2025-11-01']);
  await shot(p, 'core-page');

  // Love, calm, sadness and back to all of them: only that feeling's orbs, and the years that have one.
  for (const [f, n, ids, ys] of [['love', 3, ['2024-04-10', '2024-09-14', '2025-10-04'], 2], ['calm', 1, ['2025-05-11'], 1],
    ['sadness', 2, ['2024-07-20', '2025-11-01'], 2], ['anger', 1, ['2025-04-06'], 1], ['all', 10, null, 2]] as const) {
    await p.click(`[data-testid=core-${f}]`);
    await p.waitForFunction(([k]) => document.querySelectorAll('[data-testid=core-orb]').length === k, [n]);
    const shown = await feelingsShown();
    if (ids) {
      assert.deepEqual(shown.map((s) => day(s.split(':')[0])).sort(), [...ids].sort(), f);
      assert.ok(shown.every((s) => s.endsWith(`:${f}`)), f);
    }
    assert.equal(await years.count(), ys, f);
  }
  // A conversation's orb holds chat bubbles; so does a day of texts with no photos. A photo day's holds its photo.
  assert.equal(await p.locator(`[data-testid=core-orb][data-id="${await talkId('2025-04-06')}"] .core-bubbles`).count(), 1);
  assert.equal(await p.locator('[data-testid=core-orb][data-id="2025-08-13"] .core-bubbles').count(), 1);
  assert.equal(await p.locator('[data-testid=core-orb][data-id="2024-09-14"] .core-bubbles').count(), 0);
});

test('the first time the page opens with motion on, the orbs roll in, once; Roll In Again plays it again', async () => {
  const p = run.page;
  const core = p.locator('[data-testid=explore-core]');
  const rolling = p.locator('[data-testid=explore-core][data-rolling]');
  const still = p.locator('[data-testid=explore-core]:not([data-rolling])');
  // Not with Reduce Motion, and not counted as played.
  assert.equal(await core.getAttribute('data-rolling'), null);
  assert.equal(await p.locator('[data-testid=core-replay]').count(), 0);
  assert.ok(!(await until(p, 'the settings', () => true)).settings.introsSeen?.includes('core'));
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  try {
    await p.click('[data-testid=explore-back]');
    await p.click('[data-testid=explore-card-core]');
    await rolling.waitFor();
    // Each starts off the left edge and turns as far as it rolls: the brightest along the track below the sky, each
    // year's along its shelf, the front one first.
    const vars = (l: Locator) => l.evaluateAll((els) => els.map((el) => ['--rx', '--fy', '--turn', '--at'].map((k) => parseFloat((el as HTMLElement).style.getPropertyValue(k)))));
    for (const [rx, fy, turn] of await vars(p.locator('[data-testid=core-bright]'))) assert.ok(rx < 0 && fy > 0 && turn > 90, `${rx} ${fy} ${turn}`);
    const row = await vars(p.locator('[data-testid=core-year]').first().locator('[data-testid=core-orb]'));
    assert.ok(row.every(([rx, , turn]) => rx < 0 && turn > 90));
    assert.ok(row[0][3] > row[row.length - 1][3], 'the front one sets off first');
    await shot(p, 'core-rolling');
    await still.waitFor({ timeout: 10_000 });
    await until(p, 'the roll-in kept as played', (s) => !!s.settings.introsSeen?.includes('core'), 5_000);

    // Played once: back and in again, it doesn't.
    await p.click('[data-testid=explore-back]');
    await p.click('[data-testid=explore-card-core]');
    await core.waitFor();
    await p.waitForTimeout(500);
    assert.equal(await core.getAttribute('data-rolling'), null);
    // Roll In Again, as often as you like.
    for (let i = 0; i < 2; i++) {
      await p.click('[data-testid=core-replay]');
      await rolling.waitFor();
      await still.waitFor({ timeout: 10_000 });
    }
    await p.locator('[data-testid=core-orb][data-id="2025-06-21"]').click();
    await sheet().waitFor();
    await closeTop('core-sheet');
  } finally {
    await p.emulateMedia({ reducedMotion: 'reduce' });
  }
});

test('a moment: its feeling and what stands out, its texts and photos open, and it opens its trip, its day and its people', async () => {
  const p = run.page;
  await openMoment('2025-06-21');
  assert.equal(await sheet().locator('[data-testid=core-feeling]').innerText(), 'Joy', 'and not how it was picked');
  assert.match(await sheet().locator('.core-why').innerText(), /4 people sent congratulations/);
  assert.match(await sheet().innerText(), /Good news[\s\S]*Jun 21, 2025[\s\S]*“I got the job!!”/);
  assert.equal(await sheet().locator('[data-testid=core-by]').count(), 0, 'nor who colored it');
  await shot(p, 'core-sheet');
  // What was said, as a group chat in Messages: in the order sent, a line where the day or the conversation changes,
  // yours on the right; theirs on the left, their name and picture once for texts next to each other; a bare link as
  // its site's name and the place it points to, not the whole address.
  const said = sheet().locator('[data-testid=core-said]');
  assert.deepEqual(await said.locator('[data-testid=core-said-mark]').allInnerTexts(), ['Sat, Jun 21 at 12:00 PM', '5:00 PM', '6:00 PM', '6:30 PM', '7:00 PM']);
  const runs = await said.locator('[data-testid=core-said-run]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-me'),
    e.querySelector('[data-testid=core-said-name]')?.textContent ?? null, !!e.querySelector('.avatar'), e.querySelectorAll('[data-testid=core-text]').length]));
  assert.deepEqual(runs, [['no', 'Alan Turing', true, 1], ['yes', null, false, 1], ['yes', null, false, 1], ['no', 'Grace H', true, 1],
    ['no', 'Alan Turing', true, 1], ['no', 'Katherine Johnson', true, 2], ['no', 'Dorothy Vaughan', true, 1]]);
  const link = said.locator('[data-testid=core-text]:has([data-testid=core-link])');
  assert.equal(await link.count(), 1);
  assert.match(await link.innerText(), /^Google Maps\s+Golden Gate Park, San Francisco, CA$/);
  assert.doesNotMatch(await said.innerText(), /maps\.google|ftid/);
  const inset = (t: string) => said.locator('[data-testid=core-text]', { hasText: t }).evaluate((b) => {
    const r = b.getBoundingClientRect(), box = b.closest('[data-testid=core-said]')!.getBoundingClientRect();
    return [r.left - box.left, box.right - r.right];
  });
  const [mineLeft, mineRight] = await inset('I got the job!!');
  const [theirsLeft, theirsRight] = await inset('CONGRATS!! so proud of you');
  assert.ok(mineRight < 20 && mineLeft > 80, `yours on the right: ${mineLeft} ${mineRight}`);
  assert.ok(theirsLeft < 60 && theirsRight > 80, `theirs on the left, after their picture: ${theirsLeft} ${theirsRight}`);
  // A bubble opens its conversation there, from the keyboard too.
  await link.focus();
  await p.keyboard.press('Enter');
  await p.locator('[data-testid=conversation]').waitFor();
  await closeTop('conversation');
  // A text opens its conversation over the sheet; Escape closes that first.
  const text = sheet().locator('[data-testid=core-text]', { hasText: 'I got the job!!' });
  await text.click();
  await p.locator('[data-testid=conversation]').waitFor();
  await closeTop('conversation');
  assert.equal(await sheet().count(), 1, 'the moment is still open');
  // Its photos open, one at a time.
  await sheet().locator('[data-testid=core-photo]').first().click();
  await p.locator('[data-testid=ask-record]').waitFor();
  await closeTop('ask-record');
  // Its day in Your Stream, then Back to the page.
  await sheet().locator('button[data-action=core-open-day]').click();
  await p.locator('[data-testid=explore-stream]').waitFor();
  await p.click('[data-testid=explore-back]');
  await p.locator('[data-testid=explore-core]').waitFor();

  // A trip opens its trip; someone in it, their page.
  await openMoment('2025-03-20');
  assert.match(await sheet().locator('.core-why').innerText(), /^3 days away/);
  assert.equal(await sheet().locator('[data-testid=core-text]').first().innerText().then((t) => t.includes('Japan is unreal')), true, 'the first sent');
  await sheet().locator('button[data-action=core-open-trip]').click();
  await p.locator('[data-testid=explore-trip]').waitFor();
  await p.click('[data-testid=explore-back]');
  await openMoment('2025-03-20');
  await sheet().locator('[data-testid=core-person]', { hasText: 'Grace H' }).click();
  await p.locator('[data-testid=explore-person]').waitFor();
  await p.click('[data-testid=explore-back]');
  await p.locator('[data-testid=explore-core]').waitFor();
  assert.equal(await sheet().count(), 0);
});

test('not this feeling: recolored, it shows everywhere and is kept; then back to what it was', async () => {
  const p = run.page;
  await openMoment('2025-06-21');
  await sheet().locator('button[data-action=core-not-this]').click();
  await sheet().locator('[data-testid=core-pick-nerves]').click();
  await sheet().locator('[data-testid=core-feeling]', { hasText: 'Nerves' }).waitFor();
  assert.match(await sheet().locator('[data-testid=core-by]').innerText(), /Colored by you\. Use joy again/);
  await p.locator('[data-testid=core-orb][data-id="2025-06-21"][data-feeling=nerves]').waitFor();
  assert.match(await p.locator('[data-testid=core-nerves]').innerText(), /Nerves\s*2/);
  assert.deepEqual(kept().mine, { '2025-06-21': 'nerves' }, 'kept on this Mac');
  // Joy again, from the sheet: as the rules had it.
  await sheet().locator('[data-testid=core-undo]').click();
  await sheet().locator('[data-testid=core-feeling]', { hasText: 'Joy' }).waitFor();
  assert.deepEqual(kept().mine, {});
  // Recolored to calm, and picking its own feeling again is the same as going back.
  await sheet().locator('button[data-action=core-not-this]').click();
  await sheet().locator('[data-testid=core-pick-calm]').click();
  await p.locator('[data-testid=core-orb][data-id="2025-06-21"][data-feeling=calm]').waitFor();
  await sheet().locator('button[data-action=core-not-this]').click();
  await sheet().locator('[data-testid=core-pick-joy]').click();
  await p.locator('[data-testid=core-orb][data-id="2025-06-21"][data-feeling=joy]').waitFor();
  assert.deepEqual(kept().mine, {});
  await closeTop('core-sheet');
});

test('a conversation: its feeling, the texts themselves, opening it there, and hiding it', async () => {
  const p = run.page;
  const id = await talkId('2025-04-06');
  await openMoment(id);
  assert.equal(await sheet().locator('[data-testid=core-feeling]').innerText(), 'Anger');
  assert.match(await sheet().innerText(), /Talking it out with Grace[\s\S]*Apr 6, 2025 · 8:00\sPM to 9:16\sPM · \d+ texts/);
  assert.equal(await sheet().locator('[data-testid=core-line]').count(), 0, 'no caption that only says the time again');
  assert.equal(await sheet().locator('[data-testid=core-photo]').count(), 0);
  assert.equal(await sheet().locator('[data-testid=core-by]').count(), 0);
  // The texts, in order, yours on the right, the time again after the pause before the apologies.
  const lines = sheet().locator('[data-testid=core-line-text]');
  assert.equal(await lines.count(), 9);
  assert.deepEqual(await lines.evaluateAll((els) => els.slice(0, 2).map((e) => `${e.getAttribute('data-me')}:${e.textContent}`)),
    ['no:why would you tell them before me?', 'yes:I didn\'t think it was a big deal']);
  assert.equal(await lines.last().innerText(), 'we\'re good');
  assert.equal(await sheet().locator('.core-exchange-time').count(), 2);
  assert.equal(await sheet().locator('[data-testid=core-talk-more]').count(), 0, 'all of that day\'s texts with her are shown');
  await sheet().locator('[data-testid=core-person]', { hasText: 'Grace H' }).waitFor();
  await shot(p, 'core-talk');
  // A text opens the conversation there; so does Open the Conversation.
  await lines.nth(2).click();
  await p.locator('[data-testid=conversation]').waitFor();
  await closeTop('conversation');
  await sheet().locator('button[data-action=core-open-talk]').click();
  await p.locator('[data-testid=conversation]', { hasText: 'why would you tell them before me?' }).waitFor();
  await closeTop('conversation');
  // Hidden: gone from the page and its counts, kept on this Mac, and back with Show Them Again.
  await sheet().locator('button[data-action=core-hide]').click();
  await sheet().waitFor({ state: 'detached' });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=core-orb]').length === 9);
  assert.equal(await p.locator('[data-testid=core-anger]').count(), 0);
  assert.match(await p.locator('[data-testid=core-hero]').innerText(), /9\s+core memories/);
  assert.match(await p.locator('[data-testid=core-hidden]').innerText(), /1 moment hidden/);
  assert.deepEqual(kept().hidden, [id]);
  await p.click('[data-testid=core-unhide]');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=core-orb]').length === 10);
  assert.deepEqual(kept().hidden, []);
  assert.equal(await p.locator('[data-testid=core-hidden]').count(), 0);
  // A talk that went on: its day's times under the title, one stretch of it, and a quiet way to the rest.
  await openMoment(await talkId('2024-07-20'));
  assert.match(await sheet().locator('.core-date').innerText(), /Jul 20, 2024 · 12:00\sPM to 7:21\sPM · 10 texts/);
  assert.equal(await sheet().locator('[data-testid=core-line-text]').first().innerText(), 'my mom passed away last night');
  const more = sheet().locator('[data-testid=core-talk-more]');
  assert.equal(await more.innerText(), '2 more texts that day');
  await more.click();
  await p.locator('[data-testid=conversation]', { hasText: 'I\'ll be there' }).waitFor();
  await closeTop('conversation');
  await closeTop('core-sheet');
});

test('since when is of the ones shown: the oldest year\'s hidden, it\'s the next one', async () => {
  const p = run.page;
  const years = await p.locator('[data-testid=core-year]').evaluateAll((els) => els.map((e) => e.getAttribute('data-year')!));
  const since = () => p.locator('[data-testid=core-hero] .hero-sub').first().innerText();
  assert.equal(await since(), `Since ${years.at(-1)}`);
  if (years.length < 2) return;
  const old = p.locator(`[data-testid=core-year][data-year="${years.at(-1)}"] [data-testid=core-orb]`);
  const ids = await old.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')!));
  for (const id of ids) {
    await openMoment(id);
    await sheet().locator('button[data-action=core-hide]').click();
    await p.locator(`[data-testid=core-orb][data-id="${id}"]`).waitFor({ state: 'detached' });
  }
  assert.equal(await since(), `Since ${years.at(-2)}`);
  assert.ok(await p.locator('[data-testid=core-bright]').count() >= Math.min(5, await p.locator('[data-testid=core-orb]').count()), 'the sky stays full');
  await p.click('[data-testid=core-unhide]');
  await p.locator(`[data-testid=core-year][data-year="${years.at(-1)}"]`).waitFor();
  assert.equal(await since(), `Since ${years.at(-1)}`);
});

test('colored with AI: AI on, its data settings confirmed, its colors and captions, and yours over them', async () => {
  const p = run.page;
  // One hidden first: the assistant isn't sent it.
  await openMoment(await talkId('2024-07-20'));
  await sheet().locator('button[data-action=core-hide]').click();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=core-orb]').length === 9);
  const ai = p.locator('[data-testid=core-ai]');
  assert.equal(await ai.innerText(), 'Color with AI…');
  assert.doesNotMatch(await p.locator('[data-testid=explore-core]').innerText(), /rules|Out of \d+ days/i, 'nothing about how they were found or colored');
  assert.equal(await p.locator('button[data-action=core-read]').count(), 0, 'nothing goes to an AI while it\'s off');
  await p.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ aiOn: true }));
  const color = p.locator('button[data-action=core-read]', { hasText: 'Color with AI' });
  assert.match(await color.getAttribute('title') ?? '', /^Claude Code reads the texts, places and people/, 'who reads what');
  await color.click();
  // Its data settings first, as for Ask.
  const retention = p.locator('[data-testid=ask-retention]');
  await retention.waitFor();
  await retention.locator('[data-testid=ask-retention-check] input').check();
  await retention.locator('button[data-action=confirm-retention]').click();
  await p.locator('[data-testid=core-ai][data-by=ai]').waitFor({ timeout: 60_000 });
  assert.equal(await ai.innerText(), 'Color Again');
  assert.equal(typeof kept().ai['2025-06-21'].read, 'string', 'each kept with what it read');
  // What it was sent: the request as shown, the moments' own words, nobody's key.
  const log = fs.readFileSync(path.join(sb.root, 'claude.json'), 'utf8');
  assert.match(log, /Below are moments from one person's life/);
  assert.match(log, /I got the job!!/);
  assert.match(log, /\\"kind\\":\\"conversation\\"[\s\S]*why would you tell them before me/, 'a conversation, with its texts');
  assert.doesNotMatch(log, /my mom passed away/, 'not the one you hid');
  assert.doesNotMatch(log, /katherinejohnson|"why"/);
  await p.click('[data-testid=core-unhide]');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=core-orb]').length === 10);
  // The shore day it read as joy: no calm left, and its caption is the assistant's (no emoji).
  await p.locator('[data-testid=core-orb][data-id="2025-05-11"][data-feeling=joy]').waitFor();
  assert.equal(await p.locator('[data-testid=core-calm]').count(), 0);
  await openMoment('2025-05-11');
  assert.equal(await sheet().locator('[data-testid=core-line]').innerText(), 'Sun and sea, all day');
  assert.equal(await sheet().locator('[data-testid=core-feeling]').innerText(), 'Joy');
  assert.equal(await sheet().locator('[data-testid=core-by]').count(), 0);
  // Yours over its.
  await sheet().locator('button[data-action=core-not-this]').click();
  await sheet().locator('[data-testid=core-pick-calm]').click();
  await sheet().locator('[data-testid=core-feeling]', { hasText: 'Calm' }).waitFor();
  await closeTop('core-sheet');
  await p.locator('[data-testid=core-orb][data-id="2025-05-11"][data-feeling=calm]').waitFor();
  assert.deepEqual(kept().mine, { '2025-05-11': 'calm' });
  assert.equal(Object.keys(kept().ai).length, 3);
  await shot(p, 'core-read');
});

test('Stop ends the read: nothing\'s wrong, what was read before stays, and it can be asked for again', async () => {
  const p = run.page;
  const before = kept().ai;
  plan({ steps: [{ sleep: 60 }], answer: JSON.stringify(READ) });
  const reads = () => fs.readFileSync(path.join(sb.root, 'claude.json'), 'utf8').length;
  await p.locator('button[data-action=core-read]').dblclick(); // the second click lands about where Stop is: it isn't one
  const ai = p.locator('[data-testid=core-ai]');
  await ai.filter({ hasText: 'Reading your moments…' }).waitFor();
  await p.waitForTimeout(900);
  assert.match(await ai.innerText(), /Reading your moments…\s*Stop/);
  await shot(p, 'core-reading');
  const at = Date.now();
  await p.locator('button[data-action=core-stop]').click();
  await p.locator('button[data-action=core-read]', { hasText: 'Color Again' }).waitFor({ timeout: 15_000 });
  assert.ok(Date.now() - at < 10_000, 'at once, not when its reply comes');
  assert.equal(await p.locator('.banner').count(), 0, 'stopping it isn\'t something going wrong');
  assert.deepEqual(kept().ai, before);
  const asked = reads();
  await p.waitForTimeout(1500);
  assert.equal(reads(), asked, 'nothing more is sent');
});

test('AI turned off part way stops the read, and says so', async () => {
  const p = run.page;
  const before = kept().ai;
  plan({ steps: [{ sleep: 20 }], answer: JSON.stringify(READ) });
  await p.locator('button[data-action=core-read]').click();
  await p.locator('[data-testid=core-ai]', { hasText: 'Reading your moments…' }).waitFor();
  await p.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ aiOn: false }));
  await p.locator('.banner', { hasText: 'AI was turned off, so your assistant stopped reading.' }).waitFor({ timeout: 15_000 });
  assert.deepEqual(kept().ai, before, 'what it had read before stays');
  await p.locator('button[data-action=core-read]').waitFor({ state: 'detached' });
  assert.equal(await p.locator('[data-testid=core-ai]').innerText(), 'Color with AI…');
  assert.deepEqual(run.errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
