// What a reply in Query a Past You runs on (main yourself.ts): the AI picked, or your own trained model, with a stand-in for
// yourself.py that says what it was given and then what the test has it say.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AskFix } from '../../src/shared/ask.ts';
import { selfPerson, type YConversation, type YMine, type YPerson, type YPush } from '../../src/shared/yourself.ts';
import { errorsGoTo } from '../../src/main/errors.ts';
import { NO_TINKER_KEY, Yourself } from '../../src/main/yourself.ts';
import { resolvePaths } from '../../src/main/paths.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yourself-replies-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
fs.mkdirSync(path.join(root, 'app', 'py'), { recursive: true });
// Each step of the plan is a line to say; "wait" waits for a model call's answer, a number sleeps.
fs.writeFileSync(path.join(root, 'app', 'py', 'yourself.py'), `
import json, os, sys, time
here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if sys.argv[1] == "status": print(json.dumps({"state": "ready"})); sys.exit()
job = json.loads(sys.stdin.readline())
def given(**x):
    with open(os.path.join(here, "given.jsonl"), "a") as f: f.write(json.dumps(x) + "\\n")
given(job=job, key=os.environ.get("TINKER_API_KEY"))
for step in json.load(open(os.path.join(here, "plan.json"))):
    if step == "wait": given(answer=json.loads(sys.stdin.readline()))
    elif isinstance(step, (int, float)): time.sleep(step)
    else: print(json.dumps(step), flush=True)
given(finished=True)
`);

const MINE: YMine = { id: 'm1', path: 'tinker://made-up/sampler_weights/you', trainedAt: '2026-12-21T18:00:00Z' };
const GRACE: YPerson = { id: 'g', name: 'Grace Hopper', source: 'imessage', app: 'iMessage', thread: 'c1', chat: 'Grace Hopper', count: 4, last: null };
const CODEX = { provider: 'codex' as const, model: 'default' };
const given = () => fs.readFileSync(path.join(root, 'given.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { job?: Record<string, unknown>; key?: string | null; answer?: unknown; finished?: boolean });

let n = 0;
function set(plan: unknown[], o: { mine?: YMine | null; key?: string | null; complete?: () => Promise<string>; done?: () => void } = {}) {
  fs.writeFileSync(path.join(root, 'plan.json'), JSON.stringify(plan));
  fs.rmSync(path.join(root, 'given.jsonl'), { force: true });
  const now = { mine: o.mine === undefined ? MINE : o.mine, key: o.key === undefined ? 'tml-made-up' : o.key };
  const stages: string[] = [];
  const asked: string[] = [];
  let done: (c: YConversation) => void;
  const ended = new Promise<YConversation>((r) => (done = r));
  const y = new Yourself({
    paths: resolvePaths({ UMP_PYTHON: process.env.UMP_PYTHON || '/usr/local/bin/python3', CORPUS_DIR: path.join(root, 'corpus') }, path.join(root, 'app'), root),
    dir: path.join(root, `state-${n++}`), name: () => 'Ada', picked: () => CODEX, mine: () => now.mine, tinkerKey: () => now.key,
    complete: (system) => {
      asked.push(system);
      return o.complete?.() ?? Promise.resolve('what time is dinner?');
    },
    send: (channel, p) => {
      const e = p as YPush;
      if (e.event?.t === 'stage') stages.push(e.event.stage);
      if (channel === 'yourself-done') {
        done(e.conversation!);
        o.done?.();
      }
    },
    log: () => undefined,
  });
  return { y, now, stages, asked, ended };
}

test('your own model: its address goes in the job, the key only to the program that asks it, and nothing to the AI picked', async () => {
  const { y, stages, asked, ended } = set([{ type: 'stage', stage: 'writing' }, { type: 'stage', stage: 'waiting' }, { type: 'lookup', tool: 'FIND', arg: 'Tasca', rows: 1, result: '~' },
    { type: 'stage', stage: 'writing' }, { type: 'reply', text: '7:30!' }]);
  assert.deepEqual(y.uses({ person: GRACE }), { own: true, ai: false });
  y.send(GRACE, 'now', { text: 'when is it' });
  const turn = (await ended).turns[0];
  assert.deepEqual([turn.reply, turn.provider, turn.model, turn.trainedAt, turn.draft, turn.error], ['7:30!', 'mine', 'm1', MINE.trainedAt, undefined, undefined]);
  assert.deepEqual([given()[0].job!.mine, given()[0].key], [MINE.path, 'tml-made-up']);
  assert.deepEqual(stages, ['writing', 'writing', 'waiting', 'writing']);
  assert.deepEqual(turn.lookups.map((l) => [l.tool, l.arg]), [['FIND', 'Tasca']], 'kept with the turn, though the page doesn\'t show them');
  assert.deepEqual(asked, []);
});

test('the AI picked: no address, and no key even when there is one', async () => {
  const { y, asked, ended } = set([{ type: 'model', id: 1, stage: 'reply', system: 's', user: 'u' }, 'wait', { type: 'reply', text: 'ok' }], { mine: null });
  assert.deepEqual(y.uses({ person: GRACE }), { own: false, ai: true });
  y.send(GRACE, 'now', { text: 'hi' });
  const turn = (await ended).turns[0];
  assert.deepEqual([turn.reply, turn.provider, turn.model, 'trainedAt' in turn], ['ok', 'codex', 'default', false]);
  assert.deepEqual([given()[0].job!.mine, given()[0].key ?? null, given()[1].answer], [undefined, null, { id: 1, text: 'what time is dinner?' }]);
  assert.deepEqual(asked, ['s']);
});

test('with your own model, the AI picked writes only their side, and all of a chat between two yous', async () => {
  const { y, ended } = set([{ type: 'model', id: 1, stage: 'partner', system: 's', user: 'u' }, 'wait', { type: 'partner', text: 'what time is dinner?' }, { type: 'stage', stage: 'writing' }, { type: 'reply', text: '7:30' }]);
  assert.deepEqual(y.uses({ person: GRACE, simulated: true }), { own: true, ai: true });
  const id = y.send(GRACE, 'now', { topic: 'dinner' }).id;
  assert.deepEqual([y.uses({ id }).ai, (await ended).turns[0].provider], [true, 'mine']);
  assert.deepEqual(y.uses({ id }), { own: true, ai: false }, 'their text is there: only the reply is made again');

  const other = set([{ type: 'reply', text: 'hey me' }]);
  assert.deepEqual(other.y.uses({ person: selfPerson('2024') }), { own: false, ai: true });
  other.y.send(selfPerson('2024'), 'now', { text: 'hi' });
  assert.equal((await other.ended).turns[0].provider, 'codex');
  assert.deepEqual([given()[0].job!.mine, given()[0].key ?? null], [undefined, null]);
});

test('asked again, a you is given what it looked up before (not what failed); someone you text\'s chat isn\'t', async () => {
  const looked = [{ type: 'lookup', tool: 'FIND', arg: 'Tasca', rows: 1, result: '~ booked' }, { type: 'lookup', tool: 'SQL', arg: 'selec', rows: 0, error: 'syntax', result: '~ error: syntax' }];
  for (const person of [selfPerson('2024'), GRACE]) {
    let next!: () => void;
    const plan = [...looked, { type: 'reply', text: 'yep' }];
    const { y } = set(plan, { mine: null, done: () => next() });
    for (const text of ['did we go', 'are you sure']) {
      const ended = new Promise<void>((r) => (next = r));
      y.send(person, 'now', { text });
      await ended;
    }
    const jobs = given().filter((g) => g.job).map((g) => (g.job!.turns as { lookups?: unknown }[]).map((t) => t.lookups));
    const kept = [{ tool: 'FIND', arg: 'Tasca', result: '~ booked' }];
    assert.deepEqual(jobs, person.self ? [[[]], [kept, []]] : [[undefined], [undefined, undefined]]);
  }
});

test('what goes wrong at Tinker: said as it is, with where to put it right', async () => {
  const said: [string, AskFix | undefined][] = [['key', 'key'], ['refused', 'key'], ['gone', 'model'], ['balance', undefined]];
  for (const [why, fix] of said) {
    const { y, ended } = set([{ type: 'stage', stage: 'writing' }, { type: 'error', text: `Something about the ${why}.`, why, detail: 'Error code: 4xx' }]);
    y.send(GRACE, 'now', { text: 'hi' });
    const turn = (await ended).turns[0];
    assert.deepEqual([turn.error, turn.errorDetail, turn.fix, turn.reply], [`Something about the ${why}.`, 'Error code: 4xx', fix, undefined]);
  }
  const { y, ended } = set([], { key: null });
  y.send(GRACE, 'now', { text: 'hi' });
  const turn = (await ended).turns[0];
  assert.deepEqual([turn.error, turn.fix], [NO_TINKER_KEY, 'key']);
  assert.equal(fs.existsSync(path.join(root, 'given.jsonl')), false, 'nothing was started');
});

test('what Python said when a reply broke is in the log, not in the window', async () => {
  errorsGoTo(root);
  const log = () => fs.readFileSync(path.join(root, 'errors.log'), 'utf8');
  const plain = 'The reply couldn\'t be made. Try Again.';
  const one = set([{ type: 'error', text: plain, raw: 'Traceback (most recent call last):\nKeyError: \'made up\'' }]);
  one.y.send(GRACE, 'now', { text: 'hi' });
  const said = (await one.ended).turns[0];
  assert.deepEqual([said.error, said.errorDetail], [plain, undefined]);
  assert.match(log(), /Query a Past You \(reply\): Traceback[\s\S]*KeyError: 'made up'/);
  const two = set([-1]); // no such sleep: it crashes
  two.y.send(GRACE, 'now', { text: 'hi' });
  assert.equal((await two.ended).turns[0].error, plain);
  assert.match(log(), /ValueError: sleep length/);
});

test('another model picked meanwhile, or Stop: the program is stopped there', async () => {
  const one = set([0.3, { type: 'stage', stage: 'writing' }, 5, { type: 'reply', text: 'too late' }]);
  const conv = one.y.send(GRACE, 'now', { text: 'hi' });
  one.now.mine = null;
  // Changed before it began: said the same way as after.
  const turn = (await one.ended).turns[0];
  assert.deepEqual([turn.error, turn.reply], ['The selected AI changed. Try Again to continue with it.', undefined]);

  const two = set([0.3, { type: 'stage', stage: 'writing' }, 5, { type: 'reply', text: 'too late' }]);
  two.y.send(GRACE, 'now', { text: 'hi' });
  while (!fs.existsSync(path.join(root, 'given.jsonl'))) await new Promise((r) => setTimeout(r, 20));
  two.now.mine = { ...MINE, id: 'm2' };
  assert.equal((await two.ended).turns[0].error, 'The selected AI changed. Try Again to continue with it.');
  assert.equal(given().some((g) => g.finished), false);

  const three = set([{ type: 'stage', stage: 'writing' }, 5, { type: 'reply', text: 'too late' }]);
  three.y.send(GRACE, 'now', { text: 'hi' });
  while (!fs.existsSync(path.join(root, 'given.jsonl'))) await new Promise((r) => setTimeout(r, 20));
  three.y.stop(conv.id);
  const stopped = (await three.ended).turns[0];
  assert.deepEqual([stopped.stopped, stopped.reply, stopped.error], [true, undefined, undefined]);
  assert.equal(given().some((g) => g.finished), false);
});
