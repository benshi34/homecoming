// Sources, as one page (main_window.tsx) with three tabs: Collected (collected.tsx: how much, your sources as cards of
// one record each, achievements), In Progress (in_progress.tsx: your queue, what's up next, what's on its way, what waits on a setup check) and Add More (add_more.tsx: a search over every source there is, and
// what you could add; Add puts a source in your queue, queue.ts).
// A source opens as its own page over its tab, and stays open as it moves; Back returns to the tab; the sidebar opens the
// tab you were last on.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { inQueue, todoBadge } from '../../src/shared/lists.ts';
import { find, launch, openSources, type Running, type Sandbox, sandbox, sandboxEnv, snap, until } from './harness.ts';

let sb: Sandbox;
let run: Running;

before(async () => {
  sb = sandbox();
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1' }));
  await until(run.page, 'probe', (x) => !!x.probeTime);
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const tab = (id: string) => run.page.locator(`[data-testid=sources-tab-${id}]`);
const selected = async (id: string) => (await tab(id).getAttribute('aria-selected')) === 'true';

test('one sidebar item and three tabs, each with a line on what it\'s for; Add More is a search, then what\'s suggested', async () => {
  const p = run.page;
  for (const old of ['todo', 'working', 'done', 'hub', 'found']) assert.equal(await p.locator(`[data-testid=nav-${old}]`).count(), 0, `no ${old} in the sidebar`);
  await p.locator('[data-testid=nav-sources]').click();
  await p.locator('[data-testid=sources]').waitFor();
  assert.deepEqual(await p.locator('.sources-tabs button').evaluateAll((bs) => bs.map((b) => b.childNodes[0].textContent)), ['Collected', 'In Progress', 'Add More']);
  // In Progress first, while anything's in it: the sidebar's badge is that tab's, so it opens on what it counts.
  const s = await snap(p);
  const badge = todoBadge(s.sources);
  assert.ok(await selected('progress'), 'progress first');
  // The badge is your queue's, on In Progress: everything unfinished, in orange; Add More never has one.
  assert.ok(badge.n > 0);
  assert.equal(await p.locator('[data-testid=nav-sources] .count.alert').innerText(), String(badge.n));
  assert.equal(await p.locator('[data-testid=nav-sources] .count').innerText(), await tab('progress').locator('span').innerText());
  assert.equal(await tab('more').locator('span').count(), 0, 'what you could add doesn\'t call for you');
  await openSources(p, 'more');
  assert.match(await p.locator('[data-testid=sources-lede]').innerText(), /^Search every source/);
  // What you could add (not in your queue yet), under where it's from (this Mac, your iPhone, your accounts).
  const ready = s.sources.filter((v) => v.section === 'todo' && v.group !== 'setup' && v.id !== 'identity' && !inQueue(v) && !v.optional);
  assert.ok(ready.length > 0);
  const sections = p.locator('[data-testid=add-more] :is([data-group="On this Mac"], [data-group="Your iPhone"], [data-group="Your accounts"]) [data-testid^=row-]');
  await sections.first().waitFor(); // the tab's first showing
  assert.deepEqual((await sections.evaluateAll((rs) => rs.map((r) => r.getAttribute('data-testid')!.slice(4)))).sort(), ready.map((v) => v.id).sort());
  // Nothing in your queue here: that's its own tab.
  assert.equal(await p.locator('[data-testid=add-more] [data-testid=q-track]').count(), 0);
  // The search, over every source there is; and Add by Name for one that isn't.
  const search = p.locator('[data-testid=add-more] [data-testid=hub-search]');
  await search.fill('Spotify');
  await p.locator('[data-testid=add-more] [data-testid=hub-results] [data-testid^=hub-spotify]').first().waitFor();
  await search.fill('Quillfeather');
  await p.locator('[data-testid=add-more] button[data-action=hub-add-named]').waitFor();
  await search.fill('');
  await p.locator('[data-testid=add-more] [data-testid=hub-results]').waitFor({ state: 'detached' });
  await p.locator('[data-testid=add-more] button[data-action=hub-add-other]').waitFor();
  // In Progress: its title alone (no line under it), and everything in your queue, in one list, the furthest
  // along first, each with the step it's on.
  await openSources(p, 'progress');
  assert.equal(await p.locator('[data-testid=sources-lede]').count(), 0);
  assert.equal(await p.locator('.sources-tab.shown .large-title h2').innerText(), 'In Progress');
  const gap = await p.evaluate(() => document.querySelector('.sources-tab.shown .group-title')!.getBoundingClientRect().top
    - document.querySelector('[data-testid=sources-tab-progress]')!.getBoundingClientRect().bottom);
  assert.ok(gap >= 60, `room under the tabs, and the title: ${gap}px`);
  assert.equal(await p.locator('[data-testid=in-progress] section').count(), 1, 'one list');
  assert.equal(await p.locator('[data-testid=in-progress] [data-testid^=row-]').count(), badge.n, 'the badge is how many are here');
  const steps = await p.locator('[data-testid=in-progress] [data-testid=q-track]').evaluateAll((ts) => ts.map((t) => t.getAttribute('data-step')!));
  assert.equal(steps.length, badge.n, 'each row says its step');
  const order = ['Reading', 'Ready', 'Asked for', 'Added'];
  assert.deepEqual(steps, [...steps].sort((a, b) => order.indexOf(a) - order.indexOf(b)), 'the furthest along first');
  assert.deepEqual(run.errors, []);
});

test('nothing collected: Collected says so and points to Add More; the sidebar opens the tab you were last on', async () => {
  const p = run.page;
  await openSources(p, 'done');
  assert.match(await p.locator('[data-testid=sources-lede]').innerText(), /^Everything in your library/);
  await p.locator('[data-testid=list-empty]', { hasText: 'Nothing collected yet' }).waitFor();
  await p.locator('button[data-action=list-empty-next]').click();
  await p.locator('[data-testid=sources-tab-more][aria-selected=true]').waitFor();
  await openSources(p, 'done');
  await p.locator('[data-testid=nav-explore]').click();
  await p.locator('[data-testid=nav-sources]').click();
  await p.locator('[data-testid=sources-tab-done][aria-selected=true]').waitFor();
});

test('Add puts a source in your queue and you stay on Add More; Add All on this Mac reads them all', async () => {
  const p = run.page;
  await openSources(p, 'more');
  let s = await snap(p);
  const mac = s.sources.filter((v) => v.section === 'todo' && v.group === 'mac' && !inQueue(v) && v.actions.some((a) => a.id === 'run'));
  assert.ok(mac.length > 2, 'several on this Mac, ready to read');
  // One of this Mac's: Add.
  const one = mac[0];
  await p.locator(`[data-group="On this Mac"] [data-testid=row-${one.id}] button[data-action=add]`).click();
  s = await until(p, 'added', (x) => !!find(x, one.id).queued);
  assert.ok(await selected('more'), 'you stay on Add More');
  assert.equal(await p.locator('[data-testid=detail]').count(), 0, 'its page doesn\'t open');
  await p.locator('[data-testid=toasts]', { hasText: `${one.name} added to In Progress` }).waitFor();
  // A source on this Mac starts being read at once: on its way, in your queue.
  await until(p, 'read', (x) => find(x, one.id).section !== 'todo' && !x.jobs.length, 120_000);
  await p.locator(`[data-group="On this Mac"] [data-testid=row-${one.id}]`).waitFor({ state: 'detached' });
  // The rest at once: Add All.
  const rest = mac.slice(1);
  await p.locator('[data-group="On this Mac"] button[data-action=add-all-mac]').click();
  await p.locator('[data-testid=toasts]', { hasText: `${rest.length} added to In Progress` }).waitFor();
  await until(p, 'all read', (x) => rest.every((r) => find(x, r.id).section === 'done') && !x.jobs.length, 120_000);
  await p.locator('[data-group="On this Mac"]').waitFor({ state: 'detached' });
  assert.deepEqual(run.errors, []);
});

test('Undo takes one just added out of your queue, back where it was', async () => {
  const p = run.page;
  await openSources(p, 'more');
  // One skipped, found by searching: Add includes it again, into your queue; Undo skips it again.
  await p.evaluate(() => (window as unknown as { api: { action(id: string, a: string, x?: unknown): Promise<unknown> } }).api.action('spotify', 'skip', { reason: 'Not using it' }));
  await until(p, 'skipped', (x) => find(x, 'spotify').section === 'unavailable');
  await p.locator('[data-testid=add-more] [data-testid=hub-search]').fill('Spotify');
  await p.locator('[data-testid=hub-results] [data-testid=hub-spotify] button[data-action=hub-add]').click();
  await until(p, 'in your queue', (x) => !!find(x, 'spotify').queued && find(x, 'spotify').section === 'todo');
  await p.locator('[data-testid=hub-results] [data-testid=hub-spotify] [data-testid=in-queue]').waitFor();
  await p.locator('[data-testid=toasts] button[data-action=toast-undo]').last().click();
  await until(p, 'skipped again', (x) => find(x, 'spotify').section === 'unavailable' && !find(x, 'spotify').queued);
  await p.locator('[data-testid=add-more] [data-testid=hub-search]').fill('');
  assert.deepEqual(run.errors, []);
});

test('Collected: how much, what you\'ve earned, and a card for each source that opens its page', async () => {
  const p = run.page;
  await openSources(p, 'done');
  const s = await snap(p);
  const have = s.sources.filter((v) => v.section === 'done' && v.group !== 'setup' && v.records > 0).sort((a, b) => b.records - a.records);
  assert.ok(have.length > 1);
  const hero = p.locator('[data-testid=collected-hero]');
  await hero.waitFor();
  // The bar over them: how many are home, and how far to the next of 50, 100 and 200.
  assert.equal(await p.locator('[data-testid=source-count]').innerText(), String(have.length));
  const stops = p.locator('[data-testid=source-stops]');
  assert.match(await stops.innerText(), new RegExp(`${50 - have.length} to go until 50`));
  assert.deepEqual(await stops.locator('.stop').evaluateAll((e) => e.map((x) => [x.textContent, (x as HTMLElement).dataset.in])), [['50', 'no'], ['100', 'no'], ['200', 'no']]);
  // The stats come in (one pass over the library).
  await p.waitForFunction(() => !/Going back to\s+…/.test((document.querySelector('[data-testid=collected-hero]') as HTMLElement).innerText), null, { timeout: 60_000 });
  // A card for each source, the most first, each with one of its records, and under it the name and how much there is:
  // first as a carousel (the second set, there to go round without a gap, isn't read out).
  const ids = (sel: string) => p.locator(sel).evaluateAll((cs) => cs.map((c) => c.getAttribute('data-id')));
  const cards = p.locator('[data-testid=src-cards]');
  assert.equal(await cards.getAttribute('data-view'), 'carousel');
  assert.deepEqual(await ids('[data-testid=rec-carousel] .rec-card:not([aria-hidden])'), have.map((v) => v.id));
  await p.locator('[data-testid=card-record]').first().waitFor({ timeout: 30_000 });
  const first = p.locator(`[data-testid=card-${have[0].id}] .rec-foot`);
  assert.match(await first.innerText(), new RegExp(`${have[0].name.replace(/[()]/g, '.')}[\\s\\S]*\\d`));
  // As a grid: the same cards, in the same order, and it stays put (nothing scrolls sideways or is cut off at the
  // sides). Kept when you come back to the tab.
  await p.locator('[data-testid=cards-view-grid]').click();
  assert.deepEqual(await ids('[data-testid=rec-grid] .rec-card'), have.map((v) => v.id));
  const grid = await p.locator('[data-testid=rec-grid]').evaluate((g) => ({ sw: g.scrollWidth, cw: g.clientWidth }));
  assert.ok(grid.sw <= grid.cw + 1, `the grid fits its width: ${JSON.stringify(grid)}`);
  await openSources(p, 'progress');
  await openSources(p, 'done');
  assert.equal(await cards.getAttribute('data-view'), 'grid', 'the view picked, kept');
  // A message on a card opens in its conversation.
  const message = p.locator('[data-testid=rec-grid] .rec-card.k-message [data-testid=card-record]').first();
  if (await message.count()) {
    await message.click();
    await p.locator('[data-testid=conversation]').waitFor();
    await p.keyboard.press('Escape');
    await p.locator('[data-testid=conversation]').waitFor({ state: 'detached' });
  }
  // Shuffle: other records, and still one on each card that has any.
  const before = await p.locator('[data-testid=card-record]').count();
  await p.locator('[data-testid=cards-shuffle]').click();
  await p.waitForTimeout(1500);
  assert.equal(await p.locator('[data-testid=card-record]').count(), before);
  await p.locator('[data-testid=cards-view-carousel]').click();
  const row = p.locator('[data-testid=rec-carousel]');
  await row.waitFor();
  // Only a card that's cut off fades: at the start the first one is whole, so the left end is clear; gone some way, not.
  await row.dispatchEvent('wheel'); // still for a moment
  const left = (x: number) => row.evaluate((el, to) => {
    el.scrollLeft = to;
    return new Promise<[number, string]>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done([el.scrollLeft, (el as HTMLElement).style.getPropertyValue('--fl')]))));
  }, x);
  assert.deepEqual(await left(0), [0, '0.0px']);
  const [gone, fade] = await left(60);
  if (gone > 20) assert.ok(parseFloat(fade) > 0, `cut off, it fades: ${gone} ${fade}`);
  await left(0);
  // Achievements, under your sources: Sources at its tier (Bronze from 1, Silver from 10) and how far to the next; the
  // one-offs below. A medal opens its card, over the page; a one-off not yet earned goes to what would earn it.
  const y = (sel: string) => p.locator(sel).evaluate((e) => e.getBoundingClientRect().top);
  assert.ok(await y('[data-testid=src-cards]') < await y('[data-testid=badges]'), 'your sources first');
  assert.equal(await p.locator('[data-testid=collected] > :last-child').getAttribute('data-testid'), 'achievements', 'achievements last');
  const sources = p.locator('[data-testid=badge-sources]');
  assert.equal(await sources.getAttribute('data-tier'), have.length >= 10 ? 'Silver' : 'Bronze');
  assert.match(await sources.innerText(), new RegExp(`${have.length} sources[\\s\\S]*${have.length >= 10 ? 'Gold at 25' : 'Silver at 10'} sources`));
  assert.ok(await p.locator('[data-testid=one-offs] [data-testid=badge-mac]').count(), 'Every Mac Source, a one-off');
  await sources.click();
  await p.locator('[data-testid=award-sheet] [data-testid=award][data-award^="sources:"]').waitFor();
  await p.locator('[data-action=award-done]').click();
  await p.locator('[data-testid=award-sheet]').waitFor({ state: 'detached' });
  assert.equal(await p.locator('[data-testid=badges] .badge.locked').evaluateAll((els) => els.filter((e) => e.tagName === 'BUTTON').length), 0, 'one not earned yet isn\'t a button');
  assert.ok(await selected('done'), 'a medal doesn\'t take you to some source');
  assert.equal(await p.locator('[data-testid=detail]').count(), 0);
  // Any account would earn From Your Accounts: it goes to the tab they're in, not to the first of them.
  await p.locator('[data-testid=badge-account]').click();
  await p.locator('[data-testid=sources-tab-progress][aria-selected=true]').waitFor();
  assert.equal(await p.locator('[data-testid=detail]').count(), 0);
  await openSources(p, 'done');
  // The iPhone's is one source, and opens it. Back goes back where you came from: Collected, not the tab it lives in.
  await p.locator('[data-testid=badge-iphone]').click();
  await p.locator('[data-testid=detail][data-source=iphone_backup]').waitFor();
  await p.locator('[data-testid=sources-back]').click();
  await p.locator('[data-testid=sources-tab-done][aria-selected=true]').waitFor();
  await p.locator('[data-testid=src-cards]').waitFor();
  // A card opens its page; Back returns to the cards.
  await p.locator(`[data-testid=row-${have[0].id}]`).click();
  await p.locator(`[data-testid=detail][data-source=${have[0].id}]`).waitFor();
  await p.locator('[data-testid=sources-back]').click();
  await p.locator('[data-testid=src-cards]').waitFor();
  assert.equal(await p.locator('[data-testid=detail]').count(), 0);
  assert.deepEqual(run.errors, []);
});

test('back and forth between the tabs: each where you left it, nothing taking the keyboard, quick clicks land on the last', async () => {
  const p = run.page;
  const scroller = p.locator('[data-testid=sources-scroll]');
  const top = () => scroller.evaluate((el) => Math.round(el.scrollTop));
  const scrollTo = async (y: number) => {
    await scroller.evaluate((el, to) => { el.scrollTop = to; el.dispatchEvent(new Event('scroll')); }, y);
    return top();
  };
  // Add More long enough to scroll (a search with many answers), at its top to start with (the tests before may have
  // left it further down: it's kept).
  await openSources(p, 'more');
  await p.locator('[data-testid=add-more]').waitFor();
  const search = p.locator('[data-testid=add-more] [data-testid=hub-search]');
  await search.fill('a');
  await search.blur();
  await scrollTo(0);
  await openSources(p, 'done');
  await p.locator('[data-testid=src-cards]').waitFor();
  // Switching shows the other tab's page as it was, not made again (its medals don't shine in again, its pictures don't reload).
  await p.locator('[data-testid=collected]').evaluate((el) => (el.dataset.mark = 'kept'));
  for (let i = 0; i < 3; i++) {
    await tab('more').click();
    await p.locator('[data-testid=add-more]').waitFor();
    assert.match(await p.locator('[data-testid=sources-lede]').innerText(), /^Search every source/);
    assert.equal(await p.locator('[data-testid=collected]').isVisible(), false, 'Collected is kept, out of sight');
    assert.equal(await top(), 0, 'Add More where it was, at its top');
    assert.notEqual(await p.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'hub-search', 'the catalog\'s search doesn\'t take the keyboard');
    // Its rows and the catalog change with the page as a whole, never drawn on their own over the toolbar.
    assert.equal(await scroller.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => getComputedStyle(e).viewTransitionName !== 'none').length), 0);
    await tab('done').click();
    await p.locator('[data-testid=collected]').waitFor();
    assert.equal(await p.locator('[data-testid=add-more]').isVisible(), false, 'Add More is kept, out of sight');
    assert.equal(await scroller.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => getComputedStyle(e).viewTransitionName !== 'none').length), 0);
  }
  assert.equal(await p.locator('[data-testid=collected]').getAttribute('data-mark'), 'kept', 'the same page, not made again');
  // Each tab keeps its place, from the other tab and back from a source's page.
  await tab('more').click();
  await p.locator('[data-testid=add-more]').waitFor();
  const moreAt = await scrollTo(150);
  assert.ok(moreAt > 0, 'Add More is long enough to scroll');
  await tab('done').click();
  await p.locator('[data-testid=collected]').waitFor();
  const doneAt = await scrollTo(120);
  await tab('more').click();
  await p.locator('[data-testid=add-more]').waitFor();
  assert.equal(await top(), moreAt, 'Add More where you left it');
  const row = p.locator('[data-testid=add-more] [data-testid=hub-results] .grow.clickable').first();
  await row.evaluate((el) => (el as HTMLElement).click()); // as a click there would, without scrolling to it first
  await p.locator('[data-testid=detail]').waitFor();
  await p.locator('[data-testid=sources-back]').click();
  await p.locator('[data-testid=add-more]').waitFor();
  assert.equal(await top(), moreAt, 'back from its page, where you were');
  await tab('done').click();
  await p.locator('[data-testid=collected]').waitFor();
  assert.equal(await top(), doneAt, 'Collected where you left it');
  // Quick clicks, one after another: the last one wins, and its page is the one shown.
  for (const id of ['more', 'done', 'more', 'done', 'more']) await tab(id).click();
  await p.locator('[data-testid=add-more]').waitFor();
  assert.ok(await selected('more'));
  assert.equal(await p.locator('[data-testid=collected]').isVisible(), false, 'only the last tab clicked is shown');
  assert.equal(await p.locator('.sources-tab.shown').count(), 1);
  await search.fill('');
  assert.deepEqual(run.errors, []);
});

test('a source acted on keeps its page open where it lives now; Back shows it there', async () => {
  const p = run.page;
  await openSources(p, 'progress');
  const s = await snap(p);
  const web = s.sources.find((v) => v.section === 'todo' && v.group === 'web' && v.actions.some((a) => a.id === 'mark-requested'));
  assert.ok(web, 'an export to ask for, with I\'ve Requested It');
  await p.locator(`[data-testid=row-${web.id}]`).click();
  await p.locator(`[data-testid=detail][data-source=${web.id}] button[data-action=mark-requested]`).click();
  await until(p, 'on its way', (x) => find(x, web.id).section === 'working');
  await p.locator(`[data-testid=detail][data-source=${web.id}]`).waitFor();
  // It's on its way now: its page stays open, over In Progress.
  await p.locator('[data-testid=sources-tab-progress][aria-selected=true]').waitFor();
  await p.locator('[data-testid=sources-back]').click();
  await p.locator(`[data-testid=in-progress] [data-testid=row-${web.id}] [data-testid=q-track][data-step="Asked for"]`).waitFor();
  assert.match(await p.locator(`[data-testid=row-${web.id}]`).innerText(), /Asked/);
  assert.deepEqual(run.errors, []);
});
