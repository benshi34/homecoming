// The search index behind what was read (a read cut short before its last step) is rebuilt on launch, and taking a phone
// out is finished; an index that won't build is tried once, not again after every job.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { act, DESKTOP, find, launch, readJson, type Running, type Sandbox, sandbox, sandboxEnv, snap, until } from './harness.ts';

let sb: Sandbox;
let run: Running | null = null;
after(async () => {
  await run?.close();
  sb?.cleanup();
});

test('an index that won\'t build is tried once', async () => {
  sb = sandbox();
  // Data read, no index; and a line in it the index can't take.
  fs.mkdirSync(path.join(sb.corpus, 'normalized'), { recursive: true });
  fs.writeFileSync(path.join(sb.corpus, 'normalized', 'broken.jsonl'), 'not json\n');
  fs.writeFileSync(path.join(sb.corpus, 'manifest.json'), '{}');
  run = await launch(sandboxEnv(sb));
  const started = (s: { log: { line: string }[] }) => s.log.filter((l) => l.line === 'Started: Updating your library').length;
  await until(run.page, 'tried', (x) => started(x) === 1 && !x.jobs.length, 60_000);
  // Jobs after it (the Mac being read, if it is) don't set it off again for the same data.
  await new Promise((r) => setTimeout(r, 4000));
  const s = await snap(run.page);
  const reads = s.log.filter((l) => /^Started: /.test(l.line) && !/Updating your library/.test(l.line)).length;
  assert.ok(started(s) <= 1 + reads, `${started(s)} rebuilds for ${reads} reads`);
  assert.ok(!fs.existsSync(path.join(sb.corpus, 'corpus.db')));
  assert.ok(!s.log.some((l) => l.line.trim() === 'Read'), 'no empty "Read" toast'); // toasts are logged too
});

test('a new version reads your exports again without announcing them again', async () => {
  const box = sandbox({ identity: true });
  let r: Running | null = null;
  try {
    // Two exports in the library, as the version before left them: read, and not yet read by this one.
    r = await launch(sandboxEnv(box, { UMP_NO_AUTORUN: '1' }));
    await until(r.page, 'first look', (x) => !!x.probeTime);
    for (const id of ['discord', 'x']) await act(r.page, id, 'add-file', { paths: [box.exports[id]] });
    const s = await until(r.page, 'both read', (x) => !x.jobs.length && ['discord', 'x'].every((id) => find(x, id).section === 'done'), 90_000);
    await r.close();
    const f = path.join(box.userData, 'state.json');
    fs.writeFileSync(f, JSON.stringify({ ...readJson(f), readers: 1 }));
    r = await launch(sandboxEnv(box));
    await r.page.evaluate(() => {
      const said: string[] = ((window as unknown as { said: string[] }).said = []);
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('.arrival, [data-testid=celebration]')) said.push((el as HTMLElement).innerText);
      }).observe(document.body, { childList: true, subtree: true });
    });
    await until(r.page, 'read again', (x) => !x.jobs.length && x.log.some((l) => /Started: Reading your exports again/.test(l.line))
      && ['discord', 'x'].every((id) => find(x, id).section === 'done'), 90_000);
    await r.page.waitForTimeout(500);
    const after = await snap(r.page);
    assert.deepEqual(['discord', 'x'].map((id) => find(after, id).records), ['discord', 'x'].map((id) => find(s, id).records));
    const said = await r.page.evaluate(() => (window as unknown as { said: string[] }).said);
    assert.deepEqual(said.filter((t) => /Discord|^X\b/.test(t)), [], 'nothing about the two it had');
  } finally {
    await r?.close();
    box.cleanup();
  }
});

test('a read stopped before the manifest, and a phone half taken out, are finished on launch', async () => {
  await run?.close();
  sb?.cleanup();
  sb = sandbox();
  const at = (f: string) => path.join(sb.corpus, f);
  const note = (source: string, text: string) => `${JSON.stringify({ id: '1', source, kind: 'note', ts: '2026-09-01T10:00:00Z', text })}\n`;
  const python = (code: string) => execFileSync('python3', ['-c', code], { cwd: path.join(DESKTOP, '..', 'connectors'), encoding: 'utf8',
    env: { ...process.env, HOME: sb.home, CORPUS_DIR: sb.corpus } });
  const found = () => (fs.existsSync(at('corpus.db')) ? python('import json, sqlite3, common; print(json.dumps(sorted(s for (s,) in sqlite3.connect(common.CORPUS / "corpus.db").execute("select distinct source from records"))))') : '');
  fs.mkdirSync(at('normalized'), { recursive: true });
  fs.writeFileSync(at('normalized/fixture_a.jsonl'), note('fixture_a', 'a'));
  fs.writeFileSync(at('manifest.json'), '{"fixture_a": {"count": 1}}');
  python('import build_index; build_index.main()');
  fs.writeFileSync(at('normalized/fixture_b.jsonl'), note('fixture_b', 'published, and then the app was killed'));
  const env = sandboxEnv(sb);
  run = await launch(env);
  await until(run.page, 'found', (x) => !x.jobs.length && found().includes('fixture_b'), 60_000);
  await run.close();
  fs.writeFileSync(at('normalized/phone_notes.jsonl'), note('phone_notes', 'on someone else\'s phone'));
  python('import build_index; build_index.main()');
  assert.ok(found().includes('phone_notes'));
  fs.writeFileSync(at('forgetting_phone'), '');
  run = await launch(env);
  await until(run.page, 'taken out', (x) => x.log.some((l) => /^What was read from that device is out of your library\. /.test(l.line)), 60_000);
  assert.ok(!found().includes('phone_notes') && found().includes('fixture_b'));
  assert.ok(!fs.existsSync(at('forgetting_phone')) && !fs.existsSync(at('normalized/phone_notes.jsonl')));
});
