import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentProfile, codexPermissions } from '../../src/main/ask.ts';
import { resolvePaths } from '../../src/main/paths.ts';
import { addEvent, agentNeed, type AgentState, answerOf, type AskEvent, type AskTurn, DEFAULT_ASK, explainError, followupPrompt, isLocalAddress, maybeNotYours, modelLabel,
  needText, NO_LIBRARY, PROVIDERS, RECHECK_DAYS, recommendedProvider, RETENTION, retentionDetail, retentionOk, titleOf } from '../../src/shared/ask.ts';
import { blocks, type Embed, embedKey, embedOf, embedWords, partialEmbed } from '../../src/shared/markdown.ts';

const turn = (question: string, answer: string): AskTurn => ({ question, answer, provider: 'anthropic', model: 'm', startedAt: '', events: [] });

test('setup suggests an existing sign-in, preserves configured alternatives, and handles missing agents', () => {
  const v: AgentState = { settings: { ...DEFAULT_ASK }, installed: { 'claude-code': true, codex: true }, keys: { anthropic: false, openai: false },
    signIn: { 'claude-code': { state: 'out', at: '' }, codex: { state: 'in', how: 'ChatGPT', at: '' } } };
  assert.equal(recommendedProvider(v), 'codex');
  assert.equal(v.settings.provider, 'claude-code', 'a suggestion does not change saved settings');
  v.settings.providerChosen = true;
  assert.equal(recommendedProvider(v), 'claude-code', 'an explicit choice of the default also survives');
  delete v.settings.providerChosen;
  v.signIn!['claude-code'] = { state: 'in', how: 'claude.ai', at: '' };
  assert.equal(recommendedProvider(v), 'claude-code');
  v.settings.provider = 'local';
  assert.equal(recommendedProvider(v), 'local', 'keep an explicit alternative even if it needs attention');
  v.settings.provider = 'claude-code';
  v.signIn = {};
  v.keys.openai = true;
  assert.equal(recommendedProvider(v), 'openai', 'a saved key beats an unverified account');
  v.installed = { 'claude-code': false, codex: false };
  assert.equal(recommendedProvider(v), 'claude-code', 'no available agent: offer setup without claiming one is ready');
});

test('every provider runs Claude Code or Codex; every cloud one says what it keeps and links to the setting', () => {
  assert.deepEqual(PROVIDERS.map((p) => `${p.id}:${p.harness}`), ['codex:codex', 'openai:codex', 'claude-code:claude-code', 'anthropic:claude-code', 'local:codex']);
  for (const p of PROVIDERS) {
    if (!p.cloud) {
      assert.equal(RETENTION[p.id], undefined);
      continue;
    }
    const r = RETENTION[p.id]!;
    assert.ok(r.short && r.done && r.confirm && r.detail.length >= 2, p.id);
    assert.match(r.link.url, /^https:\/\//);
    assert.ok(r.detail.some((d) => /photos/.test(d)), `${p.id} mentions photos`);
  }
});

test('a cloud provider needs its settings confirmed, again after a while', () => {
  const now = new Date('2026-10-12T12:00:00Z');
  const s = { ...DEFAULT_ASK, retention: {} as Record<string, string> };
  assert.equal(retentionOk(s, 'local', now), true);
  assert.equal(retentionOk(s, 'claude-code', now), false);
  s.retention['claude-code'] = '2026-10-01T00:00:00Z';
  assert.equal(retentionOk(s, 'claude-code', now), true);
  assert.equal(retentionOk(s, 'codex', now), false);
  s.retention['claude-code'] = new Date(now.getTime() - (RECHECK_DAYS + 1) * 86_400_000).toISOString();
  assert.equal(retentionOk(s, 'claude-code', now), false);
  s.retention.anthropic = 'not a date';
  assert.equal(retentionOk(s, 'anthropic', now), false);
});

test('follow-ups carry the earlier questions and answers, newest kept when long', () => {
  assert.equal(followupPrompt('Q', []), 'Q');
  const p = followupPrompt('And in May?', [turn('Photos in April?', '120.'), turn('unanswered', '')]);
  assert.match(p, /Earlier question 1\nPhotos in April\?\n\n### Your answer\n120\./);
  assert.doesNotMatch(p, /unanswered/);
  assert.match(p, /Question: And in May\?$/);
  const long = followupPrompt('Q', [turn('old', 'x'.repeat(500)), turn('new', 'y'.repeat(500))], 700);
  assert.doesNotMatch(long, /\nold\n/);
  assert.match(long, /\nnew\n/);
});

test('a failed or stopped turn isn\'t sent back as an answer', () => {
  const failed = { ...turn('Who did I text most?', 'Invalid API key · Please run /login'), error: 'Claude Code isn\'t signed in.' };
  const stopped = { ...turn('Tell me everything', 'Half an answer'), stopped: true };
  assert.equal(followupPrompt('Again?', [failed, stopped]), 'Again?', 'no earlier answers to bring');
  const p = followupPrompt('And May?', [turn('April?', '120.'), failed]);
  assert.match(p, /April\?\n\n### Your answer\n120\./);
  assert.doesNotMatch(p, /Invalid API key|Who did I text most/);
});

test('what the chosen agent still needs: the agent, its key, a local server that answers, on this Mac', () => {
  const v = (patch: Partial<AgentState> = {}, settings: Partial<AgentState['settings']> = {}): AgentState => ({
    settings: { ...DEFAULT_ASK, ...settings }, installed: { 'claude-code': true, codex: true }, keys: { anthropic: false, openai: false }, ...patch });
  assert.equal(agentNeed(v()), null, 'Claude Code with your account');
  assert.deepEqual(agentNeed(v({ installed: { 'claude-code': false, codex: true } })), { kind: 'install', harness: 'claude-code' });
  assert.deepEqual(agentNeed(v({}, { provider: 'anthropic' })), { kind: 'key', key: 'anthropic' });
  assert.equal(agentNeed(v({ keys: { anthropic: true, openai: false } }, { provider: 'anthropic' })), null);
  assert.deepEqual(agentNeed(v({ installed: { 'claude-code': true, codex: false } }, { provider: 'openai' })), { kind: 'install', harness: 'codex' }, 'the agent before its key');
  const url = 'http://localhost:11434/v1';
  assert.equal(agentNeed(v({}, { provider: 'local' })), null, 'not checked yet: not held up');
  assert.equal(agentNeed(v({ local: { url, up: true, at: '' } }, { provider: 'local' })), null);
  const down = agentNeed(v({ local: { url, up: false, at: '' } }, { provider: 'local' }))!;
  assert.deepEqual(down, { kind: 'local', url, server: 'ollama' });
  assert.equal(needText(down), 'Ollama isn\'t running. Open it, then try again.');
  assert.equal(agentNeed(v({ local: { url: 'http://localhost:1234/v1', up: false, at: '' } }, { provider: 'local' })), null, 'a check of another address');
  assert.equal(agentNeed(v({}, { provider: 'local', localUrl: 'http://192.168.1.5:11434/v1' }))?.kind, 'local-address');
  assert.equal(needText({ kind: 'key', key: 'openai' }), 'Codex needs your OpenAI API key to answer.');
  for (const u of ['http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'http://[::1]:8080']) assert.ok(isLocalAddress(u), u);
  for (const u of ['http://example.com/v1', 'http://localhost.example.com', 'file:///etc', 'not a url', 'http://10.0.0.2:11434']) assert.ok(!isLocalAddress(u), u);
});

test('agents\' errors in plain words, with the way forward', () => {
  const login = explainError('claude-code', 'Invalid API key · Please run /login\nClaude Code stopped (exit 1)');
  assert.deepEqual(login, { text: 'Claude Code isn\'t signed in. Sign In opens claude.ai\'s sign-in in your browser.', fix: 'sign-in' });
  assert.deepEqual(explainError('anthropic', 'Invalid API key · Please run /login'), { text: 'Anthropic didn\'t accept the key. Check it under AI Settings.', fix: 'key' });
  // A model on this Mac: no tools, a server too old for Codex, a conversation that doesn't fit; and the app's own words.
  const onMac = { localServer: 'ollama' as const, model: 'llama3.2' };
  assert.deepEqual(explainError('local', 'registry.ollama.ai/library/llama3.2 does not support tools', onMac),
    { text: 'That model can\'t read your library. Pick another, like gpt-oss, in AI Settings.', fix: 'model' });
  assert.deepEqual(explainError('local', 'Ollama 0.3.1 is too old. Codex requires Ollama 0.6 or newer', onMac), { text: 'Update Ollama, then try again.', fix: 'local' });
  assert.equal(explainError('local', 'unexpected status 404 Not Found: POST /v1/responses', onMac).fix, 'local');
  assert.equal(explainError('local', 'the input exceeds the context length (4096)', onMac).text, 'Set Ollama\'s context length to 64k or more in its settings, then try again.');
  assert.deepEqual(explainError('local', 'Pick one of the models your local server has first, in AI Settings.'), { text: 'Pick one of the models your local server has first, in AI Settings.', fix: 'model' });
  assert.deepEqual(explainError('claude-code', `${NO_LIBRARY}\nClaude Code stopped (exit 1)`), { text: NO_LIBRARY }, 'its own words, and nothing under them');
  const codex = explainError('codex', 'unexpected status 401 Unauthorized: Your authentication token has expired. Please try signing in again.');
  assert.deepEqual(codex, { text: 'Codex\'s sign-in has expired. Sign In opens ChatGPT\'s sign-in in your browser, to sign in again.', fix: 'sign-in' });
  assert.equal(explainError('openai', '401 Unauthorized: Incorrect API key provided').text, 'OpenAI didn\'t accept the key. Check it under AI Settings.');
  const local = explainError('local', 'error sending request for url (http://localhost:1234/v1/responses): Connection refused (os error 61)',
    { localUrl: 'http://localhost:1234/v1', localServer: 'lmstudio' });
  assert.deepEqual(local, { text: 'LM Studio isn\'t running. Open it, then try again.', fix: 'local' });
  assert.deepEqual(explainError('anthropic', 'API Error: 404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-sonet-5"}}', { model: 'claude-sonet-5' }),
    { text: 'Anthropic doesn\'t have a model called “claude-sonet-5”. Pick another under AI Settings.', fix: 'model' });
  assert.deepEqual(explainError('anthropic', 'Add your Anthropic API key first.'), { text: 'Add your Anthropic API key first.', fix: 'key' });
  assert.equal(explainError('claude-code', 'Traceback (most recent call last):\n  File "x.py"\njson.decoder.JSONDecodeError: Expecting value').text,
    'Claude Code stopped before it answered.', 'a crash: the traceback only under Details');
  assert.equal(explainError('codex', 'stream error: 429 Too Many Requests').text, 'OpenAI is busy right now. Try again in a minute.');
  // Too many at once passes in a minute; a plan's limit doesn't, nor an account's with a key, which has its own way on.
  assert.equal(explainError('openai', 'Rate limit reached for gpt-6.2-sol on tokens per min (TPM)').text, 'OpenAI is busy right now. Try again in a minute.');
  assert.match(explainError('claude-code', 'Claude usage limit reached. Your limit will reset at 5pm').text, /^You've reached your claude\.ai usage limit for now\./);
  assert.match(explainError('codex', 'You\'ve hit your usage limit. Upgrade to Pro (429)').text, /^You've reached your ChatGPT usage limit for now\./);
  assert.match(explainError('openai', '429 You have reached your usage limit').text, /^Your OpenAI account has reached its usage limit\. Raise it in its console/);
});

test('what a company is sent, said for what it\'s for: Ask, your model, or its training', () => {
  for (const r of Object.values(RETENTION)) {
    if (!r) continue;
    assert.deepEqual(retentionDetail(r), r.detail);
    const [you, training] = [retentionDetail(r, 'you'), retentionDetail(r, 'training')];
    assert.match(you[0], /^What you text a past you/);
    assert.match(training[0], /^The conversations your examples are written from/);
    for (const d of [...you, ...training]) assert.doesNotMatch(d, /^Questions|Do It for Me/);
    assert.deepEqual(you.slice(1), r.detail.slice(1).map((d) => d.replace(/, as do the pages Claude works on in your browser for Do It for Me/, '')));
  }
});

test('streamed text (Claude Code) joins up; whole messages (Codex) stay apart; the answer is what follows the last lookup', () => {
  const t: Pick<AskTurn, 'provider' | 'events'> = { provider: 'anthropic', events: [] };
  addEvent(t, { t: 'text', text: 'Let me ' });
  addEvent(t, { t: 'text', text: 'look.' });
  addEvent(t, { t: 'tool', id: '1', name: 'sql', input: {} });
  addEvent(t, { t: 'tool_result', id: '1', text: 'x', error: false });
  addEvent(t, { t: 'text', text: 'It was ' });
  addEvent(t, { t: 'text', text: 'Tuesday.' });
  assert.equal(t.events.length, 4);
  assert.equal(answerOf(t.events), 'It was Tuesday.');
  const c: Pick<AskTurn, 'provider' | 'events'> = { provider: 'local', events: [] };
  addEvent(c, { t: 'text', text: 'One.' });
  addEvent(c, { t: 'text', text: 'Two.' });
  assert.equal(c.events.length, 2);
  assert.equal(answerOf(c.events), 'One.\n\nTwo.');
});

// Whether each turn's answer is said to maybe not be from your data, the question and answer given, and whether it looked.
const doubts = (...turns: [q: string, a: string, looked?: boolean | AskEvent[]][]) => {
  const all = turns.map(([q, a, looked]): AskTurn => ({ ...turn(q, a), events: Array.isArray(looked) ? looked
    : looked ? [{ t: 'tool', id: '1', name: 'sql', input: {} }, { t: 'tool_result', id: '1', text: 'x', error: false }] : [] }));
  return all.map((_, i) => maybeNotYours(all, i));
};
test('an answer nothing was looked up for may not be from your data; what needs no lookup isn\'t doubted', () => {
  assert.deepEqual(doubts(['Who did I text most?', 'You texted Grace the most.']), [true]);
  assert.deepEqual(doubts(['Who did I text most?', 'Grace.']), [true]);
  assert.deepEqual(doubts(['Best month for running?', 'You ran most in May.']), [true], 'about you, though the question doesn\'t say so');
  assert.deepEqual(doubts(['Who did I text most?', 'Grace, 412 times.', true]), [false], 'it looked');
  // Follow-ups rest on what was looked up before them; ones before that don't.
  assert.deepEqual(doubts(['Who did I text most?', 'Grace.', true], ['Say it shorter', 'You texted Grace.'], ['And my second?', 'Alan.']), [false, false, false]);
  assert.deepEqual(doubts(['Who did I text most?', 'Grace.'], ['And my second?', 'Alan.', true]), [true, false]);
  // A lookup that failed, or that never came back, is none; nor is Codex's own shell.
  assert.deepEqual(doubts(['Who did I text most?', 'Grace.', [{ t: 'tool', id: '1', name: 'sql', input: {} }, { t: 'tool_result', id: '1', text: 'no such table', error: true }]]), [true]);
  assert.deepEqual(doubts(['Who did I text most?', 'Grace.', [{ t: 'tool', id: '1', name: 'sql', input: {} }]]), [true]);
  assert.deepEqual(doubts(['Who did I text most?', 'Grace.', [{ t: 'tool', id: '1', name: 'shell', input: {} }, { t: 'tool_result', id: '1', text: 'x', error: false }]]), [true]);
  // Small talk, about the assistant itself, a question back, an offer, and what has nothing to do with you.
  for (const [q, a] of [['hi', 'Hi! What would you like to know about your library?'], ['Thank you so much!', 'You\'re welcome.'], ['What can you do?', 'I look things up in your library.'],
    ['Who are you?', 'I\'m your assistant.'], ['What did we do that day?', 'Which day do you mean?'], ['Can you help me?', 'Happy to help. Let me know what you\'re looking for.'],
    ['Tell me a joke', 'A horse walks into a bar.'], ['What is the capital of France?', 'Paris.']]) assert.deepEqual(doubts([q, a]), [false], q);
  // Nothing to doubt: it failed, was stopped, or has no answer yet.
  const t = turn('Who did I text most?', 'Grace.');
  assert.deepEqual([maybeNotYours([{ ...t, error: 'x' }], 0), maybeNotYours([{ ...t, stopped: true }], 0), maybeNotYours([{ ...t, answer: '' }], 0), maybeNotYours([], 0)], [false, false, false, false]);
});

test('thinking joins up as it streams, keeps its time, and is never the answer nor sent back', () => {
  const t: AskTurn = { ...turn('How many events?', ''), events: [] };
  addEvent(t, { t: 'thinking', text: '', seconds: 0.5 }); // its start, before any words
  addEvent(t, { t: 'thinking', text: 'Counting the ', seconds: 1 });
  addEvent(t, { t: 'thinking', text: 'events.', seconds: 2.5 });
  addEvent(t, { t: 'tool', id: '1', name: 'sql', input: {} });
  addEvent(t, { t: 'tool_result', id: '1', text: '2', error: false });
  addEvent(t, { t: 'tool', id: '2', name: 'search', input: {} });
  addEvent(t, { t: 'tool_result', id: '2', text: 'x', error: false });
  addEvent(t, { t: 'thinking', text: 'Two of them.', seconds: 1 });
  addEvent(t, { t: 'text', text: 'Two events.' });
  assert.deepEqual(t.events.map((e) => e.t), ['thinking', 'tool', 'tool_result', 'tool', 'tool_result', 'thinking', 'text']);
  assert.deepEqual(t.events[0], { t: 'thinking', text: 'Counting the events.', seconds: 2.5 });
  assert.equal(answerOf(t.events), 'Two events.');
  t.answer = 'Two events.';
  assert.doesNotMatch(followupPrompt('And next week?', [t]), /Counting|Two of them/);

  // Codex's come whole, and stay apart.
  const c: Pick<AskTurn, 'provider' | 'events'> = { provider: 'codex', events: [] };
  addEvent(c, { t: 'thinking', text: '**Planning**\n\nLooking at texts.' });
  addEvent(c, { t: 'thinking', text: '**Counting**' });
  assert.equal(c.events.length, 2);
});

test('models\' names, and a conversation\'s title', () => {
  assert.equal(modelLabel('claude-sonnet-5-5'), 'Sonnet 5.5');
  assert.equal(modelLabel('claude-opus-5'), 'Opus 5');
  assert.equal(modelLabel('claude-haiku-4-5-20251001'), 'Haiku 4.5');
  assert.equal(modelLabel('thinkingmachines/Inkling-2-Small'), 'Inkling 2 Small · Thinking Machines');
  assert.equal(modelLabel('moonshotai/Kimi-K3.1-Pro:peft:262144'), 'Kimi K3.1 Pro · Moonshot');
  assert.equal(modelLabel('nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16:peft:262144'), 'Nemotron 3 Ultra 550B A55B · NVIDIA');
  assert.equal(modelLabel('acme/Thing-1'), 'acme/Thing-1', 'one it doesn\'t know: as typed');
  assert.equal(modelLabel('gpt-6'), 'GPT-6');
  assert.equal(modelLabel('gpt-6.2-sol'), 'GPT-6.2 Sol');
  assert.equal(modelLabel('gpt-oss:20b'), 'gpt-oss:20b', 'a local one: as its server calls it');
  assert.equal(modelLabel('default'), 'Default model');
  assert.equal(titleOf('  short  question '), 'short question');
  assert.ok(titleOf('word '.repeat(30)).length <= 60);
});

test('markdown blocks', () => {
  const b = blocks('# Title\nSome **bold** text\nnext line\n\n- one\n- two\n  more\n1. first\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\ncode\n```\n> quoted');
  assert.deepEqual(b.map((x) => x.t), ['h', 'p', 'ul', 'ol', 'table', 'code', 'quote']);
  assert.deepEqual(b[1].lines, ['Some **bold** text', 'next line']);
  assert.deepEqual(b[2].lines, ['- one', '- two', '  more']);
  assert.deepEqual(b[4].lines, ['| a | b |', '| 1 | 2 |']);
  assert.deepEqual(b[5].lines, ['code']);
  assert.deepEqual(blocks('| not a table |\nplain'), [{ t: 'p', lines: ['| not a table |', 'plain'] }]);
});

test('conversations and photos an answer shows, on lines of their own', () => {
  assert.deepEqual(embedOf('[[chat:1234]]'), { kind: 'chat', from: 1234, to: null });
  assert.deepEqual(embedOf('  [[ chat: 12 - 18 ]] '), { kind: 'chat', from: 12, to: 18 });
  assert.deepEqual(embedOf('[[photos:5, 6,5,7]]'), { kind: 'photos', ids: [5, 6, 7] });
  assert.deepEqual(embedOf('[[photo:9]]'), { kind: 'photos', ids: [9] });
  assert.equal((embedOf('[[photos:1,2,3,4,5,6,7,8]]') as { ids: number[] }).ids.length, 6, 'six at most');
  assert.equal(embedOf('[[chat:abc]]'), null);
  assert.equal(embedOf('see [[chat:12]] here'), null, 'not mid-sentence');
  assert.equal(embedKey(embedOf('[[chat:12-18]]')!), 'chat:12-18');
  const b = blocks('The night you moved:\n[[chat:40-44]]\nAnd the beach:\n\n[[photos:7,8]]');
  assert.deepEqual(b.map((x) => x.t), ['p', 'embed', 'p', 'embed']);
  assert.deepEqual(b[0].lines, ['The night you moved:'], 'an embed ends the paragraph before it');
  assert.deepEqual(b[3].embed, { kind: 'photos', ids: [7, 8] });
  for (const s of ['[[', '[[ch', '[[chat:12', '[[chat:12-1', '[[photos:3,4]']) assert.ok(partialEmbed(s), s);
  for (const s of ['[[chat:12]] done', 'plain text', '[[chat:12]]x']) assert.ok(!partialEmbed(s), s);
});

test('the rest an answer shows: maps, days, charts, people, emails, songs, trips, calendars, what they know', () => {
  const cases: [string, Embed | null, string | null][] = [
    ['[[map:3, 4,3]]', { kind: 'map', ids: [3, 4], span: null }, 'map:3,4'],
    ['[[map:2024-03-05..2024-03-01]]', { kind: 'map', ids: [], span: { from: '2024-03-01', to: '2024-03-05' } }, 'map:2024-03-01..2024-03-05'],
    ['[[places:2024-03-01 to 2024-03-01]]', { kind: 'map', ids: [], span: { from: '2024-03-01', to: '2024-03-01' } }, 'map:2024-03-01'],
    ['[[day:2025-06-01]]', { kind: 'day', date: '2025-06-01' }, 'day:2025-06-01'],
    ['[[trend:Messages]]', { kind: 'trend', what: 'messages', filter: null, years: null }, 'trend:messages'],
    ['[[trend:messages:Maya Chen:2024-2023]]', { kind: 'trend', what: 'messages', filter: 'Maya Chen', years: ['2023', '2024'] }, 'trend:messages:Maya Chen:2023-2024'],
    ['[[chart:visits:https://reddit.com:2025]]', { kind: 'trend', what: 'visits', filter: 'https://reddit.com', years: ['2025', '2025'] }, 'trend:visits:https://reddit.com:2025'],
    ['[[person: Grace   Hopper ]]', { kind: 'person', name: 'Grace Hopper' }, 'person:Grace Hopper'],
    ['[[email:812]]', { kind: 'email', ids: [812] }, 'email:812'],
    ['[[email:812,813]]', { kind: 'email', ids: [812] }, 'email:812'],
    ['[[podcasts:5,6]]', { kind: 'songs', ids: [5, 6] }, 'songs:5,6'],
    ['[[trip:2025-03-21]]', { kind: 'trip', date: '2025-03-21' }, 'trip:2025-03-21'],
    ['[[agenda:2025-03-10..2025-03-14]]', { kind: 'agenda', ids: [], span: { from: '2025-03-10', to: '2025-03-14' } }, 'agenda:2025-03-10..2025-03-14'],
    ['[[events:40,41]]', { kind: 'agenda', ids: [40, 41], span: null }, 'agenda:40,41'],
    ['[[they-know:Facebook]]', { kind: 'they-know', service: 'Facebook' }, 'they-know:Facebook'],
    ['[[they-know]]', { kind: 'they-know', service: null }, 'they-know:'],
    // Not one: no such day, no rowids, an unknown kind, no spec, mid-sentence.
    ['[[day:2025-02-30]]', null, null], ['[[day:yesterday]]', null, null], ['[[map:near home]]', null, null], ['[[email:]]', null, null],
    ['[[trend:]]', null, null], ['[[trend:12]]', null, null], ['[[person:]]', null, null], ['[[weather:today]]', null, null],
    ['see [[day:2025-06-01]] here', null, null],
  ];
  for (const [line, want, key] of cases) {
    const e = embedOf(line);
    assert.deepEqual(e, want, line);
    if (key) assert.equal(embedKey(e!), key, line);
  }
  assert.equal((embedOf(`[[map:${Array.from({ length: 300 }, (_, i) => i + 1).join(',')}]]`) as { ids: number[] }).ids.length, 200, '200 at most on a map');
  assert.equal((embedOf('[[songs:1,2,3,4,5,6,7,8,9,10,11,12]]') as { ids: number[] }).ids.length, 10, 'ten songs at most');
  // Mid-sentence: a citation of its first record, or just words.
  assert.deepEqual(embedWords(embedOf('[[email:9]]')!), { rowid: 9, words: 'the email' });
  assert.deepEqual(embedWords(embedOf('[[songs:4]]')!), { rowid: 4, words: 'the song' });
  assert.deepEqual(embedWords(embedOf('[[person:Grace Hopper]]')!), { rowid: null, words: 'Grace Hopper' });
  assert.equal(embedWords(embedOf('[[day:2025-06-01]]')!).rowid, null);
  // In a paragraph, each on its own line, as its own block; and nothing of one shows while it's still being written.
  const b = blocks('Where you were:\n[[map:2025-03-19..2025-03-23]]\nAnd how often you texted her:\n[[trend:messages:Grace Hopper]]');
  assert.deepEqual(b.map((x) => x.t), ['p', 'embed', 'p', 'embed']);
  for (const s of ['[[ma', '[[map:2025-03', '[[trend:messages:Grace Hop', '[[they-know', '[[person:Grace Hopper]']) assert.ok(partialEmbed(s), s);
  for (const s of ['[[day:2025-06-01]] and more', '[[person:Grace]]x']) assert.ok(!partialEmbed(s), s);
});

test('the agents are kept away from the corpus and the app data', () => {
  const p = resolvePaths({ HOME: '/Users/x', UMP_REPO: '/Users/x/repo', UMP_PYTHON: '/usr/local/bin/python3' }, '/Users/x/repo/desktop');
  const prof = agentProfile(p, '/Users/x/Library/Application Support/Homecoming', '/tmp/run');
  assert.match(prof, /\(deny file-read\* .*\(subpath "\/Users\/x\/repo\/corpus"\)/);
  assert.match(prof, /\(subpath "\/Users\/x\/Library\/Application Support\/Homecoming"\)/);
  assert.ok(prof.indexOf('deny file-read*') < prof.indexOf('(allow file-read* file-write*'), 'the run folder is reopened after');
  const c = codexPermissions(p, '/Users/x/repo/desktop/py/ask_tools.py');
  assert.deepEqual(c.slice(0, 4), ['-c', 'default_permissions="ump_ask"', '-c', 'permissions.ump_ask.extends=":workspace"']);
  const table = c[5];
  assert.match(table, /^permissions\.ump_ask\.filesystem=\{/);
  assert.match(table, /"\/Users\/x"="deny"/);
  assert.match(table, /"\/Users\/x\/repo\/corpus"="deny"/);
  assert.match(table, /"\/Users\/x\/repo\/desktop\/py"="read"/);
  assert.match(table, /"\/Users\/x\/repo\/connectors"="read"/);
});
