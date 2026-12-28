// The Ask assistant, shared by the main process and the window: who can answer, what they're told about keeping
// your data, and the conversation as it's shown and saved.

export type AskProvider = 'claude-code' | 'codex' | 'anthropic' | 'openai' | 'local';
export type KeyKind = 'anthropic' | 'openai' | 'tinker'; // the API keys the app keeps; tinker: to train your own model (shared/training.ts)

// Every provider runs one of two agent harnesses, the Claude Code or Codex CLI on this Mac, signed in a different way.
export interface ProviderInfo {
  id: AskProvider;
  harness: 'claude-code' | 'codex';
  name: string; // who does the work
  auth: string; // how it's signed in (for a model on this Mac, what runs it), as a row title
  cloud: boolean; // the data leaves this Mac
  needsKey?: KeyKind;
  models: string[]; // offered in its menu, the default first (a local server's own are in LocalStatus)
}

const CLAUDE_MODELS = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
// Codex's, as it listed them on 2026-12-21: for a Mac whose Codex hasn't saved a list of its own yet (main/ask.ts codexModels).
export const GPT_MODELS = ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-luna'];
// In the order their menus list them. What's picked for a new library isn't the first: recommendedProvider, below.
export const PROVIDERS: ProviderInfo[] = [
  { id: 'codex', harness: 'codex', name: 'Codex', auth: 'Your ChatGPT account', cloud: true, models: GPT_MODELS },
  { id: 'openai', harness: 'codex', name: 'Codex', auth: 'An OpenAI API key', cloud: true, needsKey: 'openai', models: GPT_MODELS },
  { id: 'claude-code', harness: 'claude-code', name: 'Claude Code', auth: 'Your claude.ai account', cloud: true, models: CLAUDE_MODELS },
  { id: 'anthropic', harness: 'claude-code', name: 'Claude Code', auth: 'An Anthropic API key', cloud: true, needsKey: 'anthropic', models: CLAUDE_MODELS },
  // Codex only as the harness (the free CLI that runs the lookups): the model is the one on this Mac, no OpenAI account.
  { id: 'local', harness: 'codex', name: 'A model on this Mac', auth: 'Ollama or LM Studio', cloud: false, models: [] },
];
export const PROVIDER = Object.fromEntries(PROVIDERS.map((p) => [p.id, p])) as Record<AskProvider, ProviderInfo>;
// Your model, the model of you that replies in Query a Past You, runs on any of these too, picked on its own in AI Settings
// (AskSettings.yours), whichever does the rest of the work (your assistant). This one until another is.
export const YOUR_MODEL: AskProvider = 'codex';
// Who writes what your own trained model learns from, and what it's checked beside (Train Your Own), whatever's picked.
export const TEACHER: AskProvider = 'codex';
// One of them in a sentence, as who writes: "Codex", "Claude Code", "the model on this Mac".
export const aiName = (p: AskProvider) => (p === 'local' ? 'the model on this Mac' : PROVIDER[p].name);
// "Codex (your ChatGPT account)", "Claude Code (an Anthropic API key)", "a model on this Mac": the AI picked, in a sentence.
export const providerLabel = (id: string) => {
  const p = PROVIDER[id as AskProvider];
  if (p?.id === 'local') return 'a model on this Mac';
  return p ? `${p.name} (${p.auth.charAt(0).toLowerCase()}${p.auth.slice(1)})` : 'the AI picked';
};

// Local model servers Codex can use (codex --oss): Ollama or LM Studio, with their usual addresses.
export const LOCAL_SERVERS = {
  ollama: { name: 'Ollama', url: 'http://localhost:11434/v1' },
  lmstudio: { name: 'LM Studio', url: 'http://localhost:1234/v1' },
} as const;
export type LocalServer = keyof typeof LOCAL_SERVERS;

// "A model on this Mac" is one on this Mac: its address is localhost, so nothing leaves it (and nothing else is checked).
export function isLocalAddress(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

// "http://localhost:11434/v1" -> "localhost:11434", for sentences.
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// Whether something answers at the local model's address (main/ask.ts checks it, on this Mac only). up is null until
// it's been checked.
// models: the ones the server says it has (its /models), when it answered.
export interface LocalStatus { url: string; up: boolean | null; at: string; models?: string[] }

// Where to get what an agent needs, opened in the person's browser.
export const LINKS = {
  'claude-code': { label: 'Get Claude Code', url: 'https://claude.com/claude-code' },
  codex: { label: 'Get Codex', url: 'https://developers.openai.com/codex/cli' },
  anthropic: { label: 'console.anthropic.com', url: 'https://console.anthropic.com/settings/keys' },
  openai: { label: 'platform.openai.com', url: 'https://platform.openai.com/api-keys' },
  tinker: { label: 'tinker-console.thinkingmachines.ai', url: 'https://tinker-console.thinkingmachines.ai/' },
} as const;

// What each cloud provider keeps of what's sent, and the setting that keeps it to the least. Checked 2026-10-12
// against Anthropic's and OpenAI's docs; shown before first use and under the composer after.
// done: the same once the person has checked it, for the line under the composer.
export interface Retention { short: string; done: string; detail: string[]; link: { label: string; url: string }; confirm: string }
// What a provider is sent (the first of its detail), by what it's for: Ask, your model in Query a Past You, or the
// examples your own model learns from.
export type SentFor = 'ask' | 'you' | 'training';
const SENT: Record<SentFor, string> = {
  ask: 'Questions, your name and a list of your sources, and the records and photos the assistant looks at to answer, go to',
  you: 'What you text a past you, and the messages and records it looks at to answer as you, go to',
  training: 'The conversations your examples are written from, and the records looked at for them, go to',
};
export const retentionDetail = (r: Retention, sent: SentFor = 'ask'): string[] => (sent === 'ask' ? r.detail
  : r.detail.map((d) => d.replace(SENT.ask, SENT[sent]).replace(/, as do the pages Claude works on in your browser for Do It for Me/, '')));
export const RETENTION: Partial<Record<AskProvider, Retention>> = {
  'claude-code': {
    short: 'Make sure "Help improve Claude" is off in claude.ai → Settings → Privacy, so your data isn\'t used for training or kept for years.',
    done: '"Help improve Claude" is off.',
    detail: [
      'Questions, your name and a list of your sources, and the records and photos the assistant looks at to answer, go to Anthropic under your claude.ai plan, as do the pages Claude works on in your browser for Do It for Me.',
      'In claude.ai, open Settings → Privacy and turn off "Help improve Claude". Off, your chats aren\'t used to train models and are kept 30 days. On, they can be used for training and kept up to 5 years.',
      'Rating an answer with thumbs up or down keeps that conversation longer, whatever the setting.',
    ],
    link: { label: 'Anthropic Privacy Center', url: 'https://privacy.claude.com' },
    confirm: '"Help improve Claude" is off in my claude.ai settings',
  },
  codex: {
    short: 'Make sure "Improve the model for everyone" is off in ChatGPT → Settings → Data controls, so your data isn\'t used for training.',
    done: '"Improve the model for everyone" is off.',
    detail: [
      'Questions, your name and a list of your sources, and the records and photos the assistant looks at to answer, go to OpenAI under your ChatGPT plan.',
      'In ChatGPT, open Settings → Data controls and turn off "Improve the model for everyone". It covers Codex too.',
      'Giving feedback on a reply lets OpenAI use that whole conversation, whatever the setting.',
    ],
    link: { label: 'Data controls in ChatGPT', url: 'https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt' },
    confirm: '"Improve the model for everyone" is off in my ChatGPT settings',
  },
  anthropic: {
    short: 'Anthropic keeps API requests up to 30 days unless your organization has zero data retention. Check it in the Claude Console.',
    done: 'Anthropic keeps API requests 30 days at most.',
    detail: [
      'Questions, your name and a list of your sources, and the records and photos the assistant looks at to answer, go to Anthropic\'s API. Anthropic doesn\'t train on API data.',
      'By default Anthropic deletes API requests and responses within 30 days. Zero data retention, where nothing is kept, is an arrangement Anthropic approves for an organization: check Settings → Privacy Controls → Data retention period in the Claude Console.',
      'The Fable models need 30-day retention even with zero data retention.',
    ],
    link: { label: 'API and data retention', url: 'https://platform.claude.com/docs/en/manage-claude/api-and-data-retention' },
    confirm: 'I\'ve checked how long my Anthropic organization keeps API data',
  },
  openai: {
    short: 'OpenAI keeps API requests up to 30 days unless your organization has zero data retention, which OpenAI must approve.',
    done: 'OpenAI keeps API requests 30 days at most.',
    detail: [
      'Questions, your name and a list of your sources, and the records and photos the assistant looks at to answer, go to OpenAI\'s API. OpenAI doesn\'t train on API data unless you opt in.',
      'OpenAI keeps API requests up to 30 days to watch for abuse. Zero data retention needs OpenAI\'s approval for your organization.',
    ],
    link: { label: 'Data controls in the OpenAI platform', url: 'https://developers.openai.com/api/docs/guides/your-data' },
    confirm: 'I\'ve checked how long my OpenAI organization keeps API data',
  },
};

// Settings drift (a new plan, a changed default), so the check is asked again after this long.
export const RECHECK_DAYS = 90;

// Whether a provider may be used now: on this Mac, or its data settings confirmed recently.
export function retentionOk(s: AskSettings, p: AskProvider, now = new Date()): boolean {
  if (!PROVIDER[p].cloud) return true;
  const at = Date.parse(s.retention[p] ?? '');
  return Number.isFinite(at) && now.getTime() - at < RECHECK_DAYS * 86_400_000;
}

// Settings kept in the app's state.
export interface AskSettings {
  provider: AskProvider;
  providerChosen?: boolean; // an explicit choice, including the default provider, survives first-run recommendations
  models: Partial<Record<AskProvider, string>>; // the one picked; none: the default (modelNow)
  modelMenu?: boolean; // picked from the menu there is now, not typed (store.ts normalizeAsk)
  yours?: AskProvider; // what your model runs on, once it's been picked (YOUR_MODEL until then)
  yoursFollows?: boolean; // not picked itself: what setting AI up came to (main.ts askView, askOp)
  yourModels?: Partial<Record<AskProvider, string>>; // and the model each runs for it, once one's been set there
  localServer: LocalServer;
  localUrl: string; // its address
  retention: Partial<Record<AskProvider, string>>; // when the person confirmed the provider's settings
}
export const DEFAULT_ASK: AskSettings = { provider: 'claude-code', models: {}, modelMenu: true, localServer: 'ollama', localUrl: LOCAL_SERVERS.ollama.url, retention: {} };

// The settings as your model runs: what's picked for it, with its own models (on this Mac, your assistant's until one is). The rest (keys, the local server, the data
// settings you checked) is the same for both.
export function yourSettings(s: AskSettings): AskSettings {
  return { ...s, provider: s.yours ?? YOUR_MODEL, models: { ...(s.models.local ? { local: s.models.local } : {}), ...s.yourModels } };
}
// The models offered for one, the default first: what Codex lists on this Mac, else the built-in ones.
export const modelsOf = (v: { gpt?: string[] }, p: AskProvider): string[] => (PROVIDER[p]?.models === GPT_MODELS && v.gpt?.length ? v.gpt : PROVIDER[p]?.models ?? []);
// The model it runs now: the one picked, else the default. "default": whichever Codex chooses itself.
export const modelNow = (v: { settings: AskSettings; gpt?: string[] }): string => v.settings.models[v.settings.provider] || modelsOf(v, v.settings.provider)[0] || '';
export const yourAgent = <T extends { settings: AskSettings }>(v: T): T => ({ ...v, settings: yourSettings(v.settings) });

// ---------------------------------------------------------------- can the chosen agent answer?

// Whether Claude Code or Codex is signed in on this Mac, as they say themselves (claude auth status, codex login
// status: both read only what's saved on this Mac). who: the account, when it says; how: "claude.ai", "ChatGPT".
export interface SignIn { state: 'in' | 'out' | 'unknown'; who?: string; how?: string; plan?: string; at: string }

// What the app knows of the agents on this Mac (the snapshot's ask).
export interface AgentState {
  settings: AskSettings;
  installed: { 'claude-code': boolean; codex: boolean };
  keys: { anthropic: boolean; openai: boolean; tinker?: boolean }; // which keys are saved
  local?: LocalStatus;
  gpt?: string[]; // the models Codex lists on this Mac, the default first
  signIn?: Partial<Record<'claude-code' | 'codex', SignIn>>;
}

// First-run recommendation: keep a configured alternative; otherwise prefer an account already signed in,
// then a saved key, then an installed agent. Unknown sign-in status isn't treated as a confirmed login.
export function recommendedProvider(v: AgentState): AskProvider {
  if (v.settings.providerChosen || v.settings.provider !== DEFAULT_ASK.provider) return v.settings.provider;
  const accounts = ['claude-code', 'codex'] as const;
  const signedIn = accounts.find((p) => v.installed[p] && v.signIn?.[p]?.state === 'in'
    && (!v.signIn[p]?.how || v.signIn[p]?.how === (p === 'codex' ? 'ChatGPT' : 'claude.ai')));
  if (signedIn) return signedIn;
  if (v.installed['claude-code'] && v.keys.anthropic) return 'anthropic';
  if (v.installed.codex && v.keys.openai) return 'openai';
  return accounts.find((p) => v.installed[p]) ?? v.settings.provider;
}

// What's missing before a provider can answer: the agent itself, its sign-in or key, or a local model server that answers.
export type AgentNeed =
  | { kind: 'install'; harness: 'claude-code' | 'codex' }
  | { kind: 'sign-in'; harness: 'claude-code' | 'codex' }
  | { kind: 'key'; key: KeyKind }
  | { kind: 'local'; url: string; server: LocalServer } // nothing answers there
  | { kind: 'local-address'; url: string } // not an address on this Mac
  | { kind: 'local-model'; server: LocalServer; models: string[] }; // no model picked that the server has

export function agentNeed(v: AgentState, p: AskProvider = v.settings.provider): AgentNeed | null {
  const info = PROVIDER[p];
  if (!info) return null;
  if (!v.installed[info.harness]) return { kind: 'install', harness: info.harness };
  if (info.needsKey && !v.keys[info.needsKey]) return { kind: 'key', key: info.needsKey };
  // Signed in with your account (not a key, not the model on this Mac): only once it says it isn't.
  if (!info.needsKey && p !== 'local' && v.signIn?.[info.harness]?.state === 'out') return { kind: 'sign-in', harness: info.harness };
  if (p === 'local') {
    const url = v.settings.localUrl;
    if (!isLocalAddress(url)) return { kind: 'local-address', url };
    if (v.local?.url === url && v.local.up === false) return { kind: 'local', url, server: v.settings.localServer };
    // One it has, picked: with none ("default"), or one it doesn't have, Codex downloads its own (gpt-oss, ~13 GB).
    const m = v.settings.models.local;
    if (v.local?.url === url && v.local.up && v.local.models && (!m || m === 'default' || !v.local.models.includes(m))) {
      return { kind: 'local-model', server: v.settings.localServer, models: v.local.models };
    }
  }
  return null;
}

// The same, in a sentence or two.
export function needText(n: AgentNeed): string {
  switch (n.kind) {
    case 'install': return `${n.harness === 'codex' ? 'Codex' : 'Claude Code'} isn't on this Mac.`;
    case 'sign-in': return n.harness === 'codex' ? 'Codex isn\'t signed in on this Mac. Sign In opens ChatGPT\'s sign-in in your browser.'
      : 'Claude Code isn\'t signed in on this Mac. Sign In opens claude.ai\'s sign-in in your browser.';
    case 'key': return n.key === 'anthropic' ? 'Claude Code needs your Anthropic API key to answer.'
      : 'Codex needs your OpenAI API key to answer.';
    case 'local': return `${LOCAL_SERVERS[n.server]?.name ?? 'The model server'} isn't running. Open it, then try again.`;
    case 'local-address': return `${hostOf(n.url)} isn't on this Mac. Use the address your model server shows, like ${LOCAL_SERVERS.ollama.url}.`;
    case 'local-model': return n.models.length
      ? `Pick one of the models ${LOCAL_SERVERS[n.server]?.name ?? 'your model server'} has: ${n.models.slice(0, 4).join(', ')}${n.models.length > 4 ? '…' : '.'}`
      : `${LOCAL_SERVERS[n.server]?.name ?? 'Your model server'} has no models yet. Download one there (gpt-oss works best), then pick it.`;
  }
}

// ---------------------------------------------------------------- what went wrong, in plain words

// What a person can do about an agent's error: sign in again in Terminal, check the key or the model, open the local
// server, or install the agent.
export type AskFix = 'sign-in' | 'key' | 'model' | 'local' | 'install';

// Who runs the model: the one a key's from, or whose account it is.
export const companyOf = (p: AskProvider) => (PROVIDER[p]?.harness === 'codex' ? 'OpenAI' : 'Anthropic');
export const keyCompany = (k: KeyKind) => ({ anthropic: 'Anthropic', openai: 'OpenAI', tinker: 'Tinker' })[k];

// What the app itself stops an answer with (main/ask.ts): its lookups didn't start, or it made more of them than one gets.
export const NO_LIBRARY = 'It couldn\'t open your library just now. Try again, or see Setup Checks.';
export const TOO_MUCH = 'That was too much for one answer. Ask about less at once.';

// An agent's own error (its last words, or stderr) as a sentence with a way forward. The raw text stays under Details.
export function explainError(provider: AskProvider, raw: string, opts: { localUrl?: string; localServer?: LocalServer; model?: string } = {}): { text: string; fix?: AskFix } {
  const info = PROVIDER[provider];
  const company = companyOf(provider);
  const r = raw || '';
  const server = LOCAL_SERVERS[opts.localServer ?? 'ollama']?.name ?? 'the model server';
  if (/isn't on this Mac/i.test(r)) return { text: r.split('\n')[0], fix: 'install' };
  // What the app itself said, already in plain words.
  if (/^Pick one of the models/.test(r)) return { text: r.split('\n')[0], fix: 'model' };
  if (r.startsWith(NO_LIBRARY) || r.startsWith(TOO_MUCH)) return { text: r.split('\n')[0] };
  // A model on this Mac's own troubles: no tools, the server too old for Codex, or the question not fitting.
  if (provider === 'local' && /does not support tools|doesn't support tools|tools? (is|are) not supported|no tool support/i.test(r)) {
    return { text: 'That model can\'t read your library. Pick another, like gpt-oss, in AI Settings.', fix: 'model' };
  }
  if (provider === 'local' && (/is too old|requires (ollama|lm studio)|update (ollama|lm studio)|minimum version/i.test(r) || (/\b404\b/.test(r) && /responses/i.test(r)))) {
    return { text: `Update ${server}, then try again.`, fix: 'local' };
  }
  if (/context (length|window)|maximum context|num_ctx|prompt is too long|too many tokens|input is too long/i.test(r)) {
    return provider === 'local'
      ? { text: `Set ${server}'s context length to 64k or more in its settings, then try again.`, fix: 'local' }
      : { text: 'That was too much for one answer. Start a new conversation, or ask about less at once.' };
  }
  if (/^Add your .* API key first/i.test(r)) return { text: r.split('\n')[0], fix: 'key' };
  if (provider === 'local' && /ECONNREFUSED|connection refused|error sending request|failed to connect|couldn't connect|connect error|tcp connect|os error 61|no running|not running|ollama serve|is it running|unreachable/i.test(r)) {
    return { text: `${server} isn't running. Open it, then try again.`, fix: 'local' };
  }
  if (provider !== 'local' && /invalid api key|invalid x-api-key|invalid_api_key|incorrect api key|\/login|not logged in|log in|sign in|signing in|401|unauthori[sz]ed|authentication|expired|credentials/i.test(r)) {
    switch (provider) {
      case 'claude-code': return { text: 'Claude Code isn\'t signed in. Sign In opens claude.ai\'s sign-in in your browser.', fix: 'sign-in' };
      case 'codex': return { text: 'Codex\'s sign-in has expired. Sign In opens ChatGPT\'s sign-in in your browser, to sign in again.', fix: 'sign-in' };
      default: return { text: `${company} didn't accept the key. Check it under AI Settings.`, fix: 'key' };
    }
  }
  if (/model[^\n]{0,60}(not found|not_found|does not exist|doesn't exist|isn't available|not available|unknown|invalid|not supported)|model_not_found|unknown model|invalid model|not_found_error/i.test(r)) {
    const m = opts.model && opts.model !== 'default' ? ` called “${opts.model}”` : ' by that name';
    return { text: `${provider === 'local' ? server : company} doesn't have a model${m}. Pick another under AI Settings.`, fix: 'model' };
  }
  if (/credit balance|insufficient_quota|exceeded your current quota|billing/i.test(r)) {
    return { text: `Your ${company} account is out of credit. Add some in its console, then try again.` };
  }
  // Too many at once passes in a minute ("Rate limit reached… tokens per min"); a plan's limit, or an account's, doesn't.
  const spent = /usage limit|reached your limit|out of extra usage/i.test(r);
  if (!spent && /rate.?limit|too many requests|\b429\b|overloaded|\b529\b|\b503\b/i.test(r)) {
    return { text: `${provider === 'local' ? server : company} is busy right now. Try again in a minute.` };
  }
  if (spent || /limit reached/i.test(r)) {
    return { text: provider === 'codex' || provider === 'claude-code'
      ? `You've reached your ${provider === 'codex' ? 'ChatGPT' : 'claude.ai'} usage limit for now. Try again later, or choose another way to answer under AI Settings.`
      : `Your ${company} account has reached its usage limit. Raise it in its console, or choose another way to answer under AI Settings.` };
  }
  if (provider !== 'local' && /ENOTFOUND|getaddrinfo|ETIMEDOUT|ECONNRESET|network|offline|unable to connect|connection error|timed out/i.test(r)) {
    return { text: `Couldn't reach ${company}. Check that this Mac is online, then try again.` };
  }
  return { text: `${info ? info.name : 'Your assistant'} stopped before it answered.` };
}

// What happens in one answer, as it streams and as it's saved.
export type AskEvent =
  | { t: 'text'; text: string } // a piece of the answer (or a whole block, from the command-line agents)
  // What the agent thought on the way, as it sends it (a summary of its thinking): pieces as they come from Claude Code,
  // a whole block from Codex. seconds: how long these thoughts had taken so far. Kept, not shown, and never sent back to it.
  | { t: 'thinking'; text: string; seconds?: number }
  | { t: 'tool'; id: string; name: string; input: unknown }
  | { t: 'tool_result'; id: string; text: string; error: boolean; seconds?: number; images?: number }
  | { t: 'notice'; text: string } // what it's waiting for, said while it's the last thing that happened; '': the wait is over
  | { t: 'error'; text: string };

export interface AskTurn {
  question: string;
  provider: AskProvider;
  model: string;
  startedAt: string;
  endedAt?: string;
  events: AskEvent[];
  answer: string;
  stopped?: boolean;
  error?: string; // what went wrong, in plain words
  errorDetail?: string; // the agent's own words, shown under Details
  fix?: AskFix;
  kept?: AskTurn; // while it's asked again: the answer it had, there again when no new one comes
  missed?: { error: string; errorDetail?: string; fix?: AskFix }; // asked again, and that went wrong: the answer is the one from before
}

export interface AskConversation { id: string; title: string; createdAt: string; updatedAt: string; turns: AskTurn[] }
export interface AskSummary { id: string; title: string; updatedAt: string; turns: number; failed?: boolean } // failed: its last question went unanswered

// The question for an agent that keeps no memory between turns: earlier questions and answers come along. A turn that
// failed or was stopped has no answer to bring.
export function followupPrompt(question: string, turns: AskTurn[], maxChars = 30_000): string {
  const done = turns.filter((t) => t.answer && !t.error && !t.stopped);
  if (!done.length) return question;
  const blocks: string[] = [];
  let used = 0;
  for (let i = done.length - 1; i >= 0 && blocks.length < 8; i--) {
    const b = `### Earlier question ${i + 1}\n${done[i].question}\n\n### Your answer\n${done[i].answer}\n`;
    if (used + b.length > maxChars && blocks.length) break;
    blocks.unshift(b);
    used += b.length;
  }
  return 'This continues a conversation. The earlier turns are below, oldest first; the answers are your own. Look the data up again '
    + `whenever you need details they don't include.\n\n${blocks.join('\n')}\n---\n\nQuestion: ${question}`;
}

// Claude Code streams text in pieces; Codex sends whole messages.
export const streams = (p: AskProvider) => PROVIDER[p]?.harness === 'claude-code';

// Adds an event to a turn as it arrives: a streamed piece of text joins the text before it, and of thinking the thinking.
export function addEvent(turn: Pick<AskTurn, 'provider' | 'events'>, e: AskEvent) {
  const last = turn.events[turn.events.length - 1];
  if (e.t === 'text' && last?.t === 'text' && streams(turn.provider)) turn.events[turn.events.length - 1] = { t: 'text', text: last.text + e.text };
  else if (e.t === 'thinking' && last?.t === 'thinking' && streams(turn.provider)) {
    turn.events[turn.events.length - 1] = { ...last, text: last.text + e.text, ...(e.seconds !== undefined ? { seconds: e.seconds } : {}) };
  } else turn.events.push(e);
}

// The answer's text: the text after the last tool call (what came before it was the assistant thinking aloud).
export function answerOf(events: AskEvent[]): string {
  let last = -1;
  events.forEach((e, i) => {
    if (e.t === 'tool' || e.t === 'tool_result') last = i;
  });
  return events.slice(last + 1).filter((e): e is Extract<AskEvent, { t: 'text' }> => e.t === 'text').map((e) => e.text.trim()).join('\n\n');
}

// Whether something was looked up for an answer, and came back. Codex's own shell commands aren't lookups.
const lookedUp = (t: AskTurn) => {
  const found = new Set(t.events.flatMap((e) => (e.t === 'tool_result' && !e.error ? [e.id] : [])));
  return t.events.some((e) => e.t === 'tool' && e.name !== 'shell' && found.has(e.id));
};
// What needs no lookup: a hello or a thank you (nothing but these words), or asking about the assistant itself.
const PLEASANTRIES = new Set(('hi hey hello yo there good morning afternoon evening night thanks thank thx you so much very a lot ok okay sure yes no yeah '
  + 'cool nice great perfect awesome got it that bye test testing help please claude codex').split(' '));
const ABOUT_IT = /\b(?:who|what) are you\W*$|\bwhat can (?:you|i) (?:do|ask|help)\b|\bhow do(?:es)? (?:you|this|it) work\b/i;
// Whether an answer may not be from your data: nothing was looked up for it (a model on this Mac often skips that), nor for
// an answer before it, which a follow-up can rest on. Never for small talk, for an answer that only asks something back or
// offers to help, or for one that has nothing to do with you (you asked for a joke).
export function maybeNotYours(turns: AskTurn[], at: number): boolean {
  const t = turns[at];
  if (!t?.answer.trim() || t.error || t.stopped || lookedUp(t)) return false;
  if (turns.slice(0, at).some((x) => x.answer && !x.error && !x.stopped && lookedUp(x))) return false;
  if (ABOUT_IT.test(t.question) || (t.question.toLowerCase().match(/[a-z]+/g) ?? []).every((w) => PLEASANTRIES.has(w))) return false;
  const says = t.answer.split(/(?<=[.!?…])\s+|\n+/).filter((x) => x.trim() && !/\?\W*$/.test(x) && !/\b(?:let me know|if you|feel free|happy to)\b/i.test(x));
  return says.length > 0 && (/\b(?:i|my|mine|myself|we|our|ours|us)\b/i.test(t.question) || says.some((x) => /\byou(?:r|rs|rself)?\b/i.test(x)));
}

// "claude-sonnet-5-5" -> "Sonnet 5.5", "gpt-6.2-sol" -> "GPT-6.2 Sol"; other names as they are.
export function modelLabel(id: string): string {
  if (!id || id === 'default') return 'Default model';
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
  const g = /^gpt-(\d+(?:\.\d+)?)(?:-([a-z]+))?$/.exec(id);
  if (g) return `GPT-${g[1]}${g[2] ? ` ${g[2][0].toUpperCase()}${g[2].slice(1)}` : ''}`;
  // A name with its maker first ("openai/gpt-oss-20b", "moonshotai/Kimi-K3.1-Pro:peft:262144"): by who made it.
  const t = /^(thinkingmachines|moonshotai|deepseek-ai|zai-org|Qwen|openai|nvidia)\/([^:;]+)/.exec(id);
  if (t) {
    const maker = { thinkingmachines: 'Thinking Machines', moonshotai: 'Moonshot', 'deepseek-ai': 'DeepSeek', 'zai-org': 'Z.ai', Qwen: 'Qwen', openai: 'OpenAI', nvidia: 'NVIDIA' }[t[1]];
    return `${t[2].replace(/^NVIDIA-/, '').replace(/-BF16$/, '').replace(/-/g, ' ')} · ${maker}`;
  }
  return id;
}

// A short title from the first question.
export function titleOf(question: string): string {
  const q = question.replace(/\s+/g, ' ').trim();
  return q.length <= 60 ? q : `${q.slice(0, 57).replace(/\s+\S*$/, '')}…`;
}
