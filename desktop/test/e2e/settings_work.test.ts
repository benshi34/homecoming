// What General's settings do, not only that they're kept: off, the thing they're about doesn't happen; on, it does. The
// daily read; looking in Mail and in notifications for exports that are ready; the browser export pages open in; phone
// numbers' country (Messages read again in it); keeping working with the window closed; and the page's buttons. The rest
// is proven where it's told: a browser's history, documents in the cloud and which iPhone (settings.test.ts), Watch
// Downloads (exports.test.ts), updates (updates.test.ts), the library's export (library_export.test.ts). AI Settings:
// settings_ai_work.test.ts.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { PY } from '../python.ts';
import { act, find, launch, mailComes, notificationComes, readJson, type Running, type Sandbox, sandbox, sandboxEnv, snap, until } from './harness.ts';

const READY = /^(Looks r|R)eady: /; // a source's status once there's a sign its export is
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let sb: Sandbox;
let run: Running | undefined;
const file = (...n: string[]) => path.join(sb.home, ...n);
const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n') : []);
const opened = () => lines(path.join(sb.userData, 'opened.txt'));
const manifest = () => (fs.existsSync(path.join(sb.corpus, 'manifest.json')) ? readJson(path.join(sb.corpus, 'manifest.json')) : {});

// The app with these settings kept from before, on a set-up library. No daily read of its own unless it's about that.
async function start(settings: object, env: Record<string, string> = {}): Promise<Page> {
  fs.mkdirSync(sb.userData, { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 1, onboarding: { done: true, moreDone: true }, settings }));
  return open(env);
}
async function open(env: Record<string, string> = {}): Promise<Page> {
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_MAIL_DB: file('Mail/V10/MailData/Envelope Index'), UMP_NOTIFICATIONS_DB: file('n/db'), UMP_SIGNAL_MS: '300', ...env }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await until(run.page, 'first probe', (x) => !!x.probeTime);
  return run.page;
}
const general = async (p: Page) => {
  await p.locator('[data-testid=nav-general]').click();
  const g = p.locator('[data-testid=general]');
  await g.waitFor();
  return { flip: (id: string) => g.locator(`[data-testid=${id}]`).click(), press: (action: string) => g.locator(`button[data-action=${action}]`).click(), page: g };
};

describe('what General\'s settings do', () => {
  afterEach(async () => {
    await run?.close().catch(() => {});
    run = undefined;
    sb.cleanup();
  });

  test('Read this Mac every day: off, a day old isn\'t read; on, it is, at once', async () => {
    sb = sandbox({ identity: true });
    const env = { UMP_NO_AUTORUN: '0' };
    let p = await start({ autoRefresh: false }, env);
    await wait(3000);
    assert.deepEqual([(await snap(p)).jobs.length, manifest()], [0, {}], 'off: nothing read');
    await (await general(p)).flip('toggle-daily');
    await until(p, 'read once it\'s on', (x) => !x.jobs.length && !!manifest().git_commits, 120_000);
    await (await general(p)).flip('toggle-daily');
    await until(p, 'off again', (x) => x.settings.autoRefresh === false);
    await run!.close();
    // Two days later: the app opened with it off, then on.
    const old = new Date(Date.now() - 48 * 3600_000).toISOString();
    const aged = Object.fromEntries(Object.entries(manifest()).map(([k, v]) => [k, { ...(v as object), ran_at: old }]));
    fs.writeFileSync(path.join(sb.corpus, 'manifest.json'), JSON.stringify(aged));
    p = await open(env);
    await wait(3000);
    assert.deepEqual([(await snap(p)).jobs.filter((j) => j.kind !== 'index'), manifest().git_commits.ran_at], [[], old], 'left as it was');
    await (await general(p)).flip('toggle-daily');
    await until(p, 'read again', (x) => !x.jobs.length && manifest().git_commits.ran_at !== old, 120_000);
    assert.deepEqual(run!.errors, []);
  });

  test('Look in Mail, Look in notifications: off, a sign an export is ready goes unseen; on, it\'s found', async () => {
    sb = sandbox({ identity: true });
    const p = await start({ autoRefresh: false, watchDownloads: true, mailChecks: false, notificationChecks: false });
    await act(p, 'instagram', 'mark-requested');
    await act(p, 'spotify', 'mark-requested');
    mailComes(sb.home, 'no-reply@mail.instagram.com', 'Instagram', 'Your Instagram information is ready to download', '<a href="https://accountscenter.instagram.com/x">Download</a>');
    notificationComes(file('n/db'), 'com.apple.mobilesms', 'Spotify', 'Your Spotify data is ready to download', '');
    const status = async (id: string) => find(await snap(p), id).status;
    await wait(2500);
    assert.doesNotMatch(await status('instagram'), READY, 'Mail isn\'t looked in');
    assert.doesNotMatch(await status('spotify'), READY, 'nor notifications');
    const g = await general(p);
    await g.flip('toggle-mail-checks');
    await until(p, 'the email found', (x) => READY.test(find(x, 'instagram').status), 20_000);
    assert.doesNotMatch(await status('spotify'), READY, 'Mail\'s switch isn\'t notifications\'');
    await g.flip('toggle-notification-checks');
    await until(p, 'the notification found', (x) => READY.test(find(x, 'spotify').status), 20_000);
    assert.deepEqual(run!.errors, []);
  });

  test('Open export pages in: that browser is the one they open in', async () => {
    sb = sandbox({ identity: true });
    for (const a of ['Firefox.app', 'Brave Browser.app']) fs.mkdirSync(file('Applications', a), { recursive: true });
    const p = await start({ autoRefresh: false }, { UMP_URLS: JSON.stringify({ discord: 'https://discord.example/export' }) });
    const pick = (await general(p)).page.locator('[data-testid=setup-page-browser-pick]');
    for (const [id, name] of [['firefox', 'Firefox'], ['brave', 'Brave']]) {
      await pick.selectOption(id);
      await until(p, `${id} picked`, (x) => x.setup.pageBrowser === id);
      await act(p, 'discord', 'open-external');
      await until(p, `opened in ${name}`, () => opened().at(-1) === `https://discord.example/export in ${name}`, 10_000);
    }
    // Only those: a page about the AI you use opens in the Mac's own.
    const link = 'https://platform.openai.com/api-keys';
    await p.evaluate((url) => (window as unknown as { api: { ask(o: object): Promise<unknown> } }).api.ask({ op: 'open-link', url }), link);
    await until(p, 'not an export page', () => opened().at(-1) === link, 10_000);
    await pick.selectOption('');
    await until(p, 'the Mac\'s own', (x) => x.setup.pageBrowser === null);
    await act(p, 'discord', 'open-external');
    await until(p, 'opened by the Mac', () => opened().at(-1) === 'https://discord.example/export', 10_000);
  });

  test('without Full Disk Access, what it keeps closed isn\'t called empty', async () => {
    sb = sandbox({ identity: true });
    fs.mkdirSync(file('Applications/Safari.app'), { recursive: true });
    fs.chmodSync(file('Library/Messages'), 0); // what macOS does without it
    const p = await start({ autoRefresh: false });
    const { page } = await general(p);
    for (const id of ['general-mail', 'general-notification-checks', 'setup-browser-safari']) await page.locator(`[data-testid=${id}]`, { hasText: 'Needs Full Disk Access' }).waitFor({ timeout: 10_000 });
    fs.chmodSync(file('Library/Messages'), 0o755);
    await act(p, 'fda', 'recheck');
    await until(p, 'given', (x) => x.setup.fda === true);
    for (const id of ['general-mail', 'general-notification-checks', 'setup-browser-safari']) await page.locator(`[data-testid=${id}]`, { hasText: 'Needs Full Disk Access' }).waitFor({ state: 'detached' });
    assert.match(await page.locator('[data-testid=general-mail]').innerText(), /Mail on this Mac has no accounts yet/);
  });

  test('until this Mac has been looked at, nothing is said to be missing from it', async () => {
    sb = sandbox({ identity: true });
    // The app's Python, whose first look at this Mac waits for a file.
    const python = path.join(sb.root, 'python3'), go = path.join(sb.root, 'go');
    fs.writeFileSync(python, `#!/bin/sh\ncase " $* " in *" probe "*) while [ ! -e "${go}" ]; do sleep 0.1; done;; esac\nexec "${PY}" "$@"\n`, { mode: 0o755 });
    fs.mkdirSync(sb.userData, { recursive: true });
    fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 1, onboarding: { done: true, moreDone: true }, settings: { autoRefresh: false, aiOn: true, aiAgreedAt: '2026-10-01T00:00:00Z' } }));
    run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_PYTHON: python }));
    const p = run.page;
    const { page } = await general(p);
    await page.locator('[data-testid=general-mail]', { hasText: 'Checking…' }).waitFor();
    assert.doesNotMatch(await page.innerText(), /Not set yet|no accounts yet|No browsers found/);
    await p.locator('[data-testid=nav-ai]').click();
    const ai = p.locator('[data-testid=ai-page]');
    await ai.locator('[data-testid=setup-inboxes]', { hasText: 'Checking…' }).waitFor();
    assert.doesNotMatch(await ai.innerText(), /None here|No email addresses yet/);
    fs.writeFileSync(go, '');
    await ai.getByText('ada@example.com').waitFor({ timeout: 20_000 });
    await p.locator('[data-testid=nav-general]').click();
    await page.locator('[data-testid=general-mail]', { hasText: 'no accounts yet' }).waitFor();
    assert.equal(await page.getByText('Checking…').count(), 0);
  });

  test('Country for phone numbers: Messages is read again, with numbers read in that country', async () => {
    sb = sandbox({ identity: true });
    fs.writeFileSync(file('Library/Messages/chat.db'), '');
    // The app's Python, with a note of the country each read is given.
    const python = path.join(sb.root, 'python3'), told = path.join(sb.root, 'told.txt');
    fs.writeFileSync(python, `#!/bin/sh\necho "$UMP_PHONE_REGION: $*" >> "${told}"\nexec "${PY}" "$@"\n`, { mode: 0o755 });
    const p = await start({ autoRefresh: false }, { UMP_PYTHON: python });
    const pick = (await general(p)).page.locator('[data-testid=setup-phone-region]');
    await pick.selectOption('GB');
    await until(p, 'Messages read as British', () => lines(told).some((l) => /^GB: .*\brun\b.*\bimessage\b/.test(l)), 30_000);
    await until(p, 'done', (x) => !x.jobs.length && x.setup.phone?.region === 'GB');
    await pick.selectOption('');
    await until(p, 'and in this Mac\'s country again', () => lines(told).some((l) => /^: .*\brun\b.*\bimessage\b/.test(l)), 30_000);
  });

  test('Keep working when the window is closed: off, its menu bar item goes and closing the window quits', async () => {
    sb = sandbox({ identity: true });
    const p = await start({ autoRefresh: false, background: true }, { UMP_BACKGROUND: '1' });
    await (await general(p)).flip('toggle-background');
    await until(p, 'off', (x) => x.settings.background === false);
    const quit = run!.app.waitForEvent('close', { timeout: 20_000 });
    await run!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {});
    await quit;
    assert.equal(readJson(path.join(sb.userData, 'state.json')).settings.background, false, 'kept');
  });

  test('the buttons: Read Now reads this Mac; What\'s New and Setup Assistant open', async () => {
    sb = sandbox({ identity: true });
    const p = await start({ autoRefresh: false });
    const g = await general(p);
    await g.press('run-all-mac');
    await until(p, 'read', (x) => !x.jobs.length && !!manifest().git_commits, 120_000);
    await g.page.locator('[data-testid=general-whats-new], [data-action=general-whats-new]').first().click();
    await p.locator('[data-testid=whats-new]').waitFor({ timeout: 10_000 });
    await p.keyboard.press('Escape');
    await p.locator('[data-testid=whats-new]').waitFor({ state: 'detached' });
    await g.page.locator('[data-testid=general-assistant]').click();
    await p.locator('[data-testid=assistant]').waitFor({ timeout: 10_000 });
    assert.deepEqual(run!.errors, []);
  });
});
