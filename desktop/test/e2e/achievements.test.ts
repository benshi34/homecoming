// Achievements as they're unlocked (achievements.tsx): several at once are a sheet, all the medals and then a card each,
// on Home once setting up is over; one is a popup that takes no focus and holds nothing up. Each is shown once. The
// library's numbers are given here (heldPython says). Hidden test runs skip all of it unless they're about it
// (UMP_UNLOCKS=1), as the rest of the tests are.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { QUIPS } from '../../src/shared/achievements.ts';
import { heldPython, launch, leftSetup, openSources, readJson, type Running, type Sandbox, sandbox, sandboxEnv, shot, until } from './harness.ts';

const runs: Running[] = [];
const boxes: Sandbox[] = [];
after(async () => {
  for (const r of runs) await r.close().catch(() => {});
  boxes.forEach((b) => b.cleanup());
});
const stats = (photos: number) => ({ sources: {}, records: 0, messages: 12_000, photos, emails: 0, mine: { messages: 0, hours: Array(24).fill(0), streak: [0, null, null] }, first: '2019-01-01', last: '2026-01-01' });
const kept = (sb: Sandbox): string[] => readJson(path.join(sb.userData, 'state.json')).settings?.unlocked ?? [];
const forget = (sb: Sandbox) => fs.rmSync(path.join(sb.userData, 'explore-cache/collection.json'), { force: true }); // what was worked out last time

test('the first time: over Home once setting up is left, every medal, then a card each; the next ones pop up; each once', async () => {
  const sb = sandbox({ identity: true });
  boxes.push(sb);
  const py = heldPython(sb);
  py.says('collection', stats(150));
  const env = sandboxEnv(sb, { UMP_PYTHON: py.python, UMP_UNLOCKS: '1' });
  const start = async (assistant = false) => {
    const r = await launch(env, { assistant });
    runs.push(r);
    return r;
  };
  let run = await start(true);
  let p = run.page;
  const haul = p.locator('[data-testid=haul]');
  // Not over the Setup Assistant. Nor on another page: it comes up when you're back on Home.
  await until(p, 'checked', (x) => !!x.probeTime);
  await p.waitForTimeout(2500);
  assert.equal(await haul.count(), 0, 'not over setting up');
  await leftSetup(p);
  await p.locator('[data-testid=nav-explore]').click();
  await until(p, 'this Mac read', (x) => x.summary.records > 0 && !x.jobs.length, 90_000);
  await p.waitForTimeout(3000);
  assert.equal(await haul.count(), 0, 'not over Explore');
  await p.locator('[data-testid=nav-home]').click();
  await haul.waitFor({ timeout: 20_000 });
  const medals = await p.locator('[data-testid^=haul-][aria-label]').count();
  const n = Number(/(\d+) Achievements Unlocked/.exec(await haul.innerText())![1]);
  await until(p, 'kept', () => kept(sb).length === n);
  assert.ok(medals >= 3 && n > medals, `${n} on ${medals} medals: the tiers on the way count`);
  await shot(p, 'achievements-first');
  // A card each, with its own words; the arrow keys go back and forth too.
  await p.locator('[data-action=haul-next]').click();
  const card = p.locator('[data-testid=haul] [data-testid=award]');
  const said = async () => {
    const q = QUIPS[(await card.getAttribute('data-award'))!];
    const words = await card.innerText();
    for (const x of [/new achievement!/i, q.name, q.line]) assert.ok(x instanceof RegExp ? x.test(words) : words.includes(x), `${x} in ${words}`);
    return q.name;
  };
  const one = await said();
  await p.keyboard.press('ArrowRight');
  assert.notEqual(await said(), one);
  await p.keyboard.press('ArrowLeft');
  assert.equal(await said(), one);
  for (let i = 1; i < medals; i++) {
    await p.locator('[data-action=haul-next]').click();
    assert.equal(await p.locator('[data-testid=haul-at]').innerText(), `${i + 1} of ${medals}`);
    await said();
  }
  assert.equal(await p.locator('[data-action=haul-skip]').count(), 0, 'nothing left to skip');
  await p.locator('[data-action=haul-next]', { hasText: 'Done' }).click();
  await haul.waitFor({ state: 'detached' });
  assert.deepEqual(run.errors, []);
  await run.close();

  // Opened again: nothing new, nothing shown.
  forget(sb);
  run = await start();
  p = run.page;
  await until(p, 'checked', (x) => !!x.probeTime && !x.jobs.length, 90_000);
  await p.waitForTimeout(4000);
  assert.equal(await p.locator('[data-testid=haul], [data-testid=unlock]').count(), 0, 'each once');
  await run.close();

  // A thousand photos now: that one, at the top of the window, and what's under it still works.
  forget(sb);
  py.says('collection', stats(1500));
  run = await start();
  p = run.page;
  const popup = p.locator('[data-testid=unlock]');
  await popup.waitFor({ timeout: 90_000 });
  assert.equal(await popup.getAttribute('data-award'), 'photos:1000');
  assert.ok((await popup.innerText()).includes(QUIPS['photos:1000'].line));
  assert.equal(await popup.evaluate((e) => e.contains(document.activeElement)), false, 'it takes no focus');
  await p.locator('[data-testid=nav-general]').click();
  await p.locator('[data-testid=nav-general][aria-current=page]').waitFor();
  await p.locator('[data-action=unlock-close]').click();
  await popup.waitFor({ state: 'detached' });
  await until(p, 'kept', () => kept(sb).includes('photos:1000'));
  // Collected's medal opens its card again, with the tiers before it.
  await openSources(p, 'done');
  await p.locator('[data-testid=badge-photos][data-earned=true]').click();
  const again = p.locator('[data-testid=award-sheet]');
  await again.locator('[data-award="photos:1000"]').waitFor();
  assert.doesNotMatch(await again.innerText(), /new achievement/i);
  await again.locator('[data-testid=award-tier-0]').click();
  assert.ok((await again.innerText()).includes(QUIPS['photos:100'].line));
  assert.ok(await again.locator('[data-testid=award-tier-2]').isDisabled(), 'the next tier\'s is a surprise');
  await p.keyboard.press('Escape');
  await again.waitFor({ state: 'detached' });
  assert.deepEqual(run.errors, []);
  await run.close();

  // Read-only mode couldn't keep that you saw them: none.
  const s = readJson(path.join(sb.userData, 'state.json'));
  delete s.settings.unlocked;
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify(s));
  run = await launch({ ...env, UMP_READONLY: '1' });
  runs.push(run);
  await until(run.page, 'checked', (x) => !!x.probeTime);
  await run.page.waitForTimeout(3000);
  assert.equal(await run.page.locator('[data-testid=haul], [data-testid=unlock]').count(), 0);
});

test('they wait for the tutorial, and for the moment everything unlocks', async () => {
  const sb = sandbox({ identity: true });
  boxes.push(sb);
  fs.mkdirSync(sb.userData, { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 2, onboarding: { done: true, tutorial: { done: ['tour', 'export'], pick: 'none' } } }));
  const py = heldPython(sb);
  py.says('collection', stats(150));
  const run = await launch(sandboxEnv(sb, { UMP_PYTHON: py.python, UMP_UNLOCKS: '1' }));
  runs.push(run);
  const p = run.page;
  const haul = p.locator('[data-testid=haul]');
  await until(p, 'this Mac read', (x) => !!x.probeTime && x.summary.records > 0 && !x.jobs.length, 120_000);
  await p.locator('[data-testid=tutorial-card]').waitFor();
  await p.waitForTimeout(3000);
  assert.equal(await haul.count(), 0, 'not before the tutorial');
  await p.locator('button[data-action=tutorial-go]').click();
  // Its last part, with no account picked: Add More, Collected, and the bar there.
  for (const [at, press] of [['add-more', 'button[data-action=coach-next]'], ['collected', '[data-testid=sources-tab-done]'], ['stops', 'button[data-action=coach-next]']]) {
    await p.locator(`[data-testid=tour][data-mark=${at}] .coach-card.shown`).waitFor();
    assert.equal(await haul.count(), 0, `not during it: ${at}`);
    await p.locator(press).click();
  }
  await p.locator('[data-testid=unlocked]').waitFor();
  assert.equal(await haul.count(), 0, 'not over everything unlocking');
  await haul.waitFor({ timeout: 20_000 });
  assert.equal(await p.locator('[data-testid=unlocked]').count(), 0);
  assert.deepEqual(run.errors, []);
});
