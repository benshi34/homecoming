// The last page of setting up while this Mac is read the first time: how far, how long is left, each source as it comes
// in, then Homecoming by itself. Mail is read last, on its own, with the app open already. The readers' own lines are played
// here (heldPython plays), then the real ones read the fake home.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { act, find, heldPython, launch, pastIphone, pastWelcome, skipTutorial, type Running, type Sandbox, sandbox, sandboxEnv, shot, snap, until } from './harness.ts';

const ACCOUNT = 'D7391124-79D9-4D47-9F11-429968914C73';
function withMail(sb: Sandbox, from: string) {
  const inbox = path.join(sb.home, 'Library/Mail/V10', ACCOUNT, 'INBOX.mbox/AAAA/Data/1/Messages');
  fs.mkdirSync(inbox, { recursive: true });
  const raw = `From: ${from}\nTo: Friend <friend@example.test>\nMessage-ID: <one@example.test>\nSubject: Hello\nDate: Mon, 01 Jan 2024 00:00:00 +0000\n\nHi there.\n`;
  fs.writeFileSync(path.join(inbox, '1.emlx'), `${raw.length}\n${raw}<?xml version="1.0"?><plist><dict/></plist>`);
  const accounts = path.join(sb.home, 'Library/Accounts/Accounts4.sqlite');
  fs.mkdirSync(path.dirname(accounts), { recursive: true });
  fs.rmSync(accounts, { force: true });
  const db = new DatabaseSync(accounts);
  db.exec(`create table ZACCOUNT (Z_PK integer primary key, ZIDENTIFIER text, ZUSERNAME text, ZACCOUNTDESCRIPTION text, ZPARENTACCOUNT int);
    create table ZACCOUNTTYPE (Z_PK integer primary key, ZIDENTIFIER text); insert into ZACCOUNT values (1, '${ACCOUNT}', 'ada@example.com', 'Mail', null);`);
  db.close();
}
const step = (p: Page) => p.locator('[data-testid=assistant]').getAttribute('data-step');
async function toAi(p: Page) {
  await until(p, 'checked', (x) => !!x.probeTime);
  await pastWelcome(p);
  for (let i = 0; i < 60 && await step(p) !== 'ai'; i++) {
    await p.waitForFunction(() => !document.documentElement.dataset.nav);
    const at = await step(p);
    if (at === 'iphone') { await pastIphone(p); continue; }
    await p.locator('button[data-action=assistant-continue]:not([disabled])').click();
    await p.waitForFunction((was) => document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') !== was, at, { timeout: 15_000 });
  }
}
const words = (p: Page, id: string) => p.locator(`[data-testid=${id}]`).innerText();
const share = async (p: Page) => Number(await p.locator('.ready-far [role=progressbar]').getAttribute('aria-valuenow'));

describe('this Mac read the first time', () => {
  let sb: Sandbox, run: Running, py: ReturnType<typeof heldPython>;
  before(async () => {
    sb = sandbox({ identity: true });
    withMail(sb, 'Ada <ada.new@example.com>');
    py = heldPython(sb);
    py.plays('ai_coding', { type: 'plan', seconds: { ai_coding: 5, setup: 30, documents: 40, git_commits: 5, build_index: 20 } });
    py.plays('mail_app', { type: 'plan', seconds: { mail_app: 200, build_index: 20 } }, { type: 'start', connector: 'mail_app' }, { type: 'progress', connector: 'mail_app', done: 500, total: 40_000 });
    run = await launch(sandboxEnv(sb, { UMP_PYTHON: py.python }), { assistant: true });
    await run.page.evaluate(() => {
      const w = window as unknown as { seen: string[] };
      w.seen = [];
      new MutationObserver(() => {
        const t = document.querySelector('[data-testid=celebration]')?.textContent;
        if (t && w.seen.at(-1) !== t) w.seen.push(t);
      }).observe(document.body, { childList: true, subtree: true });
    });
  });
  after(async () => {
    await run?.close();
    sb?.cleanup();
  });

  test('how far and how long, moving on; each source lit once it\'s in', async () => {
    const p = run.page;
    await toAi(p);
    await p.locator('button[data-action=ai-not-now]').click();
    await p.locator('[data-testid=getting-ready][data-reading=yes]').waitFor();
    assert.equal(await p.locator('.ready h1').innerText(), 'Getting things ready');
    await p.locator('[data-testid=ready-left]', { hasText: /^About (2|3) minutes left$|^About a minute left$/ }).waitFor();
    assert.equal(await p.locator('[data-testid=ready-setup]').getAttribute('data-state'), 'waiting');
    assert.equal(await p.locator('[data-testid=ready-apple_mail]').count(), 0, 'Mail comes after');
    assert.deepEqual((await snap(p)).jobs.at(-1)!.connectors, ['mail_app']);
    const from = await share(p);
    py.plays('ai_coding', { type: 'start', connector: 'ai_coding' }, { type: 'done', connector: 'ai_coding', seconds: 1, records: 143 }, { type: 'start', connector: 'setup' });
    await p.locator('[data-testid=ready-setup][data-state=reading]').waitFor();
    await p.locator('[data-testid=ready-ai_coding][data-state=in]', { hasText: '143' }).waitFor();
    assert.equal(await words(p, 'ready-at'), 'Reading Your setup');
    // It looks like it's loading: what's read flies up into the house, for as long as it's on it. (Not with less motion.)
    const inAir = () => p.locator('.ready-air > .tile').count();
    await p.waitForFunction(() => document.querySelectorAll('.ready-air > .tile').length > 1);
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.locator('button[data-action=assistant-back]').click();
    await p.locator('[data-testid=assistant][data-step=ai]').waitFor();
    await p.locator('button[data-action=ai-not-now]').click();
    await p.locator('[data-testid=ready-setup][data-state=reading]').waitFor();
    await p.waitForTimeout(700);
    assert.equal(await inAir(), 0);
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await p.locator('button[data-action=assistant-back]').click();
    await p.locator('[data-testid=assistant][data-step=ai]').waitFor();
    await p.waitForTimeout(700);
    await p.locator('button[data-action=ai-not-now]').click();
    await p.locator('[data-testid=ready-setup][data-state=reading]').waitFor();
    py.plays('ai_coding', { type: 'done', connector: 'setup', seconds: 6, records: 127_387 }, { type: 'start', connector: 'documents' });
    await p.locator('[data-testid=ready-setup][data-state=in]', { hasText: '127,387' }).waitFor();
    assert.ok(await share(p) > from + 20, `${from} to ${await share(p)}`);
    // Quicker than it should be: the time left follows.
    await p.locator('[data-testid=ready-left]', { hasText: /^About [2-4]0 seconds left$/ }).waitFor();
    // Not before it's ready: its button waits too, and Return does nothing.
    assert.deepEqual(await p.locator('.footer-bar button').allInnerTexts(), ['Back', 'Open Homecoming']);
    assert.equal(await p.locator('button[data-action=assistant-continue]').isDisabled(), true);
    await p.keyboard.press('Enter');
    assert.equal((await snap(p)).onboarding.done, false);
    await shot(p, 'getting-ready');
    // Back and on again: the same page, no further back.
    const was = await share(p);
    await p.locator('button[data-action=assistant-back]').click();
    await p.locator('[data-testid=assistant][data-step=ai]').waitFor();
    await p.waitForTimeout(700);
    await p.locator('button[data-action=ai-not-now]').click();
    await p.locator('[data-testid=ready-setup][data-state=in]').waitFor();
    assert.ok(await share(p) >= was - 1, `${was} to ${await share(p)}`);
  });

  test('once it\'s in, Homecoming opens by itself, celebrated once; Mail is still coming, with how long', async () => {
    const p = run.page;
    py.over('ai_coding');
    await p.locator('[data-testid=getting-ready][data-reading=no]').waitFor({ timeout: 60_000 });
    assert.equal(await p.locator('.ready h1').innerText(), 'This Mac is in your library');
    assert.equal(await p.locator('.ready .hero p').innerText(), 'Mail is still being read, and fills in by itself. Next, a quick tutorial.');
    assert.equal(await words(p, 'ready-left'), 'Ready');
    await p.locator('[data-testid=celebration]').waitFor({ state: 'attached' });
    assert.equal(await p.locator('.celebrate-card').isVisible(), false, 'the page says it: only the confetti');
    await shot(p, 'getting-ready-in');
    await p.locator('[data-testid=app][data-mode=main]').waitFor({ timeout: 10_000 });
    await p.locator('[data-testid=nav-home][aria-current=page]').waitFor();
    const s = await until(p, 'searchable, without Mail', (x) => find(x, 'documents').section === 'done' && find(x, 'apple_mail').section === 'working');
    assert.equal(s.onboarding.done, true);
    assert.ok(fs.existsSync(path.join(sb.corpus, 'corpus.db')));
    const banner = p.locator('[data-testid=home-reading]');
    await banner.filter({ hasText: /Reading Mail\s*About [3-5] minutes left/ }).waitFor();
    await shot(p, 'getting-ready-home');
    const seen = await p.evaluate(() => (window as unknown as { seen: string[] }).seen);
    assert.equal(seen.length, 1, seen.join(' / '));
  });

  test('who you are changed while Mail is being read: it starts over with it, without a word that it stopped', async () => {
    const p = run.page;
    const was = (await snap(p)).jobs.find((j) => j.connectors.includes('mail_app'))!.id;
    await act(p, 'identity', 'save-identity', { identity: { names: ['Ada Lovelace'], emails: ['ada@example.com', 'ada.new@example.com'], usernames: [], phones: [] }, dismissed: [] });
    await until(p, 'started over', (x) => x.jobs.some((j) => j.id !== was && j.state === 'running' && j.connectors.includes('mail_app')), 60_000);
    assert.doesNotMatch(await p.locator('[data-testid=toasts]').innerText(), /Stopped/);
    py.over('mail_app');
    await until(p, 'Mail is in', (x) => find(x, 'apple_mail').section === 'done' && !x.jobs.length, 60_000);
    const mail = fs.readFileSync(path.join(sb.corpus, 'normalized/mail.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(mail.map((r) => r.is_me), [true], 'from the address just added');
    await p.locator('[data-testid=home-reading]').waitFor({ state: 'detached' });
    assert.deepEqual(run.errors, []);
  });
});

test('it can\'t be opened before it\'s ready, quit and opened again either; a read that got stuck lets you in, and Home and Explore say how long is left', async () => {
  const sb = sandbox({ identity: true });
  const py = heldPython(sb);
  py.plays('ai_coding', { type: 'plan', seconds: { ai_coding: 100, build_index: 15 } }, { type: 'start', connector: 'ai_coding' });
  let run = await launch(sandboxEnv(sb, { UMP_PYTHON: py.python }), { assistant: true });
  const open = () => run.page.locator('button[data-action=assistant-continue]', { hasText: 'Open Homecoming' });
  try {
    await toAi(run.page);
    await run.page.locator('button[data-action=ai-not-now]').click();
    await run.page.locator('[data-testid=getting-ready][data-reading=yes]').waitFor();
    assert.equal(await open().isDisabled(), true);
    assert.deepEqual(run.errors, []);
    await run.close();
    run = await launch(sandboxEnv(sb, { UMP_PYTHON: py.python }), { assistant: true });
    const p = run.page;
    await p.locator('[data-testid=getting-ready][data-reading=yes]').waitFor({ timeout: 30_000 });
    assert.equal(await step(p), 'done');
    assert.equal(await open().isDisabled(), true);
    for (const cmd of ['Home', 'Sources']) await run.app.evaluate(({ Menu }, label) => Menu.getApplicationMenu()!.items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === label)?.click(), cmd);
    assert.equal(await step(p), 'done', 'nor by the menu');
    // A disk that stopped answering: half an hour on the same source.
    await until(p, 'on it', (x) => x.jobs.some((j) => j.first && j.current === 'ai_coding'));
    await p.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 30 * 60_000;
    });
    await p.locator('.ready .hero p', { hasText: 'This is taking longer than it should.' }).waitFor({ timeout: 30_000 });
    await open().click();
    await p.locator('[data-testid=nav-home][aria-current=page]').waitFor();
    await p.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() - 30 * 60_000;
    });
    await p.locator('[data-testid=home-reading]', { hasText: /Reading this Mac\s*.* and \d+ more\. About \d minutes left/ }).waitFor();
    await skipTutorial(p);
    await p.locator('[data-testid=nav-explore]').click();
    await p.locator('[data-testid=explore-empty] [data-testid=time-left]', { hasText: /^About \d minutes left$/ }).waitFor();
    py.over('ai_coding');
    await until(p, 'read', (x) => find(x, 'ai_coding').section === 'done' && !x.jobs.length, 60_000);
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});

test('with something still to do, it says so and waits for you', async () => {
  const sb = sandbox({ identity: true });
  const py = heldPython(sb);
  py.plays('ai_coding', { type: 'plan', seconds: { ai_coding: 10, build_index: 5 } }, { type: 'start', connector: 'ai_coding' });
  const run = await launch(sandboxEnv(sb, { UMP_PYTHON: py.python, UMP_CLAUDE_CMD: 'none', UMP_CODEX_CMD: 'none' }), { assistant: true });
  try {
    const p = run.page;
    await toAi(p);
    await p.locator('button[data-action=assistant-continue]', { hasText: 'Turn On AI' }).click();
    await p.locator('[data-testid=getting-ready][data-reading=yes]').waitFor();
    await p.locator('[data-testid=done-needs] [data-testid=done-ai]').waitFor();
    await shot(p, 'getting-ready-needs');
    py.over('ai_coding');
    await p.locator('[data-testid=getting-ready][data-reading=no]').waitFor({ timeout: 60_000 });
    await p.waitForTimeout(4500);
    assert.equal(await step(p), 'done', 'still here');
    await p.locator('button[data-action=assistant-continue]', { hasText: 'Open Homecoming' }).click();
    await p.locator('[data-testid=nav-home][aria-current=page]').waitFor();
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});
