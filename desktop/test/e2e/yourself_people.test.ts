// Query a Past You's start page with many people to be: a few faces at first, ten more at a time or everyone, and back
// to a few; a search finds anyone; the other yous show all along. A made-up library of twenty people.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { claudeChecked, DESKTOP, launch, REPO, type Running, type Sandbox, sandbox, sandboxEnv } from './harness.ts';

let sb: Sandbox;
let run: Running;
const PY = process.env.UMP_PYTHON || '/usr/local/bin/python3';
const look = async (name: string) => process.env.UMP_SHOTS && run.page.screenshot({ path: path.join(process.env.UMP_SHOTS, `${name}.png`) });
// Twenty made-up people, each with a chat: the first texted most, the last least.
const NAMES = ['Ada Byron', 'Bea Moss', 'Cal Reyes', 'Dot Lim', 'Eli Park', 'Fay Wren', 'Gus Hale', 'Hal Ito', 'Ivy Cole', 'Jo Banks',
  'Kit Shaw', 'Lou Faber', 'Max Ortiz', 'Nia Dove', 'Oz Kemp', 'Pia Rossi', 'Quin Ash', 'Rex Lang', 'Sky Noor', 'Tess Vale'];

before(async () => {
  sb = sandbox({ identity: true });
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'ask-corpus', sb.corpus]);
  const lines: string[] = [];
  NAMES.forEach((name, i) => {
    for (let k = 0; k < 40 - i; k++) {
      lines.push(JSON.stringify({ id: `imessage-p${i}-${k}`, source: 'imessage', kind: 'message', ts: `2026-0${1 + (k % 9)}-1${k % 10}T12:00:00Z`, author: k % 2 ? 'me' : name,
        is_me: k % 2 === 1, thread: `iMessage;-;p${i}@example.com`, thread_name: name, text: `hello ${k}` }));
    }
  });
  // A text from an earlier year, so there are other yous to be.
  lines.push(JSON.stringify({ id: 'imessage-old', source: 'imessage', kind: 'message', ts: '2024-06-01T17:00:00Z', author: 'me', is_me: true,
    thread: 'iMessage;-;p0@example.com', thread_name: NAMES[0], text: 'see you at the lake' }));
  fs.appendFileSync(path.join(sb.corpus, 'normalized/imessage.jsonl'), `${lines.join('\n')}\n`);
  execFileSync(PY, [path.join(REPO, 'connectors/build_index.py')], { env: { ...process.env, CORPUS_DIR: sb.corpus } });
  fs.mkdirSync(sb.userData, { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 1, onboarding: { done: true, moreDone: true },
    ask: { retention: { ...claudeChecked().retention, codex: new Date().toISOString() } } }));
  run = await launch(sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', FAKE_CALLS: path.join(sb.root, 'calls.jsonl'),
    UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'),
  }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

test('a few people at first; ten more at a time, everyone, or a few again; a search finds anyone; other yous all along', async () => {
  const p = run.page;
  const people = p.locator('[data-testid=yourself-start] [data-testid=yourself-person]');
  const names = () => people.evaluateAll((els) => els.map((e) => e.querySelector('.n')!.textContent));
  const buttons = () => p.locator('.y-picks-more button').allInnerTexts();
  await p.locator('[data-testid=nav-yourself]').click();
  await p.locator('button[data-action=ai-on]').click();
  await people.nth(5).waitFor();
  // The six texted most, then what more there is: ten more, or all of them (the library's own people too).
  assert.deepEqual(await names(), NAMES.slice(0, 6));
  const [more, every] = await buttons();
  assert.equal(more, 'Show 10 More');
  const total = Number(/Show All (\d+)/.exec(every)![1]);
  assert.ok(total >= NAMES.length, every);
  // The other yous show from the start, above the people.
  await p.getByTestId('yourself-selves-head').waitFor();
  assert.ok(await p.locator('[data-testid=yourself-self]').count() >= 1);
  await look('yourself-people-few');
  // Ten more, then a few again.
  await p.locator('button[data-action=yourself-more]').click();
  assert.deepEqual(await names(), NAMES.slice(0, 16));
  await look('yourself-people-more');
  assert.deepEqual(await buttons(), [`Show ${Math.min(10, total - 16)} More`, ...(total - 16 > 10 ? [`Show All ${total}`] : []), 'Show Less']);
  await p.locator('button[data-action=yourself-less]').click();
  assert.deepEqual(await names(), NAMES.slice(0, 6));
  // Everyone, then a few again; the one picked stays in view though further down.
  await p.locator('button[data-action=yourself-all]').click();
  assert.equal(await people.count(), total);
  assert.deepEqual(await buttons(), ['Show Less']);
  await people.filter({ hasText: 'Tess Vale' }).click();
  await p.locator('button[data-action=yourself-less]').click();
  assert.deepEqual(await names(), [...NAMES.slice(0, 6), 'Tess Vale']);
  assert.equal(await p.getByTestId('yourself-summary').getAttribute('aria-label'), 'You’ll be Tess Vale, texting you now.');
  // A search finds anyone, with no Show buttons; cleared, a few again.
  await p.getByTestId('yourself-search').fill('kemp');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=yourself-start] [data-testid=yourself-person]').length === 1);
  assert.deepEqual(await names(), ['Oz Kemp']);
  assert.equal((await buttons()).length, 0);
  await p.getByTestId('yourself-search').fill('');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=yourself-start] [data-testid=yourself-person]').length === 7);
  assert.deepEqual(await names(), [...NAMES.slice(0, 6), 'Tess Vale']);
});
