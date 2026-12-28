// Query a Past You: you or a model write as someone you text. A model answers as you, from your library as it stood at a time
// you pick. The reply is made by desktop/py/yourself.py (the harness's own loop: the chat, lookups, a draft, the draft
// put in your words); this runs it, answers its model calls with the AI picked in AI Settings (text in, text out: the
// model has no tools, and every lookup runs in that Python on this Mac), and keeps the conversations. On your own trained
// model (Train Your Own) that Python asks it itself, at Tinker: there's no model call here but a simulated text of theirs.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AskFix, AskProvider } from '../shared/ask.ts';
import { bubbles, clockAt, conversationId, DEFAULT_EXCHANGES, lastAt, selfIdeas, validExchangeCount, type YConversation, type YEvent, type YFaceless, type YIdea, type YInput, type YLookup, type YMine, type YOpened, type YPerson, type YPortrait, type YPortraits, type YStage, type YTurn, versionsOf } from '../shared/yourself.ts';
import { lineSplitter } from './bridge.ts';
import { logError } from './errors.ts';
import { childEnv, type Paths } from './paths.ts';
import { tieToApp } from './tied.ts';

export interface YourselfHost {
  paths: Paths;
  dir: string; // the app's user data: conversations and the lookup file live under it
  name(): string | null; // the person's name: who the model is told it is
  picked(): { provider: AskProvider; model: string };
  mine(): YMine | null; // your own trained model, when the replies run on it; null: on the AI picked
  tinkerKey(): string | null; // what it answers with: only ever in the environment of the program that asks it
  // One model call with the AI picked: these instructions, this text, the reply. Its errors are in plain words, with
  // the agent's own under detail and a way forward under fix (Ask.complete). parts: the text, cut where each round of
  // lookups began (yourself.py's asker), for an agent that can send them as blocks the API's prompt cache keeps.
  complete(system: string, user: string, signal: AbortSignal, parts?: string[]): Promise<string>;
  send(channel: string, payload: unknown): void;
  log(line: string): void;
}

const LIMIT = 10 * 60_000; // a reply has ten minutes, as an answer in Ask does
const CHANGED = 'The selected AI changed. Try Again to continue with it.';
// What went wrong in the Python itself, said plainly; its own words go to errors.log.
const NOT_MADE = 'The reply couldn\'t be made. Try Again.';
const NOT_READ = 'Your library couldn\'t be read. Try again, or see Setup Checks.';
export const NO_TINKER_KEY = 'Your own model answers with your Tinker key. Add it in AI Settings.';
// What to do about something wrong at Tinker (py/inkling.py's Trouble), where there's something to do in AI Settings.
const TINKER_FIX: Record<string, AskFix> = { key: 'key', refused: 'key', gone: 'model' };
type Writer = Pick<YTurn, 'provider' | 'model' | 'trainedAt'>;
const found = (l: YLookup[] = []) => l.filter((x) => !x.error).map(({ tool, arg, result }) => ({ tool, arg, result }));
const CALL = 5 * 60_000; // and each model call five

export class Yourself {
  private host: YourselfHost;
  private running = new Map<string, { stop: AbortController; stage: YStage; exchanges: number }>();

  constructor(host: YourselfHost) {
    this.host = host;
  }

  private get script() {
    return path.join(path.dirname(this.host.paths.bridge), 'yourself.py');
  }

  private get folder() {
    return path.join(this.host.dir, 'yourself');
  }

  // The lookup file: when each record became known, beside the conversations and not in the library (it's made from
  // it, and made again whenever the library is rebuilt).
  private get known() {
    return path.join(this.folder, 'known.db');
  }

  private zone() {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  private py<T>(args: string[], stdin?: string, timeoutMs = 120_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const p = spawn(this.host.paths.python, ['-u', this.script, ...args], { cwd: this.host.paths.repo, env: childEnv(this.host.paths, process.env), stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
      const failed = (raw: string) => {
        logError(`Query a Past You (${args[0]})`, raw);
        reject(new Error(NOT_READ));
      };
      p.stdin.on('error', () => undefined); // a process that ended before reading it: "close" says how
      p.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
      p.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-2000)));
      p.on('error', (e) => {
        clearTimeout(timer);
        failed(e.message);
      });
      p.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) return failed(err.trim() || `exit ${code}`);
        let said: T & { error?: string };
        try {
          said = JSON.parse(out) as T & { error?: string };
        } catch (e) {
          return failed(`${(e as Error).message}\n${err}`);
        }
        if (said.error) reject(new Error(said.error)); // in plain words already
        else resolve(said);
      });
      p.stdin.end(stdin ?? '');
    });
  }

  // ---------------------------------------------------------------- the lookup file

  private building: Promise<void> | null = null;

  // Whether the lookup file is this library's as it is now: "ready", "stale", "missing" or "no-library". A quick look.
  async status(): Promise<string> {
    return (await this.py<{ state: string }>(['status', '--known', this.known])).state;
  }

  // Ready for lookups: made the first time, and again after the library is rebuilt (its row numbers change). One at a
  // time, whoever asks. making() is called only when it's being made, so "Getting your library ready" is said only
  // then, not on every reply. false: there's no library yet.
  async prepare(making?: () => void): Promise<boolean> {
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const state = await this.status();
    if (state === 'no-library') return false;
    if (state === 'ready') return true;
    making?.();
    this.building ??= this.py(['build', '--known', this.known], undefined, 30 * 60_000).then(() => undefined).finally(() => (this.building = null));
    await this.building;
    return true;
  }

  // ---------------------------------------------------------------- who, and which you

  async versions(now = new Date()): Promise<string[]> {
    return versionsOf((await this.py<{ years: number[] }>(['years'])).years, now);
  }

  async people(version: string, now = new Date()): Promise<YPerson[]> {
    return (await this.py<{ people: YPerson[] }>(['people', '--at', clockAt(version, now).toISOString()])).people;
  }

  // ---------------------------------------------------------------- a picture of each you

  // The photo you picked for a you, by the photo's own id (a row number changes when the library is rebuilt).
  private get picksFile() {
    return path.join(this.folder, 'portraits.json');
  }

  private picks(): Record<string, string> {
    try {
      const said = JSON.parse(fs.readFileSync(this.picksFile, 'utf8')) as unknown;
      return said && typeof said === 'object' ? Object.fromEntries(Object.entries(said).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {};
    } catch {
      return {};
    }
  }

  // Photos of you for each of these yous, the one to show first: none taken after its time on the conversation's
  // clock (now; or this time of day on its 15 December), so the picture is of the you who answers.
  async portraits(versions: string[], now = new Date()): Promise<YPortraits> {
    const cuts = Object.fromEntries(versions.filter((v) => /^(now|\d{4})$/.test(v)).map((v) => [v, clockAt(v, now).toISOString()]));
    if (!Object.keys(cuts).length) return {};
    return (await this.py<{ portraits: YPortraits }>(['portraits'], JSON.stringify({ cuts, picks: this.picks(), also: this.inPhotos() }))).portraits;
  }

  // With no photo of you for any you: why, and the names Photos has, to say how to get one.
  async faceless(): Promise<YFaceless> {
    return (await this.py<{ faceless: YFaceless }>(['faceless'], JSON.stringify({ also: this.inPhotos() }))).faceless;
  }

  // The name your face has in Photos, when it's none of the names in General: said here, and kept by Query a Past You alone, so it
  // finds your photos and never marks a message or a mail as yours. null forgets it.
  private get inPhotosFile() {
    return path.join(this.folder, 'photos-name.json');
  }

  inPhotos(): string[] {
    try {
      const said = JSON.parse(fs.readFileSync(this.inPhotosFile, 'utf8')) as { names?: unknown };
      return Array.isArray(said?.names) ? said.names.filter((n): n is string => typeof n === 'string' && !!n.trim()) : [];
    } catch {
      return [];
    }
  }

  setInPhotos(name: string | null) {
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const tmp = `${this.inPhotosFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ names: name?.trim() ? [name.trim()] : [] }), { mode: 0o600 });
    fs.renameSync(tmp, this.inPhotosFile);
  }

  // Each photo as a small square picture (a data URL by its row), cut round your face where the library knows it: made
  // on this Mac from the image of it here, and kept beside the conversations.
  async pictures(photos: YPortrait[]): Promise<Record<string, string>> {
    const want = photos.filter((p) => Number.isInteger(p?.rowid)).slice(0, 60).map((p) => ({ rowid: p.rowid, face: p.face }));
    if (!want.length) return {};
    return (await this.py<{ pictures: Record<string, string> }>(['pictures'], JSON.stringify({ photos: want, cache: path.join(this.folder, 'pictures') }))).pictures;
  }

  // A picture of each person you have one of (py/faces.py: the photo on their card, or the one they shared with you in
  // Messages, found by the number or email their chat is with; else their face from a photo Photos names them in), by
  // their id: made on this Mac and kept beside the conversations.
  async faces(people: YPerson[]): Promise<Record<string, string>> {
    const want = people.filter((p) => p && !p.self && typeof p.id === 'string' && typeof p.source === 'string' && typeof p.thread === 'string')
      .slice(0, 5000).map((p) => ({ id: p.id, source: p.source, thread: p.thread, name: typeof p.name === 'string' ? p.name : null }));
    if (!want.length) return {};
    return (await this.py<{ faces: Record<string, string> }>(['faces'], JSON.stringify({ people: want, cache: path.join(this.folder, 'faces') }))).faces;
  }

  pickPortrait(version: string, id: string) {
    if (!/^(now|\d{4})$/.test(version) || !id) return;
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const tmp = `${this.picksFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...this.picks(), [version]: id }), { mode: 0o600 });
    fs.renameSync(tmp, this.picksFile);
  }

  // ---------------------------------------------------------------- conversations

  private file(id: string) {
    return path.join(this.folder, `${id.replace(/[^\w-]/g, '')}.json`);
  }

  get(id: string): YConversation | null {
    try {
      const conv = JSON.parse(fs.readFileSync(this.file(id), 'utf8')) as YConversation;
      const last = conv.turns.at(-1);
      if (last && !last.endedAt && !this.running.has(id)) { // app closed mid-turn
        if (last.kept) conv.turns[conv.turns.length - 1] = last.kept;
        else last.stopped = true;
      }
      return conv;
    } catch {
      return null;
    }
  }

  // Everything typed and written, kept: each turn as it ends (a reply written again is a new line, the one before it
  // stays), and each Start Over, one JSON line apiece in yourself/log.jsonl; a conversation Started Over is moved to
  // yourself/archive/ whole, not deleted. On this Mac only, beside the conversations: for reading back what you said to
  // the model and what it said, after the conversation itself is gone.
  private get logFile() {
    return path.join(this.folder, 'log.jsonl');
  }

  private log(entry: Record<string, unknown>) {
    try {
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    } catch (e) {
      this.host.log(`Query a Past You couldn't add to its log: ${(e as Error).message}`);
    }
  }

  private logTurn(conv: YConversation, index: number, again: boolean) {
    const t = conv.turns[index];
    this.log({
      event: 'turn', at: t.endedAt, conversation: conv.id, person: { name: conv.person.name, source: conv.person.source, thread: conv.person.thread },
      version: conv.version, other: conv.other?.version, turn: index, again, typed: t.partner ? undefined : t.texts, generated: t.partner ? t.texts : undefined, topic: t.partner?.topic,
      reply: t.reply ?? null, draft: t.draft ?? null, error: t.error ?? null, stopped: !!t.stopped,
      provider: t.provider, model: t.model, startedAt: t.startedAt, lookups: t.lookups.map((l) => ({ tool: l.tool, arg: l.arg, rows: l.rows, error: l.error ?? null })),
      ...(t.theirs && { theirs: { lookups: t.theirs.lookups.map((l) => ({ tool: l.tool, arg: l.arg, rows: l.rows, error: l.error ?? null })), draft: t.theirs.draft ?? null } }),
    });
  }

  private save(c: YConversation) {
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const tmp = `${this.file(c.id)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(c), { mode: 0o600 });
    fs.renameSync(tmp, this.file(c.id));
  }

  // The chat with one person, for one you: the real thread as it stood (when the conversation began, or now on that
  // you's clock), and what's been typed since.
  async open(person: YPerson, version: string, now = new Date()): Promise<YOpened> {
    const id = conversationId(person.id, version);
    if (person.self) { // two yous: no real thread between them
      const active = this.running.get(id);
      return { conversation: this.get(id), messages: [], running: !!active, stage: active?.stage, exchanges: active?.exchanges };
    }
    const conversation = this.get(id);
    const at = conversation?.since ?? clockAt(version, now).toISOString();
    const { messages } = await this.py<{ messages: YOpened['messages'] }>(['thread'], JSON.stringify({ person, at, zone: this.zone(), name: this.host.name() ?? 'Me' }));
    // Model turns may advance while the real thread is loading.
    const latest = this.get(id);
    const active = this.running.get(id);
    return { conversation: latest, messages, running: !!active, stage: active?.stage, exchanges: active?.exchanges };
  }

  // Ideas for what to text as them (desktop/py/ideas.py), as of when the conversation began (or now on that you's
  // clock): the chat, photos of you two and the day itself as they were for that you, then the everyday prompts.
  async ideas(person: YPerson, version: string, now = new Date()): Promise<YIdea[]> {
    if (person.self) return selfIdeas(version, person.self, now);
    const at = this.get(conversationId(person.id, version))?.since ?? clockAt(version, now).toISOString();
    const job = { person, at, version, zone: this.zone(), name: this.host.name() ?? 'Me', also: this.inPhotos() };
    return (await this.py<{ ideas: YIdea[] }>(['ideas'], JSON.stringify(job))).ideas;
  }

  // Start Over: what was typed and answered is gone; the real thread is as it was.
  reset(id: string) {
    this.stop(id);
    this.running.delete(id);
    const conv = this.get(id);
    if (!conv) return;
    const at = new Date().toISOString();
    const kept = path.join(this.folder, 'archive', `${path.basename(this.file(id), '.json')}-${at.replace(/[:.]/g, '-')}.json`);
    fs.mkdirSync(path.dirname(kept), { recursive: true, mode: 0o700 });
    fs.renameSync(this.file(id), kept);
    this.log({ event: 'start-over', at, conversation: id, person: { name: conv.person.name, source: conv.person.source, thread: conv.person.thread }, version: conv.version,
      turns: conv.turns.length, archived: path.relative(this.folder, kept) });
  }

  stop(id: string) {
    this.running.get(id)?.stop.abort();
  }

  // AI turned off: every reply under way stops.
  stopAll() {
    for (const r of this.running.values()) r.stop.abort();
  }

  // What answers as you: your own trained model, or the AI picked. A chat between two yous stays on the AI: your model
  // learned from chats with other people, each with your real messages with that person in front of it, and here there are none.
  private writer(person: YPerson): Writer {
    const own = person.self === undefined ? this.host.mine() : null;
    return own ? { provider: 'mine', model: own.id, trainedAt: own.trainedAt } : this.host.picked();
  }

  // What a reply is about to run on: your own model, the AI picked, or both (your model, with their side simulated by the
  // AI). For someone, or for the last turn of a conversation, to be made again.
  uses(a: { person?: YPerson; simulated?: boolean; id?: string }): { own: boolean; ai: boolean } {
    const conv = a.id ? this.get(a.id) : null;
    const person = conv?.person ?? a.person;
    const own = !!person && this.writer(person).provider === 'mine';
    return { own, ai: !own || (conv ? !conv.turns.at(-1)?.texts.length : !!a.simulated) };
  }

  // What you typed as them, and the reply started. Events go to the window as "yourself-event", then "yourself-done".
  send(person: YPerson, version: string, input: YInput, now = new Date()): YConversation {
    const exchanges = 'topic' in input ? input.exchanges ?? DEFAULT_EXCHANGES : 1;
    if (!validExchangeCount(exchanges)) throw new Error('Enter a whole number of exchanges of at least 1.');
    if (person.self !== undefined && (!/^(now|\d{4})$/.test(person.self) || person.self === version)) throw new Error('Pick another you to text.');
    const id = conversationId(person.id, version);
    if (this.running.has(id)) throw new Error('Still writing the last reply.');
    const real = now.toISOString();
    let conv = this.get(id);
    if (!conv) {
      const since = clockAt(version, now).toISOString();
      // Two yous: each on its own clock, both started now (the other's day, at this time of day).
      const other = person.self ? { version: person.self, since: clockAt(person.self, now).toISOString() } : undefined;
      conv = { id, person, version, since, ...(other && { other }), createdAt: real, updatedAt: real, turns: [] };
    }
    this.append(conv, input, this.writer(conv.person), now);
    this.go(conv, false, exchanges);
    return conv;
  }

  private append(conv: YConversation, input: YInput, writer: Writer, now: Date) {
    const at = clockAt(conv.version, now, lastAt(conv)).toISOString();
    const incoming = 'text' in input ? { texts: [{ text: input.text, at }] } : { texts: [], partner: { topic: input.topic } };
    // Another you's clock keeps to its own day by the same rule, so the days after it stay out of its library.
    const otherAt = conv.other && clockAt(conv.other.version, now, conv.turns.at(-1)?.otherAt ?? conv.other.since).toISOString();
    conv.turns.push({ ...incoming, at, ...(otherAt && { otherAt }), startedAt: now.toISOString(),
      provider: writer.provider, model: writer.model, ...(writer.trainedAt && { trainedAt: writer.trainedAt }), lookups: [] });
  }

  // The last reply again, in its place: one that failed or was stopped, or one you want another of.
  retry(id: string, now = new Date()): YConversation {
    const conv = this.get(id);
    const last = conv?.turns.at(-1);
    if (!conv || !last) throw new Error('There\'s nothing to try again.');
    if (this.running.has(id)) throw new Error('Still writing the last reply.');
    const { missed: _, ...had } = last;
    // Their text stays when it was written (only the reply is made again), and with it what the other you looked up.
    conv.turns[conv.turns.length - 1] = { texts: last.texts, partner: last.partner, ...(last.texts.length && last.theirs && { theirs: last.theirs }), at: last.at, otherAt: last.otherAt,
      startedAt: now.toISOString(), ...this.writer(conv.person), lookups: [], ...(last.reply && { kept: had }) };
    // One of several asked for that didn't come: it, and the rest after it.
    const left = last.reply ? 1 : last.partner?.left ?? 1;
    this.go(conv, true, left);
    return conv;
  }

  // exchanges: how many were asked for in all, of which remaining are still to write, this one with them.
  private go(conv: YConversation, again = false, exchanges = 1, remaining = exchanges) {
    const index = conv.turns.length - 1;
    const turn = conv.turns[index];
    if (turn.partner) turn.partner = { topic: turn.partner.topic, ...(remaining > 1 && { left: remaining }) };
    conv.updatedAt = turn.startedAt;
    this.save(conv);
    const stop = new AbortController();
    const state = { stop, stage: 'writing' as YStage, exchanges };
    this.running.set(conv.id, state);
    const emit = (event: YEvent, snapshot = false) => {
      if (this.running.get(conv.id) !== state || stop.signal.aborted) return;
      if (event.t === 'stage') state.stage = event.stage;
      this.host.send('yourself-event', { id: conv.id, turn: index, event, conversation: snapshot ? conv : undefined });
    };
    let tooLong = false;
    const limit = setTimeout(() => {
      tooLong = true;
      stop.abort();
    }, Number(process.env.UMP_ASK_LIMIT_MS || LIMIT));
    limit.unref();
    void this.reply(conv, turn, emit, stop.signal).catch((e: Error & { detail?: string; fix?: AskFix }) => {
      if (stop.signal.aborted) return;
      turn.error = e.message;
      turn.errorDetail = e.detail;
      turn.fix = e.fix;
    }).finally(() => {
      clearTimeout(limit);
      turn.endedAt = new Date().toISOString();
      turn.stopped = (stop.signal.aborted && !tooLong) || undefined;
      if (tooLong) turn.error = `It took more than ${Math.round(Number(process.env.UMP_ASK_LIMIT_MS || LIMIT) / 60_000)} minutes, so it was stopped. Try Again.`;
      if (turn.error || turn.stopped) turn.reply = undefined;
      conv.updatedAt = turn.endedAt;
      this.logTurn(conv, index, again);
      if (this.running.get(conv.id) !== state) return; // Start Over archived this run.
      this.running.delete(conv.id);
      // Another reply that didn't come: the one there was stays.
      const kept = turn.kept;
      delete turn.kept;
      if (kept && !turn.reply) conv.turns[index] = { ...kept, ...(turn.error && { missed: { error: turn.error, errorDetail: turn.errorDetail, fix: turn.fix } }) };
      if (turn.partner && turn.reply && remaining > 1) {
        this.append(conv, { topic: turn.partner.topic }, turn, new Date());
        this.go(conv, false, exchanges, remaining - 1);
        return;
      }
      this.save(conv);
      this.host.send('yourself-done', { id: conv.id, turn: index, conversation: conv });
    });
  }

  private async reply(conv: YConversation, turn: YTurn, emit: (e: YEvent, snapshot?: boolean) => void, signal: AbortSignal) {
    // What comes first: their message, when the AI writes it, or the reply. Said at once; "Getting your library ready"
    // only while the lookup file is made, then what comes first again.
    const first: YStage = turn.texts.length ? 'writing' : 'partner';
    let made = false;
    emit({ t: 'stage', stage: first }, true);
    const ready = await this.prepare(() => {
      made = true;
      emit({ t: 'stage', stage: 'preparing' });
    });
    if (!ready) throw new Error('There\'s no library yet: read some sources first.');
    if (signal.aborted) return;
    if (made) emit({ t: 'stage', stage: first });
    const changed = () => {
      const now = this.writer(conv.person);
      return now.provider !== turn.provider || now.model !== turn.model;
    };
    if (changed()) throw new Error(CHANGED);
    const own = turn.provider === 'mine' ? this.host.mine() : null;
    const key = own && this.host.tinkerKey();
    if (own && !key) throw Object.assign(new Error(NO_TINKER_KEY), { fix: 'key' });
    const job = {
      name: this.host.name() ?? 'Me', zone: this.zone(), person: conv.person, since: conv.since, at: turn.at, revise: true, ...(own && { mine: own.path }),
      partner: turn.texts.length ? undefined : turn.partner,
      ...(conv.other && { version: conv.version, other: conv.other, otherAt: turn.otherAt }),
      // Two yous: with what each looked up before, so asked again it still has it.
      turns: conv.turns.map((t) => ({ texts: t.texts, at: t.at, ...(t.otherAt && { otherAt: t.otherAt }), reply: t === turn ? null : t.reply ?? null,
        ...(conv.other && { lookups: found(t.lookups), theirs: { lookups: found(t.theirs?.lookups) } }) })),
    };
    // What a failed model call said, whole: the Python hears only its first line.
    const got: { failed: (Error & { detail?: string; fix?: AskFix }) | null; said: string | null; problem: string | null } = { failed: null, said: null, problem: null };
    await new Promise<void>((resolve, reject) => {
      const p = spawn(this.host.paths.python, ['-u', this.script, 'reply', '--known', this.known],
        { cwd: this.host.paths.repo, env: { ...childEnv(this.host.paths, process.env), ...(key && { TINKER_API_KEY: key }) }, stdio: ['pipe', 'pipe', 'pipe'] });
      tieToApp(p);
      let err = '';
      const kill = () => p.kill('SIGKILL');
      signal.addEventListener('abort', kill, { once: true });
      // A model's answer can come back just as Stop ends the process: nothing is written to one that's stopped, and a
      // write it never reads (EPIPE) is no error of the app's, as "close" says how it ended.
      p.stdin.on('error', () => undefined);
      const answer = (o: unknown) => {
        if (!signal.aborted && p.exitCode === null && p.stdin.writable) p.stdin.write(`${JSON.stringify(o)}\n`);
      };
      const split = lineSplitter((line) => {
        let e: { type?: string; id?: number; stage?: string; system?: string; user?: string; parts?: unknown; text?: string; side?: string; why?: string; detail?: string; raw?: string } & Partial<YLookup>;
        try {
          e = JSON.parse(line);
        } catch {
          return;
        }
        if (signal.aborted) return;
        if (e.type === 'model') {
          if (changed()) {
            answer({ id: e.id, error: CHANGED });
            return;
          }
          emit({ t: 'stage', stage: e.stage === 'partner' ? 'partner' : 'writing' });
          const user = String(e.user ?? '');
          // Only parts that are the text itself, joined: anything else, and the text goes whole.
          const parts = Array.isArray(e.parts) && e.parts.length && e.parts.every((x) => typeof x === 'string' && x) && e.parts.join('') === user ? e.parts as string[] : undefined;
          this.host.complete(String(e.system ?? ''), user, signal, parts)
            .then((text) => answer({ id: e.id, text }))
            .catch((x: Error) => {
              got.failed = x;
              answer({ id: e.id, error: x.message });
            });
        } else if (e.type === 'stage') { // your own model, about to write or slow to: there's no call here to turn down
          if (changed()) {
            got.problem = CHANGED;
            kill();
          } else emit({ t: 'stage', stage: e.stage === 'waiting' ? 'waiting' : 'writing' });
        } else if (e.type === 'partner') {
          // Another you's texts, one a line, as yours are; anyone else's, the one text.
          turn.texts = (conv.other ? bubbles(String(e.text)) : [String(e.text)]).map((text) => ({ text, at: turn.at }));
          this.save(conv); // Keep their text even if the reply is stopped or the app closes.
          emit({ t: 'stage', stage: 'writing' }, true);
        } else if (e.type === 'lookup') {
          const lookup: YLookup = { tool: String(e.tool), arg: String(e.arg ?? ''), rows: Number(e.rows ?? 0), error: e.error ?? undefined, seconds: e.seconds ?? undefined, result: String(e.result ?? '') };
          (e.side === 'theirs' ? (turn.theirs ??= { lookups: [] }) : turn).lookups.push(lookup); // theirs: the other you's
        } else if (e.type === 'draft') {
          (e.side === 'theirs' ? (turn.theirs ??= { lookups: [] }) : turn).draft = String(e.text ?? '');
        } else if (e.type === 'reply') got.said = String(e.text ?? '');
        else if (e.type === 'error') {
          got.problem = String(e.text ?? '');
          if (e.raw) logError('Query a Past You (reply)', e.raw);
          if (e.why) got.failed = Object.assign(new Error(got.problem), { detail: e.detail ?? undefined, fix: TINKER_FIX[e.why] });
        }
      });
      p.stdout.setEncoding('utf8').on('data', (d: string) => split.push(d));
      p.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-2000)));
      const failed = (raw: string) => {
        logError('Query a Past You (reply)', raw);
        reject(new Error(NOT_MADE));
      };
      p.on('error', (e) => failed(e.message));
      p.on('close', (code) => {
        split.end();
        signal.removeEventListener('abort', kill);
        if (code === 0 || signal.aborted || got.problem !== null) resolve();
        else failed(err.trim() || `exit ${code}`);
      });
      p.stdin.write(`${JSON.stringify(job)}\n`);
    });
    if (signal.aborted) return;
    if (got.problem !== null) throw got.failed ?? new Error(got.problem);
    if (!got.said?.trim()) throw new Error('It sent nothing back. Try Again.');
    turn.reply = got.said.trim();
    // The reply as first written is kept only when putting it in your words changed it.
    if (turn.draft?.trim() === turn.reply) turn.draft = undefined;
    if (turn.theirs?.draft !== undefined && bubbles(turn.theirs.draft).join('\n') === turn.texts.map((m) => m.text).join('\n')) turn.theirs.draft = undefined;
  }
}
