// Your Sources' cards (source_cards.tsx, source_faces.tsx), off screen: each kind of record drawn as what it is, from a
// made-up library; a message's card opens its conversation at that message; then, with the cards' answer stood in for,
// records of awkward shapes (long names, one letter, a link, other scripts, no name, no date): nothing runs out of its
// card or under the date, and one with no shape of its own is plain.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { find, heldPython, launch, openSources, REPO, type Running, type Sandbox, sandbox, sandboxEnv, shot, until } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;
let py: ReturnType<typeof heldPython>;
const $ = (sel: string) => run.page.locator(sel);
const face = (id: string) => $(`[data-testid=card-${id}]`).getAttribute('data-face');

const manifest: Record<string, { count: number; ran_at: string }> = {}; // what's in it, as a read leaves it
function write(source: string, rows: Record<string, unknown>[]) {
  manifest[source] = { count: rows.length, ran_at: new Date().toISOString() };
  fs.appendFileSync(path.join(sb.corpus, 'normalized', `${source}.jsonl`), rows.map((r, i) => `${JSON.stringify({ id: `${source}-${i}`, source, ts: '2024-05-07T10:00:00Z', meta: {}, ...r })}\n`).join(''));
}

before(async () => {
  sb = sandbox();
  py = heldPython(sb);
  fs.mkdirSync(path.join(sb.corpus, 'normalized'), { recursive: true });
  fs.writeFileSync(path.join(sb.corpus, 'identity.json'), JSON.stringify({ names: ['Ada Lovelace'], emails: [], usernames: [], phones: [] }));
  const at = (min: number) => `2024-05-07T10:${String(min).padStart(2, '0')}:00Z`;
  const said = (from: string, min: number, text: string) => ({ kind: 'message', ts: at(min), is_me: from === 'me', author: from, thread: 'iMessage;-;+14155550142', thread_name: 'Grace Hopper', text });
  // One worth a card, the rest too short to be picked: they're what's round it.
  write('imessage', [said('Grace Hopper', 1, 'hey'), said('me', 2, 'hi'), said('Grace Hopper', 3, 'there was a moth in the relay'), said('me', 4, 'no'), said('Grace Hopper', 5, 'yes')]);
  write('calls', [{ kind: 'call', is_me: false, thread_name: 'Grace Hopper', author: 'Grace Hopper', title: 'Phone call', text: 'Phone call with Grace Hopper', meta: { seconds: 754, type: 'Phone', direction: 'incoming' } }]);
  write('calendar', [{ kind: 'event', title: 'Tea with Joan', ts: '2024-05-07T12:00:00Z', ts_end: '2024-05-07T13:00:00Z', meta: { location: 'The Old Mill' } }]);
  write('apple_notes', [{ kind: 'note', title: 'Packing', text: 'Packing\nsocks\nhat\nthe good umbrella', is_me: true }]);
  write('git_commits', [1, 2, 3].map((n) => ({ kind: 'commit', ts: at(n), title: `Change number ${n}`, is_me: true, thread: '/code/engine', thread_name: 'engine', meta: { repo: '/code/engine' } })));
  write('spotify', [{ kind: 'media', title: 'Tides', text: 'Tides — The Low Marsh (Spotify)', is_me: true, meta: { what: 'song', artist: 'The Low Marsh', seconds: 180 } }]);
  write('reminders', [1, 2].map((n) => ({ kind: 'reminder', ts: at(n), title: `Post letter ${n}`, thread: 'home', thread_name: 'Home', is_me: true, meta: { completed: n === 1 } })));
  write('health', [{ kind: 'health_day', ts: '2024-05-07', title: 'Health', text: '8,123 steps', meta: { steps: 8123, distance_km: 5.2 } }]);
  write('browser_history', [{ kind: 'visit', title: 'A page about moths', url: 'https://example.org/moths', is_me: true }]);
  write('contacts', ['Grace Hopper', 'Joan Clarke', 'Alan Turing'].map((title) => ({ kind: 'contact', ts: null, title })));
  fs.writeFileSync(path.join(sb.corpus, 'manifest.json'), JSON.stringify(manifest));
  execFileSync(PY, [path.join(REPO, 'connectors/build_index.py')], { env: { ...process.env, CORPUS_DIR: sb.corpus, UMP_TZ: 'UTC' } });
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC', UMP_PYTHON: py.python }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await until(run.page, 'your library', (x) => !!x.probeTime && find(x, 'imessage').section === 'done');
  await openSources(run.page, 'done');
  await $('[data-testid=cards-view-grid]').click();
  await $('[data-testid=card-record]').first().waitFor({ timeout: 30_000 });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

// What's wrong with the cards on screen: words outside their card, cut off with no … or under its date, and a button
// inside a button.
const wrong = () => $('.rec-grid').evaluate((grid) => {
  const out: string[] = [];
  for (const card of grid.querySelectorAll('.rec-card')) {
    const id = card.getAttribute('data-id');
    if (card.querySelector('button button, button a, button input')) out.push(`${id}: a button in a button`);
    const face = card.querySelector<HTMLElement>('.rec-face')!;
    const sf = card.querySelector<HTMLElement>('.sf');
    if (Math.abs(card.getBoundingClientRect().height - 236) > 1) out.push(`${id}: ${card.getBoundingClientRect().height}px tall`);
    for (const e of [face, sf]) if (e && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)) out.push(`${id}: ${e.className} runs over by ${e.scrollWidth - e.clientWidth} × ${e.scrollHeight - e.clientHeight}`);
    const date = card.querySelector('.rec-date')?.getBoundingClientRect();
    const words = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
    for (let t = words.nextNode(); t; t = words.nextNode()) {
      if (t.parentElement!.closest('.sf-page')) continue; // a document's page fades at its foot
      const all = document.createRange();
      all.selectNodeContents(t);
      for (let e: HTMLElement | null = t.parentElement; e && e !== card; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none') break; // cut short with a …
        if (cs.overflowX === 'visible') continue;
        const [w, b] = [all.getBoundingClientRect(), e.getBoundingClientRect()];
        if (w.left < b.left - 1 || w.right > b.right + 1 || w.top < b.top - 1 || w.bottom > b.bottom + 1) out.push(`${id}: "${t.textContent}" is cut off`);
      }
      if (!date) continue;
      const box = t.parentElement!.getBoundingClientRect(); // what's cut short ends where its element does
      if (t.parentElement!.closest('.rec-date')) continue;
      // Only what shows: the lines past a … are laid out too, and can be anywhere.
      const under = [...all.getClientRects()].map((w) => ({ left: Math.max(w.left, box.left), top: Math.max(w.top, box.top), right: Math.min(w.right, box.right), bottom: Math.min(w.bottom, box.bottom) }))
        .some((w) => w.right > w.left && w.bottom > w.top && w.right > date.left + 1 && w.left < date.right - 1 && w.bottom > date.top + 2 && w.top < date.bottom - 2);
      if (under) out.push(`${id}: "${t.textContent}" is under the date`);
    }
  }
  return out;
});

test('each kind is drawn as what it is', async () => {
  const want = { imessage: 'chat', calls: 'call', calendar: 'event', apple_notes: 'note', git_commits: 'commits', spotify: 'song', reminders: 'todo', health: 'steps', browser_history: 'site', contacts: 'people' };
  const got: Record<string, string | null> = {};
  for (const id of await $('.rec-grid .rec-card').evaluateAll((cs) => cs.map((c) => c.getAttribute('data-id')!))) got[id] = await face(id);
  for (const [id, f] of Object.entries(want)) if (id in got || !['health', 'contacts'].includes(id)) assert.equal(got[id], f, `${id}: ${JSON.stringify(got)}`);
  // The conversation, in order, yours at the right.
  const chat = $('[data-testid=card-imessage]');
  assert.match(await chat.innerText(), /^GH\nGrace Hopper\nMay 2024\n/);
  const lines = await chat.locator('.sf-msg').evaluateAll((ms) => ms.map((m) => `${m.classList.contains('me') ? 'me' : 'them'}: ${(m as HTMLElement).innerText}`));
  assert.ok(lines.includes('them: there was a moth in the relay') && lines.includes('me: no') && lines.length >= 3, lines.join(' | '));
  assert.deepEqual(lines, ['them: hey', 'me: hi', 'them: there was a moth in the relay', 'me: no', 'them: yes'].filter((l) => lines.includes(l)), 'as they were sent');
  assert.match(await $('[data-testid=card-calls]').innerText(), /Grace Hopper\nPhone · 12:34/);
  assert.match(await $('[data-testid=card-calendar]').innerText(), /day\n\d\n(\d+ [AP]M\n){3,}Tea with Joan\nThe Old Mill/);
  assert.deepEqual(await wrong(), []);
  await shot(run.page, 'source-cards');
});

test('a message\'s card opens its conversation at that message; the name, the source', async () => {
  await $('[data-testid=card-imessage] [data-testid=card-record]').click();
  const open = $('[data-testid=conversation]');
  await open.waitFor();
  await open.getByText('there was a moth in the relay').waitFor();
  await run.page.keyboard.press('Escape');
  await open.waitFor({ state: 'detached' });
  await $('[data-testid=row-imessage]').click();
  await $('[data-testid=detail][data-source=imessage]').waitFor();
  await $('[data-testid=sources-back]').click();
  await $('[data-testid=src-cards]').waitFor();
});

test('awkward records stay in their cards, and one with no shape of its own is plain', async () => {
  let n = 1000;
  const rec = (kind: string, x: Record<string, unknown> = {}) => ({ rowid: ++n, source: 'x', kind, ts: '2024-06-15T19:30:00Z', ts_end: null, author: null, is_me: false, thread: 't', thread_name: null, title: null, text: null, url: null, meta: {}, ...x });
  const long = 'Wolfeschlegelsteinhausenbergerdorff-Featherstonehaugh the Younger';
  const word = 'pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(3);
  const say = (from: string, text: string, min: number, x = {}) => rec('message', { author: from, is_me: from === 'me', thread_name: long, text, ts: `2024-06-15T19:${10 + min}:00Z`, ...x });
  const sets: Record<string, [string, unknown[]]>[] = [
    {
      imessage: ['chat', [say('me', `${word} ${word}`, 2), say(long, 'k', 1), say(long, '👍', 3), say('me', 'https://example.com/rooms/123?check_in=1', 4)]],
      calls: ['call', [rec('call', { meta: { direction: 'missed', with: `${long}, ${long} II, Joan` } })]],
      calendar: ['event', [rec('event', { title: long, ts: '2024-06-15T00:30:00', ts_end: '2024-06-15T23:45:00', meta: { location: word } })]],
      apple_notes: ['note', [rec('note', { title: word, text: `${word}\n${'a line\n'.repeat(40)}` })]],
      git_commits: ['commits', [rec('commit', { title: word, meta: { repo: `/code/${long}` } }), ...[1, 2, 3].map((d) => rec('commit', { title: word, ts: `2024-06-1${d}T10:00:00Z` }))]],
      spotify: ['song', [rec('media', { source: 'spotify', title: word, meta: { artist: `${long} & Friends` } })]],
      reminders: ['todo', [1, 2, 3, 4, 5].map((d) => rec('reminder', { title: word, thread_name: long, ts: `2024-06-1${d}T10:00:00Z` }))],
      browser_history: ['site', [rec('visit', { title: word, url: `https://${'long-'.repeat(9)}name.example.co.uk/` })]],
    },
    {
      imessage: ['chat', [say('田中さん', '明日の朝、駅の前で会いましょう。お弁当を持って行きますね。', 1, { thread_name: '田中さん' }), say('me', 'مرحبا', 2, { thread_name: '田中さん' })]],
      calls: ['call', [rec('call', { ts: null })]],
      calendar: ['event', [rec('event', { title: word, ts: '2024-06-15', meta: { all_day: true, location: word } })]],
      apple_notes: ['mail', [rec('email', { author: `no-reply@${'long-'.repeat(9)}example.com`, title: word, text: `${word} `.repeat(9) })]],
      git_commits: ['terminal', [1, 2, 3, 4].map(() => rec('command', { text: `make ${word}` }))],
      spotify: ['episode', [rec('listen', { title: word, meta: { show: word } })]],
      reminders: ['search', [1, 2, 3, 4].map(() => rec('search', { text: `${word} ${word}` }))],
      browser_history: ['ai', [rec('ai_turn', { is_me: true, text: `${word} `.repeat(5) }), rec('ai_turn', { text: `# ${word}\n${'- one\n'.repeat(30)}`, ts: '2024-06-15T19:31:00Z' })]],
    },
    {
      imessage: ['plain', [rec('message', { text: 'no one to name', is_me: true })]],
      calls: ['screen', [rec('app_usage_day', { meta: { total: 1439, apps: JSON.stringify([[long, 800], ['B', 600], ['C', 30], ['D', 9]]) } })]],
      calendar: ['book', [rec('book', { title: `${long} ${long}`, meta: { author: long, progress: 0.4 } })]],
      apple_notes: ['doc', [rec('document', { title: `${word}.pdf`, text: `${word} `.repeat(30) })]],
      git_commits: ['money', [rec('transaction', { text: `${long} requested from you $1,234,567.00 for ${word}` })]],
      spotify: ['video', [rec('media', { source: 'youtube', title: word, meta: { artist: long } })]],
      reminders: ['post', [rec('post', { title: word, text: `${word} `.repeat(9), thread_name: `r/${word}`, meta: { likes: 12400 } })]],
      browser_history: ['plain', [rec('mystery', { title: word, text: `${word} `.repeat(4) })]],
    },
    {
      imessage: ['plain', [say('Joan', '', 1)]],
      calls: ['memo', [rec('voice_memo', { title: word, meta: { seconds: 36_000 } })]],
      calendar: ['sleep', [rec('sleep', { ts: '2024-06-14T23:00:00Z', ts_end: '2024-06-15T07:30:00Z' })]],
      apple_notes: ['quote', [rec('highlight', { title: word, text: `${word} `.repeat(9) })]],
      git_commits: ['route', [rec('directions', { meta: { from: word, to: word } })]],
      spotify: ['place', [rec('place_visit', { title: word, meta: { city: word } })]],
      reminders: ['people', ['Zoë', '李雷', 'O', long].map((title) => rec('contact', { title, ts: null }))],
      browser_history: ['plain', [rec('visit', { title: 'No address' })]],
    },
    { // money, as an iPhone's apps keep it
      imessage: ['money', [rec('transaction', { meta: { amount: '18.50', payer: 'Maya Chen', receiver: 'Riley Park', action: 'pay', status: 'settled', paid_for: 'ramen' } })]],
      calls: ['money', [rec('transaction', { meta: { amount: '1234567.00', payer: long, receiver: `${long} II`, action: 'charge', status: 'settled', paid_for: word } })]],
      calendar: ['money', [rec('transaction', { meta: { amount: '64.20', currency: 'EUR', paid_for: 'Groceries', shared_in: 'Tahoe', added_by: 'Maya Chen' } })]],
      apple_notes: ['money', [rec('transaction', { meta: { amount: '6420', currency: 'JPY', paid_for: word, added_by: long } })]],
      git_commits: ['plain', [rec('transaction', { text: 'Friend Name: Maya | Currency: USD' })]],
      browser_history: ['site', [rec('visit', { title: 'Ramen near me - Google Search', url: 'https://www.google.com/search?q=ramen' })]],
    },
  ];
  for (const [i, set] of sets.entries()) {
    py.says('cards', Object.fromEntries(Object.entries(set).map(([id, [, rs]]) => [id, rs])));
    await $('[data-testid=cards-shuffle]').click();
    const want = Object.fromEntries(Object.entries(set).map(([id, [f]]) => [id, f]));
    const got = async () => Object.fromEntries(await Promise.all(Object.keys(want).map(async (id) => [id, await face(id)])));
    for (let t = 0; t < 50 && JSON.stringify(await got()) !== JSON.stringify(want); t++) await run.page.waitForTimeout(100);
    assert.deepEqual(await got(), want, `set ${i}`);
    await shot(run.page, `source-cards-awkward-${i}`);
    assert.deepEqual(await wrong(), [], `set ${i}`);
  }
  py.says('cards', null);
  assert.deepEqual(run.errors, []);
});

test('the carousel\'s second set is there to go round, not to be read out or tabbed to', async () => {
  await $('[data-testid=cards-view-carousel]').click();
  await $('[data-testid=rec-carousel][data-loop=true]').waitFor();
  const second = await $('[data-testid=rec-carousel] .rec-card[aria-hidden]').evaluateAll((cs) => ({ n: cs.length, tabbed: cs.flatMap((c) => [...c.querySelectorAll('button')]).filter((b) => b.tabIndex >= 0).length, named: cs.filter((c) => c.querySelector('[data-testid]')).length }));
  assert.equal(second.n, await $('[data-testid=rec-carousel] .rec-card:not([aria-hidden])').count());
  assert.deepEqual([second.tabbed, second.named], [0, 0]);
  // Reduce Motion: it stays where it is.
  const at = () => $('[data-testid=rec-carousel]').evaluate((e) => e.scrollLeft);
  const was = await at();
  await run.page.waitForTimeout(1500);
  assert.equal(await at(), was);
  assert.deepEqual(run.errors, []);
});
