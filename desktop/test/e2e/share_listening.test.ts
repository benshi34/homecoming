// Listening's share pictures, end to end, over a made-up library (make_fixtures.media_corpus, and a year before it with
// one more artist), off screen: every style is a live sample and draws, the year changes the picture (and starts at the
// page's), and each saves a PNG of the right size with something on it.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, REPO, type Running, type Sandbox, sandbox, sandboxEnv, shot } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;

// 2024: a dozen songs of the Shuttles, an artist 2025 doesn't have.
const EARLIER = Array.from({ length: 12 }, (_, i) => JSON.stringify({ id: `earlier-${i}`, source: 'spotify', kind: 'media', author: 'me', is_me: true, ts: `2024-06-${String(i + 1).padStart(2, '0')}T12:00:00Z`,
  title: `Loop ${i % 3}`, text: `Loop ${i % 3} — The Shuttles (Spotify)`, meta: { artist: 'The Shuttles', seconds: 200 } })).join('\n');

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'media-corpus', sb.corpus]);
  fs.appendFileSync(path.join(sb.corpus, 'normalized', 'spotify.jsonl'), `${EARLIER}\n`);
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
    const { width, height } = img.getSize(), at = (y: number) => px.readUInt32LE((y * width + 20) * 4);
    if (at(0) !== at(3) || at(height - 1) !== at(height - 4)) throw new Error('a line of another color along its top or foot');
    for (let i = 0; i < px.length; i += 4 * 97) seen.add(px.readUInt32LE(i));
    return { size: img.getSize(), colors: seen.size };
  }, file);
}

test('your listening as a picture: a record, its back cover or a lineup, of the year you pick', async () => {
  const p = run.page;
  await p.click('[data-testid=nav-explore]');
  await p.locator('[data-testid=explore-card-listening]').click({ timeout: 60_000 });
  await p.locator('[data-testid=explore-listening]').waitFor({ timeout: 60_000 });
  await p.selectOption('[data-testid=listening-year]', '2025');
  await p.click('button[data-action=share-listening]');
  const sheet = p.locator('[data-testid=share-sheet]');
  await sheet.waitFor();
  const picture = p.locator('[data-testid=share-picture]');
  const year = sheet.locator('[data-testid=share-year]');
  const style = async (id: string) => {
    await p.click(`[data-testid=share-style-${id}]`);
    assert.equal(await picture.getAttribute('data-style'), id);
  };
  // Each style's tile is your own picture drawn that way.
  assert.deepEqual(await sheet.locator('.share-style').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))), ['share-style-record', 'share-style-back', 'share-style-lineup']);
  for (const id of ['record', 'back', 'lineup']) assert.match(await sheet.locator(`[data-testid=share-style-${id}]`).textContent() ?? '', /Looms/i);
  // The record, of the page's year: the artist on the sleeve, the song on the label.
  await style('record');
  assert.equal(await year.inputValue(), '2025');
  assert.match(await picture.locator('[data-testid=ls-sleeve]').innerText(), /2025\s*45 plays\s*The\s*Looms/);
  assert.match(await picture.locator('[data-testid=ls-label]').innerText(), /Spindle\s*The Looms\s*25 plays/);
  let png = await saved('record');
  assert.deepEqual(png.size, { width: 1080, height: 1080 });
  assert.ok(png.colors > 20, `${png.colors} colors on it`);
  // The back: the songs, the most played first.
  await style('back');
  const songs = await picture.locator('.ls-side li').allInnerTexts();
  assert.match(songs[0], /^Spindle\s+The Looms\s+25 plays$/);
  assert.equal(songs.length, 7, songs.join(' | '));
  assert.equal(await picture.locator('.ls-side').count(), 2, 'two sides');
  png = await saved('back');
  assert.deepEqual(png.size, { width: 1080, height: 1350 });
  assert.ok(png.colors > 20, `${png.colors} colors on it`);
  // The lineup: the artists, the most played the biggest; nothing outside the poster.
  await style('lineup');
  const names = (sel: string) => picture.locator(`${sel} text`).evaluateAll((els) => els.map((e) => e.textContent));
  assert.deepEqual(await names('.ls-headliner'), ['THE', 'LOOMS']);
  assert.deepEqual((await names('.ls-names')).sort(), ['ADA\'S BAND', 'THE WEAVERS']);
  const out = await picture.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [...el.querySelectorAll('.ls-poster text')].filter((t) => { const b = t.getBoundingClientRect(); return b.left < r.left + 16 || b.right > r.right - 16 || b.bottom > r.bottom; }).map((t) => t.textContent);
  });
  assert.deepEqual(out, []);
  png = await saved('lineup');
  assert.deepEqual(png.size, { width: 1080, height: 1920 });
  assert.ok(png.colors > 10, `${png.colors} colors on it`);
  await shot(p, 'share-listening');
  // Another year, from the sheet: its own artist, in every style; and every year.
  await p.click('[data-testid=share-year-prev]');
  assert.equal(await year.inputValue(), '2024');
  assert.match(await picture.textContent() ?? '', /2024[\s\S]*THE[\s\S]*SHUTTLES/);
  await style('back');
  assert.match(await picture.innerText(), /2024[\s\S]*Loop 0[\s\S]*The Shuttles/);
  assert.equal(await picture.locator('.ls-side').count(), 1, 'three songs are one side');
  await year.selectOption('all');
  assert.match(await picture.innerText(), /2024–2025/);
  // The style and year last until the sheet next opens; the page keeps its own year, and another one picked there is the
  // picture's.
  await p.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await p.inputValue('[data-testid=listening-year]'), '2025');
  await p.click('button[data-action=share-listening]');
  assert.equal(await picture.getAttribute('data-style'), 'back');
  assert.equal(await year.inputValue(), 'all');
  await p.click('button[data-action=share-done]');
  await p.selectOption('[data-testid=listening-year]', '2024');
  await p.click('button[data-action=share-listening]');
  assert.equal(await year.inputValue(), '2024');
  await p.click('button[data-action=share-done]');
  assert.deepEqual(run.errors, []);
});
