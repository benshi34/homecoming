// The tutorial, end to end: after setting up, Home has nothing else, and Ask, Query a Past You and Explore are locked. The
// parts of the window labelled; then Google found, added and asked for by pressing Homecoming's own buttons, with the steps
// beside the browser; then Sources; and it all unlocks. Then what skipping it says, going through it again, someone without
// Google, and an iPhone's contacts putting names on messages already read.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { act, find, launch, openSources, type Running, type Sandbox, sandbox, sandboxEnv, shot, snap, until } from './harness.ts';

const LOCKED = ['ask', 'yourself', 'explore'];
const setUp = (sb: Sandbox, onboarding: object) => {
  fs.mkdirSync(sb.userData, { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 2, onboarding }));
};
const press = (p: Page, id: string) => p.locator(`button[data-action=${id}]`).click();
const T = (p: Page, id: string) => p.locator(`[data-testid=${id}]`);
const mark = (p: Page, id: string) => p.locator(`[data-testid=tour][data-mark=${id}] .coach-card.shown`).waitFor();
const inTab = (id: string) => `.sources-tab.shown [data-testid=${id}]`;
// Up to typing its name: Sources, then Add More, by pressing them.
async function toSearch(p: Page) {
  await mark(p, 'sources');
  await T(p, 'nav-sources').click();
  await mark(p, 'more');
  await T(p, 'sources-tab-more').click();
  await mark(p, 'search');
}
const opened = (sb: Sandbox) => { const f = path.join(sb.userData, 'opened.txt'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
const read = (p: Page) => until(p, 'this Mac read', (x) => !!x.probeTime && x.summary.records > 0 && !x.jobs.length, 120_000);
// The light over the window covers all of a part, and only it.
const lit = (p: Page, of: string) => p.waitForFunction((s) => {
  const l = document.querySelector('.coach-light')!.getBoundingClientRect(), b = document.querySelector(s)!.getBoundingClientRect();
  return l.left <= b.left && l.right >= b.right && Math.abs(l.top - b.top) < 8 && Math.abs(l.bottom - b.bottom) < 8;
}, of, { timeout: 5000 });

describe('after setting up', () => {
  let sb: Sandbox, run: Running;
  const env = () => sandboxEnv(sb);
  before(async () => {
    sb = sandbox({ identity: true });
    setUp(sb, { done: true, tutorial: { done: [] } });
    run = await launch(env());
    await read(run.page);
  });
  after(async () => {
    await run?.close();
    sb?.cleanup();
  });

  test('Home is the tutorial, and the three things to do with your library are locked, wherever they\'re opened from', async () => {
    const p = run.page;
    await T(p, 'tutorial-card').waitFor();
    assert.match(await T(p, 'tutorial-card').innerText(), /Look around[\s\S]*Bring an account home[\s\S]*Watch it grow[\s\S]*About 5 minutes/);
    assert.equal(await p.locator('.home-explore, [data-testid=home-explore], [data-testid^=suggest-], [data-testid^=try-]').count(), 0, 'nothing else to do on Home');
    for (const id of LOCKED) {
      await T(p, `nav-${id}`).click();
      await p.locator(`[data-testid=locked-page][data-page=${id}]`).waitFor();
      assert.equal(await p.locator('[data-testid=explore-home], [data-testid=ask-input], [data-testid=yourself]').count(), 0, id);
    }
    // Sources and the settings are open: there's something to do in them meanwhile.
    for (const id of ['general', 'ai', 'setup']) {
      await T(p, `nav-${id}`).click();
      await T(p, 'locked-page').waitFor({ state: 'detached' });
    }
    await openSources(p, 'done'); // where Sources opens next time too
    await T(p, 'nav-home').click();
    await T(p, 'locked-explore').waitFor();
    await shot(p, 'tutorial-home');
  });

  test('look around: each part named beside it, with the light on it; Esc puts it away, and it\'s there to start again', async () => {
    const p = run.page;
    await press(p, 'tutorial-go');
    await mark(p, 'home');
    await lit(p, '[data-testid=nav-home]');
    await press(p, 'coach-next');
    await mark(p, 'ask');
    await lit(p, '[data-testid=nav-ask]');
    assert.match(await p.locator('.coach-card').innerText(), /Ask\s+Ask anything about your life/);
    await p.keyboard.press('Escape');
    await T(p, 'tour').waitFor({ state: 'detached' });
    assert.deepEqual((await snap(p)).onboarding.tutorial?.done, []);
    await press(p, 'tutorial-go');
    await mark(p, 'home');
    // By keys, back too, and by clicking the part itself.
    await p.keyboard.press('ArrowRight');
    await mark(p, 'ask');
    await p.keyboard.press('ArrowLeft');
    await mark(p, 'home');
    await p.keyboard.press('Enter');
    await mark(p, 'ask');
    await lit(p, '[data-testid=nav-ask]');
    await T(p, 'nav-ask').click({ force: true });
    await mark(p, 'yourself');
    assert.equal(await T(p, 'locked-page').count(), 0, 'the part itself isn\'t opened: it\'s only being shown');
    await press(p, 'coach-next');
    await mark(p, 'explore');
    await shot(p, 'tutorial-tour');
    await press(p, 'coach-next');
    await mark(p, 'settings');
    await press(p, 'coach-next');
    await mark(p, 'sources');
    await until(p, 'the tour kept', (x) => x.onboarding.tutorial?.done.join() === 'tour');
  });

  test('Google found and added by pressing Homecoming\'s own buttons: only what to press is let through, and it goes on by itself', async () => {
    const p = run.page;
    assert.match(await p.locator('.coach-card').innerText(), /Click Sources/);
    assert.equal(await p.locator('button[data-action=coach-next], button[data-action=coach-skip]').count(), 0, 'nothing to press on the label');
    // Anywhere else does nothing, by the pointer or by keys.
    const other = (await T(p, 'nav-general').boundingBox())!;
    await p.mouse.click(other.x + 20, other.y + other.height / 2);
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(300);
    assert.equal(await p.locator('[data-testid=nav-home][aria-current=page]').count(), 1);
    await toSearch(p);
    assert.ok(await p.locator(inTab('hub-search')).evaluate((e) => e === document.activeElement), 'typing goes to the search');
    await shot(p, 'tutorial-search');
    await p.keyboard.type('Google');
    await mark(p, 'add');
    await lit(p, inTab('hub-google_takeout'));
    // The row's own page isn't what to press here.
    const row = (await p.locator(inTab('hub-google_takeout')).boundingBox())!;
    await p.mouse.click(row.x + 60, row.y + row.height / 2);
    await p.waitForTimeout(200);
    assert.equal(await p.locator('.sources-open').count(), 0);
    await p.click(`${inTab('hub-google_takeout')} button[data-action=hub-add]`);
    // Its box lands in In Progress first.
    await mark(p, 'progress');
    assert.equal(await p.locator('.qbox-layer').count(), 0);
    assert.equal(await p.locator('.coach-card .dots i').count(), find(await snap(p), 'google_takeout').actions.some((a) => a.id === 'agent-request') ? 9 : 8, 'as many to do as when it began');
    await T(p, 'sources-tab-progress').click();
    await mark(p, 'open');
    await shot(p, 'tutorial-open');
    await p.click(`${inTab('row-google_takeout')} .grow-icon`);
    // The big purple button is said first, where there's one.
    const ai = find(await snap(p), 'google_takeout').actions.some((a) => a.id === 'agent-request');
    if (ai) {
      await mark(p, 'claude');
      await lit(p, '.sources-open button[data-action=agent-request]');
      assert.match(await p.locator('.coach-words').innerText(), /This tutorial doesn’t use Do It for Me\./);
      // And it looks it: greyed out here, and while the steps after it are pressed.
      const grey = () => p.locator('.sources-open button[data-action=agent-request]').evaluate((e) => getComputedStyle(e).filter);
      assert.equal(await grey(), 'grayscale(1)');
      await shot(p, 'tutorial-do-it-for-me');
      await press(p, 'coach-next');
      await mark(p, 'site');
      assert.equal(await grey(), 'grayscale(1)');
    }
    await mark(p, 'site');
    await lit(p, '.sources-open [data-testid=state]');
  });

  test('asked for: the steps beside the browser, then I\'ve Requested It; and what comes home meanwhile waits', async () => {
    const p = run.page;
    const opens = run.app.waitForEvent('window');
    await p.click('.sources-open button[data-action=open]');
    const panel = await opens;
    await T(panel, 'guide-panel').waitFor();
    await mark(p, 'asked');
    for (let i = 0; i < 40 && !opened(sb); i++) await p.waitForTimeout(100);
    assert.match(opened(sb), /^https:\/\/takeout\.google\.com\/$/m);
    // One thing at a time: everything, less what this Mac has no room for, as its page here says too.
    const free = Number(new URL(panel.url()).searchParams.get('free'));
    const titles = ['Check it’s your own account', ...(free < 50e9 ? ['Untick Drive'] : []), ...(free < 200e9 ? ['Untick Google Photos'] : []), 'Click Next step', 'Pick every month', 'Set the file size to 50 GB', 'Click Create export'];
    const count = (n: number) => `${n} of ${titles.length}`;
    assert.equal(await T(panel, 'guide-count').innerText(), count(1));
    assert.match(await p.locator('.sources-open').innerText(), free < 200e9 ? /Untick Google Photos/ : /Leave everything ticked/);
    // As tall as its step, and whole.
    const whole = () => panel.waitForFunction(() => { const b = document.querySelector('.gd-body')!; return b.scrollHeight <= b.clientHeight + 1 && innerHeight - document.querySelector('.gd-step')!.getBoundingClientRect().bottom < 90; }, null, { timeout: 5000 });
    for (const [i, title] of titles.entries()) {
      assert.equal(await panel.locator('.gd-title').innerText(), title);
      assert.equal(await T(panel, 'guide-count').innerText(), count(i + 1));
      // The page's own picture of it, with the ring on it.
      if (i) {
        await panel.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.gp-shot img')].every((x) => x.complete && x.naturalWidth > 0));
        assert.ok(await T(panel, 'guide-shot').locator('.gp-aim').isVisible(), title);
      }
      await whole();
      if (i === titles.length - 3) await panel.screenshot({ path: path.join(process.cwd(), 'test-results', 'tutorial-panel.png') });
      if (i < titles.length - 1) await press(panel, 'guide-next');
    }
    await press(panel, 'guide-back');
    assert.equal(await T(panel, 'guide-count').innerText(), count(titles.length - 1));
    // Its page opened again: the steps from the first.
    const again = run.app.waitForEvent('window');
    await press(p, 'open-again');
    const panel2 = await again;
    assert.equal(await T(panel2, 'guide-count').innerText(), count(1));
    for (let i = 1; i < titles.length; i++) await press(panel2, 'guide-next');
    // Something of this Mac's comes in over it: nothing's celebrated until the tutorial is over, but the export is.
    await p.evaluate(() => {
      const w = window as unknown as { seen: string[] };
      w.seen = [];
      new MutationObserver(() => {
        const t = document.querySelector('[data-testid=celebration] .celebrate-title')?.textContent;
        if (t && w.seen.at(-1) !== t) w.seen.push(t);
      }).observe(document.body, { childList: true, subtree: true });
    });
    const s = await snap(p);
    const send = (x: unknown) => run.app.evaluate(({ BrowserWindow }, y) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('guide='))!.webContents.send('snapshot', y), x);
    const notes = (on: boolean) => ({ ...s, sources: s.sources.map((v) => (v.id === 'apple_notes' ? { ...v, section: on ? 'done' : 'todo', status: '', records: on ? 12 : 0 } : v)) });
    await send(notes(false));
    await send(notes(true));
    await p.waitForTimeout(700);
    assert.deepEqual(await p.evaluate(() => (window as unknown as { seen: string[] }).seen), []);
    await press(panel2, 'guide-asked');
    await p.locator('[data-testid=celebration][data-kind=asked]').waitFor();
    assert.equal(await p.locator('.coach-card.shown').count(), 0, 'the label waits for it');
    assert.ok(find(await snap(p), 'google_takeout').requestedAt);
    await mark(p, 'back');
    assert.equal(await p.locator('[data-testid=celebration]').count(), 0);
    assert.equal(run.app.windows().length, 1, 'the steps are gone');
    await T(p, 'sources-back').click();
    await mark(p, 'waiting');
    await lit(p, inTab('row-google_takeout'));
    assert.match(await p.locator('.coach-card').innerText(), /Ask\s+Wait\s+Download\s+Home\s+Google is on its way[\s\S]*8 hours to 2 days/);
    await shot(p, 'tutorial-waiting');
    await press(p, 'coach-close');
    await T(p, 'tour').waitFor({ state: 'detached' });
    await T(p, 'nav-home').click();
    assert.match(await T(p, 'tutorial-card').innerText(), /Carry on where you were/);
  });

  test('quit part-way: it\'s where it was; then Collected, and everything unlocks for good', async () => {
    await run.close();
    run = await launch(env());
    const p = run.page;
    await read(p);
    await press(p, 'tutorial-go');
    await mark(p, 'waiting');
    await press(p, 'coach-next');
    // How to add one was gone through before it was quit; said once more.
    await mark(p, 'add-more');
    await lit(p, '.sources-tab.shown .hub-search-big');
    await press(p, 'coach-next');
    await mark(p, 'collected');
    await T(p, 'sources-tab-done').click();
    await mark(p, 'stops');
    await lit(p, inTab('source-stops'));
    await shot(p, 'tutorial-collected');
    assert.equal(await p.locator('button[data-action=coach-next]').innerText(), 'Finish');
    await press(p, 'coach-next');
    await T(p, 'unlocked').waitFor();
    await T(p, 'home-explore').waitFor();
    await T(p, 'unlocked').waitFor({ state: 'detached', timeout: 10_000 });
    const o = (await snap(p)).onboarding.tutorial!;
    assert.deepEqual(o.done, ['tour', 'export', 'sources']);
    assert.ok(o.doneAt && o.pick === 'google_takeout');
    for (const id of LOCKED) {
      await T(p, `nav-${id}`).click();
      await p.locator(`[data-testid=nav-${id}][aria-current=page]`).waitFor();
      assert.equal(await T(p, 'locked-page').count(), 0, id);
    }
    assert.deepEqual(run.errors, []);
  });

  test('gone through again from General or the Help menu: nothing locks, nothing\'s changed by it, and what\'s done isn\'t asked for', async () => {
    const p = run.page;
    const was = (await snap(p)).onboarding.tutorial;
    await T(p, 'nav-general').click();
    await T(p, 'general-tutorial').click();
    await mark(p, 'home');
    assert.equal(await p.locator('.side-lock').count(), 0);
    await p.keyboard.press('Escape');
    await T(p, 'tour').waitFor({ state: 'detached' });
    await T(p, 'nav-explore').click();
    await run.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === 'Tutorial')!.click());
    for (const id of ['home', 'ask', 'yourself', 'explore', 'settings']) {
      await mark(p, id);
      await press(p, 'coach-next');
    }
    // Google's asked for already: on to following it.
    await mark(p, 'waiting');
    await press(p, 'coach-next');
    await mark(p, 'add-more');
    await press(p, 'coach-next');
    await mark(p, 'collected');
    await T(p, 'sources-tab-done').click();
    await mark(p, 'stops');
    await press(p, 'coach-next');
    await T(p, 'tour').waitFor({ state: 'detached' });
    await p.locator('[data-testid=nav-home][aria-current=page]').waitFor();
    assert.equal(await T(p, 'unlocked').count(), 0, 'nothing was locked');
    assert.deepEqual((await snap(p)).onboarding.tutorial, was);
    // Through setting up again and back: the tutorial doesn't start by itself.
    await T(p, 'open-assistant').click();
    await p.locator('[data-testid=app][data-mode=assistant]').waitFor();
    await press(p, 'assistant-exit');
    await p.locator('[data-testid=app][data-mode=main]').waitFor();
    await p.waitForTimeout(600);
    assert.equal(await T(p, 'tour').count(), 0);
    assert.deepEqual(run.errors, []);
  });
});

test('skipping it: highly recommended against, then everything\'s open, and it\'s in General', async () => {
  const sb = sandbox({ identity: true });
  setUp(sb, { done: true, tutorial: { done: [] } });
  const run = await launch(sandboxEnv(sb));
  try {
    const p = run.page;
    await read(p);
    await press(p, 'tutorial-skip');
    await T(p, 'skip-tutorial').filter({ hasText: 'We highly recommend the tutorial' }).waitFor();
    await shot(p, 'tutorial-skip');
    await press(p, 'skip-do');
    await mark(p, 'home');
    await p.keyboard.press('Escape');
    await T(p, 'nav-ask').click();
    await press(p, 'tutorial-skip');
    await p.keyboard.press('Escape');
    await T(p, 'skip-tutorial').waitFor({ state: 'detached' });
    await T(p, 'locked-page').waitFor();
    await press(p, 'tutorial-skip');
    await press(p, 'skip-anyway');
    await T(p, 'locked-page').waitFor({ state: 'detached' });
    assert.ok((await snap(p)).onboarding.tutorial?.skippedAt);
    await T(p, 'nav-general').click();
    await T(p, 'general-tutorial').waitFor();
    assert.equal(await p.locator('.side-lock').count(), 0);
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});

test('someone without Google: Instagram, by keys, with its own steps; the steps are gone once you go elsewhere', async () => {
  const sb = sandbox({ identity: true });
  setUp(sb, { done: true, tutorial: { done: ['tour'] } });
  const run = await launch(sandboxEnv(sb));
  try {
    const p = run.page;
    await read(p);
    await press(p, 'tutorial-go');
    await toSearch(p);
    await press(p, 'use-another');
    await p.locator('.coach-words b', { hasText: 'Type “Instagram”' }).waitFor();
    await p.keyboard.type('insta'); // as much of it as finds it
    await mark(p, 'add');
    await p.keyboard.press('Enter');
    await mark(p, 'progress');
    // Off to Home by the menu, in the middle of it: it leads back.
    await run.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === 'Home')!.click());
    await mark(p, 'sources');
    await p.keyboard.press('Enter');
    await mark(p, 'progress');
    await p.keyboard.press('Enter');
    await mark(p, 'open');
    await p.keyboard.press('Enter');
    await mark(p, 'claude');
    await p.keyboard.press('Enter');
    await mark(p, 'site');
    const opens = run.app.waitForEvent('window');
    await p.keyboard.press('Enter');
    const panel = await opens;
    assert.equal(await T(panel, 'guide-count').innerText(), '1 of 5');
    await mark(p, 'asked');
    for (let i = 0; i < 40 && !opened(sb); i++) await p.waitForTimeout(100);
    assert.match(opened(sb), /accountscenter\.instagram\.com/);
    // Put away, and on to another page: the steps go too, and it's where it was.
    await press(p, 'coach-close');
    await T(p, 'nav-general').click();
    await p.waitForFunction(() => !document.querySelector('.sources-open'));
    for (let i = 0; i < 40 && run.app.windows().length > 1; i++) await p.waitForTimeout(50);
    assert.equal(run.app.windows().length, 1);
    await T(p, 'nav-home').click();
    await press(p, 'tutorial-go');
    await mark(p, 'sources');
    await T(p, 'nav-sources').click(); // on Instagram's page, as it was left
    await mark(p, 'claude');
    await press(p, 'coach-next');
    await mark(p, 'site');
    await p.click('.sources-open button[data-action=open]');
    // Asked for here, without the steps, counts the same.
    await mark(p, 'asked');
    await p.click('.sources-open button[data-action=mark-requested]');
    await mark(p, 'back');
    assert.ok(find(await snap(p), 'instagram').requestedAt);
    assert.equal(run.app.windows().length, 1);
    assert.equal((await snap(p)).onboarding.tutorial?.pick, 'instagram');
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});

test('someone with none of them: where to add what they do use, then it unlocks', async () => {
  const sb = sandbox({ identity: true });
  setUp(sb, { done: true, tutorial: { done: ['tour'] } });
  const run = await launch(sandboxEnv(sb));
  try {
    const p = run.page;
    await read(p);
    await press(p, 'tutorial-go');
    await toSearch(p);
    for (const next of ['Instagram', 'Facebook']) {
      await press(p, 'use-another');
      await p.locator('.coach-words b', { hasText: `Type “${next}”` }).waitFor();
    }
    await press(p, 'use-another');
    await mark(p, 'add-more');
    await press(p, 'coach-next');
    await mark(p, 'collected');
    await T(p, 'sources-tab-done').click();
    await mark(p, 'stops');
    await press(p, 'coach-next');
    await T(p, 'unlocked').waitFor();
    const s = await snap(p);
    assert.equal(s.onboarding.tutorial?.pick, 'none');
    assert.ok(s.onboarding.tutorial?.doneAt);
    assert.deepEqual(['google_takeout', 'instagram', 'facebook'].filter((id) => find(s, id).requestedAt), []);
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});

test('contacts from an iPhone, sent while setting up: added by themselves, and the messages read already get their names', async () => {
  const sb = sandbox({ identity: true });
  fs.mkdirSync(path.join(sb.home, 'Library/Messages'), { recursive: true });
  const db = new DatabaseSync(path.join(sb.home, 'Library/Messages/chat.db'));
  db.exec(`create table handle (ROWID integer primary key, id text);
    create table chat (ROWID integer primary key, guid text, style int, display_name text, chat_identifier text);
    create table chat_handle_join (chat_id int, handle_id int); create table chat_message_join (chat_id int, message_id int);
    create table attachment (ROWID integer primary key, filename text, mime_type text, transfer_name text, total_bytes int);
    create table message_attachment_join (message_id int, attachment_id int);
    create table message (ROWID integer primary key, guid text, text text, handle_id int, service text, is_from_me int, date int);
    insert into handle values (1, '+14155550123'); insert into chat values (1, 'c1', 45, null, '+14155550123');
    insert into chat_handle_join values (1, 1); insert into chat_message_join values (1, 1);
    insert into message values (1, 'm1', 'See you at the pier', 1, 'iMessage', 0, 700000000000000000);`);
  db.close();
  setUp(sb, { done: false, step: 'iphone' });
  const run = await launch(sandboxEnv(sb), { assistant: true });
  try {
    const p = run.page;
    const message = () => JSON.parse(fs.readFileSync(path.join(sb.corpus, 'normalized/imessage.jsonl'), 'utf8').trim().split('\n')[0]);
    await until(p, 'messages read', (x) => find(x, 'imessage').records > 0 && !x.jobs.length, 120_000);
    assert.match(message().author, /415/, 'only a number so far');
    await T(p, 'iphone-way-contacts').click();
    for (const at of [1, 2, 3, 4, 5]) {
      await p.locator(`[data-testid=iphone-how][data-at="${at}"]`).waitFor();
      await press(p, 'assistant-continue');
    }
    await T(p, 'contacts-status').filter({ hasText: 'Waiting for your contacts' }).waitFor();
    fs.writeFileSync(path.join(sb.downloads, 'All Contacts.vcf'), 'BEGIN:VCARD\nVERSION:3.0\nN:Lovelace;Maya;;;\nFN:Maya Lovelace\nTEL;type=CELL:+14155550123\nEND:VCARD\n');
    await T(p, 'contacts-status').filter({ hasText: 'Your contacts are in' }).waitFor({ timeout: 60_000 });
    assert.match(await T(p, 'contacts-status').innerText(), /1 contact$/);
    assert.equal(await p.locator('button[data-action=assistant-continue]').innerText(), 'Continue', 'nothing more to do on it');
    for (let i = 0; i < 240 && message().author !== 'Maya Lovelace'; i++) await p.waitForTimeout(250);
    assert.equal(message().author, 'Maya Lovelace');
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});
