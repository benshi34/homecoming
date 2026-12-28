// Apple's notary service, for package_mac.mjs: what it's sent, and what it said.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const xcrun = (...args) => spawnSync('xcrun', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

// notarytool's JSON, on one line or many, with whatever else it printed around it: null if there's none.
export function reply(out) {
  for (const [from, to] of [[0, out.length], [out.indexOf('{'), out.lastIndexOf('}') + 1]]) {
    try {
      const said = JSON.parse(out.slice(from, to));
      if (said && typeof said === 'object') return said;
    } catch {
      /* the next */
    }
  }
  return null;
}

// Whether a login is saved as this profile, and works: null, or what's wrong.
export function loginProblem(profile) {
  const r = xcrun('notarytool', 'history', '--keychain-profile', profile, '--output-format', 'json');
  return r.status === 0 ? null : (r.stderr || r.stdout || r.error?.message || 'nothing').trim().split('\n')[0];
}

// Checks what was signed (usually a few minutes), then staples its ticket on, so macOS needn't ask Apple about it when
// it's first opened. An app is sent as a .zip, made in `work`.
export function notarize(file, profile, work, wait = 15) {
  const name = path.basename(file);
  let upload = file;
  if (file.endsWith('.app')) {
    upload = path.join(work, `${path.basename(file, '.app')}.zip`);
    const z = spawnSync('ditto', ['-c', '-k', '--keepParent', file, upload], { encoding: 'utf8' });
    if (z.status !== 0) throw new Error(`Couldn't zip ${name} to send it: ${z.stderr}`);
  }
  const r = xcrun('notarytool', 'submit', upload, '--keychain-profile', profile, '--wait', '--output-format', 'json');
  if (upload !== file) fs.rmSync(upload);
  const said = reply(r.stdout ?? '');
  if (said?.status !== 'Accepted') {
    const raw = [r.stderr, r.stdout, r.error?.message].map((s) => s?.trim()).filter(Boolean).join('\n');
    if (!said?.status) {
      throw new Error(`Apple's notary service didn't answer about ${name}. Nothing was published; build again when you're online.${
        said?.id ? `\nWhat became of it: xcrun notarytool info ${said.id} --keychain-profile ${profile}` : ''}\n${raw}`);
    }
    const log = said.id ? xcrun('notarytool', 'log', said.id, '--keychain-profile', profile).stdout?.trim() : '';
    throw new Error(`Apple's notary service didn't accept ${name}: ${said.status}\n${log || raw}`);
  }
  // Its ticket can take a moment to be there.
  for (let i = 1; ; i++) {
    const s = xcrun('stapler', 'staple', file);
    if (s.status === 0) break;
    if (i === 4) throw new Error(`Apple accepted ${name}, but its ticket couldn't be stapled on:\n${`${s.stdout}${s.stderr}`.trim()}`);
    spawnSync('sleep', [String(wait)]);
  }
  console.log(`  Apple accepted ${name}`);
}
