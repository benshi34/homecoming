// Paths through the app that used to dead-end or quietly undo a choice (the UX audit of October 2026): leaving the
// Setup Assistant part-way and coming back, the iPhone and accounts waiting to be added, an identity typed but not
// added, an export already in Downloads, a service that isn't listed added from Add More, the same service added twice, and sources waiting
// on Full Disk Access, and one skipped: put away, and included again from Add More's catalog.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright-core';
import { act, find, launch, leftSetup, readJson, skipTutorial, type Running, type Sandbox, sandbox, sandboxEnv, selectSource, snap, until, openSources } from './harness.ts';
import { inQueue, navOf } from '../../src/shared/lists.ts';

let sb: Sandbox;
let env: Record<string, string>;
let run: Running | null = null;

const stateFile = () => path.join(env.UMP_USER_DATA, 'state.json');
// Starts the app with the Setup Assistant on a page, or in the main window (onboarding done).
async function start(onboarding: Record<string, unknown>) {
  await run?.close();
  fs.mkdirSync(env.UMP_USER_DATA, { recursive: true });
  const st = fs.existsSync(stateFile()) ? readJson(stateFile()) : { version: 1 };
  fs.writeFileSync(stateFile(), JSON.stringify({ ...st, onboarding }));
  run = await launch(env, { assistant: true });
  await until(run.page, 'probe', (x) => !!x.probeTime);
  return run.page;
}
const step = () => run!.page.locator('[data-testid=assistant]').getAttribute('data-step');

before(() => {
  sb = sandbox();
  fs.chmodSync(path.join(sb.home, 'Library/Messages'), 0); // no Full Disk Access
  env = sandboxEnv(sb);
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

test('the Setup Assistant can\'t be left the first time: a restart comes back to it', async () => {
  const p = await start({ done: false, step: 'ai' });
  assert.equal(await step(), 'ai');
  assert.equal(await p.locator('button[data-action=assistant-exit]').count(), 0);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(400);
  assert.equal(await step(), 'ai');
  await run!.close();
  run = await launch(env, { assistant: true });
  await run.page.locator('[data-testid=app][data-mode=assistant]').waitFor({ timeout: 30_000 });
  assert.equal(await step(), 'ai');
});

test('a page still moving: pressing again is there at once and counts, and a double click is one press', async () => {
  const p = await start({ done: false, step: 'identity' });
  const back = (await p.locator('button[data-action=assistant-back]').boundingBox())!;
  const press = async () => {
    await p.mouse.move(back.x + back.width / 2, back.y + back.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(50);
    await p.mouse.up();
  };
  await press();
  await p.waitForFunction(() => document.documentElement.dataset.nav === 'unstep'); // it moves, off screen too
  await p.waitForTimeout(400);
  await press();
  // Library is the page before while its checks are pending, Access once they pass.
  await p.locator(':is([data-step=access], [data-step=library])[data-testid=assistant]').waitFor();
  await p.waitForFunction(() => !document.documentElement.dataset.nav);
  await p.waitForTimeout(300); // and no further
  assert.match((await step())!, /^(access|library)$/);
  assert.deepEqual(run!.errors, []);
  // Something new is read while the button's held, and the page moves under it: that press counts too.
  await start({ done: false, step: 'ai' });
  const s = await snap(run!.page);
  await run!.page.waitForFunction(() => !document.documentElement.dataset.nav);
  await run!.page.mouse.move(back.x + back.width / 2, back.y + back.height / 2);
  await run!.page.mouse.down();
  await run!.app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].webContents.send('snapshot', x), { ...s, sources: [...s.sources].reverse() });
  await run!.page.waitForFunction(() => document.documentElement.dataset.nav === 'none');
  await run!.page.mouse.up();
  await run!.page.locator('[data-testid=assistant][data-step=identity]').waitFor();
  await start({ done: false, step: 'ai' });
  await run!.page.mouse.dblclick(back.x + back.width / 2, back.y + back.height / 2, { delay: 30 });
  await run!.page.locator('[data-testid=assistant][data-step=identity]').waitFor();
  await run!.page.waitForTimeout(1200);
  assert.equal(await step(), 'identity');
});

test('left part-way, when that could be done: Home offers to carry on, after a restart too', async () => {
  // Left on a page that's always there. Library isn't: it's shown only while its checks are pending or failing, and
  // a saved Library step resumes at the next page once they pass (progress.test.ts), which may be by the restart.
  const p = await start({ done: false, step: 'ai' });
  assert.equal(await step(), 'ai');
  await leftSetup(p);
  await p.locator('[data-testid=app][data-mode=main]').waitFor();
  const s = await snap(p);
  assert.equal(s.onboarding.done, false, 'skipping isn\'t finishing');
  assert.ok(s.onboarding.skippedAt);
  await p.locator('button[data-action=continue-assistant]').waitFor();
  await run!.close();
  run = await launch(env, { assistant: true });
  await run.page.locator('[data-testid=app][data-mode=main]').waitFor({ timeout: 30_000 });
  await run.page.locator('button[data-action=continue-assistant]').click();
  await run.page.locator('[data-testid=app][data-mode=assistant]').waitFor();
  assert.equal(await step(), 'ai', 'back where it was left');
  assert.equal(await run.page.locator('button[data-action=assistant-exit]').innerText(), 'Close');
  // Counted by the timeline's steps: AI is the last one before Ready, with or without Library.
  const [n, of] = (await run.page.locator('[data-testid=step-count]').innerText()).match(/^(\d+) of (\d+)$/)!.slice(1).map(Number);
  assert.equal(n, of - 1, 'counted by the timeline\'s steps');
});

test('setting up ends in Homecoming; the iPhone and accounts wait, uncounted, in Add More', async () => {
  const p = await start({ done: false, step: 'done' });
  assert.equal(await step(), 'done');
  await p.locator('button[data-action=assistant-continue]', { hasText: 'Open Homecoming' }).click();
  await p.locator('[data-testid=nav-home][aria-current=page]').waitFor();
  const s = await until(p, 'not added yet', (x) => x.onboarding.done && !!find(x, 'google_takeout').later);
  assert.ok(find(s, 'spotify').later && find(s, 'instagram').later);
  assert.ok(!find(s, 'iphone_backup').later && find(s, 'iphone_backup').blockedBy === 'fda', 'waiting on Full Disk Access (off here) is said as that');
  // Add More offers them, with your accounts, to add when you like; nothing counts them meanwhile.
  await openSources(p, 'more');
  await p.locator('[data-group="Your accounts"] [data-testid=row-google_takeout]').waitFor();
  assert.ok(!['google_takeout', 'spotify', 'instagram'].some((id) => inQueue(find(s, id))), 'not in your queue: In Progress counts none of them');
  assert.equal(s.summary.todo, s.sources.filter((v) => v.group !== 'setup' && v.section === 'todo' && !v.blockedBy && !v.optional && !v.later).length);
  await skipTutorial(p);
  // Home: a way in to them (Add Your iPhone in Things to Try, or Add Sources… while nothing's in yet), in Sources.
  await p.locator('[data-testid=nav-home]').click();
  await p.locator('[data-testid=home-start] button[data-action=home-add], [data-testid=try-iphone][data-done=no]').first().click();
  await p.locator('[data-testid=add-more]:visible, [data-testid=detail][data-source=iphone_backup]:visible').first().waitFor();
  assert.equal(await p.locator('[data-testid=app]').getAttribute('data-mode'), 'main');
});

test('left on a page that\'s gone (accounts, an export): it comes back to the end, not the start, and once done, from the start', async () => {
  for (const step of ['accounts', 'export:discord']) {
    const p = await start({ done: false, step, chosen: ['discord'] });
    await p.locator('[data-testid=assistant][data-step=done]').waitFor();
  }
  const p = await start({ done: true, step: 'keep', chosen: ['discord'], open: true });
  await p.locator('[data-testid=assistant][data-step=welcome]').waitFor();
  assert.ok(inQueue(find(await snap(p), 'discord')) && !inQueue(find(await snap(p), 'google_photos_drive')), 'an account picked then is still in the queue');
});

test('Full Disk Access is needed to go on: System Settings opens, with Homecoming to drag in, and it goes on by itself once it\'s on', async () => {
  const p = await start({ done: false, step: 'access' });
  await until(p, 'Full Disk Access checked', (x) => find(x, 'fda').section === 'todo');
  const cont = p.locator('button[data-action=assistant-continue]');
  const open = p.locator('[data-testid=fda-status] button[data-action=open-fda-settings]'); // the only way on, in the card
  await open.waitFor();
  assert.ok(await cont.isDisabled());
  assert.doesNotMatch(await p.locator('[data-testid=assistant]').innerText(), /later|without it/i);
  const log = () => (fs.existsSync(env.UMP_EXTERNAL_LOG) ? fs.readFileSync(env.UMP_EXTERNAL_LOG, 'utf8') : '');
  const drags = () => log().split('\n').filter((l) => /^drag (Homecoming|Electron)\.app$/.test(l)).length; // (Electron: run from the source)
  const logged = async (n: number) => { for (let i = 0; i < 40 && drags() < n; i++) await p.waitForTimeout(100); return drags(); };
  const drag = (at: Page, id: string) => at.locator(`[data-testid=${id}]`).dispatchEvent('dragstart');
  await drag(p, 'fda-drag');
  assert.equal(await logged(1), 1, 'the app itself is what\'s dragged');
  assert.ok(await run!.app.evaluate(({ app, nativeImage }) => !nativeImage.createFromPath(`${app.getAppPath()}/data/appIcon.png`).isEmpty()), 'with a picture to drag');
  // It passes over its own window without being taken for an export to add.
  await p.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['x'], 'Homecoming.app'));
    document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true }));
  });
  assert.equal(await p.locator('.dropping').count(), 0);
  const panel = run!.app.waitForEvent('window');
  await open.click();
  const under = await panel;
  await under.locator('[data-testid=fda-panel]', { hasText: 'Drag Homecoming into the list' }).waitFor();
  assert.match(log(), /Privacy_AllFiles/);
  await drag(under, 'fda-panel');
  assert.equal(await logged(2), 2);
  // On: seen without being asked, and the panel is gone.
  fs.chmodSync(path.join(sb.home, 'Library/Messages'), 0o755);
  try {
    await p.locator('[data-testid=fda-status]', { hasText: 'Full Disk Access is on' }).waitFor({ timeout: 20_000 });
    assert.ok(await cont.isEnabled());
    assert.equal(run!.app.windows().length, 1);
  } finally {
    fs.chmodSync(path.join(sb.home, 'Library/Messages'), 0);
  }
  assert.deepEqual(run!.errors, []);
});

test('identity: a name and an email typed but not added still count', async () => {
  const p = await start({ done: false, step: 'identity' });
  await until(p, 'candidates looked for', (x) => x.identityCandidatesReady);
  await p.locator('#add-name').fill('Grace Hopper');
  await p.locator('#add-email').fill('grace@example.com');
  await p.locator('button[data-action=assistant-continue]').click();
  await p.waitForFunction(() => document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') !== 'identity', null, { timeout: 15_000 });
  const id = readJson(path.join(sb.corpus, 'identity.json'));
  assert.ok(id.names.includes('Grace Hopper'));
  assert.ok(id.emails.includes('grace@example.com'));
});

test('an export with its download in Downloads already: Import it, on its page', async () => {
  const p = await start({ done: true, chosen: ['discord'] });
  await selectSource(p, 'discord');
  fs.copyFileSync(sb.exports.discord, path.join(sb.downloads, 'package.zip'));
  await until(p, 'found', (x) => find(x, 'discord').status.startsWith('Found'), 30_000);
  const imp = p.locator('[data-testid=detail] button[data-action=import-found]').first();
  await imp.waitFor();
  await imp.click();
  await until(p, 'imported', (x) => find(x, 'discord').section === 'done' && !x.jobs.length, 90_000);
});

test('main window: a service added from Sources goes into your queue, and you stay; the same one twice is the one there is', async () => {
  const p = await start({ done: true, moreDone: true });
  await openSources(p, 'more');
  // Searched for and not listed: added by that name, from the search.
  await p.locator('[data-testid=hub-search]').fill('Quillfeather');
  await p.locator('button[data-action=hub-add-named]').click();
  assert.equal(await p.locator('#svc-name').inputValue(), 'Quillfeather');
  await p.locator('[data-testid=add-service] button[data-action=add-service]').click();
  const s = await until(p, 'added', (x) => x.services.some((e) => e.name === 'Quillfeather'));
  const id = s.services.find((e) => e.name === 'Quillfeather')!.id;
  await until(p, 'in your queue', (x) => !!find(x, id).queued);
  await p.locator('[data-testid=toasts]', { hasText: 'Quillfeather added to In Progress' }).waitFor({ timeout: 5_000 });
  assert.equal(await p.locator('[data-testid=detail]').count(), 0, 'no page opens: you stay on Add More');
  await p.locator('[data-testid=hub-search]').waitFor();
  // Spotify is built in: adding it by name queues that one, and nothing is added.
  await p.locator('[data-testid=hub-search]').fill('');
  await p.locator('button[data-action=hub-add-other]').click();
  await p.locator('#svc-name').fill('Spotify');
  await p.locator('[data-testid=add-service] button[data-action=add-service]').click();
  await p.locator('[data-testid=toasts]', { hasText: 'Spotify is already in the app.' }).waitFor({ timeout: 5_000 });
  const t = await until(p, 'spotify queued', (x) => !!find(x, 'spotify').queued);
  assert.ok(!t.services.some((e) => e.name === 'Spotify'));
  assert.equal(await p.locator('[data-testid=detail]').count(), 0);
});

test('asking for an export, and its coming home, are celebrated, and never in the way', async () => {
  const p = run!.page;
  await openSources(p, 'more');
  await act(p, 'x', 'mark-requested');
  const asked = p.locator('[data-testid=celebration][data-kind=asked]');
  await asked.waitFor({ timeout: 5000 });
  assert.match(await asked.innerText(), /X \(Twitter\) requested[\s\S]*on the way/);
  await p.locator('[data-testid=nav-home]').click({ timeout: 2000 }); // clicks go through it
  await asked.waitFor({ state: 'detached', timeout: 6000 });
  fs.copyFileSync(sb.exports.x, path.join(sb.downloads, path.basename(sb.exports.x)));
  const home = p.locator('[data-testid=celebration][data-kind=home]');
  await home.waitFor({ timeout: 90_000 });
  assert.match(await home.innerText(), /X \(Twitter\) is home[\s\S]*sources collected/);
  await home.waitFor({ state: 'detached', timeout: 6000 });
});

test('In Progress: a source that waits on Full Disk Access has the way to turn it on as its next step; the check itself is only in Setup Checks', async () => {
  const p = run!.page;
  await openSources(p, 'progress');
  const row = p.locator('[data-testid=in-progress] [data-testid=row-imessage]');
  await row.locator('.grow-title').click();
  await p.locator('[data-testid=detail][data-source=imessage] button[data-action=open-fda-settings]').waitFor();
  await p.click('[data-testid=sources-back]');
  await row.locator('[data-testid=check-step] button[data-action=open-fda-settings]').waitFor(); // In Progress shown again (kept meanwhile, out of sight)
  assert.equal(await row.locator('[data-testid=needs-dot]').count(), 0, 'not counted as needing you: it waits on one thing');
  assert.equal(await p.locator('[data-testid=in-progress] [data-testid=row-fda]').count(), 0, 'the check is in Setup Checks, not here as well');
  // Its page in Setup Checks opens over the list, as a source's does; Back, or the sidebar, returns to the list.
  await p.locator('[data-testid=nav-setup]').click();
  const checks = p.locator('[data-testid=setup-checks]');
  assert.match(await checks.locator('[data-group="To do"] [data-testid=row-fda]').innerText(), /Unlocks [\s\S]*Messages/);
  await checks.locator('[data-testid=row-fda] button[data-action=open-fda-settings]').waitFor();
  const fda = p.locator('[data-testid=detail][data-source=fda]');
  for (const back of ['sources-back', 'nav-setup']) {
    await checks.locator('[data-testid=row-fda] .grow-title').click();
    await fda.waitFor();
    await p.locator(`[data-testid=${back}]`).click();
    await fda.waitFor({ state: 'detached' });
    assert.ok(await checks.isVisible());
  }
  // What's set is folded under what's left, saying how many; it opens, and folds away again. The large title is the
  // page's; the toolbar's comes in once it's scrolled past.
  const set = checks.locator('[data-group="All set"]');
  const rows = (await snap(p)).sources.filter((v) => v.group === 'setup' && (v.section === 'done' || v.section === 'unavailable') && v.id !== 'identity').length;
  if (rows) {
    assert.equal(await set.getAttribute('data-open'), 'false');
    assert.equal(await set.locator('[data-testid^=row-]').count(), 0);
    assert.match(await set.innerText(), /^\d+ all set/);
    await set.locator('[data-testid=all-set]').click();
    await set.locator('[data-testid^=row-]').first().waitFor();
    await set.locator('[data-testid=all-set-hide]').click();
    await set.locator('[data-testid=all-set]').waitFor();
  }
  assert.equal(await checks.locator('.large-title h2').innerText(), 'Setup Checks');
  await p.locator('[data-testid=setup] .bar-title.faded').waitFor({ state: 'attached' }); // (folding it away scrolls back up, a frame later)
  assert.deepEqual(run!.errors, []);
});

test('skipped: back to the list, the toast says where it went; Add More\'s catalog has it, and this Mac\'s, to add again', async () => {
  const p = await start({ done: true, moreDone: true });
  await openSources(p, find(await snap(p), 'reddit').queued || navOf(find(await snap(p), 'reddit')) === 'progress' ? 'progress' : 'more');
  await p.locator('[data-testid=row-reddit]').click();
  await p.locator('[data-testid=detail][data-source=reddit] button[data-action=skip]').click();
  await p.locator('[data-testid=skip-form] button', { hasText: 'I don\'t use Reddit' }).click();
  await until(p, 'skipped', (x) => find(x, 'reddit').section === 'unavailable');
  await p.locator('[data-testid=toasts]', { hasText: 'Reddit is skipped. Add More still has it, with every other source, if you want it back.' }).waitFor({ timeout: 5_000 });
  await p.locator('[data-testid=detail][data-source=reddit]').waitFor({ state: 'detached', timeout: 5_000 });
  assert.equal(await p.locator('[data-testid=row-reddit]').count(), 0, 'its page closed, and it\'s not among what\'s to add');
  // In Add More's catalog, with this Mac's sources (Messages, waiting on Full Disk Access) among the rest.
  await openSources(p, 'more');
  await p.locator('[data-testid=hub-search]').fill('Messages');
  await p.locator('[data-testid=hub-imessage]').waitFor({ timeout: 10_000 });
  await p.locator('[data-testid=hub-search]').fill('Reddit');
  // Add: included again, into your queue; its row says so, and In Progress has it.
  await p.locator('[data-testid=hub-reddit] button[data-action=hub-add]').click();
  await until(p, 'included again, queued', (x) => find(x, 'reddit').section === 'todo' && !!find(x, 'reddit').queued);
  await p.locator('[data-testid=hub-reddit] [data-testid=in-queue]').waitFor({ timeout: 10_000 });
  assert.equal(await p.locator('[data-testid=detail]').count(), 0);
  await p.locator('[data-testid=hub-search]').fill('');
  await openSources(p, 'progress');
  await p.locator('[data-testid=in-progress] [data-testid=row-reddit]').waitFor({ timeout: 10_000 });
  // Back on Add More later: its page doesn't open again by itself.
  await openSources(p, 'more');
  assert.equal(await p.locator('[data-testid=detail]').count(), 0);
  assert.deepEqual(run!.errors, []);
});
