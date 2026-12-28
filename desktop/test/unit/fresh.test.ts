// npm run fresh (scripts/fresh.mjs) up to opening the app, with a made-up home folder: it works in a new clone, and
// keeps to its own folder.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts');

test('a new clone, with no library yet; the iPhone\'s files have a place of their own, not the real library\'s', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-fresh-'));
  const home = path.join(root, 'home');
  const repo = path.join(root, 'homecoming');
  fs.mkdirSync(path.join(repo, 'desktop/scripts'), { recursive: true });
  for (const f of ['fresh.mjs', 'dev_app.mjs']) fs.copyFileSync(path.join(SCRIPTS, f), path.join(repo, 'desktop/scripts', f));
  fs.symlinkSync(path.resolve(SCRIPTS, '../node_modules'), path.join(repo, 'desktop/node_modules'));
  const support = path.join(home, 'Library/Application Support');
  const shared = path.join(support, 'q1_user_model/iphone');
  fs.mkdirSync(shared, { recursive: true });
  fs.writeFileSync(path.join(shared, 'sms.db'), 'the real library\'s');
  const run = () => spawnSync(process.execPath, [path.join(repo, 'desktop/scripts/fresh.mjs'), '--set-up'], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  let r = run();
  assert.equal(r.status, 0, r.stderr);
  const phone = path.join(support, 'Homecoming (fresh run)/corpus/raw/iphone');
  assert.ok(fs.lstatSync(phone).isDirectory());
  // One from before had the shared folder linked there.
  fs.rmdirSync(phone);
  fs.symlinkSync(shared, phone);
  r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.lstatSync(phone).isDirectory(), 'its own now');
  assert.equal(fs.readFileSync(path.join(shared, 'sms.db'), 'utf8'), 'the real library\'s');
  fs.rmSync(root, { recursive: true });
});
