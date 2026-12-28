// main/explore.ts: Explore's home built ahead, kept until the library changes, what's asked for first, and what's said
// when one can't be made. A stand-in for python3 says which artifact it was asked for, a moment later.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { errorsGoTo } from '../../src/main/errors.ts';
import { exploreRunner, homeOps } from '../../src/main/explore.ts';
import type { Paths } from '../../src/main/paths.ts';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explore-runner-'));
  const log = path.join(dir, 'ran.txt');
  const py = path.join(dir, 'python3');
  // -u, explore.py, then the artifact and its arguments.
  fs.writeFileSync(py, `#!/bin/sh\necho "$3" >> "${log}"\nsleep 0.15\nprintf '{"op":"%s","at":"%s"}' "$3" "$(date +%s%N)"\n`, { mode: 0o755 });
  const corpus = path.join(dir, 'corpus');
  fs.mkdirSync(corpus);
  const p = { python: py, bridge: path.join(dir, 'py/bridge.py'), repo: dir, corpus, home: dir, packaged: false } as Paths;
  const told: [string, Record<string, unknown>][] = [];
  const explore = exploreRunner(p, dir, path.join(dir, 'cache'), (key, data) => told.push([key, data]));
  const ran = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const db = path.join(corpus, 'corpus.db');
  return { dir, py, explore, ran, told, db, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const d = new Date();
const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; // today, as the home asks
const HOME = homeOps(md).length;
const until = async (what: string, ok: () => boolean) => {
  const end = Date.now() + 15_000;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('with no library, nothing is built ahead', async () => {
  const t = setup();
  t.explore.warm();
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(t.ran(), []);
  t.done();
});

test('quitting stops what\'s being built, and nothing after it starts', async () => {
  const t = setup();
  fs.writeFileSync(t.py, `#!/bin/sh\necho "$3" >> "${path.join(t.dir, 'ran.txt')}"\nexec sleep 30\n`, { mode: 0o755 });
  fs.writeFileSync(t.db, 'one');
  t.explore.warm();
  await until('first started', () => t.ran().length === 1);
  const asked = t.explore('on-this-day', [md]);
  const at = Date.now();
  t.explore.stop();
  assert.ok('error' in ((await asked) as object));
  assert.ok(Date.now() - at < 5_000, 'stopped, not waited for');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(t.ran().length, 1);
  t.done();
});

test('built ahead, in the home\'s order; what\'s asked for goes next, and what was built comes back at once', async () => {
  const t = setup();
  fs.writeFileSync(t.db, 'one');
  t.explore.warm();
  await until('first started', () => t.ran().length === 1);
  // Asked for while the first is built: next, ahead of the rest; and one already on its way is joined, not run twice.
  const theyKnow = t.explore('they-know');
  const first = t.explore('on-this-day', [md]);
  await until('all built', () => t.ran().length === HOME);
  const order = t.ran();
  assert.equal(order[1], 'they-know', 'asked for: next');
  assert.equal(new Set(order).size, order.length, 'each once');
  assert.ok(t.told.some(([k, d]) => k === 'they-know:[]' && d.place === 1), 'told its place in line');
  assert.equal(((await theyKnow) as { op: string }).op, 'they-know');
  assert.equal(((await first) as { op: string }).op, 'on-this-day');
  // Kept: asked for again, it's there without running anything.
  const again = (await t.explore('they-know')) as { at: string };
  assert.equal(again.at, ((await theyKnow) as { at: string }).at);
  assert.equal(t.ran().length, order.length);
  // Built ahead again with nothing changed: nothing runs.
  t.explore.warm();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(t.ran().length, order.length);
  t.done();
});

test('the library changes: the window is told, and it\'s built again', async () => {
  const t = setup();
  fs.writeFileSync(t.db, 'one');
  const a = (await t.explore('people')) as { at: string };
  fs.writeFileSync(t.db, 'two, longer');
  t.explore.warm();
  await until('people again', () => t.ran().filter((x) => x === 'people').length === 2);
  assert.ok(t.told.some(([k, d]) => k === '*' && d.changed), 'the window drops what it had');
  await until('all built', () => t.ran().length === 1 + HOME);
  const b = (await t.explore('people')) as { at: string };
  assert.notEqual(a.at, b.at);
  t.done();
});

test('the first library, after a page was opened with none: the window is told, or it would show nothing for good', async () => {
  const t = setup();
  await t.explore('people');
  assert.ok(!t.told.some(([k]) => k === '*'), 'still none');
  fs.writeFileSync(t.db, 'one');
  t.explore.warm();
  assert.ok(t.told.some(([k, d]) => k === '*' && d.changed));
  await until('all built', () => t.ran().length === 1 + HOME);
  t.done();
});

test('the library changes while one is built: it\'s built again before it\'s given, so the window never keeps an old one', async () => {
  const t = setup();
  const asked = t.explore('people') as Promise<{ at: string }>;
  await until('started, with no library', () => t.ran().length === 1);
  fs.writeFileSync(t.db, 'one');
  const got = await asked;
  assert.deepEqual(t.ran(), ['people', 'people']);
  assert.equal(((await t.explore('people')) as { at: string }).at, got.at, 'the new one, kept');
  t.done();
});

test('what was built from an earlier library doesn\'t stay on disk', async () => {
  const t = setup();
  fs.writeFileSync(t.db, 'one');
  await t.explore('people');
  const cache = path.join(t.dir, 'cache');
  fs.mkdirSync(path.join(cache, 'thumbs'), { recursive: true });
  for (const f of ['stream-2024-05-v7-0a1b.json', 'people-0a1b.json', 'collection.json', 'thumbs/5.jpg']) fs.writeFileSync(path.join(cache, f), '{}');
  await t.explore('made');
  assert.equal(fs.readdirSync(cache).length, 4, 'nothing changed yet');
  fs.writeFileSync(t.db, 'two, longer');
  await t.explore('people');
  assert.deepEqual(fs.readdirSync(cache).sort(), ['collection.json', 'thumbs']);
  t.done();
});

test('quick lookups never wait', async () => {
  const t = setup();
  fs.writeFileSync(t.db, 'one');
  t.explore.warm();
  await until('one started', () => t.ran().length === 1);
  const quick = t.explore('thread', ['5']);
  await until('thread', () => t.ran().includes('thread'));
  assert.equal(t.ran().length, 2, 'the thread ran alongside, not after the rest');
  await quick;
  await until('all built', () => t.ran().length === HOME + 1);
  t.done();
});

test('while one is built the window is told how far it is, and nothing about how', async () => {
  const t = setup();
  fs.writeFileSync(t.py, `#!/bin/sh\necho '@progress {"part": 0.25}' >&2\necho '@progress {"part": 0.5}' >&2\nprintf '{"op":"%s"}' "$3"\n`);
  await t.explore('people');
  assert.deepEqual(t.told, [['people:[]', { started: true }], ['people:[]', { started: true, part: 0.25 }], ['people:[]', { started: true, part: 0.5 }]]);
  assert.deepEqual(t.explore.status(), [], 'done: nothing under way');
  t.done();
});

test('one that breaks says so in plain words; what went wrong goes to errors.log', async () => {
  const t = setup();
  errorsGoTo(t.dir);
  fs.writeFileSync(t.py, '#!/bin/sh\necho "Traceback (most recent call last):" >&2\necho "KeyError: \'ts\'" >&2\nexit 1\n');
  assert.deepEqual(await t.explore('people'), { error: 'This couldn’t be made. Try again.' });
  assert.deepEqual(await t.explore('thread', ['5']), { error: 'This couldn’t be opened. Try again.' });
  const log = fs.readFileSync(path.join(t.dir, 'errors.log'), 'utf8');
  assert.match(log, /Explore people: Traceback \(most recent call last\):\nKeyError: 'ts' \(ended with 1\)/);
  assert.match(log, /Explore thread: /);
  t.done();
});

test('one that failed isn\'t built ahead again until the library changes; asked for, it\'s tried again', async () => {
  const t = setup();
  // This stand-in can't build People.
  fs.writeFileSync(t.py, fs.readFileSync(t.py, 'utf8').replace('printf', '[ "$3" = people ] && { printf \'{"error":"out of time"}\'; exit 0; }\nprintf'));
  fs.writeFileSync(t.db, 'one');
  t.explore.warm();
  await until('all built', () => t.ran().length === HOME);
  t.explore.warm();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(t.ran().filter((x) => x === 'people').length, 1, 'not again for the same library');
  assert.deepEqual(await t.explore('people'), { error: 'out of time' });
  assert.equal(t.ran().filter((x) => x === 'people').length, 2, 'asked for: tried again');
  fs.writeFileSync(t.db, 'two, longer');
  t.explore.warm();
  await until('people again', () => t.ran().filter((x) => x === 'people').length === 3);
  t.done();
});

test('letters cut between two chunks of a long answer stay whole', async () => {
  const t = setup();
  fs.writeFileSync(t.py, '#!/usr/bin/perl\nprint "{\\"x\\":\\"a", "\\xc3\\xa9" x 200000, "\\"}";\n', { mode: 0o755 });
  assert.deepEqual(await t.explore('people'), { x: `a${'é'.repeat(200_000)}` });
  t.done();
});
