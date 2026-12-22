// Train Your Own for real, but for who answers it: the app, its own pipeline (py/train.py) on a made-up person's library,
// a Codex that answers by rule (test/fixtures/train_world.py) and a Tinker that learns nothing (fake_tinker.py). It's cut off
// in every one of the six steps, by quitting and by a kill in turn, and each time it goes on by itself from what it had.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { YConversation, YPerson } from '../../src/shared/yourself.ts';
import { currentStep, TRAIN_DEFAULTS, TRAIN_STEPS, type TrainCompare } from '../../src/shared/training.ts';
import { findPython } from '../../src/main/paths.ts';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv, snap, until } from './harness.ts';

let sb: Sandbox;
let run: Running;
let env: Record<string, string>;
const at = (...p: string[]) => path.join(sb.root, ...p);
const lines = <T,>(f: string): T[] => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as T) : []);
const train = <T,>(op: object) => run.page.evaluate((o) => (window as unknown as { api: { train(x: object): Promise<unknown> } }).api.train(o), op) as Promise<T>;
const yourself = <T,>(op: object) => run.page.evaluate((o) => (window as unknown as { api: { yourself(x: object): Promise<unknown> } }).api.yourself(o), op) as Promise<T>;
const now = async () => (await snap(run.page)).training.run!;

// How long the stand-ins take for a Codex message and a training step. Slow while the app is away and coming back, so no step
// is over before anyone looks, however busy this Mac is.
function pace(slow: boolean) {
  const put = (f: string, text: string) => { // whole at once: they read it at any moment
    fs.writeFileSync(`${f}.new`, text);
    fs.renameSync(`${f}.new`, f);
  };
  put(at('codex.json'), JSON.stringify({ steps: [{ sleep: slow ? 2 : 0.2 }], notes: false, by: path.join(DESKTOP, 'test/fixtures/train_world.py') }));
  put(at('tinker', 'seconds'), slow ? '1.5' : '0.25');
}
async function start() {
  run = await launch(env);
  await until(run.page, 'first probe', (x) => !!x.probeTime);
}
// Until the step is under way, with something done in it that would be lost. Train saves its place after its fifth step, so it's
// cut off past that. The ones Codex works on go by its messages, since a step's few items go together and are done together;
// they're slowed from the first sight of them.
async function reached(i: number) {
  const { id, title } = TRAIN_STEPS[i];
  let asked: number | null = null;
  for (let n = 0; n < 1200; n++) {
    const r = await now();
    assert.ok(r.status === 'running' || r.status === 'done', `${r.status}: ${r.error ?? r.pause?.why}`);
    if (currentStep(r) > i || r.status === 'done') return false; // it was over before anyone looked
    if (currentStep(r) === i && r.steps[i].status === 'running') {
      if (id === 'gather' || (id === 'train' && r.steps[i].done >= 7)) return true;
      if (id !== 'train') {
        if (asked === null) pace(true);
        asked ??= r.asked;
        if (r.asked >= asked + 8) return true; // six go at once: some of them have been answered
      }
    }
    await new Promise((x) => setTimeout(x, 25));
  }
  throw new Error(`never got to ${title}`);
}

before(async () => {
  sb = sandbox({ identity: true });
  fs.writeFileSync(path.join(sb.corpus, 'identity.json'), JSON.stringify({ names: ['Sam'], emails: ['sam@example.com'], usernames: [], phones: [] }));
  fs.rmSync(path.join(sb.corpus, 'normalized'), { recursive: true, force: true });
  execFileSync(findPython(process.env), [path.join(DESKTOP, 'test/fixtures/train_world.py'), sb.corpus]);
  fs.mkdirSync(at('tinker'));
  pace(false);
  env = sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1', UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'), UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'),
    FAKE_CODEX_PLAN: at('codex.json'), FAKE_CALLS: at('calls.jsonl'), UMP_CODEX_GAP_MS: '10', UMP_TRAIN_WAIT_MS: '300', UMP_TRAIN_WAIT: '0.01',
    UMP_FAKE_TINKER: path.join(DESKTOP, 'test/fixtures/fake_tinker.py'), UMP_FAKE_TINKER_DIR: at('tinker'),
    UMP_TRAIN_TARGETS: JSON.stringify({ decisions: 14, moments: 60, chats: 6, practice: 12, check: 4 }),
  });
  await start();
  await run.page.evaluate(() => (window as unknown as { api: { settings(x: object): Promise<unknown>; ask(x: object): Promise<unknown> } }).api.settings({ aiOn: true, aiAgreedAt: new Date().toISOString() }));
  await run.page.evaluate(() => (window as unknown as { api: { ask(x: object): Promise<unknown> } }).api.ask({ op: 'confirm-retention', provider: 'codex' }));
  await run.page.evaluate(() => (window as unknown as { api: { ask(x: object): Promise<unknown> } }).api.ask({ op: 'set-key', kind: 'tinker', key: 'tml-made-up' }));
});
after(async () => {
  await run?.close().catch(() => {});
  sb?.cleanup();
});

const cutOff: string[] = [];
test('cut off in every step, by a quit and by a kill in turn, it goes on from what it had', async (t) => {
  assert.deepEqual(await train({ op: 'start', settings: { ...TRAIN_DEFAULTS, passes: 2 } }), { ok: true });
  for (const [i, step] of TRAIN_STEPS.entries()) {
    if (!(await reached(i))) continue;
    const before = (await now()).steps;
    pace(true);
    if (cutOff.length % 2) {
      const gone = new Promise((r) => run.app.process().once('exit', r));
      run.app.process().kill('SIGKILL');
      await gone;
    } else await run.close();
    cutOff.push(step.title);
    await start();
    const s = await until(run.page, `${step.title} again`, (x) => x.training.run?.status === 'running' || x.training.run?.status === 'done');
    before.forEach((b, k) => b.status === 'done' && assert.equal(s.training.run!.steps[k].status, 'done', `${TRAIN_STEPS[k].title} isn't done again`));
    pace(false);
  }
  t.diagnostic(`cut off in: ${cutOff.join(', ')}`);
  // Gathering a library this small can be over before anyone looks.
  for (const step of TRAIN_STEPS.slice(1)) assert.ok(cutOff.includes(step.title), `${step.title} was cut off (${cutOff.join(', ')})`);
  const s = await until(run.page, 'the end', (x) => x.training.run?.status === 'done' || x.training.run?.status === 'failed', 120_000);
  assert.equal(s.training.run!.status, 'done', s.training.run!.error ?? '');
});

test('nothing it had was asked for again, and the training went on from its saved place', async () => {
  const asked = new Map<string, number>();
  for (const c of lines<{ system: string; prompt: string }>(at('calls.jsonl'))) asked.set(`${c.system}\n${c.prompt}`, (asked.get(`${c.system}\n${c.prompt}`) ?? 0) + 1);
  const again = [...asked.values()].filter((n) => n > 1).length;
  assert.ok(asked.size > 100, `${asked.size} questions`);
  assert.ok(again <= cutOff.length * 6, `${again} of ${asked.size} asked twice: more than were on their way when it was cut off`);

  const s = (await snap(run.page)).training;
  assert.deepEqual(s.run!.steps.map((x) => x.status), Array(6).fill('done'));
  const curve = s.run!.curve;
  assert.deepEqual(curve.map((c) => c.k), Array.from({ length: curve.at(-1)!.of }, (_, k) => k + 1), 'every step of the curve, once');
  const tinker = lines<{ call: string }>(at('tinker', 'calls.jsonl')).map((c) => c.call);
  assert.ok(tinker.includes('load_state_with_optimizer'), 'from a saved state');
  assert.ok(tinker.filter((c) => c === 'forward_backward').length < curve.length + 12, 'not from the beginning');

  const m = s.models[0];
  assert.equal(s.models.length, 1);
  assert.equal(s.using, null, 'and nothing switched to it');
  assert.equal(m.checked, 4);
  const compare = await train<TrainCompare[]>({ op: 'compare', model: m.id });
  assert.equal(compare.length, 4);
  assert.ok(compare.every((c) => c.real && c.yours && c.codex && c.chat.length));
  for (const f of ['library.db', 'known.db', 'known_train.db']) assert.ok(!fs.existsSync(path.join(sb.userData, 'your-model/run', f)), `${f} is cleaned up`);
});

test('Query a Past You answers on it, once it\'s picked', async () => {
  const { models } = (await snap(run.page)).training;
  assert.deepEqual(await train({ op: 'use', model: models[0].id }), { ok: true });
  const people = await yourself<{ people: YPerson[] } | YPerson[]>({ op: 'people', version: 'now' });
  const person = (Array.isArray(people) ? people : people.people).find((p) => p.name === 'Grace Hopper')!;
  const before = lines(at('calls.jsonl')).length;
  const sent = await yourself<{ conversation?: YConversation; error?: string }>({ op: 'send', person, version: 'now', text: 'are you coming to the lake' });
  assert.equal(sent.error, undefined);
  let turn = sent.conversation!.turns.at(-1)!;
  for (let i = 0; i < 200 && !turn.endedAt; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const o = await yourself<{ conversation: YConversation }>({ op: 'open', person, version: 'now' });
    turn = o.conversation.turns.at(-1)!;
  }
  assert.equal(turn.error, undefined, turn.errorDetail ?? '');
  assert.ok(turn.reply, 'a reply');
  assert.deepEqual([turn.provider, turn.model], ['mine', models[0].id]);
  assert.equal(lines(at('calls.jsonl')).length, before, 'Codex wasn\'t asked');
  assert.deepEqual(run.errors, []);
});
