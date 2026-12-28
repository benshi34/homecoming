import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BridgeEvent, StreamResult } from '../../src/main/bridge.ts';
import { errorsBySource, type Finished, type Job, JobQueue, labelFor, type Runner } from '../../src/main/jobs.ts';

// A runner the test drives by hand: each started job waits until finish() is called.
function harness() {
  const started: { job: Job; emit: (e: BridgeEvent) => void; finish: (r?: Partial<StreamResult>) => void; killed: boolean; stdinSeen?: string }[] = [];
  const runner: Runner = (job, onEvent) => {
    let resolve!: (r: StreamResult) => void;
    const done = new Promise<StreamResult>((r) => (resolve = r));
    const h = {
      job, emit: onEvent, killed: false, stdinSeen: job.stdin,
      finish: (r: Partial<StreamResult> = {}) => resolve({ code: 0, signal: null, failed: [], errors: {}, ...r }),
    };
    started.push(h);
    return { done, kill: () => { h.killed = true; h.finish({ code: null, signal: 'SIGTERM' }); } };
  };
  const q = new JobQueue(runner, () => new Date('2026-10-08T12:00:00Z'));
  const finished: Finished[] = [];
  q.onFinish((f) => finished.push(f));
  return { q, started, finished };
}

const tick = () => new Promise((r) => setImmediate(r));

test('runs one job at a time, in order', async () => {
  const { q, started, finished } = harness();
  q.add({ kind: 'connectors', label: 'a', sourceIds: ['imessage'], connectors: ['imessage'] });
  q.add({ kind: 'iphone', label: 'b', sourceIds: ['iphone_backup'], connectors: ['iphone'] });
  assert.equal(started.length, 1);
  assert.deepEqual(q.list().map((j) => j.state), ['running', 'queued']);
  started[0].finish();
  await tick();
  assert.equal(started.length, 2);
  assert.equal(started[1].job.kind, 'iphone');
  started[1].finish();
  await tick();
  assert.equal(q.busy(), false);
  assert.deepEqual(finished.map((f) => f.job.label), ['a', 'b']);
});

test('a setting changed under a running read: it stops, and what it had left starts over', async () => {
  const { q, started, finished } = harness();
  q.add({ kind: 'connectors', label: 'daily', sourceIds: ['contacts', 'documents', 'apple_notes'], connectors: ['contacts', 'documents', 'apple_notes'], background: true });
  started[0].emit({ type: 'done', connector: 'contacts', seconds: 1 } as BridgeEvent);
  const again = q.restartFor(['documents']);
  assert.ok(again);
  assert.equal(started[0].killed, true, 'the read under the old setting is stopped');
  await tick();
  assert.equal(finished[0].cancelled, true);
  assert.equal(started.length, 2);
  assert.deepEqual(started[1].job.connectors, ['documents', 'apple_notes'], 'what it had finished isn\'t read again');
  assert.deepEqual(started[1].job.sourceIds, ['documents', 'apple_notes']);
  assert.equal(started[1].job.background, true);
});

test('a setting changed after the running read did that source: a run of its own, not folded into it', async () => {
  const { q, started } = harness();
  const spec = { kind: 'connectors' as const, label: 'Reading Documents', sourceIds: ['documents'], connectors: ['documents'] };
  assert.equal(q.restartFor(['documents']), null, 'nothing running, nothing asked: nothing to do');
  q.add({ kind: 'connectors', label: 'daily', sourceIds: ['documents', 'apple_notes'], connectors: ['documents', 'apple_notes'] });
  started[0].emit({ type: 'done', connector: 'documents', seconds: 1 } as BridgeEvent);
  assert.equal(q.add(spec), started[0].job, 'add() leaves it to the running read');
  const job = q.restartFor(['documents'], spec);
  assert.notEqual(job, started[0].job);
  assert.equal(started[0].killed, false, 'documents is done there: the read carries on');
  assert.deepEqual(q.list().map((j) => [j.state, j.connectors.join()]), [['running', 'documents,apple_notes'], ['queued', 'documents']]);
});

test('two settings changed before the running read has stopped: one run after it, with what either changed', async () => {
  const { q, started } = harness();
  const read = (...c: string[]) => ({ kind: 'connectors' as const, label: 'x', sourceIds: c, connectors: c });
  q.add(read('imessage', 'calls', 'browser_history', 'apple_notes'));
  started[0].emit({ type: 'done', connector: 'imessage', seconds: 1 } as BridgeEvent);
  q.restartFor(['imessage', 'calls'], read('imessage', 'calls')); // imessage is done, calls isn't: both again
  q.restartFor(['browser_history'], read('browser_history'));
  assert.equal(started[0].killed, true);
  await tick();
  assert.equal(started.length, 2);
  assert.deepEqual([...started[1].job.connectors].sort(), ['apple_notes', 'browser_history', 'calls', 'imessage']);
  assert.deepEqual([...started[1].job.sourceIds].sort(), ['apple_notes', 'browser_history', 'calls', 'imessage']);
  assert.equal(q.list().length, 1, 'nothing after it');
});

test("held: what's queued waits, the running job carries on, and they start once it's let go", async () => {
  const { q, started } = harness();
  q.add({ kind: 'connectors', label: 'a', sourceIds: ['imessage'], connectors: ['imessage'] });
  const release = q.hold();
  assert.equal(q.runningNow(), true);
  q.add({ kind: 'import', label: 'b', sourceIds: ['x'], connectors: ['imports'] });
  started[0].finish();
  await tick();
  assert.equal(q.runningNow(), false);
  assert.equal(started.length, 1, 'nothing new starts while held');
  assert.deepEqual(q.list().map((j) => j.state), ['queued']);
  const second = q.hold();
  release();
  release(); // twice is once
  await tick();
  assert.equal(started.length, 1, 'still held by the other');
  second();
  await tick();
  assert.equal(started.length, 2);
  assert.equal(started[1].job.label, 'b');
});

test('queued connector jobs merge; a duplicate of the running job is dropped', async () => {
  const { q, started } = harness();
  const first = q.add({ kind: 'connectors', label: 'x', sourceIds: ['imessage'], connectors: ['imessage'] });
  assert.equal(q.add({ kind: 'connectors', label: 'x', sourceIds: ['imessage'], connectors: ['imessage'] }), first);
  const queued = q.add({ kind: 'connectors', label: 'y', sourceIds: ['photos'], connectors: ['photos'] });
  const merged = q.add({ kind: 'connectors', label: 'z', sourceIds: ['apple_notes', 'photos'], connectors: ['apple_notes', 'photos'] });
  assert.equal(merged, queued);
  assert.deepEqual(merged.connectors, ['photos', 'apple_notes']);
  assert.equal(merged.label, 'Reading 2 sources on this Mac');
  assert.equal(q.list().length, 2);
  started[0].finish();
  await tick();
  assert.deepEqual(started[1].job.sourceIds, ['photos', 'apple_notes']);
});

test('a read the person asks for while the app\'s own is waiting or running counts as asked for', async () => {
  const { q, started } = harness();
  const spec = (id: string, asked?: boolean) => ({ kind: 'connectors' as const, label: 'x', sourceIds: [id], connectors: [id], background: true, ...(asked ? { asked } : {}) });
  const run = q.add(spec('imessage'));
  assert.ok(!run.asked);
  assert.equal(q.add(spec('imessage', true)), run);
  assert.equal(run.asked, true);
  const queued = q.add(spec('photos'));
  assert.ok(!queued.asked);
  q.add(spec('photos', true));
  assert.equal(queued.asked, true);
  started[0].finish();
  await tick();
  started[1].finish();
});

test('import jobs merge too, iPhone jobs never do', () => {
  const { q } = harness();
  q.add({ kind: 'iphone', label: 'p', sourceIds: ['iphone_backup'], connectors: ['iphone'] });
  q.add({ kind: 'iphone', label: 'p', sourceIds: ['iphone_backup'], connectors: ['iphone'] });
  const a = q.add({ kind: 'import', label: 'i', sourceIds: ['discord'], connectors: ['imports'] });
  const b = q.add({ kind: 'import', label: 'i', sourceIds: ['linkedin'], connectors: ['imports'] });
  assert.equal(a, b);
  assert.deepEqual(b.sourceIds, ['discord', 'linkedin']);
  assert.deepEqual(q.list().map((j) => j.kind), ['iphone', 'iphone', 'import']);
});

test('cancel: queued jobs vanish, the running one is killed', async () => {
  const { q, started, finished } = harness();
  q.add({ kind: 'connectors', label: 'run', sourceIds: ['photos'], connectors: ['photos'] });
  const later = q.add({ kind: 'iphone', label: 'later', sourceIds: ['iphone_backup'], connectors: ['iphone'] });
  assert.ok(q.cancel(later.id));
  assert.equal(q.list().length, 1);
  assert.ok(q.cancelForSource('photos'));
  await tick();
  assert.ok(started[0].killed);
  assert.equal(finished[0].cancelled, true);
  assert.equal(q.busy(), false);
  assert.equal(q.cancel('nope'), false);
});

test('cancelAll empties the queue and stops the running job', async () => {
  const { q, started, finished } = harness();
  q.add({ kind: 'connectors', label: 'a', sourceIds: ['photos'], connectors: ['photos'] });
  q.add({ kind: 'iphone', label: 'b', sourceIds: ['iphone_backup'], connectors: ['iphone'] });
  q.cancelAll();
  await tick();
  assert.ok(started[0].killed);
  assert.equal(started.length, 1, 'the queued job never starts');
  assert.equal(finished.length, 1);
  assert.equal(q.busy(), false);
});

test('the password reaches the runner and is then dropped', async () => {
  const { q, started } = harness();
  const j = q.add({ kind: 'iphone', label: 'p', sourceIds: ['iphone_backup'], connectors: ['iphone'], stdin: 'secret\n' });
  assert.equal(started[0].stdinSeen, 'secret\n');
  assert.equal(j.stdin, undefined);
  assert.ok(!JSON.stringify(q.list()).includes('secret'));
});

test('events update the running job and its log', () => {
  const { q, started } = harness();
  const lines: string[] = [];
  q.onLine((_j, l) => lines.push(l));
  let changes = 0;
  q.onChange(() => changes++);
  const j = q.add({ kind: 'connectors', label: 'r', sourceIds: ['imessage'], connectors: ['imessage'] });
  started[0].emit({ type: 'start', connector: 'imessage' });
  started[0].emit({ type: 'log', connector: 'imessage', line: '[imessage] 12 records' });
  started[0].emit({ type: 'error', connector: 'imessage', error: 'locked' });
  for (let i = 0; i < 500; i++) started[0].emit({ type: 'raw', line: `line ${i}` });
  assert.equal(j.current, 'imessage');
  assert.equal(j.lastLine, 'line 499');
  assert.equal(j.log.length, 400);
  assert.equal(lines[0], '[imessage] 12 records');
  assert.equal(lines[1], 'imessage: locked');
  assert.ok(changes > 500);
  assert.equal(q.list()[0].startedAt, '2026-10-08T12:00:00.000Z');
});

test('a line is only progress; a start, an error or the end is a change (the window hears those at once)', async () => {
  const { q, started } = harness();
  const seen: boolean[] = [];
  q.onChange((progress) => seen.push(progress));
  q.add({ kind: 'import', label: 'i', sourceIds: ['spotify'], connectors: ['imports'] });
  started[0].emit({ type: 'start', connector: 'imports' });
  started[0].emit({ type: 'log', connector: 'imports', line: '[spotify] 3 records' });
  started[0].emit({ type: 'raw', line: 'Traceback' });
  started[0].emit({ type: 'error', connector: 'imports', error: 'boom' });
  started[0].finish();
  await tick();
  assert.deepEqual(seen, [false, false, false, true, true, false, false]);
});

test('an import asked to read everything again keeps asking when another merges into it', () => {
  const { q, started } = harness();
  q.add({ kind: 'connectors', label: 'busy', sourceIds: ['imessage'], connectors: ['imessage'] });
  q.add({ kind: 'import', label: 'again', sourceIds: ['spotify'], connectors: ['imports'], args: ['--reread'] });
  const j = q.add({ kind: 'import', label: 'new', sourceIds: ['x'], connectors: ['imports'] });
  assert.deepEqual(j.args, ['--reread']);
  assert.deepEqual(j.sourceIds, ['spotify', 'x']);
  assert.equal(started.length, 1);
});

test('errors land on the right sources', () => {
  const map = { imessage: 'imessage', photos: 'photos', iphone: 'iphone_backup' };
  const job = { id: 'j', kind: 'connectors', label: '', sourceIds: ['imessage', 'photos'], connectors: ['imessage', 'photos'], state: 'running', log: ['a', 'b', 'c', 'd'] } as Job;
  assert.deepEqual(errorsBySource(job, { code: 1, signal: null, failed: ['photos'], errors: { photos: 'boom' } }, map), { photos: 'boom' });
  assert.deepEqual(errorsBySource(job, { code: 1, signal: null, failed: ['build_index'], errors: { build_index: 'disk full' } }, map),
    { imessage: 'disk full', photos: 'disk full' });
  assert.deepEqual(errorsBySource(job, { code: 2, signal: null, failed: [], errors: {} }, map),
    { imessage: 'It stopped before it finished.', photos: 'It stopped before it finished.' });
  assert.deepEqual(errorsBySource(job, { code: 0, signal: null, failed: [], errors: {} }, map), {});
  const imp = { ...job, kind: 'import', sourceIds: ['discord', 'linkedin'] } as Job;
  assert.deepEqual(errorsBySource(imp, { code: 1, signal: null, failed: ['imports'], errors: { imports: 'BadZipFile' } }, map),
    { discord: 'BadZipFile', linkedin: 'BadZipFile' });
});

test('import parser errors find the export that caused them', () => {
  const parsers = { x_archive: ['x'], meta: ['instagram', 'facebook'], csv_exports: ['linkedin', 'reddit'] };
  const job = { id: 'j', kind: 'import', label: '', sourceIds: ['discord'], connectors: ['imports'], state: 'running', log: [] } as unknown as Job;
  const res = (errors: Record<string, string>) => ({ code: 1, signal: null, failed: Object.keys(errors), errors });
  // an old X export breaks while importing Discord: the error is X's, Discord is fine
  assert.deepEqual(errorsBySource(job, res({ 'imports:x_archive': 'KeyError' }), {}, parsers), { x: 'KeyError' });
  // Meta's parser fails: blame the Meta export that has a file waiting
  assert.deepEqual(errorsBySource(job, res({ 'imports:meta': 'boom' }), {}, parsers, (id) => id === 'facebook'), { facebook: 'boom' });
  // ...or the one this job was importing
  const both = { ...job, sourceIds: ['linkedin', 'discord'] } as Job;
  assert.deepEqual(errorsBySource(both, res({ 'imports:csv_exports': 'bad csv' }), {}, parsers), { linkedin: 'bad csv' });
  // an unknown parser falls back to the job's sources
  assert.deepEqual(errorsBySource(job, res({ 'imports:new_thing': 'x' }), {}, parsers), { discord: 'x' });
});

test('labels', () => {
  assert.equal(labelFor({ kind: 'connectors', connectors: ['photos'] }), 'Reading Photos', 'by the source\'s name');
  assert.equal(labelFor({ kind: 'connectors', connectors: ['calendar_events'] }), 'Reading Calendar');
  assert.equal(labelFor({ kind: 'connectors', connectors: [] }), 'Reading this Mac', 'never "Reading undefined"');
  assert.equal(labelFor({ kind: 'connectors', connectors: ['a', 'b', 'c'] }), 'Reading 3 sources on this Mac');
  assert.equal(labelFor({ kind: 'iphone', connectors: [] }), 'Reading the iPhone backup');
  assert.equal(labelFor({ kind: 'import', connectors: [] }), 'Importing downloaded exports');
  assert.equal(labelFor({ kind: 'index', connectors: [] }), 'Updating your library');
});

test('Mail the first time: a run of its own after everything else, which nothing joins', async () => {
  const { q, started } = harness();
  q.add({ kind: 'connectors', label: 'a', sourceIds: ['imessage'], connectors: ['imessage'], first: true });
  q.add({ kind: 'connectors', label: 'mail', sourceIds: ['apple_mail'], connectors: ['mail_app'], last: true });
  q.after({ kind: 'connectors', label: 'git', sourceIds: ['git_commits'], connectors: ['git_commits'] });
  q.add({ kind: 'connectors', label: 'notes', sourceIds: ['apple_notes'], connectors: ['apple_notes'] });
  assert.deepEqual(q.list().map((j) => j.connectors), [['imessage'], ['git_commits', 'apple_notes'], ['mail_app']]);
  assert.deepEqual(q.list().map((j) => !!j.first), [true, false, false]);
  started[0].finish();
  await tick();
  started[1].finish();
  await tick();
  // Under way when who you are changes: it starts over, still apart.
  assert.deepEqual(started[2].job.connectors, ['mail_app']);
  q.restartFor(['mail_app'], { kind: 'connectors', label: 'mail', sourceIds: ['apple_mail'], connectors: ['mail_app'] });
  assert.equal(started[2].killed, true);
  await tick();
  assert.deepEqual([started.length, started[3].job.connectors], [4, ['mail_app']]);
});

test('how far a run has come, as the readers say it', () => {
  const { q, started } = harness();
  q.add({ kind: 'connectors', label: 'a', sourceIds: ['contacts', 'apple_mail'], connectors: ['contacts', 'mail_app'] });
  const say = (...es: object[]) => es.forEach((e) => started[0].emit(e as BridgeEvent));
  say({ type: 'plan', seconds: { contacts: 1, mail_app: 9, build_index: 2 } }, { type: 'start', connector: 'contacts' });
  assert.deepEqual([q.list()[0].plan, q.list()[0].currentAt], [{ contacts: 1, mail_app: 9, build_index: 2 }, '2026-10-08T12:00:00.000Z']);
  say({ type: 'error', connector: 'contacts', error: 'no' }, { type: 'start', connector: 'mail_app' }, { type: 'progress', connector: 'mail_app', done: 500, total: 1000 });
  assert.deepEqual([q.list()[0].took, q.list()[0].finished, q.list()[0].through], [{ contacts: 0 }, [], { done: 500, total: 1000 }], 'one that failed is over, not read');
  say({ type: 'done', connector: 'mail_app', seconds: 8, records: 990 }, { type: 'start', connector: 'build_index' });
  assert.deepEqual([q.list()[0].took, q.list()[0].brought, q.list()[0].through], [{ contacts: 0, mail_app: 8 }, { mail_app: 990 }, undefined]);
});
