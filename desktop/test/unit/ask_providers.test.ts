// The Ask module (src/main/ask.ts) without Electron: every provider runs Claude Code or Codex, here fake CLIs
// (test/fakes) that call the real tools through the real mailbox, over a small made-up corpus. What differs between
// the ways of signing in is what the CLI is given: arguments, environment, its own settings folder.
// test/clis/ask_clis.test.ts runs the real CLIs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Ask, codexModels } from '../../src/main/ask.ts';
import { resolvePaths } from '../../src/main/paths.ts';
import { type AskConversation, type AskEvent, type AskSettings, DEFAULT_ASK, GPT_MODELS, NO_LIBRARY, yourSettings } from '../../src/shared/ask.ts';
import { fakeModelServer } from '../fakes/model_servers.ts';
import { PY } from '../python.ts';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let root: string;
let corpus: string;
let ask: Ask;
let settings: AskSettings;
let sent: { ch: string; p: { id: string; turn: number; event?: AskEvent; conversation?: AskConversation } }[];
let rowid: Record<string, number>;
const claudeLog = () => JSON.parse(fs.readFileSync(path.join(root, 'claude.json'), 'utf8'));
const codexLog = () => JSON.parse(fs.readFileSync(path.join(root, 'codex.json'), 'utf8'));
const plan = (file: string, p: unknown) => fs.writeFileSync(path.join(root, file), JSON.stringify(p));

before(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ump-ask-')));
  corpus = path.join(root, 'corpus');
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'ask-corpus', corpus]);
  fs.mkdirSync(path.join(root, 'home'));
  const paths = resolvePaths({ HOME: path.join(root, 'home'), CORPUS_DIR: corpus, UMP_REPO: path.dirname(DESKTOP), UMP_PYTHON: PY }, DESKTOP);
  settings = { ...DEFAULT_ASK, models: {}, retention: {} };
  ask = new Ask({
    paths, dir: path.join(root, 'userData'), settings: () => settings, name: () => 'Ada Lovelace', log: () => undefined,
    send: (ch, p) => sent.push({ ch, p: p as never }),
    crypt: { available: () => true, encrypt: (s) => Buffer.from(s.split('').reverse().join('')), decrypt: (b) => b.toString().split('').reverse().join('') },
  });
  const rows = execFileSync(PY, ['-c', `import sqlite3,json; c=sqlite3.connect(${JSON.stringify(path.join(corpus, 'corpus.db'))}); print(json.dumps({s: r for r, s in c.execute("select min(rowid), source from records group by source")}))`]);
  rowid = JSON.parse(rows.toString());
  Object.assign(process.env, {
    UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), FAKE_CLAUDE_LOG: path.join(root, 'claude.json'), FAKE_CLAUDE_PLAN: path.join(root, 'claude-plan.json'),
    UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'), FAKE_CODEX_LOG: path.join(root, 'codex.json'), FAKE_CODEX_PLAN: path.join(root, 'codex-plan.json'),
  });
});

after(() => {
  ask.close();
  for (const k of ['UMP_CLAUDE_CMD', 'FAKE_CLAUDE_LOG', 'FAKE_CLAUDE_PLAN', 'UMP_CODEX_CMD', 'FAKE_CODEX_LOG', 'FAKE_CODEX_PLAN', 'UMP_ASK_ANTHROPIC_KEY', 'UMP_ASK_OPENAI_KEY']) delete process.env[k];
  fs.rmSync(root, { recursive: true, force: true });
});

// Asks and waits for the answer: the saved conversation and the events streamed on the way.
async function answer(question: string, id: string | null = null) {
  sent = [];
  const r = ask.ask(id, question);
  const end = Date.now() + 60_000;
  while (!sent.some((s) => s.ch === 'ask-done' && s.p.id === r.id)) {
    if (Date.now() > end) throw new Error('no answer');
    await new Promise((x) => setTimeout(x, 20));
  }
  const conv = sent.find((s) => s.ch === 'ask-done')!.p.conversation!;
  return { id: r.id, conv, turn: conv.turns.at(-1)!, events: sent.filter((s) => s.ch === 'ask-event').map((s) => s.p.event!) };
}

const tools = (events: AskEvent[]) => events.filter((e): e is Extract<AskEvent, { t: 'tool' }> => e.t === 'tool');
const results = (events: AskEvent[]) => events.filter((e): e is Extract<AskEvent, { t: 'tool_result' }> => e.t === 'tool_result');
const thinking = (events: AskEvent[]) => events.filter((e): e is Extract<AskEvent, { t: 'thinking' }> => e.t === 'thinking');

test('Claude Code with your account: tools through the app, and its sandbox keeps the corpus and app data out of reach', async () => {
  const allowed = path.join(root, 'readable.txt');
  fs.writeFileSync(allowed, 'fine');
  fs.mkdirSync(path.join(root, 'userData'), { recursive: true });
  fs.writeFileSync(path.join(root, 'userData', 'ask-keys.json'), '{}');
  plan('claude-plan.json', { answer: 'Two events.', steps: [
    { tool: 'sql', input: { query: "select count(*) from records where source = 'calendar'" } },
    { probe: path.join(corpus, 'corpus.db') }, { probe: path.join(root, 'userData', 'ask-keys.json') }, { probe: allowed },
  ] });
  settings.provider = 'claude-code';
  settings.models = {};
  const a = await answer('How many events?');
  assert.equal(a.turn.error, undefined);
  assert.match(a.turn.answer, /^Two events\.\n\nsql: \(1 rows\)\nprobe: blocked\nprobe: blocked\nprobe: read$/);
  assert.deepEqual(tools(a.turn.events).map((t) => t.name), ['sql']);
  assert.match(results(a.turn.events)[0].text, /^count\(\*\)\n2\n/);
  const ran = claudeLog();
  const arg = (k: string) => ran.args[ran.args.indexOf(k) + 1];
  assert.equal(arg('--model'), 'claude-opus-5-6');
  assert.equal(arg('--tools'), '');
  assert.equal(arg('--permission-mode'), 'dontAsk');
  for (const f of ['--no-session-persistence', '--strict-mcp-config', '--include-partial-messages']) assert.ok(ran.args.includes(f), f);
  assert.ok(!ran.args.includes('--bare'), 'your own sign-in');
  assert.deepEqual(ran.env, ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'], 'no key, no telemetry');
  assert.match(arg('--append-system-prompt'), /Ada Lovelace/);
  assert.equal(ran.prompt, 'How many events?');
  const b = await answer('And next month?', a.id);
  assert.match(b.turn.answer, /\(had history\)$/);
});

test('Claude Code with an API key: bare, given only the key', async () => {
  process.env.UMP_ASK_ANTHROPIC_KEY = 'sk-ant-test';
  plan('claude-plan.json', { answer: 'Hi.', steps: [] });
  settings.provider = 'anthropic';
  settings.models = { anthropic: 'claude-opus-5-5' };
  const a = await answer('Hello');
  assert.equal(a.turn.error, undefined);
  const ran = claudeLog();
  assert.equal(ran.args[0], '--bare');
  assert.equal(ran.args[ran.args.indexOf('--model') + 1], 'claude-opus-5-5');
  assert.deepEqual(ran.env, ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']);
  delete process.env.UMP_ASK_ANTHROPIC_KEY;
  const none = await answer('Hello again');
  assert.match(none.turn.error ?? '', /Add your Anthropic API key first/);
});

test('stopping an answer kills the agent and keeps what came', async () => {
  plan('claude-plan.json', { answer: 'Never.', steps: [{ tool: 'sql', input: { query: 'select 1' } }, { sleep: 30 }] });
  settings.provider = 'claude-code';
  sent = [];
  const t0 = Date.now();
  const { id } = ask.ask(null, 'Something slow');
  while (!sent.some((s) => s.p.event?.t === 'tool_result')) await new Promise((x) => setTimeout(x, 20));
  ask.stop(id);
  while (!sent.some((s) => s.ch === 'ask-done')) await new Promise((x) => setTimeout(x, 20));
  assert.ok(Date.now() - t0 < 15_000, 'stopped well before the agent would have finished');
  const t = ask.get(id)!.turns[0];
  assert.equal(t.stopped, true);
  assert.equal(t.error, undefined);
  assert.equal(tools(t.events).length, 1);
});

test('Claude Code\'s thinking, asked for as a summary, streams in as it thinks, apart from the answer, and isn\'t sent back', async () => {
  settings.provider = 'claude-code';
  settings.models = {};
  plan('claude-plan.json', { answer: 'Two events.', notes: false, steps: [
    { think: 'I should count the calendar events in the library first.' },
    { tool: 'sql', input: { query: "select count(*) from records where source = 'calendar'" } },
    { think: 'Two rows.' }, { think: 'So two events.' },
  ] });
  const a = await answer('How many events?');
  assert.equal(a.turn.error, undefined);
  assert.ok(claudeLog().args.includes('--thinking-display=summarized'), 'the API leaves it out unless asked');
  assert.ok(thinking(a.events).length >= 5, 'in pieces, as it thinks');
  assert.deepEqual(a.turn.events.map((e) => e.t), ['thinking', 'tool', 'tool_result', 'thinking', 'text']);
  assert.equal(thinking(a.turn.events)[0].text, 'I should count the calendar events in the library first.', 'once: not again from the whole block');
  assert.equal(thinking(a.turn.events)[1].text, 'Two rows.\n\nSo two events.', 'two stretches in a row: two paragraphs');
  assert.ok(thinking(a.turn.events).every((e) => typeof e.seconds === 'number' && e.seconds >= 0));
  assert.equal(a.turn.answer, 'Two events.');
  await answer('And next month?', a.id);
  assert.doesNotMatch(claudeLog().prompt, /count the calendar|Two rows/);
  assert.match(claudeLog().prompt, /### Your answer\nTwo events\./);
});

test('a Claude Code from before its thinking could be asked for answers anyway, without it, and isn\'t asked again', async () => {
  settings.provider = 'claude-code';
  settings.models = {};
  // A copy of its own, so the others here still ask.
  const old = path.join(root, 'old_claude.py');
  fs.symlinkSync(path.join(DESKTOP, 'test/fakes/fake_claude.py'), old);
  process.env.UMP_CLAUDE_CMD = old;
  try {
    plan('claude-plan.json', { old: true, answer: 'Two events.', notes: false, steps: [{ think: 'Counting.' }, { tool: 'sql', input: { query: 'select 1' } }] });
    const a = await answer('How many events?');
    assert.equal(a.turn.error, undefined);
    assert.equal(a.turn.answer, 'Two events.');
    assert.ok(!claudeLog().args.some((x: string) => x.startsWith('--thinking-display')), 'asked again without it');
    assert.ok(thinking(a.turn.events).every((e) => !e.text), 'its thinking left out');
    plan('claude-plan.json', { answer: 'Three.', notes: false, steps: [] });
    await answer('And now?', a.id);
    assert.ok(!claudeLog().args.some((x: string) => x.startsWith('--thinking-display')), 'remembered');
  } finally {
    process.env.UMP_CLAUDE_CMD = path.join(DESKTOP, 'test/fakes/fake_claude.py');
  }
});

test('Codex with your account: lookups through ./ask, its own shell commands shown, its permission profile', async () => {
  plan('codex-plan.json', { answer: 'Found it.', steps: [{ tool: 'search', input: { query: 'Tasca' } }, { tool: 'view_image', input: { rowid: rowid.photos } }, { shell: 'echo hi' }] });
  settings.provider = 'codex';
  const a = await answer('Where was dinner?');
  assert.equal(a.turn.error, undefined);
  assert.deepEqual(tools(a.turn.events).map((t) => t.name), ['search', 'view_image', 'shell']);
  assert.deepEqual(tools(a.turn.events)[2].input, { command: 'echo hi' });
  assert.match(results(a.turn.events)[0].text, /Tasca/);
  assert.equal(results(a.turn.events)[1].images, 1);
  assert.match(a.turn.answer, /^Found it\./);
  assert.match(a.turn.answer, /Saved as .*image-1\.jpg: look at it with view_image/, 'Codex is told where the picture is');
  const ran = codexLog();
  for (const x of ['default_permissions="ump_ask"', 'analytics.enabled=false', '--ephemeral']) assert.ok(ran.args.includes(x), x);
  assert.ok(!ran.args.includes('--sandbox') && !ran.args.includes('--oss'));
  assert.ok(ran.args.some((x: string) => x.startsWith('developer_instructions=') && x.includes('./ask search')));
  assert.equal(ran.codex_home, null, 'your own Codex settings and sign-in');
  assert.deepEqual(ran.env, []);
  assert.ok(!fs.existsSync(ran.cwd), 'the run folder is removed afterwards');
});

test('Codex\'s reasoning comes as its thinking, a stretch at a time, apart from the answer, and isn\'t sent back', async () => {
  settings.provider = 'codex';
  settings.models = {};
  plan('codex-plan.json', { answer: 'Found it.', notes: false, steps: [
    { think: '**Searching your texts**\n\nFor the dinner.' }, { tool: 'search', input: { query: 'Tasca' } }, { think: '**Reading what came back**' },
  ] });
  const a = await answer('Where was dinner?');
  assert.equal(a.turn.error, undefined);
  assert.equal(a.turn.answer, 'Found it.');
  assert.deepEqual(thinking(a.turn.events).map((e) => e.text), ['**Searching your texts**\n\nFor the dinner.', '**Reading what came back**']);
  assert.ok(thinking(a.turn.events).every((e) => typeof e.seconds === 'number' && e.seconds >= 0), 'how long each took');
  await answer('And who with?', a.id);
  assert.doesNotMatch(codexLog().prompt, /Searching your texts|Reading what came back/);
});

test('Codex with an API key, and with a local model: a settings folder of its own, and what the sign-in needs', async () => {
  process.env.UMP_ASK_OPENAI_KEY = 'sk-test';
  plan('codex-plan.json', { answer: 'Seven.', notes: false, steps: [{ tool: 'sql', input: { query: 'select count(*) from records' } }] });
  settings.provider = 'openai';
  settings.models = { openai: 'gpt-test' };
  const a = await answer('How much is there?');
  assert.equal(a.turn.answer, 'Seven.');
  let ran = codexLog();
  assert.deepEqual(ran.env, ['CODEX_API_KEY', 'CODEX_HOME']);
  assert.equal(ran.codex_home, path.join(ran.cwd, '.codex'), 'inside the run folder, removed with it');
  assert.equal(ran.args[ran.args.indexOf('--model') + 1], 'gpt-test');
  assert.ok(!ran.args.includes('--oss'));

  settings.provider = 'local';
  settings.localServer = 'lmstudio';
  settings.localUrl = 'http://localhost:1234/v1/';
  settings.models = {};
  // No model picked: not run at all (Codex would download its own, ~13 GB, before answering).
  const none = await answer('How much is there?');
  assert.match(none.turn.errorDetail ?? '', /^Pick one of the models your local server has first, in AI Settings\.$/);
  settings.models = { local: 'qwen3:8b' };
  const b = await answer('How much is there?');
  assert.equal(b.turn.error, undefined);
  ran = codexLog();
  assert.equal(ran.args[ran.args.indexOf('--model') + 1], 'qwen3:8b', 'the one picked');
  assert.deepEqual(ran.env, ['CODEX_HOME', 'CODEX_OSS_BASE_URL'], 'no key');
  assert.equal(ran.oss_base_url, 'http://localhost:1234/v1');
  assert.deepEqual(ran.args.slice(ran.args.indexOf('--oss'), ran.args.indexOf('--oss') + 3), ['--oss', '--local-provider', 'lmstudio']);
});

test('Codex with your ChatGPT sign-in answers one question at a time: two at once take turns, and the second says so', async () => {
  settings.provider = 'codex';
  settings.models = {};
  plan('codex-plan.json', { answer: 'Done.', notes: false, steps: [{ sleep: 1 }] });
  sent = [];
  const t0 = Date.now();
  const a = ask.ask(null, 'First?');
  const b = ask.ask(null, 'Second?');
  const done = (id: string) => sent.find((x) => x.ch === 'ask-done' && x.p.id === id);
  while (!(done(a.id) && done(b.id))) {
    if (Date.now() - t0 > 60_000) throw new Error('no answers');
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(Date.now() - t0 >= 2000, `one after the other (${Date.now() - t0} ms)`);
  const second = done(b.id)!.p.conversation!.turns.at(-1)!;
  const said = [...done(a.id)!.p.conversation!.turns, second].map((t) => t.events.flatMap((e) => (e.t === 'notice' ? [e.text] : [])));
  assert.deepEqual(said, [[], ['Waiting for another answer to finish…', '']], 'and that it\'s over once it is');
});

test('Stop while it waits its turn: over at once, the next one still waits, and another picked meanwhile isn\'t asked', async () => {
  settings.provider = 'codex';
  settings.models = {};
  plan('codex-plan.json', { answer: 'Done.', notes: false, steps: [{ sleep: 3 }] });
  fs.rmSync(path.join(root, 'claude.json'), { force: true });
  sent = [];
  const over = (id: string) => sent.find((x) => x.ch === 'ask-done' && x.p.id === id)?.p.conversation!.turns.at(-1);
  const wait = async (what: string, ok: () => unknown) => {
    for (const end = Date.now() + 30_000; !ok(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) throw new Error(what);
  };
  const [a, b, c] = ['First?', 'Second?', 'Third?'].map((q) => ask.ask(null, q).id);
  await wait('b waiting', () => sent.some((x) => x.p.id === b && x.p.event?.t === 'notice'));
  settings.provider = 'claude-code';
  ask.stop(b);
  await wait('b over', () => over(b));
  assert.equal(over(b)!.stopped, true);
  assert.equal(over(a), undefined, 'the first is still answering');
  await wait('a over', () => over(a));
  assert.equal(over(c), undefined, 'the third didn\'t start beside it');
  const t = Date.now();
  await wait('c over', () => over(c));
  assert.ok(Date.now() - t > 2000, 'it began once the first was over');
  assert.deepEqual([over(c)!.provider, over(c)!.answer], ['codex', 'Done.'], 'by the one it was asked of');
  assert.ok(!fs.existsSync(path.join(root, 'claude.json')), 'not the one picked since');
});

test('the app quit while it was answering: opened again, it was stopped, and can be tried again', async () => {
  settings.provider = 'claude-code';
  plan('claude-plan.json', { answer: 'Never.', steps: [{ sleep: 30 }] });
  sent = [];
  const { id } = ask.ask(null, 'Where was I?');
  assert.equal(ask.get(id)!.turns[0].stopped, undefined, 'under way');
  const saved = path.join(root, 'userData', 'ask', `${id}.json`);
  const cut = fs.readFileSync(saved, 'utf8'); // as it's left on disk
  ask.stop(id);
  while (!sent.some((s) => s.ch === 'ask-done')) await new Promise((x) => setTimeout(x, 20));
  fs.writeFileSync(saved, cut);
  assert.equal(JSON.parse(cut).turns[0].stopped, undefined);
  assert.equal(ask.get(id)!.turns[0].stopped, true);
  plan('claude-plan.json', { answer: 'Here.', steps: [] });
  sent = [];
  ask.retry(id);
  while (!sent.some((s) => s.ch === 'ask-done')) await new Promise((x) => setTimeout(x, 20));
  assert.deepEqual(ask.get(id)!.turns.map((t) => [t.question, t.answer, t.stopped]), [['Where was I?', 'Here.', undefined]]);
});

test('Claude Code whose lookup tools didn\'t start: it stops, rather than answer without your data', async () => {
  settings.provider = 'claude-code';
  settings.models = {};
  plan('claude-plan.json', { mcp: 'failed', answer: 'I can\'t see any records.', notes: false, steps: [] });
  const a = await answer('Who did I text most?');
  assert.equal(a.turn.answer, '', 'not taken for an answer');
  assert.equal(a.turn.error, NO_LIBRARY);
});

test('an older Codex, without GPT-6.2 Sol: run with the model the menu shows as its default, the one it is set to', async () => {
  settings.provider = 'codex';
  settings.models = {};
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(home, '.codex/config.toml'), 'model = "gpt-test-small"\n');
  fs.writeFileSync(path.join(home, '.codex/models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-test-small' }, { slug: 'gpt-test-big' }] }));
  plan('codex-plan.json', { answer: 'Seven.', notes: false, steps: [] });
  await answer('How much is there?');
  const ran = codexLog();
  assert.equal(ran.args[ran.args.indexOf('--model') + 1], 'gpt-test-small', 'what the menu says it uses (these runs ignore ~/.codex otherwise)');
  fs.rmSync(path.join(home, '.codex'), { recursive: true });
});

test('an agent that fails says so in plain words, keeps its own under Details, isn\'t taken for the answer, and can be asked again', async () => {
  settings.provider = 'claude-code';
  settings.models = {};
  plan('claude-plan.json', { error: 'Invalid API key · Please run /login', exit: 1 });
  const a = await answer('Who did I text most?');
  assert.equal(a.turn.error, 'Claude Code isn\'t signed in. Sign In opens claude.ai\'s sign-in in your browser.');
  assert.equal(a.turn.fix, 'sign-in');
  assert.match(a.turn.errorDetail ?? '', /Invalid API key · Please run \/login/);
  assert.doesNotMatch(a.turn.error, /sandbox-exec/);
  assert.equal(a.turn.answer, '', 'the error isn\'t the answer');
  assert.ok(!a.turn.events.some((e) => e.t === 'error'), 'nor shown again as a red line');
  assert.equal(ask.list().find((c) => c.id === a.id)?.failed, true);

  // Try Again: the same question in its place, and the failure isn't sent along as an earlier answer.
  plan('claude-plan.json', { answer: 'Grace.', notes: false, steps: [] });
  sent = [];
  const r = ask.retry(a.id);
  assert.equal(r.id, a.id);
  while (!sent.some((x) => x.ch === 'ask-done')) await new Promise((x) => setTimeout(x, 20));
  const c = ask.get(a.id)!;
  assert.deepEqual(c.turns.map((t) => [t.question, t.answer, t.error]), [['Who did I text most?', 'Grace.', undefined]]);
  assert.ok(!c.turns[0].events.some((e) => e.t === 'notice'), 'that it didn\'t look is worked out as it\'s shown, not kept');
  assert.equal(claudeLog().prompt, 'Who did I text most?');
  assert.equal(ask.list().find((x) => x.id === a.id)?.failed, undefined);

  // An answer it looked nothing up for can be asked again too; one it did, not.
  plan('claude-plan.json', { answer: 'Grace.', notes: false, steps: [{ tool: 'sql', input: { query: 'select 1' } }] });
  sent = [];
  ask.retry(a.id);
  while (!sent.some((x) => x.ch === 'ask-done')) await new Promise((x) => setTimeout(x, 20));
  assert.equal(ask.get(a.id)!.turns.length, 1, 'in its place');
  assert.throws(() => ask.retry(a.id), /nothing to try again/);

  plan('claude-plan.json', { crash: true });
  const crash = await answer('This will crash', a.id);
  assert.equal(crash.turn.error, 'Claude Code stopped before it answered.');
  assert.match(crash.turn.errorDetail ?? '', /RuntimeError: the fake Claude Code crashed/);
  plan('claude-plan.json', { answer: 'Fine.', notes: false, steps: [] });
  await answer('And now?', a.id);
  assert.doesNotMatch(claudeLog().prompt, /This will crash|crashed/, 'the failed turn stays out of the history');
  assert.match(claudeLog().prompt, /Earlier question 1\nWho did I text most\?\n\n### Your answer\nGrace\./);

  settings.provider = 'codex';
  plan('codex-plan.json', { fail: 'unexpected status 401 Unauthorized: Your authentication token has expired. Please try signing in again.', reconnects: 2 });
  const b = await answer('Hello?');
  assert.equal(b.turn.error, 'Codex\'s sign-in has expired. Sign In opens ChatGPT\'s sign-in in your browser, to sign in again.');
  assert.deepEqual(b.events.filter((e) => e.t === 'notice').map((e) => (e as { text: string }).text), ['Reconnecting…', 'Reconnecting…'],
    'reconnecting, in plain words while it lasts');
  assert.match(b.turn.errorDetail ?? '', /401 Unauthorized/);
  assert.equal(b.turn.answer, '', '"Looking." on the way isn\'t an answer');
});

test('making sense of a download: text in, text out, with the agent and sign-in Ask uses, and no tools', async () => {
  settings.provider = 'claude-code';
  settings.models = {};
  plan('claude-plan.json', { answer: '{"service": "Wattpad", "items": []}', notes: false });
  assert.equal(await ask.complete('Write a mapping'), '{"service": "Wattpad", "items": []}');
  let ran = claudeLog();
  assert.equal(ran.prompt, 'Write a mapping');
  for (const f of ['--mcp-config', '--append-system-prompt', '--bare', '--thinking-display=summarized']) assert.ok(!ran.args.includes(f), `no ${f}`);
  assert.equal(ran.args[ran.args.indexOf('--tools') + 1], '');
  assert.ok(ran.args.includes('--no-session-persistence'));

  process.env.UMP_ASK_ANTHROPIC_KEY = 'sk-ant-test';
  settings.provider = 'anthropic';
  settings.models = { anthropic: 'claude-haiku-5-5' };
  await ask.complete('Write a mapping');
  ran = claudeLog();
  assert.equal(ran.args[0], '--bare', 'the key, not your claude.ai sign-in');
  assert.equal(ran.args[ran.args.indexOf('--model') + 1], 'claude-haiku-5-5');
  assert.deepEqual(ran.env, ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']);
  delete process.env.UMP_ASK_ANTHROPIC_KEY;

  settings.provider = 'local';
  settings.localServer = 'ollama';
  settings.localUrl = 'http://localhost:11434/v1';
  settings.models = { local: 'gpt-oss:20b' };
  plan('codex-plan.json', { answer: '{"items": []}', notes: false, steps: [] });
  assert.equal(await ask.complete('Write a mapping'), '{"items": []}');
  const cx = codexLog();
  assert.deepEqual(cx.args.slice(cx.args.indexOf('--oss'), cx.args.indexOf('--oss') + 3), ['--oss', '--local-provider', 'ollama'], 'the model on this Mac');
  assert.ok(!cx.args.some((x: string) => x.startsWith('developer_instructions=')), 'no instructions for the tools');
  assert.ok(cx.args.includes('default_permissions="ump_ask"'), 'its shell kept out of the home folder as in Ask');
  assert.ok(!fs.existsSync(path.join(cx.cwd, 'ask')));

  settings.provider = 'codex';
  plan('codex-plan.json', { fail: '401 Unauthorized: token expired' });
  await assert.rejects(ask.complete('Write a mapping'), (e: Error & { detail?: string }) =>
    e.message === 'Codex\'s sign-in has expired. Sign In opens ChatGPT\'s sign-in in your browser, to sign in again.' && /401/.test(e.detail ?? ''));
});

test('Query a Past You\'s rounds: to Claude Code a text block apiece, the same text; to Codex the text whole', async () => {
  const parts = ['THEM:\nare you free friday\nNow: 2026-11-18 12:00\n\nADA LOVELACE:', '\nFIND: Tasca\n\nTHEM:\n~ ts=2026-03-01 | text=Tasca at 7:30\nNow: 2026-11-18 12:01\n\nADA LOVELACE:'];
  const text = parts.join('');
  settings.provider = 'claude-code';
  settings.models = {};
  plan('claude-plan.json', { answer: 'friday works', notes: false });
  assert.equal(await ask.complete(text, 60_000, { system: 'You are Ada Lovelace.', parts }), 'friday works');
  let ran = claudeLog();
  assert.equal(ran.args[ran.args.indexOf('--input-format') + 1], 'stream-json');
  assert.deepEqual(ran.blocks, parts, 'a block apiece');
  assert.equal(ran.prompt, text, 'joined, the text');
  assert.equal(ran.args[ran.args.indexOf('--system-prompt') + 1], 'You are Ada Lovelace.');
  // Parts that aren't the text: the text whole, as before.
  await ask.complete(text, 60_000, { parts: ['something else'] });
  ran = claudeLog();
  assert.ok(!ran.args.includes('--input-format'));
  assert.equal(ran.blocks, null);
  assert.equal(ran.prompt, text);
  settings.provider = 'codex';
  plan('codex-plan.json', { answer: 'friday works', notes: false, steps: [] });
  assert.equal(await ask.complete(text, 60_000, { parts }), 'friday works');
  assert.equal(codexLog().prompt, text);
});

test('Query a Past You names its own AI (your model, Codex): it runs there, with its instructions, whichever AI does the rest', async () => {
  settings.provider = 'claude-code';
  for (const f of ['claude.json', 'codex.json']) fs.rmSync(path.join(root, f), { force: true });
  plan('codex-plan.json', { answer: 'see you then', notes: false, steps: [] });
  assert.equal(await ask.complete('THEM:\nsee you friday?\n\nADA LOVELACE:', 60_000, { system: 'You are Ada Lovelace.', as: { ...settings, provider: 'codex' } }), 'see you then');
  const ran = codexLog();
  assert.equal(ran.prompt, 'THEM:\nsee you friday?\n\nADA LOVELACE:');
  const file = ran.args.find((a: string) => a.startsWith('model_instructions_file='));
  assert.ok(file, 'its instructions in place of Codex\'s own');
  assert.ok(!fs.existsSync(path.join(root, 'claude.json')), 'Claude Code, the assistant, isn\'t run');
  assert.equal(settings.provider, 'claude-code', 'the assistant picked stays as it was');
});

test('a reply your model (Codex) is writing stops when asked, at once', async () => {
  settings.provider = 'claude-code';
  plan('codex-plan.json', { steps: [{ sleep: 30 }], answer: 'too late' });
  const stop = new AbortController();
  const t0 = Date.now();
  const going = ask.complete('THEM:\nyou there?\n\nADA LOVELACE:', 60_000, { system: 'You are Ada Lovelace.', as: { ...settings, provider: 'codex' }, signal: stop.signal });
  await new Promise((r) => setTimeout(r, 800));
  stop.abort();
  await assert.rejects(going, /Stopped/);
  assert.ok(Date.now() - t0 < 6_000, `stopped in ${Date.now() - t0} ms`);
});

test('many Codex messages at once (Train Your Own): the first alone, renewing the sign-in if it is due, then beside each other', async () => {
  settings.provider = 'claude-code';
  plan('codex-plan.json', { steps: [{ sleep: 2 }], answer: 'yes', notes: false });
  const inner = ask as unknown as { renewed: number; aMinute: number; codexRun(...a: unknown[]): Promise<void> };
  inner.aMinute = 6000;
  const real = inner.codexRun;
  let now = 0;
  const seen: number[] = []; // how many were under way as each started
  inner.codexRun = async function (...a) {
    seen.push(++now);
    try {
      await real.apply(this, a);
    } finally {
      now--;
    }
  };
  const send = (signal?: AbortSignal) => ask.complete('THEM:\nyou there?', 60_000, { system: 'You are Ada Lovelace.', as: { ...settings, provider: 'codex' }, together: true, signal });
  try {
    inner.renewed = 0;
    assert.deepEqual(await Promise.all([send(), send(), send(), send()]), ['yes', 'yes', 'yes', 'yes']);
    assert.deepEqual(seen, [1, 1, 2, 3]);
    // An answer you're waiting for isn't behind them.
    seen.length = 0;
    const many = [send(), send()];
    await new Promise((r) => setTimeout(r, 1000));
    const yours = ask.complete('THEM:\nand you?', 60_000, { system: 'You are Ada Lovelace.', as: { ...settings, provider: 'codex' } });
    assert.deepEqual(await Promise.all([...many, yours]), ['yes', 'yes', 'yes']);
    assert.deepEqual(seen, [1, 2, 3]);
    // One stopped says nothing about the sign-in; one that fails has the next go alone again.
    const stop = new AbortController();
    const stopped = send(stop.signal);
    setTimeout(() => stop.abort(), 300);
    await assert.rejects(stopped, /Stopped/);
    assert.ok(inner.renewed > 0);
    plan('codex-plan.json', { fail: '401 Unauthorized: token expired' });
    await assert.rejects(send());
    assert.equal(inner.renewed, 0);
  } finally {
    inner.codexRun = real;
  }
});

test('many at once: Codex turning them away for being too many has the next start further apart, and an answer you asked for goes first', async () => {
  settings.provider = 'claude-code';
  plan('codex-plan.json', { answer: 'yes', notes: false, steps: [] });
  const inner = ask as unknown as { renewed: number; aMinute: number; paced: number; nextStart: number; asked: number; answeredAt: number; codexRun(...a: unknown[]): Promise<void> };
  const real = inner.codexRun;
  const started: number[] = [];
  inner.codexRun = async function (...a) {
    started.push(Date.now());
    await real.apply(this, a);
  };
  const send = () => ask.complete('THEM:\nyou there?', 60_000, { system: 'You are Ada Lovelace.', as: { ...settings, provider: 'codex' }, together: true });
  const again = () => Object.assign(inner, { renewed: Date.now(), nextStart: 0, answeredAt: 0, paced: Date.now(), aMinute: 6000 });
  try {
    // One is turned away: Codex gets past that by itself, and a fifth fewer start in a minute, so 0.75 s apart.
    again();
    Object.assign(inner, { aMinute: 100, paced: Date.now() - 61_000 });
    plan('codex-plan.json', { answer: 'yes', notes: false, steps: [], reconnects: 1, says: 'exceeded retry limit, last status: 429 Too Many Requests' });
    assert.equal(await send(), 'yes');
    assert.equal(inner.aMinute, 80);
    assert.equal(await send(), 'yes');
    assert.equal(inner.aMinute, 80, 'one time, however many hear it');
    plan('codex-plan.json', { answer: 'yes', notes: false, steps: [] });
    started.length = 0;
    await Promise.all([send(), send(), send()]);
    for (const i of [1, 2]) assert.ok(started[i] - started[i - 1] > 600, `${started[i] - started[i - 1]} ms apart`);
    // A while without: one more a minute, up to what six at once can get through.
    Object.assign(inner, { aMinute: 20, nextStart: 0, paced: Date.now() - 3 * 60_000 });
    await send();
    assert.equal(inner.aMinute, 21);
    // One turned away in a training's first seconds is another app's doing: no reason to crawl from then on.
    Object.assign(inner, { aMinute: 18, nextStart: 0, paced: Date.now() - 61_000 });
    plan('codex-plan.json', { answer: 'yes', notes: false, steps: [], reconnects: 1, says: '429 Too Many Requests' });
    await send();
    assert.equal(inner.aMinute, 14);
    // One you're waiting for is under way: these wait until it's there.
    again();
    plan('codex-plan.json', { steps: [{ sleep: 1.5 }], answer: 'yes', notes: false });
    started.length = 0;
    let done = 0;
    const yours = ask.complete('THEM:\nand you?', 60_000, { system: 'You are Ada Lovelace.', as: { ...settings, provider: 'codex' } }).then(() => (done = Date.now()));
    await Promise.all([yours, send(), send()]);
    assert.equal(started.length, 3);
    assert.ok(started[1] >= done, 'after your answer');
  } finally {
    inner.codexRun = real;
    again();
  }
});

test('a key for an AI no longer offered is forgotten when the app starts; the others are kept, Tinker\'s too', () => {
  const dir = path.join(root, 'userData-old');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ask-keys.json'), JSON.stringify({ anthropic: 'a', openai: 'o', tinker: 't', retired: 'r' }), { mode: 0o600 });
  const old = new Ask({
    paths: resolvePaths({ HOME: path.join(root, 'home'), CORPUS_DIR: corpus, UMP_REPO: path.dirname(DESKTOP), UMP_PYTHON: PY }, DESKTOP),
    dir, settings: () => settings, name: () => 'Ada Lovelace', log: () => undefined, send: () => undefined,
    crypt: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
  });
  try {
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'ask-keys.json'), 'utf8')), { anthropic: 'a', openai: 'o', tinker: 't' });
    assert.equal((fs.statSync(path.join(dir, 'ask-keys.json')).mode & 0o777), 0o600);
  } finally {
    old.close();
  }
});

test('the local model\'s server: something answering at its address, checked on this Mac only', async () => {
  settings.provider = 'local';
  const srv = await fakeModelServer(['qwen3:8b']);
  try {
    settings.localUrl = `${srv.url}/v1`;
    let r = await ask.checkLocal(true);
    assert.equal(r.status.up, true);
    assert.equal(r.changed, true);
    assert.equal((await ask.checkLocal()).changed, false, 'kept a little while');
    settings.localUrl = 'http://127.0.0.1:9/v1';
    r = await ask.checkLocal();
    assert.equal(r.status.up, false, 'a new address is checked at once');
    assert.equal(ask.localStatus()?.url, 'http://127.0.0.1:9/v1');
    settings.localUrl = 'http://192.0.2.1:11434/v1';
    assert.equal((await ask.checkLocal(true)).status.up, null, 'not an address on this Mac: never asked');
  } finally {
    await srv.close();
  }
});

test('a local server\'s models: its own only, looked at again as they change', async () => {
  settings.provider = 'local';
  settings.models = {};
  const had = ['qwen3:8b', 'gpt-oss:20b'];
  const srv = await fakeModelServer(had);
  settings.localUrl = `${srv.url}/v1`;
  try {
    assert.deepEqual((await ask.checkLocal(true)).status.models, ['qwen3:8b', 'gpt-oss:20b']);
    assert.equal((await ask.checkLocal(true)).changed, false);
    had.push('llama:8b');
    assert.equal((await ask.checkLocal(true)).changed, true, 'one downloaded since: the menu hears of it');
  } finally {
    await srv.close();
  }
  assert.equal(ask.model(settings), '', 'none picked: nothing to run (and Ask says so)');
});

test('the models Codex lists: GPT-6.2 Sol first, whatever your Codex is set to; without it, your Codex\'s own', () => {
  const home = path.join(root, 'codex-home');
  const lists = (slugs: string[], config = '') => {
    fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(home, '.codex/models_cache.json'), JSON.stringify({ models: [...slugs.map((slug) => ({ slug, visibility: 'list' })), { slug: 'gpt-hidden', visibility: 'hide' }] }));
    fs.writeFileSync(path.join(home, '.codex/config.toml'), config);
    return codexModels(home);
  };
  assert.deepEqual(codexModels(home), GPT_MODELS, 'none saved yet: the built-in ones');
  assert.equal(GPT_MODELS[0], 'gpt-6.2-sol');
  assert.deepEqual(lists(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'], 'model = "gpt-6.3-astra"\n'), ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna']);
  assert.deepEqual(lists(['gpt-6.3-astra', 'gpt-6.2-sol'], 'model = "gpt-mine"\n'), ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-mine'], 'one of yours is offered too');
  assert.deepEqual(lists(['gpt-6-sol', 'gpt-6-luna'], 'model = "gpt-6-luna"\n'), ['gpt-6-luna', 'gpt-6-sol'], 'an older Codex: what it is set to');
  assert.deepEqual(lists(['gpt-6-sol', 'gpt-6-luna']), ['default', 'gpt-6-sol', 'gpt-6-luna'], 'or whichever it chooses');
});

test('with none picked Codex runs GPT-6.2 Sol, with your account or a key; one picked runs instead', async () => {
  process.env.UMP_ASK_OPENAI_KEY = 'sk-made-up';
  plan('codex-plan.json', { answer: 'ok', notes: false, steps: [] });
  const ran = async (provider: 'codex' | 'openai', models: AskSettings['models']) => {
    await ask.complete('Hello', 60_000, { as: { ...settings, provider, models } });
    const { args } = codexLog();
    return args.includes('--model') ? args[args.indexOf('--model') + 1] : null;
  };
  try {
    assert.equal(await ran('codex', {}), 'gpt-6.2-sol');
    assert.equal(await ran('openai', { codex: 'gpt-6-luna' }), 'gpt-6.2-sol', 'a pick is for the one it was made with');
    assert.equal(await ran('codex', { codex: 'gpt-6.3-astra' }), 'gpt-6.3-astra');
    assert.equal(await ran('codex', { codex: 'default' }), null, 'whichever Codex chooses');
  } finally {
    delete process.env.UMP_ASK_OPENAI_KEY;
  }
});

test('any of them writes as you, on its own model, and leaves your assistant as it is', async () => {
  Object.assign(process.env, { UMP_ASK_OPENAI_KEY: 'sk-made-up', UMP_ASK_ANTHROPIC_KEY: 'sk-ant-made-up' });
  Object.assign(settings, { provider: 'codex', models: { codex: 'gpt-6.3-astra' } });
  try {
    for (const [provider, model] of [['claude-code', 'claude-opus-5-6'], ['anthropic', 'claude-haiku-5-5'], ['codex', 'gpt-6-luna'], ['openai', 'gpt-6.1-terra']] as const) {
      const claude = provider === 'claude-code' || provider === 'anthropic';
      for (const f of ['claude.json', 'codex.json']) fs.rmSync(path.join(root, f), { force: true });
      plan(claude ? 'claude-plan.json' : 'codex-plan.json', { answer: `from ${provider}`, notes: false, steps: [] });
      const as = yourSettings({ ...settings, yours: provider, yourModels: { [provider]: model } });
      assert.equal(await ask.complete('THEM:\nhey\n\nADA LOVELACE:', 60_000, { system: 'You are Ada Lovelace.', as }), `from ${provider}`);
      assert.ok(!fs.existsSync(path.join(root, claude ? 'codex.json' : 'claude.json')), `${provider}: the other isn't run`);
      const { args } = claude ? claudeLog() : codexLog();
      assert.equal(args[args.indexOf('--model') + 1], model);
    }
    assert.deepEqual([settings.provider, settings.models], ['codex', { codex: 'gpt-6.3-astra' }]);
  } finally {
    delete process.env.UMP_ASK_OPENAI_KEY;
    delete process.env.UMP_ASK_ANTHROPIC_KEY;
  }
});

test('conversations are listed newest first and can be removed; keys are kept encrypted', () => {
  const list = ask.list();
  assert.ok(list.length >= 5);
  assert.ok(list.every((c, i) => i === 0 || list[i - 1].updatedAt >= c.updatedAt));
  ask.remove(list[0].id);
  assert.equal(ask.get(list[0].id), null);
  assert.equal(ask.list().length, list.length - 1);
  delete process.env.UMP_ASK_OPENAI_KEY;
  assert.equal(ask.hasKey('openai'), false);
  ask.setKey('openai', ' sk-real ');
  assert.equal(ask.hasKey('openai'), true);
  const raw = fs.readFileSync(path.join(root, 'userData', 'ask-keys.json'), 'utf8');
  assert.doesNotMatch(raw, /sk-real/);
  assert.equal((fs.statSync(path.join(root, 'userData', 'ask-keys.json')).mode & 0o777), 0o600);
  ask.setKey('openai', null);
  assert.equal(ask.hasKey('openai'), false);
});
