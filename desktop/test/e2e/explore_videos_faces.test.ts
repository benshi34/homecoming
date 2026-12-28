// Videos and people's pictures in Explore, end to end: the real app over a made-up corpus beside a made-up Photos library
// (make_fixtures.videos_faces_corpus) in UTC. On This Day says which of a day's pictures are videos and how long each is;
// a video whose original is on this Mac plays in the window (hc-media:), one only in iCloud says so; either opens in
// Photos. A photo or video is shown big, with where and when under it and its details behind (i); a Live Photo moves
// while the pointer is on its LIVE mark. People show their card's photo, else their face from Photos, else their initials.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;
let library: string;
const ICLOUD = 'A1111111-1111-4111-8111-111111111111';
const HERE = 'B2222222-2222-4222-8222-222222222222';
const LIVE = 'E5555555-5555-4555-8555-555555555555';

before(async () => {
  sb = sandbox();
  library = JSON.parse(execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'videos-faces-corpus', sb.corpus, sb.home]).toString()).library;
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC', UMP_PHONE_REGION: 'US', UMP_PHOTOS_LIBRARY: library }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

async function openCard(id: string) {
  await run.page.click('[data-testid=nav-explore]');
  await run.page.locator('[data-testid=explore-home]').waitFor({ timeout: 60_000 });
  await run.page.locator(`[data-testid=explore-card-${id}]`).click();
  await run.page.locator(`[data-testid=explore-${id}]`).waitFor({ timeout: 60_000 });
}
const opened = () => {
  try {
    return fs.readFileSync(path.join(sb.userData, 'opened.txt'), 'utf8');
  } catch {
    return '';
  }
};

test('on this day: which pictures are videos, how long; one here plays, one in iCloud opens in Photos', async () => {
  await openCard('on-this-day');
  // Today has nothing in this corpus: the nearest day before it is 9 September.
  await run.page.click('[data-testid=otd-none] button[data-action=otd-nearest-before]');
  const year = run.page.locator('[data-testid=otd-year]').first();
  await year.waitFor({ timeout: 60_000 });
  assert.equal(await run.page.locator('[data-testid=otd-photos-pill]').innerText(), '2 photos and 2 videos');
  const marks = run.page.locator('[data-testid=video-mark]');
  await marks.nth(1).waitFor({ timeout: 30_000 });
  assert.deepEqual((await marks.allInnerTexts()).map((t) => t.trim()).sort(), ['0:12', '1:15']);

  // The one whose original is here plays in the window, from its own file.
  await run.page.locator('[data-testid=explore-thumb]', { has: run.page.locator('[data-testid=video-mark]', { hasText: '1:15' }) }).click();
  const video = run.page.locator('[data-testid=record-video] video');
  await video.waitFor({ timeout: 30_000 });
  assert.match(await video.getAttribute('src') ?? '', /^hc-media:\/\/video\/\d+$/);
  await run.page.waitForFunction(() => (document.querySelector('[data-testid=record-video] video') as HTMLVideoElement | null)?.readyState! >= 1, null, { timeout: 30_000 });
  const played = await video.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
    const end = Date.now() + 10_000; // a busy Mac starts it late
    while (!v.currentTime && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    return { duration: v.duration, at: v.currentTime, error: v.error?.code ?? null, width: v.videoWidth };
  });
  assert.equal(played.error, null);
  assert.ok(Math.abs(played.duration - 1) < 0.2, `a second long: ${played.duration}`);
  assert.ok(played.at > 0, 'it plays');
  assert.equal(played.width, 64);
  // Shown as Photos shows it: the day as its title (it has no place), and the details only with (i).
  assert.equal(await run.page.locator('[data-testid=record-media-title]').innerText(), 'Tuesday, September 9, 2025');
  assert.equal(await run.page.locator('[data-testid=record-info]').count(), 0);
  await run.page.click('[data-testid=ask-record] button[data-action=record-info]');
  assert.match(await run.page.locator('[data-testid=record-info]').innerText(), /What\s+Video/);
  await run.page.click('[data-testid=ask-record] button[data-action=open-in-photos]');
  const end = Date.now() + 10_000;
  while (!opened().includes(`photos: ${HERE}/L0/001`)) {
    assert.ok(Date.now() < end, `asked Photos to show it: ${opened()}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  await run.page.keyboard.press('Escape');
  await run.page.locator('[data-testid=ask-record]').waitFor({ state: 'detached' });

  // The one only in iCloud shows its picture, says where it is, and opens in Photos.
  await run.page.locator('[data-testid=explore-thumb]', { has: run.page.locator('[data-testid=video-mark]', { hasText: '0:12' }) }).click();
  await run.page.locator('[data-testid=record-video-away]').waitFor({ timeout: 30_000 });
  assert.match(await run.page.locator('[data-testid=record-video-away]').innerText(), /in iCloud, not on this Mac/);
  assert.equal(await run.page.locator('[data-testid=record-video]').count(), 0);
  await run.page.locator('[data-testid=record-photo] img').waitFor({ timeout: 30_000 });
  await run.page.click('[data-testid=ask-record] button[data-action=open-in-photos]');
  const end2 = Date.now() + 10_000;
  while (!opened().includes(`photos: ${ICLOUD}/L0/001`)) {
    assert.ok(Date.now() < end2, 'asked Photos to show the one in iCloud');
    await new Promise((r) => setTimeout(r, 100));
  }
  await run.page.keyboard.press('Escape');
  assert.deepEqual(run.errors, []);
});

test('a Live Photo shows its still, titled by where it was taken, and moves while the pointer is on LIVE', async () => {
  // The day's two pictures that aren't videos: the photo, and the Live Photo (no video mark: it's a photo).
  const stills = run.page.locator('[data-testid=explore-thumb]', { hasNot: run.page.locator('[data-testid=video-mark]') });
  assert.equal(await stills.count(), 2);
  let found = false;
  for (let i = 0; i < 2 && !found; i++) {
    await stills.nth(i).click();
    await run.page.locator('[data-testid=record-media]').waitFor({ timeout: 30_000 });
    // Its picture shows at once; that it's a Live Photo comes a moment later.
    found = await run.page.locator('[data-testid=record-live]').waitFor({ timeout: 8_000 }).then(() => true, () => false);
    if (!found) {
      await run.page.keyboard.press('Escape');
      await run.page.locator('[data-testid=ask-record]').waitFor({ state: 'detached' });
    }
  }
  assert.ok(found, 'one of them is the Live Photo');
  assert.equal(await run.page.locator('[data-testid=record-media-title]').innerText(), 'Mission District, San Francisco');
  assert.equal(await run.page.locator('[data-testid=record-video]').count(), 0, 'not a video with controls');
  const video = run.page.locator('[data-testid=record-live] video');
  assert.match(await video.getAttribute('src') ?? '', /^hc-media:\/\/video\/\d+$/);
  await run.page.waitForFunction(() => (document.querySelector('[data-testid=record-live] video') as HTMLVideoElement | null)?.readyState! >= 2, null, { timeout: 30_000 });
  await run.page.hover('[data-testid=record-live-badge]');
  await run.page.locator('[data-testid=record-live].moving').waitFor({ timeout: 10_000 });
  assert.equal(await video.evaluate((v: HTMLVideoElement) => v.muted), true);
  await run.page.mouse.move(5, 5);
  await run.page.locator('[data-testid=record-live]:not(.moving)').waitFor({ timeout: 10_000 });
  await run.page.click('[data-testid=ask-record] button[data-action=open-in-photos]');
  const end = Date.now() + 10_000;
  while (!opened().includes(`photos: ${LIVE}/L0/001`)) {
    assert.ok(Date.now() < end, 'asked Photos to show the Live Photo');
    await new Promise((r) => setTimeout(r, 100));
  }
  await run.page.keyboard.press('Escape');
  assert.deepEqual(run.errors, []);
});

test('a video only plays from a record that is one: anything else is not served', async () => {
  const status = await run.app.evaluate(async ({ net }) => {
    const r = await Promise.all(['hc-media://video/999999', 'hc-media://video/abc', 'hc-media://other/1'].map((u) => net.fetch(u).then((x) => x.status, () => -1)));
    return r;
  });
  assert.deepEqual(status, [404, 404, 404]);
});

test('your people: their card\'s photo, else their face in Photos, else their initials', async () => {
  await openCard('people');
  const row = (name: string) => run.page.locator('[data-testid=person-row]', { hasText: name }).locator('.avatar');
  await run.page.locator('[data-testid=person-row] .avatar[data-pictured=yes]').nth(1).waitFor({ timeout: 30_000 });
  assert.equal(await row('Grace Hopper').getAttribute('data-pictured'), 'yes', 'the photo on her card');
  assert.equal(await row('Alan Turing').getAttribute('data-pictured'), 'yes', 'his face in Photos');
  assert.equal(await row('Kay Smith').getAttribute('data-pictured'), null, 'too small a face: her initials');
  assert.equal(await row('Kay Smith').innerText(), 'KS');
  assert.match(await run.page.locator('[data-testid=person-row]', { hasText: 'Alan Turing' }).innerText(), /1 photo together/);
  // Her page: her picture, large.
  await run.page.locator('[data-testid=person-row]', { hasText: 'Grace Hopper' }).click();
  await run.page.locator('[data-testid=explore-person] .person-hero .avatar[data-pictured=yes]').waitFor({ timeout: 30_000 });
  assert.deepEqual(run.errors, []);
});
