// Old records with the Mac somewhere else, off screen: someone who lives in Chicago and went to Tokyo has the Mac in
// Shanghai, then in Los Angeles. A conversation and a source's samples show the day and hour it was where they were,
// the same in both, and the app keeps the zones the Mac has been in.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { launch, openSources, readJson, REPO, type Running, type Sandbox, sandbox, sandboxEnv, selectSource, shot, until, find } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;
const two = (n: number) => String(n).padStart(2, '0');

function write(source: string, rows: Record<string, unknown>[]) {
  fs.appendFileSync(path.join(sb.corpus, 'normalized', `${source}.jsonl`), rows.map((r, i) => `${JSON.stringify({ id: `${source}-${i}`, source, meta: {}, ...r })}\n`).join(''));
}
const said = (ts: string, from: string, text: string) => ({ kind: 'message', ts, is_me: from === 'me', author: from, thread: 'iMessage;-;+14155550144', thread_name: 'Bo Diaz', text });
const start = async (tz: string) => {
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: tz, TZ: tz, UMP_EXPLORE_WARM: '1', UMP_EXPLORE_WARM_MS: '0' }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
};

before(() => {
  sb = sandbox();
  fs.mkdirSync(path.join(sb.corpus, 'normalized'), { recursive: true });
  fs.writeFileSync(path.join(sb.corpus, 'identity.json'), JSON.stringify({ names: ['Ada Lovelace'], emails: [], usernames: [], phones: [] }));
  // At home in Chicago in February and March 2024, but for a week in Tokyo.
  const days = (month: number, from: number, to: number, tz: string) => Array.from({ length: to - from + 1 }, (_, i) => ({ kind: 'health_day', ts: `2024-${two(month)}-${two(from + i)}`, title: 'Health', meta: { steps: 5000 + i, tz } }));
  write('health', [...days(2, 1, 29, 'America/Chicago'), ...days(3, 1, 9, 'America/Chicago'), ...days(3, 10, 17, 'Asia/Tokyo'), ...days(3, 18, 31, 'America/Chicago')]);
  write('imessage', [
    said('2024-02-15T04:05:00Z', 'Bo Diaz', "happy valentine's day, my love"), // February 14, 10:05 pm
    said('2024-02-15T04:20:00Z', 'me', 'and to you, always'),
    said('2024-02-15T05:40:00Z', 'Bo Diaz', 'still up?'), // 11:40 pm
    said('2024-03-12T14:30:00Z', 'me', 'the ramen here at midnight, unreal'), // Tokyo, 11:30 pm
  ]);
  fs.writeFileSync(path.join(sb.corpus, 'manifest.json'), JSON.stringify({ imessage: { count: 4, ran_at: '2024-04-01T00:00:00Z' }, health: { count: 60, ran_at: '2024-04-01T00:00:00Z' } }));
  execFileSync(PY, [path.join(REPO, 'connectors/build_index.py')], { env: { ...process.env, CORPUS_DIR: sb.corpus, UMP_TZ: 'UTC' } });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const $ = (sel: string) => run.page.locator(sel);

// A message in its conversation, from their page in Explore; then the same messages in Sources.
async function look(where: string) {
  await run.page.click('[data-testid=nav-explore]');
  await $('[data-testid=explore-card-people][data-ready=yes]').click({ timeout: 120_000 });
  await $('[data-testid=explore-people]').getByText('Bo Diaz').first().click();
  await run.page.getByRole('button', { name: 'First Conversation' }).click();
  await $('[data-testid=convo]').waitFor();
  assert.deepEqual(await $('.convo-day').allInnerTexts(), ['Wednesday, February 14, 2024', 'Tuesday, March 12, 2024'], where);
  assert.deepEqual((await $('.convo-time').allInnerTexts()).map((t) => t.replace(/\s/g, ' ')), ['10:05 PM', '11:40 PM', '11:30 PM'], where);
  assert.match((await $('[data-testid=convo] .msg-row.anchor').getAttribute('title')) ?? '', /Feb 14, 2024, 10:05/);
  await shot(run.page, `zones-convo-${where.replace(/\W/g, '-')}`);
  await run.page.keyboard.press('Escape');
}

test('a message keeps the day and hour it had, with the Mac in Shanghai and then in Los Angeles', async () => {
  await start('Asia/Shanghai');
  await look('Asia/Shanghai');
  const zones = () => (readJson(path.join(sb.userData, 'state.json')) as { zones: [string, string][] }).zones.map((z) => z[1]);
  assert.deepEqual(zones(), ['Asia/Shanghai']);
  await run.close();
  await start('America/Los_Angeles');
  await look('America/Los_Angeles');
  assert.deepEqual(zones(), ['Asia/Shanghai', 'America/Los_Angeles'], 'where the Mac has been');
});

test('and in its source', async () => {
  await until(run.page, 'your library', (x) => !!x.probeTime && find(x, 'imessage').section === 'done');
  await openSources(run.page, 'done');
  await selectSource(run.page, 'imessage');
  await $('[data-testid=samples-recent]').click();
  await $('[data-testid=sample-row]').first().waitFor();
  assert.deepEqual((await $('[data-testid=sample-row] .sample-when').allInnerTexts()).map((t) => t.replace(/\s/g, ' ')),
    ['Mar 12, 2024, 11:30 PM', 'Feb 14, 2024, 11:40 PM', 'Feb 14, 2024, 10:20 PM', 'Feb 14, 2024, 10:05 PM']);
});
