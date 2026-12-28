// Moving and Sleep's share pictures, end to end, over a made-up library (make_fixtures.media_corpus: 20 days of steps in
// March 2025, and nights; and four days in the summer of 2024), off screen: every style is a live sample and draws, the
// year and the day change the picture (the year starts at the page's), nothing about sleep is in one, and each saves a
// PNG of the right size with something on it.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, REPO, type Running, type Sandbox, sandbox, sandboxEnv, shot } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;

// 2024: a long walk in July, and three shorter days.
const EARLIER = ([['2024-06-10', 6000, 4.2], ['2024-07-20', 23456, 16.4], ['2024-07-21', 11000, 7.7], ['2024-08-02', 5000, 3.5]] as const)
  .map(([d, steps, km]) => JSON.stringify({ id: `walk-${d}`, source: 'health', kind: 'health_day', ts: `${d}T00:00:00`, title: `Health ${d}`, text: `Health ${d}`, meta: { steps, distance_km: km, flights: 1 } })).join('\n');

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'media-corpus', sb.corpus]);
  fs.appendFileSync(path.join(sb.corpus, 'normalized', 'health.jsonl'), `${EARLIER}\n`);
  execFileSync(PY, [path.join(REPO, 'connectors', 'build_index.py')], { env: { ...process.env, CORPUS_DIR: sb.corpus } });
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC' }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

// Saves the picture showing: its size, how many colors are on it, and that it's solid to its last pixel.
async function saved(name: string): Promise<{ size: { width: number; height: number }; colors: number }> {
  const file = path.join(sb.root, `${name}.png`);
  await run.app.evaluate((_e, f) => { process.env.UMP_SHARE_TO = f; }, file);
  await run.page.click('button[data-action=share-save]');
  await run.page.locator('[data-testid=share-said]', { hasText: `Saved “${name}.png”` }).waitFor();
  return run.app.evaluate(({ nativeImage }, f) => {
    const img = nativeImage.createFromPath(f);
    const px = img.toBitmap(), seen = new Set<number>();
    if (px[px.length - 1] !== 255) throw new Error('see-through at its foot');
    for (let i = 0; i < px.length; i += 4 * 97) seen.add(px.readUInt32LE(i));
    return { size: img.getSize(), colors: seen.size };
  }, file);
}

test('your steps as a picture: a year of rings, your biggest day, or how far around the Earth', async () => {
  const p = run.page;
  await p.click('[data-testid=nav-explore]');
  await p.locator('[data-testid=explore-card-movement]').click({ timeout: 60_000 });
  await p.locator('[data-testid=explore-movement]').waitFor({ timeout: 60_000 });
  await p.selectOption('[data-testid=movement-year]', '2025');
  await p.click('button[data-action=share-movement]');
  const sheet = p.locator('[data-testid=share-sheet]');
  await sheet.waitFor();
  const picture = p.locator('[data-testid=share-picture]');
  const year = sheet.locator('[data-testid=share-year]'), day = sheet.locator('[data-testid=share-day]');
  const style = async (id: string) => {
    await p.click(`[data-testid=share-style-${id}]`);
    assert.equal(await picture.getAttribute('data-style'), id);
    assert.doesNotMatch(await picture.textContent() ?? '', /sleep|slept|bed|night|heart/i);
  };
  // Nothing of the picture is outside it.
  const inside = async () => assert.deepEqual(await picture.evaluate(async (el) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); // reduced motion still takes a frame
    const r = el.getBoundingClientRect();
    return [...el.querySelectorAll('b, span, p')].filter((t) => { const b = t.getBoundingClientRect(); return b.width > 0 && (b.left < r.left || b.right > r.right || b.top < r.top || b.bottom > r.bottom); }).map((t) => t.textContent);
  }), []);
  // Each style's tile is your own picture drawn that way.
  assert.deepEqual(await sheet.locator('.share-style').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))), ['share-style-rings', 'share-style-day', 'share-style-distance']);
  assert.match(await sheet.locator('[data-testid=share-style-day]').textContent() ?? '', /15,019/);
  // The rings, of the page's year: twelve, March's the only one with steps.
  await style('rings');
  assert.equal(await year.inputValue(), '2025');
  assert.match(await picture.innerText(), /^[\d,]+\s*steps a day\s*in 2025/);
  assert.equal(await picture.locator('.mvp-months > span').count(), 12);
  assert.deepEqual(await picture.locator('.mvp-months > span:not(.none)').allTextContents(), ['M']);
  assert.equal(await day.count(), 0, 'the day is Biggest Day\'s');
  await inside();
  let png = await saved('rings');
  assert.deepEqual(png.size, { width: 1080, height: 1350 });
  assert.ok(png.colors > 20, `${png.colors} colors on it`);
  // The biggest day, and another of the page's.
  await style('day');
  assert.match(await picture.innerText(), /My biggest day of 2025\s*15,019\s*steps\s*Saturday\s*March 22, 2025\s*10\.5\d* km/);
  assert.equal(await day.locator('option').count(), 10);
  await day.selectOption({ index: 1 });
  assert.match(await picture.innerText(), /My second biggest day of 2025/);
  await inside();
  png = await saved('day');
  assert.deepEqual(png.size, { width: 1080, height: 1920 });
  assert.ok(png.colors > 20, `${png.colors} colors on it`);
  // The distance, with the globe's land on it.
  await style('distance');
  assert.match(await picture.innerText(), /^\d+\s*km\s*Less than 1% of the way around the Earth,\s*on foot in 2025/);
  assert.ok((await picture.locator('.land').getAttribute('d') ?? '').length > 10_000, 'the land is drawn');
  await inside();
  png = await saved('distance');
  assert.deepEqual(png.size, { width: 1080, height: 1080 });
  assert.ok(png.colors > 20, `${png.colors} colors on it`);
  await shot(p, 'share-moving');
  // Another year, from the sheet, in every style; and every year.
  await p.click('[data-testid=share-year-prev]');
  assert.equal(await year.inputValue(), '2024');
  assert.match(await picture.innerText(), /^32\s*km[\s\S]*on foot in 2024/);
  await style('day');
  assert.match(await picture.innerText(), /My biggest day of 2024\s*23,456\s*steps\s*Saturday\s*July 20, 2024\s*16\.4 km/);
  await style('rings');
  assert.equal(await picture.locator('.mvp-months > span:not(.none)').count(), 3);
  await year.selectOption('all');
  assert.match(await picture.innerText(), /2024–2025/);
  assert.equal(await picture.locator('[data-testid=mvp-year]').count(), 2);
  await inside();
  // The style and year last until the sheet next opens; the page keeps its own year, and another one picked there is the
  // picture's.
  await p.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await p.inputValue('[data-testid=movement-year]'), '2025');
  await p.click('button[data-action=share-movement]');
  assert.equal(await picture.getAttribute('data-style'), 'rings');
  assert.equal(await year.inputValue(), 'all');
  await p.click('button[data-action=share-done]');
  await p.selectOption('[data-testid=movement-year]', '2024');
  await p.click('button[data-action=share-movement]');
  assert.equal(await year.inputValue(), '2024');
  await p.click('button[data-action=share-done]');
  assert.deepEqual(run.errors, []);
});
