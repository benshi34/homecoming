// Changing your mind while the app is at something: Watch Downloads turned off while a download is looked at, an export
// un-requested while its email is looked for, an inbox turned off while Claude may look in it, another AI picked (or AI
// turned off) while the one picked is checked, and a sign-in left unfinished. What you chose last holds. Stand-ins for
// Claude Code and Codex, and for a local model's server.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fakeModelServer, type FakeServer } from '../fakes/model_servers.ts';
import { act, confirmClaude, DESKTOP, find, heldPython, launch, type Running, type Sandbox, sandbox, sandboxEnv, until } from './harness.ts';

let sb: Sandbox;
let run: Running;
let py: ReturnType<typeof heldPython>;
let models: FakeServer;
let asked = 0; // times the local server was asked for its models, and what it waits for before it answers
let answer: Promise<unknown> | undefined;
const file = (n: string) => path.join(sb.home, n);
const fake = (n: string) => path.join(DESKTOP, 'test/fakes', n);
const opened = () => (fs.existsSync(path.join(sb.userData, 'opened.txt')) ? fs.readFileSync(path.join(sb.userData, 'opened.txt'), 'utf8') : '');
const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const runs = () => lines(file('agent.log'));
const saved = () => JSON.parse(fs.readFileSync(path.join(sb.userData, 'state.json'), 'utf8')).sources;
const askApi = (x: object) => run.page.evaluate((v) => (window as unknown as { api: { ask(x: object): Promise<unknown> } }).api.ask(v), x);
const settings = (x: object) => run.page.evaluate((v) => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings(v), x);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  sb = sandbox({ identity: true });
  py = heldPython(sb);
  models = await fakeModelServer(['qwen3:8b'], () => (asked++, answer ?? Promise.resolve()));
  const slow = ['Opening their email', 'Looking in the inbox', 'Still looking', 'Still looking', 'Still looking', 'Still looking'];
  fs.writeFileSync(file('plan.json'), JSON.stringify({ download: [
    { steps: ['Opening their email'], result: 'needs_you Sign in to ada@example.com in Chrome.', sleep: 0.2 },
    { steps: ['Opening LinkedIn'], result: 'not_ready', sleep: 0.2 },
    { steps: slow, result: 'downloading', sleep: 2 },
    { steps: ['Opening LinkedIn'], result: 'not_ready', sleep: 0.2 },
  ] }));
  fs.writeFileSync(file('claude-plan.json'), JSON.stringify({ error: 'Not logged in · Please run /login', exit: 1 }));
  fs.writeFileSync(file('codex-plan.json'), JSON.stringify({ answer: 'Done.' }));
  run = await launch(sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', UMP_PYTHON: py.python, UMP_SIGNAL_MS: '500', UMP_MAIL_DB: file('no-mail/Envelope Index'), UMP_NOTIFICATIONS_DB: file('no-notifications/db'),
    UMP_AGENT_CMD: fake('fake_claude_browser.py'), FAKE_BROWSER_PLAN: file('plan.json'), FAKE_BROWSER_LOG: file('agent.log'),
    UMP_CLAUDE_CMD: fake('fake_claude.py'), FAKE_CLAUDE_PLAN: file('claude-plan.json'), UMP_CODEX_CMD: fake('fake_codex.py'), FAKE_CODEX_PLAN: file('codex-plan.json'),
    FAKE_CALLS: file('calls.log'), FAKE_SIGN_IN_SECONDS: '4',
  }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await until(run.page, 'first probe', (x) => !!x.probeTime);
  await confirmClaude(run.page);
  await settings({ aiOn: true, aiAgreedAt: new Date().toISOString(), agentExports: true, agentDownloads: true });
});
after(async () => {
  await run?.close();
  await models?.close();
  sb?.cleanup();
});

test('Watch Downloads turned off while a download is looked at: it stays there, until it\'s on again', async () => {
  const p = run.page;
  await act(p, 'discord', 'mark-requested');
  py.hold('identify');
  const zip = path.join(sb.downloads, path.basename(sb.exports.discord));
  fs.copyFileSync(sb.exports.discord, zip);
  await py.waiting('identify');
  await settings({ watchDownloads: false });
  py.release('identify');
  await pause(3000);
  assert.ok(fs.existsSync(zip), 'left in Downloads');
  assert.ok(!fs.existsSync(path.join(sb.corpus, 'imports/discord')), 'nothing went in');
  await settings({ watchDownloads: true });
  await until(p, 'imported once it\'s on', (x) => find(x, 'discord').section === 'done' && !x.jobs.length);
  assert.ok(!fs.existsSync(zip));
});

test('"I haven\'t requested it" while its email is looked for: nothing comes of the email, then or later', async () => {
  const p = run.page;
  const email = (at: string) => py.says('export-signals', { readable: true, matches: [{ source: 'instagram', at, via: 'Mail', text: 'Your Instagram information is ready to download',
    sender: 'no-reply@mail.instagram.com', link: 'https://accountscenter.instagram.com/info_and_permissions/dyi/?id=42' }] });
  await act(p, 'instagram', 'open');
  py.hold('export-signals');
  await act(p, 'instagram', 'mark-requested');
  await py.waiting('export-signals');
  email(new Date().toISOString());
  await pause(50);
  await act(p, 'instagram', 'unrequest');
  py.release('export-signals');
  await pause(3000); // the look under way, and a few after it
  assert.deepEqual([saved().instagram.readySignal, saved().instagram.requestedAt, saved().instagram.agent], [undefined, undefined, undefined]);
  assert.doesNotMatch(opened(), /notify: Your Instagram/);
  assert.equal(runs().length, 0, 'Claude isn\'t sent to download it');
  // Its page is still open: an email from after that is about it.
  email(new Date().toISOString());
  await until(p, 'ready', () => !!saved().instagram.readySignal);
  await until(p, 'downloading', () => runs().length === 1);
  await act(p, 'instagram', 'agent-stop');
  await act(p, 'instagram', 'skip', { reason: 'I don\'t use it' });
  fs.rmSync(file('agent.log'), { force: true });
});

test('an inbox turned off while Claude waits for you, or is at it: it starts over, told not to look there', async () => {
  const p = run.page;
  const off = (on: string[]) => settings({ inboxesOff: on });
  await act(p, 'linkedin', 'mark-requested');
  await act(p, 'linkedin', 'agent-download');
  await until(p, 'needs you', (x) => find(x, 'linkedin').status.startsWith('Needs you'), 20_000);
  assert.match(runs()[0].prompt, /Their addresses: ada@example\.com/);
  await off(['ada@example.com']);
  await act(p, 'linkedin', 'agent-continue', { reply: 'My mail is somewhere else now' });
  await until(p, 'looked again', () => runs().length === 2 && saved().linkedin.agent?.status === 'not_ready', 20_000);
  const second = runs()[1];
  assert.equal(second.resume, false, 'not the session that was told it may look there');
  assert.match(second.prompt, /They've turned off looking in their email/);
  assert.doesNotMatch(second.prompt, /Their addresses: ada@example\.com/);
  assert.match(second.prompt, /they answered: "My mail is somewhere else now"/, 'what you said goes with it');
  // At it, with leave to look there; then turned off.
  await off([]);
  await act(p, 'linkedin', 'agent-download');
  await until(p, 'looking', () => runs().length === 3 && saved().linkedin.agent?.step === 'Opening their email', 20_000);
  assert.match(runs()[2].prompt, /Their addresses: ada@example\.com/);
  await off(['ada@example.com']);
  await until(p, 'started over', () => runs().length === 4 && saved().linkedin.agent?.status === 'not_ready', 20_000);
  assert.match(runs()[3].prompt, /They've turned off looking in their email/);
  assert.ok(!lines(`${file('agent.log')}.ended`).some((e) => e.session === runs()[2].session), 'the one that could look there was stopped');
  await act(p, 'linkedin', 'skip', { reason: 'I don\'t use it' });
});

test('another AI picked, or AI turned off, while the one picked is checked: the question goes to neither', async () => {
  const p = run.page;
  const local = { provider: 'local', localUrl: `${models.url}/v1`, models: { local: 'qwen3:8b' } };
  const askThen = async (change: () => Promise<unknown>, what: () => Promise<unknown>) => {
    await askApi({ op: 'settings', patch: local });
    await askApi({ op: 'check' });
    let release!: () => void;
    answer = new Promise<void>((r) => (release = r));
    const n = asked;
    const r = what();
    while (asked === n) await pause(20);
    await change();
    release();
    answer = undefined;
    return r;
  };
  const question = () => askApi({ op: 'ask', id: null, question: 'Where was I in May?' });
  const picked = await askThen(() => askApi({ op: 'settings', patch: { provider: 'codex' } }), question); // its data settings aren't confirmed
  assert.deepEqual(picked, { error: 'You picked another AI meanwhile. Try again to use it.' });
  const sorting = await askThen(() => askApi({ op: 'settings', patch: { provider: 'codex' } }), () => act(p, 'discord', 'ask-claude', { prompt: 'What is in this file?' }));
  assert.equal((sorting as { error?: string }).error, 'You picked another AI meanwhile. Try again to use it.');
  const off = await askThen(() => settings({ aiOn: false }), question);
  assert.deepEqual(off, { error: 'AI is off. Turn it on in AI Settings to ask.' });
  await pause(1000);
  assert.deepEqual(lines(file('calls.log')), [], 'nothing was sent to one');
  assert.deepEqual(await askApi({ op: 'list' }), [], 'and nothing kept of it');
  await settings({ aiOn: true });
  assert.deepEqual(await askApi({ op: 'settings', patch: { provider: 'codex' } }).then(question), { error: 'confirm-retention', provider: 'codex' }, 'asked again, that one is confirmed first');
});

test('a sign-in from a question\'s error, not finished: Sign In is there to use again', async () => {
  const p = run.page;
  await askApi({ op: 'settings', patch: { provider: 'claude-code' } });
  await p.locator('[data-testid=nav-ask]').click();
  await p.locator('[data-testid=ask-input]').fill('Where was I in May?');
  await p.locator('[data-testid=ask-send]').click();
  const error = p.locator('[data-testid=ask-turn-error]');
  const signIn = error.locator('button[data-action=sign-in-claude-code]');
  await signIn.waitFor({ timeout: 20_000 });
  await signIn.click();
  await error.locator('button[data-action=reopen-sign-in-claude-code]:enabled', { hasText: 'Open the Page Again' }).waitFor({ timeout: 10_000 });
  await until(p, 'over', (x) => !x.ask.signingIn?.['claude-code'], 15_000); // left in the browser: it ends by itself
  await signIn.waitFor({ timeout: 10_000 });
  assert.ok(await signIn.isEnabled());
  assert.deepEqual(run.errors, []);
});
