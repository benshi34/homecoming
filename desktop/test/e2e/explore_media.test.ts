// Listening and Watching, end to end, over a made-up library (make_fixtures.media_corpus) in UTC: each picture shows
// what the library holds, every control answers (bubbles and list, the turntable, the song of each month, the clock,
// the year picker back and forth), and the things they show open their records.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, REPO, type Running, type Sandbox, sandbox, sandboxEnv } from './harness.ts';

let sb: Sandbox;
let run: Running;
const PY = process.env.UMP_PYTHON || '/usr/local/bin/python3';

// Watching opens from 30 videos: the made-up library's 14, and a quiet evening a week of two more made-up channels
// (none a long night, neither more watched than Engine Lab).
const MORE_VIDEOS = Array.from({ length: 18 }, (_, i) => JSON.stringify({
  id: `more-video-${i}`, source: 'google_activity', kind: 'media', author: 'me', is_me: true, ts: `2025-${String(4 + Math.floor(i / 4)).padStart(2, '0')}-${String(2 + (i % 4) * 7).padStart(2, '0')}T19:00:00Z`,
  title: `Lesson ${i}`, text: `Lesson ${i}\n${i % 2 ? 'Yarn Works' : 'Clay Studio'}`, url: `https://www.youtube.com/watch?v=m${i}`, meta: { product: 'YouTube' },
})).join('\n');

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'media-corpus', sb.corpus]);
  fs.appendFileSync(path.join(sb.corpus, 'normalized', 'google_activity.jsonl'), `${MORE_VIDEOS}\n`);
  execFileSync(PY, [path.join(REPO, 'connectors', 'build_index.py')], { env: { ...process.env, CORPUS_DIR: sb.corpus } });
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC' }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const $ = (sel: string) => run.page.locator(sel);
async function open(id: string) {
  await run.page.click('[data-testid=nav-explore]');
  while (await $('[data-testid=explore-back]').count()) await $('[data-testid=explore-back]').click();
  await $(`[data-testid=explore-card-${id}][data-ready=yes]`).waitFor({ timeout: 120_000 });
  await $(`[data-testid=explore-card-${id}]`).click();
  await $(`[data-testid=explore-${id}]`).waitFor({ timeout: 60_000 });
}
async function opensRecord(click: () => Promise<void>, text?: RegExp) {
  await click();
  const sheet = $('[data-testid=ask-record]');
  await (text ? sheet.filter({ hasText: text }) : sheet).first().waitFor({ timeout: 10_000 });
  await run.page.keyboard.press('Escape');
  await sheet.first().waitFor({ state: 'detached', timeout: 10_000 });
}

test('listening: artists as bubbles (or a list), songs on a turntable, the song of each month, eras, tapes, clock and weekdays', async () => {
  await open('listening');
  const p = run.page;
  // Bubbles, the biggest first; the list shows the same artists; and back.
  const bubbles = $('[data-testid=listening-bubbles] .lm-bubble');
  await bubbles.first().waitFor();
  assert.deepEqual(await bubbles.evaluateAll((els) => els.map((e) => e.getAttribute('data-name'))), ['The Looms', 'The Weavers', 'Ada\'s Band']);
  const w = await bubbles.evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetWidth));
  assert.ok(w[0] > w[1] && w[1] > w[2], `sized by plays: ${w}`);
  await opensRecord(() => bubbles.first().click(), /Looms/);
  await $('[data-testid=listening-artists-list]').click();
  assert.match(await $('[data-testid=listening-artists] .hbars').innerText(), /The Looms[\s\S]*45[\s\S]*The Weavers[\s\S]*32/);
  await $('[data-testid=listening-artists-bubbles]').click();
  await bubbles.first().waitFor();

  // The turntable plays the top song; pointing at another puts it on, and the record opens it.
  const now = $('[data-testid=listening-songs] .lm-now-title');
  assert.equal(await now.innerText(), 'Spindle');
  await $('[data-testid=listening-songs] .lm-song').nth(1).hover();
  assert.equal(await now.innerText(), 'Bobbin');
  await opensRecord(() => $('[data-testid=listening-deck]').click(), /Bobbin/);

  // The song of each month (Feb to Sep 2025): the latest first, the keys and a drag move through them.
  const slider = $('[data-testid=listening-timeline]');
  const title = $('[data-testid=listening-sots-title]');
  assert.equal(await slider.getAttribute('aria-valuemax'), '7');
  assert.match(await title.innerText(), /^Warp/, 'September: the artist channel\'s two plays');
  await slider.focus();
  await p.keyboard.press('ArrowLeft');
  assert.equal(await title.innerText(), 'Loom Song', 'August');
  await p.keyboard.press('ArrowLeft');
  assert.match(await title.innerText(), /Spindle|Bobbin/, 'July');
  await p.keyboard.press('Home');
  assert.match(await title.innerText(), /Warp|Weft|Shuttle/, 'February');
  await p.keyboard.press('ArrowRight');
  assert.equal(await title.innerText(), 'Nothing played that month', 'March: a gap, not nothing at all');
  const box = (await slider.boundingBox())!;
  await p.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  assert.match(await title.innerText(), /^Warp/, 'pointing at the last month');
  await opensRecord(() => $('[data-testid=listening-sots-disc]').click(), /Warp/);

  // Artists over time, with two eras under them; an era opens its latest play.
  assert.deepEqual(await $('[data-testid=listening-phases] .lm-band').evaluateAll((els) => els.map((e) => e.getAttribute('data-name'))), ['The Looms', 'The Weavers', 'Ada\'s Band']);
  const eras = $('[data-testid=listening-eras] .lm-era');
  assert.equal(await eras.count(), 2);
  await opensRecord(() => eras.first().click(), /Weavers/);

  // On repeat as tapes: Spindle seven times on July 4.
  const tape = $('[data-testid=listening-tapes] .lm-tape').first();
  assert.match(await tape.innerText(), /Spindle[\s\S]*The Looms[\s\S]*Jul 4, 2025[\s\S]*7×/);
  await opensRecord(() => tape.click(), /Spindle/);

  // The clock: the evening's hour first; pointing at another hour says it.
  const hour = $('[data-testid=listening-clock-hour]');
  assert.equal(await hour.textContent(), '9 pm');
  await $('[data-testid=listening-clock] g[data-hour="8"] .lm-clock-hit').hover();
  await p.waitForFunction(() => document.querySelector('[data-testid=listening-clock-hour]')?.textContent === '8 am', null, { timeout: 5000 });
  assert.equal(await $('[data-testid=listening-weekdays] .lm-meter-col').count(), 7);

  // A year and back, more than once: every picture stays.
  for (const y of ['2025', 'all', '2025', 'all']) {
    await $('[data-testid=listening-year]').selectOption(y);
    await bubbles.first().waitFor();
    assert.equal(await bubbles.count(), 3);
    assert.equal(await $('[data-testid=listening-timeline]').count(), 1);
    assert.equal(await $('[data-testid=listening-eras] .lm-era').count(), 2);
  }
  assert.deepEqual(run.errors, []);
});

test('watching: shows as posters, the longest days across the sky, the clock, rewatches as stacks, every evening on a calendar', async () => {
  await open('watching');
  const posters = $('[data-testid=watching-posters] .wm-poster');
  await posters.first().waitFor();
  assert.equal(await posters.first().getAttribute('data-name'), 'Engine Lab');
  assert.match(await posters.first().innerText(), /YOUTUBE[\s\S]*Engine Lab[\s\S]*11 videos/i);
  assert.match(await $('.wm-poster[data-name="Our Planet"]').innerText(), /2 episodes/, 'a show\'s episodes, each once');
  // Pointing tilts a poster toward the pointer (not with Reduce Motion, which this run has).
  await posters.first().hover();
  assert.equal(await posters.first().evaluate((e) => (e as HTMLElement).style.getPropertyValue('--rx')), '');
  await opensRecord(() => posters.first().click(), /Gears|engines/i);

  // The longest evening: five videos, each a star at its time; one opens.
  const night = $('[data-testid=watching-late] .wm-night').first();
  assert.match(await night.innerText(), /Oct 10, 2025[\s\S]*5 videos[\s\S]*Engine Lab/);
  assert.equal(await night.locator('.wm-star').count(), 5);
  await opensRecord(() => night.locator('.wm-star').last().click(), /Gears, part 4/);

  assert.match(await $('[data-testid=watching-clock]').innerText(), /after midnight/);
  const stack = $('[data-testid=watching-stacks] .wm-stack');
  assert.equal(await stack.count(), 1);
  assert.match(await stack.innerText(), /2×[\s\S]*How engines work 0/);
  assert.equal(await stack.locator('.wm-stack-under').count(), 1, 'a card behind for the second time');

  // Every evening: the long one glows, and opens its first video.
  const day = $('[data-testid=watching-calendar] [data-day="2025-10-10"]');
  assert.match((await day.getAttribute('class')) ?? '', /long/);
  await opensRecord(() => day.click(), /Gears, part 0/);

  for (const y of ['2025', 'all', '2025', 'all']) {
    await $('[data-testid=watching-year]').selectOption(y);
    await posters.first().waitFor();
    assert.equal(await $('[data-testid=watching-calendar] .wm-cal-year').count(), 1, 'one year in the library');
    assert.equal(await $('[data-testid=watching-late] .wm-star').count() > 0, true);
  }
  assert.deepEqual(run.errors, []);
});
