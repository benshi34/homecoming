// Paths through the app that used to dead-end or quietly undo a choice (the UX audit of October 2026): leaving the
// Setup Assistant part-way and coming back, the iPhone and accounts left for later and offered again, adding a
// service that isn't listed, an identity typed but not added, an
// export already in Downloads, a service added from the Overview, the same service added twice, and sources waiting
// on Full Disk Access, and one skipped: put away in All Sources, and included again from there.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { act, find, launch, readJson, type Running, type Sandbox, sandbox, sandboxEnv, snap, until } from './harness.ts';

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

test('leaving the Setup Assistant part-way: the Overview offers to carry on, after a restart too', async () => {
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

test('setting up ends with Start Exploring; the iPhone and accounts wait, uncounted, offered by the Overview and the toolbar', async () => {
  const p = await start({ done: false, step: 'done' });
  assert.equal(await step(), 'done');
  await p.locator('button[data-action=assistant-continue]', { hasText: 'Start Exploring' }).click();
  await p.locator('[data-testid=nav-explore][aria-current=page]').waitFor();
  const s = await until(p, 'not added yet', (x) => x.onboarding.done && !!find(x, 'google_takeout').later);
  assert.ok(find(s, 'spotify').later && find(s, 'instagram').later);
  assert.ok(!find(s, 'iphone_backup').later && find(s, 'iphone_backup').blockedBy === 'fda', 'waiting on Full Disk Access (off here) is said as that');
  // To Do lists them apart, and doesn't count them.
  await p.locator('[data-testid=nav-todo]').click();
  await p.locator('[data-testid=app]', { hasText: 'Not added yet' }).waitFor();
  assert.equal(s.summary.todo, s.sources.filter((v) => v.group !== 'setup' && v.section === 'todo' && !v.blockedBy && !v.optional && !v.later).length);
  // The Overview: one way in to them, not Ask for Everything as well.
  await p.locator('[data-testid=nav-overview]').click();
  const add = p.locator('[data-testid=add-more] button[data-action=add-more]');
  assert.equal(await add.innerText(), 'Add Them…', 'not started yet');
  assert.equal(await p.locator('[data-testid=ask-everything]').count(), 0);
  assert.doesNotMatch(await p.locator('[data-testid=ov-line]').innerText(), /to start/);
  // The toolbar's Setup Assistant opens what's left, not setting up again.
  await p.locator('button[data-testid=open-assistant]').click();
  await p.locator('[data-testid=assistant][data-step=iphone]').waitFor();
  assert.match(await p.locator('[data-testid=step-count]').innerText(), /^1 of \d+$/);
  await p.locator('button[data-action=assistant-later]').click();
  await p.locator('[data-testid=app][data-mode=main]').waitFor();
  const o = (await snap(p)).onboarding;
  assert.deepEqual([o.done, o.step, !!o.skippedAt, !!o.moreDone], [true, 'iphone', false, false], 'left for later: not skipped, and offered again');
  assert.equal(await add.innerText(), 'Carry On…');
  await add.click();
  await p.locator('[data-testid=assistant][data-step=iphone]').waitFor();
});

test('Full Disk Access not on: going on is allowed, and said plainly', async () => {
  const p = await start({ done: false, step: 'access' });
  await until(p, 'Full Disk Access checked', (x) => find(x, 'fda').section === 'todo');
  const cont = p.locator('button[data-action=assistant-continue]', { hasText: 'Without' });
  await cont.waitFor();
  assert.equal(await cont.innerText(), 'Continue Without It');
  assert.ok(!(await cont.getAttribute('class'))?.includes('primary'), 'the blue button is the one that turns it on');
  assert.match(await p.locator('[data-testid=assistant] .page').innerText(), /wait in To Do until it's on/);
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

test('main window: a service added from All Sources opens; the same one twice is the one there is', async () => {
  const p = await start({ done: true, moreDone: true });
  await p.locator('[data-testid=nav-hub]').click();
  await p.locator('button[data-action=hub-add-source]').click();
  await p.locator('#svc-name').fill('Quillfeather');
  await p.locator('[data-testid=add-service] button[data-action=add-service]').click();
  const s = await until(p, 'added', (x) => x.services.some((e) => e.name === 'Quillfeather'));
  const id = s.services.find((e) => e.name === 'Quillfeather')!.id;
  await p.locator(`[data-testid=detail][data-source=${id}]`).waitFor({ timeout: 10_000 });
  // Spotify is built in: adding it by name opens that one, and nothing is added.
  await p.locator('[data-testid=nav-hub]').click();
  await p.locator('button[data-action=hub-add-source]').click();
  await p.locator('#svc-name').fill('Spotify');
  await p.locator('[data-testid=add-service] button[data-action=add-service]').click();
  await p.locator('[data-testid=detail][data-source=spotify]').waitFor({ timeout: 10_000 });
  assert.ok(!(await snap(p)).services.some((e) => e.name === 'Spotify'));
});

test('asking for an export, and its coming home, are celebrated, and never in the way', async () => {
  const p = run!.page;
  await p.locator('[data-testid=nav-todo]').click();
  await act(p, 'x', 'mark-requested');
  const asked = p.locator('[data-testid=celebration][data-kind=asked]');
  await asked.waitFor({ timeout: 5000 });
  assert.match(await asked.innerText(), /X \(Twitter\) requested[\s\S]*on the way/);
  await p.locator('[data-testid=nav-overview]').click({ timeout: 2000 }); // clicks go through it
  await asked.waitFor({ state: 'detached', timeout: 6000 });
  fs.copyFileSync(sb.exports.x, path.join(sb.downloads, path.basename(sb.exports.x)));
  const home = p.locator('[data-testid=celebration][data-kind=home]');
  await home.waitFor({ timeout: 90_000 });
  assert.match(await home.innerText(), /X \(Twitter\) is home[\s\S]*sources collected/);
  await home.waitFor({ state: 'detached', timeout: 6000 });
});

test('To Do lists what waits on Full Disk Access, with the way to turn it on, and the check first, as needing you now', async () => {
  const p = run!.page;
  await p.locator('[data-testid=nav-todo]').click();
  const group = p.locator('[data-group="Waiting on Full Disk Access"]');
  await group.locator('[data-testid=row-imessage]').click();
  await p.locator('[data-testid=detail][data-source=imessage] button[data-action=open-fda-settings]').waitFor();
  assert.equal(await group.locator('[data-testid=needs-dot]').count(), 0, 'not counted as needing you: it waits on one thing');
  const now = p.locator('[data-group="Needs you now"]');
  assert.match(await now.locator('[data-testid=row-fda]').innerText(), /Setup Checks · [\s\S]*Unlocks/, 'the check that unlocks it, saying where it lives');
  assert.equal(await now.locator('[data-testid=row-imessage]').count(), 0);
  assert.deepEqual(run!.errors, []);
});

test('skipped: the list goes on, the toast says where it went; All Sources has it, and this Mac\'s, to include again', async () => {
  const p = await start({ done: true, moreDone: true });
  await p.locator('[data-testid=nav-todo]').click();
  await p.locator('[data-testid=row-reddit]').click();
  await p.locator('[data-testid=detail][data-source=reddit] button[data-action=skip]').click();
  await p.locator('[data-testid=skip-form] button', { hasText: 'I don\'t use Reddit' }).click();
  await until(p, 'skipped', (x) => find(x, 'reddit').section === 'unavailable');
  await p.locator('[data-testid=toasts]', { hasText: 'Reddit is skipped. It\'s in All Sources if you want it back.' }).waitFor({ timeout: 5_000 });
  await p.waitForTimeout(500);
  assert.equal(await p.locator('[data-testid=hub]').count(), 0, 'not followed into All Sources');
  assert.equal(await p.locator('[data-testid=row-reddit]').count(), 0, 'and not in To Do');
  // In All Sources, under its kind, with this Mac's sources (Messages, waiting on Full Disk Access) among the rest.
  await p.locator('[data-testid=nav-hub]').click();
  await p.locator('[data-testid=hub-search]').fill('Messages');
  await p.locator('[data-testid=hub-imessage]').waitFor({ timeout: 10_000 });
  await p.locator('[data-testid=hub-search]').fill('Reddit');
  await p.locator('[data-testid=hub-reddit]').click();
  const sheet = p.locator('[data-testid=source-sheet]');
  await sheet.locator('[data-testid=detail][data-source=reddit] button[data-action=unskip]').click();
  await until(p, 'included again', (x) => find(x, 'reddit').section === 'todo');
  await p.locator('[data-testid=detail][data-source=reddit]').waitFor({ timeout: 10_000 });
  await sheet.waitFor({ state: 'detached', timeout: 5_000 });
  assert.equal(await p.locator('[data-testid=row-reddit]').count(), 1, 'shown where it lives now: To Do');
  // Back to All Sources: its page doesn't open again by itself.
  await p.locator('[data-testid=nav-hub]').click();
  await p.locator('[data-testid=hub]').waitFor();
  assert.equal(await sheet.count(), 0);
  assert.deepEqual(run!.errors, []);
});
