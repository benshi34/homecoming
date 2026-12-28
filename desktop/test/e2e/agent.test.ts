// Do It for Me, end to end with a stand-in for Claude Code in Chrome (test/fakes/fake_claude_browser.py): the first
// time it asks, then Claude requests the export, stops for a sign-in, carries on when told, and the clock starts. The
// service's "it's ready" email turns up in Apple Mail (a made-up Mail store), and the download starts by itself; the
// file landing in Downloads is read as usual. Then the Macs where it can't run: no Claude Code, the Claude in Chrome
// extension not connected, and read-only mode.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { PY } from '../python.ts';
import { act, clickAction, confirmClaudeSheet, DESKTOP, find, launch, mailComes, type Running, type Sandbox, sandbox, sandboxEnv, selectSource, shot, snap, until } from './harness.ts';

let sb: Sandbox;
let run: Running;
const SHOTS = process.env.UMP_SHOTS || path.join(DESKTOP, 'test-results');
const FAKE = path.join(DESKTOP, 'test/fakes/fake_claude_browser.py');
const file = (n: string) => path.join(sb.home, n);
const opened = () => (fs.existsSync(path.join(sb.userData, 'opened.txt')) ? fs.readFileSync(path.join(sb.userData, 'opened.txt'), 'utf8') : '');
const runs = () => (fs.existsSync(file('agent.log')) ? fs.readFileSync(file('agent.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);

before(async () => {
  sb = sandbox({ identity: true });
  fs.writeFileSync(file('plan.json'), JSON.stringify({
    request: [
      { steps: ['Opening Instagram\'s export page', 'Instagram wants you to sign in first'], result: 'needs_you Sign in to Instagram in Chrome.', sleep: 1.5 },
      { steps: ['Choosing all your information, all time, JSON', 'Starting the export'], email: 'ada.work@example.com', result: 'requested', sleep: 0.4 },
    ],
    // Instagram's, Facebook's, then Google's, which is still at it as its file lands.
    download: [...[1, 2].map(() => ({ steps: ['Opening the download link', 'Downloading part 1 of 1'], result: 'downloading', sleep: 0.3 })), { steps: ['Downloading part 1 of 1'], result: 'downloading', sleep: 6 }],
  }));
  run = await launch(sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', UMP_AGENT_CMD: path.join(DESKTOP, 'test/fakes/fake_claude_browser.py'), FAKE_BROWSER_PLAN: file('plan.json'),
    FAKE_BROWSER_LOG: file('agent.log'), UMP_MAIL_DB: path.join(sb.home, 'Mail/V10/MailData/Envelope Index'),
    UMP_NOTIFICATIONS_DB: path.join(sb.home, 'no-notifications/db'), UMP_SIGNAL_MS: '500',
    UMP_URLS: JSON.stringify({ instagram: 'https://instagram.example/dyi' }),
  }));
  await until(run.page, 'first probe', (x) => !!x.probeTime);
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const mailArrives = (...m: [from: string, name: string, subject: string, html: string]) => mailComes(sb.home, ...m);

test('Do It for Me asks once, requests in Chrome, stops for a sign-in, and carries on when told', async () => {
  const p = run.page;
  await selectSource(p, 'instagram');
  assert.equal(await p.locator('[data-testid=status]').innerText(), 'Not requested yet');
  await clickAction(p, 'agent-request');
  const sheet = p.locator('[data-testid=agent-opt-in]');
  await sheet.waitFor();
  assert.match(await sheet.innerText(), /When it needs you to sign in, confirm it's you, or prove you're not a robot, it waits a few minutes and tells you in a notification/);
  assert.match(await sheet.innerText(), /This turns on AI in Homecoming/, 'AI isn\'t on yet, and this turns it on');
  assert.equal(await sheet.locator('[data-testid=agent-downloads]').isChecked(), true, 'downloads start by themselves unless you say not');
  await shot(p, 'agent-opt-in');
  await sheet.locator('button[data-action=agent-on]').click();
  // Then Anthropic's data settings, as Ask has them: nothing starts, or is turned on, until they're confirmed.
  const check = p.locator('[data-testid=ask-retention]');
  assert.match(await check.innerText(), /Help improve Claude/);
  assert.equal(find(await snap(p), 'instagram').status, 'Not requested yet', 'Claude hasn\'t started');
  await shot(p, 'agent-data-settings');
  await check.locator('button', { hasText: 'Cancel' }).click();
  assert.notEqual((await snap(p)).settings.agentExports, true, 'cancelled: Do It for Me isn\'t left on');
  await sheet.locator('button[data-action=agent-on]').click(); // back to what it does, to turn it on or not
  await confirmClaudeSheet(p);
  // It works in Chrome, a step at a time, then stops for the sign-in.
  await p.locator('[data-testid=status]', { hasText: 'Opening Instagram\'s export page' }).waitFor({ timeout: 10_000 });
  await shot(p, 'agent-working');
  let s = await until(p, 'needs you', (x) => find(x, 'instagram').status.startsWith('Needs you'), 20_000);
  assert.equal(find(s, 'instagram').status, 'Needs you: Sign in to Instagram in Chrome.');
  assert.deepEqual([find(s, 'instagram').section, find(s, 'instagram').needsYou], ['working', true], 'stays In Progress, and needs you');
  await shot(p, 'agent-needs-you');
  const first = runs()[0];
  assert.ok(first.args.includes('--chrome'), 'it drives Chrome');
  assert.equal(first.args[first.args.indexOf('--tools') + 1], '', 'and has no tools of its own');
  const allowed = JSON.parse(first.args[first.args.indexOf('--settings') + 1]).permissions.allow as string[];
  assert.ok(allowed.includes('mcp__claude-in-chrome__navigate') && !allowed.some((t) => /file_upload|upload_image/.test(t)), 'nothing that sends files');
  assert.match(first.prompt, /https:\/\/instagram\.example\/dyi/);
  assert.match(first.prompt, /Format: JSON/, 'the service\'s own steps');
  assert.match(first.prompt, /Never type a password/);
  assert.ok(opened().includes('notify: Claude needs you for Instagram'), 'you hear about it');
  // Signed in, and a word for Claude: Continue picks up the same session with it, and the export is requested.
  await p.locator('[data-testid=agent-reply]').fill('I use my work account for Instagram');
  await clickAction(p, 'agent-continue');
  s = await until(p, 'requested', (x) => !!find(x, 'instagram').requestedAt, 20_000);
  const second = runs()[1];
  assert.equal(second.args[second.args.indexOf('--resume') + 1], first.session, 'the same session, carried on');
  assert.match(second.prompt, /They answered: "I use my work account for Instagram"/);
  const saved = () => JSON.parse(fs.readFileSync(path.join(sb.userData, 'state.json'), 'utf8')).sources.instagram?.notifyEmail;
  await until(p, 'where Instagram said it would email, kept', () => saved() === 'ada.work@example.com', 10_000);
  await p.locator('[data-testid=state] .wait-clock').waitFor({ timeout: 10_000 }); // its clock has started
  assert.equal(find(s, 'instagram').section, 'working');
});

test('the "it\'s ready" email in Apple Mail starts the download by itself, with the email\'s link, and the file is read', async () => {
  const p = run.page;
  mailArrives('no-reply@mail.instagram.com', 'Instagram', 'Your Instagram information is ready to download',
    '<a href="https://help.instagram.com/x">Help</a> <a href="https://accountscenter.instagram.com/info_and_permissions/dyi/?id=42">Download your information</a>');
  await until(p, 'download started', () => runs().some((r) => r.mode === 'download'), 30_000);
  const dl = runs().find((r) => r.mode === 'download');
  assert.match(dl.prompt, /https:\/\/accountscenter\.instagram\.com\/info_and_permissions\/dyi\/\?id=42/, 'the link from the email');
  let s = await until(p, 'downloading', (x) => find(x, 'instagram').status === 'Downloading in Chrome', 20_000);
  assert.equal(find(s, 'instagram').section, 'working');
  // Chrome's download lands in Downloads, twice (a link followed twice makes "name (1).zip"): one copy is filed.
  const name = path.basename(sb.exports.instagram);
  fs.copyFileSync(sb.exports.instagram, path.join(sb.downloads, name));
  fs.copyFileSync(sb.exports.instagram, path.join(sb.downloads, name.replace(/\.zip$/, ' (1).zip')));
  s = await until(p, 'imported', (x) => find(x, 'instagram').section === 'done' && !x.jobs.length, 90_000);
  assert.ok(find(s, 'instagram').records > 0);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(fs.readdirSync(path.join(sb.corpus, 'imports/instagram')).filter((f) => f.endsWith('.zip')).length, 1, 'one copy filed, the other left alone');
  s = await snap(p);
  assert.ok(s.log.some((l) => /is a copy of your Instagram export that's already in your library, so it's left in Downloads/.test(l.line)), 'and it says so');
  assert.equal(opened().split('\n').filter((l) => l.startsWith('notify: ') && /Instagram/.test(l) && /ready|Downloading/.test(l)).join('\n'),
    'notify: Your Instagram data is ready → instagram', 'one notification for the ready email and the download it started');
  assert.deepEqual(run.errors, []);
});

test('an export page opened from the app, then a clear "ready" email from the service: it was requested, and it\'s ready', async () => {
  const p = run.page;
  await act(p, 'facebook', 'open');
  await act(p, 'x', 'open');
  // A Facebook email with its download link, and one from X with no link: only the first is sure enough.
  mailArrives('notification@facebookmail.com', 'Facebook', 'Your Facebook information file is ready to download',
    '<a href="https://www.facebook.com/help">Help</a> <a href="https://accountscenter.facebook.com/info_and_permissions/dyi/?id=7">Download your information</a>');
  mailArrives('info@x.com', 'X', 'Your X data is ready', '<p>Your archive is ready.</p>');
  await until(p, 'facebook ready', (x) => !!find(x, 'facebook').requestedAt, 30_000);
  const state = () => JSON.parse(fs.readFileSync(path.join(sb.userData, 'state.json'), 'utf8')).sources;
  await until(p, 'saved', () => !!state().facebook?.readySignal);
  const st = state();
  assert.equal(st.facebook.requestedAt, st.facebook.openedAt, 'requested when its page was opened');
  assert.match(st.facebook.readySignal.link, /dyi\/\?id=7/);
  await until(p, 'downloading it', () => runs().some((r) => r.mode === 'download' && /Facebook/.test(r.prompt)), 20_000);
  assert.ok(opened().includes('notify: Your Facebook and Messenger data is ready → facebook'));
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(state().x?.readySignal, undefined, 'X\'s email had no download link: not sure enough without a request');
  assert.equal(find(await snap(p), 'x').requestedAt, undefined);
});

test('Google makes one every month: the next one\'s email, with nothing asked for again, starts its download, and it\'s read', async () => {
  const p = run.page;
  const g = (x: Awaited<ReturnType<typeof snap>>) => find(x, 'google_takeout');
  await act(p, 'google_takeout', 'mark-requested');
  fs.copyFileSync(sb.exports.google_takeout, path.join(sb.downloads, path.basename(sb.exports.google_takeout)));
  await until(p, 'the first one in', (x) => g(x).section === 'done' && !x.jobs.length, 90_000);
  await new Promise((r) => setTimeout(r, 1100));
  mailArrives('googletakeout-noreply@google.com', 'Google Takeout', 'Your Google data is ready to download',
    '<a href="https://takeout.google.com/manage/archive/next">Download your files</a>');
  await until(p, 'downloading the next one', () => runs().some((r) => r.mode === 'download' && /theirs is the one with Mail.*the newest if there are several/.test(r.prompt)), 40_000);
  assert.ok(opened().includes('notify: Your Google data is ready → google_takeout'));
  assert.equal(g(await until(p, 'on its way', (x) => g(x).section === 'working')).section, 'working');
  assert.ok((await snap(p)).log.some((l) => /its next export is ready/.test(l.line)));
  const next = 'takeout-20250401T120000Z-1-001.zip';
  const made = path.join(sb.home, next);
  fs.copyFileSync(sb.exports.google_takeout, made);
  execFileSync(PY, ['-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1], "a"); z.writestr("Takeout/archive_browser.html", "April"); z.close()', made]);
  fs.renameSync(made, path.join(sb.downloads, next));
  assert.equal(find(await snap(p), 'google_takeout').actions.some((a) => a.id === 'agent-stop'), true, 'Claude is still at it');
  await until(p, 'the next one in', () => fs.existsSync(path.join(sb.corpus, 'imports/takeout-20250401', next)), 60_000);
  const s = await until(p, 'read', (x) => g(x).section === 'done' && !x.jobs.length, 90_000);
  assert.equal(g(s).records, 5, 'nothing counted twice');
  assert.deepEqual(run.errors, []);
});

// Another Mac: a fresh sandbox and app for a test of its own.
async function another(env: Record<string, string>, plan?: object): Promise<{ sb: Sandbox; run: Running; file: (n: string) => string; done(): Promise<void> }> {
  const sb2 = sandbox({ identity: true });
  const f = (n: string) => path.join(sb2.home, n);
  if (plan) fs.writeFileSync(f('plan.json'), JSON.stringify(plan));
  const r = await launch(sandboxEnv(sb2, { UMP_NO_AUTORUN: '1', UMP_MAIL_DB: f('no-mail/Envelope Index'), UMP_NOTIFICATIONS_DB: f('no-notifications/db'),
    ...(plan ? { UMP_AGENT_CMD: FAKE, FAKE_BROWSER_PLAN: f('plan.json'), FAKE_BROWSER_LOG: f('agent.log') } : {}), ...env }));
  await r.page.emulateMedia({ reducedMotion: 'reduce' });
  await until(r.page, 'first probe', (x) => !!x.probeTime);
  return { sb: sb2, run: r, file: f, done: async () => { await r.close(); sb2.cleanup(); } };
}

test('without Claude Code on this Mac, nothing offers Do It for Me, and it can\'t be started', async () => {
  const m = await another({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
  try {
    const p = m.run.page;
    // Claude Code picked: with Codex on this Mac, Codex would be until AI is agreed to, and Do It for Me would say it's coming.
    await p.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ aiOn: true, aiAgreedAt: new Date().toISOString(), agentExports: true }));
    await p.evaluate(() => (window as unknown as { api: { ask(x: object): Promise<unknown> } }).api.ask({ op: 'settings', patch: { provider: 'claude-code' } }));
    let s = await until(p, 'Claude Code picked', (x) => x.ask.settings.provider === 'claude-code');
    assert.equal(s.agentInstalled, false);
    for (const id of ['instagram', 'discord', 'x']) assert.ok(!find(s, id).actions.some((a) => a.id.startsWith('agent-')), `${id}: ${find(s, id).actions.map((a) => a.id)}`);
    assert.equal(find(s, 'instagram').actions.find((a) => a.primary)?.id, 'open', 'opening the page yourself is the next step');
    const r = await act(p, 'instagram', 'agent-request');
    assert.equal(r.ok, false);
    assert.match(r.error ?? '', /needs Claude Code/);
    s = await until(p, 'still not requested', (x) => find(x, 'instagram').status === 'Not requested yet');
    await selectSource(p, 'instagram');
    // (once the window has heard Claude Code is the one picked: until then it was Codex's "coming soon")
    await p.locator('[data-testid=detail] button[data-action=agent-request]').waitFor({ state: 'detached', timeout: 5_000 });
    await p.screenshot({ path: path.join(SHOTS, 'no-claude-code.png') });
    assert.deepEqual(m.run.errors, []);
  } finally {
    await m.done();
  }
});

test('the Claude in Chrome extension not connected: said as the sheet opens, and a run stops at once with Open Chrome', async () => {
  const m = await another({ FAKE_CHROME_STATUS: 'failed' }, { request: [{ steps: ['Opening Instagram\'s export page'], result: 'requested', sleep: 0.5 }], download: [{ result: 'downloading' }] });
  try {
    const p = m.run.page;
    await selectSource(p, 'instagram');
    await clickAction(p, 'agent-request');
    const sheet = p.locator('[data-testid=agent-opt-in]');
    await sheet.locator('[data-testid=agent-chrome]', { hasText: 'isn\'t connected' }).waitFor({ timeout: 15_000 });
    assert.match(await sheet.innerText(), /every few hours/, 'and it says Claude looks for exports every few hours');
    await p.screenshot({ path: path.join(SHOTS, 'opt-in-chrome-not-connected.png') });
    await sheet.locator('button[data-action=agent-on]').click();
    await confirmClaudeSheet(p);
    const s = await until(p, 'needs you', (x) => find(x, 'instagram').status === 'Needs you: turn on Claude in Chrome', 20_000);
    assert.deepEqual(find(s, 'instagram').actions.map((a) => a.id), ['open-chrome', 'agent-request', 'agent-dismiss']);
    await p.locator('[data-testid=detail] button[data-action=open-chrome]').waitFor();
    assert.equal(await p.locator('[data-testid=agent-reply]').count(), 0, 'nothing to answer');
    await p.screenshot({ path: path.join(SHOTS, 'chrome-not-connected.png') });
    await clickAction(p, 'open-chrome');
    const log = () => fs.readFileSync(path.join(m.sb.userData, 'opened.txt'), 'utf8');
    await until(p, 'Chrome opened', () => log().includes('app: Google Chrome'));
    assert.ok(log().includes('notify: Claude needs you for Instagram → instagram'));
    assert.deepEqual(m.run.errors, []);
  } finally {
    await m.done();
  }
});

test('read-only mode refuses whatever would change something, the same way each time, with those buttons disabled', async () => {
  const m = await another({ UMP_READONLY: '1' }, { request: [{ result: 'requested' }], download: [{ result: 'downloading' }] });
  try {
    const p = m.run.page;
    await selectSource(p, 'instagram');
    for (const id of ['agent-request', 'mark-requested', 'skip']) {
      const b = p.locator(`[data-testid=detail] button[data-action=${id}]`);
      assert.equal(await b.isDisabled(), true, `${id} is disabled`);
      assert.equal(await b.getAttribute('title'), 'Read-only mode: nothing can be changed.');
    }
    assert.equal(await p.locator('[data-testid=detail] button[data-action=open]').isDisabled(), false, 'opening the page still works');
    assert.equal(await p.locator('[data-testid=steps] input').first().isDisabled(), true, 'and the steps can\'t be ticked');
    for (const a of ['mark-requested', 'skip', 'toggle-step', 'agent-request', 'unrequest']) {
      const r = await act(p, 'instagram', a, a === 'toggle-step' ? { index: 0 } : undefined);
      assert.deepEqual(r, { ok: false, error: 'read-only' }, a);
    }
    // Turning Do It for Me on isn't saved either, so nothing claims "nothing was changed" after changing something.
    await p.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ agentExports: true }));
    const s = await snap(p);
    assert.equal(s.settings.agentExports, undefined);
    assert.equal(find(s, 'instagram').status, 'Not requested yet');
    assert.ok(s.log.filter((l) => l.line === 'Read-only mode: nothing can be changed.').length >= 5, 'the same words each time');
    await p.screenshot({ path: path.join(SHOTS, 'read-only.png') });
    assert.deepEqual(m.run.errors, []);
  } finally {
    await m.done();
  }
});
