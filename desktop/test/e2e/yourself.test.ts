// Query a Past You, driven like a person would: AI on first, pick someone, type as them, and read the reply written as
// you, with what it looked up. Then another you (December 15 of a past year): the thread and the lookups stop there,
// and the page says so. Claude Code and Codex are stand-ins (test/fakes) that answer by what they're given, so one
// reply's several model calls (looking up, drafting, rewording) each get their own answer; the lookups run the real
// tool over a small made-up library.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, before, test } from 'node:test';
import { selfGap, selvesNote, VERBS, versionLabel, versionsOf, type YConversation } from '../../src/shared/yourself.ts';
import { claudeChecked, confirmClaudeSheet, DESKTOP, launch, REPO, type Running, type Sandbox, sandbox, sandboxEnv, shot, snap as snapOf, undraggable } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;
const SHOTS = process.env.UMP_SHOTS;
const look = async (name: string) => {
  await shot(run.page, name);
  if (SHOTS) await run.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
// Who the menu at the top of a chat lists to text as, then put away again.
const menuPeople = async () => {
  await run.page.getByTestId('yourself-who').click();
  const people = await run.page.locator('[data-testid=yourself-menu] [data-testid=yourself-person]').allInnerTexts();
  await run.page.keyboard.press('Escape');
  await run.page.getByTestId('yourself-menu').waitFor({ state: 'detached' });
  return people;
};
const plan = (who: 'claude' | 'codex', p: unknown) => fs.writeFileSync(path.join(sb.root, `${who}-plan.json`), JSON.stringify(p));
const calls = () => (fs.existsSync(path.join(sb.root, 'calls.jsonl')) ? fs.readFileSync(path.join(sb.root, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { who: string; system: string; prompt: string; blocks?: string[] | null; args: string[] }) : []);
const saved = () => fs.readdirSync(path.join(sb.userData, 'yourself')).filter((f) => f.endsWith('.json') && !f.startsWith('known') && f !== 'portraits.json')
  .map((f) => JSON.parse(fs.readFileSync(path.join(sb.userData, 'yourself', f), 'utf8')) as YConversation);
// What was said under the thread while replies were made, since the last time this was asked.
const stages = () => run.page.evaluate(() => (window as unknown as { stages: string[] }).stages.splice(0));
// While a text is written, it's one of these and nothing about what's being done.
const isVerb = (said: string) => VERBS.some((v) => said === `${v}…`);
// One reply's model calls, told apart by what each is given: rewording has DRAFT in it, a call after a lookup has its rows
// (lines that start with ~).
const ANSWERS = { answer: 'FIND: Tasca\nSQL: select title from records where kind = \'event\' order by ts',
  when: [{ has: 'DRAFT:', answer: '7:30 friday!\nbooked a table' }, { has: '\n~ ', answer: '7:30 on Friday, I booked it' }] };

// A made-up picture: a plain field with a lighter disc where a face would be, so one photo can be told from another.
function png(size: number, [r, g, b]: number[]): Buffer {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const face = Math.hypot(x - size / 2, y - size * 0.4) < size * 0.22 ? 70 : 0;
      raw.set([Math.min(255, r + face), Math.min(255, g + face), Math.min(255, b + face)], y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// The past yous, newest first, by the app's own rule: the library has texts from 2024 to 2026, so from December 15, 2026
// on, 2026 is a past you too.
const PAST = versionsOf([2024, 2025, 2026], new Date()).filter((v) => v !== 'now');
const UNLIT = () => PAST.map(() => 0).concat(0); // every you, now too

before(async () => {
  sb = sandbox({ identity: true });
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'ask-corpus', sb.corpus]);
  // Two texts from an earlier year, so there is a past you to text: the made-up library's are all from 2026.
  const rec = (i: number, ts: string, me: boolean, text: string) => JSON.stringify({ id: `imessage-${i}`, source: 'imessage', kind: 'message', ts, author: me ? 'me' : 'Grace Hopper', is_me: me,
    thread: 'c1', thread_name: 'Grace Hopper', text });
  fs.appendFileSync(path.join(sb.corpus, 'normalized/imessage.jsonl'),
    `${rec(90, '2024-06-01T17:00:00Z', false, 'are you coming to the lake in July?')}\n${rec(91, '2024-06-01T17:02:00Z', true, 'yes!! driving up friday')}\n`);
  // Photos Ada's face is named in: two lately, three in late 2024 (one of them after December 15), none in 2025.
  // (The first three say where her face is in them, as the Photos collector does: the picture shown is cut round it.)
  // (2024's is a large photo, the rest small ones: a picture is cut down to the size it's drawn, and never blown up.)
  const photo = (i: number, ts: string, who: string[], color: number[]) => {
    const file = path.join(sb.corpus, 'files', `me-${i}.png`);
    fs.writeFileSync(file, png(i === 3 ? 1200 : 96, color));
    const faces = i <= 3 ? { face_count: 1, faces: [{ name: 'Ada Lovelace', x: 0.5, y: 0.4, size: 0.3 }] } : {};
    return JSON.stringify({ id: `me-${i}`, source: 'photos', kind: 'photo', ts, participants: who, title: `IMG_10${i}.HEIC`, meta: { files: [file], ...faces } });
  };
  fs.appendFileSync(path.join(sb.corpus, 'normalized/photos.jsonl'), `${[
    photo(1, '2026-10-20T18:00:00Z', ['Ada Lovelace'], [70, 110, 190]), photo(2, '2026-09-01T18:00:00Z', ['Ada Lovelace'], [60, 150, 120]),
    photo(3, '2024-11-30T18:00:00Z', ['Ada Lovelace'], [190, 110, 70]), photo(4, '2024-10-10T18:00:00Z', ['Ada Lovelace', 'Grace Hopper'], [150, 80, 150]),
    photo(5, '2024-12-25T18:00:00Z', ['Ada Lovelace'], [200, 60, 60]),
  ].join('\n')}\n`);
  // The chats by the number or email they're with, as Messages names them; and a photo on Grace's card in Contacts.
  const chats: Record<string, string> = { c1: 'iMessage;-;grace@example.com', c2: 'iMessage;-;+14155550123' };
  const texts = path.join(sb.corpus, 'normalized/imessage.jsonl');
  fs.writeFileSync(texts, fs.readFileSync(texts, 'utf8').split('\n').filter(Boolean).map((line) => {
    const r = JSON.parse(line) as { thread?: string };
    return JSON.stringify(r.thread && chats[r.thread] ? { ...r, thread: chats[r.thread] } : r);
  }).join('\n') + '\n');
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'contact-photos', sb.home]);
  execFileSync(PY, [path.join(REPO, 'connectors/build_index.py')], { env: { ...process.env, CORPUS_DIR: sb.corpus } });
  fs.mkdirSync(sb.userData, { recursive: true });
  // Your assistant is Claude Code; your model, who writes the replies, Codex: both their data settings checked.
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 1, onboarding: { done: true, moreDone: true },
    ask: { retention: { ...claudeChecked().retention, codex: new Date().toISOString() } } }));
  run = await launch(sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', FAKE_CALLS: path.join(sb.root, 'calls.jsonl'),
    UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), FAKE_CLAUDE_PLAN: path.join(sb.root, 'claude-plan.json'),
    UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'), FAKE_CODEX_PLAN: path.join(sb.root, 'codex-plan.json'),
  }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

test('Query a Past You waits for AI to be on, as Ask does, then lists who you text', async () => {
  const p = run.page;
  await p.locator('[data-testid=nav-yourself]').click();
  await p.locator('[data-testid=ai-agreement]').waitFor();
  // What each you's picture is as the page comes in (still coming, a photo, or none), and the other things still loading
  // that are drawn while they are: watched from before the page is there.
  await p.evaluate(() => {
    const seen: Record<string, string[]> = {};
    const shown = new Set<string>();
    const stages: string[] = []; // what was said under the thread while a reply was made, each change
    const w = window as unknown as { seen: typeof seen; shown: typeof shown; stages: typeof stages };
    w.seen = seen;
    w.shown = shown;
    w.stages = stages;
    const note = () => {
      for (const el of document.querySelectorAll('[data-testid=yourself-you]')) {
        const v = el.getAttribute('data-version')!;
        const state = `${el.getAttribute('data-picture')}${el.querySelector('.y-wait') ? '+wait' : ''}${el.querySelector('.y-mark') ? '+year' : ''}`;
        if ((seen[v] ??= []).at(-1) !== state) seen[v].push(state);
      }
      for (const id of ['yourself-people-loading', 'yourself-loading', 'yourself-preparing']) if (document.querySelector(`[data-testid=${id}]`)) shown.add(id);
      const said = document.querySelector('[data-testid=yourself-stage] .verb')?.textContent;
      if (said && stages.at(-1) !== said) stages.push(said);
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-picture'] });
  });
  await p.locator('button[data-action=ai-on]').click();
  await p.locator('[data-testid=yourself-start]').waitFor();
  // The start page, in few words: what it's for, what to do, which you you're querying (on the chat's own slider), then
  // who you'll be. No list beside it: the page is one column.
  assert.equal(await p.getByTestId('yourself-hello').innerText(), 'Text a model of you, made from your messages and library.');
  assert.equal(await p.locator('[data-testid=yourself-list]').count(), 0);
  // Querying a past you to start with (it's listed first): you type, and that you replies.
  assert.deepEqual(await p.locator('.segmented button').allInnerTexts(), ['Query a Past You', 'Simulate a Conversation']);
  assert.equal(await p.getByTestId('yourself-mode-text').getAttribute('aria-selected'), 'true', 'querying, to start with');
  assert.equal(await p.getByTestId('yourself-mode-note').innerText(), 'You type, and that you replies.');
  assert.deepEqual(await p.locator('.y-step-h').allInnerTexts(), ['Who are you querying?', 'Who will you be?']);
  // Which you: the slider the chat has, the oldest at the left and you now at the right; you now to start.
  const starts = p.locator('[data-testid=yourself-start] [data-testid=yourself-you]');
  await starts.nth(PAST.length).waitFor();
  assert.deepEqual(await starts.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), [...PAST].reverse().map(versionLabel).concat('You now'));
  assert.equal(await p.locator('[data-testid=yourself-start] [data-testid=yourself-version]').getAttribute('data-version'), 'now');
  assert.equal(await p.locator('[data-testid=yourself-start] [data-testid=yourself-you-label]').innerText(), 'You now');
  // Who you'll be: a few faces of people you text most, by name only (where and how much in the tooltip); the photo on
  // their card (Grace), else their initials, as Contacts draws someone with no photo (Alan). Two people: nothing more to
  // show, so no Show More.
  await p.locator('[data-testid=yourself-person]').nth(1).waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-person]').allInnerTexts(), ['Grace Hopper', 'Alan Turing']);
  assert.deepEqual(await p.locator('[data-testid=yourself-person]').evaluateAll((els) => els.map((e) => e.getAttribute('title'))), ['iMessage · 4 messages', 'iMessage · 1 message']);
  await p.locator('[data-testid=yourself-person]', { hasText: 'Grace Hopper' }).locator('img.y-contact').waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-person] .y-mono').evaluateAll((els) => els.map((e) => e.getAttribute('data-mono'))), ['AT']);
  assert.match(await p.locator('[data-testid=yourself-person] img.y-contact').getAttribute('src') ?? '', /^data:image\/jpeg;base64,/);
  assert.equal(await p.locator('button[data-action=yourself-more], button[data-action=yourself-all], button[data-action=yourself-less]').count(), 0);
  // Above them, first, the other yous: you can be one of them too. Drawn as on the slider: the oldest at the left, each
  // a small face and its year, named in full in the tooltip. Then the people, under "Or someone you text".
  assert.equal(await p.getByTestId('yourself-selves-head').innerText(), 'Another you');
  assert.equal(await p.getByTestId('yourself-people-head').innerText(), 'Or someone you text');
  assert.ok(await p.locator('[data-testid=yourself-start] [data-testid=yourself-self]').first().evaluate((you) =>
    !!(you.compareDocumentPosition(document.querySelector('[data-testid=yourself-start] [data-testid=yourself-person]')!) & Node.DOCUMENT_POSITION_FOLLOWING)), 'the yous before the people');
  assert.deepEqual(await p.locator('[data-testid=yourself-self]').allInnerTexts(), [...PAST].reverse());
  assert.deepEqual(await p.locator('[data-testid=yourself-self]').evaluateAll((els) => els.map((e) => e.getAttribute('title'))), [...PAST].reverse().map(versionLabel));
  // Who you'll be to start with: another you, not someone you text, the oldest, with you now on the slider. Start is
  // ready, and the line beside it says who.
  const oldest = PAST.at(-1)!;
  assert.deepEqual(await p.locator('[data-testid=yourself-self][aria-pressed=true]').allInnerTexts(), [oldest]);
  assert.equal(await p.locator('[data-testid=yourself-person][aria-pressed=true]').count(), 0);
  assert.equal(await p.getByTestId('yourself-summary').getAttribute('aria-label'), `You’ll be you from ${oldest}, texting you now.`);
  // At the bottom, the pick as the chat's toolbar will show it: that you, an arrow, the you on the slider.
  assert.deepEqual(await p.locator('.y-start-pair .y-start-pair-name, .y-start-pair .y-who-you').allInnerTexts(), [versionLabel(oldest), 'You now']);
  assert.ok(await p.locator('button[data-action=yourself-begin]').isEnabled());
  await look('yourself-start-few');
  // The slider moved onto that you: it can't text itself, so the other side becomes you now; and back.
  await starts.nth(0).click();
  assert.deepEqual(await p.locator('[data-testid=yourself-self][aria-pressed=true]').allInnerTexts(), ['Now']);
  await p.locator('[data-testid=yourself-start] [data-testid=yourself-you][data-version=now]').click();
  assert.deepEqual(await p.locator('[data-testid=yourself-self][aria-pressed=true]').allInnerTexts(), [oldest]);
  // Simulating instead: AI writes both sides, the same pick on the other side. Then back to querying.
  await p.getByTestId('yourself-mode-simulate').click();
  assert.equal(await p.getByTestId('yourself-mode-note').innerText(), 'AI writes both sides.');
  assert.deepEqual(await p.locator('.y-step-h').allInnerTexts(), ['Who are you querying?', 'Who’s on the other side?']);
  assert.equal(await p.getByTestId('yourself-summary').getAttribute('aria-label'), `AI writes both sides: you from ${oldest} and you now.`);
  await p.getByTestId('yourself-mode-text').click();
  assert.equal(await p.getByTestId('yourself-summary').getAttribute('aria-label'), `You’ll be you from ${oldest}, texting you now.`);
  // The lookup file is made while you pick someone, beside the conversations and not in the library.
  await p.locator('[data-testid=yourself-preparing]').waitFor({ state: 'detached' });
  assert.ok(fs.existsSync(path.join(sb.userData, 'yourself/known.db')));
  assert.ok(!fs.existsSync(path.join(sb.corpus, 'known.db')));
  await look('yourself-start');
  await p.emulateMedia({ colorScheme: 'dark' });
  await look('yourself-start-dark');
  await p.emulateMedia({ colorScheme: 'light' });
  // While the pictures were being found and made, each you showed a light passing over its place, not the year; then
  // its photo, or with none (2025) the year. The list of people and the lookup file's line were drawn as they loaded.
  await p.locator('[data-testid=yourself-you][data-version=now][data-picture=photo]').waitFor();
  await p.locator('[data-testid=yourself-you][data-version="2024"][data-picture=photo]').waitFor();
  const { seen, shown } = await p.evaluate(() => {
    const w = window as unknown as { seen: Record<string, string[]>; shown: Set<string> };
    return { seen: w.seen, shown: [...w.shown] };
  });
  assert.deepEqual(seen.now, ['loading+wait', 'photo']);
  assert.deepEqual(seen['2024'], ['loading+wait', 'photo']);
  assert.deepEqual(seen['2025'], ['loading+wait', 'none+year']);
  assert.ok(shown.includes('yourself-people-loading') && shown.includes('yourself-preparing'), shown.join(', '));
  // Simulating is AI's: Start takes AI's gradient and sparkle (querying a you keeps the plain one, with its arrow).
  const begin = p.locator('button[data-action=yourself-begin]');
  assert.ok(!(await begin.getAttribute('class'))!.includes('btn-ai'));
  await p.getByTestId('yourself-mode-simulate').click();
  await p.locator('[data-testid=yourself-person]', { hasText: 'Grace Hopper' }).click();
  assert.ok((await begin.getAttribute('class'))!.includes('btn-ai'));
  assert.equal(await p.getByTestId('yourself-step').count(), 2, 'the two choices, a box each');
  await look('yourself-start-simulate');
  await p.emulateMedia({ colorScheme: 'dark' });
  await look('yourself-start-simulate-dark');
  await p.emulateMedia({ colorScheme: 'light' });
  await p.getByTestId('yourself-mode-text').click();
});

test('you type as them; the reply is written as you, from lookups in your library, and reworded against your real texts', async () => {
  const p = run.page;
  plan('codex', ANSWERS);
  // Grace, then Start: the chat with her, you now replying.
  await p.locator('[data-testid=yourself-person]', { hasText: 'Grace Hopper' }).click();
  assert.equal(await p.getByTestId('yourself-summary').getAttribute('aria-label'), 'You’ll be Grace Hopper, texting you now.');
  await p.locator('button[data-action=yourself-begin]').click();
  await p.locator('[data-testid=yourself-start]').waitFor({ state: 'detached' });
  // The real thread first: theirs on the right as the one typing, yours on the left.
  await p.locator('[data-testid=yourself-real]').nth(3).waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-real]').allInnerTexts(),
    ['are you coming to the lake in July?', 'yes!! driving up friday', 'Are we still on for dinner at Tasca on Friday?', 'Yes! 7:30, I booked a table.']);
  assert.ok(await p.evaluate(() => (window as unknown as { shown: Set<string> }).shown.has('yourself-loading')), 'texts\' shapes while the chat loaded');
  assert.equal(await p.locator('[data-testid=yourself-loading]').count(), 0);
  assert.match(await p.locator('[data-testid=yourself-real]').first().getAttribute('class') ?? '', /\bthem\b/);
  assert.equal(await p.locator('[data-testid=yourself-note]').count(), 0, 'you now: nothing to say about a cutoff');
  // At the top, who texts whom: Grace, then the you who replies. In the box, Grace's picture: you type as her.
  assert.equal(await p.getByTestId('yourself-pair').getAttribute('aria-label'), 'Grace Hopper texting you now');
  assert.equal(await p.locator('[data-testid=yourself-pair] img.y-contact').count(), 1);
  assert.equal(await p.getByTestId('yourself-pair-you').innerText(), 'You now');
  assert.equal(await p.locator('[data-testid=yourself-auto] img.y-contact').count(), 1);
  // Under it, the faces of who replies, said by a word before them as Messages has To:; the oldest at the left and you
  // now at the right, each named in full when it's the one picked.
  assert.equal(await p.getByTestId('yourself-replying').innerText(), 'Replying');
  const yous = p.locator('[data-testid=yourself-you]');
  assert.deepEqual(await yous.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), [...PAST].reverse().map(versionLabel).concat('You now'));
  assert.deepEqual(await yous.allInnerTexts(), [...PAST].reverse().concat('Now'));
  assert.equal(await p.locator('[data-testid=yourself-version]').getAttribute('data-version'), 'now');
  assert.equal(await p.locator('[data-testid=yourself-you-label]').innerText(), 'You now');
  // Nothing typed yet: ideas for what to text as Grace, three at a time on one short line. Over one, a bubble with all of
  // it and where it came from.
  const ideas = p.locator('[data-testid=yourself-ideas]');
  const idea = p.locator('[data-testid=yourself-idea]');
  await ideas.waitFor();
  assert.equal(await ideas.getAttribute('aria-label'), 'Ideas to text as Grace');
  assert.equal(await idea.count(), 3);
  assert.ok((await ideas.boundingBox())!.height <= 28, 'one short line');
  const tops = await idea.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  assert.ok(tops.every((t) => t === tops[0]), 'side by side');
  const texts = async () => idea.allInnerTexts();
  const first = await texts();
  const peek = p.locator('[data-testid=yourself-idea-peek]');
  const shownPeek = async (i: number) => {
    await p.waitForFunction((n) => getComputedStyle(document.querySelectorAll('[data-testid=yourself-idea-peek]')[n]).opacity === '1', i);
    return peek.nth(i);
  };
  assert.equal(await peek.first().evaluate((e) => getComputedStyle(e).opacity), '0', 'no bubble until the pointer is over one');
  assert.deepEqual(await peek.locator('.y-peek-text').allInnerTexts(), first, 'all of each');
  assert.ok((await peek.locator('.y-peek-why').allInnerTexts()).every((w) => w.trim()), 'each says where it came from');
  await look('yourself-ideas');
  await idea.nth(1).hover();
  const over = (await (await shownPeek(1)).boundingBox())!;
  assert.ok(over.y + over.height <= (await idea.nth(1).boundingBox())!.y, 'above the idea');
  await look('yourself-ideas-peek');
  await p.locator('[data-testid=yourself-ideas-more]').click();
  const next = await texts();
  assert.equal(next.length, 3);
  assert.ok(next.every((t) => !first.includes(t)), 'Other Ideas: the next three');
  // A pick goes in the box to change, and nothing is sent. The row stays, the pick shown as chosen: another swaps it,
  // and the chosen one again takes it back out.
  const box = p.locator('[data-testid=yourself-input]');
  const pressed = async () => idea.evaluateAll((els) => els.map((e) => e.getAttribute('aria-pressed')));
  await idea.first().click();
  assert.equal(await box.inputValue(), next[0]);
  assert.equal(calls().length, 0);
  assert.deepEqual(await pressed(), ['true', 'false', 'false']);
  assert.equal(await idea.first().locator('.y-idea-undo').count(), 1, 'the chosen one has its ×');
  await look('yourself-ideas-chosen');
  await idea.nth(1).click();
  assert.equal(await box.inputValue(), next[1]);
  assert.deepEqual(await pressed(), ['false', 'true', 'false']);
  await idea.nth(1).click();
  assert.equal(await box.inputValue(), '');
  assert.deepEqual(await pressed(), ['false', 'false', 'false']);
  // Changed in the box, it's yours: the ideas step aside, and come back when the box is empty again.
  await idea.first().click();
  await box.fill(`${next[0]} tonight`);
  await ideas.waitFor({ state: 'detached' });
  await box.fill('');
  await ideas.waitFor();
  // The bulb hides them, and brings them back.
  const bulb = p.locator('[data-testid=yourself-ideas-toggle]');
  assert.equal(await bulb.getAttribute('aria-pressed'), 'true');
  await bulb.click();
  await ideas.waitFor({ state: 'detached' });
  await bulb.click();
  await ideas.waitFor();
  await p.locator('[data-testid=yourself-input]').fill('what time was that dinner again');
  await p.locator('[data-testid=yourself-input]').press('Enter');
  await ideas.waitFor({ state: 'detached' }); // something's typed: they step back
  await p.locator('[data-testid=yourself-reply]').nth(1).waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-reply]').allInnerTexts(), ['7:30 friday!', 'booked a table'], 'a text a line');
  // The lookup file was ready: no "Getting your library ready" for the quick look, only what the reply was doing.
  const said = await stages();
  assert.ok(said.length > 0 && said.every(isVerb), said.join(' | '));
  assert.deepEqual(await p.locator('[data-testid=yourself-typed]').allInnerTexts(), ['what time was that dinner again']);
  assert.equal(await p.locator('[data-testid=yourself-typed] .y-avatar.theirs img.y-contact').count(), 1, 'her picture beside what you typed as her');
  // What it looked up isn't shown, only a way to have another; it's kept with the conversation (below).
  assert.equal(await p.locator('[data-testid=yourself-thread] .lookups').count(), 0);
  assert.doesNotMatch(await p.locator('[data-testid=yourself-thread]').innerText(), /looked|search|query|rows|first written/i);
  assert.equal(await p.getByTestId('yourself-again').innerText(), 'Write Another');
  await look('yourself-reply');

  // Three model calls made it, all to your model (Codex), not your assistant (Claude Code), each with instructions of its
  // own in place of Codex's, and no tools: the lookups ran in the app.
  const made = calls();
  assert.equal(made.length, 3);
  assert.equal((await snapOf(p)).ask.settings.provider, 'claude-code', 'your assistant is Claude Code');
  assert.ok(made.every((c) => c.who === 'codex' && c.args.some((a) => a.startsWith('model_instructions_file='))
    && c.args.includes('include_environment_context=false')));
  assert.match(made[0].system, /^You are Ada Lovelace\. Below is one of your text conversations/);
  assert.match(made[0].system, /Sources: imessage \(chats\); documents; calendar \(events\); photos/);
  assert.match(made[0].prompt, /Grace Hopper: what time was that dinner again\nNow: \d{4}-\d\d-\d\d \d\d:\d\d\n\nADA LOVELACE:$/);
  assert.match(made[1].prompt, /~ title=Dinner with Grace/);
  assert.match(made[2].system, /^You are rewriting a draft text message so that it reads as Ada Lovelace's own\./);
  assert.match(made[2].prompt, /REAL \(4 of 4 messages/);
  // Each call's text is the call before's, then what its lookups added.
  assert.ok(made[1].prompt.startsWith(made[0].prompt));

  // Kept on this Mac, beside the app's other conversations; and it's there again after leaving the page.
  const [c] = saved();
  assert.equal(c.version, 'now');
  assert.equal(c.turns[0].reply, '7:30 friday!\nbooked a table');
  assert.equal(c.turns[0].draft, '7:30 on Friday, I booked it');
  assert.deepEqual(c.turns[0].lookups.map((l) => [l.tool, l.rows]), [['FIND', 1], ['SQL', 2]]);
  assert.match(c.turns[0].lookups[1].result, /~ title=Dinner with Grace/);
  // Coming back to the page is coming back to it as it was: the people and the chat there at once, nothing loading
  // again from empty (each is a read of the whole library), and no "getting ready" line once the lookup file was ready.
  for (const away of ['nav-home', 'nav-ask']) {
    await p.evaluate(() => (window as unknown as { shown: Set<string> }).shown.clear());
    await p.locator(`[data-testid=${away}]`).click();
    await p.locator('[data-testid=yourself]').waitFor({ state: 'detached' });
    await p.locator('[data-testid=nav-yourself]').click();
    await p.locator('[data-testid=yourself]').waitFor();
    assert.deepEqual(await p.locator('[data-testid=yourself-reply]').allInnerTexts(), ['7:30 friday!', 'booked a table'], 'the chat at once');
    assert.equal(await p.locator('[data-testid=yourself-start]').count(), 0, 'the chat, not the start page');
    assert.equal(await p.locator('[data-testid=yourself-name]').innerText(), 'Grace Hopper');
    await p.waitForTimeout(600); // the quiet look again comes and goes
    assert.deepEqual(await p.evaluate(() => [...(window as unknown as { shown: Set<string> }).shown]), [], 'nothing drawn as loading');
    assert.deepEqual(await p.locator('[data-testid=yourself-reply]').allInnerTexts(), ['7:30 friday!', 'booked a table']);
  }
  // Every control in the chat's toolbar takes a real click (Change… once didn't: the toolbar moved the window).
  assert.deepEqual(await undraggable(p), [], 'toolbar controls a click reaches');
  // Change… goes back to the start page with the chat's choices picked; Back to Chat, to the chat as it was.
  await p.locator('button[data-action=yourself-change]').click();
  await p.getByTestId('yourself-start').waitFor();
  assert.equal(await p.locator('[data-testid=yourself-person][aria-pressed=true]').innerText(), 'Grace Hopper');
  assert.equal(await p.locator('[data-testid=yourself-start] [data-testid=yourself-version]').getAttribute('data-version'), 'now');
  assert.equal(await p.getByTestId('yourself-summary').getAttribute('aria-label'), 'You’ll be Grace Hopper, texting you now.');
  assert.equal(await p.getByTestId('yourself-pair').count(), 0);
  await look('yourself-change');
  await p.locator('button[data-action=yourself-back]').click();
  await p.locator('[data-testid=yourself-reply]').nth(1).waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-reply]').allInnerTexts(), ['7:30 friday!', 'booked a table']);
  // Or switch right in the chat: the name at the top opens everyone to text as. Alan, then Grace again, as she was.
  assert.deepEqual(await menuPeople(), ['Grace Hopper\niMessage · 4 messages', 'Alan Turing\niMessage · 1 message']);
  await p.getByTestId('yourself-who').click();
  await look('yourself-menu');
  await p.locator('[data-testid=yourself-menu] [data-testid=yourself-person]', { hasText: 'Alan Turing' }).click();
  await p.getByTestId('yourself-menu').waitFor({ state: 'detached' });
  assert.equal(await p.getByTestId('yourself-name').innerText(), 'Alan Turing');
  await p.getByTestId('yourself-who').click();
  await p.locator('[data-testid=yourself-menu] [data-testid=yourself-person]', { hasText: 'Grace Hopper' }).click();
  await p.locator('[data-testid=yourself-reply]').nth(1).waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-reply]').allInnerTexts(), ['7:30 friday!', 'booked a table']);
});

test('you on December 15 of a past year: the thread and the library stop there, and the page says so', async () => {
  const p = run.page;
  fs.rmSync(path.join(sb.root, 'calls.jsonl'), { force: true });
  // Asked about a dinner that hasn't happened: it searches, finds nothing, and says so.
  plan('codex', { answer: 'FIND: Tasca', when: [{ has: 'DRAFT:', answer: 'what dinner lol' }, { has: '\n~ ', answer: 'What dinner?' }] });
  await p.locator('[data-testid=yourself-you][data-version="2024"]').click();
  await p.locator('[data-testid=yourself-you-label]', { hasText: 'You on December 15, 2024' }).waitFor();
  await p.locator('[data-testid=yourself-note]', { hasText: 'You on December 15, 2024. Knows nothing after that day.' }).waitFor();
  // Another you is another conversation: what was typed to you now isn't here, and the real thread ends in 2024.
  await p.locator('[data-testid=yourself-real]').nth(1).waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-real]').allInnerTexts(), ['are you coming to the lake in July?', 'yes!! driving up friday']);
  assert.equal(await p.locator('[data-testid=yourself-typed]').count(), 0);
  // Ideas for that you: the chat as it stood then (quiet since June) and that December, not this one.
  await p.locator('[data-testid=yourself-ideas]').waitFor();
  const past = p.locator('[data-testid=yourself-idea]');
  assert.equal(await past.first().innerText(), 'omg hi, it\'s been forever. what\'s new?');
  const why = p.locator('[data-testid=yourself-idea-peek] .y-peek-why');
  assert.equal(await why.first().innerText(), 'You last texted in June 2024');
  assert.match(await why.nth(1).innerText(), /^It's /);
  // Alan hadn't written yet: still listed, last, and said so.
  assert.deepEqual(await menuPeople(), ['Grace Hopper\niMessage · 2 messages', 'Alan Turing\niMessage · no messages yet then']);
  await p.locator('[data-testid=yourself-input]').fill('what time was that dinner again');
  await p.locator('[data-testid=yourself-send]').click();
  await p.locator('[data-testid=yourself-reply]').waitFor();
  assert.deepEqual(await p.locator('[data-testid=yourself-reply]').allInnerTexts(), ['what dinner lol']);
  assert.match(await p.locator('[data-testid=yourself-since]').innerText(), /^Sun, Dec 15, 2024 at \d+:\d\d [AP]M$/, 'the day, in full, where what you typed begins');
  assert.deepEqual(saved().find((c) => c.version === '2024')!.turns[0].lookups.map((l) => l.rows), [0], 'the dinner texts are from 2026');
  const made = calls();
  assert.match(made[0].system, /It is now 2024-12-1[56] \d\d:\d\d UTC/);
  assert.doesNotMatch(made[0].prompt, /Tasca|booked a table/);
  assert.match(made[2].prompt, /REAL \(2 of 2 messages, 2024-06-01 to 2024-06-01\)/, 'reworded against how you texted then');
  assert.doesNotMatch(made[2].prompt, /Tasca/);
  assert.deepEqual(saved().map((c) => c.version).sort(), ['2024', 'now']);
  await look('yourself-past');

  // Back to you now: that conversation is as it was left.
  await p.locator('[data-testid=yourself-you][data-version=now]').click();
  await p.locator('[data-testid=yourself-reply]').nth(1).waitFor();
  assert.equal(await p.locator('[data-testid=yourself-note]').count(), 0);
});

test('each you has a picture of you from the months up to its day; the slider is dragged, keyed, and its photo chosen', async () => {
  const p = run.page;
  const slider = p.locator('[data-testid=yourself-version]');
  const you = (v: string) => p.locator(`[data-testid=yourself-you][data-version="${v}"]`);
  const selected = () => slider.getAttribute('data-version');
  // You now and 2024 have photos your face is named in; 2025 has none, and the year stands in.
  await p.locator('[data-testid=yourself-you][data-version=now][data-picture=photo] img').waitFor();
  await you('2024').locator('img').waitFor();
  assert.equal(await you('2025').getAttribute('data-picture'), 'none');
  assert.equal(await you('2025').locator('.y-mark').getAttribute('data-mark'), '\u201925');
  // The pictures are made on this Mac, small and square, and kept beside the conversations.
  assert.ok(fs.readdirSync(path.join(sb.userData, 'yourself/pictures')).filter((f) => f.endsWith('.jpg')).length >= 2);
  // As large as it's drawn at most (the large picture under the pointer, on a Retina screen), and a small photo's cut
  // kept as it is rather than blown up.
  assert.deepEqual(await you('2024').locator('img').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]), [392, 392]);
  const small = await you('now').locator('img').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  assert.ok(small[0] === small[1] && small[0] < 96, `cut from a 96-pixel photo: ${small}`);
  // The picture is beside what that you wrote, and adds nothing to its words.
  assert.equal(await p.locator('[data-testid=yourself-reply] .y-avatar img').count(), 1, 'on the last text of the reply');
  assert.deepEqual(await p.locator('[data-testid=yourself-reply]').allInnerTexts(), ['7:30 friday!', 'booked a table']);
  await look('yourself-slider-now');

  // Dragged from you now to the left: it settles on the you it's let go over.
  const from = (await you('now').boundingBox())!;
  const to = (await you('2025').boundingBox())!;
  await p.mouse.move(from.x + from.width / 2, from.y + 30);
  await p.mouse.down();
  await p.mouse.move(to.x + to.width / 2 + 20, to.y + 30, { steps: 6 });
  assert.equal(await p.locator('[data-testid=yourself-you-label]').innerText(), 'You on December 15, 2025', 'named as it passes, before it is let go');
  assert.equal(await selected(), 'now', 'not picked until it is let go');
  await p.mouse.up();
  assert.equal(await selected(), '2025');
  await p.locator('[data-testid=yourself-note]', { hasText: 'December 15, 2025' }).waitFor();
  assert.equal(await p.locator('[data-testid=yourself-typed]').count(), 0, 'its own conversation');
  await look('yourself-slider-no-photo');
  // The arrow keys move it a you at a time, and stop at the ends.
  await slider.focus();
  await p.keyboard.press('ArrowLeft');
  assert.equal(await selected(), '2024');
  await p.keyboard.press('ArrowLeft');
  assert.equal(await selected(), '2024');
  assert.equal(await slider.getAttribute('aria-valuetext'), 'You on December 15, 2024');

  // Return does what a click on it does: its other photos, in reach of the keyboard; Esc puts you back on the slider.
  await p.keyboard.press('Enter');
  await p.locator('[data-testid=yourself-photos]').waitFor();
  await p.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'yourself-photo');
  await p.keyboard.press('Escape');
  await p.locator('[data-testid=yourself-photos]').waitFor({ state: 'detached' });
  await p.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'yourself-version');

  // Clicking the you that's picked offers its other photos: the ones up to its day, not the one from after it.
  await you('2024').click();
  const photos = p.locator('[data-testid=yourself-photos] [data-testid=yourself-photo]');
  await photos.nth(1).locator('img').waitFor();
  assert.equal(await photos.count(), 2);
  assert.equal(await photos.first().getAttribute('aria-pressed'), 'true');
  await look('yourself-slider-photos');
  const before = await you('2024').locator('img').getAttribute('src');
  await photos.nth(1).click();
  await p.locator('[data-testid=yourself-photos]').waitFor({ state: 'detached' });
  await p.waitForFunction((was) => document.querySelector('[data-testid=yourself-you][data-version="2024"] img')?.getAttribute('src') !== was, before);
  const picksFile = path.join(sb.userData, 'yourself/portraits.json');
  for (let i = 0; i < 50 && !fs.existsSync(picksFile); i++) await p.waitForTimeout(100);
  assert.deepEqual(JSON.parse(fs.readFileSync(picksFile, 'utf8')), { 2024: 'me-4' });
  assert.equal(await p.locator('[data-testid=yourself-reply] .y-avatar img').getAttribute('src'), await you('2024').locator('img').getAttribute('src'), 'the same picture beside its reply');
  // Away and back: the pick is the one shown.
  await p.locator('[data-testid=nav-general]').click();
  await p.locator('[data-testid=nav-yourself]').click();
  assert.equal(await you('2024').locator('img').getAttribute('src') !== before, true);
  // With motion allowed, a click doesn't jump: the picture grows through the sizes between, a frame at a time, and comes
  // to rest exactly on it.
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  const sizes = p.evaluate(() => new Promise<number[]>((done) => {
    const el = document.querySelector('[data-testid=yourself-you][data-version=now]') as HTMLElement;
    const seen: number[] = [];
    const t0 = performance.now();
    const frame = () => {
      seen.push(Number(el.style.getPropertyValue('--k')));
      const t = performance.now() - t0;
      if (t < 1200 || (t < 6000 && seen.at(-1) !== 1)) requestAnimationFrame(frame); // a busy Mac takes longer to come to rest
      else done(seen);
    };
    requestAnimationFrame(frame);
  }));
  await you('now').click();
  const k = await sizes;
  await p.emulateMedia({ reducedMotion: 'reduce' });
  const moving = k.filter((x) => x > 0.02 && x < 0.98);
  if (process.env.UMP_SHOTS) console.log(`slider frames: ${k.length}, in between: ${moving.length}, peak ${Math.max(...k).toFixed(3)}, ${k.map((x) => x.toFixed(2)).join(' ')}`);
  assert.ok(moving.length >= 5, `it passes through sizes in between (${moving.length} frames)`);
  assert.equal(k.at(-1), 1, 'and rests on it');
  await p.locator('[data-testid=yourself-reply]').nth(1).waitFor();
  assert.equal(await selected(), 'now');
  assert.deepEqual(run.errors, []);
});

// Under the pointer: the large picture's card, whether it's showing, and how lit each you is (--h, 0 to 1).
const peekCard = () => run.page.locator('[data-testid=yourself-peek]').evaluate((el: HTMLElement) => ({
  visible: getComputedStyle(el).visibility === 'visible' && Number(getComputedStyle(el).opacity) > 0, opacity: Number(getComputedStyle(el).opacity), version: el.dataset.version ?? null,
}));
const lit = () => run.page.locator('[data-testid=yourself-you]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-version'), Number((e as HTMLElement).style.getPropertyValue('--h'))])));

test('under the pointer a you lights up and is shown large; moving along shows the next, and it goes when the pointer does', async () => {
  const p = run.page;
  const slider = p.locator('[data-testid=yourself-version]');
  const you = (v: string) => p.locator(`[data-testid=yourself-you][data-version="${v}"]`);
  const face = async (v: string) => (await you(v).locator('.y-face').boundingBox())!;
  const over = async (v: string, steps = 4) => {
    const b = await face(v);
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps });
  };
  const away = async () => {
    const b = (await p.locator('[data-testid=yourself-thread]').boundingBox())!;
    await p.mouse.move(b.x + b.width / 2, b.y + b.height - 20, { steps: 3 });
  };
  const peek = p.locator('[data-testid=yourself-peek]');
  const shown = peek.locator('.y-peek-layer.on');
  await away();
  assert.equal((await peekCard()).visible, false);

  // Over 2024: it lights up, its neighbour a little, the far one not at all; and its picture is shown large beneath.
  await over('2024');
  assert.deepEqual(await peekCard(), { visible: true, opacity: 1, version: '2024' });
  assert.equal(await peek.locator('[data-testid=yourself-peek-name]').innerText(), 'You on December 15, 2024');
  assert.equal(await shown.getAttribute('data-version'), '2024');
  assert.equal(await shown.locator('img').getAttribute('src'), await you('2024').locator('img').getAttribute('src'), 'the same picture, large');
  const large = (await shown.boundingBox())!;
  const small = await face('2024');
  assert.ok(large.width >= 190 && large.width >= 3.5 * small.width, `large: ${large.width} points across, against ${small.width}`);
  const h = await lit();
  assert.ok(h['2024'] > 0.98 && h['2025'] > 0.05 && h['2025'] < h['2024'] && h.now === 0, JSON.stringify(h));
  assert.equal(await slider.getAttribute('data-version'), 'now', 'looking is not picking');
  assert.equal(await p.locator('[data-testid=yourself-you-label]').innerText(), 'You now');
  await look('yourself-hover-photo');

  // On to 2025, which has no photo: the card says so, with the year, rather than looking as if it's still coming.
  await over('2025');
  assert.equal((await peekCard()).version, '2025');
  assert.equal(await peek.locator('[data-testid=yourself-peek-name]').innerText(), 'You on December 15, 2025');
  assert.equal(await shown.getAttribute('data-picture'), 'none');
  assert.equal(await shown.locator('.y-mark').getAttribute('data-mark'), '\u201925');
  assert.equal(await shown.locator('.y-peek-none').innerText(), 'No photo');
  assert.equal(await shown.locator('.y-wait').count(), 0);
  await look('yourself-hover-no-photo');
  // The one that's picked says what a click on it does.
  await over('now');
  assert.match(await peek.innerText(), /You now\s+Click to choose another photo/);

  // The pointer gone: nothing lit, no card.
  await away();
  assert.equal((await peekCard()).visible, false);
  assert.deepEqual(Object.values(await lit()), UNLIT());

  // The chooser open: no card over it, wherever the pointer goes along the row; closed, it's back.
  await you('now').click();
  await p.locator('[data-testid=yourself-photos]').waitFor();
  assert.equal((await peekCard()).visible, false);
  await over('2024');
  assert.equal((await peekCard()).visible, false);
  assert.deepEqual(Object.values(await lit()), UNLIT());
  await look('yourself-hover-chooser');
  await p.locator('[data-testid=yourself-you-label]').click();
  await p.locator('[data-testid=yourself-photos]').waitFor({ state: 'detached' });
  await over('2025');
  assert.equal((await peekCard()).version, '2025');
  await away();

  // With motion allowed it's never a jump: the light and the card come up through the values between, a frame at a
  // time; moving from one you to the next, the card glides along without fading out; and it fades away when the pointer
  // goes.
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  const sample = (ms: number) => p.evaluate((ms) => new Promise<{ h: number; opacity: number; x: number }[]>((done) => {
    const stop = document.querySelector('[data-testid=yourself-you][data-version="2024"]') as HTMLElement;
    const card = document.querySelector('[data-testid=yourself-peek]') as HTMLElement;
    const seen: { h: number; opacity: number; x: number }[] = [];
    const t0 = performance.now();
    const frame = () => {
      const visible = card.style.visibility === 'visible';
      seen.push({ h: Number(stop.style.getPropertyValue('--h')), opacity: visible ? Number(card.style.opacity) : 0, x: new DOMMatrix(card.style.transform || 'none').m41 });
      if (performance.now() - t0 < ms) requestAnimationFrame(frame);
      else done(seen);
    };
    requestAnimationFrame(frame);
  }), ms);
  const between = (xs: number[]) => xs.filter((x) => x > 0.02 && x < 0.98).length;
  let frames = sample(900);
  await over('2024', 1);
  const coming = await frames;
  assert.ok(between(coming.map((f) => f.h)) >= 5, `the light comes up gradually (${coming.map((f) => f.h.toFixed(2)).join(' ')})`);
  assert.ok(between(coming.map((f) => f.opacity)) >= 3, `the card fades in (${coming.map((f) => f.opacity.toFixed(2)).join(' ')})`);
  assert.ok(coming.at(-1)!.h > 0.98 && coming.at(-1)!.opacity === 1, 'and comes to rest lit');
  frames = sample(900);
  await over('2025', 8);
  const along = await frames;
  const xs = along.map((f) => f.x);
  assert.ok(Math.min(...along.map((f) => f.opacity)) === 1, `no fading out between one you and the next (${along.map((f) => f.opacity.toFixed(2)).join(' ')})`);
  assert.ok(new Set(xs.map((x) => x.toFixed(1))).size >= 6 && xs.at(-1)! > xs[0], `the card glides along (${xs.map((x) => x.toFixed(0)).join(' ')})`);
  frames = sample(900);
  await away();
  const going = await frames;
  assert.ok(between(going.map((f) => f.opacity)) >= 3, `the card fades away (${going.map((f) => f.opacity.toFixed(2)).join(' ')})`);
  assert.equal(going.at(-1)!.opacity, 0);
  await p.emulateMedia({ reducedMotion: 'reduce' });
  if (SHOTS) console.log(`hover frames: in ${coming.length}, along ${along.length}, out ${going.length}`);
  assert.equal(await slider.getAttribute('data-version'), 'now');
  assert.deepEqual(run.errors, []);
});

test('a reply that fails says why, with Try Again; Start Over clears what was typed, not the real thread', async () => {
  const p = run.page;
  plan('codex', { fail: 'unexpected status 401 Unauthorized: Your authentication token has expired.' });
  await p.locator('[data-testid=yourself-input]').fill('are you free saturday');
  await p.locator('[data-testid=yourself-input]').press('Enter');
  await p.locator('[data-testid=yourself-error]').waitFor();
  assert.match(await p.locator('[data-testid=yourself-error-text]').innerText(), /sign/i);
  assert.equal(await p.locator('[data-testid=yourself-typed]').count(), 2, 'what you typed stays');
  plan('codex', { answer: 'yeah saturday works' });
  await p.locator('button[data-action=yourself-retry]').click();
  await p.locator('[data-testid=yourself-reply]', { hasText: 'yeah saturday works' }).waitFor();
  assert.equal(await p.locator('[data-testid=yourself-error]').count(), 0);
  // The earlier turn went with it: what was said before is part of the chat it reads.
  assert.match(calls().at(-1)!.prompt, /ADA LOVELACE:\n7:30 friday!\nbooked a table\n\nTHEM:\n\[[^\]]+\] Grace Hopper: are you free saturday/);

  await p.locator('[data-testid=yourself-reset]').click();
  assert.match(await p.locator('[data-testid=yourself-reset-confirm]').innerText(), /leaves this chat and is archived on this Mac/);
  await p.locator('[data-testid=yourself-reset-confirm] button[data-action=confirm]').click();
  await p.locator('[data-testid=yourself-typed]').first().waitFor({ state: 'detached' });
  assert.equal(await p.locator('[data-testid=yourself-real]').count(), 4);
  assert.deepEqual(saved().map((c) => c.version), ['2024']);
  // Nothing typed or written is lost: the conversation Started Over is in the archive whole, and the log has every turn,
  // the failed reply and the one written again among them.
  const dir = path.join(sb.userData, 'yourself');
  const [kept] = fs.readdirSync(path.join(dir, 'archive')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, 'archive', f), 'utf8')) as YConversation);
  assert.deepEqual(kept.turns.map((t) => [t.texts[0].text, t.reply]), [['what time was that dinner again', '7:30 friday!\nbooked a table'], ['are you free saturday', 'yeah saturday works']]);
  const log = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
  const turns = log.filter((e) => e.event === 'turn' && e.conversation === kept.id);
  assert.deepEqual(turns.map((e) => [(e.typed as { text: string }[])[0].text, e.reply, !!e.error, e.again]),
    [['what time was that dinner again', '7:30 friday!\nbooked a table', false, false], ['are you free saturday', null, true, false], ['are you free saturday', 'yeah saturday works', false, true]]);
  assert.deepEqual(log.filter((e) => e.event === 'start-over').map((e) => [e.conversation, e.turns]), [[kept.id, 2]]);
});

test('your model on Claude Code, with your account or a key: it writes the reply on the model picked for it, and your assistant stays as it is', async () => {
  const p = run.page;
  const ask = async () => (await snapOf(p)).ask.settings;
  const before = await ask();
  assert.match(await p.getByTestId('yourself-provider').innerText(), /Codex · GPT-6\.2 Sol/);
  const runsOn = async (who: string, model?: string) => {
    await p.getByTestId('nav-ai').click();
    await p.getByTestId('ai-your-model-pick').selectOption(who);
    if (model) await p.getByTestId('yours-model').selectOption(model);
    for (let i = 0; i < 100 && ((await ask()).yours !== who || (model && (await ask()).yourModels?.[who as 'codex'] !== model)); i++) await p.waitForTimeout(50);
    await p.getByTestId('nav-yourself').click();
    await p.getByTestId('yourself-input').waitFor();
  };
  const reply = async (text: string) => {
    plan('claude', { answer: text });
    const n = calls().length;
    await p.getByTestId('yourself-input').fill('are you around?');
    await p.getByTestId('yourself-input').press('Enter');
    await p.getByTestId('yourself-reply').filter({ hasText: text }).waitFor();
    const made = calls().slice(n) as unknown as { who: string; args: string[] }[];
    return { who: [...new Set(made.map((c) => c.who))], models: [...new Set(made.map((c) => c.args[c.args.indexOf('--model') + 1]))] };
  };
  plan('codex', { answer: 'not from here' });

  await runsOn('claude-code', 'claude-opus-5-5');
  await p.getByTestId('yourself-provider').filter({ hasText: 'Claude Code · Opus 5.5' }).waitFor();
  assert.deepEqual(await reply('around till six'), { who: ['claude'], models: ['claude-opus-5-5'] });

  // A key: asked for right there, then Anthropic's data settings for keys, checked on their own.
  await runsOn('anthropic');
  await p.getByTestId('agent-need').getByText('Anthropic API key').first().waitFor();
  await p.getByTestId('yourself-input').fill('hello?');
  assert.equal(await p.getByTestId('yourself-send').isDisabled(), true);
  await p.evaluate(() => (window as unknown as { api: { ask(x: object): Promise<unknown> } }).api.ask({ op: 'set-key', kind: 'anthropic', key: 'sk-ant-made-up' }));
  await p.getByTestId('agent-need').waitFor({ state: 'detached' });
  await p.getByTestId('yourself-send').click();
  await confirmClaudeSheet(p);
  await p.getByTestId('yourself-reply').filter({ hasText: 'around till six' }).nth(1).waitFor();
  assert.deepEqual(await reply('sure, call me'), { who: ['claude'], models: ['claude-opus-5-6'] });

  // Saved as its own; your assistant's pick and models are what they were.
  const now = await ask();
  assert.deepEqual([now.provider, now.models], [before.provider, before.models]);
  assert.deepEqual([now.yours, now.yourModels], ['anthropic', { 'claude-code': 'claude-opus-5-5' }]);
  const kept = saved().find((c) => c.version === 'now')!;
  assert.deepEqual(kept.turns.map((t) => [t.provider, t.model]), [['claude-code', 'claude-opus-5-5'], ['anthropic', 'claude-opus-5-6'], ['anthropic', 'claude-opus-5-6']]);

  await runsOn('codex');
  await p.getByTestId('yourself-provider').filter({ hasText: 'Codex · GPT-6.2 Sol' }).waitFor();
  await p.getByTestId('yourself-reset').click();
  await p.locator('[data-testid=yourself-reset-confirm] button[data-action=confirm]').click();
  await p.getByTestId('yourself-typed').first().waitFor({ state: 'detached' });
  assert.deepEqual(run.errors, []);
});

test('a simulated partner runs one exchange by default or the chosen count, using the topic and chat as of its date', async () => {
  const p = run.page;
  await p.locator('[data-testid=yourself-you][data-version="2025"]').click();
  await p.locator('[data-testid=yourself-real]').nth(1).waitFor();
  const automatic = p.getByTestId('yourself-auto');
  const start = p.getByTestId('yourself-simulate');
  await p.getByTestId('yourself-input').fill('my unsent text');
  const typing = (await p.locator('.composer-box').boundingBox())!.height;
  assert.equal(await automatic.getAttribute('aria-pressed'), 'false');
  await automatic.click();
  assert.equal(await automatic.getAttribute('aria-pressed'), 'true');
  const exchanges = p.getByRole('spinbutton', { name: 'Exchanges' });
  assert.equal(await exchanges.inputValue(), '1');
  assert.equal(await start.getAttribute('title'), 'Run 1 exchange');
  assert.equal(await p.locator('.y-count').innerText(), 'exchange');
  // The topic, the count and Run share the one field: the field is no taller than when typing (the ideas sit above it).
  assert.equal((await p.locator('.composer-box').boundingBox())!.height, typing);
  // With AI writing their side the ideas stay, as topics: a pick goes in the topic field, and picked again comes out.
  const ideas = p.locator('[data-testid=yourself-ideas]');
  const idea = p.locator('[data-testid=yourself-idea]');
  await ideas.waitFor();
  assert.equal(await ideas.getAttribute('aria-label'), 'Ideas for Grace to bring up');
  const topicIdea = await idea.first().innerText();
  await idea.first().click();
  assert.equal(await p.getByTestId('yourself-topic').inputValue(), topicIdea);
  assert.equal(await idea.first().getAttribute('aria-pressed'), 'true');
  await look('yourself-simulate-ideas');
  await idea.first().click();
  assert.equal(await p.getByTestId('yourself-topic').inputValue(), '');
  const more = p.getByRole('button', { name: 'One more exchange' });
  const fewer = p.getByRole('button', { name: 'One fewer exchange' });
  assert.ok(await fewer.isDisabled());
  await more.click();
  await more.click();
  assert.equal(await exchanges.inputValue(), '3');
  assert.equal(await p.locator('.y-count').innerText(), 'exchanges');
  await fewer.click();
  await fewer.click();
  assert.equal(await exchanges.inputValue(), '1');
  assert.ok(await fewer.isDisabled());
  await p.getByTestId('yourself-topic').fill('organizing a picnic');
  await look('yourself-simulate-ready');
  const before = calls().length;
  plan('codex', { answer: 'yes, I can bring snacks', when: [{ has: 'Write one incoming text', answer: 'want to pack lunch?' }] });
  await start.click();
  await p.getByTestId('yourself-reply').first().waitFor();
  await start.waitFor();
  assert.equal(await p.getByTestId('yourself-generated').count(), 1);
  for (const invalid of ['', '0', '1.5']) {
    await exchanges.fill(invalid);
    assert.ok(await start.isDisabled());
  }
  await exchanges.fill('2');
  assert.equal(await start.getAttribute('title'), 'Run 2 exchanges');
  await start.click();
  await p.getByTestId('yourself-reply').nth(2).waitFor();
  await start.waitFor();
  assert.deepEqual(await p.getByTestId('yourself-generated').allInnerTexts(), Array(3).fill('want to pack lunch?'));
  assert.deepEqual(await p.getByTestId('yourself-made').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))),
    Array(3).fill('Written by AI as Grace Hopper: organizing a picnic'));
  assert.equal(await p.getByTestId('yourself-typed').count(), 0);
  const made = calls().slice(before);
  const partner = made.filter((c) => c.system.startsWith('Write one incoming text')).map((c) => JSON.parse(c.prompt));
  assert.equal(partner.length, 3);
  assert.deepEqual(partner.map((p) => p.simulated_messages.length), [0, 2, 4]);
  assert.deepEqual(partner[2].simulated_messages.slice(-2), [
    { from: 'Grace Hopper', text: 'want to pack lunch?' }, { from: 'Ada Lovelace', text: 'yes, I can bring snacks' },
  ]);
  assert.ok(partner.every((p) => p.selected_person === 'Grace Hopper' && p.recipient === 'Ada Lovelace' && p.topic === 'organizing a picnic'));
  assert.deepEqual(partner[0].real_messages.map((m: { text: string }) => m.text), ['are you coming to the lake in July?', 'yes!! driving up friday']);
  assert.ok(made.filter((c) => !c.system.startsWith('Write one incoming text')).every((c) => !c.prompt.includes('organizing a picnic')));
  await look('yourself-simulation');
  await p.emulateMedia({ colorScheme: 'dark' });
  await look('yourself-simulation-dark');
  await p.emulateMedia({ colorScheme: 'light' });

  // A stop on the partner's side leaves no invented text and schedules no more exchanges. Try Again: that one, and the
  // rest of the two asked for.
  plan('codex', { steps: [{ sleep: 30 }], answer: 'too late' });
  await p.getByTestId('yourself-topic').fill('');
  await start.click();
  await p.locator('[data-testid=yourself-stage][data-stage=partner][aria-label="Writing as Grace Hopper…"]').waitFor();
  await look('yourself-simulate-running');
  // One word, then another.
  const word = p.locator('[data-testid=yourself-stage] .verb');
  const one = await word.innerText();
  await p.waitForFunction((x) => { const t = document.querySelector('[data-testid=yourself-stage] .verb')?.textContent; return !!t && t !== x; }, one);
  assert.ok(isVerb(one) && isVerb(await word.innerText()));
  await p.getByTestId('yourself-stop').click();
  await p.getByTestId('yourself-stopped').waitFor();
  assert.equal(await p.getByTestId('yourself-generated').count(), 3);
  plan('codex', { answer: 'hi!', when: [{ has: 'Write one incoming text', answer: 'hey there' }] });
  await p.getByTestId('yourself-retry').click();
  await p.getByTestId('yourself-reply').nth(4).waitFor();
  await start.waitFor();
  const last = saved().find((c) => c.version === '2025')!.turns.at(-1)!;
  assert.deepEqual(last.partner, { topic: '' });
  assert.equal(last.texts[0].text, 'hey there');
  // Rewriting the reply leaves their text in place.
  const count = calls().length;
  await p.getByTestId('yourself-again').click();
  await start.waitFor();
  assert.ok(calls().slice(count).every((c) => !c.system.startsWith('Write one incoming text')));
  assert.equal(await p.getByTestId('yourself-turn').count(), 5);
  await automatic.click();
  assert.equal(await automatic.getAttribute('aria-pressed'), 'false');
  assert.equal(await exchanges.count(), 0);
  assert.equal(await p.getByTestId('yourself-input').inputValue(), 'my unsent text');
  await p.locator('[data-testid=yourself-you][data-version=now]').click();
});

test('another you texts the you on the slider: each side written as that you, from its own day, steered by the topic', async () => {
  const p = run.page;
  // In the menu at the top, the other yous above the people: each with how far it is from the you on the slider (now).
  const selves = p.getByTestId('yourself-self');
  await p.getByTestId('yourself-who').click();
  await p.getByTestId('yourself-selves-head').waitFor();
  assert.deepEqual(await selves.allInnerTexts(), PAST.map((v) => `${versionLabel(v)}\n${selfGap('now', v, new Date())}`));
  await look('yourself-selves-list');
  await selves.filter({ hasText: 'December 15, 2024' }).click();
  assert.equal(await p.getByTestId('yourself-name').innerText(), 'You on December 15, 2024');
  assert.equal(await p.getByTestId('yourself-pair').getAttribute('aria-label'), 'You on December 15, 2024 texting you now');
  assert.equal(await p.getByTestId('yourself-pair-you').innerText(), 'You now');
  assert.equal(await p.locator('[data-testid=yourself-auto] .y-auto-face img').count(), 1, 'in the box, the picture of the you you type as');
  assert.equal(await p.getByTestId('yourself-note').innerText(), selvesNote('now', '2024'));
  assert.equal(await p.getByTestId('yourself-real').count(), 0);
  assert.equal(await p.locator('.y-day').count(), 0, 'no "hadn\'t texted yet": there is no real chat between two yous');
  // You were typing, so you still are; with AI writing the other you's side, the topic steers it, and the ideas are
  // things it might bring up.
  assert.equal(await p.getByTestId('yourself-auto').getAttribute('aria-pressed'), 'false');
  await p.getByTestId('yourself-auto').click();
  const topic = p.getByTestId('yourself-topic');
  assert.equal(await topic.getAttribute('placeholder'), 'What should you from 2024 bring up? (optional)');
  const ideas = p.locator('[data-testid=yourself-ideas]');
  await ideas.waitFor();
  assert.equal(await ideas.getAttribute('aria-label'), 'Ideas for you from 2024 to bring up');
  assert.equal(await p.getByTestId('yourself-idea').first().innerText(), 'So how did it all turn out?');
  await topic.fill('the lake trip');
  await p.getByRole('spinbutton', { name: 'Exchanges' }).fill('1'); // the count stays as it was set for the last chat

  // The other you (December 15, 2024) looks in its library, cut at its day, before it writes; you now answer.
  plan('codex', { answer: 'we did! twice', when: [{ has: '\n~ ', answer: 'did we ever make it to the lake?\nI keep meaning to plan it' },
    { has: 'on Sunday, December 15, 2024. Below is', answer: 'FIND: lake' }] });
  const before = calls().length;
  // The line under the thread as it goes, each as it's drawn (a quick run is over before a look for it could find it).
  await p.evaluate(() => {
    const w = window as unknown as { stages: string[] };
    w.stages = [];
    new MutationObserver(() => {
      const now = document.querySelector('[data-testid=yourself-stage]')?.getAttribute('aria-label');
      if (now && w.stages.at(-1) !== now) w.stages.push(now);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label'] });
  });
  await p.getByTestId('yourself-simulate').click();
  await p.getByTestId('yourself-reply').first().waitFor();
  await p.getByTestId('yourself-simulate').waitFor();
  assert.deepEqual(await p.evaluate(() => (window as unknown as { stages: string[] }).stages), ['Writing as you from 2024…', 'Writing as you…'], 'its side, then yours: said to VoiceOver; on the page, by whose picture it\'s beside');
  assert.deepEqual(await p.getByTestId('yourself-generated').allInnerTexts(), ['did we ever make it to the lake?', 'I keep meaning to plan it']);
  assert.deepEqual(await p.getByTestId('yourself-reply').allInnerTexts(), ['we did! twice']);
  assert.equal(await p.getByTestId('yourself-made').getAttribute('aria-label'), 'Written by AI as you from 2024: the lake trip');
  assert.equal(await p.locator('[data-testid=yourself-generated] .y-avatar.theirs').count(), 1, 'its picture beside its last text');
  assert.equal(await p.locator('[data-testid=yourself-thread] .lookups').count(), 0, 'what it looked up isn\'t shown');
  const first = calls().slice(before);
  const theirs = first.filter((c) => c.system.startsWith('You are Ada Lovelace, on Sunday, December 15, 2024.'));
  const mine = first.filter((c) => !theirs.includes(c));
  assert.equal(theirs.length, 2);
  assert.equal(mine.length, 1);
  assert.ok(theirs.every((c) => c.system.includes('- You\'re texting them first. What you wanted to talk to them about: the lake trip\n')));
  assert.match(theirs[1].prompt, /~ .*are you coming to the lake in July\?/, 'its own library, up to its day');
  assert.match(mine[0].system, /^You are Ada Lovelace, on \w+day, \w+ \d+, \d{4}\. Below is a text conversation with yourself from Sunday, December 15, 2024: you, /);
  assert.ok(!mine[0].system.includes('the lake trip'));
  // Its texts reach you on your own clock (today), signed with its year.
  const today = new Date().toLocaleDateString('en-CA');
  assert.match(mine[0].prompt, new RegExp(`Chat: Ada Lovelace in 2024 \\(Text Yourself, [^)]+ time\\)\\n\\[${today} \\d\\d:\\d\\d\\] Ada Lovelace in 2024: did we ever make it to the lake\\?\\n`
    + `\\[${today} \\d\\d:\\d\\d\\] Ada Lovelace in 2024: I keep meaning to plan it\\nNow: ${today} `));
  await look('yourself-selves');
  await p.emulateMedia({ colorScheme: 'dark' });
  await look('yourself-selves-dark');
  await p.emulateMedia({ colorScheme: 'light' });

  // Steered again: a new topic for the next two exchanges, which the other you now wants to talk about.
  await topic.fill('what to study');
  await p.getByRole('spinbutton', { name: 'Exchanges' }).fill('2');
  const next = calls().length;
  await p.getByTestId('yourself-simulate').click();
  await p.getByTestId('yourself-reply').nth(2).waitFor();
  await p.getByTestId('yourself-simulate').waitFor();
  assert.equal(await p.getByTestId('yourself-turn').count(), 3);
  const later = calls().slice(next).filter((c) => c.system.startsWith('You are Ada Lovelace, on Sunday, December 15, 2024.'));
  // One call each: what it looked up for its first text is still in front of it, so the stand-in (which looks up only when
  // there's nothing found) goes straight to writing.
  assert.equal(later.length, 2);
  assert.ok(later.every((c) => /ADA LOVELACE:\nFIND: lake\n\nTHEM:\n~ .*are you coming to the lake in July\?.*\nNow: 2024-12-1[45] \d\d:\d\d\n\nADA LOVELACE:\ndid we ever make it to the lake\?/.test(c.prompt)));
  assert.ok(first.concat(later).every((c) => c.system.includes("Before you say anything about your life (what you did, felt or are, who you were with), look it up")));
  assert.ok(later.every((c) => c.system.includes('- What you want to talk to them about now: what to study\n') && !c.system.includes('texting them first')));
  // And your replies reach it on its clock, December 15, 2024, signed with your year.
  assert.match(later.at(-1)!.prompt, new RegExp(`\\[2024-12-1[45] \\d\\d:\\d\\d\\] Ada Lovelace in ${new Date().getFullYear()}: we did! twice\\n`));
  const conv = saved().find((c) => c.person.self === '2024')!;
  assert.equal(conv.version, 'now');
  assert.equal(conv.other?.version, '2024');
  // Its clock is on its December 15 where you are (in UTC that may be the 16th).
  const its = (iso?: string) => !!iso && new Date(iso).toDateString() === new Date(2024, 11, 15).toDateString();
  assert.ok(its(conv.other!.since));
  assert.equal(conv.turns[0].theirs?.lookups[0].arg, 'lake');
  assert.ok(conv.turns.every((t) => its(t.otherAt)), 'each turn on the other you\'s clock, kept to its day');

  // The slider moved to that same you: it can't text itself, so the start page, with that you replying and another you
  // picked (you now); the other yous are now the rest.
  await p.locator('[data-testid=yourself-you][data-version="2024"]').click();
  await p.locator('[data-testid=yourself-start]').waitFor();
  assert.equal(await p.locator('[data-testid=yourself-start] [data-testid=yourself-version]').getAttribute('data-version'), '2024');
  assert.deepEqual(await p.locator('[data-testid=yourself-self][aria-pressed=true], [data-testid=yourself-person][aria-pressed=true]').allInnerTexts(), ['Now']);
  await p.getByTestId('yourself-selves-head').waitFor();
  assert.deepEqual(await selves.allInnerTexts(), [...PAST.filter((v) => v !== '2024').reverse(), 'Now']);
  await p.locator('[data-testid=yourself-start] [data-testid=yourself-you][data-version=now]').click();
  await p.getByTestId('yourself-mode-text').click();
  await p.locator('[data-testid=yourself-person]', { hasText: 'Grace Hopper' }).click();
  await p.locator('button[data-action=yourself-begin]').click();
  await p.getByTestId('yourself-input').waitFor();
  assert.deepEqual(run.errors, []);
});

test('whether you type or AI writes their side stays as you picked it: another year, someone else, away from the page and back', async () => {
  const p = run.page;
  const automatic = p.getByTestId('yourself-auto');
  const year = async (v: string) => {
    await p.locator(`[data-testid=yourself-you][data-version="${v}"]`).click();
    await p.locator(`[data-testid=yourself-you].on[data-version="${v}"]`).waitFor();
  };
  const typing = async (on: boolean, when: string) => {
    await p.getByTestId(on ? 'yourself-input' : 'yourself-topic').waitFor({ timeout: 5000 });
    assert.equal(await automatic.getAttribute('aria-pressed'), String(!on), when);
  };
  // Query a Past You, as another you: you type.
  if (await p.locator('[data-testid=yourself-start]').count() === 0) await p.locator('button[data-action=yourself-change]').click();
  await p.getByTestId('yourself-mode-text').click();
  await p.locator('[data-testid=yourself-start] [data-testid=yourself-you][data-version=now]').click();
  await p.locator('[data-testid=yourself-start] [data-testid=yourself-self]', { hasText: '2024' }).click();
  await p.locator('button[data-action=yourself-begin]').click();
  await typing(true, 'started');
  await year('2025');
  await typing(true, 'another year');
  await year('now');
  await typing(true, 'and back');
  await p.getByTestId('yourself-who').click();
  await p.locator('[data-testid=yourself-menu] [data-testid=yourself-self]', { hasText: '2025' }).click();
  await typing(true, 'yet another you, from the menu');
  await p.getByTestId('nav-home').click();
  await p.getByTestId('nav-yourself').click();
  await typing(true, 'away and back');
  // AI on their side stays too, until you say otherwise.
  await automatic.click();
  await year('2024');
  await typing(false, 'simulating, another year');
  await p.getByTestId('nav-home').click();
  await p.getByTestId('nav-yourself').click();
  await typing(false, 'simulating, away and back');
  await automatic.click();
  await year('now');
  await p.getByTestId('yourself-who').click();
  await p.locator('[data-testid=yourself-menu] [data-testid=yourself-person]', { hasText: 'Grace Hopper' }).click();
  await typing(true, 'and typing again');
  assert.deepEqual(run.errors, []);
});

// Changes the made-up library itself, for the photos that are and aren't named.
test('a reply after the library was read again makes the lookup file again first, and says so only then', async () => {
  const p = run.page;
  plan('codex', { answer: 'yep see you there', when: [{ has: 'DRAFT:', answer: 'yep see you there' }] });
  await p.locator('[data-testid=yourself-you-label]', { hasText: 'You now' }).waitFor();
  await p.locator('[data-testid=yourself-input]').waitFor();
  await stages();
  const db = path.join(sb.corpus, 'corpus.db');
  const known = path.join(sb.userData, 'yourself/known.db');
  const made = fs.statSync(known).mtimeMs;
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(db, later, later); // as if the library were rebuilt: the lookup file is another library's now
  await p.locator('[data-testid=yourself-input]').fill('still on for friday?');
  await p.locator('[data-testid=yourself-input]').press('Enter');
  await p.locator('[data-testid=yourself-reply]', { hasText: 'yep see you there' }).waitFor();
  assert.ok(fs.statSync(known).mtimeMs > made, 'made again');
  // (Each line by its label, as the test before has it: a word on the page is "Writing as you…" read aloud.)
  assert.deepEqual(await stages(), ['Writing as you…', 'Getting your library ready…', 'Writing as you…']);
  // Ready again: the next reply goes straight to writing.
  plan('codex', { answer: 'ok!', when: [{ has: 'DRAFT:', answer: 'ok!' }] });
  await p.locator('[data-testid=yourself-input]').fill('great');
  await p.locator('[data-testid=yourself-input]').press('Enter');
  await p.locator('[data-testid=yourself-reply]', { hasText: 'ok!' }).waitFor();
  assert.deepEqual(await stages(), ['Writing as you…']);
  assert.deepEqual(run.errors, []);
});

const sql = (q: string) => execFileSync(PY, ['-c', `import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.executescript(sys.argv[2]); c.commit()`, path.join(sb.corpus, 'corpus.db'), q]);

test('with no photo of you, it says why and how to get one: your face named otherwise in Photos (picked from its names), no name, nobody named', async () => {
  const p = run.page;
  const id = path.join(sb.corpus, 'identity.json');
  const before = fs.readFileSync(id, 'utf8');
  // The name in General isn't the one your face has in Photos: no you has a photo.
  fs.writeFileSync(id, JSON.stringify({ ...JSON.parse(before), names: ['Charles Babbage'] }));
  try {
    await p.locator('[data-testid=nav-ask]').click();
    await p.locator('[data-testid=nav-yourself]').click();
    const hint = p.locator('[data-testid=yourself-faceless][data-why=other-names]');
    await hint.waitFor();
    assert.match(await hint.innerText(), /^No face in your photos is named “Charles Babbage”\. Is one of these you in Photos\?/);
    const names = hint.locator('button[data-action=yourself-faceless-name]');
    assert.match(await names.first().innerText(), /^Ada Lovelace\s*\d+$/, 'the name Photos has most, first, with its photos');
    assert.match(await hint.innerText(), /If not, call your face “Charles Babbage” in the Photos app \(People\)/);
    await look('yourself-faceless');
    // Picked: your photos again, under that name, kept apart from the names in General; and taken back.
    await names.first().click();
    await p.locator('[data-testid=yourself-in-photos]', { hasText: 'Your photos are the ones Photos names “Ada Lovelace”.' }).waitFor();
    await p.locator('[data-testid=yourself-you][data-version=now][data-picture=photo]').waitFor();
    assert.equal(await p.locator('[data-testid=yourself-faceless]').count(), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(id, 'utf8')).names, ['Charles Babbage'], 'the names in General untouched');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sb.userData, 'yourself', 'photos-name.json'), 'utf8')), { names: ['Ada Lovelace'] });
    await p.locator('[data-testid=yourself-in-photos] button[data-action=yourself-not-me]').click();
    await hint.waitFor();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sb.userData, 'yourself', 'photos-name.json'), 'utf8')), { names: [] });

    // No name in General: it goes there.
    fs.writeFileSync(id, JSON.stringify({ ...JSON.parse(before), names: [] }));
    await p.locator('[data-testid=nav-ask]').click();
    await p.locator('[data-testid=nav-yourself]').click();
    const noName = p.locator('[data-testid=yourself-faceless][data-why=no-names]');
    await noName.waitFor();
    assert.equal(await noName.innerText(), 'To find your face in your photos, Homecoming needs your name. Add it in General…');
    await noName.locator('button[data-action=yourself-faceless-setup]').click();
    await p.locator('[data-testid=general]').waitFor();

    // Nobody named in Photos: how to name your face, and Homecoming's Photos page, to read it again.
    fs.writeFileSync(id, before);
    sql("create table aside as select rowid r, participants from records where source = 'photos'; update records set participants = null where source = 'photos'");
    try {
      await p.locator('[data-testid=nav-yourself]').click();
      const unnamed = p.locator('[data-testid=yourself-faceless][data-why=none-named]');
      await unnamed.waitFor();
      assert.match(await unnamed.innerText(), /^To see your face here, name it in the Photos app: in People, pick your face and call it “Ada Lovelace”\. It shows once Homecoming reads Photos again\. Photos…$/);
      await look('yourself-faceless-unnamed');
      await unnamed.locator('button[data-action=yourself-faceless-photos]').click();
      await p.locator('[data-testid=detail][data-source=photos]').waitFor();
      // Its page, on Sources (a sheet in older versions: closed if there is one).
      const done = p.locator('.sheet-backdrop button', { hasText: 'Done' });
      if (await done.count()) await done.first().click();
    } finally {
      sql('update records set participants = (select participants from aside where r = records.rowid) where source = \'photos\'; drop table aside');
    }
  } finally {
    fs.writeFileSync(id, before);
  }
  await p.locator('[data-testid=nav-ask]').click();
  await p.locator('[data-testid=nav-yourself]').click();
  await p.locator('[data-testid=yourself-you][data-version=now][data-picture=photo]').waitFor();
  assert.equal(await p.locator('[data-testid=yourself-faceless]').count(), 0, 'your name back: your photos, nothing to say');
});

test('turning AI off stops a reply being written, and the page waits for AI again', async () => {
  const p = run.page;
  plan('codex', { steps: [{ sleep: 30 }], answer: 'late' });
  await p.locator('[data-testid=yourself-input]').fill('you there?');
  await p.locator('[data-testid=yourself-input]').press('Enter');
  await p.locator('[data-testid=yourself-stage]').waitFor();
  // While a reply is being written the slider is still: the pointer over it lights nothing and shows no picture.
  const b = (await p.locator('[data-testid=yourself-you][data-version="2024"] .y-face').boundingBox())!;
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  assert.equal((await peekCard()).visible, false);
  assert.deepEqual(Object.values(await lit()), UNLIT());
  await p.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ aiOn: false }));
  await p.locator('[data-testid=ask-ai-off]', { hasText: 'Query a Past You uses AI to answer as you' }).waitFor();
  // Stopped, and saved as stopped, a moment after its process is.
  const now = () => saved().find((x) => x.version === 'now')!.turns.at(-1)!;
  for (let i = 0; i < 40 && !now().stopped; i++) await p.waitForTimeout(250);
  assert.equal(now().stopped, true);
  assert.equal(now().reply, undefined);
  assert.deepEqual(run.errors, []);
});

// Your own trained model (Train Your Own), run by the real inkling.py with a stand-in for Tinker that answers from a list.
const PACKAGES = (() => {
  try {
    execFileSync(PY, ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import inkling; inkling.Format()', path.join(DESKTOP, 'py')], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
test('on your own trained model: it answers and looks things up without Codex, which only writes their side; what goes wrong is said plainly', { skip: !PACKAGES && 'the training packages aren\'t here (npm run training-packages)' }, async () => {
  await run.close();
  const tinker = path.join(sb.root, 'tinker.json');
  const says = (o: unknown) => {
    fs.rmSync(`${tinker}.asked`, { force: true });
    fs.writeFileSync(tinker, JSON.stringify(o));
  };
  const asked = () => (fs.existsSync(`${tinker}.asked`) ? fs.readFileSync(`${tinker}.asked`, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { path: string; text: string }) : []);
  // Codex's data settings aren't checked yet: your own model doesn't need them to be.
  const file = path.join(sb.userData, 'state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8')) as { ask: { retention: Record<string, string> } };
  delete state.ask.retention.codex;
  fs.writeFileSync(file, JSON.stringify(state));
  const env = (extra: Record<string, string>) => sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', FAKE_CALLS: path.join(sb.root, 'calls.jsonl'), UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'), FAKE_CODEX_PLAN: path.join(sb.root, 'codex-plan.json'),
    UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), FAKE_CLAUDE_PLAN: path.join(sb.root, 'claude-plan.json'),
    UMP_MINE_MODEL: 'tinker://made-up/sampler_weights/you', UMP_FAKE_TINKER: path.join(DESKTOP, 'test/fixtures/fake_sampler.py'), UMP_FAKE_SAMPLER: tinker, ...extra });
  const begin = async (who: string) => {
    await run.page.emulateMedia({ reducedMotion: 'reduce' });
    await run.page.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown> } }).api.settings({ aiOn: true }));
    await run.page.getByTestId('nav-yourself').click();
    await run.page.getByTestId('yourself-start').waitFor();
    // Nobody to start with: a chat with another you, which is there otherwise, is Codex's.
    assert.equal(await run.page.getByTestId('yourself-summary').innerText(), 'Pick who you’ll be.');
    assert.equal(await run.page.getByTestId('yourself-selves-head').innerText(), 'Another you');
    await run.page.getByTestId('yourself-person').filter({ hasText: who }).click();
    await run.page.locator('button[data-action=yourself-begin]').click();
    await run.page.getByTestId('yourself-real').first().waitFor();
  };

  // With no key, nothing can be sent, and it says where to add it.
  run = await launch(env({}));
  await begin('Alan Turing');
  assert.equal(await run.page.getByTestId('yourself-own').innerText(), 'Your own model answers with your Tinker key. Add it in AI Settings…');
  await run.page.getByTestId('yourself-input').fill('hey');
  assert.equal(await run.page.getByTestId('yourself-send').isDisabled(), true);
  await run.page.getByTestId('yourself-own-key').click();
  await run.page.getByTestId('ai-your-model-status').waitFor();
  await run.close();

  run = await launch(env({ UMP_TINKER_KEY: 'tml-made-up' }));
  const p = run.page;
  await begin('Alan Turing');
  await p.getByTestId('yourself-provider').getByText('Trained Dec 21').waitFor();
  assert.equal(await p.getByTestId('yourself-own').innerText(), 'This chat and parts of your library go to Thinking Machines.');
  assert.equal(await p.getByTestId('yourself-privacy').count() + await p.getByTestId('agent-need').count(), 0, 'nothing about Codex');

  // Typed as him: a lookup, then its reply, as it wrote it. Codex isn't asked for anything.
  const before = calls().length;
  says({ say: ['FIND: wifi', 'changed it last week lol'] });
  await p.getByTestId('yourself-input').fill('is that still the wifi password?');
  await p.getByTestId('yourself-input').press('Enter');
  const reply = p.getByTestId('yourself-turn').last().getByTestId('yourself-reply');
  await reply.waitFor();
  assert.equal(await reply.innerText(), 'changed it last week lol');
  await look('yourself-own-model');
  const [first, second] = asked();
  assert.equal(first.path, 'tinker://made-up/sampler_weights/you');
  assert.match(first.text, /REAL \(1 of 1 messages/);
  assert.match(second.text, /FIND: wifi/);
  assert.doesNotMatch(second.text, /hunter2swordfish/);
  assert.equal(calls().length, before);
  const kept = saved().find((c) => c.person.name === 'Alan Turing')!.turns.at(-1)!;
  assert.deepEqual([kept.provider, kept.model, kept.trainedAt, kept.lookups.length, kept.draft], ['mine', 'test', '2026-12-21T18:00:00Z', 1, undefined]);

  // Their side simulated: that's Codex, so its data settings come first; then it writes his text, and your model answers.
  says({ say: ['no clue, ask grace'] });
  plan('codex', { answer: 'who has the garage code?' });
  await p.getByTestId('yourself-auto').click();
  assert.match(await p.getByTestId('yourself-own').innerText(), / Codex writes as Alan Turing\.$/);
  assert.match(await p.getByTestId('yourself-privacy').innerText(), /^Before your data goes to OpenAI/);
  await p.getByTestId('yourself-simulate').click();
  await confirmClaudeSheet(p); // the sheet for whichever provider: here, OpenAI's
  await p.getByTestId('yourself-reply').filter({ hasText: 'no clue, ask grace' }).waitFor();
  assert.equal(await p.getByTestId('yourself-generated').last().innerText(), 'who has the garage code?');
  assert.deepEqual(calls().slice(before).map((c) => c.who), ['codex']);
  assert.match(asked()[0].text, /Alan Turing: who has the garage code\?/);
  await p.getByTestId('yourself-auto').click();

  // A key Tinker won't take: why, with AI Settings and Try Again, which works once it's put right.
  says({ trouble: 'key' });
  await p.getByTestId('yourself-input').fill('you there?');
  await p.getByTestId('yourself-send').click();
  await p.getByTestId('yourself-error').waitFor();
  assert.equal(await p.getByTestId('yourself-error-text').innerText(), 'Tinker didn\'t accept your API key. Check it in AI Settings.');
  assert.equal(await p.getByTestId('yourself-error').getByRole('button', { name: 'Your Model…' }).count(), 1);
  says({ say: ['yep'] });
  await p.locator('button[data-action=yourself-retry]').click();
  await p.getByTestId('yourself-reply').filter({ hasText: 'yep' }).waitFor();

  // Slow to answer: Stop ends it there.
  says({ say: ['too late'], seconds: 30 });
  await p.getByTestId('yourself-input').fill('one more thing');
  await p.getByTestId('yourself-send').click();
  await p.getByTestId('yourself-stage').waitFor();
  for (let i = 0; i < 80 && !asked().length; i++) await p.waitForTimeout(100);
  await p.getByTestId('yourself-stop').click();
  await p.getByTestId('yourself-stopped').waitFor();

  // Another you: Codex, and the page says so.
  await p.getByTestId('yourself-who').click();
  await p.getByTestId('yourself-menu').getByTestId('yourself-self').last().click();
  assert.equal(await p.getByTestId('yourself-selves-ai').innerText(), 'Codex writes chats between two yous.');
  assert.equal(await p.getByTestId('yourself-own').count(), 0);
  assert.match(await p.getByTestId('yourself-provider').innerText(), /Codex/);
  assert.deepEqual(run.errors, []);
});
