// Explore over a library with odd shapes, off screen: friendships of one month, one of them with a friend named in emoji,
// photos either side of the date line, steps with no distance, nights only in bed, songs with no artist, one company
// that has you, a day with a dozen commits. Each page says what's there and nothing that isn't, and what's open keeps up when more is read.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { act, launch, REPO, type Running, type Sandbox, sandbox, sandboxEnv, shot } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;
const two = (n: number) => String(n).padStart(2, '0');

function write(source: string, rows: Record<string, unknown>[]) {
  fs.appendFileSync(path.join(sb.corpus, 'normalized', `${source}.jsonl`), rows.map((r, i) => `${JSON.stringify({ id: `${source}-${i}-${r.ts}`, source, ...r })}\n`).join(''));
}
const index = () => execFileSync(PY, [path.join(REPO, 'connectors/build_index.py')], { env: { ...process.env, CORPUS_DIR: sb.corpus, UMP_TZ: 'UTC' } });

before(async () => {
  sb = sandbox();
  fs.mkdirSync(path.join(sb.corpus, 'normalized'), { recursive: true });
  fs.writeFileSync(path.join(sb.corpus, 'identity.json'), JSON.stringify({ names: ['Ada Lovelace'], emails: [], usernames: [], phones: [] }));
  // 2,001 messages through a night, twenty seconds apart; only the last says where they're going.
  write('imessage', Array.from({ length: 2001 }, (_, i) => ({ kind: 'message', ts: new Date(Date.UTC(2024, 4, 7, 20) + i * 20_000).toISOString(), is_me: i % 3 === 0,
    author: i % 3 === 0 ? 'me' : '\u{1F33B}', thread: 'iMessage;-;+14155550142', thread_name: '\u{1F33B}', text: i === 2000 ? 'see you in Zanzibar' : `line ${i}`, meta: {} })));
  write('imessage', Array.from({ length: 40 }, (_, i) => ({ kind: 'message', ts: `2024-05-20T10:${two(i)}:00Z`, is_me: i % 2 === 0, author: i % 2 ? 'Bo Diaz' : 'me',
    thread: 'iMessage;-;+14155550144', thread_name: 'Bo Diaz', text: 'hello', meta: {} })));
  write('photos', Array.from({ length: 700 }, (_, i) => ({ kind: 'photo', ts: `2024-05-${two(1 + (i % 28))}T${two(i % 24)}:${two(i % 60)}:00Z`, title: `IMG_${i}.HEIC`, is_me: true,
    text: i % 2 ? 'Photo\nPlace: Suva, Fiji' : 'Photo\nPlace: Apia, Samoa', meta: i % 2 ? { lat: -18.14, lon: 178.44, camera: 'iPhone' } : { lat: -13.83, lon: -171.77, camera: 'iPhone' } })));
  write('health', [
    ...Array.from({ length: 28 }, (_, i) => ({ kind: 'health_day', ts: `2024-05-${two(i + 1)}`, title: 'Health', meta: { steps: 4000 + i * 300 } })),
    ...Array.from({ length: 20 }, (_, i) => ({ kind: 'sleep', ts: `2024-05-${two(i + 1)}T23:00:00Z`, ts_end: `2024-05-${two(i + 2)}T07:30:00Z`, meta: { in_bed_min: 510 } })),
  ]);
  write('spotify', Array.from({ length: 60 }, (_, i) => ({ kind: 'media', ts: `2024-05-${two(1 + (i % 28))}T${two(8 + (i % 12))}:10:00Z`, title: `Demo ${i % 7}`, meta: { what: 'song', seconds: 180 } })));
  // Eight years ago today (before the rest of it): a dozen commits, some of them twice (the project is here in two
  // folders), two notes.
  const now = new Date();
  const then = new Date(now.getFullYear() - 8, now.getMonth(), now.getDate());
  const day = `${then.getFullYear()}-${two(then.getMonth() + 1)}-${two(then.getDate())}`;
  write('git_commits', Array.from({ length: 12 }, (_, i) => ({ kind: 'commit', ts: `${day}T12:${two(i)}:00Z`, author: 'Ada', is_me: true, thread: '/code/engine', thread_name: 'engine',
    title: `Engine change ${Math.floor(i / 2)}`, meta: { repo: '/code/engine' } })));
  write('apple_notes', ['Packing list', 'Ideas'].map((title, i) => ({ kind: 'note', ts: `${day}T13:${two(i)}:00Z`, title, text: title, is_me: true, meta: {} })));
  write('facebook_activity', [{ kind: 'advertiser', title: 'Acme Outdoor', text: '', meta: { how: 'list', service: 'Facebook' } }]);
  index();
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC', UMP_EXPLORE_WARM: '1', UMP_EXPLORE_WARM_MS: '0' }));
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

test('a friendship of one month: a bar to see it by', async () => {
  await open('people');
  await $('[data-testid=explore-people]').getByText('Bo Diaz').first().click();
  await $('[data-testid=story] > svg').waitFor({ timeout: 30_000 });
  const wide = await $('[data-testid=story] > svg path').evaluateAll((ps) => ps.map((p) => (p as SVGPathElement).getBBox()).filter((b) => b.height > 5).map((b) => b.width));
  assert.ok(wide.length >= 2 && wide.every((w) => w > 20), `yours and theirs: ${wide}`);
  await shot(run.page, 'odd-person');
});

test('a day with a dozen commits shows three of them, and the rest a click away', async () => {
  await open('on-this-day');
  const made = (kind: string) => $(`[data-testid=otd-made][data-kind=${kind}] .truncate`).allInnerTexts();
  await $('[data-testid=otd-made]').first().waitFor();
  assert.deepEqual(await made('code'), ['Engine change 0', 'Engine change 1', 'Engine change 2']);
  assert.deepEqual(await made('writing'), ['Packing list', 'Ideas']);
  const more = $('[data-testid=otd-made-more]');
  assert.deepEqual(await more.allInnerTexts(), ['9 more commits']);
  await more.scrollIntoViewIfNeeded();
  await shot(run.page, 'odd-on-this-day');
  await more.click();
  assert.equal((await made('code')).length, 12);
  assert.equal(await more.innerText(), 'Show Less');
  await more.click();
  assert.equal((await made('code')).length, 3);
});

test('a friend named in emoji is there, with a page', async () => {
  await open('people');
  await shot(run.page, 'odd-people');
  await $('[data-testid=explore-people]').getByText('\u{1F33B}').first().click();
  await $('[data-testid=story] > svg').waitFor({ timeout: 30_000 });
});

test('photos either side of the date line are on one map, with the land there', async () => {
  await open('places');
  await $('[data-testid=map-dot]').first().waitFor(); // drawn once the map is as wide as its place
  assert.equal(await $('[data-testid=map-dot]').count(), 2);
  const land = (await $('.atlas .map-land').getAttribute('d')) ?? '';
  const pieces = land.split('M').length - 1;
  assert.ok(pieces > 1 && pieces < 40, `the islands there, not the world: ${pieces}`);
  await shot(run.page, 'odd-places');
});

test('steps with no distance, nights in bed, and songs with no artist', async () => {
  await open('movement');
  assert.doesNotMatch(await $('[data-testid=explore-movement]').innerText(), /\bkm\b|asleep|night's sleep|0 flights|around the Earth/i);
  assert.match(await $('[data-testid=sleep-dial]').innerText(), /in bed, a night/);
  await shot(run.page, 'odd-movement');
  await $('[data-testid=movement-night]').scrollIntoViewIfNeeded();
  await shot(run.page, 'odd-nights');
  await open('listening');
  assert.match(await $('.explore-hero').innerText(), /60\s+songs played\s+7 songs, since/);
  assert.equal(await $('[data-testid=listening-artists]').count(), 0);
  await shot(run.page, 'odd-listening');
  await open('they-know');
  assert.match(await $('.explore-hero').innerText(), /1\s+company has you/);
  await shot(run.page, 'odd-they-know');
});

test('the stream\'s search reads every message, and Show All reaches them all', async () => {
  await open('stream');
  await $('[data-testid=stream-search]').fill('zanzibar');
  const e = $('[data-testid=stream-event]');
  await e.filter({ hasText: '\u{1F33B}' }).waitFor({ timeout: 30_000 });
  await run.page.waitForFunction(() => document.querySelectorAll('[data-testid=stream-event]').length === 1);
  await e.locator('.stream-row').click();
  await $('button[data-action=stream-records]').click();
  const recs = $('[data-testid=stream-rec]');
  await recs.first().waitFor({ timeout: 30_000 });
  assert.ok((await recs.count()) <= 600, 'a couple of hundred at a time');
  for (let i = 0; i < 60 && (await recs.count()) < 2001; i++) {
    await recs.last().scrollIntoViewIfNeeded();
    await run.page.waitForTimeout(250);
  }
  assert.equal(await recs.count(), 2001);
  assert.match(await recs.last().innerText(), /Zanzibar/);
  assert.deepEqual(await $('[data-testid=stream-rec-day]').allInnerTexts(), ['Wednesday, May 8'], 'past midnight, the day is said');
  assert.match(await $('[data-testid=stream-records] p').innerText(), /May 7, 8:00 PM to May 8, 7:06 AM/);
  await $('[data-testid=stream-rec-day]').scrollIntoViewIfNeeded();
  await shot(run.page, 'odd-show-all');
  await run.page.keyboard.press('Escape');
});

test('a long photo grid keeps the pictures near the screen, not every one it passed', async () => {
  await open('places');
  await $('[data-testid=trip]').click();
  await $('button[data-action=photos-all]').click();
  const thumbs = $('[data-testid=explore-trip] .thumbs .thumb');
  let n = 0;
  for (let i = 0; i < 60 && (n < 340 || n !== (await thumbs.count())); i++) {
    n = await thumbs.count();
    await thumbs.last().scrollIntoViewIfNeeded();
    await run.page.waitForTimeout(200);
  }
  const drawn = () => $('[data-testid=explore-trip] .thumbs .thumb:not(:empty)').count();
  await run.page.waitForFunction(() => document.querySelector('[data-testid=explore-trip] .thumbs .thumb:last-child')?.childElementCount);
  assert.ok(n >= 340 && (await drawn()) < n / 2, `${await drawn()} of ${n} drawn`);
  assert.equal(await thumbs.first().locator('*').count(), 0, 'the first is far behind');
  await shot(run.page, 'odd-grid');
  await thumbs.first().scrollIntoViewIfNeeded();
  await run.page.waitForFunction(() => document.querySelector('[data-testid=explore-trip] .thumbs .thumb')?.childElementCount); // and back
});

test('what\'s open keeps up with the library', async () => {
  await open('people');
  assert.equal(await $('[data-testid=explore-people]').getByText('Grace Hopper').count(), 0);
  write('imessage', Array.from({ length: 30 }, (_, i) => ({ kind: 'message', ts: `2024-06-${two(1 + (i % 28))}T10:${two(i)}:00Z`, is_me: i % 2 === 0, author: i % 2 ? 'Grace Hopper' : 'me',
    thread: 'iMessage;-;+14155550143', thread_name: 'Grace Hopper', text: 'hello', meta: {} })));
  index();
  await act(run.page, 'imessage', 'recheck');
  await $('[data-testid=explore-people]').getByText('Grace Hopper').first().waitFor({ timeout: 60_000 });
  await run.page.click('[data-testid=explore-back]');
  assert.match(await $('[data-testid=explore-card-people]').innerText(), /\b3\b/);
  assert.deepEqual(run.errors, []);
});
