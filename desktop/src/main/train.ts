// Train Your Own: runs the pipeline that trains a model of you (py/train.py; TRAINING.md has the lines between them),
// answers its Codex messages, and keeps what's shown of it (state.json, beside the run's own folder). The pipeline saves
// each thing it finishes, so stopping it is always safe: a pause, a quit, a crash and a Codex limit all end its process,
// and starting it again goes on from there. This decides when that is. Only a training step at Tinker is worth waiting for
// first: it's paid for.

import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AskFix } from '../shared/ask.ts';
import { canPay, currentStep, dollars, estimate, freshSteps, goingRun, pauseWords, TRAIN_DEFAULTS, type TRAIN_SIZES, type TrainCompare, type TrainedModel, type TrainingState, type TrainOp, type TrainPause,
  type TrainRun, type TrainScore, type TrainSettings, type TrainStepState, type TrainSurvey } from '../shared/training.ts';
import { lineSplitter } from './bridge.ts';
import { logError } from './errors.ts';
import { childEnv, type Paths } from './paths.ts';
import { tieToApp } from './tied.ts';

export interface TrainHost {
  paths: Paths;
  dir: string; // the app's user data: everything here is in your-model/ under it
  script: string; // py/train.py, or the tests' stand-in for it
  name(): string | null; // whose model it is
  hasKey(): boolean;
  key(): string | null; // Tinker's: only ever put in the pipeline's environment
  allowed(): string | null; // why nothing may go to Codex now (AI off, its data settings not confirmed); null: it may
  blocked(): Promise<{ why: TrainPause; text: string } | null>; // that, and whether Codex is there and signed in
  // One Codex message: these instructions, this text, the reply. Its errors have Codex's own words under detail.
  complete(system: string, user: string, signal: AbortSignal): Promise<string>;
  online(): boolean;
  changed(progress: boolean): void; // progress: only numbers moved
  tell(title: string, body: string): void; // it's done, or it needs the person
  awake(on: boolean): void; // the Mac isn't to fall asleep by itself
  log(line: string): void;
  targets(size: TrainSettings['size']): (typeof TRAIN_SIZES)['standard']; // how much of each step a size makes
  readOnly: string | null; // why nothing can be trained here (the demo, read-only), or null
}

export interface TrainWaits {
  restart: number[]; // before each new start after it stopped without a word; after the last, it's failed
  limit: number; // a Codex limit that didn't say until when
  network: number;
  other: number;
  tick: number; // how often a wait is looked at
  pace: number; // the least time watched before saying how long is left
  save: number; // state.json, while only numbers move
  saving: number; // for the training to save its place, when it's to stop: a little more than it gives itself (train_run.py)
  woken: number; // for it to say something after the Mac was asleep
}
export const WAITS: TrainWaits = { restart: [5_000, 30_000, 120_000], limit: 30 * 60_000, network: 3 * 60_000, other: 30 * 60_000, tick: 15_000, pace: 60_000, save: 5_000, saving: 130_000, woken: 10 * 60_000 };
// Every wait this long, for the tests.
export const waitsOf = (ms: number): TrainWaits => ({ restart: [ms, ms, ms], limit: ms, network: ms, other: ms, tick: Math.min(200, ms), pace: ms, save: 200, saving: Math.max(ms, 20_000), woken: ms });

const AT_ONCE = 6; // Codex messages under way together
const PACE_OVER = 15 * 60_000; // the pace is the last quarter hour's
const TASKPOLICY = '/usr/sbin/taskpolicy';
const NEEDS_YOU: TrainPause[] = ['signin', 'tinker-key', 'tinker-balance', 'price', 'space'];
const NO_NAME = 'It needs your name first, since everything it learns starts with who you are. Add it in General.';
const NO_KEY = 'It needs a Tinker API key. It carries on once you add one.';

// ---------------------------------------------------------------- what went wrong with Codex

export interface CodexTrouble { why: 'limit' | 'signin' | 'ai-off' | 'network' | 'other'; until?: string }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNITS: Record<string, number> = { d: 86_400, h: 3600, m: 60, s: 1 };
// When Codex says a limit is over: "try again at 3:40 PM", "at Dec 24th, 2026 3:40 PM", "in 4 days 3 hours 21 minutes",
// or a number of its own (resets_at, resets_in_seconds). Nothing if it doesn't, or if it can't be right.
export function resetTime(raw: string, now: Date): Date | null {
  const ok = (d: Date) => (d.getTime() > now.getTime() && d.getTime() < now.getTime() + 32 * 86_400_000 ? d : null);
  const at = /"?resets_at"?\s*[:=]\s*"?(\d{10})(\d{3})?\b/.exec(raw);
  if (at) return ok(new Date(Number(at[1]) * 1000));
  const inS = /"?resets_in_seconds"?\s*[:=]\s*"?(\d+)/.exec(raw);
  if (inS) return ok(new Date(now.getTime() + Number(inS[1]) * 1000));
  const said = /(?:try again|resets?|available again|retry)\s+(at|in|on|after)\s+([^\n"]{2,60})/i.exec(raw);
  if (!said) return null;
  const rest = said[2];
  if (/^(?:in|after)$/i.test(said[1])) {
    let s = 0;
    for (const m of rest.matchAll(/(\d+(?:\.\d+)?)\s*(d|h|m|s)(?:ays?|(?:ou)?rs?|in(?:ute)?s?|ec(?:ond)?s?)?\b/gi)) s += Number(m[1]) * UNITS[m[2].toLowerCase()];
    if (s) return ok(new Date(now.getTime() + s * 1000));
  }
  const time = /(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])\.?m\b/i.exec(rest) ?? /(\d{1,2}):(\d{2})()/.exec(rest);
  if (!time) return null;
  const hour = time[3] ? (Number(time[1]) % 12) + (time[3].toLowerCase() === 'p' ? 12 : 0) : Number(time[1]);
  const day = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?/i.exec(rest);
  if (day) {
    const d = new Date(Number(day[3] ?? now.getFullYear()), MONTHS.indexOf(day[1].toLowerCase()), Number(day[2]), hour, Number(time[2]));
    if (!day[3] && d.getTime() < now.getTime()) d.setFullYear(d.getFullYear() + 1);
    return ok(d);
  }
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, Number(time[2]));
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return ok(d);
}

// Codex's own words, sorted by what carries it on: a limit (and until when), signing in, the network, or trying again.
export function codexTrouble(raw: string, now: Date, fix?: AskFix): CodexTrouble {
  if (/usage[ _]limit|limit[ _](?:has been )?reached|(?:hit|reached|exceeded) your .{0,40}limit|insufficient_quota|quota exceeded|out of credits|purchase more credits/i.test(raw)) {
    const until = resetTime(raw, now);
    return { why: 'limit', ...(until ? { until: until.toISOString() } : {}) };
  }
  if (/AI (?:is|was turned) off/.test(raw)) return { why: 'ai-off' };
  if (fix === 'install' || fix === 'sign-in'
    || /\b401\b|unauthorized|not (?:logged|signed) in|(?:log|sign) ?in again|token (?:has )?(?:expired|been revoked)|refresh token/i.test(raw)) return { why: 'signin' };
  if (/ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|network|offline|\bdns\b|timed? ?out|connection (?:reset|refused|closed|failed)|error sending request|stream disconnected|\b(?:429|500|502|503|504|529)\b|overloaded|temporarily unavailable|at capacity/i.test(raw)) return { why: 'network' };
  return { why: 'other' };
}

// Seconds left in a step at the pace of these looks at it (time, items done), or nothing yet: it takes a while of
// watching, and a few items, to say.
export function paceLeft(looks: { at: number; done: number }[], total: number | null, least: number): number | undefined {
  const [a, b] = [looks[0], looks.at(-1)];
  if (!a || !b || !total || b.at - a.at < least || b.done - a.done < 3) return undefined;
  return Math.max(0, Math.round(((total - b.done) * (b.at - a.at)) / (b.done - a.done) / 1000));
}

// ---------------------------------------------------------------- state.json, whatever it holds

const num = (x: unknown, or = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : or);
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const obj = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : null);
const oneOf = <T,>(x: unknown, all: readonly T[], or: T): T => (all.includes(x as T) ? x as T : or);
const objs = (x: unknown) => (Array.isArray(x) ? x.map(obj).filter((y): y is Record<string, unknown> => !!y) : []);

export function settingsFrom(raw: unknown): TrainSettings {
  const r = obj(raw) ?? {};
  const d = TRAIN_DEFAULTS;
  return {
    from: Number.isInteger(r.from) && Number(r.from) > 1970 && Number(r.from) < 2200 ? Number(r.from) : null,
    leaveOut: Array.isArray(r.leaveOut) ? [...new Set(r.leaveOut.filter((x): x is string => typeof x === 'string' && !!x))] : [],
    size: oneOf(r.size, ['standard', 'full'] as const, d.size), speed: oneOf(r.speed, ['paid', 'free'] as const, d.speed),
    rank: oneOf(r.rank, [8, 16, 32, 64] as const, d.rank), passes: oneOf(r.passes, [1, 2, 3] as const, d.passes),
    rate: num(r.rate) > 0 && num(r.rate) <= 0.01 ? num(r.rate) : d.rate,
  };
}

// All six steps in their order, whatever's missing.
export function stepsFrom(raw: unknown): TrainStepState[] {
  const said = objs(raw);
  return freshSteps().map((s) => {
    const x = said.find((y) => y.id === s.id);
    if (!x) return s;
    return { id: s.id, status: oneOf(x.status, ['waiting', 'running', 'done'] as const, 'waiting'), done: Math.max(0, num(x.done)), total: num(x.total) > 0 ? num(x.total) : null,
      ...(str(x.note) ? { note: str(x.note).slice(0, 80) } : {}) };
  });
}

const WHYS: TrainPause[] = ['you', 'quit', 'limit', 'signin', 'network', 'ai-off', 'tinker-key', 'tinker-balance', 'price', 'space', 'other'];
const safeId = (x: unknown) => (typeof x === 'string' && /^[\w-]{1,80}$/.test(x) ? x : null);

export function runFrom(raw: unknown): TrainRun | null {
  const r = obj(raw);
  const id = safeId(r?.id);
  if (!r || !id) return null;
  const p = obj(r.pause);
  const status = oneOf(r.status, ['running', 'paused', 'failed', 'done'] as const, 'paused');
  const model = safeId(r.model);
  return {
    id, name: str(r.name), settings: settingsFrom(r.settings), startedAt: str(r.startedAt) || new Date().toISOString(), status,
    ...(status === 'paused' ? { pause: { why: oneOf(p?.why, WHYS, 'you'), text: str(p?.text), ...(str(p?.until) ? { until: str(p?.until) } : {}), ...(p?.guess === true ? { guess: true } : {}) } } : {}),
    ...(str(r.error) ? { error: str(r.error) } : {}),
    steps: stepsFrom(r.steps),
    cost: num(r.cost), ...(num(r.most) > 0 ? { most: num(r.most) } : {}), ...(num(r.price) > 0 ? { price: num(r.price) } : {}), worked: num(r.worked), ...(r.began === true ? { began: true as const } : {}), ...(model ? { model } : {}),
  };
}

const scoreFrom = (x: unknown): TrainScore | null => {
  const s = obj(x);
  const share = (y: unknown) => Math.min(1, Math.max(0, num(y)));
  return s && typeof s.both === 'number' ? { both: share(s.both), call: share(s.call), voice: share(s.voice) } : null;
};
export function modelFrom(raw: unknown): TrainedModel | null {
  const r = obj(raw);
  const id = safeId(r?.id);
  if (!r || !id || !str(r.path).startsWith('tinker://')) return null;
  const [ex, sc] = [obj(r.examples), obj(r.scores)];
  const [yours, codex] = [scoreFrom(sc?.yours), scoreFrom(sc?.codex)];
  return {
    id, trainedAt: Number.isNaN(Date.parse(str(r.trainedAt))) ? new Date().toISOString() : str(r.trainedAt), path: str(r.path), settings: settingsFrom(r.settings),
    examples: { decisions: num(ex?.decisions), practice: num(ex?.practice) }, steps: num(r.steps), cost: num(r.cost), checked: num(r.checked), ...(yours && codex ? { scores: { yours, codex } } : {}),
  };
}

function compareFrom(raw: unknown): TrainCompare[] {
  return objs(raw).filter((x) => str(x.id)).map((x) => ({
    id: str(x.id), at: str(x.at), real: str(x.real), yours: str(x.yours), codex: str(x.codex),
    chat: objs(x.chat).filter((m) => str(m.text)).map((m) => ({ who: m.who === 'me' ? 'me' as const : 'them' as const, text: str(m.text) })),
  }));
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
// How far it has got: whole steps, then the items in the one it's on.
const reached = (r: TrainRun) => r.steps.reduce((n, s, i) => n + (s.status === 'done' ? 1e6 : i === currentStep(r) ? s.done : 0), 0);

// ----------------------------------------------------------------

interface Asked { id: number; system: string; user: string }

export class Train {
  private host: TrainHost;
  private waits: TrainWaits;
  private run: TrainRun | null = null;
  private models: TrainedModel[] = [];
  private using: string | null = null;
  private own = false; // your model is one you train: while it isn't, nothing trains and none is used
  private leftover: string[] = []; // addresses at Tinker of what's deleted here: kept until Tinker says it's gone too
  private swept = 0; // when it was last asked to
  private sweeping = false;
  private undeleted = false; // and it couldn't be, or didn't

  private child: ChildProcess | null = null;
  private tie: ChildProcess | undefined; // what ends it should the app go without a word
  private resting = false; // the person paused it, and it's saving its place
  private heard = 0; // lines from it
  private again: NodeJS.Timeout | null = null; // the next start, after it stopped without a word
  private clock: NodeJS.Timeout | null = null;
  private fails = 0;
  private best = 0; // how far it had got when it was last started
  private offline = false; // the wait began with no network
  private starting = false;
  private asks: Asked[] = [];
  private asking = new Map<number, AbortController>();
  private halt: (CodexTrouble & { say: string }) | null = null; // Codex can't be asked: the rest are told so without asking it
  private looks: { step: string; at: { at: number; done: number }[] } = { step: '', at: [] };
  private mark = 0; // when `worked` was last counted up to
  private saved = 0;
  private quitting = false;

  constructor(host: TrainHost, waits: TrainWaits = WAITS) {
    this.host = host;
    this.waits = waits;
    this.load();
  }

  // ---------------------------------------------------------------- where it's kept

  private get folder() {
    return path.join(this.host.dir, 'your-model');
  }
  private get runDir() {
    return path.join(this.folder, 'run');
  }
  private get file() {
    return path.join(this.folder, 'state.json');
  }
  private compareFile(id: string) {
    return path.join(this.folder, `compare-${id}.json`);
  }

  private load() {
    if (!fs.existsSync(this.file)) return;
    let raw: Record<string, unknown> | null = null;
    try {
      raw = obj(JSON.parse(fs.readFileSync(this.file, 'utf8')));
      if (!raw) throw new Error('not what it should be');
    } catch (e) {
      // Kept aside, and what can be is found again in the run's own folder.
      try {
        fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      } catch { /* it's written over */ }
      this.host.log(`Your model's state.json couldn't be read (${(e as Error).message}), so it was set aside.`);
      const model = modelFrom(readJson(path.join(this.runDir, 'result.json')));
      const job = obj(readJson(path.join(this.runDir, 'job.json')));
      if (model) {
        this.models = [model];
        this.keepCompare(model.id);
      } else if (job) this.run = runFrom({ id: job.id, name: job.name, settings: job.settings, status: 'paused' });
      this.own = !!this.run || !!this.models.length;
      this.save();
      return;
    }
    this.run = runFrom(raw.run);
    this.models = (Array.isArray(raw.models) ? raw.models : []).map(modelFrom).filter((m): m is TrainedModel => !!m);
    this.using = this.models.some((m) => m.id === raw.using) ? str(raw.using) : null;
    this.leftover = (Array.isArray(raw.leftover) ? raw.leftover : []).filter((p): p is string => str(p).startsWith('tinker://'));
    this.own = typeof raw.own === 'boolean' ? raw.own : !!this.using || goingRun(this.run) || this.run?.status === 'failed'; // one kept before this was said
  }

  // Whole or not at all: written beside itself, then put in place.
  private save() {
    this.saved = Date.now();
    try {
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, own: this.own, run: this.run, models: this.models, using: this.using, leftover: this.leftover }, null, 1), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e) {
      this.host.log(`Couldn't save your model's state: ${(e as Error).message}`);
    }
  }

  private changed() {
    this.save();
    this.host.awake(this.run?.status === 'running');
    if ((goingRun(this.run) || this.leftover.length) && !this.quitting) this.clock ??= setInterval(() => this.tick(), this.waits.tick);
    else if (this.clock) {
      clearInterval(this.clock);
      this.clock = null;
    }
    this.host.changed(false);
  }

  // Numbers moved: shown soon, saved now and then.
  private moved() {
    this.work();
    if (Date.now() - this.saved >= this.waits.save) this.save();
    this.host.changed(true);
  }

  view(): TrainingState {
    return { own: this.own, run: this.run, models: this.models, using: this.using, key: this.host.hasKey(), ...(this.undeleted && this.leftover.length ? { undeleted: true as const } : {}) };
  }

  // Under way, or waiting to carry on by itself: the app stays for it when its window is closed.
  get going(): boolean {
    return this.run?.status === 'running' || (this.run?.status === 'paused' && !!this.run.pause?.until);
  }

  // The model Query a Past You runs on; null: Codex.
  mine(): TrainedModel | null {
    return this.models.find((m) => m.id === this.using) ?? null;
  }

  // ---------------------------------------------------------------- what the window asks for

  async op(a: TrainOp): Promise<unknown> {
    switch (a.op) {
      case 'survey': return this.survey();
      case 'check-key': return this.checkKey();
      case 'start': return this.start(settingsFrom(a.settings));
      case 'pause':
        this.rest();
        return { ok: true };
      case 'resume': return this.resume();
      case 'pay': return this.pay();
      case 'discard':
        this.clearRun();
        this.changed();
        return { ok: true };
      case 'own':
        this.own = true;
        this.changed();
        return { ok: true };
      case 'use':
        if (a.model !== null && !this.models.some((m) => m.id === a.model)) return { error: 'That model is gone.' };
        if (a.model !== null && !this.host.hasKey()) return { error: 'Add your Tinker API key first.' };
        this.using = a.model;
        this.own = a.model !== null;
        // On Codex, nothing is trained: a run going waits, with what it finished, until it's resumed.
        if (!this.own && goingRun(this.run)) this.rest();
        else this.changed();
        return { ok: true };
      case 'delete': return this.remove(String(a.model), a.here === true);
      case 'compare': return safeId(a.model) ? compareFrom(readJson(this.compareFile(a.model))) : [];
    }
    return null;
  }

  private surveyed: { of: string; v: TrainSurvey } | null = null;
  private async survey(): Promise<TrainSurvey | { error: string }> {
    let of = '';
    try {
      const s = fs.statSync(path.join(this.host.paths.corpus, 'corpus.db'));
      of = `${s.mtimeMs}:${s.size}`;
    } catch { /* no library yet: it says so */ }
    if (of && this.surveyed?.of === of) return this.surveyed.v;
    try {
      const v = await this.py<TrainSurvey>(['survey'], { name: this.host.name() ?? '', zone: zone() }, 5 * 60_000);
      if (!Array.isArray(v.years) || !Array.isArray(v.people)) throw new Error('no years or people in what it said');
      this.surveyed = { of, v };
      return v;
    } catch (e) {
      logError('Train Your Own (counting messages)', this.plain((e as Error).message));
      return { error: 'If it keeps happening, see Setup Checks.' };
    }
  }

  private async checkKey(): Promise<{ ok: true } | { ok: false; text: string }> {
    const key = this.host.key();
    if (!key) return { ok: false, text: 'Add your Tinker API key first.' };
    try {
      const r = await this.py<{ ok?: boolean; text?: string }>(['check-key'], null, 60_000, key);
      if (!r.ok) return { ok: false, text: this.plain(r.text || 'Tinker didn’t take that key.', key) };
      this.poke('tinker-key');
      return { ok: true };
    } catch (e) {
      logError('Train Your Own (checking the key)', this.plain((e as Error).message, key));
      return { ok: false, text: 'The key couldn’t be checked. Look at your connection and try again.' };
    }
  }

  private async start(settings: TrainSettings): Promise<{ ok: true } | { error: string }> {
    if (this.host.readOnly) return { error: this.host.readOnly };
    if (goingRun(this.run) || this.starting) return { error: 'One is being trained already.' };
    if (!this.host.hasKey()) return { error: 'Add your Tinker API key first.' };
    const name = this.host.name()?.trim();
    if (!name) return { error: NO_NAME };
    this.starting = true;
    try {
      const no = await this.host.blocked();
      if (no) return { error: no.text };
      // (With the last one's folder there, its job would be done again: other years, and people since left out.)
      if (!this.clearRun()) return { error: 'The last training’s files couldn’t be deleted. Try again.' };
      this.own = true;
      this.run = { id: crypto.randomUUID(), name, settings, startedAt: new Date().toISOString(), status: 'running', steps: freshSteps(), cost: 0, most: estimate(settings).dollars[1], worked: 0 };
      this.fails = 0;
      this.go();
      return { ok: true };
    } finally {
      this.starting = false;
    }
  }

  private async resume(): Promise<{ ok: true } | { error: string }> {
    if (this.host.readOnly) return { error: this.host.readOnly };
    const waiting = () => this.run?.status === 'paused' || this.run?.status === 'failed';
    if (!waiting()) return { ok: true };
    const no = await this.host.blocked();
    if (!waiting()) return { ok: true }; // it went on by itself meanwhile
    if (no) {
      this.pause(no.why, no.text, undefined, true);
      return { error: no.text };
    }
    this.own = true;
    this.fails = 0;
    if (this.run?.pause?.why === 'price' && this.run.price) this.run.most = this.run.price; // the yes it was waiting for
    this.go();
    return { ok: true };
  }

  // The paid model instead of the free one: the examples are the same, and its job is read again when it starts.
  private pay(): Promise<{ ok: true } | { error: string }> | { error: string } {
    const run = this.run;
    if (this.host.readOnly) return { error: this.host.readOnly };
    if (!run || !canPay(run)) return { error: 'It’s being trained already.' };
    const file = path.join(this.runDir, 'job.json');
    const job = obj(readJson(file));
    const settings: TrainSettings = { ...run.settings, speed: 'paid' };
    if (!job) return { error: 'It couldn’t be changed. Try again.' };
    this.pause('you');
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...job, settings }), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    run.settings = settings;
    run.most = run.cost + estimate(settings).dollars[1];
    return this.resume();
  }

  // ---------------------------------------------------------------- the pipeline's process

  private go() {
    const run = this.run;
    if (!run || this.quitting || this.host.readOnly) return;
    const no = this.host.allowed();
    if (no) return this.pause('ai-off', no, undefined, true);
    const key = this.host.key();
    if (!key) return this.pause('tinker-key', NO_KEY, undefined, true);
    this.stop();
    run.status = 'running';
    delete run.pause;
    delete run.error;
    delete run.price;
    this.halt = null;
    this.looks = { step: '', at: [] };
    this.mark = Date.now();
    this.best = reached(run);
    fs.mkdirSync(this.runDir, { recursive: true, mode: 0o700 });
    const child = this.spawn(['run', '--dir', this.runDir, '--most', String(run.most ?? estimate(run.settings).dollars[1])], key, true);
    this.child = child;
    let last = ''; // its last words, should it stop without saying why
    const ended = (how: string) => {
      if (child !== this.child) return; // stopped on purpose, or it had said how it ended
      this.child = null;
      this.dropAsks();
      if (this.resting) return this.pause('you');
      logError('Train Your Own', `stopped by itself (${how}). ${this.plain(last, key)}`);
      this.stumbled();
    };
    const out = lineSplitter((line) => child === this.child && this.hear(line, key));
    const err = lineSplitter((line) => {
      if (line.trim()) last = line.trim().slice(0, 400);
    });
    child.stdout!.setEncoding('utf8').on('data', (d: string) => out.push(d));
    child.stderr!.setEncoding('utf8').on('data', (d: string) => err.push(d));
    child.on('error', (e) => {
      last = e.message;
      ended('it couldn’t start');
    });
    child.on('close', (code, signal) => {
      out.end();
      err.end();
      ended(signal ?? `exit ${code}`);
    });
    child.stdin!.write(`${JSON.stringify({ id: run.id, name: run.name, zone: zone(), settings: run.settings, targets: this.host.targets(run.settings.size), atOnce: AT_ONCE })}\n`);
    this.changed();
  }

  // run: hours of work, so what you're doing on the Mac goes before it, and in a process group of its own, so stopping
  // it stops what it started too.
  private spawn(args: string[], key: string | null, run = false): ChildProcess {
    const cmd = [this.host.paths.python, '-u', this.host.script, ...args];
    if (run && fs.existsSync(TASKPOLICY)) cmd.unshift(TASKPOLICY, '-c', 'utility');
    const child = spawn(cmd[0], cmd.slice(1), { cwd: this.host.paths.repo, env: { ...childEnv(this.host.paths, process.env), ...(key ? { TINKER_API_KEY: key } : {}) }, stdio: ['pipe', 'pipe', 'pipe'], detached: run });
    child.stdin!.on('error', () => undefined); // it had ended: "close" says how
    const tie = tieToApp(child, run);
    if (run) this.tie = tie;
    return child;
  }

  // Ends its process, if there is one, and what it was asking. Nothing is lost: see the top.
  private stop() {
    if (this.again) clearTimeout(this.again);
    this.again = null;
    this.resting = false;
    const child = this.child;
    this.child = null;
    this.dropAsks();
    if (!child?.pid) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }

  // A step under way at Tinker, which is paid for whether it's kept or not.
  private get training() {
    return this.run?.status === 'running' && !!this.child && this.run.steps[currentStep(this.run)].id === 'train';
  }

  // The person's pause. In training it's asked to save its place first, and says so itself (hear); if it can't, it's ended.
  private rest() {
    if (!goingRun(this.run) || this.resting) return;
    if (!this.training) return this.pause('you');
    if (this.again) clearTimeout(this.again);
    this.again = setTimeout(() => this.pause('you'), this.waits.saving);
    this.resting = true;
    this.child!.stdin!.write('{"stop": true}\n');
    this.run!.steps[currentStep(this.run!)].note = 'Saving its place';
    this.changed();
  }

  // It stopped without a word: started again up to three times, each after a longer wait, then it says so. Getting
  // further than it had starts the count over.
  private stumbled() {
    if (!this.run) return;
    this.work();
    if (reached(this.run) > this.best) this.fails = 0;
    const wait = this.waits.restart[this.fails];
    this.fails++;
    if (wait === undefined) return this.failed();
    this.startIn(wait);
    this.changed();
  }

  private startIn(ms: number) {
    this.again = setTimeout(() => {
      this.again = null;
      this.go();
    }, ms);
  }

  // text: what's wrong, when it's something to act on. Anything else is in errors.log, and the page says to try again.
  private failed(text = '') {
    if (!this.run) return;
    this.work();
    this.stop();
    this.run.status = 'failed';
    if (text) this.run.error = text;
    delete this.run.left;
    this.changed();
    this.host.tell('Training stopped', 'Something went wrong. What it finished is saved, so it can try again from there.');
  }

  // quiet: the person did it, or is looking at it, so nothing needs to say so.
  private pause(why: TrainPause, text = '', until?: { at: number; guess: boolean }, quiet = false) {
    if (!this.run) return;
    this.work();
    this.stop();
    this.run.status = 'paused';
    this.run.pause = { why, text, ...(until ? { until: new Date(until.at).toISOString(), ...(until.guess ? { guess: true } : {}) } : {}) };
    delete this.run.left;
    delete this.run.error;
    delete this.run.steps[currentStep(this.run)].note; // (what it was doing)
    this.offline = why === 'network' && !this.host.online();
    this.changed();
    if (!quiet && NEEDS_YOU.includes(why)) this.host.tell('Your model’s training is waiting', pauseWords(this.run.pause, new Date()));
  }

  private hear(line: string, key: string) {
    const run = this.run;
    let m: Record<string, unknown> | null = null;
    try {
      m = obj(JSON.parse(line));
    } catch { /* something it printed */ }
    if (!run || !m) return;
    this.heard++;
    switch (m.type) {
      case 'steps': {
        const was = currentStep(run);
        // Started again, it goes back over what's on file, step by step: one that was done stays done here meanwhile.
        run.steps = stepsFrom(m.steps).map((s, i) => (run.steps[i].status === 'done' ? run.steps[i] : s));
        if (run.steps.some((s) => s.id === 'train' && s.done)) run.began = true;
        this.look();
        if (currentStep(run) !== was) this.changed();
        else this.moved();
        return;
      }
      case 'ask': {
        this.asks.push({ id: num(m.id, -1), system: str(m.system), user: str(m.user) });
        return this.pump();
      }
      case 'train':
        run.cost = Math.max(run.cost, num(m.cost));
        return this.moved();
      case 'log': return this.host.log(`Training: ${this.plain(str(m.text), key)}`);
      case 'pause': {
        const why = oneOf(m.why, WHYS, 'other');
        const text = this.plain(str(m.text), key);
        this.host.log(`Training is waiting (${why}). ${text}`.trim());
        if (why === 'price') {
          run.price = num(m.price);
          return this.pause(why, `${run.cost > 0 ? 'With what’s spent already, it' : 'It'} comes to ${dollars(run.price)} at Tinker. You were shown at most ${dollars(run.most ?? estimate(run.settings).dollars[1])}.`);
        }
        const halt = this.halt?.why === why ? this.halt : null;
        const known = halt?.until ? Date.parse(halt.until) : NaN;
        const guess = why === 'limit' ? this.waits.limit : why === 'network' ? this.waits.network : why === 'other' ? this.waits.other : 0;
        const until = known > Date.now() ? { at: known, guess: false } : guess ? { at: Date.now() + guess, guess: true } : undefined;
        // What can't be reached is worth saying only when this Mac is online.
        return this.pause(why, halt?.say || (why === 'other' || why === 'space' || (why === 'network' && this.host.online()) ? text : ''), until);
      }
      case 'done': return this.finished(m.model);
      case 'error':
        logError('Train Your Own', this.plain(str(m.raw) || str(m.text), key));
        return this.failed(this.plain(str(m.text), key));
    }
  }

  private finished(raw: unknown) {
    const run = this.run!;
    const model = modelFrom({ ...obj(raw), id: safeId(obj(raw)?.id) ?? run.id });
    if (!model) {
      logError('Train Your Own', 'it finished without saying where the model is');
      return this.failed();
    }
    this.work();
    this.stop();
    this.keepCompare(model.id);
    run.status = 'done';
    run.model = model.id;
    run.steps = run.steps.map((s) => ({ ...s, status: 'done' }));
    run.cost = Math.max(run.cost, model.cost);
    delete run.left;
    this.models = [...this.models.filter((m) => m.id !== model.id), model];
    this.changed();
    this.host.tell('Your model is trained', 'See how it did next to Codex, and pick what Query a Past You runs on.');
  }

  // Compare's moments, kept past the run's folder (the next run starts with an empty one).
  private keepCompare(id: string) {
    try {
      fs.copyFileSync(path.join(this.runDir, 'compare.json'), this.compareFile(id));
      fs.chmodSync(this.compareFile(id), 0o600);
    } catch { /* there's nothing to compare: the page says so */ }
  }

  private work() {
    if (this.run?.status !== 'running') return;
    const now = Date.now();
    this.run.worked += Math.max(0, Math.min(now - this.mark, 60_000)) / 1000; // (the Mac asleep isn't work)
    this.mark = now;
  }

  private look() {
    const run = this.run!;
    const s = run.steps[currentStep(run)];
    if (this.looks.step !== s.id) this.looks = { step: s.id, at: [] };
    const now = Date.now();
    if (now - (this.looks.at.at(-1)?.at ?? 0) >= Math.min(1000, this.waits.pace / 4)) this.looks.at.push({ at: now, done: s.done });
    while (this.looks.at.length > 2 && now - this.looks.at[0].at > PACE_OVER) this.looks.at.shift();
    run.left = s.status === 'running' ? paceLeft(this.looks.at, s.total, this.waits.pace) : undefined;
  }

  // ---------------------------------------------------------------- its Codex messages

  private answer(id: number, said: Record<string, unknown>) {
    this.child?.stdin?.write(`${JSON.stringify({ id, ...said })}\n`);
  }

  private pump() {
    while (this.asks.length && (this.halt || this.asking.size < AT_ONCE)) {
      const a = this.asks.shift()!;
      if (this.halt) this.answer(a.id, { error: this.halt.say || this.halt.why, why: this.halt.why, ...(this.halt.until ? { until: this.halt.until } : {}) });
      else void this.ask(a);
    }
  }

  private async ask(a: Asked) {
    const ctl = new AbortController();
    this.asking.set(a.id, ctl);
    try {
      const text = await this.host.complete(a.system, a.user, ctl.signal);
      if (ctl.signal.aborted) return;
      this.answer(a.id, { text });
    } catch (e) {
      if (ctl.signal.aborted) return;
      const x = e as Error & { detail?: string; fix?: AskFix };
      const no = this.host.allowed();
      const t: CodexTrouble = no ? { why: 'ai-off' } : codexTrouble(`${x.detail ?? ''}\n${x.message}`, new Date(), x.fix);
      this.answer(a.id, { error: this.plain(x.message), why: t.why, ...(t.until ? { until: t.until } : {}) });
      if (t.why === 'limit' || t.why === 'signin' || t.why === 'ai-off') this.halt ??= { ...t, say: no ?? (x.fix === 'install' ? 'Codex isn’t on this Mac anymore. It carries on once it is.' : '') };
      else logError('Train Your Own (a Codex message)', this.plain(`${t.why}: ${x.message}\n${x.detail ?? ''}`));
    } finally {
      if (this.asking.get(a.id) === ctl) this.asking.delete(a.id);
      if (!ctl.signal.aborted) this.pump();
    }
  }

  private dropAsks() {
    this.asks = [];
    for (const c of this.asking.values()) c.abort();
    this.asking.clear();
  }

  // ---------------------------------------------------------------- carrying on by itself

  // Waits are kept by the clock on the wall, so a Mac that slept through one goes on when it wakes.
  private tick() {
    if (Date.now() - this.swept >= this.waits.other) void this.sweep();
    const run = this.run;
    if (run?.status === 'running') return this.moved();
    const p = run?.status === 'paused' ? run.pause : undefined;
    if (!p) return;
    const due = !!p.until && Date.parse(p.until) <= Date.now();
    if (p.why === 'network' ? this.host.online() && (this.offline || due) : due) this.go();
  }

  // At launch: what a quit, a crash or a wait that's over since left.
  open() {
    if (this.host.readOnly) return;
    if (!this.run && fs.existsSync(this.runDir) && !fs.existsSync(path.join(this.runDir, 'result.json'))) this.clearRun(); // one that couldn't be deleted
    else void this.sweep();
    if (!this.run) return;
    const why = this.run.status === 'paused' ? this.run.pause?.why : undefined;
    if (this.run.status === 'running' || why === 'quit' || why === 'ai-off') return this.go();
    this.changed();
    this.tick();
    if (why === 'signin') void this.host.blocked().then((no) => !no && this.poke('signin'));
  }

  // What it was waiting for came: AI on, signed in, a key that works.
  poke(why: 'ai-off' | 'signin' | 'tinker-key') {
    if (why === 'tinker-key') void this.sweep();
    if (this.run?.status === 'paused' && this.run.pause?.why === why) this.go();
  }

  // AI turned off: nothing more goes to Codex.
  aiOff() {
    if (this.run?.status === 'running') this.pause('ai-off', '', undefined, true);
  }

  // The Tinker key removed: what needs it stops, and Query a Past You is back on Codex.
  keyGone() {
    this.using = null;
    if (this.run?.status === 'running') this.pause('tinker-key', NO_KEY, undefined, true);
    else this.changed();
  }

  // The Mac was asleep: its connections didn't live through that, so it's started again once the network's back. A training
  // step would be paid for again, though, and Tinker may well have it: that's left alone, unless nothing more is heard from it.
  woke() {
    if (this.run?.status !== 'running' || !this.child || this.resting) return;
    const again = () => {
      this.stop();
      this.startIn(this.waits.restart[0]);
    };
    if (!this.training) return again();
    const heard = this.heard;
    if (this.again) clearTimeout(this.again);
    const longer = this.run.settings.speed === 'free' ? 12 : 1; // there a step can wait an hour for its turn
    this.again = setTimeout(() => heard === this.heard && again(), this.waits.woken * longer);
  }

  quit() {
    this.quitting = true;
    if (this.training) { // it saves its place without the app, and is gone in two minutes at most
      this.child!.stdin!.write('{"stop": true}\n');
      this.tie?.kill();
      this.child = null;
    }
    if (this.run?.status === 'running') this.pause('quit');
    if (this.clock) clearInterval(this.clock);
    this.clock = null;
    this.stop();
  }

  // ---------------------------------------------------------------- deleting

  // The run and everything it saved: here, and the states it saved at Tinker. Not a trained model. Whether its folder is gone.
  private clearRun(): boolean {
    this.stop();
    const kept = this.models.map((m) => m.path);
    this.leftover = [...new Set([...this.leftover, ...this.pathsOf()])].filter((p) => !kept.includes(p));
    this.run = null;
    this.save(); // the addresses first: nothing else has them once the folder is gone
    void this.sweep();
    try {
      fs.rmSync(this.runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); // (its process, just ended, may have been writing)
      return true;
    } catch (e) {
      this.host.log(`Couldn't delete the run's folder: ${(e as Error).message}`);
      return false;
    }
  }

  // Deletes at Tinker what's deleted here. What it couldn't is tried again: at the next launch, with a new key, and now and then.
  private async sweep() {
    if (!this.leftover.length || this.sweeping || this.host.readOnly) return;
    this.sweeping = true;
    this.swept = Date.now();
    const paths = [...this.leftover];
    const key = this.host.key();
    let gone = false;
    try {
      gone = !!key && (await this.py<{ failed?: number }>(['delete'], { paths }, 5 * 60_000, key)).failed === 0;
      if (key && !gone) throw new Error('not all of it was deleted');
    } catch (e) {
      logError('Train Your Own (deleting what a run saved at Tinker)', this.plain((e as Error).message, key));
    }
    this.sweeping = false;
    if (gone) this.leftover = this.leftover.filter((p) => !paths.includes(p));
    this.undeleted = !gone;
    if (this.quitting) return;
    this.changed();
    if (gone) void this.sweep(); // what was added meanwhile
  }

  // What the run saved at Tinker, as its log says.
  private pathsOf(): string[] {
    try {
      return [...new Set(fs.readFileSync(path.join(this.runDir, 'train_log.jsonl'), 'utf8').match(/tinker:\/\/[^"\s\\]+/g) ?? [])];
    } catch {
      return [];
    }
  }

  // From Tinker, then from this Mac. here: this Mac only, when Tinker couldn't be asked and the person said to go on.
  private async remove(id: string, here: boolean): Promise<{ ok: true } | { error: string; here?: true }> {
    const model = this.models.find((m) => m.id === id);
    if (!model) return { ok: true };
    const last = this.run?.model === id; // its run's folder is still here, with the other states it saved
    if (!here) {
      const key = this.host.key();
      if (!key) return { error: 'Deleting it from Tinker needs your Tinker API key.', here: true };
      try {
        const r = await this.py<{ failed?: number; refused?: number }>(['delete'], { paths: [...new Set([model.path, ...(last ? this.pathsOf() : [])])] }, 5 * 60_000, key);
        if (num(r.refused)) return { error: 'Tinker doesn’t let your API key delete it, so it’s still there. Add the key it was trained with in AI Settings, then try again.', here: true };
        if (r.failed !== 0) throw new Error(`${num(r.failed)} not deleted`);
      } catch (e) {
        logError('Train Your Own (deleting a model at Tinker)', this.plain((e as Error).message, key));
        return { error: 'Tinker didn’t delete it, so it’s still there. Try again in a while.', here: true };
      }
    }
    this.models = this.models.filter((m) => m.id !== id);
    if (this.using === id) {
      this.using = null;
      this.own = goingRun(this.run); // back to Codex, but for another that's being trained
    }
    fs.rmSync(this.compareFile(id), { force: true });
    if (last && this.run?.model === id) {
      // From this Mac only, the model stays at Tinker, as was said; what else its run saved there goes when it can.
      this.leftover.push(...(here ? this.pathsOf().filter((p) => p !== model.path && !this.leftover.includes(p)) : []));
      this.run = null;
      fs.rmSync(this.runDir, { recursive: true, force: true });
    }
    this.changed();
    return { ok: true };
  }

  // ----------------------------------------------------------------

  // One of the pipeline's short commands: one JSON object in, one out.
  private py<T>(args: string[], stdin: unknown, timeoutMs: number, key: string | null = null): Promise<T> {
    return new Promise((resolve, reject) => {
      const p = this.spawn(args, key);
      let out = '';
      let err = '';
      const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
      p.stdout!.setEncoding('utf8').on('data', (d: string) => (out += d));
      p.stderr!.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-2000)));
      p.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      p.on('close', (code) => {
        clearTimeout(timer);
        try {
          const said = JSON.parse(out.trim().split('\n').at(-1) ?? '') as T & { error?: string };
          if (said.error) throw new Error(said.error);
          resolve(said);
        } catch (e) {
          reject(code === 0 ? e as Error : new Error(err.trim().split('\n').at(-1) || `exit ${code}`));
        }
      });
      p.stdin!.end(stdin === null ? '' : JSON.stringify(stdin));
    });
  }

  // Something it said, short, and never with the key in it.
  private plain(text: string, key: string | null = this.host.key()): string {
    return (key ? text.replaceAll(key, '(your key)') : text).replace(/\btml-[\w-]{8,}/g, '(your key)').trim().slice(0, 300);
  }
}
