// What clicking through the app as a new person found (2026-12-21): setting up, then every page with nothing in the
// library, then downloads that don't work. A made-up Mac, nobody's identity saved, nothing read.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { act, find, launch, leftSetup, openSources, pastIphone, pastWelcome, type Running, type Sandbox, sandbox, sandboxEnv, snap, until } from './harness.ts';

let sb: Sandbox;
let run: Running;
const T = (id: string) => run.page.locator(`[data-testid=${id}]`);
const A = (id: string) => run.page.locator(`[data-action=${id}]`);
const step = () => T('assistant').getAttribute('data-step');
const cont = async () => {
  const was = await step();
  if (was === 'welcome') await pastWelcome(run.page);
  else if (was === 'iphone') await pastIphone(run.page);
  else await A('assistant-continue').click();
  await run.page.waitForFunction((b) => document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') !== b, was);
};
const upTo = async (want: string) => {
  for (let i = 0; i < 12 && (await step()) !== want; i++) await cont();
  assert.equal(await step(), want);
};

before(async () => {
  sb = sandbox();
  run = await launch(sandboxEnv(sb), { assistant: true });
  run.page.setDefaultTimeout(20_000);
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await until(run.page, 'probe', (x) => !!x.probeTime);
});
after(async () => {
  await run?.close().catch(() => {});
  sb?.cleanup();
});

test('who you are: what you typed is there after Back, and what\'s missing is said where it is', async () => {
  const p = run.page;
  await upTo('identity');
  await until(p, 'looked for who you are', (x) => !!x.identityCandidatesReady);
  // Nobody ticked: it says so in sight, and stays.
  const ticked = p.locator('[data-testid=identity-form] input[type=checkbox]:checked');
  await ticked.first().waitFor(); // (a moment after they're found)
  while (await ticked.count()) await ticked.first().click();
  await A('assistant-continue').click();
  await p.locator('.cand-error').waitFor();
  assert.ok(await p.locator('.cand-error').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }), 'in sight');
  assert.equal(await step(), 'identity');
  await p.fill('#add-name', 'Grace Hopper');
  await A('add-name').click();
  await p.fill('#add-email', 'grace@example.com');
  const boxes = () => p.locator('[data-testid=identity-form] .cand-row').evaluateAll((els) => els.map((e) => [e.getAttribute('data-testid'), e.querySelector('input')!.checked]));
  const was = await boxes();
  await A('assistant-back').click();
  await p.waitForFunction(() => document.querySelector('[data-testid=assistant]')?.getAttribute('data-step') !== 'identity');
  await upTo('identity');
  assert.deepEqual(await boxes(), was);
  assert.equal(await p.inputValue('#add-email'), 'grace@example.com', 'typed and not added yet');
  await cont();
  assert.deepEqual((await snap(p)).identity?.emails, ['grace@example.com']);
});

test('who you are, in General: Cancel leaves it as it was, Save saves it', async () => {
  const p = run.page;
  await leftSetup(p);
  await T('nav-general').click();
  const was = (await snap(p)).identity!.names;
  await A('setup-identity-change').click();
  await p.fill('#add-name', 'Another Name');
  await A('add-name').click();
  await A('setup-identity-close').click();
  assert.deepEqual((await snap(p)).identity!.names, was);
  await A('setup-identity-change').click();
  assert.equal(await p.locator('.cand-row', { hasText: 'Another Name' }).count(), 0, 'gone with Cancel');
  await p.fill('#add-name', 'Another Name');
  await A('setup-identity-save').click();
  await until(p, 'saved', (x) => !!x.identity?.names.includes('Another Name'));
  await T('setup-identity-form').waitFor({ state: 'detached' });
});

test('no chats yet: Query a Past You says so, with the way to add some', async () => {
  const p = run.page;
  await T('nav-yourself').click();
  await A('ai-on').click();
  await A('yourself-add').click();
  await T('add-more').waitFor();
});

test('Your People: the same page from Home as from Explore, locked until there are chats, and not ticked as seen', async () => {
  const p = run.page;
  await T('nav-explore').click();
  await T('explore-card-people').click();
  await T('explore-locked').waitFor();
  await p.keyboard.press('Escape');
  await T('explore-card-people').waitFor();
  assert.ok(!((await snap(p)).settings.tried ?? []).includes('people'));
});

test('In Progress with nothing in it leads to Add More, whose Add All puts every account in the queue', async () => {
  const p = run.page;
  await openSources(p, 'progress');
  await A('progress-empty-more').click();
  await T('add-more').waitFor();
  const all = A('add-all-accounts');
  const n = Number((await all.innerText()).match(/\d+/)![0]);
  assert.ok(n > 3, 'the accounts there are to add');
  await all.click();
  const s = await until(p, 'queued', (x) => x.sources.filter((v) => v.queued).length >= n);
  await openSources(p, 'progress');
  await p.waitForFunction((k) => document.querySelectorAll('[data-testid=q-track]').length >= k, n);
  assert.equal(s.sources.filter((v) => v.queued).length, n);
});

test('downloads that don\'t work are said: one that\'s damaged, one with nothing in it, and one that\'s web pages', async () => {
  const p = run.page;
  // Discord's, cut short on the way.
  await act(p, 'discord', 'mark-requested');
  const whole = fs.readFileSync(sb.exports.discord);
  fs.writeFileSync(path.join(sb.downloads, 'package.zip'), whole.subarray(0, Math.floor(whole.length / 2)));
  await T('toasts').filter({ hasText: /Discord.*(damaged|incomplete)/ }).waitFor({ timeout: 30_000 });
  // Spotify's quick one, about the account only, while it's asked for.
  await act(p, 'spotify', 'mark-requested');
  fs.copyFileSync(sb.exports.spotify_empty, path.join(sb.downloads, 'my_spotify_data.zip'));
  const s = await until(p, 'nothing in it', (x) => find(x, 'spotify').status === 'There was nothing in it', 45_000);
  assert.ok(find(s, 'spotify').needsYou);
  // Instagram's, as it makes one unless you choose JSON.
  await act(p, 'instagram', 'mark-requested');
  fs.copyFileSync(sb.exports.instagram_pages, path.join(sb.downloads, path.basename(sb.exports.instagram_pages)));
  const ig = find(await until(p, 'web pages', (x) => find(x, 'instagram').status === 'That download is web pages', 45_000), 'instagram');
  assert.match(ig.detail!, /choose JSON/);
});
