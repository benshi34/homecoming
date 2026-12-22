// Pinning Explore's tiles, end to end over the made-up corpus: a tile's pin, or the pin on its page, moves it to a
// Pinned section at the top of the home, first pinned first, without opening it; unpinning puts it back in its place.
// Pins are saved, so they're there after a restart, and neither bento leaves a gap, in a wide window or a narrow one.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv } from './harness.ts';

let sb: Sandbox;
let run: Running;
const PY = process.env.UMP_PYTHON || '/usr/local/bin/python3';
const HOME = ['core', 'year', 'on-this-day', 'people', 'places', 'they-know', 'listening', 'movement', 'curiosity', 'journeys', 'watching', 'rhythms', 'groups', 'firsts', 'made', 'stream'];

async function start() {
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC' }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await run.page.click('[data-testid=nav-explore]');
  await run.page.locator('[data-testid=explore-home]').waitFor({ timeout: 60_000 });
  for (const id of HOME) await run.page.locator(`[data-testid=explore-card-${id}][data-ready=yes]`).waitFor({ timeout: 120_000 });
}

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'explore-corpus', sb.corpus]);
  await start();
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const card = (id: string) => run.page.locator(`[data-testid=explore-card-${id}]`);
const order = (bento: string) => run.page.locator(`[data-testid=${bento}] > .explore-tile`).evaluateAll((ts) => ts.map((t) => t.getAttribute('data-testid')!.slice(13)));
// What's saved, once it's what we want (the save follows the click), or what it was after a few seconds.
async function saved(want: string[]) {
  const read = () => JSON.parse(fs.readFileSync(path.join(sb.userData, 'state.json'), 'utf8')).settings?.explorePins;
  for (let end = Date.now() + 5000; Date.now() < end && JSON.stringify(read()) !== JSON.stringify(want);) await new Promise((r) => setTimeout(r, 100));
  return read();
}
const heads = () => run.page.locator('.bento-head').allInnerTexts();

// The bento's cells, each taken by exactly one tile: no gaps, no overlaps.
async function assertNoGaps(bento: string) {
  await run.page.mouse.move(0, 0); // no tile lifted under the pointer
  const r = await run.page.locator(`[data-testid=${bento}]`).evaluate((g) => {
    const cs = getComputedStyle(g);
    const cols = cs.gridTemplateColumns.split(' ').length;
    const cg = parseFloat(cs.columnGap), rg = parseFloat(cs.rowGap), rowH = parseFloat(cs.gridAutoRows);
    const box = g.getBoundingClientRect();
    const colW = (box.width - cg * (cols - 1)) / cols;
    const rows = Math.round((box.height + rg) / (rowH + rg));
    const seen = new Array(rows * cols).fill(0);
    for (const t of g.children) {
      const b = t.getBoundingClientRect();
      const c0 = Math.round((b.left - box.left) / (colW + cg)), w = Math.round((b.width + cg) / (colW + cg));
      const r0 = Math.round((b.top - box.top) / (rowH + rg)), h = Math.round((b.height + rg) / (rowH + rg));
      for (let y = r0; y < r0 + h; y++) for (let x = c0; x < c0 + w; x++) seen[y * cols + x]++;
    }
    return { cols, rows, seen };
  });
  assert.deepEqual(r.seen, new Array(r.rows * r.cols).fill(1), `${bento}: every cell of ${r.cols} columns taken once`);
  return r.cols;
}

test('a tile\'s pin moves it to the top, first pinned first, without opening it', async () => {
  const p = run.page;
  assert.deepEqual(await heads(), [], 'nothing pinned: no headings');
  assert.deepEqual(await order('explore-tiles'), HOME, 'the usual order');
  assert.equal(await assertNoGaps('explore-tiles'), 3);

  // The pin shows when the pointer is over the tile.
  const pin = p.locator('[data-testid=explore-pin-people]');
  assert.equal(await pin.evaluate((e) => getComputedStyle(e).opacity), '0');
  await card('people').hover();
  await p.waitForFunction(() => getComputedStyle(document.querySelector('[data-testid=explore-pin-people]')!).opacity === '1');
  assert.equal(await pin.getAttribute('title'), 'Pin to Top');
  await pin.click();
  assert.deepEqual(await order('explore-pinned'), ['people']);
  assert.deepEqual(await heads(), ['Pinned', 'Everything Else']);
  assert.equal(await card('people').getAttribute('data-pinned'), 'yes');
  assert.equal(await p.locator('[data-testid=explore-people]').count(), 0, 'pinning didn\'t open it');
  assert.deepEqual(await order('explore-tiles'), HOME.filter((id) => id !== 'people'));

  await card('curiosity').hover();
  await p.click('[data-testid=explore-pin-curiosity]');
  assert.deepEqual(await order('explore-pinned'), ['people', 'curiosity'], 'the latest pinned last');
  for (const b of ['explore-pinned', 'explore-tiles']) await assertNoGaps(b);
  assert.deepEqual(await saved(['people', 'curiosity']), ['people', 'curiosity']);
  assert.deepEqual(run.errors, []);
});

test('a page\'s own pin, in the toolbar, pins its tile; Back shows it at the top', async () => {
  const p = run.page;
  await card('stream').click();
  await p.locator('[data-testid=explore-stream]').waitFor({ timeout: 60_000 });
  const pin = p.locator('[data-testid=explore-pin]');
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');
  await pin.click();
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  assert.equal(await pin.getAttribute('title'), 'Unpin');
  await p.click('[data-testid=explore-back]');
  await p.locator('[data-testid=explore-home]').waitFor();
  assert.deepEqual(await order('explore-pinned'), ['people', 'curiosity', 'stream']);
  assert.deepEqual(await saved(['people', 'curiosity', 'stream']), ['people', 'curiosity', 'stream']);
});

test('pins are there after a restart, and a narrow window keeps both bentos free of gaps', async () => {
  await run.close();
  await start();
  assert.deepEqual(await order('explore-pinned'), ['people', 'curiosity', 'stream']);
  assert.deepEqual(await heads(), ['Pinned', 'Everything Else']);
  for (const b of ['explore-pinned', 'explore-tiles']) assert.equal(await assertNoGaps(b), 3);
  // Two columns: narrower than the window can be made by hand (as in the welcome tour's small copy of Explore).
  const size = await run.app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const was = [...w.getSize(), ...w.getMinimumSize()];
    w.setMinimumSize(600, 500);
    w.setSize(820, 800);
    return was;
  });
  await run.page.waitForFunction(() => getComputedStyle(document.querySelector('[data-testid=explore-tiles]')!).gridTemplateColumns.split(' ').length === 2);
  for (const b of ['explore-pinned', 'explore-tiles']) assert.equal(await assertNoGaps(b), 2);
  await run.app.evaluate(({ BrowserWindow }, s) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(s[0], s[1]);
    w.setMinimumSize(s[2], s[3]);
  }, size);
  await run.page.waitForFunction(() => getComputedStyle(document.querySelector('[data-testid=explore-tiles]')!).gridTemplateColumns.split(' ').length === 3);
});

test('unpinning puts a tile back in its place; the keyboard opens a tile', async () => {
  const p = run.page;
  await card('people').hover();
  const pin = p.locator('[data-testid=explore-pin-people]');
  assert.equal(await pin.getAttribute('title'), 'Unpin');
  await pin.click();
  assert.deepEqual(await order('explore-pinned'), ['curiosity', 'stream']);
  assert.deepEqual(await order('explore-tiles'), HOME.filter((id) => id !== 'curiosity' && id !== 'stream'), 'People back where it was');
  for (const id of ['curiosity', 'stream']) {
    await card(id).hover();
    await p.click(`[data-testid=explore-pin-${id}]`);
  }
  assert.deepEqual(await heads(), [], 'nothing pinned: the headings go');
  assert.deepEqual(await order('explore-tiles'), HOME);
  assert.deepEqual(await saved([]), []);

  // A tile is still a button: Tab to it and press Return.
  await card('firsts').focus();
  await p.keyboard.press('Enter');
  await p.locator('[data-testid=explore-firsts]').waitFor({ timeout: 60_000 });
  await p.click('[data-testid=explore-back]');
  assert.deepEqual(run.errors, []);
});
