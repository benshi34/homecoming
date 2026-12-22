// Core Memories beyond its rules (py/explore.py core gives each moment a feeling by rules): the assistant picked in AI
// Settings reads the moments again when you ask it to, a feeling and a caption each, and you can recolor any moment
// yourself. Both are kept on this Mac, in a file of their own; a read-only library keeps them only while the app is open.
// Nothing here talks to an AI itself: main.ts checks AI is on and its data settings confirmed, then hands over `complete`.

import fs from 'node:fs';
import path from 'node:path';
import { type CoreAi, type CoreFeelings, type CoreMoment, coreRead, type Feeling, isFeeling } from '../shared/explore.ts';

// The request, as shown before it was built; the moments follow it, one to a line.
export const CORE_PROMPT = 'Below are moments from one person\'s life, found in their own library on their Mac. Most are a day or a trip: its date, where it was, '
  + 'who was there, what the photos show (Photos\' scene labels, and Photos\' own title if it made one), and up to 10 short texts from that day. Some are one '
  + 'conversation ("kind": "conversation"): its date, who it was with, and up to 20 texts from it, in order. For each moment, pick the one feeling it most '
  + 'likely held for this person: joy, love, calm, nerves, sadness or anger. Then write a caption of at most 8 words, in plain words, as a friend would title '
  + 'a photo album or a memory. No emoji. Don\'t add names, places or events that aren\'t in the moment. Reply with only a JSON object: '
  + '{"moments": [{"id": "...", "feeling": "joy", "line": "..."}]}';
export const CORE_AGAIN = 'Your last reply had no JSON object in it. Reply with only the JSON object itself, in your reply: no other text, and don\'t write it to a file.';
export const CORE_BATCH = 20; // moments to a request: a reply that long stays whole

// A moment as the request gives it: only what the request says it has, and nothing empty.
export function promptMoment(m: CoreMoment): Record<string, unknown> {
  if (m.talk) {
    return { id: m.id, kind: 'conversation', date: m.start, who: [m.talk.with], texts: m.talk.lines.slice(0, 20).map((t) => `${t.from}: ${t.text}`) };
  }
  const where = [m.place, m.country && m.country !== m.place ? m.country : null].filter(Boolean).join(', ');
  const out: Record<string, unknown> = {
    id: m.id,
    date: m.end && m.end !== m.start ? `${m.start} to ${m.end}` : m.start,
    where: where || undefined,
    who: m.people.length ? m.people.map((p) => p.name) : undefined,
    photos_show: m.scenes.length ? m.scenes : undefined,
    photos_title: m.photos_title || undefined,
    texts: m.texts.length ? m.texts.slice(0, 10).map((t) => `${t.from}: ${t.text}`) : undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

export const corePrompt = (moments: CoreMoment[]) => `${CORE_PROMPT}\n\nMoments:\n[\n${moments.map((m) => JSON.stringify(promptMoment(m))).join(',\n')}\n]`;

// A caption as it's kept: no emoji or quotes around it, one line, eight words at most.
export function cleanLine(s: string): string {
  const words = s.replace(/\p{Extended_Pictographic}|‍|️/gu, '').replace(/\s+/g, ' ').trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim().split(' ').filter(Boolean);
  return words.slice(0, 8).join(' ').replace(/[\s.,;:。—–-]+$/u, '').slice(0, 90);
}

// The feelings and captions in a reply, for the moments asked about only. A reply with no JSON object in it: null.
export function parseCoreReply(text: string, ids: Set<string>): Record<string, { feeling: Feeling; line: string }> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.indexOf('{'), end = body.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  let data: unknown;
  try {
    data = JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
  const list = (data as { moments?: unknown })?.moments;
  if (!Array.isArray(list)) return null;
  const out: Record<string, { feeling: Feeling; line: string }> = {};
  for (const x of list as Record<string, unknown>[]) {
    const id = typeof x?.id === 'string' ? x.id : null;
    const feeling = typeof x?.feeling === 'string' ? x.feeling.trim().toLowerCase() : null;
    if (!id || !ids.has(id) || !isFeeling(feeling)) continue;
    out[id] = { feeling, line: typeof x.line === 'string' ? cleanLine(x.line) : '' };
  }
  return out;
}

// Reads every moment, a batch at a time, keeping each batch's answers as they come (so turning AI off part way keeps
// what was read), each with what it read (coreRead). complete: one request, text in, text out.
export async function readMoments(moments: CoreMoment[], complete: (prompt: string) => Promise<string>,
  keep: (got: Record<string, CoreAi>) => void): Promise<number> {
  let n = 0;
  for (let i = 0; i < moments.length; i += CORE_BATCH) {
    const part = moments.slice(i, i + CORE_BATCH);
    const ids = new Set(part.map((m) => m.id));
    const prompt = corePrompt(part);
    let got = parseCoreReply(await complete(prompt), ids);
    if (!got) got = parseCoreReply(await complete(`${prompt}\n\n${CORE_AGAIN}`), ids);
    if (!got) throw new Error('The assistant didn’t answer in a form this can read. Try again.');
    keep(Object.fromEntries(Object.entries(got).map(([id, v]) => [id, { ...v, read: coreRead(part.find((m) => m.id === id)!) }])));
    n += Object.keys(got).length;
  }
  return n;
}

const empty = (): CoreFeelings => ({ ai: {}, by: null, at: null, mine: {}, hidden: [] });

// The file (null: kept while the app is open only).
export class CoreFeelingsFile {
  private state: CoreFeelings;
  private file: string | null;
  constructor(file: string | null) {
    this.file = file;
    this.state = empty();
    if (!file) return;
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<CoreFeelings>;
      const ai = Object.fromEntries(Object.entries(d.ai ?? {}).filter(([, v]) => isFeeling(v?.feeling))
        .map(([k, v]) => [k, { feeling: v.feeling, line: cleanLine(String(v.line ?? '')), ...(typeof v.read === 'string' ? { read: v.read } : {}) }]));
      const mine = Object.fromEntries(Object.entries(d.mine ?? {}).filter(([, v]) => isFeeling(v)));
      const hidden = Array.isArray(d.hidden) ? [...new Set(d.hidden.filter((x): x is string => typeof x === 'string'))] : [];
      this.state = { ai, mine, by: typeof d.by === 'string' ? d.by : null, at: typeof d.at === 'string' ? d.at : null, hidden };
    } catch {
      // none yet, or unreadable: start again
    }
  }

  get(): CoreFeelings {
    return { ai: { ...this.state.ai }, by: this.state.by, at: this.state.at, mine: { ...this.state.mine }, hidden: [...this.state.hidden] };
  }

  // What the assistant read: added to what it read before. Starting a new read (fresh): only the moments there are now.
  addAi(by: string, got: Record<string, CoreAi>, keepOnly?: Set<string>) {
    const ai = keepOnly ? Object.fromEntries(Object.entries(this.state.ai).filter(([k]) => keepOnly.has(k))) : this.state.ai;
    this.state = { ...this.state, ai: { ...ai, ...got }, by, at: new Date().toISOString() };
    this.save();
  }

  // Your own color for a moment; null: back to what it was given.
  recolor(id: string, feeling: Feeling | null) {
    const mine = { ...this.state.mine };
    if (feeling) mine[id] = feeling;
    else delete mine[id];
    this.state = { ...this.state, mine };
    this.save();
  }

  // Hide a moment from the page and the tile (and from the assistant), or show it again; null: show them all again.
  hide(id: string | null, hidden: boolean) {
    const now = new Set(id === null ? [] : this.state.hidden);
    if (id !== null) {
      if (hidden) now.add(id);
      else now.delete(id);
    }
    this.state = { ...this.state, hidden: [...now] };
    this.save();
  }

  // Forget what the assistant read (your own colors stay).
  clearAi() {
    this.state = { ...this.state, ai: {}, by: null, at: null };
    this.save();
  }

  private save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state));
    fs.renameSync(tmp, this.file);
  }
}
