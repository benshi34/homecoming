// Paths through the app that used to dead-end or quietly undo a choice (the UX audit of October 2026): leaving the
// Setup Assistant part-way and coming back, the iPhone and accounts left for later and offered again, adding a
// service that isn't listed, an identity typed but not added, an
// export already in Downloads, a service added from Add More, the same service added twice, and sources waiting
// on Full Disk Access, and one skipped: put away, and included again from Add More's catalog.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { act, find, launch, readJson, type Running, type Sandbox, sandbox, sandboxEnv, snap, until, openSources } from './harness.ts';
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

test('leaving the Setup Assistant part-way: Home offers to carry on, after a restart too', async () => {
  // Left on a page that's always there. Library isn't: it's shown only while its checks are pending or failing, and
  // a saved Library step resumes at the next page once they pass (progress.test.ts), which may be by the restart.
  const p = await start({ done: false, step: 'ai' });
  assert.equal(await step(), 'ai');
  await p.locator('button[data-action=assistant-exit]').click();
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
  // Counted by the timeline's steps: AI is the last one before Done, with or without Library.
  const [n, of] = (await run.page.locator('[data-testid=step-count]').innerText()).match(/^(\d+) of (\d+)$/)!.slice(1).map(Number);
  assert.equal(n, of - 1, 'counted by the timeline\'s steps');
});

test('setting up ends with Start Exploring; the iPhone and accounts wait, uncounted, offered by Home and the toolbar', async () => {
  const p = await start({ done: false, step: 'done' });
  assert.equal(await step(), 'done');
  await p.locator('button[data-action=assistant-continue]', { hasText: 'Start Exploring' }).click();
  await p.locator('[data-testid=nav-explore][aria-current=page]').waitFor();
  const s = await until(p, 'not added yet', (x) => x.onboarding.done && !!find(x, 'google_takeout').later);
  assert.ok(find(s, 'spotify').later && find(s, 'instagram').later);
  assert.ok(!find(s, 'iphone_backup').later && find(s, 'iphone_backup').blockedBy === 'fda', 'waiting on Full Disk Access (off here) is said as that');
  // Add More offers them, with your accounts, to add when you like; nothing counts them meanwhile.
  await openSources(p, 'more');
  await p.locator('[data-group="Your accounts"] [data-testid=row-google_takeout]').waitFor();
  assert.ok(!['google_takeout', 'spotify', 'instagram'].some((id) => inQueue(find(s, id))), 'not in your queue: In Progress counts none of them');
  assert.equal(s.summary.todo, s.sources.filter((v) => v.group !== 'setup' && v.section === 'todo' && !v.blockedBy && !v.optional && !v.later).length);
  // Home: a way in to them (Add Your iPhone in Things to Try, or Add Sources… while nothing's in yet).
  await p.locator('[data-testid=nav-home]').click();
  const add = p.locator('[data-testid=home-start] button[data-action=home-add], [data-testid=try-iphone][data-done=no]').first();
  await add.waitFor();
  // The toolbar's Setup Assistant opens what's left, not setting up again.
  await p.locator('button[data-testid=open-assistant]').click();
  await p.locator('[data-testid=assistant][data-step=iphone]').waitFor();
  assert.match(await p.locator('[data-testid=step-count]').innerText(), /^1 of \d+$/);
  await p.locator('button[data-action=assistant-later]').click();
  await p.locator('[data-testid=app][data-mode=main]').waitFor();
  const o = (await snap(p)).onboarding;
  assert.deepEqual([o.done, o.step, !!o.skippedAt, !!o.moreDone], [true, 'iphone', false, false], 'left for later: not skipped, and offered again');
  await add.click(); // carries on where it was left
  await p.locator('[data-testid=assistant][data-step=iphone]').waitFor();
});

test('Full Disk Access not on: going on is allowed, and said plainly', async () => {
  const p = await start({ done: false, step: 'access' });
  await until(p, 'Full Disk Access checked', (x) => find(x, 'fda').section === 'todo');
  const cont = p.locator('button[data-action=assistant-continue]', { hasText: 'Without' });
  await cont.waitFor();
  assert.equal(await cont.innerText(), 'Continue Without It');
  assert.ok(!(await cont.getAttribute('class'))?.includes('primary'), 'the blue button is the one that turns it on');
  assert.match(await p.locator('[data-testid=assistant] .page').innerText(), /wait in Sources' In Progress until it's on/);
});

test('Accounts: one that isn\'t listed is added by name, from what you searched for', async () => {
  const p = await start({ done: false, step: 'accounts' });
  await p.locator('button[data-action=browse-all-services]').click();
  await p.locator('[data-testid=hub-search]').fill('Zorblet Stories');
  await p.locator('button[data-action=hub-add-named]').click();
  const sheet = p.locator('[data-testid=add-service]');
  assert.equal(await sheet.locator('#svc-name').inputValue(), 'Zorblet Stories', 'the name starts as what you searched for');
  await sheet.locator('button[data-action=add-service]').click();
  const s = await until(p, 'added', (x) => x.services.some((e) => e.name === 'Zorblet Stories'));
  const id = s.services.find((e) => e.name === 'Zorblet Stories')!.id;
  await p.locator(`[data-testid=accounts] [data-testid=account-${id}]`).waitFor();
  const listed = await p.locator('[data-testid=accounts] [data-testid^=account-]').count();
  assert.equal(await p.locator('button[data-action=assistant-continue]').innerText(), `Continue with ${listed}`, 'counts what\'s listed');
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

test('an export page with its download in Downloads already: Import it, right there', async () => {
  const p = await start({ done: false, step: 'export:discord', chosen: ['discord'] });
  assert.equal(await step(), 'export:discord');
  fs.copyFileSync(sb.exports.discord, path.join(sb.downloads, 'package.zip'));
  await until(p, 'found', (x) => find(x, 'discord').status.startsWith('Found'), 30_000);
  const imp = p.locator('[data-testid=export-actions] button[data-action=import-found]');
  await imp.waitFor();
  // Nothing to request: the download is here. The footer only moves on, and isn't the blue button.
  const cont = p.locator('button[data-action=assistant-continue]');
  assert.equal(await cont.innerText(), 'Continue');
  assert.ok(!(await cont.getAttribute('class'))?.includes('primary'));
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
