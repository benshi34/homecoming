// Query a Past You (once Query a Past You; "yourself" in the code), shared by the main process and the window: a model answers as you in one of your own chats, from
// your library as it stood at a time you pick ("which you"). The reply itself is made in desktop/py/yourself.py.

import type { AskFix, AskProvider } from './ask.ts';

// Someone you text, in one app: the chat is theirs alone (group chats aren't here yet). Or another you (self: which
// one), for a chat between two yous with no real thread: the you on the slider answers it (selfPerson).
export interface YPerson {
  id: string;
  name: string;
  source: string;
  app: string; // "iMessage", "WhatsApp"…
  thread: string;
  chat: string; // the chat's name, as the model is told it
  count: number; // messages in the chat before the time looked at
  last: string | null; // the last of them
  self?: string; // another you: NOW, or a year
}

// A photo of you (a record of your photo library) for one "which you": the window shows it cut to a square. face:
// where yours is in it (its centre from the top left and its width, as shares of the photo), when the library knows.
export interface YPortrait { rowid: number; id: string; face?: { x: number; y: number; size: number } }
// For each "which you", the photos of you to show for it, the one shown first: none taken after its day.
export type YPortraits = Record<string, YPortrait[]>;
// With no photo of you for any you, why (yourself.py faceless), for the window to say how to get one: no Photos library
// read, no names in General, nobody named in your photos, or people named but none with your names (names: the ones
// Photos has most, to pick yours from). name: the one to give your face in Photos. why null: there are photos of you.
export type YFaceless =
  | { why: null }
  | { why: 'no-photos' | 'no-names' }
  | { why: 'none-named'; name: string }
  | { why: 'other-names'; name: string; names: { name: string; photos: number }[] };

// A message of the real thread.
export interface YMessage { who: 'me' | 'them'; text: string; at: string }

export interface YLookup { tool: string; arg: string; rows: number; error?: string | null; seconds?: number | null; result: string }
// What the other you looked up to write its text, and how it read before it was put in your words (a chat between two yous).
export interface YTheirs { lookups: YLookup[]; draft?: string }

// What writes the replies: the AI picked for it, or your own trained model ('mine': Train Your Own).
export type YProvider = AskProvider | 'mine';
// Your own model as Query a Past You runs on it: path is its tinker:// address. The window gets it without that, with whether
// there's a Tinker key for it to answer with.
export interface YMine { id: string; path: string; trainedAt: string }
export type YMineView = Omit<YMine, 'path'> & { key: boolean };

export const DEFAULT_EXCHANGES = 1;
export const validExchangeCount = (n: number) => Number.isSafeInteger(n) && n > 0;
export type YInput = { text: string } | { topic: string; exchanges?: number };

// Their side (typed or generated), and the reply as you.
export interface YTurn {
  texts: { text: string; at: string }[];
  partner?: { topic: string; left?: number }; // present on model-written turns, including when the model chose the topic; left: the exchanges still to write when it started, with it
  theirs?: YTheirs; // another you's text, written by the model: its lookups
  at: string; // the reply's time, on the conversation's clock (the library is cut here)
  otherAt?: string; // with another you: the time on its clock (its library is cut here), kept to its day as `at` is
  startedAt: string; // when it was really asked
  endedAt?: string;
  provider: YProvider;
  model: string; // the AI's model; your own model's id
  trainedAt?: string; // when your own model was trained
  lookups: YLookup[];
  draft?: string; // the reply before it was put in your words, when that changed it
  reply?: string;
  error?: string;
  errorDetail?: string;
  fix?: AskFix;
  stopped?: boolean;
  kept?: YTurn; // while another is written: the reply it had, there again when no new one comes
  missed?: { error: string; errorDetail?: string; fix?: AskFix }; // writing another went wrong: the reply is the one from before
}

export interface YConversation {
  id: string;
  person: YPerson;
  version: string; // NOW, or a year: you on 15 December of it
  since: string; // when it began, on its clock: the real thread is what came before
  other?: { version: string; since: string }; // with another you: which, and when it began on that you's clock
  createdAt: string;
  updatedAt: string;
  turns: YTurn[];
}

// Whose text is being written ("partner": theirs), or what it's waiting for. Only a wait is said as it is; while a text is
// written, one of VERBS is.
export type YStage = 'preparing' | 'partner' | 'writing' | 'waiting';
export const PREPARING = 'Getting your library ready…';
export const WAITS: Partial<Record<YStage, string>> = {
  preparing: PREPARING,
  waiting: 'Waiting for your model…', // your own, when it's slow to answer
};

// Said one after another while a text is written, or an answer in Ask, in an order of their own each time: nonsense, on purpose
// (verbs.tsx shows them).
export const VERBS = [
  'Scramboozling', 'Chronoboozling', 'Reminiscing', 'Past-selfing', 'Nostalgizing', 'Time-noodling', 'Flashbacking', 'Rewinding',
  'Throwbacking', 'Déjà-vuing', 'Wormholing', 'Yesteryearing', 'Memory-laning', 'Era-hopping', 'Hindsighting', 'Re-cringing',
  'Paradoxing', 'Anachronizing', 'Self-excavating', 'Carbon-dating', 'Defrosting', 'Un-growing', 'Youngifying', 'Backdating',
  'Persona-fermenting', 'Me-mulating', 'Me-andering', 'Flux-capacitating', 'Unforgetting', 'Once-upon-a-timing', 'Yearbooking',
  'Way-back-whenning', 'Time-capsuling', 'Ghostwriting', 'Diary-diving', 'Younger-selfing', 'Autobiographing', 'Regretrospecting',
];
export const VERB_MS = 2400;

// Every verb once, shuffled.
export function verbs(random: () => number = Math.random): string[] {
  const deck = [...VERBS];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// What it looks up and its draft aren't sent to the window as they happen, or shown there: they're kept with the turn.
export type YEvent = { t: 'stage'; stage: YStage };
export type YPush = { id: string; turn: number; event?: YEvent; conversation?: YConversation };

export interface YOpened { conversation: YConversation | null; messages: YMessage[]; running: boolean; stage?: YStage; exchanges?: number } // exchanges: how many it was asked for, while they're written

// An idea for what to text as them (desktop/py/ideas.py): the text to put in the box, and what of yours it came from (why, '' for none). kind:
// your chat with them, photos of you two, a trip of yours, the day itself, or one of the study's everyday prompts.
export interface YIdea { text: string; why: string; kind: 'chat' | 'photos' | 'trip' | 'date' | 'everyday' | 'self' }
export const IDEAS_SHOWN = 3; // at once; Other Ideas shows the next ones, and after the last, the first again

// The ideas shown on this page of them.
export function ideasPage(ideas: YIdea[], page: number): YIdea[] {
  if (ideas.length <= IDEAS_SHOWN) return ideas;
  const pages = Math.ceil(ideas.length / IDEAS_SHOWN);
  const start = (((page % pages) + pages) % pages) * IDEAS_SHOWN;
  return ideas.slice(start, start + IDEAS_SHOWN);
}

export const NOW = 'now';
export const DAY = { month: 11, day: 15 }; // a past you is you on 15 December of the year: all of the year but its holidays

// The two things the page does, as its intro and its start page both name them.
export const MODES = { text: 'Query a Past You', simulate: 'Simulate a Conversation' };

// Which you there is to text: you now, then you on 15 December of each year back to the first your library has texts
// from. A year is there once its 15 December has passed.
export function versionsOf(years: number[], now: Date): string[] {
  const past = years.filter((y) => new Date(y, DAY.month, DAY.day).getTime() < now.getTime());
  return [NOW, ...past.sort((a, b) => b - a).map(String)];
}

const dayOf = (v: string) => new Date(Number(v), DAY.month, DAY.day).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

// "You now", "You on December 15, 2025": the date in full, so nobody takes it for the whole year or the year's end.
export function versionLabel(v: string): string {
  return v === NOW ? 'You now' : `You on ${dayOf(v)}`;
}

// Under its picture on the slider: the year, or "Now".
export function versionShort(v: string): string {
  return v === NOW ? 'Now' : v;
}

// In place of a picture, when there's no photo of you for it: the year as it's said ('21), or nothing for you now.
export function versionMark(v: string): string {
  return v === NOW ? '' : `\u2019${v.slice(-2)}`;
}

// What a past you knows, in a line over the thread.
export function versionNote(v: string): string | null {
  return v === NOW ? null : `You on ${dayOf(v)}. Knows nothing after that day.`;
}

// The time on a conversation's clock: now; or, for a past you, this time of day on that 15 December. Never at or
// before `after` (the last time on it): past midnight the day stays the 15th, and the clock only edges forward.
export function clockAt(version: string, real: Date, after?: string | null): Date {
  let t = version === NOW ? real : new Date(Number(version), DAY.month, DAY.day, real.getHours(), real.getMinutes(), real.getSeconds());
  if (after && t.getTime() <= Date.parse(after)) t = new Date(Date.parse(after) + 1000);
  return t;
}

// One conversation per person and version: changing which you starts another, so two times never share a thread.
export function conversationId(personId: string, version: string): string {
  return `${personId}-${version}`.replace(/[^\w-]/g, '');
}

// A reply as the texts it is: one a line.
export function bubbles(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean);
}

// The last time on a conversation's clock.
export function lastAt(c: YConversation | null): string | null {
  const t = c?.turns.at(-1);
  return t ? t.at : c?.since ?? null;
}

// ---------------------------------------------------------------- two yous

// Another you, as someone to text: the you on the slider answers, and the other's side is typed or written by the model
// as that you (desktop/py/selves.py).
export function selfPerson(v: string): YPerson {
  return { id: `self-${v}`, name: versionLabel(v), source: 'self', app: 'Another you', thread: '', chat: '', count: 0, last: null, self: v };
}

// The other you in a sentence: "you from 2021", "you now".
export function selfSaid(v: string): string {
  return v === NOW ? 'you now' : `you from ${v}`;
}

// Someone in a sentence: their name, or another you as said.
export const said = (p: YPerson) => (p.self ? selfSaid(p.self) : p.name);

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];

// How far apart two days are, as selves.py says it to the model: "a year", "four years", "almost five years".
export function gapWords(x: Date, y: Date): string {
  const [a, b] = x.getTime() <= y.getTime() ? [x, y] : [y, x];
  let years = b.getFullYear() - a.getFullYear();
  if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) years -= 1;
  const from = new Date(a.getFullYear() + years, a.getMonth(), a.getDate());
  const rest = Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime() - from.getTime()) / 86_400_000);
  const n = (k: number) => (k === 1 ? 'a year' : `${WORDS[k] ?? k} years`);
  if (rest > 300) return `almost ${n(years + 1)}`;
  if (years === 0) return rest >= 60 ? `${WORDS[Math.floor(rest / 30)]} months` : rest >= 30 ? 'a month' : rest === 1 ? 'a day' : `${rest} days`;
  return rest < 30 ? n(years) : `over ${n(years)}`;
}

export const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

// Under another you in the list: how far from the you on the slider, "Four years earlier".
export function selfGap(version: string, other: string, now: Date): string {
  const mine = clockAt(version, now);
  const theirs = clockAt(other, now);
  return `${cap(gapWords(mine, theirs))} ${theirs.getTime() < mine.getTime() ? 'earlier' : 'later'}`;
}

// Over a chat between two yous: who they are, and what each knows.
export function selvesNote(version: string, other: string): string {
  const one = versionLabel(version);
  return `${one} and ${versionLabel(other).replace(/^You/, 'you')}. Each knows only their own life so far.`;
}

// Ideas for what the other you might bring up: from a you before, what came since; from a you after, what's now.
export function selfIdeas(version: string, other: string, now: Date): YIdea[] {
  const across = `${cap(gapWords(clockAt(version, now), clockAt(other, now)))} between you`;
  const earlier = clockAt(other, now).getTime() < clockAt(version, now).getTime();
  const texts = earlier
    ? ['So how did it all turn out?', 'What should I be worried about?', 'Are you happy?', 'What changed the most?', 'Who do you see the most these days?', 'What would you tell me to do differently?']
    : ['What are you worried about right now?', 'Want to know how it turns out?', 'What are you hoping happens this year?', 'Who are you spending the most time with?', 'What do you think I’m like now?', 'There’s something I wish I’d known back then'];
  return texts.map((text) => ({ text, why: across, kind: 'self' }));
}

// A name's initials, as Contacts draws someone with no photo: its first and last words' first letters (words that
// start with a letter only); none when it has no such word, as a phone number.
export function initials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  if (!words.length) return '';
  const first = [...words[0]][0];
  const last = words.length > 1 ? [...words[words.length - 1]][0] : '';
  return (first + last).toUpperCase();
}
