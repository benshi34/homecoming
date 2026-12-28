// Whose work Homecoming comes with, and their licenses, in one file people can read (Homecoming's Help menu,
// Acknowledgements): every license and notice inside the app, so one that's added comes with its own. Chromium's, a web
// page of 20 MB, sits beside it.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const LICENSE = /^(licen[sc]e|copying|notice|third_party)[^/]*$/i;
const CODE = /\.(py|pyc|js|mjs|ts|so|dylib)$/i;

// A package's own name, from its .dist-info; else the folder its license is in.
function ownerOf(file, root) {
  const parts = path.relative(root, file).split(path.sep);
  const info = parts.findIndex((p) => p.endsWith('.dist-info'));
  if (info >= 0) return parts[info].replace('.dist-info', '').replace('-', ' ');
  const named = /^LICENSE-(.+)$/i.exec(parts.at(-1)); // LICENSE-ewfprobe, beside others
  return named ? named[1] : parts.at(-2) === 'data' ? 'Word list' : parts.at(-2);
}

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (e.isFile()) yield p;
  }
}

// resources: the app's Resources folder. modules: node_modules, for what's built into the window.
export function acknowledgements(resources, modules) {
  const said = new Map(); // a license's text -> the names it's said for
  const add = (name, text) => {
    const key = crypto.createHash('sha256').update(text.replace(/\s+/g, ' ')).digest('hex');
    const was = said.get(key) ?? { names: [], text: text.trim() };
    if (!was.names.includes(name)) was.names.push(name);
    said.set(key, was);
  };
  const read = (f) => fs.readFileSync(f, 'utf8');
  add('What Homecoming comes with', read(path.join(resources, 'app/data/THIRD_PARTY.md')));
  add('Electron', read(path.join(modules, 'electron/LICENSE')));
  for (const m of ['react', 'react-dom', 'scheduler']) add(m, read(path.join(modules, m, 'LICENSE')));
  add('Python', read([...files(path.join(resources, 'python/lib'))].find((f) => /python3\.\d+\/LICENSE\.txt$/.test(f))));
  for (const d of ['connectors', 'python', 'tinker-packages']) {
    const root = path.join(resources, d);
    const here = [...files(root)].sort();
    const covered = new Set();
    for (const f of here) {
      if (!LICENSE.test(path.basename(f)) && !/\.dist-info\/licenses\//.test(f)) continue;
      if (CODE.test(f) || /python3\.\d+\/LICENSE\.txt$/.test(f)) continue;
      add(ownerOf(f, root), read(f));
      covered.add(ownerOf(f, root));
    }
    // One that came without the text: what it says its license is.
    for (const f of here.filter((x) => x.endsWith('.dist-info/METADATA'))) {
      if (covered.has(ownerOf(f, root))) continue;
      const head = read(f).split('\n\n')[0];
      add(ownerOf(f, root), ['License-Expression', 'License', 'Author', 'Home-page'].map((k) => head.match(new RegExp(`^${k}: .*$`, 'm'))?.[0]).filter(Boolean).join('\n'));
    }
  }
  const rule = '='.repeat(78);
  return `Homecoming is made with other people's work. Thank you to all of them.

Each one's license is below. The licenses of Chromium, which Electron is built on, are in
LICENSES.chromium.html, beside this file.

${[...said.values()].map((s) => `${rule}\n${s.names.join('\n')}\n${rule}\n\n${s.text}\n`).join('\n')}`;
}
