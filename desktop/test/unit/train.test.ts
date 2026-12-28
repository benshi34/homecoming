// Train Your Own: its numbers and words, what Codex's trouble means, and the run itself, on a stand-in for the pipeline
// (test/fixtures/fake_train.py) that keeps its own folder, so stopping and starting it is the real thing.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canPay, currentStep, enough, enoughWords, estimate, estimateWords, freshSteps, leftWords, pauseWords, runWords, sidesOf, sizeWords, TRAIN_DEFAULTS, TRAIN_LEAST, TRAIN_SIZES,
  type TrainSettings, type TrainSurvey, verdict, whenWords, workedWords } from '../../src/shared/training.ts';
import { codexTrouble, modelFrom, paceLeft, resetTime, runFrom, settingsFrom, stepsFrom, Train, type TrainHost, type TrainWaits, waitsOf } from '../../src/main/train.ts';
import { errorsGoTo } from '../../src/main/errors.ts';
import { resolvePaths } from '../../src/main/paths.ts';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
import { PY } from '../python.ts';
const settings = (over: Partial<TrainSettings> = {}): TrainSettings => ({ ...TRAIN_DEFAULTS, ...over });

// ---------------------------------------------------------------- numbers and words

test('the paid model is offered until the free one has taken a step, started again or not', () => {
  const run = (over: object) => runFrom({ id: 'r1', status: 'running', settings: settings({ speed: 'free' }), steps: freshSteps().map((x) => (['gather', 'pick', 'write', 'practice'].includes(x.id) ? { ...x, status: 'done' } : x)), ...over })!;
  const at = run({});
  assert.equal(at.steps[currentStep(at)].id, 'train');
  assert.ok(canPay(at));
  assert.ok(!canPay(run({ began: true })), 'its count is 0 again after a restart, and it has learned something');
  assert.ok(!canPay(run({ settings: settings({ speed: 'paid' }) })));
});

test('the estimate: standard, full, and free, from what each size makes', () => {
  const e = estimate(settings());
  assert.deepEqual(e.hours, [5, 11]);
  assert.deepEqual(e.dollars, [5, 7]);
  assert.equal(estimateWords(e), 'About 5–11 hours · about $5–7 at Tinker');

  const full = estimate(settings({ size: 'full' }));
  assert.deepEqual(full.hours, [24, null]);
  assert.deepEqual(full.dollars, [9, 12]);
  assert.equal(estimateWords(full), 'A day or more · about $9–12 at Tinker');

  const free = estimate(settings({ speed: 'free' }));
  assert.deepEqual(free.dollars, [0, 0]);
  assert.match(estimateWords(free), /· free at Tinker$/);
  assert.ok(free.hours[0] >= e.hours[0]);

  // The real run's examples were 9,900 tokens each: a library like that one mustn't be stopped to ask for more than was said.
  for (const x of [settings(), settings({ size: 'full' }), settings({ passes: 2 })]) {
    const examples = (TRAIN_SIZES[x.size].decisions + TRAIN_SIZES[x.size].practice) * x.passes;
    assert.ok(estimate(x).dollars[1] > (examples * 9900 * 0.75) / 1e6);
  }
});

test('the estimate follows the sizes and the passes', () => {
  const was = { ...TRAIN_SIZES.standard };
  try {
    const [one, two] = [estimate(settings()), estimate(settings({ passes: 2 }))];
    assert.ok(two.dollars[0] >= one.dollars[0] * 2 - 1, 'each pass reads it all again');
    assert.ok(two.hours[0] <= one.hours[0] + 1, 'and asks Codex nothing more, which is most of the time');
    Object.assign(TRAIN_SIZES.standard, { moments: was.moments * 3 });
    assert.equal(estimate(settings()).hours[1], null, 'that many Codex messages is a day or more');
  } finally {
    Object.assign(TRAIN_SIZES.standard, was);
  }
  assert.equal(sizeWords('standard'), 'about 800 examples');
  assert.equal(sizeWords('full'), 'about 1,400 examples');
});

const survey = (over: Partial<TrainSurvey> = {}): TrainSurvey => ({
  years: [{ year: 2019, replies: 900 }, { year: 2024, replies: 1500 }, { year: 2025, replies: 600 }],
  people: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id, messages: 900, yours: 400, practice: id !== 'e' })), updatedAt: '2026-01-01T00:00:00Z', ...over,
});
test('enough to learn from: by the years and the people chosen, and what is missing in words', () => {
  assert.deepEqual(enough(survey(), { from: null, leaveOut: [] }), { ok: true, replies: 3000, people: 4 });
  assert.deepEqual(enough(survey(), { from: 2025, leaveOut: [] }), { ok: false, replies: 600, people: 4 });
  assert.deepEqual(enough(survey(), { from: 2024, leaveOut: ['a'] }), { ok: false, replies: 2100, people: 3 }, 'too few people');
  // What you wrote to someone left out isn't learned from: only the years picked, and only theirs.
  const by = survey();
  by.people[0] = { ...by.people[0], replies: { 2019: 100, 2024: 700 } };
  assert.equal(enough(by, { from: null, leaveOut: ['a'] }).replies, 2200);
  assert.equal(enough(by, { from: 2024, leaveOut: ['a'] }).replies, 1400);
  assert.equal(enough(by, { from: 2024, leaveOut: ['b'] }).replies, 2100);
  assert.deepEqual(enough(survey(), { from: null, leaveOut: ['e'] }).people, 4, 'someone with too few messages didn\'t count');
  assert.deepEqual(enough({ years: [], people: [], updatedAt: '' }, { from: null, leaveOut: [] }), { ok: false, replies: 0, people: 0 });
  assert.equal(enoughWords({ ok: false, replies: 1, people: 0 }), `It takes at least ${TRAIN_LEAST.replies.toLocaleString('en-US')} replies you typed, and ${TRAIN_LEAST.people} people you text a lot. So far there is 1 reply, and nobody yet.`);
});

test('which did better: only said when it is more than luck could show', () => {
  const s = (yours: number, codex: number) => ({ yours: { both: yours, call: 0, voice: 0 }, codex: { both: codex, call: 0, voice: 0 } });
  assert.equal(verdict(s(0.4, 0.275), 40), 'Too close to call.');
  assert.equal(verdict(s(0.25, 0.25), 40), 'Too close to call.');
  assert.equal(verdict(s(0.55, 0.2), 40), 'Yours did better.');
  assert.equal(verdict(s(0.2, 0.55), 40), 'Codex did better.');
  assert.equal(verdict(s(0, 0), 0), 'Too close to call.');
});

test('words: where it is, how long is left, how long it has been, and when it carries on', () => {
  const steps = freshSteps();
  assert.equal(currentStep({ steps }), 0);
  steps[0].status = steps[1].status = 'done';
  Object.assign(steps[2], { status: 'running', done: 41, total: 100 });
  assert.equal(runWords({ steps }), 'Step 3 of 6 · Write examples · 41%');
  assert.equal(currentStep({ steps: steps.map((s) => ({ ...s, status: 'done' as const })) }), 5);
  assert.equal(leftWords(undefined), null);
  assert.equal(leftWords(60), 'Almost done with this step');
  assert.equal(leftWords(41 * 60), 'About 40 minutes left in this step');
  assert.equal(leftWords(65 * 60), 'About an hour left in this step');
  assert.equal(leftWords(5 * 3600), 'About 5 hours left in this step');
  assert.equal(workedWords(20), 'Less than a minute');
  assert.equal(workedWords(3 * 3600 + 60), '3 hours 1 minute');
  const now = new Date(2026, 11, 21, 12, 0);
  const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();
  assert.equal(whenWords(at(21, 15, 40), now), 'at 3:40 PM');
  assert.equal(whenWords(at(22, 9, 5), now), 'tomorrow at 9:05 AM');
  assert.equal(whenWords(at(25, 9, 5), now), 'on Friday at 9:05 AM');
  assert.equal(whenWords(new Date(2027, 0, 4, 15, 40).toISOString(), now), 'on January 4 at 3:40 PM');
  assert.equal(pauseWords({ why: 'limit', text: '', until: at(21, 15, 40) }, now), 'Codex’s limit is used up. It carries on at 3:40 PM.');
  assert.equal(pauseWords({ why: 'limit', text: '', until: at(21, 12, 30), guess: true }, now), 'Codex’s limit is used up. It tries again at 12:30 PM.');
  assert.equal(pauseWords({ why: 'space', text: 'It needs about 3 GB of free space to work in.' }, now), 'It needs about 3 GB of free space to work in. Free some up, then resume.');
  assert.equal(pauseWords({ why: 'network', text: '' }, now), 'It can’t get online. It tries again by itself.');
  assert.equal(pauseWords({ why: 'network', text: 'Tinker is too busy to answer.' }, now), 'Tinker is too busy to answer. It tries again by itself.');
  for (const why of ['you', 'quit', 'signin', 'network', 'ai-off', 'tinker-key', 'tinker-balance', 'space', 'other'] as const) {
    const said = pauseWords({ why, text: '' }, now);
    assert.ok(said.length > 10 && !/undefined|—/.test(said), said);
  }
});

// ---------------------------------------------------------------- what Codex's trouble means

test('when a Codex limit is over, however it says so', () => {
  const now = new Date(2026, 11, 21, 12, 0, 0);
  const is = (raw: string, want: Date | null) => assert.equal(resetTime(raw, now)?.toISOString() ?? null, want?.toISOString() ?? null, raw);
  const inS = (s: number) => new Date(now.getTime() + s * 1000);
  is('You\'ve hit your usage limit. Try again at 3:40 PM.', new Date(2026, 11, 21, 15, 40));
  is('try again at 9:15 AM', new Date(2026, 11, 22, 9, 15)); // it's past: tomorrow's
  is('Upgrade to Pro or try again at Dec 24th, 2026 3:40 PM.', new Date(2026, 11, 24, 15, 40));
  is('try again at Jan 2nd 8:00 AM', new Date(2027, 0, 2, 8, 0));
  is('try again in 4 days 3 hours 21 minutes', inS(4 * 86400 + 3 * 3600 + 21 * 60));
  is('Please try again in 1h 20m', inS(4800));
  is('try again in 28.5s', inS(28.5));
  is(`{"type":"usage_limit_reached","resets_at":${Math.round(inS(7200).getTime() / 1000)}}`, inS(7200));
  is('"resets_in_seconds":600', inS(600));
  is('You\'ve hit your usage limit. Try again later.', null);
  is(`resets_at: ${Math.round(inS(-7200).getTime() / 1000)}`, null); // over already
  is('try again in 900 days', null); // can't be right
});

test('Codex\'s trouble, sorted by what carries it on', () => {
  const now = new Date(2026, 11, 21, 12, 0, 0);
  const why = (raw: string, fix?: 'install' | 'sign-in') => codexTrouble(raw, now, fix).why;
  assert.deepEqual(codexTrouble('You\'ve hit your usage limit. Try again in 2 hours.', now), { why: 'limit', until: new Date(2026, 11, 21, 14, 0).toISOString() });
  assert.deepEqual(codexTrouble('usage_limit_reached', now), { why: 'limit' });
  assert.equal(why('stream error: 401 Unauthorized'), 'signin');
  assert.equal(why('Your access token could not be refreshed. Please log in again.'), 'signin');
  assert.equal(why('something', 'install'), 'signin');
  assert.equal(why('something', 'sign-in'), 'signin');
  assert.equal(why('stream disconnected before completion'), 'network');
  assert.equal(why('getaddrinfo ENOTFOUND chatgpt.com'), 'network');
  assert.equal(why('exceeded retry limit, last status: 429 Too Many Requests'), 'network');
  assert.equal(why('Selected model is at capacity. Please try a different model.'), 'network');
  assert.equal(why('AI is off'), 'ai-off');
  assert.equal(why('The answer was empty.'), 'other');
});

test('time left goes by the pace, and says nothing until there is one', () => {
  assert.equal(paceLeft([], 100, 1000), undefined);
  assert.equal(paceLeft([{ at: 0, done: 0 }, { at: 500, done: 50 }], 100, 1000), undefined, 'not long enough');
  assert.equal(paceLeft([{ at: 0, done: 0 }, { at: 60_000, done: 2 }], 100, 1000), undefined, 'too few done');
  assert.equal(paceLeft([{ at: 0, done: 10 }, { at: 60_000, done: 20 }], null, 1000), undefined, 'out of how many?');
  assert.equal(paceLeft([{ at: 0, done: 10 }, { at: 60_000, done: 20 }], 50, 1000), 180);
});

// ---------------------------------------------------------------- whatever state.json holds

test('settings, steps, runs and models are read however they were saved', () => {
  assert.deepEqual(settingsFrom(null), TRAIN_DEFAULTS);
  assert.deepEqual(settingsFrom({ from: '2019', leaveOut: ['a', 3, 'a', ''], size: 'huge', speed: 'free', rank: 7, rate: 4, passes: 2 }), { ...TRAIN_DEFAULTS, leaveOut: ['a'], speed: 'free', passes: 2 });
  assert.deepEqual(stepsFrom([{ id: 'write', status: 'running', done: 3, total: 0, note: 'x'.repeat(200) }, { id: 'nope' }]).map((s) => [s.id, s.status, s.done, s.total]),
    [['gather', 'waiting', 0, null], ['pick', 'waiting', 0, null], ['write', 'running', 3, null], ['practice', 'waiting', 0, null], ['train', 'waiting', 0, null], ['check', 'waiting', 0, null]]);
  assert.equal(runFrom({ id: '../up', status: 'running' }), null);
  assert.equal(runFrom({ id: 'r1', status: 'paused', pause: { why: 'made up' } })!.pause!.why, 'you');
  assert.deepEqual(Object.keys(runFrom({ id: 'r1', curve: [{ k: 1, of: 2, loss: 1 }], asked: 9 })!).sort(),
    ['cost', 'id', 'name', 'pause', 'settings', 'startedAt', 'status', 'steps', 'worked'], 'what an older version kept of the training is let go');
  assert.equal(modelFrom({ id: 'm1', path: '/etc/passwd' }), null, 'only a path at Tinker');
  const m = modelFrom({ id: 'm1', path: 'tinker://x/y', scores: { yours: { both: 4, call: 1, voice: 1 }, codex: { both: 0.2 } } })!;
  assert.deepEqual(m.scores, { yours: { both: 1, call: 1, voice: 1 }, codex: { both: 0.2, call: 0, voice: 0 } });
  assert.equal(modelFrom({ id: 'm1', path: 'tinker://x/y', scores: { yours: { both: 1 } } })!.scores, undefined, 'one side alone is no comparison');
});

// ---------------------------------------------------------------- the run itself

const roots: string[] = [];
const running: Train[] = [];
afterEach(() => running.splice(0).forEach((t) => t.quit()));
after(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));

type World = {
  root: string; dir: string; state: string; run: string; name: string | null; key: string | null; off: string | null; no: { why: 'signin' | 'ai-off'; text: string } | null; online: boolean;
  told: string[]; steps: number[]; awake: boolean[]; logs: string[]; prompts: string[]; most: number; answer: (user: string) => Promise<string>;
  plan(p: object): void; said(): { what: string; key: boolean; pid: number }[]; make(waits?: Partial<TrainWaits>, readOnly?: string): Train;
};
function world(plan: object = {}): World {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ump-train-'));
  roots.push(root);
  const files = { plan: path.join(root, 'plan.json'), log: path.join(root, 'log.jsonl') };
  const dir = path.join(root, 'userData');
  const w: World = {
    root, dir, state: path.join(dir, 'your-model', 'state.json'), run: path.join(dir, 'your-model', 'run'),
    name: 'Ada Lovelace', key: 'tml-test-key', off: null, no: null, online: true, told: [], steps: [], awake: [], logs: [], prompts: [], most: 0, answer: async () => 'ok',
    plan: (p) => fs.writeFileSync(files.plan, JSON.stringify({ slow: 0, ...p })),
    said: () => (fs.existsSync(files.log) ? fs.readFileSync(files.log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []),
    make(waits = {}, readOnly) {
      process.env.FAKE_TRAIN_PLAN = files.plan; // (each start reads them again)
      process.env.FAKE_TRAIN_LOG = files.log;
      let now = 0;
      const host: TrainHost = {
        paths: resolvePaths({ HOME: path.join(root, 'home'), CORPUS_DIR: path.join(root, 'corpus'), UMP_REPO: path.dirname(DESKTOP), UMP_PYTHON: PY }, DESKTOP), dir,
        script: path.join(DESKTOP, 'test/fixtures/fake_train.py'), name: () => w.name, hasKey: () => !!w.key, key: () => w.key,
        allowed: () => w.off, blocked: async () => (w.off ? { why: 'ai-off', text: w.off } : w.no),
        complete: async (_system, user, signal) => {
          w.prompts.push(user);
          w.most = Math.max(w.most, ++now);
          try {
            const text = await w.answer(user);
            if (signal.aborted) throw new Error('Stopped.');
            return text;
          } finally {
            now--;
          }
        },
        online: () => w.online, changed: () => { const r = running.at(-1)?.view().run; if (r) w.steps.push(currentStep(r)); }, tell: (title) => w.told.push(title), awake: (on) => w.awake.push(on), log: (l) => w.logs.push(l), targets: (size) => TRAIN_SIZES[size], readOnly: readOnly ?? null,
      };
      const t = new Train(host, { ...waitsOf(150), ...waits });
      running.push(t);
      return t;
    },
  };
  w.plan(plan);
  return w;
}
async function until(what: string, ok: () => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const start = (t: Train, over: Partial<TrainSettings> = {}) => t.op({ op: 'start', settings: settings(over) }) as Promise<{ ok?: true; error?: string }>;
const saved = (w: World) => JSON.parse(fs.readFileSync(w.state, 'utf8'));

test('a run from start to end: the six steps, its Codex messages, the model, and Compare', async () => {
  const w = world();
  const t = w.make();
  assert.deepEqual(t.view(), { own: false, run: null, models: [], using: null, key: true });
  assert.deepEqual(await start(t, { leaveOut: ['person-3'] }), { ok: true });
  assert.equal(t.going, true);
  assert.match((await start(t)).error!, /already/, 'one at a time');
  assert.deepEqual(JSON.parse(await (async () => {
    await until('its job', () => fs.existsSync(path.join(w.run, 'job.json')) && fs.statSync(path.join(w.run, 'job.json')).size > 0);
    return fs.readFileSync(path.join(w.run, 'job.json'), 'utf8');
  })()).settings.leaveOut, ['person-3']);
  await until('the end', () => t.view().run?.status === 'done');
  const { run, models, using } = t.view();
  assert.ok(run!.steps.every((s) => s.status === 'done'));
  assert.equal(w.prompts.length, 22, 'pick 4, write 10, practice 4, check 4');
  assert.ok(w.most > 1 && w.most <= 6, `${w.most} at once`);
  assert.equal(run!.cost, 4.87);
  assert.equal(models.length, 1);
  assert.equal(run!.model, models[0].id);
  assert.equal(using, null, 'nothing switches by itself');
  assert.equal(t.going, false);
  assert.deepEqual(w.told, ['Your model is trained']);
  assert.equal(w.awake.at(-1), false);
  assert.ok(w.awake.includes(true));
  const moments = await t.op({ op: 'compare', model: models[0].id }) as unknown[];
  assert.equal(moments.length, 6);
  assert.deepEqual(await t.op({ op: 'compare', model: '../../state' }), []);
  assert.equal(fs.statSync(w.state).mode & 0o777, 0o600);
  assert.ok(![...w.logs, fs.readFileSync(w.state, 'utf8')].some((x) => x.includes('tml-test-key')), 'the key is nowhere it could be read');

  // Used, by whichever is picked; kept past a relaunch.
  assert.deepEqual(await t.op({ op: 'use', model: 'nope' }), { error: 'That model is gone.' });
  await t.op({ op: 'use', model: models[0].id });
  assert.equal(t.mine()!.path, models[0].path);
  const again = w.make();
  assert.equal(again.mine()!.id, models[0].id);
  await again.op({ op: 'use', model: null });
  assert.equal(again.mine(), null);
});

test('it cannot start without a key, a name, with AI off, signed out, or in the demo; and says why', async () => {
  const w = world();
  w.name = ' ';
  assert.match((await start(w.make())).error!, /needs your name first/);
  w.name = 'Ada Lovelace';
  w.key = null;
  assert.match((await start(w.make())).error!, /Tinker API key/);
  w.key = 'tml-test-key';
  w.no = { why: 'signin', text: 'Codex isn\'t signed in.' };
  assert.equal((await start(w.make())).error, 'Codex isn\'t signed in.');
  w.no = null;
  w.off = 'AI is off.';
  assert.equal((await start(w.make())).error, 'AI is off.');
  w.off = null;
  assert.equal((await start(w.make({}, 'The demo doesn’t train a model.'))).error, 'The demo doesn’t train a model.');
  assert.deepEqual(w.said(), []);
});

test('pausing ends its process, and resuming goes on from what it had: nothing is asked twice', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  await start(t);
  await until('some written', () => t.view().run!.steps[2].done >= 3);
  const pid = w.said().at(-1)!.pid;
  await t.op({ op: 'pause' });
  assert.equal(t.view().run!.status, 'paused');
  assert.equal(t.view().run!.pause!.why, 'you');
  assert.equal(t.going, false, 'paused by you, it doesn\'t hold the app open');
  assert.equal(w.awake.at(-1), false);
  await until('its process gone', () => !alive(pid));
  const had = fs.readFileSync(path.join(w.run, 'write.jsonl'), 'utf8').trim().split('\n').length;
  const before = w.prompts.length;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(t.view().run!.status, 'paused', 'and it stays that way');
  assert.equal(w.prompts.length, before);
  await t.op({ op: 'resume' });
  await until('the end', () => t.view().run?.status === 'done');
  const rows = fs.readFileSync(path.join(w.run, 'write.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).i);
  assert.equal(new Set(rows).size, 10);
  assert.equal(rows.length, 10);
  assert.ok(w.prompts.slice(before).filter((p) => p.startsWith('write')).length <= 10 - had);
  assert.ok(!w.prompts.slice(before).some((p) => p.startsWith('pick')));
});

test('quitting pauses it, and the next launch carries on by itself; so does one after a crash of the app', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  await start(t);
  await until('some written', () => t.view().run!.steps[2].done >= 2);
  const pid = w.said().at(-1)!.pid;
  t.quit();
  assert.equal(saved(w).run.pause.why, 'quit');
  await until('its process gone', () => !alive(pid));
  // The app gone without a chance to say so.
  const s = saved(w);
  delete s.run.pause;
  s.run.status = 'running';
  fs.writeFileSync(w.state, JSON.stringify(s));
  const two = w.make();
  assert.equal(two.view().run!.steps[2].done >= 2, true, 'where it was is shown at once');
  w.steps = [];
  two.open();
  await until('some more', () => two.view().run!.steps[2].done >= 5);
  assert.ok(w.steps.length && w.steps.every((k) => k === 2), `what was done stays done on the page while it finds its place: ${w.steps}`);
  two.quit();
  const three = w.make();
  three.open();
  await until('the end', () => three.view().run?.status === 'done');
  assert.equal(three.view().models.length, 1);
});

test('one paused by the person stays paused at the next launch', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  await start(t);
  await until('writing', () => t.view().run!.steps[2].done >= 1);
  await t.op({ op: 'pause' });
  t.quit();
  const two = w.make();
  two.open();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(two.view().run!.pause!.why, 'you');
  assert.equal(w.said().length, 1);
});

test('a Codex limit: it waits until the time it said, or looks again after a while, then carries on by itself', async () => {
  const w = world();
  let back = 0; // from when it's first asked: getting there can take a busy Mac longer than that
  let limited = true;
  w.answer = async () => {
    back ||= Date.now() + 1500;
    if (limited) throw Object.assign(new Error('Codex said no.'), { detail: `{"type":"usage_limit_reached","resets_at":${Math.ceil(back / 1000)}}` });
    return 'ok';
  };
  const t = w.make();
  await start(t);
  await until('the limit', () => t.view().run?.pause?.why === 'limit');
  const p = t.view().run!.pause!;
  assert.equal(Date.parse(p.until!), Math.ceil(back / 1000) * 1000);
  assert.equal(p.guess, undefined);
  assert.equal(t.going, true, 'it carries on by itself, so the app stays');
  assert.deepEqual(w.told, [], 'nothing for the person to do');
  const asked = w.prompts.length;
  assert.ok(asked <= 6, `${asked}: the rest weren't sent to a Codex that can't answer`);
  limited = false;
  await until('the end', () => t.view().run?.status === 'done');
  assert.ok(Date.now() >= Math.ceil(back / 1000) * 1000);

  const v = world();
  let times = 0;
  v.answer = async () => {
    if (times++ < 1) throw Object.assign(new Error('Codex said no.'), { detail: 'You\'ve hit your usage limit.' });
    return 'ok';
  };
  const u = v.make();
  await start(u);
  await until('the limit', () => u.view().run?.pause?.why === 'limit');
  assert.equal(u.view().run!.pause!.guess, true);
  await until('the end', () => u.view().run?.status === 'done');
});

test('signed out of Codex: it waits for the person, tells them, and goes on once they are back', async () => {
  const w = world();
  let out = true;
  w.answer = async () => {
    if (out) throw Object.assign(new Error('Sign in again.'), { fix: 'sign-in' });
    return 'ok';
  };
  const t = w.make();
  await start(t);
  await until('waiting', () => t.view().run?.pause?.why === 'signin');
  assert.deepEqual(w.told, ['Your model’s training is waiting']);
  assert.equal(t.going, false);
  t.poke('ai-off');
  assert.equal(t.view().run!.status, 'paused', 'only what it waits for');
  out = false;
  t.poke('signin');
  await until('the end', () => t.view().run?.status === 'done');
});

test('no network: it waits, then goes on when it is back', async () => {
  const w = world();
  w.online = false;
  w.answer = async () => {
    if (!w.online) throw Object.assign(new Error('Couldn\'t reach it.'), { detail: 'getaddrinfo ENOTFOUND chatgpt.com' });
    return 'ok';
  };
  const t = w.make({ network: 60_000 });
  await start(t);
  await until('waiting', () => t.view().run?.pause?.why === 'network');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(t.view().run!.status, 'paused');
  w.online = true;
  await until('the end', () => t.view().run?.status === 'done');
});

test('AI turned off stops it at once, and turning it on carries on; the key taken away does the same', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  await start(t);
  await until('writing', () => t.view().run!.steps[2].done >= 1);
  w.off = 'AI is off. It carries on once you turn it on.';
  t.aiOff();
  assert.equal(t.view().run!.pause!.why, 'ai-off');
  assert.equal(((await t.op({ op: 'resume' })) as { error?: string }).error, w.off, 'nor can it be resumed');
  assert.equal(t.view().run!.pause!.why, 'ai-off');
  w.off = null;
  t.poke('ai-off');
  assert.equal(t.view().run!.status, 'running');
  w.key = null;
  t.keyGone();
  assert.equal(t.view().run!.pause!.why, 'tinker-key');
  w.key = 'tml-test-key';
  assert.deepEqual(await t.op({ op: 'check-key' }), { ok: true });
  assert.equal(t.view().run!.status, 'running', 'a key that works carries it on');
  await until('the end', () => t.view().run?.status === 'done');
  await t.op({ op: 'use', model: t.view().models[0].id });
  t.keyGone();
  assert.equal(t.view().using, null, 'and without one, Query a Past You is back on Codex');
});

test('the pipeline\'s own waits: an empty balance needs the person, and resumes', async () => {
  const w = world({ pause: { step: 'practice', why: 'tinker-balance', text: 'Payment required' } });
  const t = w.make();
  await start(t);
  await until('waiting', () => t.view().run?.pause?.why === 'tinker-balance');
  assert.equal(t.view().run!.pause!.until, undefined);
  assert.equal(w.told.length, 1);
  await t.op({ op: 'resume' });
  await until('the end', () => t.view().run?.status === 'done');
});

test('it stops without a word: started again up to three times, further along each time starts the count over', async () => {
  const w = world({ crash: { step: 'write', times: 5 } }); // each start gets one further, so five is fine
  const t = w.make();
  await start(t);
  await until('the end', () => t.view().run?.status === 'done');
  assert.equal(w.said().filter((x) => x.what.startsWith('run')).length, 6);
  assert.deepEqual(w.told, ['Your model is trained']);
});

test('stopping every time at the same place: failed after the third new start, with what it said in the log only, and Try again', async () => {
  const w = world();
  const t = w.make();
  errorsGoTo(w.root);
  const script = path.join(w.root, 'broken.py');
  fs.writeFileSync(script, 'import os, sys\nprint("ValueError: made up, with " + os.environ.get("TINKER_API_KEY", ""), file=sys.stderr)\nopen(os.path.join(os.path.dirname(__file__), "starts"), "a").write(".")\nsys.exit(2)\n');
  (t as unknown as { host: TrainHost }).host.script = script;
  await start(t);
  await until('failed', () => t.view().run?.status === 'failed');
  assert.equal(fs.readFileSync(path.join(w.root, 'starts'), 'utf8').length, 4);
  assert.equal(t.view().run!.error, undefined, 'the page says to try again, not what broke');
  const said = fs.readFileSync(path.join(w.root, 'errors.log'), 'utf8');
  assert.match(said, /Train Your Own: stopped by itself \(exit 2\)\. ValueError: made up/);
  assert.ok(![said, ...w.logs].some((x) => x.includes('tml-test-key')), 'never the key');
  assert.deepEqual(w.told, ['Training stopped']);
  (t as unknown as { host: TrainHost }).host.script = path.join(DESKTOP, 'test/fixtures/fake_train.py');
  assert.deepEqual(await t.op({ op: 'resume' }), { ok: true });
  await until('the end', () => t.view().run?.status === 'done');
});

test('why it can\'t go on is said when the person can act on it; what broke goes to the log', async () => {
  const w = world({ error: { step: 'pick', text: 'There weren\'t enough good examples to learn from.' } });
  errorsGoTo(w.root);
  const t = w.make();
  await start(t);
  await until('failed', () => t.view().run?.status === 'failed');
  assert.equal(t.view().run!.error, 'There weren\'t enough good examples to learn from.');
  w.plan({ error: { step: 'pick', text: '', raw: 'pick: KeyError at train.py:412' } });
  await t.op({ op: 'resume' });
  await until('failed again', () => t.view().run?.status === 'failed');
  assert.equal(t.view().run!.error, undefined);
  assert.match(fs.readFileSync(path.join(w.root, 'errors.log'), 'utf8'), /Train Your Own: pick: KeyError at train\.py:412/);

  const script = path.join(w.root, 'broken.py');
  fs.writeFileSync(script, 'raise SystemExit("sqlite3.OperationalError: made up")\n');
  (t as unknown as { host: TrainHost }).host.script = script;
  assert.deepEqual(await t.op({ op: 'survey' }), { error: 'If it keeps happening, see Setup Checks.' });
  assert.match(fs.readFileSync(path.join(w.root, 'errors.log'), 'utf8'), /counting messages\): sqlite3\.OperationalError/);
});

test('after the Mac was asleep its process is started again; a training only when nothing more comes of it', async () => {
  const w = world({ slowAt: { write: 0.05, train: 0.05 } });
  const t = w.make({ woken: 500 });
  const runs = () => w.said().filter((x) => x.what.startsWith('run')).length;
  await start(t);
  await until('some written', () => t.view().run!.steps[2].done >= 3);
  const pid = w.said().at(-1)!.pid;
  t.woke();
  assert.equal(t.view().run!.status, 'running', 'it doesn\'t look stopped');
  await until('its process gone', () => !alive(pid));
  await until('training', () => t.view().run!.steps[4].done >= 3);
  t.woke();
  await until('the end', () => t.view().run?.status === 'done');
  assert.equal(runs(), 2, 'steps that were paid for aren\'t done again');
  const v = world({ slowAt: { train: 1.2 }, items: { train: 2 } });
  const u = v.make({ woken: 100 });
  await start(u);
  await until('training', () => u.view().run!.steps[4].status === 'running');
  u.woke();
  await until('started again', () => v.said().filter((x) => x.what.startsWith('run')).length === 2);
  assert.equal(fs.readFileSync(path.join(w.run, 'train.jsonl'), 'utf8').trim().split('\n').length, 24, 'the training goes on where it was');
});

test('discarding deletes the run, and what it saved at Tinker', async () => {
  const w = world({ slowAt: { train: 0.03 } });
  const t = w.make();
  await start(t);
  await until('a saved state', () => t.view().run!.steps[4].done >= 10);
  await t.op({ op: 'discard' });
  assert.equal(t.view().run, null);
  assert.equal(fs.existsSync(w.run), false);
  await until('Tinker told', () => w.said().some((x) => x.what.startsWith('delete tinker://made-up/state-8')));
  assert.equal(saved(w).run, null);
  assert.deepEqual(await start(t), { ok: true }, 'and a new one can start');
});

test('what a deleted run saved at Tinker is kept track of until Tinker has deleted it too', async () => {
  const w = world({ slowAt: { train: 0.03 } });
  const t = w.make();
  const training = async () => {
    await start(t);
    await until('a saved state', () => t.view().run!.steps[4].done >= 10);
  };
  await training();
  w.key = null; // (as after a pause: nobody to ask)
  await t.op({ op: 'discard' });
  assert.equal(fs.existsSync(w.run), false);
  assert.deepEqual([saved(w).run, saved(w).leftover, t.view().undeleted], [null, ['tinker://made-up/state-8'], true]);
  w.key = 'tml-test-key';
  t.poke('tinker-key');
  await until('Tinker told', () => !saved(w).leftover.length);
  assert.deepEqual([w.said().at(-1)!.what, t.view().undeleted], ['delete tinker://made-up/state-8', undefined]);

  await training();
  w.plan({ delete_fails: true });
  await t.op({ op: 'discard' });
  await until('it didn\'t', () => t.view().undeleted === true);
  assert.deepEqual(saved(w).leftover, ['tinker://made-up/state-8']);
  t.quit();
  w.plan({});
  const two = w.make({ other: 60_000 });
  two.open();
  await until('the next launch asked again', () => !saved(w).leftover.length);

  // And a folder that was left behind goes too, with what it had saved.
  fs.mkdirSync(w.run, { recursive: true });
  fs.writeFileSync(path.join(w.run, 'train_log.jsonl'), '{"state": "tinker://made-up/state-5", "k": 5}\n');
  w.make().open();
  await until('deleted', () => w.said().at(-1)!.what === 'delete tinker://made-up/state-5' && !saved(w).leftover.length);
  assert.equal(fs.existsSync(w.run), false);
});

test('a new training never starts in the last one\'s folder', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  await start(t);
  await until('some written', () => t.view().run!.steps[2].done >= 2);
  await t.op({ op: 'pause' });
  await t.op({ op: 'discard' });
  fs.mkdirSync(w.run);
  fs.writeFileSync(path.join(w.run, 'job.json'), '{}');
  fs.chmodSync(w.run, 0o500);
  try {
    assert.match((await start(t, { leaveOut: ['person-1'] })).error!, /couldn’t be deleted/);
    assert.equal(t.view().run, null);
  } finally {
    fs.chmodSync(w.run, 0o700);
  }
  assert.deepEqual(await start(t), { ok: true });
});

test('a pause or a quit in training saves its place first', async () => {
  const w = world({ slowAt: { train: 0.1 } });
  const t = w.make();
  await start(t);
  await until('training', () => t.view().run!.steps[4].done >= 3);
  await t.op({ op: 'pause' });
  assert.deepEqual([t.view().run!.status, t.view().run!.steps[4].note], ['running', 'Saving its place']);
  await until('paused', () => t.view().run!.status === 'paused');
  assert.deepEqual([t.view().run!.pause!.why, t.view().run!.steps[4].note], ['you', undefined]);
  assert.match(w.said().at(-1)!.what, /^saved \d/);
  await t.op({ op: 'resume' });
  await until('some more', () => t.view().run!.steps[4].done >= 7);
  const pid = w.said().at(-1)!.pid;
  t.quit();
  assert.equal(saved(w).run.pause.why, 'quit');
  await until('its process gone by itself', () => !alive(pid));
  assert.match(w.said().at(-1)!.what, /^saved \d/);

  w.plan({ slowAt: { train: 0.05 }, stuck: true });
  const two = w.make({ saving: 300 });
  two.open();
  await until('training', () => two.view().run!.steps[4].done >= 10 && two.view().run!.status === 'running');
  await two.op({ op: 'pause' });
  await until('it was stopped all the same', () => two.view().run!.status === 'paused');
  assert.equal(two.view().run!.pause!.why, 'you');
});

test('training for more than was shown waits for a yes', async () => {
  const w = world({ price: 9.21 });
  const t = w.make();
  await start(t);
  await until('the question', () => t.view().run?.pause?.why === 'price');
  assert.equal(pauseWords(t.view().run!.pause!, new Date()), 'It comes to $9.21 at Tinker. You were shown at most $7.00. Resume to go ahead.');
  assert.deepEqual([w.told, t.going, t.view().run!.cost], [['Your model’s training is waiting'], false, 0]);
  t.quit();
  const two = w.make();
  two.open();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(two.view().run!.pause!.why, 'price', 'the next launch isn\'t a yes');
  await two.op({ op: 'resume' });
  await until('the end', () => two.view().run?.status === 'done');
});

test('deleting a model: from Tinker first; if that fails it is kept, unless the person says this Mac only', async () => {
  const w = world();
  const t = w.make();
  await start(t);
  await until('the end', () => t.view().run?.status === 'done');
  const m = t.view().models[0];
  await t.op({ op: 'use', model: m.id });
  w.plan({ delete_fails: true });
  const no = await t.op({ op: 'delete', model: m.id }) as { error?: string; here?: boolean };
  assert.match(no.error!, /still there/);
  assert.equal(no.here, true);
  assert.equal(t.view().models.length, 1);
  w.plan({ delete_refused: true });
  assert.match((await t.op({ op: 'delete', model: m.id }) as { error?: string }).error!, /doesn’t let your API key delete it/);
  assert.equal(t.view().models.length, 1);
  w.plan({});
  assert.deepEqual(await t.op({ op: 'delete', model: m.id }), { ok: true });
  assert.ok(w.said().at(-1)!.what.includes(m.path) && w.said().at(-1)!.key);
  assert.deepEqual(t.view(), { own: false, run: null, models: [], using: null, key: true }, 'back on Codex');
  assert.deepEqual(fs.readdirSync(path.join(w.dir, 'your-model')), ['state.json']);

  await start(t);
  await until('the end', () => t.view().run?.status === 'done');
  w.key = null;
  const last = t.view().models[0].id;
  assert.equal((await t.op({ op: 'delete', model: last }) as { here?: boolean }).here, true, 'no key to ask Tinker with');
  assert.deepEqual(await t.op({ op: 'delete', model: last, here: true }), { ok: true });
  assert.equal(t.view().models.length, 0);
});

test('a second model is trained beside the first, which stays in use until another is picked', async () => {
  const w = world();
  const t = w.make();
  await start(t);
  await until('the end', () => t.view().run?.status === 'done');
  const first = t.view().models[0];
  await t.op({ op: 'use', model: first.id });
  await start(t, { size: 'full', speed: 'free' });
  assert.equal(t.mine()!.id, first.id);
  assert.ok(!w.said().some((x) => x.what.includes(first.path)), 'starting again doesn\'t delete the one it has');
  await until('the end', () => t.view().run?.status === 'done');
  assert.equal(t.view().models.length, 2);
  assert.equal(t.mine()!.id, first.id);
  assert.equal((await t.op({ op: 'compare', model: first.id }) as unknown[]).length, 6, 'the first\'s Compare is kept');
});

test('Codex or your own, one at a time: picking Codex pauses the training, picking your own back leaves it to be resumed', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  assert.equal(t.view().own, false, 'Codex, to begin with');
  await t.op({ op: 'own' });
  assert.deepEqual([t.view().own, t.view().using, t.view().run], [true, null, null], 'nothing starts by itself');
  await start(t);
  await until('some written', () => t.view().run!.steps[2].done >= 3);
  const pid = w.said().at(-1)!.pid;
  await t.op({ op: 'use', model: null });
  assert.deepEqual([t.view().own, t.view().run!.status, t.view().run!.pause!.why, t.going], [false, 'paused', 'you', false]);
  await until('its process gone', () => !alive(pid));
  const had = t.view().run!.steps[2].done;
  // Past a relaunch too, and nothing it could have waited for sets it off.
  t.quit();
  const u = w.make();
  u.open();
  for (const why of ['ai-off', 'signin', 'tinker-key'] as const) u.poke(why);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([u.view().own, u.view().run!.status], [false, 'paused']);
  await u.op({ op: 'own' });
  assert.equal(u.view().run!.status, 'paused', 'picked again, it waits to be resumed');
  assert.ok(u.view().run!.steps[2].done >= had);
  await u.op({ op: 'resume' });
  await until('the end', () => u.view().run?.status === 'done');
  assert.deepEqual([u.view().own, u.view().using], [true, null], 'trained, and not used until it\'s picked');
  await u.op({ op: 'use', model: u.view().models[0].id });
  assert.deepEqual([u.view().own, u.mine()?.id], [true, u.view().models[0].id]);
  await u.op({ op: 'use', model: null });
  assert.deepEqual([u.view().own, u.mine()], [false, null]);
});

test('one waiting out a Codex limit doesn\'t carry on once Codex is picked', async () => {
  const w = world();
  w.answer = async (user) => {
    if (user.startsWith('write')) throw Object.assign(new Error('Codex said no.'), { detail: 'You\'ve hit your usage limit.' });
    return 'ok';
  };
  const t = w.make();
  await start(t);
  await until('the limit', () => t.view().run?.pause?.why === 'limit');
  await t.op({ op: 'use', model: null });
  w.answer = async () => 'ok';
  await new Promise((r) => setTimeout(r, 700));
  assert.deepEqual([t.view().run!.status, t.view().run!.pause!.why], ['paused', 'you']);
});

test('a state kept before the choice was: your own, if one was used or being trained', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  await start(t);
  await until('writing', () => t.view().run!.steps[2].done >= 1);
  t.quit();
  const s = saved(w);
  delete s.own;
  fs.writeFileSync(w.state, JSON.stringify(s));
  assert.equal(w.make().view().own, true);
  fs.writeFileSync(w.state, JSON.stringify({ ...s, run: null }));
  assert.equal(w.make().view().own, false);
});

test('a state.json that cannot be read is set aside, and what the run\'s folder has is found again', async () => {
  const w = world({ slowAt: { write: 0.05 } });
  const t = w.make();
  await start(t, { from: 2019 });
  await until('writing', () => t.view().run!.steps[2].done >= 2);
  t.quit();
  for (const bad of ['{"run": {"id":', '[]', '', 'null']) {
    fs.writeFileSync(w.state, bad);
    const u = w.make();
    assert.equal(u.view().run!.status, 'paused', JSON.stringify(bad));
    assert.equal(u.view().run!.settings.from, 2019);
  }
  assert.ok(fs.readdirSync(path.dirname(w.state)).filter((f) => f.startsWith('state.json.corrupt-')).length >= 1);
  const v = w.make();
  await v.op({ op: 'resume' });
  await until('the end', () => v.view().run?.status === 'done');
  fs.writeFileSync(w.state, 'not json');
  const x = w.make();
  assert.equal(x.view().models.length, 1, 'a finished model isn\'t lost');
  assert.equal((await x.op({ op: 'compare', model: x.view().models[0].id }) as unknown[]).length, 6);
});

test('what there is to learn from, and whether a key works', async () => {
  const w = world();
  const t = w.make();
  const v = await t.op({ op: 'survey' }) as TrainSurvey;
  assert.equal(v.people.filter((p) => p.practice).length, 22);
  assert.deepEqual(await t.op({ op: 'check-key' }), { ok: true });
  w.key = 'tml-other';
  const no = await t.op({ op: 'check-key' }) as { ok: boolean; text: string };
  assert.equal(no.ok, false);
  assert.match(no.text, /didn't take that key/);
  w.key = null;
  assert.equal((await t.op({ op: 'check-key' }) as { ok: boolean }).ok, false);
});

test('Compare: which reply is A is mixed from moment to moment, whatever the ids, and the same each time', () => {
  for (const ids of [Array.from({ length: 400 }, (_, i) => `m${i}`), Array.from({ length: 400 }, (_, i) => `imessage:${i * 37}:${1_700_000_000 + i * 60}`)]) {
    const first = ids.map((id) => sidesOf(id)[0]);
    const yours = first.filter((x) => x === 'yours').length;
    assert.ok(yours > 160 && yours < 240, `${yours} of 400`);
    assert.ok(first.filter((x, i) => i && x !== first[i - 1]).length > 150, 'no long runs');
    assert.deepEqual(ids.map((id) => sidesOf(id)[0]), first);
    assert.ok(ids.every((id) => new Set(sidesOf(id)).size === 2));
  }
});
