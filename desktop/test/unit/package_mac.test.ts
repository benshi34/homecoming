// Building the release (scripts/package_mac.mjs, notary.mjs), as far as it goes without Apple or a certificate: stand-ins
// for its tools say what they'd say. Nothing is built, signed or sent.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NOTARY = path.join(DESKTOP, 'scripts/notary.mjs');
const roots: string[] = [];
after(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

function tools(scripts: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-release-'));
  roots.push(root);
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  for (const [name, body] of Object.entries(scripts)) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${root}/ran.log"\n${body}\n`, { mode: 0o755 });
  return { root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, ran: () => fs.readFileSync(path.join(root, 'ran.log'), 'utf8').trim().split('\n') };
}

// notarize() with an xcrun that answers `submit` with this.
function notarize(submit: string, rest = '') {
  const t = tools({ xcrun: `case "$1 $2" in\n"notarytool submit") ${submit};;\n"notarytool log") echo '{"issues":[{"path":"Homecoming.app/x","message":"The signature is invalid."}]}';;\n${rest}\nesac` });
  const dmg = path.join(t.root, 'Homecoming.dmg');
  fs.writeFileSync(dmg, 'made up');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { notarize } from ${JSON.stringify(NOTARY)};
try { notarize(${JSON.stringify(dmg)}, 'homecoming', ${JSON.stringify(t.root)}, 0); } catch (e) { console.log('STOPPED ' + e.message); }`], { env: t.env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { said: r.stdout.trim(), ran: t.ran() };
}
const ACCEPTED = '{"id":"11111111-2222-3333-4444-555555555555","message":"Processing complete","status":"Accepted"}';

test('Apple accepts it, however its answer is laid out: the ticket is stapled on', () => {
  const lines = JSON.stringify(JSON.parse(ACCEPTED), null, 2);
  for (const out of [ACCEPTED, lines, `Conducting pre-submission checks...\n${lines}\nProcessing complete`]) {
    const { said, ran } = notarize(`cat <<'E'\n${out}\nE\n`);
    assert.equal(said, 'Apple accepted Homecoming.dmg');
    assert.match(ran[0], /^xcrun notarytool submit \S+Homecoming\.dmg --keychain-profile homecoming --wait --output-format json$/);
    assert.match(ran[1], /^xcrun stapler staple \S+Homecoming\.dmg$/);
    assert.equal(ran.length, 2);
  }
});

test('its ticket isn\'t there straight away: tried again, and what\'s wrong is said if it never is', () => {
  const late = notarize(`echo '${ACCEPTED}'`, '"stapler staple") [ $(grep -c stapler "$(dirname "$0")/../ran.log") -ge 3 ];;');
  assert.equal(late.said, 'Apple accepted Homecoming.dmg');
  assert.equal(late.ran.length, 4);
  const never = notarize(`echo '${ACCEPTED}'`, '"stapler staple") echo "Record not found" >&2; exit 65;;');
  assert.match(never.said, /^STOPPED Apple accepted Homecoming\.dmg, but its ticket couldn't be stapled on:\nRecord not found/);
});

test('refused, or no answer: stops there with Apple\'s reasons, and nothing is stapled', () => {
  const refused = notarize('echo \'{"id":"1-2","message":"Processing complete","status":"Invalid"}\'');
  assert.match(refused.said, /^STOPPED Apple's notary service didn't accept Homecoming\.dmg: Invalid\n.*The signature is invalid\./);
  assert.match(refused.ran[1], /^xcrun notarytool log 1-2 --keychain-profile homecoming/);
  const offline = notarize('echo "Error: The Internet connection appears to be offline." >&2; exit 1');
  assert.match(offline.said, /^STOPPED Apple's notary service didn't answer about Homecoming\.dmg[\s\S]*appears to be offline/);
  const cut = notarize('echo \'{"id":"1-2","message":"Successfully uploaded file"}\'; exit 1');
  assert.match(cut.said, /notarytool info 1-2 --keychain-profile homecoming/, 'sent, but never heard back: how to look');
  for (const r of [refused, offline, cut]) assert.ok(!r.ran.some((l) => l.includes('stapler')));
});

test('--release --check: everything that\'s missing is said at once, before anything is built', () => {
  const ID = 'Developer ID Application: Made Up (ABCDE12345)';
  const t = tools({
    security: `[ -f "$HAVE_ID" ] && echo '  1) 0123456789ABCDEF "${ID}"'; echo '     1 valid identities found'`,
    xcrun: '[ -f "$HAVE_LOGIN" ] && echo \'{"history":[]}\' || { echo "Error: No Keychain password item found for profile: homecoming" >&2; exit 69; }',
  });
  const repo = path.join(t.root, 'homecoming');
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...a], { stdio: 'ignore' });
  fs.mkdirSync(path.join(repo, 'desktop'), { recursive: true });
  fs.cpSync(path.join(DESKTOP, 'scripts'), path.join(repo, 'desktop/scripts'), { recursive: true });
  fs.symlinkSync(path.join(DESKTOP, 'node_modules'), path.join(repo, 'desktop/node_modules'));
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  fs.writeFileSync(path.join(repo, 'desktop/package.json'), JSON.stringify({ productName: 'Homecoming', version: '0.7.0' }));
  fs.writeFileSync(path.join(repo, 'CHANGELOG.md'), '# What\'s new\n\n## 0.6.0\n\n- Six.\n');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git('remote', 'add', 'origin', 'https://github.com/someone/elsewhere.git');
  const have = { HAVE_ID: path.join(t.root, 'id'), HAVE_LOGIN: path.join(t.root, 'login') };
  const check = () => {
    const r = spawnSync(process.execPath, [path.join(repo, 'desktop/scripts/package_mac.mjs'), '--release', '--check'], { env: { ...t.env, ...have }, encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const no = check();
  assert.equal(no.code, 1);
  for (const says of [/no valid Developer ID Application certificate/, /The notary login saved as "homecoming" doesn't work.*No Keychain password item/, /isn't one\./,
    /changes that aren't committed/, /package\.json says 0\.7\.0, and CHANGELOG\.md's newest version is 0\.6\.0/, /Nothing was built\./]) assert.match(no.out, says);

  for (const f of Object.values(have)) fs.writeFileSync(f, '');
  git('remote', 'set-url', 'origin', 'https://github.com/benshi34/homecoming.git');
  fs.writeFileSync(path.join(repo, 'CHANGELOG.md'), '# What\'s new\n\n## 0.7.0\n\n- Seven.\n\n## 0.6.0\n\n- Six.\n');
  git('add', '-A');
  git('commit', '-q', '--no-gpg-sign', '-m', 'Homecoming 0.7.0');
  const yes = check();
  if (!/GB free/.test(yes.out)) { // this Mac may really be short of room
    assert.equal(yes.code, 0, yes.out);
    assert.equal(yes.out.trim(), `Ready to build Homecoming 0.7.0, signed as ${ID} and notarized.`);
  }
  assert.equal(fs.existsSync(path.join(repo, 'desktop/release')), false, 'nothing built');
});
