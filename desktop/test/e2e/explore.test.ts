// Explore, end to end: the real app over a made-up corpus (make_fixtures.explore_corpus) in UTC. Every artifact
// opens from its card, shows what the corpus holds, and opens the records it rests on. The home is built ahead, before
// Explore is opened, as the app does with a library (UMP_EXPLORE_WARM: tests leave it off unless they ask).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv, shot } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'explore-corpus', sb.corpus]);
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC', UMP_EXPLORE_WARM: '1', UMP_EXPLORE_WARM_MS: '0' }));
  // Numbers count up and pages animate in; with Reduce Motion they land at once, so text can be read straight away.
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const card = (id: string) => run.page.locator(`[data-testid=explore-card-${id}]`);
async function openCard(id: string) {
  await card(id).click();
  await run.page.locator(`[data-testid=explore-${id}]`).waitFor({ timeout: 60_000 });
}
async function back() {
  await run.page.click('[data-testid=explore-back]');
}
// What a part of the page says once it has settled: a number lands a render after the words around it.
async function says(loc: { innerText(): Promise<string> }, re: RegExp) {
  for (let i = 0; i < 50 && !re.test(await loc.innerText()); i++) await run.page.waitForTimeout(100);
  assert.match(await loc.innerText(), re);
}

const HOME = ['year', 'on-this-day', 'people', 'places', 'they-know', 'listening', 'movement', 'curiosity', 'journeys', 'watching', 'rhythms', 'groups', 'firsts', 'made', 'stream'];

test('built ahead: Explore\'s home is built before it\'s opened, and opens on it', async () => {
  // The last one the home asks for, built and saved, without Explore having been opened.
  const cache = path.join(sb.userData, 'explore-cache');
  const end = Date.now() + 120_000;
  while (!(fs.existsSync(cache) && fs.readdirSync(cache).some((f) => f.startsWith('they-know')))) {
    assert.ok(Date.now() < end, 'built ahead in time');
    await new Promise((r) => setTimeout(r, 250));
  }
  await run.page.waitForTimeout(500);
  // What the window is told from here on: a build says how far it's got.
  await run.app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    const g = globalThis as unknown as { told: unknown[] };
    g.told = [];
    const send = wc.send.bind(wc);
    wc.send = (ch: string, ...a: unknown[]) => {
      if (ch === 'explore-progress') g.told.push(a[0]);
      send(ch, ...a);
    };
  });
  await run.page.click('[data-testid=nav-explore]');
  await run.page.locator('[data-testid=explore-home]').waitFor({ timeout: 10_000 });
  for (const id of HOME) await run.page.locator(`[data-testid=explore-card-${id}][data-ready=yes]`).waitFor({ timeout: 10_000 });
  const told = await run.app.evaluate(() => (globalThis as unknown as { told: unknown[] }).told);
  assert.deepEqual(told, [], 'every tile was there: nothing built, or waited for, on opening');
});

test('the tiles say what each artifact holds', async () => {
  await run.page.click('[data-testid=nav-explore]');
  await run.page.locator('[data-testid=explore-home]').waitFor({ timeout: 60_000 });
  // The cards show at once, and fill in one by one as each artifact is built if it wasn't already.
  for (const id of HOME) await run.page.locator(`[data-testid=explore-card-${id}][data-ready=yes]`).waitFor({ timeout: 60_000 });
  assert.match(await card('year').innerText(), /2025/, 'the latest year with data');
  assert.match(await card('groups').innerText(), /2\s+group chats/);
  assert.match(await card('journeys').innerText(), /21,7\d\d\s+km traveled[\s\S]*2\s+flights/);
  assert.match(await card('people').innerText(), /Grace Hopper/);
  assert.match(await card('places').innerText(), /2\s+countries[\s\S]*1\s+trip\b/);
  assert.match(await card('made').innerText(), /3\s+days in a row, your longest/);
  assert.match(await card('stream').innerText(), /March 2026, as it happened[\s\S]*3\s+events$/m, 'the latest month');
  assert.match(await card('firsts').innerText(), /\d+\s+firsts/);
  assert.doesNotMatch(await run.page.locator('[data-testid=explore-home]').innerText(), /corpus/i, 'plain words');
});

test('your year\'s tile is the year in its photos', async () => {
  const pics = card('year').locator('[data-testid=year-photos] img');
  await pics.first().waitFor({ timeout: 60_000 });
  const w = await pics.evaluateAll((els) => els.map((e) => ({ src: (e as HTMLImageElement).src.slice(0, 11), wide: e.getBoundingClientRect().width })));
  assert.ok(w.every((x) => x.src === 'data:image/' && x.wide > 0), JSON.stringify(w));
  // A handful stand side by side, from one end of the tile to the other.
  const box = (await card('year').boundingBox())!;
  if (await card('year').locator('.reel-still').count()) assert.ok(w.reduce((a, x) => a + x.wide, 0) > box.width - 2 * w.length - 2, 'they fill it');
  await shot(run.page, 'explore-year-tile');
});

test('a tile without enough to show is locked, and says what would unlock it', async () => {
  // This corpus has two days of steps, a few searches and one video, and no music.
  for (const id of ['listening', 'movement', 'curiosity', 'watching', 'they-know']) {
    await run.page.locator(`[data-testid=explore-card-${id}][data-ready=yes]`).waitFor({ timeout: 60_000 });
    assert.equal(await card(id).getAttribute('data-locked'), 'yes', `${id} is locked`);
  }
  for (const id of ['people', 'places', 'groups', 'journeys', 'made', 'rhythms', 'firsts']) assert.equal(await card(id).getAttribute('data-locked'), null, `${id} has enough`);
  assert.match(await card('listening').innerText(), /Needs your listening history[\s\S]*Spotify/);
  assert.match(await card('movement').innerText(), /Needs more of your Health data[\s\S]*2 of 14 days of steps so far[\s\S]*iPhone backup/, 'how much there is, and what unlocks it');
  assert.match(await card('curiosity').innerText(), /21 of 50 searches so far/);
  await shot(run.page, 'explore-locked-tiles');
  await card('listening').click();
  const page = run.page.locator('[data-testid=explore-locked]');
  await page.waitFor();
  assert.match(await page.innerText(), /Listening needs your listening history[\s\S]*top artists and songs each year/);
  assert.match(await page.locator('[data-testid=unlock-spotify]').innerText(), /Spotify[\s\S]*Not requested yet/);
  await shot(run.page, 'explore-locked');
  // "Add It…" shows the source in the main window, where it's requested; Explore, opened again, is where you left it.
  await page.locator('button[data-action=unlock-spotify]').click();
  await run.page.locator('[data-testid=detail][data-source=spotify]').waitFor({ timeout: 10_000 });
  await run.page.click('[data-testid=nav-explore]');
  await run.page.locator('[data-testid=explore-locked]').waitFor();
  await run.page.keyboard.press('Escape'); // Back, with no sheet open
  await run.page.locator('[data-testid=explore-home]').waitFor();
});

test('your people: the year-by-year circle, everyone, and one person over time', async () => {
  await openCard('people');
  const p = run.page;
  // Everyone as an orbit around you, nearer for the ones you talked to most: scrubbed, stepped and played through the years.
  assert.equal(await p.locator('[data-testid=orbit-face]').count(), 2, 'Grace and lin, each a face');
  assert.match(await p.locator('.orbit-year').innerText(), /All Time/);
  await p.click('[data-testid=orbit-year-2025]');
  assert.match(await p.locator('[data-testid=circle]').innerText(), /2025[\s\S]*Grace Hopper[\s\S]*lin/);
  assert.deepEqual(await p.locator('[data-testid=orbit-row] .truncate').allInnerTexts(), ['Grace Hopper', 'lin'], 'closest first');
  assert.match(await p.locator('[data-testid=orbit-row]', { hasText: 'lin' }).innerText(), /New/, 'first talked in 2025');
  await p.click('[data-testid=orbit-year-2024]');
  assert.equal(await p.locator('[data-testid=orbit-row]').count(), 1, 'only Grace in 2024');
  assert.equal(await p.locator('.orbit-node.gone').count(), 1, 'lin steps out of the orbit');
  await p.click('[data-testid=orbit-year-2025]');
  assert.equal(await p.locator('.orbit-node.gone').count(), 0, 'and comes back');
  await p.focus('[data-testid=orbit-years]');
  await p.keyboard.press('ArrowRight');
  assert.match(await p.locator('.orbit-year').innerText(), /2026/);
  await p.keyboard.press('ArrowLeft');
  assert.match(await p.locator('.orbit-year').innerText(), /2025/);
  await p.locator('[data-testid=orbit-face]').first().hover();
  assert.match(await p.locator('[data-testid=orbit-tip]').innerText(), /Grace Hopper[\s\S]*1st in 2025/);
  await p.click('[data-testid=orbit-play]');
  await p.waitForFunction(() => document.querySelector('.orbit-year')?.textContent === '2026', null, { timeout: 15_000 });
  assert.match(await p.locator('[data-testid=orbit-play]').innerText(), /Play the Years/, 'it stops at the last year');
  await p.click('[data-testid=orbit-year-all]');
  await p.locator('[data-testid=orbit-row]', { hasText: 'Grace Hopper' }).click();
  await p.locator('[data-testid=explore-person]').waitFor();
  await back();
  await p.locator('[data-testid=explore-people]').waitFor();
  assert.equal(await p.locator('[data-testid=person-row]').count(), 2, 'Grace and lin; not you, not the group chat');
  assert.equal(await p.locator('[data-testid=person-row] .lifeline').count(), 2, 'each with their years');
  assert.equal(await p.locator('[data-testid=person-row]', { hasText: 'lin' }).locator('.lifeline i.on').count(), 1, 'lin: 2025 only');
  await run.page.fill('[data-testid=people-search]', 'lin');
  assert.equal(await run.page.locator('[data-testid=person-row]').count(), 1);
  await run.page.fill('[data-testid=people-search]', 'grace');
  await run.page.locator('[data-testid=person-row]').first().click();
  await run.page.locator('[data-testid=explore-person]').waitFor();
  const text = await run.page.locator('[data-testid=explore-person]').innerText();
  assert.match(text, /Messages\s+14/);
  assert.match(text, /Photos together\s+3/);
  assert.equal(await run.page.locator('.explore-title').innerText(), 'Grace Hopper');
  // Who reaches out, as seesaws; the hours as a clock; the words you both use; your biggest days as calendar pages.
  assert.match(await run.page.locator('[data-testid=seesaw-starts]').innerText(), /14%[\s\S]*86%[\s\S]*Grace starts more often/);
  assert.match(await run.page.locator('[data-testid=seesaw-writes]').innerText(), /50%[\s\S]*50%/);
  assert.match(await run.page.locator('[data-testid=hour-clock]').innerText(), /Most often around 5/i);
  await run.page.locator('[data-testid=hour-clock] [data-hour="3"]').hover();
  assert.match(await run.page.locator('[data-testid=hour-clock]').innerText(), /0 messages around 3/i);
  assert.equal(await run.page.locator('[data-testid=day-card]').count() > 0, true);
  // A word opens the first time either of you said it; a month of the story, that month; a day, that day.
  await run.page.locator('[data-testid=duet-word]', { hasText: 'compilers' }).click();
  await run.page.locator('[data-testid=convo]').waitFor();
  assert.match(await run.page.locator('[data-testid=convo] .msg-row.anchor').innerText(), /compilers/);
  await run.page.keyboard.press('Escape');
  await run.page.locator('[data-testid=story]').click({ position: { x: 7, y: 60 } });
  await run.page.locator('[data-testid=convo]').waitFor();
  assert.match(await run.page.locator('[data-testid=convo] .msg-row.anchor').innerText(), /saw your post!/, 'January 2024: the first message');
  await run.page.keyboard.press('Escape');
  await run.page.locator('[data-testid=day-card]').first().click();
  await run.page.locator('[data-testid=convo]').waitFor();
  await run.page.keyboard.press('Escape');
  // A message opens its conversation: both sides, the one you came from marked.
  await run.page.getByRole('button', { name: 'First Conversation' }).click();
  const convo = run.page.locator('[data-testid=convo]');
  await convo.waitFor();
  assert.match(await convo.innerText(), /saw your post![\s\S]*thanks!/);
  assert.equal(await convo.locator('.msg-row.me').count() > 0 && await convo.locator('.msg-row.them').count() > 0, true);
  assert.match(await convo.locator('.msg-row.anchor').innerText(), /saw your post!/);
  await run.page.keyboard.press('Escape');
  await back();
  await back();
});

// A PNG's width and height, from its header.
const pngSize = (f: string) => {
  const b = fs.readFileSync(f);
  assert.equal(b.subarray(1, 4).toString(), 'PNG', `${f} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('your people as a picture to share: a story, a circle or ribbons, years on a timeline, and out through Share, Copy or Save', async () => {
  const p = run.page;
  await openCard('people');
  await p.click('button[data-action=share-people]');
  const sheet = p.locator('[data-testid=share-sheet]');
  await sheet.waitFor();
  // The picture is drawn from the page's own parts, and the preview is that picture as an image.
  const picture = p.locator('[data-testid=share-picture]');
  const preview = () => p.evaluate(() => decodeURIComponent(document.querySelector('[data-testid=share-preview] img[data-current]')?.getAttribute('src') ?? ''));
  const until = async (re: RegExp) => {
    for (let i = 0; i < 50 && !re.test(await preview()); i++) await p.waitForTimeout(100);
    assert.match(await preview(), re);
  };
  // The story first: a row a year, the closest person on a line down the years, their messages that year; over it,
  // who was closest longest.
  assert.equal(await picture.getAttribute('data-style'), 'story');
  assert.match(await picture.textContent() ?? '', /Closest,\s*year by year[\s\S]*2025[\s\S]*Grace Hopper[\s\S]*\d+ messages?/);
  const rows = await picture.locator('.pp-srow').count();
  assert.ok(rows >= 2, 'a row a year');
  assert.equal(await picture.locator('.pp-story-line .pp-stem').count(), rows, 'a stem out to each year\'s closest');
  assert.equal(await picture.locator('.pp-story-line .pp-line').count(), 1, 'one line down the years');
  assert.match(await picture.locator('.pp-pill').innerText(), /closest|different/i);
  await until(/Grace Hopper/);
  // Each style is a sample of your own picture drawn that way; choosing one draws it.
  for (const style of ['story', 'circle', 'ribbons']) assert.match(await sheet.locator(`[data-testid=share-style-${style}]`).textContent() ?? '', /Grace Hopper|Grace/);
  assert.equal(await sheet.locator('[data-testid=share-style-story]').getAttribute('aria-checked'), 'true');
  // Ribbons: the top five each year, and a podium for the most messages over those years, the most in the middle.
  await p.click('[data-testid=share-style-ribbons]');
  assert.equal(await sheet.locator('[data-testid=share-style-ribbons]').getAttribute('aria-checked'), 'true');
  assert.match(await picture.textContent() ?? '', /Over the years/);
  const steps = picture.locator('.pp-step');
  assert.ok(await steps.count() >= 1 && await steps.count() <= 3);
  assert.match(await picture.locator('.pp-step.p1').innerText(), /Grace[\s\S]*\d[\s\S]*1/);
  // Circle: a bubble a person, the closest biggest.
  await p.click('[data-testid=share-style-circle]');
  assert.equal(await picture.getAttribute('data-style'), 'circle');
  assert.match(await picture.textContent() ?? '', /My circle[\s\S]*I talked to most/);
  const sizes = await picture.locator('.pp-bubble').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().width));
  assert.ok(sizes.length >= 2 && sizes.every((w) => w <= sizes[0]), 'the closest biggest');
  // Someone with no picture: their initials stay clear of their name.
  const clear = await picture.locator('.pp-bubble').evaluateAll((bs) => bs.flatMap((b) => {
    const face = b.querySelector('.avatar:not(.pictured)'), tag = b.querySelector('.pp-tag');
    if (!face || !tag) return [];
    const r = document.createRange();
    r.selectNodeContents(face);
    return [tag.getBoundingClientRect().top - r.getBoundingClientRect().bottom];
  }));
  assert.ok(clear.length >= 1 && clear.every((gap) => gap >= 0), `initials clear of the names: ${clear}`);
  // The years: every year on the timeline to start; the arrow keys move a knob, and a knob dragged to the other's year
  // takes it along.
  const years = sheet.locator('[data-testid=share-years]');
  const all = await sheet.locator('.yr-label').allInnerTexts();
  assert.equal(await years.innerText(), `${all[0]} – ${all[all.length - 1]}`);
  await sheet.locator('[data-testid=share-from]').focus();
  await p.keyboard.press('ArrowRight');
  assert.equal(await years.innerText(), `${Number(all[0]) + 1} – ${all[all.length - 1]}`);
  assert.equal(await sheet.locator('[data-testid=share-from]').getAttribute('aria-valuenow'), String(Number(all[0]) + 1));
  await p.keyboard.press('End');
  assert.equal(await years.innerText(), all[all.length - 1], 'one year');
  assert.doesNotMatch(await picture.textContent() ?? '', new RegExp(all[0]));
  // Dragged: the first year's knob back to the start, with the mouse. The knob glides to its year, so it's taken once
  // it's still; a drag's moves are continuous events, so React may draw the last one a frame after the release. Under a
  // loaded full run, a press now and then doesn't register at all: only then (the years not changed at all) is the
  // drag tried again, as you would. A drag that lands on other years still fails.
  const before = await years.innerText();
  const span = `${all[0]} – ${all[all.length - 1]}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    let knob = (await sheet.locator('[data-testid=share-from]').boundingBox())!;
    for (let i = 0; i < 20; i++) {
      await p.waitForTimeout(50);
      const again = (await sheet.locator('[data-testid=share-from]').boundingBox())!;
      if (again.x === knob.x && again.y === knob.y) break;
      knob = again;
    }
    const track = (await sheet.locator('.yr-track').boundingBox())!;
    await p.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
    await p.mouse.down();
    await p.mouse.move(track.x - 20, knob.y + knob.height / 2, { steps: 8 });
    await p.mouse.up();
    for (let i = 0; i < 30 && (await years.innerText()) === before; i++) await p.waitForTimeout(100);
    if ((await years.innerText()) !== before) break;
  }
  await says(years, new RegExp(`^${span}$`));
  // Light or dark is the window's.
  await p.emulateMedia({ colorScheme: 'dark' });
  await until(/color-scheme: dark/);
  assert.doesNotMatch(await preview(), /prefers-color-scheme/, 'the dark rules written in, not left to whoever opens it');
  await p.emulateMedia({ colorScheme: 'light' });
  await until(/color-scheme: light/);
  // Save: a PNG 1080 pixels wide, where the save dialog said, and shown in Finder.
  const dest = path.join(sb.root, 'saved', 'people.png');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await run.app.evaluate((_e, f) => { process.env.UMP_SHARE_TO = f; }, dest);
  await p.click('button[data-action=share-save]');
  await sheet.locator('[data-testid=share-said]', { hasText: 'Saved “people.png” in saved.' }).waitFor();
  assert.deepEqual(pngSize(dest), [1080, 1080]);
  await p.click('button[data-action=share-reveal]');
  // Not into the library's own folder.
  await run.app.evaluate((_e, f) => { process.env.UMP_SHARE_TO = f; }, path.join(sb.corpus, 'people.png'));
  await p.click('button[data-action=share-save]');
  await sheet.locator('[data-testid=share-said]', { hasText: 'Choose a place outside your library folder.' }).waitFor();
  assert.equal(fs.existsSync(path.join(sb.corpus, 'people.png')), false);
  // Copy and the Share menu (tests: written down, the clipboard left alone).
  await p.click('[data-testid=share-style-story]');
  await p.click('button[data-action=share-copy]');
  await sheet.locator('[data-testid=share-said]', { hasText: 'Copied' }).waitFor();
  // The Mac goes dark, and so does the picture: it isn't the one copied.
  await p.emulateMedia({ colorScheme: 'dark' });
  await sheet.locator('[data-testid=share-said]').waitFor({ state: 'detached' });
  await p.emulateMedia({ colorScheme: 'light' });
  await p.click('button[data-action=share-share]');
  const opened = path.join(sb.userData, 'opened.txt');
  let log = '';
  for (let i = 0; i < 40 && !/share: /.test(log); i++) {
    await p.waitForTimeout(100);
    log = fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8') : '';
  }
  assert.match(log, /finder: .*people\.png/);
  assert.match(log, /copy: 1080x1920/);
  const shared = log.match(/share: (.*\.png)/)?.[1];
  assert.ok(shared && /My People \d{4}(–\d{4})?\.png$/.test(shared), log);
  assert.deepEqual(pngSize(shared!), [1080, 1920]);
  await shot(p, 'explore-people-share');
  // The choices last until the sheet next opens; Esc puts it away.
  await sheet.locator('[data-testid=share-from]').focus();
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('Escape');
  assert.equal(await sheet.count(), 0);
  await p.click('button[data-action=share-people]');
  assert.equal(await sheet.locator('[data-testid=share-style-story]').getAttribute('aria-checked'), 'true');
  assert.equal(await years.innerText(), `${Number(all[0]) + 1} – ${all[all.length - 1]}`);
  await p.click('button[data-action=share-done]');
  await back();
});

test('places and trips: the map, the trip to Tokyo, and its photos', async () => {
  await openCard('places');
  await run.page.locator('.map svg .map-land').waitFor();
  assert.equal(await run.page.locator('[data-testid=map-dot]').count(), 2, 'home and Tokyo');
  // A place on the map shows a few of its photos on hover, before you click; it goes when the pointer does.
  const card = run.page.locator('[data-testid=photo-hover]');
  for (const dot of await run.page.locator('[data-testid=map-dot]').all()) {
    await dot.hover({ force: true });
    if (/Shinjuku/.test(await card.innerText())) break;
  }
  assert.match(await card.innerText(), /Shinjuku[\s\S]*3 photos[\s\S]*Click to open/);
  assert.equal(await card.locator('[data-testid=photo-hover-pic]').count(), 3, 'its three photos');
  await run.page.waitForFunction(() => [...document.querySelectorAll('[data-testid=photo-hover] img')].some((i) => (i as HTMLImageElement).naturalWidth > 0));
  await run.page.mouse.move(2, 2);
  await card.waitFor({ state: 'detached' });
  await run.page.locator('[data-testid=trip]', { hasText: 'Shinjuku' }).click();
  await run.page.locator('[data-testid=explore-trip]').waitFor();
  assert.match(await run.page.locator('[data-testid=explore-trip]').innerText(), /Shinjuku, Japan[\s\S]*3 days/);
  await run.page.locator('[data-testid=explore-thumb] img').first().waitFor({ timeout: 30_000 });
  await run.page.locator('[data-testid=explore-thumb]').first().click();
  await run.page.locator('[data-testid=ask-record]', { hasText: 'Shinjuku' }).waitFor();
  await run.page.keyboard.press('Escape');
  await back();
  await back();
});

test('places through the years, home and away, and a passport', async () => {
  const p = run.page;
  await openCard('places');
  const hero = p.locator('.atlas-hero');
  // The scrubber: a year lights its places and fades the ones before; All brings them all back.
  assert.deepEqual(await p.locator('.atlas-tick').evaluateAll((ts) => ts.map((t) => (t as HTMLElement).dataset.year)), ['2025', '2026'], 'every year with a place, none skipped');
  await p.locator('.atlas-tick[data-year="2026"]').click();
  assert.equal(await hero.getAttribute('data-year'), '2026');
  await says(hero, /Places and Trips in 2026[\s\S]*1\s+country[\s\S]*0\s+trips[\s\S]*1\s+place\b/);
  assert.equal(await p.locator('.atlas-dot.past').count(), 1, 'Tokyo, from the year before, faded');
  await p.locator('.atlas-tick[data-year="2025"]').click();
  await says(hero, /First time in[\s\S]*United States[\s\S]*Japan/);
  assert.equal(await p.locator('.atlas-dot.new').count(), 2);
  await p.keyboard.press('ArrowRight');
  assert.equal(await hero.getAttribute('data-year'), '2026', 'the arrow keys step through the years');
  await p.click('[data-testid=places-year-all]');
  assert.equal(await hero.getAttribute('data-year'), 'all');
  await says(hero, /2\s+countries[\s\S]*1\s+trip\b/);
  await p.click('[data-testid=places-play]');
  await p.waitForFunction(() => document.querySelector('.atlas-hero')?.getAttribute('data-year') === '2025');
  await p.click('[data-testid=places-play]');
  await p.click('[data-testid=places-year-all]');
  // Home and away: a line a year, colored by home, a bump for the trip that opens it.
  const away = p.locator('[data-testid=home-and-away]');
  assert.match(await away.innerText(), /Princeton\s*2025.2026/);
  assert.equal(await away.locator('[data-testid=away-trip]').count(), 1);
  await away.locator('[data-testid=away-trip]').hover();
  assert.match(await p.locator('[data-testid=photo-hover]').innerText(), /Shinjuku, Japan[\s\S]*3 days[\s\S]*Click for the trip/);
  await p.mouse.move(2, 2);
  // The passport: a stamp a country, in the order you went; Japan's shows its trip, and the filter clears.
  const stamps = p.locator('[data-testid=stamp]');
  assert.equal(await stamps.count(), 2);
  assert.match(await stamps.nth(0).innerText(), /HOME[\s\S]*UNITED STATES/i);
  assert.match(await stamps.nth(1).innerText(), /JAPAN[\s\S]*3 DAYS[\s\S]*1 TRIP/i);
  await stamps.nth(1).click();
  assert.match(await p.locator('[data-testid=explore-places]').innerText(), /Trips to Japan/);
  assert.equal(await p.locator('[data-testid=trip]').count(), 1);
  await p.click('[data-testid=trips-filter]');
  assert.doesNotMatch(await p.locator('[data-testid=explore-places]').innerText(), /Trips to Japan/);
  await away.locator('[data-testid=away-trip]').click();
  await p.locator('[data-testid=explore-trip]').waitFor();
  await back();
  assert.equal(await hero.getAttribute('data-year'), 'all', 'back on the page as it was left');
  await back();
});

test('a trip day by day: its route, its itinerary, and each day\'s photos', async () => {
  const p = run.page;
  await openCard('places');
  await p.locator('[data-testid=trip]', { hasText: 'Shinjuku' }).click();
  const days = p.locator('[data-testid=trip-days]');
  await days.waitFor();
  assert.match(await p.locator('.trip-postage').innerHTML(), /JAPAN|Japan/);
  assert.match(await days.innerText(), /3 stops, from home in Princeton/);
  await days.locator('[data-testid=route-stop]').first().waitFor(); // drawn once the map knows its width
  assert.equal(await days.locator('[data-testid=route-stop]').count(), 3);
  assert.equal(await days.locator('[data-testid=itin-day]').count(), 3);
  assert.equal(await days.locator('[data-testid=day-covers] .film-cell').count(), 3, 'every day, one picture each');
  // A day picked: its stops bright, its photos in the strip; the arrows go day to day, and back to every day.
  await days.locator('[data-testid=itin-day]').nth(1).click();
  assert.match(await p.locator('[data-testid=trip-day-now]').innerText(), /Day 2 of 3/);
  assert.equal(await days.locator('.route-stop.now').count(), 1);
  assert.equal(await days.locator('[data-testid=film-photo]').count(), 1);
  await p.click('[data-testid=trip-day-next]');
  assert.match(await p.locator('[data-testid=trip-day-now]').innerText(), /Day 3 of 3/);
  assert.equal(await p.locator('[data-testid=trip-day-next]').isDisabled(), true, 'the last day has no day after it');
  await p.click('[data-testid=trip-day-prev]');
  await p.click('[data-testid=trip-day-prev]');
  assert.match(await p.locator('[data-testid=trip-day-now]').innerText(), /Day 1 of 3/);
  await days.locator('[data-testid=film-photo]').click();
  await p.locator('[data-testid=ask-record]', { hasText: 'Shinjuku' }).waitFor();
  await p.keyboard.press('Escape');
  await p.click('[data-testid=trip-day-all]');
  assert.match(await p.locator('[data-testid=trip-day-now]').innerText(), /All 3 days/);
  await p.click('[data-testid=trip-play]');
  await p.waitForFunction(() => /Day 1 of 3/.test(document.querySelector('[data-testid=trip-day-now]')?.textContent ?? ''));
  await p.click('[data-testid=trip-play]');
  await back();
  await back();
});

test('rhythms: a clock of the day, the week as a punch card with its table, every kind side by side, and the years', async () => {
  const p = run.page;
  await openCard('rhythms');
  const page = p.locator('[data-testid=explore-rhythms]');
  await p.locator('[data-testid=punch-card] circle.punch-dot').first().waitFor();
  assert.equal(await p.locator('[data-testid=punch-card] circle.punch-dot').count(), 7 * 24, 'a dot for every hour of the week');
  assert.equal(await p.locator('[data-testid=day-clock] path.petal').count(), 24, 'a petal for every hour of the day');
  assert.match(await page.innerText(), /Busiest hour\s+5 pm/);
  assert.match(await p.locator('.day-clock-mid').innerText(), /5 pm\s+busiest hour/, 'the clock names the busiest hour');
  // Pointing at an hour on the clock says how much of the day was in it.
  await p.locator('[data-testid=day-clock] path[data-hour="17"]').hover({ force: true });
  assert.match(await p.locator('.day-clock-mid').innerText(), /5 pm\s+\d+% · \d+/);
  await p.mouse.move(0, 0);
  // The punch card's table, and back.
  await p.click('[data-testid=rhythm-table]');
  assert.equal(await p.locator('.viz-table tbody tr').count(), 7);
  await p.click('[data-testid=rhythm-table]');
  await p.locator('[data-testid=punch-card]').waitFor();
  // Every kind on one day: a row each; scrubbing shows an hour across them all; a row picks its kind.
  const ridges = p.locator('[data-testid=rhythm-ridges]');
  assert.deepEqual(await ridges.locator('[data-testid^=ridge-]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))),
    ['ridge-messages', 'ridge-searches', 'ridge-coding', 'ridge-photos']);
  await ridges.scrollIntoViewIfNeeded();
  const box = (await ridges.locator('svg').boundingBox())!;
  await ridges.locator('svg').hover({ position: { x: box.width * 0.6, y: box.height / 2 }, force: true });
  await ridges.locator('.ridge-scrub').waitFor();
  assert.match(await ridges.locator('.ridge-scrub').textContent() ?? '', /\d+ (am|pm)/, 'the hour being pointed at');
  await p.click('[data-testid=ridge-coding]');
  assert.equal(await p.locator('[data-testid=rhythm-kind]').innerText(), 'Code you wrote');
  assert.match(await page.innerText(), /Busiest hour\s+8 pm/);
  await p.click('[data-testid=rhythm-messages]');
  assert.equal(await p.locator('[data-testid=rhythm-kind]').innerText(), 'Messages you sent');
  // A year: picked from the menu, or from its row of the years; picked again, all of them.
  await p.locator('[data-testid=shift-row]').first().waitFor();
  assert.equal(await p.locator('[data-testid=shift-row]').count(), 3, '2024, 2025 and 2026');
  await p.selectOption('[data-testid=rhythm-year]', '2025');
  assert.match(await page.innerText(), /\d+ in 2025\n/, 'by the clock where you were: Tokyo for some of it, so no one zone is said');
  assert.equal(await p.locator('[data-testid=punch-card] circle.punch-dot').count(), 7 * 24);
  await p.locator('[data-testid=shift-row]').nth(0).click();
  await p.waitForFunction(() => document.querySelector<HTMLSelectElement>('[data-testid=rhythm-year]')?.value === '2024');
  await p.locator('[data-testid=shift-row]').nth(0).click();
  await p.waitForFunction(() => document.querySelector<HTMLSelectElement>('[data-testid=rhythm-year]')?.value === 'all');
  // Coding has only 2025: from there, its years are all there is.
  await p.click('[data-testid=rhythm-coding]');
  assert.equal(await p.locator('[data-testid=rhythm-year]').count(), 0, 'one year: no year picker');
  await p.click('[data-testid=rhythm-messages]');
  // Play the years: each in turn, oldest first, then it stops on the last.
  await p.click('[data-testid=rhythm-play]');
  await p.waitForFunction(() => (document.querySelector('[data-testid=rhythm-year]') as HTMLSelectElement | null)?.value === '2024');
  await p.waitForFunction(() => (document.querySelector('[data-testid=rhythm-year]') as HTMLSelectElement | null)?.value === '2026', null, { timeout: 10_000 });
  await p.waitForFunction(() => document.querySelector('[data-testid=rhythm-play]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 5_000 });
  await p.selectOption('[data-testid=rhythm-year]', 'all');
  // Steps by weekday: a ring each, 12 March 2025 a Wednesday.
  assert.equal(await p.locator('[data-testid=rhythm-steps] [data-testid=week-day]').count(), 7);
  assert.match(await p.locator('[data-testid=rhythm-steps] [data-testid=week-day]').nth(2).innerText(), /9,000[\s\S]*Wed/);
  assert.deepEqual(run.errors, []);
  await back();
});

test('firsts and what you made', async () => {
  const p = run.page;
  await openCard('firsts');
  const firsts = await p.locator('[data-testid=explore-firsts]').textContent() ?? ''; // the awards' backs too
  assert.match(firsts, /First commit to\s*engine/);
  assert.match(firsts, /First photo in\s*Japan/);
  // Every first an award on its year's shelf, and a dot each in the ribbon above.
  const awards = p.locator('[data-testid=first]');
  await p.locator('[data-testid=firsts-dot]').first().waitFor();
  const all = await awards.count();
  assert.ok(all >= 4);
  assert.equal(await p.locator('[data-testid=firsts-dot]').count(), all, 'a dot for each award');
  assert.equal(await p.locator('[data-testid=first-year]').count(), await p.locator('[data-testid=firsts-year-jump]:not([disabled])').count(), 'a jump for each shelf');
  // Turned over: when and where, and a button that opens it; Escape turns it back. One at a time.
  const engine = awards.filter({ hasText: 'engine' }).first();
  await engine.locator('[data-testid=first-front]').click();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=first].flipped').length === 1);
  assert.match(await engine.getAttribute('class') ?? '', /flipped/);
  assert.match(await engine.locator('[data-testid=first-back]').innerText(), /First commit to[\s\S]*engine[\s\S]*20\d\d[\s\S]*ago[\s\S]*Open/i);
  assert.equal(await engine.locator('[data-testid=first-open]').getAttribute('aria-label'), 'Open the Commit');
  await engine.locator('[data-testid=first-open]').click();
  await p.locator('[data-testid=ask-record]').waitFor();
  await p.keyboard.press('Escape');
  await p.locator('[data-testid=ask-record]').waitFor({ state: 'detached' });
  const japan = awards.filter({ hasText: 'Japan' }).first();
  await japan.locator('[data-testid=first-front]').click();
  assert.equal(await p.locator('[data-testid=first].flipped').count(), 1, 'one turned over at a time');
  assert.match(await japan.getAttribute('class') ?? '', /flipped/);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('[data-testid=first].flipped').count(), 0);
  // A dot finds its award, turned over.
  const dots = p.locator('[data-testid=firsts-dot]');
  await dots.first().click();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=first].flipped').length === 1);
  await p.keyboard.press('Escape');
  // Kinds, back and forth: the ribbon dims the rest.
  await p.click('[data-testid=firsts-country]');
  assert.equal(await awards.count(), 2);
  assert.equal(await p.locator('[data-testid=firsts-dot]:not(.dim)').count(), 2);
  await p.click('[data-testid=firsts-all]');
  assert.equal(await awards.count(), all);
  assert.equal(await p.locator('[data-testid=firsts-dot].dim').count(), 0);
  await p.click('[data-testid=firsts-country]');
  assert.equal(await awards.count(), 2);
  await back();
  await openCard('made');
  await run.page.selectOption('[data-testid=made-year]', '2025');
  await run.page.click('[data-testid=made-code]');
  assert.match(await run.page.locator('[data-testid=explore-made]').innerText(), /Days in 2025\s+3/);
  assert.ok(await run.page.locator('[data-testid=calendar] rect.heat-5, [data-testid=calendar] rect.heat-1').count() > 0, 'the three days are marked');
  await back();
});

test('your year: a story to step through, and the year as widgets', async () => {
  await openCard('year');
  const slide = run.page.locator('[data-testid=year-slide]');
  const said: Record<string, string> = {};
  for (let i = 0; i < 20; i++) {
    said[(await slide.getAttribute('data-slide'))!] = await slide.innerText();
    if (!(await run.page.locator('[data-testid=story-next]').count())) break;
    await run.page.click('[data-testid=story-next]');
  }
  assert.deepEqual(Object.keys(said), ['intro', 'people', 'messages', 'new-people', 'travel', 'trips', 'photos', 'made', 'rhythm', 'steps', 'firsts', 'busiest']);
  assert.match(said.intro, /2025/);
  assert.match(said.people, /2[\s\S]*Grace Hopper/);
  assert.match(said.travel, /21,7\d\d[\s\S]*2 flights · 2 countries/);
  assert.match(said.steps, /13,000[\s\S]*9,000/);
  assert.match(said.busiest, /March 12/);
  await run.page.keyboard.press('ArrowLeft');
  assert.equal(await slide.getAttribute('data-slide'), 'firsts', '← goes back one');
  // The year at a glance: each number drawn as what it is, every number the year has, and the grid ending square.
  const grid = run.page.locator('[data-testid=year-numbers]');
  assert.match(await grid.locator('[data-testid=yw-globe]').innerText(), /21,7\d\d\s*km[\s\S]*2 flights · 2 countries/);
  assert.equal(await grid.locator('[data-testid=yw-globe-canvas] canvas').count(), 1, 'the globe');
  assert.match(await grid.locator('[data-testid=yw-steps]').innerText(), /13,000[\s\S]*steps/);
  assert.equal(await grid.locator('[data-testid=yw-people] .yw-face').count(), 2, 'Grace and lin, as faces');
  assert.equal(await grid.locator('[data-testid=yw-people] .yw-face.new').count(), 1, 'lin was new');
  assert.equal(await grid.locator('[data-testid=yw-messages] .yw-mcol').count(), 12, 'messages month by month');
  assert.equal(await grid.locator('[data-testid=yw-trips] .yw-trip').count(), 1, 'the trip on the year\'s line');
  assert.ok(await grid.locator('[data-testid=yw-made] .yw-heat i').count() >= 365, 'every day of the year');
  assert.equal(await run.page.locator('.num-card').count(), 0, 'no plain number cards');
  const ends = await grid.evaluate((g) => {
    const box = g.getBoundingClientRect();
    const cards = [...g.querySelectorAll<HTMLElement>('.yw')].map((c) => c.getBoundingClientRect());
    const bottom = Math.max(...cards.map((c) => c.bottom));
    const last = cards.filter((c) => Math.abs(c.bottom - bottom) < 2);
    return { left: Math.min(...last.map((c) => c.left)) - box.left, right: box.right - Math.max(...last.map((c) => c.right)) };
  });
  assert.ok(ends.left < 2 && ends.right < 2, `the last row reaches both edges (${JSON.stringify(ends)})`);
  // A face opens that person; the trip's flag opens the trip; a widget opens its page; each comes back to the year.
  await grid.locator('[data-testid=yw-people] .yw-face:not(.new)').click();
  assert.match(await run.page.locator('[data-testid=explore-person]').innerText({ timeout: 30_000 }), /Grace Hopper/);
  await back();
  await grid.locator('[data-testid=yw-trips] .yw-trip').click();
  await run.page.locator('[data-testid=explore-trip]').waitFor({ timeout: 30_000 });
  await back();
  await grid.locator('[data-testid=yw-steps]').click();
  await run.page.locator('[data-testid=explore-movement]').waitFor({ timeout: 30_000 });
  await back();
  await run.page.locator('[data-testid=year-numbers]').waitFor();
  // To share: a cover from its one month of photos, too few for the twelve. A year without any has only its board.
  const styles = async () => {
    await run.page.click('button[data-action=share-year]');
    await run.page.locator('[data-testid=share-picture]').waitFor();
    return run.page.locator('[data-testid^=share-style-]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice(12)));
  };
  assert.deepEqual(await styles(), ['cover', 'board']);
  await run.page.keyboard.press('Escape');
  // Another year, and back: one story and one set of numbers each time, not one more on top.
  for (const y of ['2024', '2025', '2024', '2025']) {
    await run.page.selectOption('[data-testid=year-picker]', y);
    await run.page.locator('[data-testid=explore-year] .section-title', { hasText: y }).waitFor({ timeout: 60_000 });
    assert.equal(await run.page.locator('[data-testid=year-story]').count(), 1, `one story after switching to ${y}`);
    assert.equal(await run.page.locator('[data-testid=year-numbers]').count(), 1, `one set of widgets after switching to ${y}`);
    assert.ok(await run.page.locator('[data-testid=year-numbers] .yw').count() > 0);
    assert.equal(await slide.getAttribute('data-slide'), 'intro', 'a new year starts at its beginning');
    if (y === '2024') {
      assert.deepEqual(await styles(), ['board']);
      const tiles = await run.page.locator('[data-testid=share-picture] .ys-tile').evaluateAll((els) => els.map((e) => e.getAttribute('data-tile')!));
      assert.ok(tiles.length > 0 && !tiles.some((t) => t === 'trips' || t.startsWith('photo')), tiles.join(' '));
      await run.page.keyboard.press('Escape');
    }
  }
  await back();
});

test('journeys: arcs on a night map, and every journey', async () => {
  const p = run.page;
  await openCard('journeys');
  await p.locator('.arc-map:not(.mini) svg .arc').first().waitFor();
  assert.equal(await p.locator('.arc-map:not(.mini) .arc').count(), 2, 'there and back; not Sydney');
  // A place's light shows photos from when you got there and left, and how often you came and went.
  assert.equal(await p.locator('[data-testid=city-light]').count(), 2);
  // The map first lays out at its least height, before its width is known, and grows to its own; under Reduce Motion
  // that's a transition of a moment, which a loaded run may draw a frame late. The lights are placed for the full map.
  await p.waitForFunction(() => {
    const m = document.querySelector('.arc-map:not(.mini)') as HTMLElement | null;
    return !!m && Math.abs(m.getBoundingClientRect().height - parseFloat(m.style.height)) < 1;
  });
  // The one not under the map's stats panel.
  const open = await p.locator('[data-testid=city-light]').evaluateAll((cs) => cs.findIndex((c) => {
    const r = c.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === c;
  }));
  assert.ok(open >= 0, 'a light to point at');
  const dot = p.locator('[data-testid=city-light]').nth(open);
  await dot.hover();
  const light = p.locator('[data-testid=photo-hover]');
  assert.match(await light.innerText(), /(Princeton|Shinjuku)[\s\S]*1 arrival · 1 departure[\s\S]*Click to open/);
  assert.ok(await light.locator('[data-testid=photo-hover-pic]').count() >= 1);
  await dot.click();
  await p.locator('[data-testid=ask-record]').waitFor();
  await p.keyboard.press('Escape');
  await p.mouse.move(2, 2);
  assert.equal(await p.locator('[data-testid=leg]').count(), 2);
  assert.match(await p.locator('[data-testid=leg]').first().innerText(), /Shinjuku\s*→\s*\S*Princeton[\s\S]*flew/i);
  await p.locator('[data-testid=leg]').first().click();
  await p.locator('[data-testid=ask-record]', { hasText: 'Princeton' }).waitFor();
  await p.keyboard.press('Escape');
  // How far: half way round the Earth, a sliver of the way to the Moon, a day in the air.
  await says(p.locator('[data-testid=journey-numbers]'), /Around the Earth\s*0\.5×[\s\S]*To the Moon\s*6%[\s\S]*In the air\s*2\d hours/);
  // Boarding passes: the longest, the route made most often (there and back), and the first.
  const passes = p.locator('[data-testid=pass]');
  assert.match(await passes.nth(0).innerText(), /Longest[\s\S]*Shinjuku[\s\S]*Princeton/i);
  assert.match(await passes.nth(1).innerText(), /Most often[\s\S]*2 times[\s\S]*Both ways/i);
  // A journey on hover: where you left and where you got to, side by side.
  await passes.nth(0).hover();
  const card = p.locator('[data-testid=photo-hover]');
  assert.match(await card.innerText(), /Leaving[\s\S]*Shinjuku[\s\S]*Arriving[\s\S]*Princeton[\s\S]*km/);
  assert.equal(await card.locator('[data-testid=photo-hover-pic]').count(), 2);
  await passes.nth(0).click();
  assert.equal(await card.count(), 0, 'a click puts the card away');
  await p.locator('[data-testid=ask-record]').waitFor();
  await p.keyboard.press('Escape');
  // The departures board: flights, then the ones on the ground (none), then all again.
  await p.click('[data-testid=board-flew]');
  assert.equal(await p.locator('[data-testid=leg]').count(), 2);
  await p.click('[data-testid=board-ground]');
  assert.equal(await p.locator('[data-testid=leg]').count(), 0);
  assert.match(await p.locator('[data-testid=board]').innerText(), /None/i);
  await p.click('[data-testid=board-all]');
  assert.equal(await p.locator('[data-testid=leg]').count(), 2);
  // The countries as a trail, in the order you went; a column a year that picks the year.
  await p.locator('[data-testid=trail-stop]').first().waitFor();
  assert.deepEqual(await p.locator('[data-testid=trail-stop] .trail-name').allInnerTexts(), ['United States', 'Japan']);
  await p.locator('[data-testid=km-year]', { hasText: '2025' }).click();
  assert.equal(await p.inputValue('[data-testid=journeys-year]'), '2025');
  assert.match(await p.locator('[data-testid=explore-journeys]').innerText(), /Every journey in 2025/);
  await p.locator('[data-testid=km-year]', { hasText: '2025' }).click();
  assert.equal(await p.inputValue('[data-testid=journeys-year]'), 'all', 'clicked again, back to every year');
  await back();
});

test('group chats: from any app, and what one chat says most', async () => {
  await openCard('groups');
  assert.equal(await run.page.locator('[data-testid=group-card]').count(), 2, 'not the channel only your side of was kept');
  assert.match(await run.page.locator('[data-testid=group-card]', { hasText: 'Katherine, Dorothy' }).innerText(), /Signal/);
  assert.equal(await run.page.locator('[data-testid=group-card] .face-cluster .cluster-face').count(), 5, 'each chat as its members\' faces: 3 and 2');
  await run.page.locator('[data-testid=group-card]', { hasText: 'Dinner club' }).click();
  await run.page.locator('[data-testid=explore-group]').waitFor();
  const text = await run.page.locator('[data-testid=explore-group]').innerText();
  assert.match(text, /croissant/);
  // Who talks, as faces as big as their share: one of your people opens their page.
  assert.equal(await run.page.locator('[data-testid=who-talks] .cluster-face').count(), 3);
  await run.page.locator('[data-testid=who-talks] [data-testid=cluster-face]').hover();
  assert.match(await run.page.locator('[data-testid=who-talks] .viz-tip').innerText(), /Grace H[\s\S]*\d+ messages · \d+%[\s\S]*Click for their page/);
  await run.page.locator('[data-testid=who-talks] [data-testid=cluster-face]').click();
  await run.page.locator('[data-testid=explore-person]').waitFor();
  assert.equal(await run.page.locator('.explore-title').innerText(), 'Grace Hopper');
  await back();
  await run.page.locator('[data-testid=explore-group]').waitFor();
  assert.match(await run.page.locator('[data-testid=group-clock]').innerText(), /Most often around/);
  await run.page.locator('[data-testid=lively-day]').first().click();
  await run.page.locator('[data-testid=convo]').waitFor();
  await run.page.keyboard.press('Escape');
  assert.doesNotMatch(text, /attachment/, 'lines the app wrote itself are nobody\'s words');
  await run.page.getByRole('button', { name: 'How It Started' }).click();
  await run.page.locator('[data-testid=convo]').waitFor();
  assert.match(await run.page.locator('[data-testid=convo]').innerText(), /who's in\?/);
  await run.page.keyboard.press('Escape');
  await back();
  await back();
});

test('Back returns to a page as you left it: its search, sort, year and scroll; and so does coming back to Explore', async () => {
  const p = run.page;
  await openCard('people');
  await p.fill('[data-testid=people-search]', 'grace');
  await p.locator('button[role=tab]', { hasText: 'Most Recent' }).click();
  await p.locator('[data-testid=person-row]').first().click();
  await p.locator('[data-testid=explore-person]').waitFor();
  await p.keyboard.press('Meta+BracketLeft'); // ⌘[ is Back
  await p.locator('[data-testid=explore-people]').waitFor();
  assert.equal(await p.inputValue('[data-testid=people-search]'), 'grace', 'the search is kept');
  assert.equal(await p.locator('.explore-bar button[aria-selected=true]').innerText(), 'Most Recent', 'and the sort');
  assert.equal(await p.locator('[data-testid=person-row]').count(), 1);
  // Esc in the search field is the field's; Esc elsewhere is Back.
  await p.focus('[data-testid=people-search]');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('[data-testid=explore-people]').count(), 1);
  await p.locator('.explore-scroll').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('Escape');
  await p.locator('[data-testid=explore-home]').waitFor();

  // What You Made: a year and a kind, a day of it opened in Your Stream, and back to that year and kind.
  await openCard('made');
  await p.selectOption('[data-testid=made-year]', '2025');
  await p.click('[data-testid=made-code]');
  const day = p.locator('[data-testid=calendar] rect.day-link').first();
  await p.locator('[data-testid=calendar]').scrollIntoViewIfNeeded();
  await p.locator('.explore-scroll').evaluate((el) => el.scrollBy(0, 40));
  const top = await p.locator('.explore-scroll').evaluate((el) => el.scrollTop);
  const date = await day.getAttribute('data-day');
  assert.equal(date, '2025-03-10', 'the first day of the streak');
  await day.click();
  await p.locator('[data-testid=explore-stream]').waitFor();
  await p.waitForFunction(() => (document.querySelector('[data-testid=stream-month]') as HTMLSelectElement)?.value === '2025-03', null, { timeout: 60_000 });
  await back();
  await p.locator('[data-testid=explore-made]').waitFor();
  assert.equal(await p.inputValue('[data-testid=made-year]'), '2025');
  assert.match(await p.locator('[data-testid=explore-made]').innerText(), /Days in 2025\s+3[\s\S]*with commits/);
  // Put back over a few frames, once there's enough of the page to scroll.
  await p.waitForFunction((y) => document.querySelector('.explore-scroll')!.scrollTop === y, top, { timeout: 5000 }).catch(() => {});
  assert.equal(await p.locator('.explore-scroll').evaluate((el) => el.scrollTop), top, 'scrolled where it was');

  // Leaving Explore for the rest of the window and coming back: the same page, the same year.
  await p.click('[data-testid=nav-home]');
  await p.locator('[data-testid=explore]').waitFor({ state: 'detached' });
  await p.click('[data-testid=nav-explore]');
  await p.locator('[data-testid=explore-made]').waitFor();
  assert.equal(await p.inputValue('[data-testid=made-year]'), '2025');
  // And the sidebar's Explore, clicked while on Explore, takes it home.
  await p.click('[data-testid=nav-explore]');
  await p.locator('[data-testid=explore-home]').waitFor();
  assert.deepEqual(run.errors, []);
});

test('a year picked is the year of every panel under it, one picker on every page', async () => {
  const p = run.page;
  await openCard('journeys');
  const countries = p.locator('[data-testid=journeys-countries]');
  await says(countries, /The first time you were in each\n/);
  await p.selectOption('[data-testid=journeys-year]', '2025');
  await says(countries, /in each in 2025[\s\S]*United States[\s\S]*Japan/);
  assert.match(await p.locator('[data-testid=explore-journeys]').innerText(), /Every journey in 2025/);
  // the year before and after, and back to all of them
  assert.equal(await p.locator('[data-testid=journeys-year-next]').isDisabled(), true, 'the latest year has no year after it');
  await p.selectOption('[data-testid=journeys-year]', 'all');
  await p.click('[data-testid=journeys-year-prev]');
  assert.equal(await p.inputValue('[data-testid=journeys-year]'), '2025', 'from All Years, the year before is the latest');
  await back();
  await openCard('year');
  assert.deepEqual(await p.locator('[data-testid=year-picker] option').allInnerTexts(), ['2025', '2024'], 'every year, no cap');
  await back();
});

test('on this day: any date, through the app', async () => {
  const r = await run.page.evaluate(() => (window as unknown as { api: { explore(op: string, a: unknown[]): Promise<{ years: { year: number }[] }> } })
    .api.explore('on-this-day', ['03-12']));
  assert.deepEqual(r.years.map((y) => y.year), [2026, 2025, 2024]);
  await openCard('on-this-day');
  await run.page.locator('[data-testid=otd-year], .empty').first().waitFor();
  // A day with nothing on it offers the nearest one that has something (this corpus has nothing near most days).
  if (await run.page.locator('[data-testid=otd-none]').count()) {
    const near = run.page.locator('[data-testid=otd-none] button[data-action^=otd-nearest]').first();
    await near.click();
    await run.page.locator('[data-testid=otd-year]').first().waitFor({ timeout: 60_000 });
  }
  assert.doesNotMatch(await run.page.locator('[data-testid=explore-on-this-day]').innerText(), /\b1 (calls|messages|searches|photos|years)\b/);
  assert.deepEqual(run.errors, []);
});

test('with motion on, tiles zoom into their pages and back, and numbers count up to what they say', async () => {
  await run.page.emulateMedia({ reducedMotion: 'no-preference' });
  await back();
  await run.page.locator('[data-testid=explore-home]').waitFor();
  await card('people').click();
  await run.page.locator('[data-testid=explore-people]').waitFor();
  await run.page.waitForTimeout(1200);
  assert.equal(await run.page.locator('.hero-num b').first().innerText(), '2');
  await run.page.locator('[data-testid=person-row]').first().click();
  await run.page.locator('[data-testid=explore-person]').waitFor();
  await run.page.waitForTimeout(1000);
  await back();
  await run.page.waitForTimeout(800);
  await back();
  await run.page.locator('[data-testid=explore-home]').waitFor();
  await run.page.waitForTimeout(1000);
  assert.match(await card('made').innerText(), /3\s+days in a row/);
  assert.deepEqual(run.errors, [], 'no view transition was refused (two elements with one name) and nothing threw');
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});

test('your stream: a month in order, by kind, searched, a day at a time, and every record behind an event', async () => {
  const p = run.page;
  const events = () => p.locator('[data-testid=stream-event]');
  const kinds = async () => [...new Set(await events().evaluateAll((els) => els.map((e) => e.getAttribute('data-kind'))))].sort();
  const pick = async (m: string, n: number) => {
    await p.selectOption('[data-testid=stream-month]', m);
    await p.waitForFunction(([want, k]) => document.querySelector('.explore-hero')?.textContent?.includes(want) && document.querySelectorAll('[data-testid=stream-event]').length === k,
      [`${n} events in ${new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`, n] as const, { timeout: 60_000 });
  };
  await openCard('stream');
  assert.match(await p.locator('.explore-hero').innerText(), /3\s+events in March 2026/);
  assert.equal(await events().count(), 3);
  assert.equal(await p.inputValue('[data-testid=stream-month]'), '2026-03');
  assert.equal(await p.locator('[data-testid=stream-next]').isDisabled(), true, 'the latest month');
  assert.equal(await p.locator('[data-testid=stream-day-jump]').count(), 31, 'every day of March');
  assert.equal(await p.locator('[data-testid=stream-day-jump]:not([disabled])').count(), 2);
  assert.match(await p.locator('[data-testid=stream-day]').first().textContent() ?? '', /Thursday, March 12[\s\S]*2 events[\s\S]*Took 1 photo in Princeton[\s\S]*Texted with Grace H \(2 messages\)/);
  assert.doesNotMatch(await p.locator('[data-testid=explore-stream]').innerText(), /corpus|jsonl|\brecords?\b|left out|Saved|file/, 'nothing about how it\'s counted or kept');

  // The month by kind, as one bar: a part shows only that kind, and again everything.
  assert.match(await p.locator('[data-testid=stream-kinds-bar]').innerText(), /Messages\s*2[\s\S]*Photos\s*1/);
  await p.click('[data-testid=stream-part-photos]');
  assert.deepEqual([await events().count(), await kinds()], [1, ['photos']]);
  assert.equal(await p.locator('[data-testid=stream-kind-photos]').getAttribute('aria-selected'), 'true', 'the kinds below say so too');
  await p.click('[data-testid=stream-part-photos]');
  assert.equal(await events().count(), 3);
  // Each day a river of its hours: move across it to see what was going on, the event lit in the list; click to open it.
  assert.equal(await p.locator('[data-testid=stream-river]').count(), await p.locator('[data-testid=stream-day]').count(), 'a river a day');
  const river = p.locator('[data-testid=stream-river]').first();
  await p.waitForFunction(() => document.getAnimations().length === 0, null, { timeout: 10_000 }); // the list in, the marks grown
  const mark = (await river.locator('rect.sx-mark').first().boundingBox())!;
  await p.mouse.move(mark.x + 2, mark.y + mark.height / 2);
  await p.mouse.move(mark.x + 1, mark.y + mark.height / 2);
  await river.locator('.sx-tip').waitFor();
  assert.match(await river.locator('.sx-tip').innerText(), /\d:\d\d [AP]M[\s\S]*(Took 1 photo in Princeton|Texted with Grace H)/);
  assert.equal(await p.locator('[data-testid=stream-event].hot').count(), 1, 'the event under the pointer, lit in the list');
  await p.mouse.click(mark.x + 1, mark.y + mark.height / 2);
  await p.locator('[data-testid=stream-more]').waitFor();
  await p.mouse.move(0, 0);
  await river.locator('.sx-tip').waitFor({ state: 'detached' });
  assert.equal(await p.locator('[data-testid=stream-event].hot').count(), 0);
  await p.locator('[data-testid=stream-event].open .stream-row').click(); // closed again
  // The keyboard steps through a day's events, and Return opens one.
  await river.focus();
  await p.keyboard.press('ArrowRight');
  await river.locator('.sx-tip').waitFor();
  await p.keyboard.press('Enter');
  await p.locator('[data-testid=stream-more]').waitFor();
  await p.locator('[data-testid=stream-event].open .stream-row').click();
  // From a day's heading, the day before and after; the day on screen is marked above.
  await p.waitForFunction(() => document.querySelector('[data-testid=stream-day-jump].here span:last-child')?.textContent === '12');
  const day1 = p.locator('[data-testid=stream-day]').first(), day2 = p.locator('[data-testid=stream-day]').last();
  assert.deepEqual([await day1.locator('[data-testid=stream-day-prev]').isDisabled(), await day1.locator('[data-testid=stream-day-next]').isDisabled()], [true, false], 'the first day');
  assert.deepEqual([await day2.locator('[data-testid=stream-day-prev]').isDisabled(), await day2.locator('[data-testid=stream-day-next]').isDisabled()], [false, true], 'the last day');
  await day1.locator('[data-testid=stream-day-next]').click();
  await day2.locator('[data-testid=stream-day-prev]').click();

  // Kinds, back and forth: a second click on a kind shows everything again.
  await p.click('[data-testid=stream-kind-photos]');
  assert.deepEqual([await events().count(), await kinds()], [1, ['photos']]);
  await p.click('[data-testid=stream-kind-talk]');
  assert.deepEqual([await events().count(), await kinds()], [2, ['conversation']]);
  await p.click('[data-testid=stream-kind-talk]');
  assert.equal(await events().count(), 3);
  // Search: within the month, then nothing, then everything again.
  await p.fill('[data-testid=stream-search]', 'princeton');
  assert.equal(await events().count(), 1);
  assert.match(await p.locator('[data-testid=stream-kind-all]').innerText(), /Everything\s+1/, 'the kinds count what the search finds');
  assert.equal(await p.locator('[data-testid=stream-kind-talk]').count(), 0);
  await p.fill('[data-testid=stream-search]', 'nothing like this');
  await p.locator('[data-testid=stream-none]').waitFor();
  await p.fill('[data-testid=stream-search]', '');
  assert.equal(await events().count(), 3);

  // A conversation opens where it happened.
  await events().filter({ hasText: 'Texted with Grace H' }).first().locator('.stream-row').click();
  assert.match(await p.locator('[data-testid=stream-more]').textContent() ?? '', /You: |Grace: /);
  await p.locator('[data-testid=stream-more] button[data-action=stream-conversation]').click();
  await p.locator('[data-testid=convo]').waitFor();
  await p.keyboard.press('Escape');

  // Older months, picked from the menu and stepped through, and back.
  await p.click('[data-testid=stream-prev]');
  await p.waitForFunction(() => (document.querySelector('[data-testid=stream-month]') as HTMLSelectElement)?.value === '2025-08', null, { timeout: 60_000 });
  await pick('2025-05', 18);  // with a post on X and a retweet: Your Stream has both, What You Made only the post
  const club = events().filter({ hasText: 'Messages in “Dinner club” (3 messages)' }).first();
  await club.locator('.stream-row').click();
  await p.locator('[data-testid=stream-more] button[data-action=stream-records]').click();
  await p.locator('[data-testid=stream-rec]').nth(2).waitFor();
  assert.equal(await p.locator('[data-testid=stream-rec]').count(), 3, 'every record in it');
  await p.locator('[data-testid=stream-records] button', { hasText: 'Done' }).click();
  await p.click('[data-testid=stream-next]');
  await p.waitForFunction(() => document.querySelector('.explore-hero')?.textContent?.includes('June 2025'), null, { timeout: 60_000 });
  await pick('2026-03', 3);
  assert.equal(await p.locator('[data-testid=stream-day-jump]').count(), 31);
  assert.deepEqual(run.errors, []);
});

