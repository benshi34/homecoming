// main/core_feelings.ts: Core Memories read again by the assistant (the request, the reply read back, a batch at a
// time) and the feelings kept on this Mac, the assistant's and your own. Every moment here is made up.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CORE_AGAIN, CORE_BATCH, CORE_PROMPT, cleanLine, CoreFeelingsFile, corePrompt, parseCoreReply, promptMoment, readMoments } from '../../src/main/core_feelings.ts';
import { aiFor, type CoreFeelings, type CoreMoment, coreRead } from '../../src/shared/explore.ts';

const moment = (id: string, over: Partial<CoreMoment> = {}): CoreMoment => ({
  id, kind: 'day', start: id, end: id, days: 1, title: 'Good news', line: '4 people sent congratulations', feeling: 'joy', feeling_why: '4 people sent congratulations',
  score: 12, glow: 0.5, cover: 1, sample: [1, 2], photos: 2, favorites: 0, messages: 9, place: null, country: null,
  people: [{ name: 'Grace Hopper', key: 'gracehopper', photos: 0, messages: 3 }], why: ['4 people sent congratulations'],
  texts: [{ from: 'You', text: 'I got the job!!', rowid: 10, me: true, key: null, at: '2025-06-21T09:00', chat: 'a1' },
    { from: 'Grace Hopper', text: 'so proud of you', rowid: 11, me: false, key: 'gracehopper', at: '2025-06-21T09:02', chat: 'a1' }],
  scenes: [], photos_title: null, trip: null, ...over,
});

test('the request is the one shown before it was built, and each moment carries only what it says', () => {
  assert.equal(CORE_PROMPT, 'Below are moments from one person\'s life, found in their own library on their Mac. Most are a day or a trip: its date, where it was, '
    + 'who was there, what the photos show (Photos\' scene labels, and Photos\' own title if it made one), and up to 10 short texts from that day. Some are one '
    + 'conversation ("kind": "conversation"): its date, who it was with, and up to 20 texts from it, in order. For each moment, pick the one feeling it most '
    + 'likely held for this person: joy, love, calm, nerves, sadness or anger. Then write a caption of at most 8 words, in plain words, as a friend would title '
    + 'a photo album or a memory. No emoji. Don\'t add names, places or events that aren\'t in the moment. Reply with only a JSON object: '
    + '{"moments": [{"id": "...", "feeling": "joy", "line": "..."}]}');
  const trip = moment('2025-03-20', { kind: 'trip', end: '2025-03-22', place: 'Tokyo', country: 'Japan', scenes: ['Shrine', 'City'], photos_title: 'Tokyo Days',
    texts: Array.from({ length: 12 }, (_, i) => ({ from: 'Grace Hopper', text: `text ${i}`, rowid: 100 + i, me: false, key: 'gracehopper', at: null, chat: null })) });
  assert.deepEqual(promptMoment(trip), {
    id: '2025-03-20', date: '2025-03-20 to 2025-03-22', where: 'Tokyo, Japan', who: ['Grace Hopper'], photos_show: ['Shrine', 'City'], photos_title: 'Tokyo Days',
    texts: Array.from({ length: 10 }, (_, i) => `Grace Hopper: text ${i}`),
  });
  // Nothing empty: no place, nobody, no scenes, no title, no texts.
  assert.deepEqual(promptMoment(moment('2024-04-10', { people: [], texts: [], place: 'Lisbon', country: 'Lisbon' })), { id: '2024-04-10', date: '2024-04-10', where: 'Lisbon' });
  // Not the rules' feeling or line, its score, its photos' rowids or anyone's key.
  const p = corePrompt([trip, moment('2025-06-21')]);
  assert.ok(p.startsWith(`${CORE_PROMPT}\n\nMoments:\n[\n{"id":"2025-03-20"`));
  assert.doesNotMatch(p, /gracehopper|"feeling_why"|"score"|"sample"|congratulations"/);
  assert.equal(JSON.parse(p.slice(p.indexOf('Moments:\n') + 9)).length, 2, 'the moments are a JSON list');
});

test('a conversation is asked about as one: its date, who it was with, and its texts in order (up to 20)', () => {
  const lines = Array.from({ length: 24 }, (_, i) => ({ from: i % 2 ? 'You' : 'Grace', me: i % 2 === 1, text: `line ${i}`, rowid: 200 + i, at: `2025-04-05T20:${String(i).padStart(2, '0')}` }));
  const talk = moment('2025-04-05~abc123', { kind: 'talk', start: '2025-04-05', end: '2025-04-05', cover: null, sample: [], photos: 0, texts: [],
    people: [{ name: 'Grace Hopper', key: 'gracehopper', photos: 0, messages: 40 }],
    talk: { sub: 'words', with: 'Grace Hopper', key: 'gracehopper', from: '2025-04-05T20:00', to: '2025-04-05T20:23', texts: 40, usual: 6, rowid: 200, lines, more: 16 } });
  assert.deepEqual(promptMoment(talk), {
    id: '2025-04-05~abc123', kind: 'conversation', date: '2025-04-05', who: ['Grace Hopper'], texts: lines.slice(0, 20).map((x) => `${x.from}: ${x.text}`),
  });
  assert.doesNotMatch(corePrompt([talk]), /gracehopper|"rowid"|"usual"|"sub"/, 'not its key, rowids or how the rules found it');
});

test('a reply is read for the moments asked about, its feelings known ones, its captions short and plain', () => {
  const ids = new Set(['a', 'b', 'c']);
  const reply = 'Here you go:\n```json\n{"moments": [{"id": "a", "feeling": "Love", "line": "\\"The best day of our whole lives together, truly\\" 💍"},'
    + ' {"id": "b", "feeling": "excitement", "line": "x"}, {"id": "zzz", "feeling": "joy", "line": "not asked"}, {"id": "c", "feeling": "calm"}]}\n```';
  assert.deepEqual(parseCoreReply(reply, ids), { a: { feeling: 'love', line: 'The best day of our whole lives together' }, c: { feeling: 'calm', line: '' } });
  assert.equal(parseCoreReply('I can\'t do that.', ids), null);
  assert.equal(parseCoreReply('{"moments": "none"}', ids), null);
  assert.equal(parseCoreReply('{not json}', ids), null);
  assert.equal(cleanLine('  Tokyo   at dawn.  '), 'Tokyo at dawn');
  assert.equal(cleanLine('🎉🎉'), '');
});

test('moments are read a batch at a time, asked once more when a reply has no JSON, and each batch is kept as it comes', async () => {
  const ms = Array.from({ length: CORE_BATCH * 2 + 3 }, (_, i) => moment(`m${i}`));
  const asked: string[] = [];
  const kept: string[][] = [];
  const answer = (prompt: string) => {
    const ids = [...prompt.matchAll(/"id":"(m\d+)"/g)].map((x) => x[1]);
    return JSON.stringify({ moments: ids.map((id) => ({ id, feeling: 'calm', line: 'A quiet one' })) });
  };
  const n = await readMoments(ms, async (prompt) => {
    asked.push(prompt);
    // The second batch's first reply is chatter: asked again, plainly.
    return asked.length === 2 ? 'Sure! Here are the feelings.' : answer(prompt);
  }, (got) => kept.push(Object.keys(got)));
  assert.equal(n, ms.length);
  // Each answer carries what it read.
  let read: Record<string, string> = {};
  await readMoments(ms.slice(0, 2), async (prompt) => answer(prompt), (got) => (read = Object.fromEntries(Object.entries(got).map(([id, v]) => [id, v.read ?? '']))));
  assert.deepEqual(read, { m0: coreRead(ms[0]), m1: coreRead(ms[1]) });
  assert.equal(asked.length, 4, 'three batches, one asked twice');
  assert.ok(asked[2].endsWith(`\n\n${CORE_AGAIN}`));
  assert.deepEqual(kept.map((k) => k.length), [CORE_BATCH, CORE_BATCH, 3]);
  // Twice with nothing it can read: it stops, keeping the batches before.
  const kept2: number[] = [];
  await assert.rejects(readMoments(ms, async (prompt) => (prompt.includes('"m0"') ? answer(prompt) : 'no'), (got) => kept2.push(Object.keys(got).length)), /didn’t answer/);
  assert.deepEqual(kept2, [CORE_BATCH]);
});

test('the feelings are kept in their file: the assistant\'s, read again or forgotten, and your own', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-feelings-'));
  const file = path.join(dir, 'core-feelings.json');
  const a = new CoreFeelingsFile(file);
  assert.deepEqual(a.get(), { ai: {}, by: null, at: null, mine: {}, hidden: [] }, 'none yet');
  a.addAi('Claude Code', { x: { feeling: 'joy', line: 'Big news' }, y: { feeling: 'calm', line: 'A slow day' } });
  a.recolor('x', 'love');
  a.recolor('nope', 'boredom' as never); // not a feeling: kept as given, then dropped when read back
  const b = new CoreFeelingsFile(file);
  assert.equal(b.get().by, 'Claude Code');
  assert.ok(b.get().at);
  assert.deepEqual(b.get().ai, { x: { feeling: 'joy', line: 'Big news' }, y: { feeling: 'calm', line: 'A slow day' } });
  assert.deepEqual(b.get().mine, { x: 'love' });
  // Read again: only the moments there are now, then each batch added to them.
  b.addAi('Codex', { z: { feeling: 'anger', line: 'Stuck at the airport' } }, new Set(['x', 'z']));
  b.addAi('Codex', { x: { feeling: 'nerves', line: 'The big interview' } });
  assert.deepEqual(Object.keys(b.get().ai).sort(), ['x', 'z']);
  assert.equal(b.get().ai.x.feeling, 'nerves');
  b.recolor('x', null);
  assert.deepEqual(b.get().mine, {}, 'back to what it was given');
  // What it read is kept with it.
  b.addAi('Codex', { x: { feeling: 'nerves', line: 'The big interview', read: 'abc' } });
  assert.equal(new CoreFeelingsFile(file).get().ai.x.read, 'abc');
  b.recolor('z', 'sadness');
  b.clearAi();
  assert.deepEqual(new CoreFeelingsFile(file).get(), { ai: {}, by: null, at: null, mine: { z: 'sadness' }, hidden: [] }, 'forgetting the assistant\'s keeps yours');
  // Hidden: kept, each once; shown again one at a time or all at once; forgetting the assistant's keeps them hidden.
  b.hide('x', true);
  b.hide('y', true);
  b.hide('x', true);
  assert.deepEqual(new CoreFeelingsFile(file).get().hidden, ['x', 'y']);
  b.hide('x', false);
  assert.deepEqual(b.get().hidden, ['y']);
  b.clearAi();
  assert.deepEqual(new CoreFeelingsFile(file).get().hidden, ['y']);
  b.hide(null, false);
  assert.deepEqual(new CoreFeelingsFile(file).get().hidden, []);
  // What get() hands out can't change what's kept.
  const got = b.get();
  got.mine.w = 'joy';
  assert.deepEqual(b.get().mine, { z: 'sadness' });
  // A file that can't be read: start again. No file (a read-only library): kept while the app is open only.
  fs.writeFileSync(file, '{oops');
  assert.deepEqual(new CoreFeelingsFile(file).get().mine, {});
  const mem = new CoreFeelingsFile(null);
  mem.recolor('q', 'joy');
  assert.deepEqual(mem.get().mine, { q: 'joy' });
  assert.deepEqual(fs.readdirSync(dir), ['core-feelings.json'], 'nothing else written, no temporary file left');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the assistant\'s color is kept while the moment says what it read; a conversation read from other lines is read again', () => {
  const day = moment('2025-06-21');
  const line = (rowid: number) => ({ from: 'Grace', me: false, text: `line ${rowid}`, rowid, at: '2025-04-05T20:00' });
  const talk = moment('2025-04-05~abc123', { kind: 'talk', texts: [], talk: { sub: 'words', with: 'Grace Hopper', key: 'gracehopper', from: '2025-04-05T20:00',
    to: '2025-04-05T21:00', texts: 40, usual: 6, rowid: 200, lines: [line(200), line(201), line(202)], more: 37 } });
  const f = (ai: CoreFeelings['ai']): CoreFeelings => ({ ai, by: 'Codex', at: null, mine: {}, hidden: [] });
  const joy = { feeling: 'joy' as const, line: 'Big news' };
  assert.equal(aiFor(day, f({ [day.id]: { ...joy, read: coreRead(day) } }))?.feeling, 'joy', 'read from what it says now');
  assert.equal(aiFor(day, f({ [day.id]: joy })), joy, 'a day read before reads were kept with it: kept');
  assert.equal(aiFor(talk, f({ [talk.id]: joy })), undefined, 'a conversation read before: read again');
  assert.equal(aiFor(talk, f({ [talk.id]: { ...joy, read: coreRead(talk) } }))?.feeling, 'joy');
  const moved = { ...talk, talk: { ...talk.talk!, lines: [line(200), line(203), line(204)] } };
  assert.notEqual(coreRead(moved), coreRead(talk));
  assert.equal(aiFor(moved, f({ [talk.id]: { ...joy, read: coreRead(talk) } })), undefined, 'its lines changed: read again');
  assert.equal(aiFor(day, null), undefined);
});
