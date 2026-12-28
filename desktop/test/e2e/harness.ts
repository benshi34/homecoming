// Launches the real Electron app against a sandbox (fake HOME, throwaway corpus, fake Downloads, fresh app
// state) and drives it with Playwright. A tiny local site stands in for the export pages.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';
import { navOf } from '../../src/shared/lists.ts';
import type { Snapshot, SourceView } from '../../src/shared/types.ts';
import { PY } from '../python.ts';

export const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const REPO = path.dirname(DESKTOP);
export const RESULTS = path.join(DESKTOP, 'test-results');
fs.mkdirSync(RESULTS, { recursive: true });

export interface Sandbox {
  root: string;
  home: string;
  corpus: string;
  downloads: string;
  userData: string;
  exports: Record<string, string>;
  cleanup(): void;
}

export function sandbox(opts: { identity?: boolean } = {}): Sandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ump-e2e-'));
  const home = path.join(root, 'home');
  const corpus = path.join(root, 'corpus');
  const userData = path.join(root, 'userData');
  fs.mkdirSync(corpus, { recursive: true });
  const fixtures = path.join(DESKTOP, 'test/fixtures/make_fixtures.py');
  execFileSync(PY, [fixtures, 'home', home]);
  const exports = JSON.parse(execFileSync(PY, [fixtures, 'exports', path.join(root, 'exports')]).toString());
  if (opts.identity) {
    fs.writeFileSync(path.join(corpus, 'identity.json'), JSON.stringify({ names: ['Ada Lovelace'], emails: ['ada@example.com'], usernames: ['ada_l'], phones: [] }));
  }
  return {
    root, home, corpus, userData, downloads: path.join(home, 'Downloads'), exports,
    cleanup() {
      try {
        execFileSync('chmod', ['-R', 'u+rwx', root], { stdio: 'ignore' });
      } catch { /* a file went as it was looked at: what can't be removed says so below */ }
      // Retried: a stand-in the app just stopped can still be writing its last line here.
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

export interface Running {
  app: ElectronApplication;
  page: Page;
  close(): Promise<void>;
  errors: string[];
}

// Tests start in the main window unless they ask for the Setup Assistant (assistant: true), on a library set up in
// the past, when it asked for your accounts too, so they count as they did (moreDone). The pages' start pages have
// been gone past too (intro.tsx), and Core Memories' roll-in played, in a state file a test wrote as well, unless it
// asks to see them (intros: true).
export const INTROS = ['yourself', 'ask', 'core'];
export async function launch(env: Record<string, string>, opts: { assistant?: boolean; intros?: boolean } = {}): Promise<Running> {
  if (env.UMP_USER_DATA) {
    const f = path.join(env.UMP_USER_DATA, 'state.json');
    fs.mkdirSync(env.UMP_USER_DATA, { recursive: true });
    const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { version: 1, ...(opts.assistant ? {} : { onboarding: { done: true, moreDone: true } }) };
    if (!opts.intros && !st.settings?.introsSeen) st.settings = { ...st.settings, introsSeen: INTROS };
    fs.writeFileSync(f, JSON.stringify(st));
  }
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('UMP_') && k !== 'CORPUS_DIR' && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  const app = await electron.launch({
    // UMP_APP: a packaged Homecoming.app's executable, to run the same tests against the build testers download.
    executablePath: process.env.UMP_APP || (electronPath as unknown as string),
    args: process.env.UMP_APP ? [] : [DESKTOP],
    env: { ...base, UMP_PYTHON: PY, UMP_SETUP_SYSTEM: '0', UMP_SETTLE_MS: '300', UMP_POLL_MS: '250', UMP_HIDDEN: '1', UMP_PLAIN_KEYS: '1', UMP_MAC_NAME: 'Test Mac', ...env }, // off screen, and off the Keychain (it asks first), so a test run doesn't take over the Mac
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.waitForSelector('[data-testid=app]', { timeout: 60_000 });
  return { app, page, errors, close: () => app.close() };
}

// The welcome page: its words first, then its demos (Next), then on (Get Started).
export async function pastWelcome(p: Page): Promise<void> {
  const go = p.locator('button[data-action=assistant-continue]');
  await go.filter({ hasText: 'Next' }).click();
  await go.filter({ hasText: 'Get Started' }).click();
}
// The iPhone's page, gone on from as it is: with neither its backup nor its contacts, Later says first what's missing without them.
export async function pastIphone(p: Page): Promise<void> {
  await p.locator('[data-testid=assistant][data-step=iphone]').waitFor({ timeout: 30_000 });
  await p.waitForFunction(() => !document.documentElement.dataset.nav); // still moving in, a press counts at once, and the click waiting for it to stop is a second
  await p.locator('button[data-action=assistant-continue]').click();
  const left = () => p.waitForFunction(() => document.querySelector('[data-testid=no-contacts]') || document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') !== 'iphone');
  await left();
  const later = p.locator('[data-testid=no-contacts] button[data-action=iphone-later]');
  if (await later.count()) await later.click();
  await p.waitForFunction(() => document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') !== 'iphone');
}
// The tutorial that follows setting up, skipped: everything's open.
export const skipTutorial = (p: Page) => p.evaluate(() => (window as unknown as { api: { onboarding(o: object): Promise<unknown> } }).api.onboarding({ tutorial: { done: [], skippedAt: new Date().toISOString() } }));
// Setting up can't be left the first time. This is someone who left it when it could be (before 0.6).
export const leftSetup = (p: Page) => p.evaluate(() => (window as unknown as { api: { onboarding(o: object): Promise<unknown> } }).api.onboarding({ skippedAt: new Date().toISOString() }));

export function sandboxEnv(sb: Sandbox, extra: Record<string, string> = {}): Record<string, string> {
  return { HOME: sb.home, CORPUS_DIR: sb.corpus, UMP_DOWNLOADS: sb.downloads, UMP_USER_DATA: sb.userData,
    UMP_EXTERNAL_LOG: path.join(sb.userData, 'opened.txt'), UMP_APPLICATIONS: path.join(sb.home, 'Applications'),
    UMP_MAPPING_LIBRARY: path.join(sb.home, 'mapping-library'), UMP_EXPLORE_WARM: '0', ...extra };
}

// The app's Python (UMP_PYTHON), held at one of bridge.py's commands: while it is, a call to it waits, so a test can
// change something meanwhile. waiting: one is. says: what the command answers, in place of running (null: it runs again).
// plays: what it says first, a line at a time, until over(): then it runs.
export function heldPython(sb: Sandbox) {
  const dir = path.join(sb.root, 'held');
  fs.mkdirSync(dir);
  const python = path.join(dir, 'python3');
  fs.writeFileSync(python, `#!/bin/sh
for a in "$@"; do
  if [ -e "${dir}/$a.hold" ]; then
    : > "${dir}/$a.waiting"
    while [ -e "${dir}/$a.hold" ]; do sleep 0.1; done
  fi
  if [ -e "${dir}/$a.plays" ]; then
    : > "${dir}/$a.waiting"
    n=1
    while [ -e "${dir}/$a.plays" ]; do
      while line=$(sed -n "\${n}p" "${dir}/$a.plays" 2>/dev/null) && [ -n "$line" ]; do printf '%s\\n' "$line"; n=$((n+1)); done
      sleep 0.1
    done
  fi
  if [ -e "${dir}/$a.says" ]; then cat > /dev/null; cat "${dir}/$a.says"; exit; fi
done
exec "${PY}" "$@"
`, { mode: 0o755 });
  const f = (cmd: string, what: string) => path.join(dir, `${cmd}.${what}`);
  return {
    python,
    hold(cmd: string) {
      fs.rmSync(f(cmd, 'waiting'), { force: true });
      fs.writeFileSync(f(cmd, 'hold'), '');
    },
    async waiting(cmd: string) {
      for (const end = Date.now() + 30_000; !fs.existsSync(f(cmd, 'waiting')); await new Promise((r) => setTimeout(r, 50))) {
        if (Date.now() > end) throw new Error(`the app never ran ${cmd}`);
      }
    },
    release: (cmd: string) => fs.rmSync(f(cmd, 'hold'), { force: true }),
    plays: (cmd: string, ...events: object[]) => fs.appendFileSync(f(cmd, 'plays'), events.map((e) => `${JSON.stringify(e)}\n`).join('')),
    over: (cmd: string) => fs.rmSync(f(cmd, 'plays'), { force: true }),
    says: (cmd: string, answer: unknown) => (answer === null ? fs.rmSync(f(cmd, 'says'), { force: true }) : fs.writeFileSync(f(cmd, 'says'), JSON.stringify(answer))),
  };
}

export function snap(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (window as unknown as { api: { snapshot(): Promise<Snapshot> } }).api.snapshot());
}

export function find(s: Snapshot, id: string): SourceView {
  const v = s.sources.find((x) => x.id === id);
  if (!v) throw new Error(`no source ${id}`);
  return v;
}

// Polls the app's own snapshot until the predicate holds.
export async function until(page: Page, what: string, pred: (s: Snapshot) => boolean, timeoutMs = 60_000): Promise<Snapshot> {
  const end = Date.now() + timeoutMs;
  let last: Snapshot | null = null;
  while (Date.now() < end) {
    last = await snap(page);
    if (pred(last)) return last;
    await new Promise((r) => setTimeout(r, 250));
  }
  const brief = last?.sources.map((v) => `${v.id}:${v.section}:${v.status}`).join('\n');
  throw new Error(`timed out waiting for ${what}\n${brief}\nlog:\n${last?.log.map((l) => l.line).slice(-30).join('\n')}`);
}

export function act(page: Page, sourceId: string, action: string, payload?: unknown) {
  return page.evaluate(([s, a, p]) => (window as unknown as { api: { action(...x: unknown[]): Promise<{ ok: boolean; error?: string; id?: string; ids?: string[] }> } }).api.action(s, a, p),
    [sourceId, action, payload] as const);
}

// Anthropic's data settings checked, as the sheet before Claude first works in your browser has them (or Ask's): in a
// test's saved state (ask), from the page, or in that sheet, ticked and confirmed.
export const claudeChecked = () => ({ retention: { 'claude-code': new Date().toISOString() } });
export const confirmClaude = (page: Page) =>
  page.evaluate(() => (window as unknown as { api: { ask(x: object): Promise<unknown> } }).api.ask({ op: 'confirm-retention', provider: 'claude-code' }));
export async function confirmClaudeSheet(page: Page) {
  const sheet = page.locator('[data-testid=ask-retention]');
  await sheet.locator('input[type=checkbox]').check();
  await sheet.locator('button[data-action=confirm-retention]').click();
}

// The controls a real click can't reach: inside a window-drag area (a toolbar) with nothing between them and it marked
// no-drag, a click there moves the window instead. The test's own clicks don't go through the drag area, so they work
// anyway: ask this to catch it. Each is named by its text, label or test id.
export function undraggable(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll('.drag button, .drag input, .drag select, .drag a, .drag [role=slider]')]
    .filter((el) => (el as HTMLElement).offsetParent !== null)
    .filter((el) => {
      for (let e: Element | null = el; e && !e.classList.contains('drag'); e = e.parentElement) {
        if (getComputedStyle(e).getPropertyValue('-webkit-app-region') === 'no-drag') return false;
      }
      return getComputedStyle(el).getPropertyValue('-webkit-app-region') !== 'no-drag';
    })
    .map((el) => (el as HTMLElement).innerText.trim() || el.getAttribute('aria-label') || el.getAttribute('data-testid') || el.getAttribute('data-action') || el.tagName));
}

export async function shot(page: Page, name: string) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(RESULTS, `${name}.png`) });
}

// Sources is one page with three tabs (main_window.tsx): Collected; In Progress, for what you've added that isn't
// in yet, by step; and Add More, for what's suggested and every other source, searched.
// A source opens as its own page over its tab; a tab's button goes back to the tab.
export async function openSources(page: Page, tab: 'done' | 'progress' | 'more') {
  await page.locator('[data-testid=nav-sources]').click();
  await page.locator(`[data-testid=sources-tab-${tab}]`).click();
  await page.locator(`[data-testid=sources-tab-${tab}][aria-selected=true]`).waitFor({ timeout: 10_000 });
}

export async function selectSource(page: Page, id: string) {
  // Who you are is seen and changed in General: opened there, its form shows.
  if (id === 'identity') {
    await page.locator('[data-testid=nav-general]').click();
    await page.locator('[data-testid=setup-identity]').waitFor({ timeout: 10_000 });
    const change = page.locator('button[data-action=setup-identity-change]');
    if (await change.count()) await change.click();
    await page.locator('[data-testid=setup-identity-form]').waitFor({ timeout: 10_000 });
    return;
  }
  const s = await snap(page);
  const v = find(s, id);
  // Where it lives (shared/lists.ts navOf): one not collected, and not under way, is in Add More's catalog of every source.
  const nav = navOf(v);
  if (nav === 'more' && v.section === 'unavailable') {
    await openSources(page, 'more');
    await page.locator('[data-testid=hub-search]').fill(v.name);
    await page.locator(`[data-testid=hub-${id}]`).first().click();
    await page.locator(`[data-testid=detail][data-source=${id}]`).waitFor({ timeout: 10_000 });
    return;
  }
  if (nav === 'setup') {
    await page.locator('[data-testid=nav-setup]').click();
    await page.locator('[data-testid=detail]').waitFor({ state: 'detached' }); // a check's page left open over the list closes
    await page.locator('[data-testid=setup-checks]').waitFor();
    // What's set is folded away under what's left.
    const set = page.locator('[data-testid=setup-checks] [data-testid=all-set]');
    if (await set.count() && !(await page.locator(`[data-testid=setup-checks] [data-testid=row-${id}]`).count())) await set.click();
  }
  else await openSources(page, nav === 'done' || nav === 'progress' ? nav : 'more');
  await page.locator(`[data-testid=row-${id}]`).first().click();
  await page.locator(`[data-testid=detail][data-source=${id}]`).waitFor({ timeout: 10_000 });
}

export async function clickAction(page: Page, action: string) {
  await page.locator(`[data-testid=detail] button[data-action=${action}]`).first().click();
}

export function readJson(p: string) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// Apple Mail's index with one message, and the message itself, as Mail keeps them (UMP_MAIL_DB:
// Mail/V10/MailData/Envelope Index in the home).
export function mailComes(home: string, from: string, name: string, subject: string, html: string) {
  const root = path.join(home, 'Mail/V10');
  fs.mkdirSync(path.join(root, 'MailData'), { recursive: true });
  const db = new DatabaseSync(path.join(root, 'MailData/Envelope Index'));
  db.exec(`create table if not exists messages (ROWID integer primary key, sender integer, subject integer, summary integer, date_received integer, mailbox integer, deleted integer default 0);
    create table if not exists addresses (ROWID integer primary key, address text, comment text);
    create table if not exists subjects (ROWID integer primary key, subject text);
    create table if not exists summaries (ROWID integer primary key, summary text);
    create table if not exists mailboxes (ROWID integer primary key, url text);
    insert or ignore into mailboxes values (1, 'imap://ACCOUNT-1/INBOX');`);
  const id = ((db.prepare('select max(ROWID) as n from messages').get() as { n: number | null }).n ?? 0) + 1;
  db.prepare('insert into addresses (ROWID, address, comment) values (?, ?, ?)').run(id, from, name);
  db.prepare('insert into subjects (ROWID, subject) values (?, ?)').run(id, subject);
  db.prepare('insert into summaries (ROWID, summary) values (?, ?)').run(id, subject);
  db.prepare('insert into messages (ROWID, sender, subject, summary, date_received, mailbox) values (?, ?, ?, ?, ?, 1)').run(id, id, id, id, Math.floor(Date.now() / 1000) + 2); // Mail keeps whole seconds: after the request, as it would be
  db.close();
  const box = path.join(root, 'ACCOUNT-1/INBOX.mbox/0A1B/Data/Messages');
  fs.mkdirSync(box, { recursive: true });
  const msg = Buffer.from(`From: ${name} <${from}>\r\nSubject: ${subject}\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}\r\n`);
  fs.writeFileSync(path.join(box, `${id}.emlx`), Buffer.concat([Buffer.from(`${msg.length}\n`), msg, Buffer.from('<?xml version="1.0"?><plist version="1.0"><dict/></plist>')]));
}

// A notification as macOS stores it: an app, when, and a plist with the title, subtitle and body
// (file: UMP_NOTIFICATIONS_DB).
export function notificationComes(file: string, app: string, title: string, subtitle: string, body: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('create table if not exists app (app_id integer primary key, identifier text, badge integer); '
    + 'create table if not exists record (rec_id integer primary key, app_id integer, uuid blob, data blob, request_date real, request_last_date real, '
    + 'delivered_date real, presented integer, style integer, snooze_fire_date real)');
  db.prepare('insert into app (identifier, badge) values (?, 0)').run(app);
  const id = (db.prepare('select max(app_id) as id from app').get() as { id: number }).id;
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const plist = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>app</key><string>${esc(app)}</string><key>req</key><dict>`
    + `<key>titl</key><string>${esc(title)}</string><key>subt</key><string>${esc(subtitle)}</string><key>body</key><string>${esc(body)}</string></dict></dict></plist>`;
  db.prepare('insert into record (app_id, data, delivered_date) values (?, ?, ?)').run(id, Buffer.from(plist), Date.now() / 1000 - 978307200);
  db.close();
}
