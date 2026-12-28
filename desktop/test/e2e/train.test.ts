// Train Your Own, from AI Settings: a Tinker key, the settings page and its consent, the run (its steps, pausing,
// quitting, a Codex limit), the result with Codex beside it, and deleting it. The pipeline is a stand-in
// (test/fixtures/fake_train.py, by UMP_TRAIN_SCRIPT) that keeps its own folder, so stopping and starting it is real;
// what it asks Codex goes through the app to the stand-in for Codex. Everyone in it is made up.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { act, DESKTOP, launch, readJson, type Running, type Sandbox, sandbox, sandboxEnv, shot, snap, undraggable, until } from './harness.ts';
import { sidesOf } from '../../src/shared/training.ts';

const KEY = 'tml-test-key';
let sb: Sandbox;
let run: Running;
let env: Record<string, string>;

const T = (id: string) => run.page.locator(`[data-testid=${id}]`);
const A = (id: string) => run.page.locator(`button[data-action=${id}]`);
const plan = (p: object) => fs.writeFileSync(path.join(sb.root, 'train-plan.json'), JSON.stringify({ slow: 0, ...p }));
const codex = (p: object = {}) => fs.writeFileSync(path.join(sb.root, 'codex-plan.json'), JSON.stringify({ steps: [], notes: false, answer: 'sounds good', ...p }));
const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const said = () => lines(path.join(sb.root, 'train.log')) as { what: string; key: boolean; pid: number }[];
const calls = () => (lines(path.join(sb.root, 'calls.jsonl')) as { who: string; system: string; prompt: string }[]).filter((c) => /stand-in's/.test(c.system));
const opened = () => (fs.existsSync(path.join(sb.userData, 'opened.txt')) ? fs.readFileSync(path.join(sb.userData, 'opened.txt'), 'utf8') : '');
const yours = (f = '') => path.join(sb.userData, 'your-model', f);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function gone(what: string, ok: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out: ${what}`);
}
// What the page shows, once it does (the app's state is a moment ahead of the window).
async function shows(id: string, want: RegExp | string, what: () => Promise<string | null> = () => T(id).innerText()) {
  let now: string | null = null;
  for (let i = 0; i < 100; i++) {
    now = await what().catch(() => null);
    if (now !== null && (typeof want === 'string' ? now === want : want.test(now))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`${id} shows ${JSON.stringify(now)}, not ${want}`);
}
const picked = (id: string) => shows(id, 'true', () => T(id).getAttribute('aria-checked'));
async function start() {
  run = await launch(env);
  run.page.setDefaultTimeout(20_000);
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await until(run.page, 'first probe', (x) => !!x.probeTime);
}

before(async () => {
  sb = sandbox({ identity: true });
  plan({});
  codex();
  env = sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', UMP_BACKGROUND: '1', UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'),
    FAKE_CODEX_PLAN: path.join(sb.root, 'codex-plan.json'), FAKE_CALLS: path.join(sb.root, 'calls.jsonl'), UMP_CODEX_GAP_MS: '10', UMP_CODEX_MINUTE: '6000',
    UMP_TRAIN_SCRIPT: path.join(DESKTOP, 'test/fixtures/fake_train.py'), FAKE_TRAIN_PLAN: path.join(sb.root, 'train-plan.json'), FAKE_TRAIN_LOG: path.join(sb.root, 'train.log'), UMP_TRAIN_WAIT_MS: '2500',
  });
  await start();
});
after(async () => {
  await run?.close().catch(() => {});
  sb?.cleanup();
});

test('the card: an AI or your own, one or the other; on Codex nothing is about training, and your own waits for a key', async () => {
  const p = run.page;
  await p.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ aiOn: true, aiAgreedAt: new Date().toISOString() }));
  await T('nav-ai').click();
  const card = T('ai-your-model');
  assert.equal((await T('ai-your-model-pick').locator('option').allInnerTexts()).at(-1), 'Train your own · Tinker');
  assert.equal(await T('ai-your-model-pick').locator('option').count(), 6, 'the five your assistant has, and your own');
  assert.equal(await T('ai-your-model-pick').inputValue(), 'codex');
  assert.equal(await T('tinker-key').count() + await T('train-row').count(), 0, 'no key and no training while it\'s Codex');
  await T('ai-your-model-info').click();
  await shows('ai-your-model-pop', /Nothing is trained on you/);
  await p.keyboard.press('Escape');
  await T('ai-your-model-pick').selectOption('own');
  await T('tinker-key').waitFor();
  assert.match(await card.innerText(), /Query a Past You uses Codex until yours is trained[\s\S]*Tinker API key\s+Needed for training\. Kept in your Keychain\.\s+Add key…[\s\S]*Training\s+Needs a Tinker API key\s+Train…/);
  assert.equal(await A('train-open').isDisabled(), true);
  // Back and forth: nothing is lost, and nothing asks when there's nothing to stop.
  await T('ai-your-model-pick').selectOption('codex');
  await T('tinker-key').waitFor({ state: 'detached' });
  await shows('ai-your-model-status', /Signed in/);
  assert.equal(await T('leave-own-confirm').count(), 0);
  await T('ai-your-model-pick').selectOption('own');
  await A('tinker-key-add').click();
  await T('tinker-key-sheet').locator('.link').click();
  await gone('its console opened', () => opened().includes('https://tinker-console.thinkingmachines.ai/'));
  // Query a Past You says why it's still Codex.
  await p.keyboard.press('Escape');
  await T('nav-yourself').click();
  await shows('yourself-provider', /Codex, until yours is trained/);
  await T('yourself-provider').click();
  await A('tinker-key-add').click();
  await T('tinker-key-sheet').waitFor();
});

test('a wrong key is said in the sheet and isn\'t kept; one that works is, and nothing shows it', async () => {
  const p = run.page;
  await T('ask-key').fill('tml-not-it');
  await A('key-save').click();
  await T('key-error').waitFor();
  await shows('key-error', /didn't take that key/);
  assert.equal((await snap(p)).training.key, false);
  await T('ask-key').fill(KEY);
  await A('key-save').click();
  await T('tinker-key-sheet').waitFor({ state: 'detached' });
  assert.equal((await snap(p)).training.key, true);
  await shows('tinker-key', /Added\. Kept in your Keychain\.\s+Remove/);
  await gone('it can be opened', () => A('train-open').isEnabled());
  const all = JSON.stringify(await snap(p));
  assert.ok(!all.includes(KEY) && !all.includes('tml-not-it'), 'the window never gets it back, nor the log');
  assert.ok(!(await p.content()).includes(KEY));
});

test('the settings: years, people, size and speed, and an estimate that follows them', async () => {
  const p = run.page;
  await A('train-open').click();
  await T('train-years').waitFor();
  assert.equal(await T('train-page').locator('.large-title h2').innerText(), 'Train your own');
  assert.equal(await T('nav-ai').getAttribute('aria-current'), 'page');
  assert.deepEqual(await undraggable(p), []);
  const years = await T('train-from').locator('option').allInnerTexts();
  assert.deepEqual(years.slice(0, 3), ['From the start', 'Last 3 years', 'From 2018']);
  await shows('train-people', /22 people have enough messages\. Leave anyone out\./);
  const estimate = () => T('train-estimate').innerText();
  assert.equal(await estimate(), 'About 5–11 hours · about $5–7 at Tinker');
  await T('train-size').selectOption('full');
  assert.equal(await estimate(), 'A day or more · about $9–12 at Tinker');
  await T('train-speed').selectOption('free');
  assert.match(await estimate(), /free at Tinker/);
  await shows('train-page', /Tinker still asks for a balance above zero/);
  await T('train-size').selectOption('standard');
  await T('train-speed').selectOption('paid');
  assert.equal(await T('train-rank').count(), 0, 'folded away');
  await T('train-advanced').click();
  assert.deepEqual([await T('train-rank').inputValue(), await T('train-rate').inputValue(), await T('train-passes').inputValue()], ['32', '0.0003', '1']);

  // Everyone is in; two are left out, found by name.
  await A('train-choose-people').click();
  assert.equal(await T('train-person').count(), 30);
  assert.equal(await T('train-person').locator('input:checked').count(), 30);
  await T('train-people-search').fill('okafor');
  assert.equal(await T('train-person').count(), 1);
  await T('train-person').click();
  await T('train-people-search').fill('zzz');
  await shows('train-people-sheet', /Nobody by that name/);
  await T('train-people-search').fill('');
  await T('train-person').first().click();
  await shows('train-left-out', '2 left out');
  await A('train-people-done').click();
  await shows('train-people', /2 left out\./);

  // Too little left: said instead of Train.
  await T('train-from').selectOption('2026');
  assert.equal(await A('train-start').count(), 1, 'one year with plenty in it is enough');
  await A('train-choose-people').click();
  for (let i = 1; i < 20; i++) await T('train-person').nth(i).locator('input').uncheck();
  await A('train-people-done').click();
  await T('train-chosen-too-little').waitFor();
  await A('train-start').waitFor({ state: 'detached' });
  await A('train-choose-people').click();
  await A('train-everyone').click();
  await shows('train-left-out', 'Everyone is in');
  await T('train-person').filter({ hasText: 'Tom Okafor' }).click();
  await A('train-people-done').click();
  await T('train-from').selectOption('2019');

  // Kept while another page is looked at.
  await T('train-back').click();
  await T('ai-page').waitFor();
  await A('train-open').click();
  await T('train-years').waitFor();
  assert.equal(await T('train-from').inputValue(), '2019');
  await shows('train-people', /1 left out\./);
});

test('nothing starts until the box is ticked and Codex\'s data settings are checked; then the six steps go by', async () => {
  const p = run.page;
  await shows('train-leaves', /To OpenAI, through Codex[\s\S]*other people’s messages[\s\S]*To Thinking Machines, through Tinker/);
  assert.equal(await A('train-start').isDisabled(), true);
  await T('train-agree').click();
  assert.equal(await A('train-start').isEnabled(), true);
  plan({ slowAt: { write: 0.25 }, items: { write: 30 } });
  await A('train-start').click();
  await T('ask-retention').waitFor(); // OpenAI's data settings, as before anything else goes to Codex
  assert.equal((await snap(p)).training.run, null);
  await T('ask-retention').locator('input[type=checkbox]').check();
  await A('confirm-retention').click();
  await T('train-steps').waitFor();
  const s = await until(p, 'writing', (x) => (x.training.run?.steps[2].done ?? 0) >= 3);
  assert.deepEqual([s.training.run!.settings.from, s.training.run!.settings.leaveOut], [2019, ['person-4']]);
  await shows('train-step-gather', /^(?:\d\s+)?Gather your messages\s+Done$/);
  await shows('train-step-write', /^(?:\d\s+)?Write examples\s+\d+ of 30(?:\s+(?:About|Almost) .* this step)?$/); // the title and how far, nothing of how
  assert.equal(await T('train-step-write').getAttribute('aria-current'), 'step');
  await shows('train-page', /You can close the window: it keeps going in the menu bar/);
  const job = readJson(yours('run/job.json'));
  assert.equal(job.name, 'Ada Lovelace');
  assert.equal(job.targets.decisions, 430);
  assert.ok(calls().some((c) => /pick step/.test(c.system) && c.prompt.includes('pick item 0')), 'its questions reach Codex, instructions and all');
  assert.ok(said().filter((x) => x.what.startsWith('run')).every((x) => x.key), 'given the key');
  // The card says where it is, and opens it.
  await T('train-back').click();
  await shows('train-row-status', /^Step 3 of 6 · Write examples · \d+%$/);
  await T('train-row').click();
  await T('train-steps').waitFor();
});

test('Pause ends its process and Resume goes on from there', async () => {
  const p = run.page;
  const pid = said().at(-1)!.pid;
  await A('train-pause').click();
  await T('train-waiting').waitFor();
  await shows('train-why', 'Paused. Nothing it made is lost.');
  await gone('its process', () => !alive(pid));
  const had = (await snap(p)).training.run!.steps[2].done;
  await T('train-back').click();
  await shows('train-row-status', /^Paused · Step 3 of 6/);
  await T('train-row').click();
  await A('train-resume').click();
  await until(p, 'further', (x) => x.training.run?.status === 'running' && x.training.run.steps[2].done > had);
  await T('train-waiting').waitFor({ state: 'detached' });
  const rows = lines(yours('run/write.jsonl')).map((x) => x.i);
  assert.equal(new Set(rows).size, rows.length, 'nothing written twice');
});

test('picking another AI while yours is being trained: it asks, then pauses it, and it\'s there to resume when yours is picked again', async () => {
  const p = run.page;
  await T('train-back').click();
  const pick = T('ai-your-model-pick');
  await pick.selectOption('claude-code');
  await shows('leave-own-confirm', /Switch to Claude Code\?\s+Your own is still being trained\. It pauses and keeps what it finished/);
  await A('confirm-cancel').click();
  await T('leave-own-confirm').waitFor({ state: 'detached' });
  assert.equal(await pick.inputValue(), 'own');
  assert.equal((await snap(p)).training.run!.status, 'running');
  const pid = said().at(-1)!.pid;
  await pick.selectOption('claude-code');
  // Every choice the menu shows as it changes: never the AI it ran on before your own.
  await pick.evaluate((el: HTMLSelectElement) => {
    const w = window as unknown as { shown: string[] };
    w.shown = [];
    const look = () => { if (w.shown.at(-1) !== el.value) w.shown.push(el.value); if (el.isConnected && w.shown.length < 50) setTimeout(look, 4); };
    look();
  });
  await A('confirm').click();
  const s = await until(p, 'on Claude Code', (x) => !x.training.own && x.ask.settings.yours === 'claude-code');
  assert.deepEqual([s.training.run!.status, s.training.run!.pause!.why], ['paused', 'you']);
  await gone('its process', () => !alive(pid));
  await T('train-row').waitFor({ state: 'detached' });
  assert.equal(await pick.inputValue(), 'claude-code');
  await p.waitForFunction(() => (window as unknown as { shown: string[] }).shown.at(-1) === 'claude-code'); // its last look can come a moment after ours
  assert.deepEqual(await p.evaluate(() => (window as unknown as { shown: string[] }).shown), ['own', 'claude-code']);
  await pick.selectOption('own');
  await shows('ai-your-model-status', /Query a Past You uses Claude Code until yours is trained/);
  await shows('train-row-status', /^Paused · Step 3 of 6/);
  const asked = calls().length;
  await T('train-row').click();
  await A('train-resume').click();
  await until(p, 'further', (x) => x.training.run?.status === 'running' && x.training.run.steps[2].done > s.training.run!.steps[2].done);
  assert.deepEqual([...new Set(calls().slice(asked).map((c) => c.who))], ['codex'], 'Codex still writes the examples, whatever answers until then');
});

test('closing the window leaves it going; quitting pauses it, and it carries on by itself when the app opens again', async () => {
  const at = (await snap(run.page)).training.run!.steps[2].done;
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await gone('it went on', () => lines(yours('run/write.jsonl')).length > at + 1);
  assert.match(opened(), /notify: Homecoming is still running/);
  const back = run.app.waitForEvent('window');
  await run.app.evaluate(({ app }) => void app.emit('activate'));
  run.page = await back;
  await run.page.waitForSelector('[data-testid=app]');
  assert.equal((await snap(run.page)).training.run!.status, 'running');

  const pid = said().at(-1)!.pid;
  await run.close();
  await gone('its process', () => !alive(pid));
  assert.equal(readJson(yours('state.json')).run.pause.why, 'quit');
  const had = lines(yours('run/write.jsonl')).length;
  await start();
  await until(run.page, 'carried on', (x) => x.training.run?.status === 'running' && x.training.run.steps[2].done > had);
});

test('Codex\'s limit: it says until when, waits, and carries on by itself', async () => {
  const p = run.page;
  await T('nav-ai').click();
  await T('train-row').click();
  codex({ fail: `You've hit your usage limit. {"type":"usage_limit_reached","resets_at":${Math.ceil(Date.now() / 1000) + 8}}` });
  await T('train-waiting').waitFor();
  assert.equal(await T('train-waiting').getAttribute('data-why'), 'limit');
  await shows('train-why', /^Codex’s limit is used up\. It carries on at \d+:\d\d [AP]M\.$/);
  codex();
  await until(p, 'carried on', (x) => x.training.run?.status === 'running' && x.training.run.steps[2].done > 0);
  await T('train-waiting').waitFor({ state: 'detached' });
});

test('Codex signed out, and AI turned off: each says so, with what carries it on', async () => {
  const p = run.page;
  plan({ slowAt: { write: 0.25, train: 0.08 }, items: { write: 30 } });
  codex({ fail: 'unexpected status 401 Unauthorized' });
  await until(p, 'signed out', (x) => x.training.run?.pause?.why === 'signin');
  await shows('train-why', /^Codex isn’t signed in/);
  assert.equal(await T('train-waiting').locator('button', { hasText: 'Sign In' }).count(), 1);
  assert.equal(await p.locator('.toast').count(), 0, 'the page says it: no toast over it');
  codex();
  await p.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ aiOn: false }));
  await A('train-resume').click();
  await until(p, 'AI off', (x) => x.training.run?.pause?.why === 'ai-off');
  await A('train-ai-on').click();
  await until(p, 'carried on', (x) => x.training.run?.status === 'running');
});

test('training: how long, and what it cost so far; then the result, with Codex beside it', async () => {
  const p = run.page;
  await until(p, 'training', (x) => (x.training.run?.steps[4].done ?? 0) >= 4);
  await shows('train-so-far', /so far · \$\d\.\d\d at Tinker$/);
  assert.equal(await T('train-steps').locator('figure, polyline').count(), 0, 'no chart');
  await T('train-scores').waitFor({ timeout: 40_000 });
  await shows('train-verdict', 'Too close to call.');
  assert.doesNotMatch(await T('train-page').innerText(), /luck|graded|grader|moments|training steps|Inkling|examples/i, 'nothing of how it was made or checked');
  const score = (of: string) => Promise.all([T(`score-${of}-yours`).innerText(), T(`score-${of}-codex`).innerText()]);
  assert.deepEqual([await score('both'), await score('call'), await score('voice')], [['40%', '28%'], ['63%', '65%'], ['58%', '35%']]);
  const t = (await snap(p)).training;
  assert.equal(t.using, null, 'nothing switched');
  await picked('keep-ai');
  assert.equal(t.run!.status, 'done');
  assert.equal(await p.locator('.toast').count(), 0);

  // Compare: a moment at a time, round and round. Whose reply is whose isn't said until one is picked.
  await shows('compare-at', '1 of 6');
  await shows('compare-chat', /are you still up for saturday/);
  await shows('compare-real', /What you sent\s+lake!! ill drive if you bring snacks/);
  const [a, b] = sidesOf('m0');
  const words = { yours: 'lake for sure', codex: 'I would love to go' };
  await shows('compare-a', new RegExp(`^A\\s+${words[a]}`));
  await shows('compare-b', new RegExp(`^B\\s+${words[b]}`));
  assert.doesNotMatch(await T('train-compare').innerText(), /Yours|Codex/);
  await T(a === 'codex' ? 'compare-a' : 'compare-b').click();
  await shows(a === 'codex' ? 'compare-a' : 'compare-b', /^Codex\s*Your pick\s+I would love/);
  await shows(a === 'codex' ? 'compare-b' : 'compare-a', /^Yours\s+lake for sure/);
  await shows('compare-say', 'Your picks so far: 0 for yours, 1 for Codex.');
  await T('compare-next').click();
  await shows('compare-a', /^A\s/);
  await T(sidesOf('m1')[0] === 'codex' ? 'compare-a' : 'compare-b').click();
  await shows('compare-say', 'Your picks so far: 0 for yours, 2 for Codex.');
  await T('compare-previous').click();
  await shows('compare-a', /^(?:Yours|Codex)/); // picked already: still said
  await T('compare-previous').click();
  await shows('compare-at', '6 of 6');
});

test('Use mine, and back: here, on the card, and past a relaunch', async () => {
  const p = run.page;
  await T('nav-yourself').click();
  await shows('yourself-provider', /Claude Code, until you pick yours/);
  await T('yourself-provider').click();
  await T('train-row').click();
  await T('use-mine').click();
  const s = await until(p, 'yours', (x) => !!x.training.using);
  assert.deepEqual([s.mine?.id, s.mine?.key], [s.training.using, true], 'Query a Past You answers on it');
  await picked('use-mine');
  await T('train-back').click();
  assert.match(await T('ai-your-model-pick').locator('option:checked').innerText(), /^Mine · trained \w+ \d+$/);
  await shows('train-row-status', /^Trained \w+ \d+, \d{4}$/);
  await shows('ai-your-model', /go to Thinking Machines/);
  await T('ai-your-model-info').click();
  await shows('ai-your-model-pop', /trained on your messages/);
  await p.keyboard.press('Escape');
  await run.close();
  await start();
  assert.equal((await snap(run.page)).training.using, s.training.using);
  await T('nav-ai').click();
  await T('ai-your-model-pick').selectOption('codex');
  await until(run.page, 'Codex', (x) => x.training.using === null && !x.training.own);
  await T('train-row').waitFor({ state: 'detached' });
  assert.equal(await T('ai-your-model-pick').locator('option').count(), 7, 'the five, mine, and training another');
  await T('ai-your-model-pick').selectOption(s.training.using!);
  await until(run.page, 'mine again', (x) => x.training.using === s.training.using && x.training.own);
  await T('train-row').click();
  await T('train-scores').waitFor();
  await picked('use-mine');
  await T('keep-ai').click();
  await picked('keep-ai');
  assert.equal((await snap(run.page)).training.using, null);
  await T('use-mine').click();
  await picked('use-mine');
});

test('taking the key away says what it stops, and does', async () => {
  const p = run.page;
  await T('train-back').click();
  await A('tinker-key-remove').click();
  await shows('tinker-key-confirm', /can’t answer without it, so Query a Past You goes back to Codex/);
  await A('confirm').click();
  const s = await until(p, 'gone', (x) => !x.training.key);
  assert.equal(s.training.using, null);
  assert.equal(s.training.models.length, 1, 'the model is kept');
  await A('tinker-key-add').click();
  await T('ask-key').fill(KEY);
  await A('key-save').click();
  await until(p, 'back', (x) => x.training.key === true);
  await T('tinker-key-sheet').waitFor({ state: 'detached' });
});

test('Train again, stopped and deleted: the first model stays', async () => {
  const p = run.page;
  plan({ slowAt: { write: 0.25 }, items: { write: 30 } });
  await T('train-row').click();
  await A('train-again').click();
  await T('train-years').waitFor();
  assert.equal(await T('train-from').inputValue(), '2019', 'as it was trained last');
  await T('train-back').click();
  await T('train-scores').waitFor(); // back to the result, not out
  await A('train-again').click();
  await T('train-agree').click();
  await A('train-start').click();
  await until(p, 'writing', (x) => (x.training.run?.steps[2].done ?? 0) >= 2);
  const pid = said().filter((x) => x.what.startsWith('run')).at(-1)!.pid;
  await A('train-stop').click();
  await shows('train-stop-confirm', /Everything it made so far is deleted/);
  await A('confirm-cancel').click();
  assert.equal((await snap(p)).training.run!.status, 'running');
  await A('train-stop').click();
  await A('confirm').click();
  await until(p, 'stopped', (x) => x.training.run === null);
  await gone('its process', () => !alive(pid));
  assert.equal(fs.existsSync(yours('run')), false);
  await T('train-scores').waitFor();
});

test('something that keeps going wrong: said, with Try again', async () => {
  const p = run.page;
  plan({ error: { step: 'pick', text: 'The made-up library ran out of moments.' } });
  await A('train-again').click();
  await T('train-agree').click();
  await A('train-start').click();
  await until(p, 'failed', (x) => x.training.run?.status === 'failed');
  await shows('train-waiting', /Something went wrong[\s\S]*The made-up library ran out of moments\.\s+Try again/);
  plan({ slowAt: { write: 0.5 } });
  await A('train-resume').click();
  await until(p, 'going', (x) => x.training.run?.status === 'running' && x.training.run.steps[1].status === 'done');
  await A('train-stop').click();
  await A('confirm').click();
  await until(p, 'stopped', (x) => x.training.run === null);
});

test('a phone taken out of the library takes an unfinished training that learned from it along', async () => {
  const p = run.page;
  plan({ slowAt: { write: 0.25 }, items: { write: 30 } });
  await A('train-again').click();
  await T('train-agree').click();
  await A('train-start').click();
  await until(p, 'writing', (x) => (x.training.run?.steps[2].done ?? 0) >= 2);
  const models = (await snap(p)).training.models.length;
  assert.equal((await act(p, 'iphone_backup', 'forget-phone', { confirmed: true })).ok, true);
  await until(p, 'dropped', (x) => x.training.run === null);
  assert.equal(fs.existsSync(yours('run')), false, 'its copy of the library is gone');
  assert.equal((await snap(p)).training.models.length, models, 'one already trained stays');
  await until(p, 'done', (x) => !x.jobs.length, 60_000);
});

test('a deleted training that\'s still at Tinker: said, until it\'s deleted there too', async () => {
  const p = run.page;
  plan({ slow: 0, slowAt: { train: 0.05 } });
  await A('train-again').click();
  await T('train-agree').click();
  await A('train-start').click();
  await until(p, 'a saved state', (x) => (x.training.run?.steps[4].done ?? 0) >= 10);
  plan({ delete_fails: true });
  await A('train-stop').click();
  await A('confirm').click();
  await shows('train-undeleted', /What a deleted training saved is still at Tinker\. Homecoming keeps trying to delete it\./);
  plan({});
  await until(p, 'deleted', (x) => !x.training.undeleted);
  await T('train-undeleted').waitFor({ state: 'detached' });
});

test('waiting its turn on the free model: the paid one instead, with everything made so far', async () => {
  const p = run.page;
  plan({ slowAt: { train: 30 } });
  await A('train-again').click();
  await T('train-speed').selectOption('free');
  await T('train-agree').click();
  await A('train-start').click();
  await until(p, 'waiting its turn', (x) => x.training.run?.steps[3].status === 'done');
  await A('train-pay').click();
  await shows('train-pay-confirm', /It comes to about \$\d+–\d+ at Tinker, from your balance there\. Everything it made so far is kept\./);
  await shot(p, 'train-pay');
  plan({ slowAt: { train: 0.3 } });
  await A('confirm').click();
  await until(p, 'training', (x) => (x.training.run?.steps[4].done ?? 0) >= 2);
  const now = (await snap(p)).training.run!;
  assert.deepEqual([now.settings.speed, now.steps[3].status, now.cost > 0], ['paid', 'done', true]);
  await T('train-free').waitFor({ state: 'detached' });
  await A('train-stop').click();
  await A('confirm').click();
  await until(p, 'stopped', (x) => x.training.run === null);
});

test('Delete this model: if Tinker doesn\'t, it says so and keeps it; then it\'s gone from both', async () => {
  const p = run.page;
  const m = (await snap(p)).training.models[0];
  plan({ delete_fails: true });
  await T('train-scores').waitFor();
  await A('train-delete').click();
  await A('confirm').click();
  await T('train-delete-error').waitFor();
  await shows('train-delete-error', /still there/);
  assert.equal(await A('train-delete-here').count(), 1);
  assert.equal((await snap(p)).training.models.length, 1);
  plan({});
  await A('confirm').click();
  await until(p, 'deleted', (x) => !x.training.models.length);
  assert.ok(said().some((x) => x.what.startsWith('delete') && x.what.includes(m.path)));
  assert.deepEqual(fs.readdirSync(yours()), ['state.json']);
  await T('train-years').waitFor(); // back where one is trained
  await T('train-back').click();
  assert.equal(await T('ai-your-model-pick').inputValue(), 'own', 'it wasn\'t in use, so what\'s picked stays');
  assert.equal(await T('ai-your-model-pick').locator('option').count(), 6);
  await shows('train-row', /Training\s+On your own messages\s+Train…/);
});

test('too little to learn from: said plainly, with what it takes, and no Train', async () => {
  plan({ survey: { years: [{ year: 2025, replies: 640 }], people: [{ id: 'a', name: 'Priya Shah', messages: 900, yours: 400, practice: true }], updatedAt: '2026-12-20T09:00:00Z' } });
  await run.close();
  await start();
  await T('nav-ai').click();
  await T('ai-your-model-pick').selectOption('own');
  await A('train-open').click();
  await T('train-too-little').waitFor();
  await shows('train-too-little', /There isn’t enough to learn from yet\s+It takes at least 2,000 replies you typed, and 4 people you text a lot\. So far there are 640 replies, and 1 person\./);
  assert.equal(await A('train-start').count(), 0);
  assert.deepEqual(run.errors, []);
});
