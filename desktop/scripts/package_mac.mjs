// Builds Homecoming.app, and a .dmg holding it, for Macs with Apple silicon:  npm run package  ->  release/
// With --app, the app alone (npm run install-app puts it in Applications).
// Signed with a Developer ID (below), also what a downloaded copy's Update gets: the app as a .zip, and
// Homecoming-update.json, which names it. All three go on the GitHub release.
//
// The app carries everything it needs, so nothing is installed or downloaded when it runs:
//   Resources/app/         the built interface (dist/, with CHANGELOG.md and build.json: its version's commit and the
//                          day it was built, which About Homecoming shows), py/ and data/
//   Resources/connectors/  the connectors, with the vendored iLEAPP and its packages (vendor/ileapp-packages, installed
//                          here from its wheels)
//   Resources/harness/, Resources/training/  the few harness files Query a Past You's replies, and Train Your Own, are
//                          made with (below)
//   Resources/python/      its own Python 3.14, with cryptography and pypdf installed, compiled ahead of time
//   Resources/tinker-packages/  what a model of your own is trained and asked with (training_packages.mjs)
//   Resources/licenses/    everyone's licenses (licenses.mjs), which Acknowledgements in the Help menu opens
// Downloaded here, the first time, each checked against its pinned SHA-256: the standalone Python build
// (astral-sh/python-build-standalone), pypdf's wheel, and the wheels in training_requirements.txt. Electron is the one
// npm ci installed, zipped for the packager. Apple's command line tools (git needs them too) build one small library.
//
// Signing. By default the app is signed ad hoc, not with an Apple Developer ID: built on the Mac that runs it, macOS
// opens it without asking, but a downloaded one needs System Settings -> Privacy & Security -> Open Anyway.
//   --release           what people download: --sign with this Mac's Developer ID and --notarize homecoming. What it
//                       needs is looked at first, all of it, before a build that takes minutes; --check stops there
//   --sign "Developer ID Application: Name (TEAMID)"  signs every piece with that identity (from the login keychain),
//                       with the hardened runtime and a secure timestamp, as notarization requires
//   --notarize <profile>  then has Apple's notary service check the app and the .dmg, and staples its ticket to each.
//                       The profile is one saved with  xcrun notarytool store-credentials <profile> ; what it holds
//                       stays in the keychain
//   --hardened          ad hoc, with the hardened runtime: to try what it changes without a certificate. Library
//                       validation (each library signed by the app's team) can't pass ad hoc, so it's turned off;
//                       with a Developer ID, everything here is signed by one team and it stays on.

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { acknowledgements } from './licenses.mjs';
import { loginProblem, notarize } from './notary.mjs';
import { checkPackages, trainingPackages } from './training_packages.mjs';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.dirname(DESKTOP);
const OUT = path.join(DESKTOP, 'release');
const STAGE = path.join(OUT, 'stage');
const CACHE = path.join(DESKTOP, 'build', 'cache');
const PKG = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
const ELECTRON = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'node_modules/electron/package.json'), 'utf8')).version;
const PYTHON = {
  url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20260929/cpython-3.14.7%2B20260929-aarch64-apple-darwin-install_only.tar.gz',
  sha256: '0211ccf04c5e0a0feb0b9bf1148030e1f6a31b8eae624f13919a7752a4e3dc79',
};
const PYPDF = {
  url: 'https://files.pythonhosted.org/packages/3c/2c/c43c03eaf630435f023f1dc61ec4a4a78951ad5530a62c71cc89bde307b7/pypdf-6.19.0-py3-none-any.whl',
  sha256: '7e5d6e730e7dae87d560a2cee218b852f6498c8be61966f3cd02ead971e48d14',
};

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const step = (s) => console.log(`\n== ${s}`);

// A pinned download, kept in build/cache, refused unless it's exactly the file that was pinned.
function fetchPinned({ url, sha256: want }) {
  const file = path.join(CACHE, decodeURIComponent(path.basename(new URL(url).pathname)));
  if (!fs.existsSync(file) || sha256(file) !== want) {
    fs.mkdirSync(CACHE, { recursive: true });
    run('curl', ['-fsSL', '-o', `${file}.part`, url]);
    fs.renameSync(`${file}.part`, file);
  }
  const got = sha256(file);
  if (got !== want) {
    fs.rmSync(file);
    throw new Error(`${path.basename(file)}: SHA-256 is ${got}, expected ${want}`);
  }
  return file;
}

// Copies a folder, leaving out compiled files, caches, tests and Finder's leftovers.
function copyTree(from, to, skip = () => false) {
  fs.cpSync(from, to, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(from, src);
      return !/(^|\/)(__pycache__|\.DS_Store|\.pytest_cache)($|\/)|\.pyc$/.test(rel) && !skip(rel);
    },
  });
}

// Signing (above).
function option(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return undefined;
  const value = process.argv[i + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
}
const RELEASE = process.argv.includes('--release');
const identities = () => [...execFileSync('security', ['find-identity', '-v', '-p', 'codesigning']).toString().matchAll(/"(.+)"/g)].map((m) => m[1]);
const developerIds = () => identities().filter((n) => n.startsWith('Developer ID Application: '));
const IDENTITY = option('--sign') ?? (RELEASE ? developerIds()[0] ?? 'Developer ID Application' : '-');
const NOTARY = option('--notarize') ?? (RELEASE ? 'homecoming' : undefined);
const FOR_PEOPLE = IDENTITY !== '-' && !process.argv.includes('--app'); // a .dmg to give people
const HARDENED = IDENTITY !== '-' || process.argv.includes('--hardened');
// A build for the end-to-end tests. It has an ID of its own: macOS takes a copy with the installed app's ID and another
// signature for that app when it opens, and turns the installed one's Full Disk Access off.
const TEST_HOOKS = process.argv.includes('--test-hooks');

// What each part may do beyond the hardened runtime's defaults. Electron's processes compile JavaScript into code they
// then run (allow-jit). The app sends Apple Events too: to Mail, to send a request the person chose to send (main.ts
// sendMail), and from an update, asking an old copy to quit (install_app.mjs). Python, its libraries and Electron's
// small tools need nothing.
const ENTITLEMENTS = {
  app: ['com.apple.security.cs.allow-jit', 'com.apple.security.automation.apple-events'],
  helper: ['com.apple.security.cs.allow-jit'],
  tool: [],
};
const entitlementFiles = {};
function entitlements(kind) {
  const keys = [...ENTITLEMENTS[kind], ...(IDENTITY === '-' ? ['com.apple.security.cs.disable-library-validation'] : [])];
  if (!keys.length) return null;
  entitlementFiles[kind] ??= path.join(STAGE, `${kind}.entitlements`);
  fs.writeFileSync(entitlementFiles[kind], `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${keys.map((k) => `  <key>${k}</key>\n  <true/>\n`).join('')}</dict>
</plist>
`);
  return entitlementFiles[kind];
}

// 'executable', 'library' (dylibs, Python's extension modules) or null for a file that isn't Mach-O code. 64-bit
// (as stored on Apple silicon) or universal, whose first architecture's header says; a Java class file starts like a
// universal one, but with a far larger count of architectures.
function machO(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(20);
    if (fs.readSync(fd, head, 0, 20, 0) < 20) return null;
    let at = 0;
    if (head.readUInt32BE(0) === 0xcafebabe && head.readUInt32BE(4) > 0 && head.readUInt32BE(4) < 20) at = head.readUInt32BE(16);
    else if (head.readUInt32LE(0) !== 0xfeedfacf) return null;
    const h = Buffer.alloc(16);
    fs.readSync(fd, h, 0, 16, at);
    if (h.readUInt32LE(0) !== 0xfeedfacf) return null;
    return h.readUInt32LE(12) === 2 ? 'executable' : 'library'; // MH_EXECUTE
  } finally {
    fs.closeSync(fd);
  }
}

function codesign(target, kind) {
  const args = ['--force', '--sign', IDENTITY];
  const ent = HARDENED && kind !== 'library' && entitlements(kind);
  if (HARDENED) args.push('--options', 'runtime');
  if (ent) args.push('--entitlements', ent);
  if (IDENTITY !== '-') args.push('--timestamp');
  const r = spawnSync('codesign', [...args, target], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`codesign ${path.relative(OUT, target)}: ${r.stderr.trim()}`);
}

// Every piece of code signed on its own, innermost first, then each bundle around it (Electron's helpers and
// frameworks), then the app: codesign --deep would sign what's nested without the options and entitlements each needs.
function sign(app) {
  const code = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) { // links aren't followed: what they point to is here too
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        if (/\.(app|framework)$/.test(e.name)) code.push([p, e.name.endsWith('.app') ? 'helper' : 'library']);
      } else if (e.isFile()) {
        const kind = machO(p);
        if (kind) code.push([p, kind === 'executable' ? 'tool' : 'library']);
      }
    }
  })(path.join(app, 'Contents'));
  const depth = (p) => p.split(path.sep).length;
  for (const [p, kind] of code.sort(([a], [b]) => depth(b) - depth(a))) codesign(p, kind);
  codesign(app, 'app');
  return code.length;
}

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Build this on a Mac with Apple silicon');
if (NOTARY && IDENTITY === '-') throw new Error('--notarize needs --sign "Developer ID Application: …"');
// Everything a signed build needs, looked at before the build, which takes minutes: what's missing, all of it.
// What people download is built from the public repository's clone, exactly as it was committed there: this app carries its
// source, and the private repository's holds more than the public one's.
function missing() {
  const git = (...args) => spawnSync('git', ['-C', REPO, ...args], { encoding: 'utf8' }).stdout.trim();
  const out = [];
  const have = identities();
  if (!have.includes(IDENTITY)) {
    out.push(RELEASE && !process.argv.includes('--sign') ? 'There\'s no valid Developer ID Application certificate in your keychain. Make one at developer.apple.com, under Certificates.'
      : `There's no signing identity "${IDENTITY}" in the keychain: security find-identity -v -p codesigning lists them.`);
  } else if (RELEASE && !process.argv.includes('--sign') && developerIds().length > 1) out.push(`There's more than one Developer ID: add --sign "${IDENTITY}", or the one the last release was signed with.`);
  const login = NOTARY && loginProblem(NOTARY);
  if (login) out.push(`The notary login saved as "${NOTARY}" doesn't work. Save it again with: xcrun notarytool store-credentials ${NOTARY}. Apple's tool said: ${login}`);
  if (FOR_PEOPLE) {
    if (TEST_HOOKS) out.push('--test-hooks is for the tests\' own build, never one for people.');
    if (!/github\.com[:/]benshi34\/homecoming(\.git)?$/i.test(git('remote', 'get-url', 'origin'))) out.push(`Sign a release from a clone of the public repository; ${REPO} isn't one.`);
    if (git('status', '--porcelain')) out.push(`${REPO} has changes that aren't committed: git status says which.`);
    const newest = /^##\s+v?(\d+(?:\.\d+)*)\b/m.exec(fs.readFileSync(path.join(REPO, 'CHANGELOG.md'), 'utf8'))?.[1];
    if (newest !== PKG.version) out.push(`desktop/package.json says ${PKG.version}, and CHANGELOG.md's newest version is ${newest}.`);
  }
  const { bavail, bsize } = fs.statfsSync(DESKTOP);
  if (bavail * bsize < ROOM) out.push(`There's ${(bavail * bsize / 1e9).toFixed(1)} GB free on this disk, and building takes about ${ROOM / 1e9} GB.`);
  return out;
}
const ROOM = 4e9;
if (IDENTITY !== '-') {
  const no = missing();
  if (no.length) {
    console.error(`Not ready to build the release:\n${no.map((l) => `  - ${l}`).join('\n')}\nNothing was built.`);
    process.exit(1);
  }
  console.log(`Ready to build Homecoming ${PKG.version}, signed as ${IDENTITY}${NOTARY ? ' and notarized' : ''}.`);
}
if (process.argv.includes('--check')) process.exit(0);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

step('The interface');
// A .dmg's app updates by download if it's signed: macOS's updater takes only an app signed as the one it replaces.
const UPDATES = !process.argv.includes('--app') && (IDENTITY !== '-' || TEST_HOOKS);
run('node', ['build.mjs'], { cwd: DESKTOP, env: { ...process.env, HOMECOMING_DOWNLOAD: process.argv.includes('--app') ? '' : UPDATES ? 'signed' : 'unsigned' } });
const appDir = path.join(STAGE, 'app');
fs.mkdirSync(appDir);
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: PKG.name, productName: PKG.productName, version: PKG.version, main: PKG.main }, null, 2));
for (const d of ['dist', 'py', 'data']) copyTree(path.join(DESKTOP, d), path.join(appDir, d), (rel) => d === 'dist' && rel.endsWith('.map'));

step('The connectors');
const connectors = path.join(STAGE, 'connectors');
// Without its tests, and the notes and scripts for working on it.
copyTree(path.join(REPO, 'connectors'), connectors, (rel) => rel === 'tests' || rel.startsWith('tests/') || /^[^/]*\.md$|^vendor\/[^/]*\.(md|sh)$/.test(rel));

// What only a run or a reply would miss, long after the build: said now.
for (const f of ['py/yourself.py', 'py/you_model.py', 'py/inkling.py', 'py/train.py', 'py/train_run.py', 'py/train_grade.py', 'py/train_tune.py', 'data/training']) {
  if (!fs.existsSync(path.join(appDir, f))) throw new Error(`desktop/${f} isn't there, and the app needs it to train a model or answer with one`);
}

// Query a Past You's reply is the harness's own (desktop/py/yourself.py), and Train Your Own's examples are made with it
// (py/train.py): the few files of it that run without the training stack, at the places they have in the repository
// (Resources/harness, Resources/training).
step('The reply loop');
const harness = path.join(STAGE, 'harness');
const training = path.join(STAGE, 'training');
fs.mkdirSync(harness);
fs.mkdirSync(training);
for (const f of ['codex_loop.py', 'index.py', 'profiles.py', 'revise.py', 'sqlview.py', 'style_bank.py', 't3.py']) fs.copyFileSync(path.join(REPO, 'harness', f), path.join(harness, f));
for (const f of ['build_sft.py', 'sft_families.py']) fs.copyFileSync(path.join(REPO, 'training', f), path.join(training, f));

step(`Python (${path.basename(decodeURIComponent(PYTHON.url))})`);
run('tar', ['-xzf', fetchPinned(PYTHON), '-C', STAGE]); // makes STAGE/python
const python = path.join(STAGE, 'python');
const py = path.join(python, 'bin', 'python3');
const lib = fs.readdirSync(path.join(python, 'lib')).find((d) => /^python3\.\d+$/.test(d));
for (const d of ['test', 'idlelib', 'tkinter', 'turtledemo', 'lib2to3']) fs.rmSync(path.join(python, 'lib', lib, d), { recursive: true, force: true });
// Nor Tcl/Tk, its window toolkit.
for (const d of fs.readdirSync(path.join(python, 'lib'))) if (/^(lib)?(tcl|tk|itcl|thread)\d/.test(d)) fs.rmSync(path.join(python, 'lib', d), { recursive: true });
for (const f of fs.readdirSync(path.join(python, 'lib', lib, 'lib-dynload'))) if (f.startsWith('_tkinter')) fs.rmSync(path.join(python, 'lib', lib, 'lib-dynload', f));
const wheels = path.join(connectors, 'vendor', 'ileapp-wheels');
fetchPinned(PYPDF);
// Offline from here: cryptography (and what it needs) from the vendored wheels, pypdf from the pinned one.
run(py, ['-m', 'pip', 'install', '--no-index', '--find-links', wheels, '--find-links', CACHE, '--no-warn-script-location', '--disable-pip-version-check',
  'cryptography', 'pypdf'], { env: { ...process.env, PIP_NO_INDEX: '1', PYTHONNOUSERSITE: '1' } });
// The commands those packages install name this staging folder's Python, and nothing runs them.
for (const f of fs.readdirSync(path.join(python, 'bin'))) {
  const p = path.join(python, 'bin', f);
  if (fs.lstatSync(p).isFile() && fs.readFileSync(p).subarray(0, 500).includes(STAGE)) fs.rmSync(p);
}
run(py, ['-c', 'import cryptography, pypdf, sqlite3, venv, ensurepip; print("python ok:", cryptography.__version__, pypdf.__version__)']);
// iLEAPP's packages, installed into the app here rather than into a virtualenv the first time it runs: code installed
// after the app is signed doesn't carry the app's signature, and under the hardened runtime macOS won't load it.
// connectors/ileapp.py runs iLEAPP with them when they're here; the wheels aren't needed after that.
const ileappPackages = path.join(connectors, 'vendor', 'ileapp-packages');
run(py, ['-m', 'pip', 'install', '-q', '--no-index', '--find-links', wheels, '--target', ileappPackages, '--no-warn-script-location', '--disable-pip-version-check',
  '-r', path.join(connectors, 'vendor', 'ileapp-requirements.txt')], { env: { ...process.env, PIP_NO_INDEX: '1', PYTHONNOUSERSITE: '1' } });
fs.rmSync(path.join(ileappPackages, 'bin'), { recursive: true, force: true }); // console scripts, naming this staging folder's Python
fs.rmSync(wheels, { recursive: true });
// Every module iLEAPP will run loads (one that doesn't stops iLEAPP's plugin loader, and iLEAPP with it).
run(py, ['-c', 'import sys; sys.path.insert(0, "."); from pathlib import Path; from scripts.plugin_loader import PluginLoader; '
  + 'print("iLEAPP ok:", len(list(PluginLoader([Path("scripts/artifacts"), Path(sys.argv[1])]).plugins)), "modules")', path.join(connectors, 'ileapp_modules')],
{ cwd: path.join(connectors, 'vendor', 'iLEAPP'), env: { ...process.env, PYTHONPATH: ileappPackages, PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1' } });
// The same goes for what a model of your own needs. Compiled and checked there.
step('The training packages');
const tinker = path.join(STAGE, 'tinker-packages');
trainingPackages(py, tinker);
// Compiled ahead of time, checked by hash, so the app never writes .pyc files into itself.
for (const d of [path.join(python, 'lib'), connectors, harness, training, path.join(appDir, 'py')]) {
  try {
    execFileSync(py, ['-m', 'compileall', '-q', '-f', '-j', '0', '--invalidation-mode', 'unchecked-hash', '-s', STAGE, d], { stdio: ['ignore', 'inherit', 'inherit'] }); // -q: only errors; -f: what pip compiled too; -s: without this Mac's folders in them
  } catch {
    // Ours must all compile: one that doesn't would fail in the app, not here.
    if (d !== path.join(python, 'lib')) throw new Error(`Python files under ${path.relative(STAGE, d)} don't compile (above): the app would be broken`);
    console.log(`  (some files under ${path.relative(STAGE, d)} don't compile for this Python; they're left as source)`);
  }
}

step(`Electron ${ELECTRON}, from node_modules`);
// npm ci leaves Electron itself to be downloaded the first time it's used (its own install.js, checked against the
// checksums it comes with): on a new checkout, that's now.
if (!fs.existsSync(path.join(DESKTOP, 'node_modules/electron/dist/Electron.app'))) run(process.execPath, [path.join(DESKTOP, 'node_modules/electron/install.js')]);
const zips = path.join(STAGE, 'electron-zip');
fs.mkdirSync(zips);
// No resource forks or extended attributes: unzipped, they'd be ._ files, which code signing refuses.
run('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--keepParent', path.join(DESKTOP, 'node_modules/electron/dist/Electron.app'), path.join(zips, `electron-v${ELECTRON}-darwin-arm64.zip`)]);

step('Homecoming.app');
const [built] = await packager({
  dir: appDir, out: path.join(STAGE, 'pkg'), name: PKG.productName, platform: 'darwin', arch: 'arm64', electronVersion: ELECTRON, electronZipDir: zips,
  appBundleId: TEST_HOOKS ? 'org.homecoming.desktop.test' : 'org.homecoming.desktop', appVersion: PKG.version, appCopyright: `© ${new Date().getFullYear()} Homecoming`, appCategoryType: 'public.app-category.productivity', icon: path.join(DESKTOP, 'build', 'icon.icns'),
  asar: false, prune: false, overwrite: true, darwinDarkModeSupport: true,
  // What macOS shows when it asks whether Homecoming may control Mail (ENTITLEMENTS).
  // ElectronSquirrelPreventDowngrades: Update never puts an older version in place of a newer one.
  extendInfo: { ElectronSquirrelPreventDowngrades: true, NSAppleEventsUsageDescription: 'Homecoming uses Mail to send the data requests you choose to send, and Photos to show you a photo or video you open there.' },
});
const appPath = path.join(OUT, `${PKG.productName}.app`);
fs.renameSync(path.join(built, `${PKG.productName}.app`), appPath);
// Added here rather than as the packager's extraResource, which turns Python's relative links (bin/python3 ->
// python3.14) into absolute ones pointing at this staging folder. ditto keeps them as they are.
for (const d of [connectors, harness, training, python, tinker]) run('ditto', [d, path.join(appPath, 'Contents', 'Resources', path.basename(d))]);
// Electron's own reasons for the camera, the microphone and Bluetooth, which Homecoming never asks for.
const plist = path.join(appPath, 'Contents', 'Info.plist');
for (const k of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSAudioCaptureUsageDescription', 'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription']) {
  spawnSync('plutil', ['-remove', k, plist]); // not there in every Electron
}
step('Licenses');
const licenses = path.join(appPath, 'Contents', 'Resources', 'licenses');
const modules = path.join(DESKTOP, 'node_modules');
fs.mkdirSync(licenses);
fs.writeFileSync(path.join(licenses, 'Acknowledgements.txt'), acknowledgements(path.dirname(licenses), modules));
fs.copyFileSync(path.join(DESKTOP, '..', 'LICENSE'), path.join(licenses, 'Homecoming.txt'));
fs.copyFileSync(path.join(modules, 'electron/dist/LICENSES.chromium.html'), path.join(licenses, 'LICENSES.chromium.html'));
// Electron's fuses, switches built into its framework, set before signing. Off: running as plain Node
// (ELECTRON_RUN_AS_NODE), NODE_OPTIONS and the --inspect flags. Any of them would let another program run its own code
// in this app, with its Full Disk Access. The one for what a file:// page may do (7) stays on: with it off the window has
// no storage of its own (localStorage), and its Content-Security-Policy already keeps it from fetching files or holding frames.
step('Fuses');
const framework = path.join(appPath, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework');
const wire = fs.readFileSync(framework);
const sentinel = wire.indexOf(Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'));
if (sentinel < 0) throw new Error('Electron\'s fuses weren\'t found: is this Electron too new or too old for this script?');
const at = sentinel + 32; // a version byte, the number of fuses, then '0' or '1' for each
// A build for the end-to-end tests keeps --inspect, which Playwright drives the app through.
for (const fuse of TEST_HOOKS ? [0, 2] : [0, 2, 3]) if (fuse < wire[at + 1] && wire[at + 2 + fuse] !== 0x72) wire[at + 2 + fuse] = 0x30; // 'r': removed
fs.writeFileSync(framework, wire);
// A build for the end-to-end tests keeps the settings they use (src/main/env_guard.ts); one to install doesn't.
if (TEST_HOOKS) fs.writeFileSync(path.join(appPath, 'Contents/Resources/app/.test-hooks'), '');
// Every piece signed, so Apple silicon runs it. Ad hoc, Gatekeeper asks once about a downloaded copy; with a
// Developer ID and notarized, it doesn't.
step(IDENTITY === '-' ? `Signing ad hoc${HARDENED ? ', with the hardened runtime' : ''}` : `Signing as ${IDENTITY}`);
run('find', [appPath, '-name', '._*', '-delete']);
console.log(`  ${sign(appPath)} pieces of code, then the app`);
run('codesign', ['--verify', '--deep', '--strict', appPath]);
// As it is now, signed, with its own Python: the replies' program and the training one load with every file they need, and
// give Inkling's tokens.
const inside = (...p) => path.join(appPath, 'Contents', 'Resources', ...p);
checkPackages(inside('python', 'bin', 'python3'), inside('tinker-packages'), inside('app', 'py'));
if (NOTARY) {
  step('Notarizing the app (usually a few minutes)');
  notarize(appPath, NOTARY, STAGE);
  run('spctl', ['--assess', '--type', 'execute', '--verbose', appPath]); // "source=Notarized Developer ID"
}

const mb = (f) => `${(fs.statSync(f).size / 1e6).toFixed(0)} MB`;
const du = (d) => execFileSync('du', ['-sh', d]).toString().split('\t')[0];
if (process.argv.includes('--app')) {
  fs.rmSync(STAGE, { recursive: true, force: true });
  console.log(`\n${appPath} (${du(appPath)})`);
  process.exit(0);
}

step('The disk image');
const dmgDir = path.join(STAGE, 'dmg');
fs.mkdirSync(dmgDir);
run('cp', ['-cR', appPath, dmgDir]);
fs.symlinkSync('/Applications', path.join(dmgDir, 'Applications'));
const dmg = path.join(OUT, `${PKG.productName}.dmg`);
run('hdiutil', ['create', '-quiet', '-volname', PKG.productName, '-srcfolder', dmgDir, '-ov', '-format', 'UDZO', dmg]);
if (IDENTITY !== '-') run('codesign', ['--sign', IDENTITY, '--timestamp', dmg]);
if (NOTARY) {
  step('Notarizing the disk image (usually a few minutes)');
  notarize(dmg, NOTARY, STAGE);
  // As macOS will look at them on someone's Mac.
  run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose', dmg]);
  for (const f of [appPath, dmg]) run('xcrun', ['stapler', 'validate', '-q', f]);
}
if (UPDATES) {
  step('The update');
  const zip = path.join(OUT, `${PKG.productName}-${PKG.version}-arm64.zip`);
  run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', appPath, zip]);
  const url = `https://github.com/benshi34/homecoming/releases/download/v${PKG.version}/${path.basename(zip)}`;
  fs.writeFileSync(path.join(OUT, `${PKG.productName}-update.json`), `${JSON.stringify({
    currentRelease: PKG.version,
    releases: [{ version: PKG.version, updateTo: { version: PKG.version, name: `Homecoming ${PKG.version}`, pub_date: new Date().toISOString(), notes: '', url } }],
  }, null, 2)}\n`);
  console.log(`  ${zip} (${mb(zip)})`);
}
fs.rmSync(STAGE, { recursive: true, force: true });

console.log(`\n${appPath} (${du(appPath)})\n${dmg} (${mb(dmg)})\nSHA-256 ${sha256(dmg)}`);
if (NOTARY) console.log(`\nReady: Homecoming ${PKG.version}, signed, notarized and checked. For its GitHub release, v${PKG.version}:\n${fs.readdirSync(OUT).filter((f) => !f.endsWith('.app')).map((f) => `  ${path.join(OUT, f)}`).join('\n')}`);
