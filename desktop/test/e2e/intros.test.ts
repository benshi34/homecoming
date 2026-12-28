// The start pages (intro.tsx): the first time Query a Past You or Ask opens, what it's for, with a made-up demo playing,
// before agreeing to AI. Continue goes on, and is kept; each page's back button (and Ask's See How Ask Works) brings it
// back. With Reduce Motion each demo is shown finished, still.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv, shot, until } from './harness.ts';
import { PY } from '../python.ts';

const SHOTS = process.env.UMP_SHOTS;
let sb: Sandbox;
let env: Record<string, string>;
let run: Running;
const look = async (name: string) => {
  await shot(run.page, name);
  if (SHOTS) await run.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const seen = (box: Sandbox) => JSON.parse(fs.readFileSync(path.join(box.userData, 'state.json'), 'utf8')).settings?.introsSeen ?? [];

before(async () => {
  sb = sandbox({ identity: true });
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'ask-corpus', sb.corpus]);
  // One conversation asked before (made up), for Ask's back button to leave and come back to.
  const at = new Date().toISOString();
  fs.mkdirSync(path.join(sb.userData, 'ask'), { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'ask', 'c1.json'), JSON.stringify({ id: 'c1', title: 'Who did I have dinner with?', createdAt: at, updatedAt: at,
    turns: [{ question: 'Who did I have dinner with?', provider: 'claude-code', model: 'default', startedAt: at, endedAt: at, events: [], answer: 'With Grace, on Friday.' }] }));
  env = sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_ASK_ANTHROPIC_KEY: 'sk-ant-test' });
  run = await launch(env, { intros: true });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

test('Query a Past You opens on its start page, its demo playing, before agreeing to AI; Continue goes on and is kept', async () => {
  const p = run.page;
  await p.locator('[data-testid=nav-yourself]').click();
  await p.locator('[data-testid=yourself-intro]').waitFor();
  assert.equal(await p.locator('[data-testid=ai-agreement]').count(), 0, 'the start page comes first');
  assert.equal(await p.locator('.intro-title').innerText(), 'Query a Past You');
  assert.equal(await p.locator('.intro-features li').count(), 3);
  // Its two things, named and ordered as the start page after it has them.
  const modes = ['Query a Past You', 'Simulate a Conversation'];
  assert.deepEqual((await p.locator('.intro-features li b').allInnerTexts()).slice(0, 2), modes);
  assert.deepEqual((await p.locator('[data-testid=yourself-intro-demo] [role=tab]').allInnerTexts()).map((x) => x.trim()), modes);
  // You asking a past you: the question typed into the box, then sent, then that you's reply.
  const demo = p.getByTestId('yourself-intro-demo');
  assert.equal(await demo.getAttribute('data-scene'), '1');
  await p.waitForFunction(() => /^What were/.test(document.querySelector('.intro-y-draft')?.textContent ?? ''), null, { timeout: 5_000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=yourself-intro-text]').length >= 2, null, { timeout: 10_000 });
  assert.equal(await p.locator('[data-testid=yourself-intro-text] .y-made').count(), 0, 'typed by you, not AI');
  await look('yourself-intro-asking');
  // Two yous talking: their texts come in one at a time, AI's sparkle beside each.
  await p.getByTestId('yourself-intro-scene-2').click();
  assert.equal(await demo.getAttribute('data-scene'), '2');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=yourself-intro-text]').length >= 4, null, { timeout: 15_000 });
  assert.ok(await p.locator('[data-testid=yourself-intro-text] .y-made').count() >= 4);
  await look('yourself-intro');

  await p.emulateMedia({ reducedMotion: 'reduce' }); // page changes at once from here
  await p.locator('button[data-action=yourself-intro-continue]').click();
  await p.locator('[data-testid=ai-agreement]').waitFor();
  await until(p, 'kept', () => seen(sb).includes('yourself'));
  assert.deepEqual(seen(sb), ['yourself']);
});

test('the back button brings the start page again, over the page; Continue goes back to it', async () => {
  const p = run.page;
  await p.locator('button[data-action=ai-on]').click();
  await p.locator('[data-testid=yourself-start]').waitFor();
  await look('yourself-start-back');
  await p.getByTestId('yourself-intro-back').click();
  await p.locator('[data-testid=yourself-intro]').waitFor();
  assert.equal(await p.locator('[data-testid=yourself-start]').count(), 0);
  assert.equal(await p.getByTestId('yourself-intro-back').count(), 0, 'no back button on the start page itself');
  assert.equal(await p.getByTestId('yourself-provider').count(), 0);
  await p.locator('button[data-action=yourself-intro-continue]').click();
  await p.locator('[data-testid=yourself-start]').waitFor();
  assert.deepEqual(seen(sb), ['yourself']);
  // Who's on the other side, drawn as the slider above draws its yous: every face one small size, the one picked grown.
  const widths = () => p.locator('.y-start-people .y-pick-face').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  const picked = () => p.locator('.y-start-people .y-pick').evaluateAll((els) => els.findIndex((e) => e.classList.contains('on')));
  const one = async () => {
    await p.locator('.y-start-people .y-pick.on').first().waitFor();
    const w = await widths(), on = await picked();
    assert.ok(on >= 0 && w.length > 1, 'one picked, among others');
    assert.deepEqual(w, w.map((_, i) => (i === on ? 60 : 36)));
  };
  await one(); // another you, to start with
  await p.locator('[data-testid=yourself-person]').first().click();
  await one(); // someone you text
  // Who texts whom, under it: both sides in the same plain type.
  assert.deepEqual(await p.locator('.y-start-pair-name, .y-start-pair .y-who-you').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontWeight)), ['400', '400']);
});

test('Ask, with AI on, shows its start page in place of a new conversation, with no box to type in; See How Ask Works brings it back', async () => {
  const p = run.page;
  await p.locator('[data-testid=nav-ask]').click();
  await p.locator('[data-testid=ask-intro]').waitFor();
  assert.equal(await p.locator('[data-testid=ask-input]').count(), 0);
  assert.equal(await p.locator('[data-testid=ask-list]').count(), 0, 'the start page has the whole page');
  assert.equal(await p.locator('[data-testid=ask-provider]').count(), 0);
  assert.equal(await p.locator('.intro-title').innerText(), 'Ask');
  // The Setup Assistant's demo: the question, then an answer (shown finished, with Reduce Motion on).
  await p.locator('[data-testid=ask-intro-demo] [data-testid=ask-answer]').waitFor();
  assert.match(await p.locator('[data-testid=ask-intro-demo] .q').innerText(), /moved to Chicago/);
  await look('ask-intro');
  await p.locator('button[data-action=ask-intro-continue]').click();
  await p.locator('[data-testid=ask-empty]').waitFor();
  await p.locator('[data-testid=ask-input]').waitFor();
  await p.locator('[data-testid=ask-list]').waitFor();
  await until(p, 'kept', () => seen(sb).includes('ask'));
  await look('ask-empty-again');
  await p.locator('button[data-action=ask-intro-again]').click();
  await p.locator('[data-testid=ask-intro]').waitFor();
  await p.locator('button[data-action=ask-intro-continue]').click();
  await p.locator('[data-testid=ask-empty]').waitFor();
  assert.deepEqual(seen(sb), ['yourself', 'ask']);
});

test('Ask\'s back button brings its start page from a conversation; Continue goes back to that conversation', async () => {
  const p = run.page;
  await p.locator('[data-testid=ask-row]').first().click();
  await p.locator('[data-testid=ask-chat]').waitFor();
  await p.getByTestId('ask-intro-back').click();
  await p.locator('[data-testid=ask-intro]').waitFor();
  assert.equal(await p.locator('[data-testid=ask-list]').count(), 0);
  assert.equal(await p.getByTestId('ask-intro-back').count(), 0, 'no back button on the start page itself');
  // The demo shows what Ask shows: the photo of the place in the chat, then the beach photos.
  await p.locator('[data-testid=ask-intro-demo] [data-testid=ask-photos]').waitFor();
  // Real photos (demo_photos), in the app: the apartment in the chat and three by the lake.
  const srcs = await p.locator('[data-testid=ask-intro-demo] img').evaluateAll((els) => els.map((e) => e.getAttribute('src') ?? ''));
  assert.equal(srcs.length, 4);
  assert.ok(srcs.every((s) => s.startsWith('data:image/jpeg')), 'photos, not drawings, and nothing fetched');
  // It opens nothing, so Tab doesn't stop at any of it on the way to Continue.
  for (let i = 0; i < 30; i++) {
    await p.keyboard.press('Tab');
    const at = await p.evaluate(() => ({ inDemo: !!document.activeElement?.closest('[data-testid=ask-intro-demo] button, [data-testid=ask-intro-demo] a'), action: (document.activeElement as HTMLElement | null)?.dataset.action }));
    assert.equal(at.inDemo, false);
    if (at.action === 'ask-intro-continue') break;
    assert.ok(i < 29, 'Continue is reached');
  }
  await p.locator('button[data-action=ask-intro-continue]').click();
  await p.locator('[data-testid=ask-chat]').waitFor();
  assert.equal(await p.locator('[data-testid=ask-row].selected .n').innerText(), 'Who did I have dinner with?');
});

test('once gone past, the pages open on themselves after a restart', async () => {
  await run.close();
  run = await launch(env, { intros: true });
  const p = run.page;
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.locator('[data-testid=nav-yourself]').click();
  await p.locator('[data-testid=yourself-start]').waitFor();
  await p.locator('[data-testid=nav-ask]').click();
  await p.locator('[data-testid=ask-empty]').waitFor();
  assert.equal(await p.locator('[data-testid=yourself-intro], [data-testid=ask-intro]').count(), 0);
});

test('with Reduce Motion, each demo is shown finished and still; Ask\'s start page comes before its AI agreement too', async () => {
  const fresh = sandbox({ identity: true });
  const other = await launch(sandboxEnv(fresh, { UMP_NO_AUTORUN: '1' }), { intros: true });
  try {
    const p = other.page;
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.locator('[data-testid=nav-yourself]').click();
    await p.locator('[data-testid=yourself-intro]').waitFor();
    assert.deepEqual(await p.locator('[data-testid=yourself-intro-text]').allInnerTexts(), ['What were you most worried about this month?', 'Whether I picked the right job', 'I did, right?']);
    assert.equal(await p.locator('[data-testid=yourself-intro-demo] .tour-timer').count(), 0, 'nothing moves on by itself');
    await p.waitForTimeout(600);
    assert.equal(await p.locator('[data-testid=yourself-intro-text]').count(), 3);
    await p.getByTestId('yourself-intro-scene-2').click();
    assert.equal(await p.locator('[data-testid=yourself-intro-text]').count(), 7, 'the whole chat at once');
    await p.locator('[data-testid=nav-ask]').click();
    await p.locator('[data-testid=ask-intro]').waitFor();
    assert.equal(await p.locator('[data-testid=ai-agreement]').count(), 0);
    await p.locator('button[data-action=ask-intro-continue]').click();
    await p.locator('[data-testid=ai-agreement]').waitFor();
    await until(p, 'kept', () => seen(fresh).includes('ask'));
    assert.deepEqual(seen(fresh), ['ask']);
    assert.deepEqual(other.errors, []);
  } finally {
    await other.close();
    fresh.cleanup();
  }
});
