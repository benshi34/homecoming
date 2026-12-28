// npm run install-app (scripts/install_app.mjs) into a made-up Applications folder, with a stand-in build: the Homecoming
// that's there stays until a whole new one can take its place.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/install_app.mjs');
const roots: string[] = [];
after(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-install-'));
  roots.push(root);
  const apps = path.join(root, 'Applications');
  const bin = path.join(root, 'bin');
  const desktop = path.join(root, 'homecoming/desktop');
  for (const d of [apps, bin, path.join(desktop, 'scripts')]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(desktop, 'scripts/install_app.mjs'));
  // The stand-in build: an app that's only its Info.plist, a program and a note of which it is, signed ad hoc.
  fs.writeFileSync(path.join(desktop, 'scripts/package_mac.mjs'), `import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const app = ${JSON.stringify(path.join(desktop, 'release/Homecoming.app'))};
fs.rmSync(app, { recursive: true, force: true });
fs.mkdirSync(app + '/Contents/MacOS', { recursive: true });
fs.mkdirSync(app + '/Contents/Resources');
fs.writeFileSync(app + '/Contents/Info.plist', '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.homecoming.desktop</string><key>CFBundleExecutable</key><string>Homecoming</string></dict></plist>');
fs.copyFileSync('/usr/bin/true', app + '/Contents/MacOS/Homecoming');
fs.writeFileSync(app + '/Contents/Resources/which', process.env.WHICH);
execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
`);
  const app = path.join(apps, 'Homecoming.app');
  const install = (which: string) => spawnSync(process.execPath, [path.join(desktop, 'scripts/install_app.mjs')],
    { encoding: 'utf8', env: { ...process.env, HOMECOMING_APPLICATIONS: apps, WHICH: which, PATH: `${bin}:${process.env.PATH}` } });
  return { apps, bin, app, install, which: () => fs.readFileSync(path.join(app, 'Contents/Resources/which'), 'utf8') };
}

test('installed, then replaced, with nothing left beside it', () => {
  const w = world();
  for (const v of ['one', 'two']) {
    const r = w.install(v);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(w.which(), v);
    assert.deepEqual(fs.readdirSync(w.apps), ['Homecoming.app']);
  }
});

test('the copy stops part-way, or isn\'t whole: the one you had is still there, and works', () => {
  const w = world();
  assert.equal(w.install('one').status, 0);
  for (const ditto of ['mkdir -p "$3/Contents"; echo "No space left on device" >&2; exit 1', '/usr/bin/ditto "$@"; echo cut > "$3/Contents/Resources/which"']) {
    fs.writeFileSync(path.join(w.bin, 'ditto'), `#!/bin/sh\n${ditto}\n`, { mode: 0o755 });
    const r = w.install('two');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /couldn't be copied[\s\S]*The one there is still the one you had/);
    assert.equal(w.which(), 'one');
    assert.deepEqual(fs.readdirSync(w.apps), ['Homecoming.app']);
  }
  // Stopped between the two renames: the earlier one comes back, even when the next try stops too.
  fs.renameSync(w.app, path.join(w.apps, '.homecoming-old'));
  assert.equal(w.install('two').status, 1);
  assert.equal(w.which(), 'one');
});
