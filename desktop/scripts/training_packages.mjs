// The Python packages Train Your Own and a trained model's replies need (py/inkling.py), in one folder: tinker, tml-renderers
// and what they load (training_requirements.txt, each wheel pinned by SHA-256), and native/no_torch.c built beside them as
// libtorch_cpu.dylib, a few kilobytes in place of PyTorch's 424 MB.
//
//   npm run training-packages     into tinker-packages/ at the top of the repository, where inkling.py looks when the app is
//                                 run from source. Without it the app works, and only a model of your own can't be used
//   package_mac.mjs               into Homecoming.app (Resources/tinker-packages). They can't be added later: under the
//                                 hardened runtime the app's Python loads only what was signed with the app
//
// The wheels are kept in build/cache/training, so only the first build downloads anything.

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.dirname(DESKTOP);
const PINNED = path.join(DESKTOP, 'scripts', 'training_requirements.txt');
const WHEELS = path.join(DESKTOP, 'build', 'cache', 'training');

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// Every pinned wheel in the cache, downloaded if one isn't there. pip takes nothing whose hash isn't in the list.
function wheels(python) {
  fs.mkdirSync(WHEELS, { recursive: true });
  const want = [...fs.readFileSync(PINNED, 'utf8').matchAll(/--hash=sha256:([0-9a-f]{64})/g)].map((m) => m[1]);
  const here = () => new Set(fs.readdirSync(WHEELS).filter((f) => f.endsWith('.whl')).map((f) => sha256(path.join(WHEELS, f))));
  const missing = (have) => want.filter((h) => !have.has(h)).length;
  if (!missing(here())) return;
  run(python, ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check', 'download', '-q', '--require-hashes', '--no-deps', '--only-binary', ':all:', '-d', WHEELS, '-r', PINNED]);
  if (missing(here())) throw new Error(`${missing(here())} of the wheels in ${path.basename(PINNED)} didn't come`);
}

// What nothing here runs: scripts naming the Python they were installed with, tests, type stubs, and what numpy has for
// building other packages on it.
function trim(dir) {
  fs.rmSync(path.join(dir, 'bin'), { recursive: true, force: true });
  for (const d of ['f2py', '_pyinstaller', '_core/include']) fs.rmSync(path.join(dir, 'numpy', d), { recursive: true, force: true });
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const p = path.join(e.parentPath, e.name);
    if (e.isDirectory() ? /^(tests|__pycache__)$/.test(e.name) : /(\.pyi|\.a|_test\.py)$/.test(e.name)) fs.rmSync(p, { recursive: true, force: true });
  }
}

// The folder `out`, made anew for `python` (3.14, arm64: the wheels are for it), with `py`'s inkling.py checked against it.
export function trainingPackages(python, out, py = path.join(DESKTOP, 'py')) {
  const said = spawnSync(python, ['-I', '-c', 'import platform, sys; print("%d.%d" % sys.version_info[:2], platform.machine())'], { encoding: 'utf8' }).stdout?.trim();
  if (said !== '3.14 arm64') throw new Error(`Your own model needs Python 3.14 on a Mac with Apple silicon; ${python} is ${said || 'not there'}`);
  if (spawnSync('xcode-select', ['-p']).status !== 0) throw new Error('This needs Apple\'s command line tools: run xcode-select --install, then this again');
  wheels(python);
  const part = `${out}.part`; // swapped in whole, so a build that fails leaves the one before it
  fs.rmSync(part, { recursive: true, force: true });
  run(python, ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check', 'install', '-q', '--no-index', '--find-links', WHEELS, '--require-hashes', '--no-deps', '--only-binary', ':all:',
    '--no-compile', '--no-warn-script-location', '--target', part, '-r', PINNED]);
  trim(part);
  // Loaded by its path before anything asks for it (inkling.py), so the name inside it needn't lead anywhere.
  run('cc', ['-dynamiclib', '-O2', '-arch', 'arm64', '-mmacosx-version-min=13.0', '-install_name', '@rpath/libtorch_cpu.dylib', '-o', path.join(part, 'libtorch_cpu.dylib'), path.join(DESKTOP, 'native', 'no_torch.c')]);
  // Compiled here, checked by hash: the app never writes into itself, and loading them uncompiled takes seconds a reply.
  run(python, ['-I', '-m', 'compileall', '-q', '-f', '-j', '0', '--invalidation-mode', 'unchecked-hash', '-s', path.dirname(part), part]);
  checkPackages(python, part, py);
  fs.rmSync(out, { recursive: true, force: true });
  fs.renameSync(part, out);
}

// They load with no PyTorch, transformers or tinker-cookbook, and give the tokens Inkling is trained on (check_training.py).
export function checkPackages(python, packages, py) {
  run(python, ['-I', '-B', path.join(DESKTOP, 'scripts', 'check_training.py'), packages, py, path.join(DESKTOP, 'test', 'fixtures', 'inkling_tokens.json')]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { findPython } = await import('../src/main/paths.ts');
  const out = path.join(REPO, 'tinker-packages');
  try {
    trainingPackages(findPython(process.env), out);
  } catch (e) {
    console.error(`training-packages: ${e.message}`);
    process.exit(1);
  }
  console.log(`${out} (${execFileSync('du', ['-sh', out]).toString().split('\t')[0].trim()})`);
}
