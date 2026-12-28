// The Setup Assistant from the first page to Explore, on a fake Mac: no Full Disk Access at first, then setting up ends
// with this Mac read. Opened again, it's the same pages from the first; the iPhone and accounts are added in Sources.
// Every page is screenshotted to test-results/assistant-*.png.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, find, launch, openSources, pastIphone, pastWelcome, readJson, type Running, type Sandbox, sandbox, sandboxEnv, shot, snap, until } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;
let env: Record<string, string>;
const step = () => run.page.locator('[data-testid=assistant]').getAttribute('data-step');
// Clicks something that moves the assistant to another step, and waits for the slide to finish.
const go = async (selector: string) => {
  const before = await step();
  await run.page.locator(selector).first().click();
  await run.page.waitForFunction((b) => document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') !== b, before, { timeout: 15_000 });
  await run.page.waitForTimeout(450); // let the slide finish before the next screenshot
};
const cont = () => go('button[data-action=assistant-continue]');

before(async () => {
  sb = sandbox();
  fs.chmodSync(path.join(sb.home, 'Library/Messages'), 0);
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'backup', sb.home]);
  const mods = path.join(sb.root, 'mods');
  fs.mkdirSync(mods);
  // Space on the real test host must not turn this healthy fake Mac into a low-disk setup.
  fs.writeFileSync(path.join(mods, 'sitecustomize.py'), 'import shutil\nreal_usage = shutil.disk_usage\nshutil.disk_usage = lambda p: real_usage(p)._replace(free=100_000_000_000)\n');
  // Apps on this "Mac" that the services directory knows: what Add More suggests.
  for (const name of ['Duolingo', 'Strava', 'Goodreads', 'Letterboxd', 'Pinterest', 'Tumblr', 'Twitch', 'Etsy', 'Airbnb', 'Uber', 'Spotify']) {
    const dir = path.join(sb.home, 'Applications', `${name}.app`, 'Contents');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleName</key>`
      + `<string>${name}</string><key>CFBundleIdentifier</key><string>test.${name.toLowerCase()}</string></dict></plist>`);
  }
  env = sandboxEnv(sb, {
    UMP_EXTRA_PYPATH: mods, PYTHONPATH: mods,
  });
  run = await launch(env, { assistant: true });
  await until(run.page, 'probe', (x) => !!x.probeTime);
  await run.page.locator('[data-testid=sb-Library]').waitFor({ state: 'detached' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

test('opens on the welcome page with the step timeline', async () => {
  assert.equal(await run.page.locator('[data-testid=app]').getAttribute('data-mode'), 'assistant');
  assert.equal(await step(), 'welcome');
  assert.match(await run.page.locator('.hero h1').innerText(), /Welcome to Homecoming/);
  assert.equal(await run.page.locator('.welcome-mission').innerText(), 'Homecoming helps you collect your digital footprint into one place to explore.');
  assert.match(await run.page.locator('[data-testid=sb-Welcome]').getAttribute('class') ?? '', /current/);
  assert.deepEqual(await run.page.locator('[data-testid=steps-bar] .sb-label').allInnerTexts(), ['Welcome', 'Access', 'iPhone', 'You', 'AI', 'Ready'],
    'setting up: nothing to request');
  // Its words by themselves first. There's no leaving it: no button, nor Esc, nor the menu.
  assert.equal(await run.page.locator('.tour').count(), 0, 'the demos wait for Next');
  assert.equal(await run.page.locator('button[data-action=assistant-exit]').count(), 0);
  await run.page.keyboard.press('Escape');
  for (const cmd of ['show-home', 'show-settings', 'show-hub', 'add-service', 'open-source:imessage']) {
    await run.app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].webContents.send(c), cmd);
  }
  const menu = await run.app.evaluate(({ Menu }) => ['Settings…', 'Add More Sources', 'Add a Source…', 'Home']
    .map((l) => Menu.getApplicationMenu()!.items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === l)?.enabled));
  assert.deepEqual(menu, [false, false, false, false]);
  await run.page.waitForTimeout(400);
  assert.equal(await run.page.locator('[data-testid=app]').getAttribute('data-mode'), 'assistant');
  assert.equal(await step(), 'welcome');
  await shot(run.page, 'assistant-00-first');
  // Next: the demos, and Back to the words alone.
  const next = run.page.locator('button[data-action=assistant-continue]');
  await next.filter({ hasText: 'Next' }).click();
  await run.page.locator('.tour').waitFor();
  await run.page.locator('button[data-action=assistant-back]').click();
  await run.page.locator('.tour').waitFor({ state: 'detached' });
  await next.filter({ hasText: 'Next' }).click();
  await run.page.locator('.tour').waitFor();
  // The tour: three steps on made-up data. Picking one stops it moving on by itself.
  const stage = run.page.locator('[data-testid=tour-stage]');
  assert.equal(await run.page.locator('.tour-timer').count(), 1, 'it moves on by itself until you pick a step');
  assert.equal(await run.page.locator('.tour-step').count(), 3);
  // Step 1: each service's page asked in turn, then all of them ready.
  const service = (state: string) => stage.locator(`[data-testid=demo-service][data-state=${state}]`);
  await service('asked').first().locator('.scene-app').waitFor({ timeout: 5000 });
  assert.equal(await service('ready').count(), 0, 'none is ready before it\'s been asked for');
  await run.page.waitForFunction(() => document.querySelectorAll('[data-testid=demo-service][data-state=ready]').length === 3, null, { timeout: 12_000 });
  // Step 2: what was in the three downloads, and on this Mac, all in.
  await run.page.click('[data-testid=tour-step-2]');
  await stage.locator('[data-testid=demo-count]', { hasText: '392,604' }).waitFor({ timeout: 15_000 });
  assert.equal(await run.page.locator('.tour-timer').count(), 0, 'a step you picked stays up');
  assert.equal(await stage.locator('.tour-demo').count(), 1, 'the one before it has gone');
  // Step 3: the real Explore page on example data. This Mac has no corpus, so every tile being filled, and every
  // photo one of the public ones beside the page (demo_photos/explore), shows none of it came from real records.
  await run.page.click('[data-testid=tour-step-3]');
  const browse = run.page.locator('[data-testid=demo-browse]');
  await browse.locator('[data-testid=explore-home]').waitFor({ timeout: 10_000 });
  const tiles = browse.locator('.explore-tile');
  assert.equal(await tiles.count(), 16);
  assert.equal(await browse.locator('.explore-tile[data-ready=yes]').count(), 16);
  assert.equal(await browse.locator('.tile-note').count(), 0, 'no tile is building or failed');
  assert.equal(await browse.locator('.explore-tile.locked').count(), 0, 'an example has enough of everything');
  const photo = browse.locator('.t-on-this-day img').first();
  assert.match(await photo.getAttribute('src') ?? '', /^demo_photos\/explore\/[a-z-]+\.jpg$/);
  await run.page.waitForFunction((img) => (img as HTMLImageElement).complete, await photo.elementHandle());
  assert.ok(await photo.evaluate((img) => (img as HTMLImageElement).naturalWidth > 0), 'a real photo, there to load');
  // The pointer browses into Your People on its own; a click of yours hands the window over.
  await browse.locator('[data-testid=explore-people]').waitFor({ timeout: 12_000 });
  assert.equal(await browse.getAttribute('data-driving'), 'yes');
  await browse.locator('[data-testid=explore-back]').click();
  assert.equal(await browse.getAttribute('data-driving'), 'no');
  await browse.locator('[data-testid=explore-card-made]').click();
  await browse.locator('[data-testid=explore-made]').waitFor({ timeout: 10_000 });
  await run.page.waitForTimeout(1500); // past where the pointer would have gone next: it's yours now
  assert.equal(await browse.locator('[data-testid=explore-made]').count(), 1);
  assert.equal(await run.page.locator('.demo-pointer').count(), 0);
  // Its Your Year has one year's story, so no arrow offers another.
  await browse.locator('[data-testid=explore-back]').click();
  await browse.locator('[data-testid=explore-card-year]').click();
  await browse.locator('[data-testid=year-picker-prev]').waitFor({ timeout: 10_000 });
  for (const way of ['prev', 'next']) assert.ok(await browse.locator(`[data-testid=year-picker-${way}]`).isDisabled(), way);
  // Then a question for Ask.
  await run.page.click('[data-testid=demo-ask-tab]');
  await stage.locator('[data-testid=ask-answer]').waitFor({ timeout: 10_000 });
  await stage.locator('text=Climbing crew').waitFor({ timeout: 10_000 });
  await run.page.click('[data-testid=tour-step-1]');
  await shot(run.page, 'assistant-01-welcome');
  await cont();
  assert.match(await run.page.locator('[data-testid=sb-Welcome]').getAttribute('class') ?? '', /done/);
  assert.equal(await step(), 'access');
});

test('Full Disk Access turns green when granted', async () => {
  assert.equal(await step(), 'access');
  assert.match(await run.page.locator('[data-testid=fda-status]').innerText(), /Not on yet/);
  await run.page.locator('[data-testid=fda-status] [data-testid=fda-drag]').waitFor();
  await shot(run.page, 'assistant-02-access');
  fs.chmodSync(path.join(sb.home, 'Library/Messages'), 0o755);
  await run.page.locator('[data-testid=fda-status] button[data-action=recheck]').click();
  await run.page.locator('[data-testid=fda-status]', { hasText: 'Full Disk Access is on' }).waitFor();
  await cont();
});

test('successful library checks and Mac collection need no extra pages', async () => {
  assert.equal(await step(), 'iphone', 'access goes straight to the next decision');
  assert.equal(await run.page.locator('[data-testid=library]').count(), 0);
  assert.equal(await run.page.locator('[data-testid=mac-sources]').count(), 0);
  await until(run.page, 'Mac read in the background', (x) => ['ai_coding', 'git_commits', 'documents', 'setup'].every((id) => find(x, id).section === 'done') && !x.jobs.some((j) => j.kind === 'connectors'), 120_000);
});

test('the iPhone: its backup or only its contacts; going on with neither says what that means first', async () => {
  const p = run.page;
  const next = p.locator('button[data-action=assistant-continue]');
  const back = p.locator('button[data-action=assistant-back]');
  await shot(p, 'assistant-05-iphone');
  // This one has a backup on the Mac already: its password is all it needs, with no steps.
  await p.locator('[data-testid=iphone-way-backup]').click();
  await p.locator('[data-testid=iphone-status]', { hasText: 'is ready to read' }).waitFor();
  await p.locator('[data-testid=password-form] input[type=password]').waitFor();
  assert.equal(await p.locator('[data-testid=iphone-how]').count(), 0);
  await shot(p, 'assistant-05-iphone-backup');
  await back.click();
  // Only the contacts: one thing to do at a time, each with its picture.
  const how = (at: number) => p.locator(`[data-testid=iphone-how][data-way=contacts][data-at="${at}"]`);
  await p.locator('[data-testid=iphone-way-contacts]').click();
  const titles: string[] = [];
  for (let at = 1; at <= 6; at++) {
    await how(at).waitFor();
    titles.push(await how(at).locator('h1').innerText());
    assert.equal(await how(at).locator('.aim').count(), 1, `${titles.at(-1)}: one thing to press`);
    assert.equal(await p.locator('[data-testid=contacts-status]').count(), at === 6 ? 1 : 0);
    assert.equal(await next.innerText(), at === 6 ? 'Later' : 'Next');
    if (at < 6) await next.click();
  }
  assert.deepEqual(titles, ['Open Contacts, then tap Lists', 'Hold your finger on All Contacts', 'Tap Export', 'Tap Done', 'Tap AirDrop', 'Tap this Mac']);
  await p.locator('[data-testid=contacts-status]', { hasText: 'Waiting for your contacts' }).waitFor();
  await how(6).getByText('Test Mac', { exact: true }).waitFor(); // as AirDrop shows it
  await shot(p, 'assistant-05-iphone-contacts');
  for (const at of [5, 4, 3, 2, 1]) {
    await back.click();
    await how(at).waitFor();
  }
  await back.click();
  await p.locator('[data-testid=iphone-way-backup]').waitFor();
  assert.equal(await next.innerText(), 'Later');
  await next.click();
  await p.locator('[data-testid=no-contacts]', { hasText: 'highly recommend' }).waitFor();
  assert.equal(await step(), 'iphone', 'still here');
  await p.locator('button[data-action=iphone-contacts]').click();
  await p.locator('[data-testid=no-contacts]').waitFor({ state: 'detached' });
  await how(1).waitFor();
  await back.click();
  await p.locator('[data-testid=iphone-way-contacts]').waitFor();
  await pastIphone(p);
  assert.equal(await step(), 'identity');
});

test('which of these are you: found in this Mac\'s data', async () => {
  assert.equal(await step(), 'identity');
  await until(run.page, 'candidates', (x) => x.identityCandidatesReady && x.identityCandidates.length > 0);
  assert.match(await run.page.locator('.hero h1').innerText(), /Which of these are you\?/);
  const ada = run.page.locator('[data-testid="cand-email:ada@example.com"]');
  await ada.waitFor();
  assert.ok(await ada.locator('input').isChecked());
  // What was unticked and added before the app was quit is as it was left, not as it was found.
  await ada.locator('input').uncheck();
  await run.page.fill('#add-username', 'skyloft');
  await run.page.locator('button[data-action=add-username]').click();
  await run.page.reload();
  await run.page.locator('[data-testid="cand-username:skyloft"]').waitFor();
  assert.equal(await ada.locator('input').isChecked(), false);
  await ada.locator('input').check();
  await run.page.locator('[data-testid="cand-username:skyloft"] input').uncheck();
  await shot(run.page, 'assistant-06-identity');
  await cont();
  assert.equal(await step(), 'ai');
  const id = readJson(path.join(sb.corpus, 'identity.json'));
  assert.deepEqual(id.names, ['Ada Lovelace']);
  assert.ok(id.emails.includes('ada@example.com') && id.emails.includes('ada.lovelace@icloud.example'));
  assert.deepEqual(id.phones, ['+14155550100']);
});

test('AI, asked once: what it\'s for and which agent; Not Now moves on with it off', async () => {
  assert.equal(await step(), 'ai');
  assert.match(await run.page.locator('[data-testid=ai-agreement]').innerText(), /Do It for Me/);
  assert.match(await run.page.locator('button[data-action=assistant-continue]').innerText(), /Turn On AI/);
  await run.page.locator('[data-testid=ai-settings] [data-testid^=ai-provider-]').first().waitFor();
  assert.equal(await run.page.locator('[data-testid^=ai-provider-]').count(), 1, 'one suggested option');
  assert.equal(await run.page.locator('[data-testid=ask-model]').count(), 0, 'model configuration stays out of the first decision');
  await run.page.locator('[data-testid=ai-more]').click();
  assert.equal(await run.page.locator('[data-testid^=ai-provider-]').count(), 5, 'all options are still available');
  await run.page.locator('[data-testid=ai-more]').click();
  await shot(run.page, 'assistant-07-ai');
  // The last page has no card, so this one leaves whole: no empty frame of it stays over the next page's words.
  await run.page.evaluate(() => {
    const w = window as unknown as { cardFrame?: string }; const d = document as unknown as { startViewTransition: (cb: () => void) => { ready: Promise<void> } };
    const real = d.startViewTransition.bind(document);
    d.startViewTransition = (cb) => { const t = real(cb); void t.ready.then(() => { w.cardFrame = getComputedStyle(document.documentElement, '::view-transition-group(sa-card)').backgroundColor; }); return t; };
  });
  await go('button[data-action=ai-not-now]');
  assert.equal(await run.page.evaluate(() => (window as unknown as { cardFrame?: string }).cardFrame), 'rgba(0, 0, 0, 0)');
  assert.equal((await snap(run.page)).settings.aiOn, false);
  assert.equal(await step(), 'done');
  // Back to AI: Not Now agreed to nothing, so the choice is there again.
  await go('button[data-action=assistant-back]');
  assert.equal(await step(), 'ai');
  await run.page.locator('[data-testid=ai-agreement]').waitFor();
  assert.match(await run.page.locator('button[data-action=assistant-continue]').innerText(), /Turn On AI/);
  await go('button[data-action=ai-not-now]');
  assert.equal(await step(), 'done');
});

test('setting up ends with this Mac in the library, and nothing more to go through', async () => {
  const page = run.page.locator('[data-testid=assistant] .page');
  assert.match(await run.page.locator('.hero h1').innerText(), /This Mac is in your library/);
  assert.match(await run.page.locator('.hero p').innerText(), /^Next, a quick tutorial\.$/);
  assert.doesNotMatch(await page.innerText(), /iPhone|accounts/);
  assert.deepEqual(await run.page.locator('.footer-bar button').allInnerTexts(), ['Back', 'Continue']);
  assert.equal((await snap(run.page)).onboarding.done, false, 'not done until it\'s left');
  await shot(run.page, 'assistant-08-done');
  await run.page.locator('button[data-action=assistant-continue]').click();
  await run.page.locator('[data-testid=nav-home][aria-current=page]').waitFor();
  assert.equal((await snap(run.page)).onboarding.done, true);
  // The tutorial's first, and everything else on Home waits for it (tutorial.test.ts goes through it).
  await run.page.locator('[data-testid=tutorial-card]').waitFor();
  assert.equal(await run.page.locator('[data-testid^=suggest-], [data-testid=home-explore]').count(), 0);
  await shot(run.page, 'assistant-08-home-locked');
  await run.page.locator('button[data-action=tutorial-skip]').click();
  await run.page.locator('[data-testid=skip-tutorial]', { hasText: 'highly recommend' }).waitFor();
  await run.page.locator('button[data-action=skip-anyway]').click();
  await run.page.locator('[data-testid=tutorial-card]').waitFor({ state: 'detached' });
});

test('the iPhone and accounts are added in Sources: Home\'s iPhone opens its page there, and an account goes into the queue', async () => {
  const p = run.page;
  await p.locator('[data-testid=nav-home]').click();
  await shot(p, 'assistant-09-home');
  await p.locator('[data-testid=suggest-iphone_backup], [data-testid=try-iphone][data-done=no]').first().click();
  await p.locator('[data-testid=detail][data-source=iphone_backup]').waitFor();
  assert.equal(await p.locator('[data-testid=app]').getAttribute('data-mode'), 'main');
  await openSources(p, 'more');
  await until(p, 'apps found', (x) => (x.discovery?.found.length ?? 0) >= 10, 30_000);
  await p.locator('[data-testid=add-more] [data-testid=row-spotify] button[data-action=add]').click();
  await until(p, 'queued', (x) => !!find(x, 'spotify').queued && !find(x, 'spotify').later);
  await openSources(p, 'progress');
  await p.locator('[data-testid=in-progress] [data-testid=row-spotify]').waitFor();
  assert.equal(await p.locator('[data-testid=in-progress] [data-testid=row-discord]').count(), 0, 'only what you added');
});

test('opened again, it\'s setting up from the first page, from the toolbar and the menu alike, and can be closed', async () => {
  const p = run.page;
  const labels = () => p.locator('[data-testid=steps-bar] .sb-label').allInnerTexts();
  await p.locator('button[data-testid=open-assistant]').click();
  await p.locator('[data-testid=app][data-mode=assistant]').waitFor();
  assert.equal(await step(), 'welcome');
  assert.deepEqual(await labels(), ['Welcome', 'Access', 'iPhone', 'You', 'AI', 'Ready']);
  await p.locator('button[data-action=assistant-exit]', { hasText: 'Close' }).click();
  await p.locator('[data-testid=app][data-mode=main]').waitFor();
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('show-assistant'));
  await p.locator('[data-testid=app][data-mode=assistant]').waitFor();
  assert.equal(await step(), 'welcome');
  assert.deepEqual(await labels(), ['Welcome', 'Access', 'iPhone', 'You', 'AI', 'Ready']);
  await pastWelcome(p);
  await p.waitForFunction(() => document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') === 'access');
  assert.deepEqual(run.errors, []);
});

test('opened again, a restart (as Full Disk Access\'s Quit & Reopen does) comes back to it, on the same page', async () => {
  assert.equal((await snap(run.page)).onboarding.open, true);
  await run.close();
  run = await launch(env, { assistant: true });
  await run.page.locator('[data-testid=app][data-mode=assistant]').waitFor();
  assert.equal(await step(), 'access');
});

test('once it\'s left, after a restart the main window comes first', async () => {
  await run.page.locator('button[data-action=assistant-exit]').click();
  await run.page.locator('[data-testid=app][data-mode=main]').waitFor();
  await run.close();
  run = await launch(env, { assistant: true });
  await run.page.locator('[data-testid=app][data-mode=main]').waitFor();
  const s = await until(run.page, 'probe', (x) => !!x.probeTime);
  assert.equal(s.onboarding.done, true);
  assert.ok(!s.onboarding.open, 'left: not opened again');
  assert.ok(find(s, 'spotify').queued, 'what was added stays added');
});
