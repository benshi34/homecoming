// Looking for a newer Homecoming (src/main/updates.ts), with a stand-in for GitHub: nothing here reaches the network.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { errorsGoTo } from '../../src/main/errors.ts';
import { FEED_URL, findNode, keptUpdate, lastLines, lookForUpdate, PUBLIC_REPO, readRun, runDownload, stillUpdating, UPDATE_URL, updateDue } from '../../src/main/updates.ts';

const CHANGELOG = `# What's new in Homecoming

## 0.5.0

- **Five.**

## 0.4.0

- **Four.**

## 0.3.0

- **Three.**
`;
const answer = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch;

test('a newer version: it, and what\'s new in each since this one', async () => {
  let asked: { url: string; init?: RequestInit } | null = null;
  const get = (async (url: string, init?: RequestInit) => {
    asked = { url, init };
    return new Response(CHANGELOG);
  }) as unknown as typeof fetch;
  const found = await lookForUpdate(UPDATE_URL, '0.3.0', get);
  assert.equal(found?.version, '0.5.0');
  assert.deepEqual(found?.releases.map((r) => r.version), ['0.5.0', '0.4.0']);
  assert.equal(asked!.url, 'https://raw.githubusercontent.com/benshi34/homecoming/main/CHANGELOG.md', 'one public file');
  assert.equal(asked!.init?.method, undefined, 'a plain GET');
  assert.equal(asked!.init?.body, undefined, 'nothing sent');
  assert.equal(asked!.init?.headers, undefined, 'nothing about you in its headers');
});

test('the newest already, or newer than GitHub\'s: nothing to update to', async () => {
  assert.equal(await lookForUpdate(UPDATE_URL, '0.5.0', answer(CHANGELOG)), null);
  assert.equal(await lookForUpdate(UPDATE_URL, '0.6.0', answer(CHANGELOG)), null);
});

test('a downloaded copy is offered what its latest release has, not a version only the changelog names yet', async () => {
  const feed = 'https://example.com/release.json';
  const both = (release: string | null) => (async (u: string) => (u !== feed ? new Response(CHANGELOG)
    : release === null ? new Response('', { status: 404 }) : new Response(release))) as unknown as typeof fetch;
  const at = (v: string) => JSON.stringify({ currentRelease: v, releases: [] });
  const found = await lookForUpdate(UPDATE_URL, '0.3.0', both(at('0.4.0')), feed);
  assert.equal(found?.version, '0.4.0');
  assert.deepEqual(found?.releases.map((r) => r.version), ['0.4.0'], 'what\'s new up to it');
  assert.equal((await lookForUpdate(UPDATE_URL, '0.3.0', both(at('0.5.0')), feed))?.version, '0.5.0');
  assert.equal(await lookForUpdate(UPDATE_URL, '0.4.0', both(at('0.4.0')), feed), null, 'has it already');
  assert.equal(await lookForUpdate(UPDATE_URL, '0.3.0', both(null), feed), null, 'nothing released yet');
  await assert.rejects(lookForUpdate(UPDATE_URL, '0.3.0', both('<html>'), feed), /Try again later/);
});

test('an update still going is told from another program with its process id', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-pid-'));
  fs.writeFileSync(path.join(dir, 'update_app.mjs'), 'setTimeout(() => {}, 30_000);');
  const p = spawn(process.execPath, [path.join(dir, 'update_app.mjs')]);
  await new Promise((r) => p.once('spawn', r));
  assert.equal(stillUpdating(p.pid!), true);
  assert.equal(stillUpdating(process.pid), false);
  assert.equal(stillUpdating(0), false);
  p.kill();
  await new Promise((r) => p.once('exit', r));
  assert.equal(stillUpdating(p.pid!), false);
  fs.rmSync(dir, { recursive: true });
});

test('when it can\'t tell, it says why in words', async () => {
  await assert.rejects(lookForUpdate(UPDATE_URL, '0.3.0', (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch), /^Error: Couldn't look for updates\. Are you online\?$/);
  await assert.rejects(lookForUpdate(UPDATE_URL, '0.3.0', answer('Not Found', 404)), /^Error: Couldn't look for updates\. Try again later\.$/);
  await assert.rejects(lookForUpdate(UPDATE_URL, '0.3.0', answer('<html>a captive portal</html>')), /^Error: Couldn't look for updates\. Try again later\.$/);
});

test('a version found before is kept until this app is it', () => {
  const u = { at: '2026-10-20T10:00:00Z', version: '0.5.0', releases: [], notified: '0.5.0', tried: '2026-10-20T10:00:00Z' };
  assert.deepEqual(keptUpdate(u, '0.3.0'), u);
  assert.deepEqual(keptUpdate(u, '0.5.0'), { at: u.at, notified: '0.5.0', tried: u.tried }, 'updated: nothing to show, not said again, not looked again yet');
  assert.equal(keptUpdate(undefined, '0.3.0'), undefined);
});

test('the public repository, however it was cloned; nothing else', () => {
  for (const url of ['https://github.com/benshi34/homecoming.git', 'https://github.com/benshi34/homecoming', 'git@github.com:benshi34/homecoming.git'])
    assert.match(url, PUBLIC_REPO);
  for (const url of ['https://github.com/benshi34/q1_user_model.git', 'https://github.com/someone/homecoming.git', 'https://github.com/benshi34/homecoming-fork.git'])
    assert.doesNotMatch(url, PUBLIC_REPO);
});

test('where an update is: what update_app.mjs wrote, and its last lines', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-run-'));
  const status = path.join(dir, 'status.json');
  const log = path.join(dir, 'update.log');
  assert.deepEqual(readRun(status), { state: 'running', step: undefined, message: undefined }, 'just started');
  assert.equal(lastLines(log), '');
  fs.writeFileSync(status, JSON.stringify({ state: 'running', step: 'Getting what it needs…' }));
  fs.writeFileSync(log, `${Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n')}\n\n`);
  assert.equal(readRun(status)?.step, 'Getting what it needs…');
  const last = lastLines(log).split('\n');
  assert.equal(last.length, 40);
  assert.equal(last.at(-1), 'line 59');
  fs.writeFileSync(status, JSON.stringify({ state: 'failed', message: 'You\'ve changed a file here' }));
  assert.equal(readRun(status)?.state, 'failed');
  fs.rmSync(dir, { recursive: true });
});

test('Node, from the PATH or where its installers put it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-node-'));
  fs.writeFileSync(path.join(dir, 'node'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(findNode(`/nowhere:${dir}`), path.join(dir, 'node'));
  fs.chmodSync(path.join(dir, 'node'), 0o644);
  assert.notEqual(findNode(dir), path.join(dir, 'node'), 'one that can\'t run isn\'t it');
  fs.rmSync(dir, { recursive: true });
});

// A downloaded copy's Update, with a stand-in for Electron's updater.
function downloading(check: (u: EventEmitter) => void = () => {}) {
  const said: { state: string; step?: string; message?: string }[] = [];
  const quits: boolean[] = [];
  let installs = 0;
  let feed: unknown;
  const u = Object.assign(new EventEmitter(), { setFeedURL: (o: unknown) => (feed = o), checkForUpdates: () => check(u), quitAndInstall: () => installs++ });
  runDownload(u as never, FEED_URL, '9.9.0', (r) => said.push(r), (yes) => quits.push(yes));
  return { u, said, quits, last: () => said.at(-1)!, installs: () => installs, feed: () => feed };
}

test('a downloaded copy: gets the new version, then quits to be replaced', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ump-errors-'));
  errorsGoTo(dir);
  const d = downloading();
  assert.deepEqual(d.feed(), { url: FEED_URL, serverType: 'json' });
  d.u.emit('update-available');
  assert.match(d.last().step!, /Downloading Homecoming 9\.9\.0/);
  assert.equal(d.installs(), 0);
  d.u.emit('update-downloaded');
  assert.equal(d.installs(), 1);
  assert.deepEqual(d.quits, [true]);
  // It couldn't be put in place after all: said, and closing the window works as it did.
  d.u.emit('error', new Error('no room'));
  assert.equal(d.last().state, 'failed');
  assert.doesNotMatch(d.last().message!, /no room/, 'said plainly');
  assert.match(fs.readFileSync(path.join(dir, 'errors.log'), 'utf8'), /Updating Homecoming: Error: no room/, 'its own words are kept');
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(d.quits, [true, false]);
});

test('a downloaded copy: a release still going up, a failed download, an app that isn\'t signed; then a second try', () => {
  const early = downloading((u) => u.emit('update-not-available'));
  assert.match(early.last().message!, /isn't ready to download yet/);
  const d = downloading((u) => u.emit('error', new Error('offline')));
  assert.equal(d.last().state, 'failed');
  d.u.emit('error', new Error('said late')); // nobody's updating: ignored, and it doesn't stop the app
  assert.equal(d.said.filter((s) => s.state === 'failed').length, 1);
  assert.equal(downloading(() => { throw new Error('not signed'); }).last().state, 'failed');
  runDownload(d.u as never, FEED_URL, '9.9.0', (r) => d.said.push(r as never), () => {});
  assert.equal(d.said.filter((s) => s.state === 'failed').length, 2, 'said once for the second try');
  assert.equal(d.installs(), 0);
});

test('when it looks by itself: a day after one that got an answer; one that didn\'t, within the hour', () => {
  const now = Date.now(), ago = (hours: number) => new Date(now - hours * 3600_000).toISOString();
  assert.equal(updateDue(undefined, now), true, 'never looked');
  assert.equal(updateDue({ at: ago(2), tried: ago(2) }, now), false, 'answered two hours ago');
  assert.equal(updateDue({ at: ago(21), tried: ago(21) }, now), true, 'a day ago');
  assert.equal(updateDue({ at: ago(48), tried: ago(1) }, now), true, 'the last try had no network');
  assert.equal(updateDue({ at: ago(48), tried: ago(0.2) }, now), false, 'just tried');
  assert.equal(updateDue({ tried: ago(1) }, now), true, 'none has got an answer yet');
});
