// What a card in Your Sources draws (renderer/source_faces.tsx), worked out from the records it was given: its own, then
// what goes with it (py/glance.py cards: the messages round it, the photos from the same days, that day's other events).
// Each kind of record with a shape of its own gets a face; anything else, or one missing what its face needs, gets none
// and keeps the plain card.

import { byClock, msOf, wall } from './format.ts';
import { bubbleOf, type Bubble, phoneName } from './said.ts';
import type { SampleRecord } from './types.ts';

export type Said = { rowid: number; me: boolean; from: string; is: Bubble | { emoji: string } | { picture: number }; first: boolean; last: boolean };
export type Block = { title: string; top: number; height: number; mine: boolean }; // the day's hours are 0 to 1
export type FaceOf =
  | { face: 'chat'; who: string; others: string[] | null; said: Said[] } // others: a group's or a channel's members, as far as they're known
  | { face: 'call'; names: string[]; video: boolean; how: string; length: string | null; missed: boolean }
  | { face: 'photos'; rowids: number[]; video: boolean }
  | { face: 'mail'; who: string; to: boolean; subject: string; body: string }
  | { face: 'note'; title: string; body: string; yellow: boolean } // yellow: Notes' own, or Keep's
  | { face: 'doc'; name: string; ext: string; body: string }
  | { face: 'event'; title: string; where: string | null; day: string; all: boolean; hours: { label: string; top: number }[]; blocks: Block[] }
  | { face: 'todo'; list: string; items: { title: string; done: boolean }[] }
  | { face: 'song'; title: string; by: string | null }
  | { face: 'episode'; title: string; show: string }
  | { face: 'video'; title: string; by: string | null }
  | { face: 'site'; host: string; title: string }
  | { face: 'search'; q: string; before: string[] }
  | { face: 'commits'; repo: string; rows: { title: string; on: boolean }[] }
  | { face: 'terminal'; before: string[]; line: string }
  | { face: 'ai'; asked: string | null; reply: string | null }
  | { face: 'steps'; steps: number; day: string; more: string }
  | { face: 'sleep'; asleep: string; from: string; to: string; at: [number, number] } // at: where the night is between 6 pm and noon, 0 to 1
  | { face: 'screen'; total: string; apps: { name: string; time: string; of: number }[] }
  | { face: 'memo'; title: string; length: string; wave: number[] }
  | { face: 'money'; amount: string; names: string[]; line: string; what: string | null; under: string | null } // names: whose faces; what: what it was for
  | { face: 'people'; names: string[] }
  | { face: 'book'; title: string; by: string | null; read: number | null } // read: how much of it, 0 to 1
  | { face: 'quote'; text: string; from: string | null }
  | { face: 'post'; text: string; title: string | null; where: string | null; likes: number }
  | { face: 'route'; from: string; to: string }
  | { face: 'place'; name: string; where: string | null };

// ---- Small things several faces say

const words = (s?: string | null) => (s ?? '').trim();
const one = (s?: string | null) => words(s).replace(/\s+/g, ' ');
const num = (x: unknown): number => (typeof x === 'number' ? x : typeof x === 'string' && x.trim() ? Number(x) : NaN);
const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
const wholeDay = (r: SampleRecord) => r.meta.all_day === true || /^\d{4}-\d\d-\d\d(T00:00:00Z?)?$/.test(r.ts ?? '');
const inOrder = (rs: SampleRecord[]) => [...rs].sort((a, b) => msOf(a.ts) - msOf(b.ts) || a.rowid - b.rowid);

// A call's or a recording's length, as the phone shows it: "0:47", "32:11", "1:04:09".
export function clock(seconds: number): string {
  const s = Math.round(seconds), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
// "43 min", "2 h", "6 h 12 min"
export function spent(minutes: number): string {
  const n = Math.round(minutes), h = Math.floor(n / 60), m = n % 60;
  return !h ? `${m} min` : m ? `${h} h ${m} min` : `${h} h`;
}
const timeOf = (ts?: string | null) => byClock(ts, { hour: 'numeric', minute: '2-digit' }, 'en-US');

// A record's text without what its title already says ("Borderline — Tame Impala — The Slow Rush (Spotify)" under
// "Borderline" is "Tame Impala — The Slow Rush"), or nothing when that's all it was.
export function besides(title?: string | null, text?: string | null): string | undefined {
  let t = (text ?? '').trim();
  if (!t) return undefined;
  if (title && t.toLowerCase().startsWith(title.trim().toLowerCase())) t = t.slice(title.trim().length).replace(/^[\s—–:·,-]+/, '');
  t = t.replace(/\s*\((Spotify|YouTube|YouTube Music|Google|Search)\)$/i, '').trim();
  return t && t.toLowerCase() !== (title ?? '').trim().toLowerCase() ? t : undefined;
}

// Who something was with, by name: a number with no name as Contacts writes it; "Someone" when there's nothing to say.
const nameOf = (s?: string | null) => {
  const t = one(s).replace(/^"(.*)"$/, '$1');
  return !t || /^(unknown|none|null)$/i.test(t) ? '' : phoneName(t);
};

// ---- A stretch of a conversation

// Up to three emoji and nothing else, which Messages draws large, without a bubble.
const onlyEmoji = (s: string) => /^[\p{Extended_Pictographic}\p{Emoji_Component}\s]+$/u.test(s) && /\p{Extended_Pictographic}/u.test(s)
  && [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s.trim())].filter((g) => g.segment.trim()).length <= 3;

function saidIn(r: SampleRecord): Said['is'] {
  if (r.meta.picture && r.meta.picture !== 'false') return { picture: r.rowid };
  const b = bubbleOf(r.text || r.title || '');
  return 'text' in b && onlyEmoji(b.text) ? { emoji: b.text.trim() } : b;
}

// How tall a message is on the narrowest card, about: a line holds 19 letters, or half as many characters of Chinese,
// Japanese or Korean, and at most three lines are shown.
const LINE = 19;
const linesOf = (s: string) => Math.min(3, s.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil([...l].reduce((w, c) => w + (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u.test(c) ? 2 : 1), 0) / LINE)), 0));
function tall(is: Said['is']): number {
  if ('emoji' in is) return 32;
  if ('picture' in is) return 74;
  return 10 + 15.5 * ('text' in is ? linesOf(is.text) : 1);
}
const ROOM = 136; // what there is for them on a card

// Which of the messages round one to show: a run of them with it among them, no more than fit, both sides of it if it
// can, up to four.
export function stretch(all: SampleRecord[], at: number): Said[] {
  const seen = inOrder(all).map((r) => ({ rowid: r.rowid, me: r.is_me, from: r.is_me ? 'You' : nameOf(r.author) || nameOf(r.thread_name) || 'Someone', is: saidIn(r) }));
  const mid = seen.findIndex((m) => m.rowid === at);
  let best: typeof seen = [seen[mid]], points = -1;
  for (let a = Math.max(0, mid - 3); a <= mid; a++) {
    for (let b = mid; b < Math.min(seen.length, a + 4); b++) {
      const part = seen.slice(a, b + 1);
      const room = part.reduce((n, m, i) => n + tall(m.is) + (i ? (part[i - 1].from === m.from ? 2 : 7) : 0), 0);
      if (part.length > 1 && room > ROOM) continue;
      const both = part.some((m) => m.me) && part.some((m) => !m.me);
      const p = part.length + (both ? 3 : 0) + (b > mid ? 0.5 : 0); // an answer to it, before what led to it
      if (p > points) [best, points] = [part, p];
    }
  }
  return best.map((m, i) => ({ ...m, first: best[i - 1]?.from !== m.from, last: best[i + 1]?.from !== m.from }));
}

function chat(r: SampleRecord, rs: SampleRecord[]): FaceOf | null {
  const said = stretch(rs, r.rowid);
  if (rs.every((x) => !words(x.text) && !x.meta.picture)) return null;
  const from = [...new Set(rs.filter((x) => !x.is_me).map((x) => nameOf(x.author)).filter(Boolean))];
  const named = nameOf(r.thread_name);
  const who = named || from.join(', ') || (r.is_me ? '' : 'Someone');
  if (!who) return null;
  // Several people: more than one wrote, or the conversation goes by a name no one in it has.
  const group = from.length > 1 || r.meta.group === true || named.includes('#') || (!!named && from.length === 1 && from[0].toLowerCase() !== named.toLowerCase());
  return { face: 'chat', who, others: group ? from : null, said };
}

// ---- The rest, one each

function call(r: SampleRecord): FaceOf | null {
  const secs = num(r.meta.seconds); // NaN when it isn't said
  const type = str(r.meta.type) || str(r.meta.mode);
  const all = str(r.meta.with).split(/,\s*/).map(nameOf).filter((n) => n && !/^(me|you)$/i.test(n));
  const lead = nameOf(r.thread_name) || (r.is_me ? '' : nameOf(r.author)) || all[0];
  const names = all.length > 1 ? all : lead ? [lead] : [];
  const video = /video/i.test(type);
  const gone = !(secs > 0) && (r.meta.direction === 'missed' || (secs === 0 && !r.is_me));
  return { face: 'call', names, video, length: secs > 0 ? clock(secs) : null, missed: gone,
    how: gone ? 'Missed' : secs === 0 ? 'No answer' : (/^(call|audio|direct)?$/i.test(type) ? 'Call' : type.replace(/^facetime video$/i, 'FaceTime')) };
}

function mail(r: SampleRecord): FaceOf | null {
  const subject = one(r.title);
  const person = (s: string) => nameOf(s.replace(/\s*<[^>]*>/, '').split(',')[0]) || s.replace(/[<>]/g, '').trim();
  const who = r.is_me ? person(str(r.meta.with)) : nameOf(r.author) || person(str(r.meta.from));
  const body = one(besides(r.title, r.text)).replace(/^[-\s]+/, '');
  if (!who || (!subject && !body)) return null;
  return { face: 'mail', who, to: r.is_me, subject: subject || 'No subject', body };
}

function note(r: SampleRecord): FaceOf | null {
  const text = words(r.text);
  const title = one(r.title) || text.split('\n')[0];
  if (!title) return null;
  // Notes names a note by its first line, cut short when it's long: then the line itself is what to show.
  const first = one(text.split('\n')[0]);
  const cut = first.length > title.length && first.toLowerCase().startsWith(title.replace(/…$/, '').toLowerCase());
  const body = cut ? text.slice(text.indexOf('\n') < 0 ? text.length : text.indexOf('\n')) : besides(title, text) ?? '';
  return { face: 'note', title: cut ? first : title, body: body.replace(/\n{2,}/g, '\n').trim(), yellow: /notes|keep/.test(r.source) };
}

function doc(r: SampleRecord): FaceOf | null {
  const name = one(r.title);
  if (!name) return null;
  const at = /^(.+)\.([a-z0-9]{1,8})$/i.exec(name);
  return { face: 'doc', name: at ? at[1] : name, ext: (at?.[2] ?? str(r.meta.ext).replace(/^\./, '')).toUpperCase(), body: words(besides(r.title, r.text)) };
}

// The day, with a few of its hours and the event at its own; the day's other events beside it, in place too.
function event(r: SampleRecord, rs: SampleRecord[]): FaceOf | null {
  const title = one(r.title);
  const all = wholeDay(r);
  const day = (all ? r.ts?.slice(0, 10) : r.ts) ?? '';
  const start = wall(day);
  if (!title || !start) return null;
  const where = one(str(r.meta.location)) || null;
  if (all) return { face: 'event', title, where, day, all, hours: [], blocks: [] };
  const midnight = new Date(start);
  midnight.setUTCHours(0, 0, 0, 0);
  const hourOf = (d: Date) => (d.getTime() - midnight.getTime()) / 3600_000;
  const span = (x: SampleRecord): [number, number] | null => {
    const a = wall(x.ts), b = wall(x.ts_end);
    if (!a || wholeDay(x)) return null;
    const s = hourOf(a);
    return s < 0 || s >= 24 ? null : [s, Math.min(24, Math.max(s + 0.5, b ? hourOf(b) : s + 1))];
  };
  const [s, e] = span(r)!;
  // Three and a half hours of it or more, starting a little before the hour it's in (enough for that hour's name).
  const hour = Math.min(Math.floor(s), 21), to = Math.min(24, Math.max(hour + 3.15, e + 0.4)), from = hour - Math.max(0.35, (to - hour) * 0.07);
  const place = (h: number) => (h - from) / (to - from);
  const step = Math.max(1, Math.ceil((to - from) / 4.5)), first = Math.max(0, Math.ceil(from));
  const hours = Array.from({ length: 25 - first }, (_, i) => first + i).filter((h) => place(h) < 0.93 && (h - first) % step === 0) // the last one's name whole too
    .map((h) => ({ label: new Date(2020, 0, 1, h).toLocaleTimeString('en-US', { hour: 'numeric' }), top: place(h) }));
  const block = (x: SampleRecord, at: [number, number]): Block => ({ title: one(x.title), top: place(Math.max(from, at[0])), height: place(Math.min(to, at[1])) - place(Math.max(from, at[0])), mine: x === r });
  const blocks = [block(r, [s, e])];
  for (const x of inOrder(rs)) {
    const at = x === r || !one(x.title) ? null : span(x);
    if (!at || at[1] <= from || at[0] >= to || at[1] - at[0] > 12) continue;
    const b = block(x, at);
    if (blocks.every((y) => b.top >= y.top + y.height - 0.001 || b.top + b.height <= y.top + 0.001)) blocks.push(b);
  }
  return { face: 'event', title, where, day, all, hours, blocks };
}

const LISTENED = /^(spotify|apple_music|soundcloud|pandora|tidal|deezer|last_fm|podcasts|phone_(spotify|music|applemusic).*)$/;
function played(r: SampleRecord): FaceOf | null {
  const title = one(r.title) || one(r.text);
  if (!title) return null;
  const m = r.meta, app = `${str(m.app)} ${str(m.product)} ${str(m.service)}`;
  const show = one(str(m.show));
  const rest = one(besides(r.title, r.text));
  if (r.kind === 'listen' || show || /podcast/i.test(app)) return { face: 'episode', title, show: show || one(r.thread_name) || one(str(m.artist)) || '' };
  const topic = / - topic$/i.test(rest); // YouTube Music's own channel for an artist
  if (r.kind === 'song' || LISTENED.test(r.source) || topic || /music|spotify|tidal|pandora/i.test(app)) {
    return { face: 'song', title, by: one(str(m.artist)) || rest.replace(/ - topic$/i, '').split(' — ')[0] || null };
  }
  // A show's episode: "The Bear: Season 2: Episode 6" is The Bear, Season 2, Episode 6.
  const parts = title.split(/:\s+/);
  const at = parts.findIndex((p, i) => i > 0 && /^(season|series|part|episode|limited series|chapter)\b/i.test(p));
  if (at > 0) return { face: 'video', title: parts.slice(0, at).join(': '), by: parts.slice(at).join(', ') };
  return { face: 'video', title, by: one(str(m.artist)) || (/^(netflix|youtube|hulu|disney|prime video|watched)\b/i.test(rest) ? null : rest) || null };
}

function site(r: SampleRecord): FaceOf | null {
  try {
    const u = new URL(r.url ?? '');
    const host = u.hostname.replace(/^www\./, '');
    return !/^https?:$/.test(u.protocol) || !host ? null : { face: 'site', host, title: one(r.title) || host };
  } catch {
    return null;
  }
}
// A site's name as its logo is filed under it: "en.wikipedia.org" is wikipedia, "bbc.co.uk" bbc.
export function siteName(host: string): string {
  const p = host.split('.');
  const i = p.length > 2 && p[p.length - 1].length === 2 && /^(co|com|org|net|ac|gov|edu)$/.test(p[p.length - 2]) ? p.length - 3 : p.length - 2;
  return p[Math.max(0, i)];
}

function commits(r: SampleRecord, rs: SampleRecord[]): FaceOf | null {
  const line = (x: SampleRecord) => one(x.title) || words(x.text).split('\n')[0];
  const repo = (str(r.meta.repo) || one(r.thread_name)).split('/').filter(Boolean).pop() ?? '';
  if (!line(r) || !repo) return null;
  return { face: 'commits', repo, rows: inOrder(rs).reverse().filter((x) => line(x)).slice(0, 4).map((x) => ({ title: line(x), on: x === r })) };
}

function assistant(r: SampleRecord, rs: SampleRecord[]): FaceOf | null {
  const all = inOrder(rs), at = all.indexOf(r);
  const ask = r.is_me ? r : all.slice(0, at).reverse().find((x) => x.is_me);
  const reply = r.is_me ? all.slice(at + 1).find((x) => !x.is_me) : r;
  // What's written as Markdown is read as words here: no stars, hashes or fences.
  const plain = (x?: SampleRecord) => words(x?.text).replace(/^```.*$/gm, '').replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*]\s+/gm, '• ').replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\n{2,}/g, '\n').trim() || null;
  const f = { face: 'ai' as const, asked: one(plain(ask)) || null, reply: plain(reply) };
  return f.asked || f.reply ? f : null;
}

function steps(r: SampleRecord): FaceOf | null {
  const n = num(r.meta.steps), km = num(r.meta.distance_km), up = num(r.meta.flights);
  const day = byClock(r.ts?.slice(0, 10), { weekday: 'long', month: 'short', day: 'numeric' }, 'en-US');
  if (!(n > 0) || !day) return null;
  return { face: 'steps', steps: n, day,
    more: [km > 0 ? `${km.toFixed(1)} km` : '', up > 0 ? `${up} ${up === 1 ? 'flight' : 'flights'}` : ''].filter(Boolean).join(' · ') };
}

function sleep(r: SampleRecord): FaceOf | null {
  const a = wall(r.ts), b = wall(r.ts_end);
  const min = num(r.meta.asleep_min) || num(r.meta.in_bed_min) || (a && b ? (msOf(r.ts_end) - msOf(r.ts)) / 60_000 : NaN);
  if (!a || !b || !(min > 0) || min > 24 * 60) return null;
  const since6 = (d: Date) => (d.getUTCHours() + d.getUTCMinutes() / 60 + 6) % 24 / 18;
  const [x, y] = [since6(a), since6(b)];
  return { face: 'sleep', asleep: spent(min), from: timeOf(r.ts), to: timeOf(r.ts_end), at: x < y && y <= 1 ? [x, y] : [0, 1] }; // a nap, or a night shift's day: the whole line
}

function screen(r: SampleRecord): FaceOf | null {
  let used: [string, number][] = [];
  try {
    used = (JSON.parse(str(r.meta.apps)) as [string, number][]).filter(([a, n]) => a && n > 0);
  } catch { /* none said */ }
  if (!used.length) return null;
  const most = used[0][1];
  return { face: 'screen', total: spent(num(r.meta.total) || used.reduce((n, x) => n + x[1], 0)), apps: used.slice(0, 4).map(([name, n]) => ({ name, time: n < 60 ? `${n}m` : `${Math.floor(n / 60)}h${n % 60 ? ` ${n % 60}m` : ''}`, of: n / most })) };
}

// A recording's shape: not its own sound, which isn't read, but the same each time for the same recording.
export function wave(seed: string, n = 44): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const next = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9 | 0) >>> 0) / 2 ** 32;
  const [a, b, c] = [next() * 6, next() * 6, 0.3 + next() * 0.25];
  return Array.from({ length: n }, (_, i) => {
    const said = 0.55 + 0.3 * Math.sin(i * c + a) + 0.25 * Math.sin(i * c * 2.3 + b); // words, and the breaths between
    return Math.max(0.06, Math.min(1, said * (0.3 + 0.7 * next())));
  });
}

function memo(r: SampleRecord): FaceOf | null {
  const secs = num(r.meta.seconds) || 0;
  const title = one(r.title);
  if (!title && !secs) return null;
  return { face: 'memo', title: title || 'New Recording', length: clock(secs), wave: wave(`${r.source}:${r.rowid}:${title}`) };
}

// A person by their first name, where that's clear: two words, neither a shop's.
const SHOP = /^(shop|store|market|cafe|café|coffee|bakery|bar|grill|kitchen|pizza|restaurant|deli|salon|studio|club|gym|foods?|services?|group|team|house|inc|llc|co|ltd|the|dr|mr|mrs|ms)\.?$/i;
const short = (name: string) => {
  const w = name.split(' ');
  return w.length === 2 && w.every((x) => /^\p{Lu}[\p{L}'’-]+$/u.test(x) && !SHOP.test(x)) ? w[0] : name;
};

// What a payment came to, in its own currency.
function cash(n: number, currency: string): string {
  try {
    return Math.abs(n).toLocaleString('en-US', { style: 'currency', currency: currency || 'USD' });
  } catch { // not a currency's code
    return `${Math.abs(n).toFixed(2)} ${currency}`;
  }
}

// A payment between two people (Venmo's own columns), a cost shared (Splitwise's), one as it was written ("Maya Chen paid
// you $24.00 for concert tickets"), or an amount and who it was to.
function money(r: SampleRecord): FaceOf | null {
  const m = r.meta, n = num(m.amount), what = one(str(m.paid_for)) || null;
  const [payer, receiver] = [nameOf(str(m.payer)), nameOf(str(m.receiver))];
  if (payer || receiver) {
    // Whose it is isn't said, so both are named. Asked for, not yet paid, is only asked; one that fell through is plain.
    const asked = /^charge$/i.test(str(m.action)), done = !str(m.status) || /^settled$/i.test(str(m.status));
    if (!payer || !receiver || !(n > 0) || (!done && !(asked && /^pending$/i.test(str(m.status))))) return null;
    const [a, b] = asked ? [receiver, payer] : [payer, receiver];
    const [x, y] = short(a) === short(b) ? [a, b] : [short(a), short(b)];
    return { face: 'money', amount: cash(n, str(m.currency)), names: [a, b], line: `${x} ${!asked ? 'paid' : done ? 'charged' : 'asked'} ${y}`, what, under: null };
  }
  const group = one(str(m.shared_in)).replace(/^non-group expenses?$/i, ''), by = nameOf(str(m.added_by));
  if (n > 0 && what) return { face: 'money', amount: cash(n, str(m.currency)), names: [group || by || what], line: '', what, under: group || (by ? `Added by ${by}` : null) };
  const said = /^(.+?) (paid|charged|requested(?: from)?) (.+?) (-?[$£€¥]\s?[\d.,]+\d)(?: for (.+))?$/i.exec(one(r.text));
  if (said) {
    const [, a, verb, b, amount, why] = said;
    const you = (s: string) => /^you$/i.test(s);
    const who = nameOf(you(a) ? b : a) || 'Someone', did = /^paid$/i.test(verb) ? 'paid' : 'asked';
    return { face: 'money', amount: amount.replace(/\s/g, ''), names: [who], line: you(a) ? `You ${did} ${who}` : `${who} ${did} ${you(b) ? 'you' : nameOf(b)}`, what: why?.trim() || null, under: null };
  }
  const who = nameOf(str(m.merchant)) || nameOf(r.title);
  return n && who ? { face: 'money', amount: cash(n, str(m.currency)), names: [who], line: who, what: null, under: null } : null;
}

function book(r: SampleRecord): FaceOf | null {
  const title = one(r.title);
  const p = num(r.meta.progress);
  return title ? { face: 'book', title, by: one(str(r.meta.author)) || null, read: r.kind === 'read' ? 1 : p > 0 && p <= 1 ? p : null } : null;
}
function quote(r: SampleRecord): FaceOf | null {
  const text = words(r.text).split(/\nYour note:/)[0].trim().replace(/^“(.*)”$/s, '$1').trim();
  return text && !/^\[\w+\]$/.test(text) ? { face: 'quote', text: one(text), from: one(r.title) || null } : null;
}
function post(r: SampleRecord): FaceOf | null {
  const title = one(r.title), text = one(besides(r.title, r.text));
  if (!title && !text) return null;
  return { face: 'post', title: title && text ? title : null, text: text || title, where: /^r\//.test(one(r.thread_name)) ? one(r.thread_name) : null, likes: num(r.meta.likes) || 0 };
}
function route(r: SampleRecord): FaceOf | null {
  const from = one(str(r.meta.from)), to = one(str(r.meta.to));
  return from && to ? { face: 'route', from, to } : null;
}
function place(r: SampleRecord): FaceOf | null {
  const name = one(str(r.meta.place)) || one(r.title);
  const where = one(str(r.meta.address)) || one(str(r.meta.city)) || null;
  return name ? { face: 'place', name, where: where !== name ? where : null } : null;
}

// ---- Which face, from a card's records: its own first

export function faceOf(rs: SampleRecord[]): FaceOf | null {
  const r = rs[0];
  if (!r) return null;
  switch (r.kind) {
    case 'message': return chat(r, rs);
    case 'call': return call(r);
    case 'photo':
    case 'video': return { face: 'photos', rowids: [r, ...inOrder(rs.slice(1))].map((x) => x.rowid).slice(0, 4), video: r.kind === 'video' || r.meta.type === 'video' };
    case 'email': return mail(r);
    case 'note': return note(r);
    case 'document': return doc(r);
    case 'event': return event(r, rs);
    case 'reminder': {
      const items = inOrder(rs).map((x) => ({ title: one(x.title) || one(x.text), done: x.meta.completed === true })).filter((x) => x.title);
      return items.length ? { face: 'todo', list: one(r.thread_name) || 'Reminders', items: items.slice(0, 5) } : null;
    }
    case 'song':
    case 'listen':
    case 'media': return played(r);
    case 'visit':
    case 'bookmark': return site(r);
    case 'search': {
      const q = one(r.title) || one(r.text);
      return q ? { face: 'search', q, before: rs.slice(1).map((x) => one(x.title) || one(x.text)).filter(Boolean).slice(0, q.length > 36 ? 2 : 3) } : null;
    }
    case 'commit': return commits(r, rs);
    case 'command': return words(r.text) ? { face: 'terminal', line: one(r.text), before: inOrder(rs.slice(1)).map((x) => one(x.text)).filter(Boolean).slice(-4) } : null;
    case 'ai_turn': return assistant(r, rs);
    case 'health_day': return steps(r);
    case 'sleep': return sleep(r);
    case 'app_usage_day': return screen(r);
    case 'voice_memo': return memo(r);
    case 'transaction':
    case 'purchase':
    case 'payment': return money(r);
    case 'contact': {
      const names = rs.map((x) => one(x.title)).filter(Boolean);
      return names.length > 1 ? { face: 'people', names: names.slice(0, 7) } : null;
    }
    case 'book':
    case 'read': return book(r);
    case 'highlight': return quote(r);
    case 'post': return post(r);
    case 'directions': return route(r);
    case 'place':
    case 'place_visit':
    case 'place_lookup': return place(r);
    default: return null;
  }
}
