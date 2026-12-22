// What was said in a Core Memory, laid out as Messages lays out a group chat (renderer/explore_core.tsx Said). The
// texts come from different conversations and days, so: in the order they were sent, a mark where the day or the
// conversation changes or an hour goes by, and runs of texts next to each other from one person, which share one name
// and picture. Also a bare link as its site's name, and a
// phone number with no name formatted the way Contacts shows it.

import type { CoreText } from './explore.ts';

export type SaidRun = { me: boolean; from: string; key: string | null; texts: CoreText[] };
// A mark: the time of the text after it ("YYYY-MM-DDTHH:MM", null when it has none), and whether the day changes there.
export type SaidBlock = { mark: { at: string | null; day: boolean } } | { run: SaidRun };

const dayOf = (t: CoreText) => t.at?.slice(0, 10) ?? '';
const minutes = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 60_000;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function saidBlocks(texts: CoreText[]): SaidBlock[] {
  const convo = (t: CoreText) => t.chat ?? `#${t.rowid}`;
  const order = texts.map((t, i) => ({ t, i })).sort((a, b) => cmp(a.t.at ?? '~', b.t.at ?? '~') || a.i - b.i).map((x) => x.t); // with no time, last
  const out: SaidBlock[] = [];
  let prev: CoreText | null = null;
  let run: SaidRun | null = null;
  for (const t of order) {
    const day = !prev || dayOf(prev) !== dayOf(t);
    const pause = !!(prev?.at && t.at && minutes(prev.at, t.at) >= 60);
    if (day || pause || convo(prev!) !== convo(t)) {
      out.push({ mark: { at: t.at, day } });
      run = null;
    }
    if (!run || run.me !== t.me || run.from !== t.from) {
      run = { me: t.me, from: t.from, key: t.key, texts: [] };
      out.push({ run });
    }
    run.texts.push(t);
    prev = t;
  }
  return out;
}

// A text that's only a link: its site's name, and for a map, the place or address it points to.
export type Link = { site: string; detail: string | null; map: boolean };
const SITES: [RegExp, string][] = [
  [/^(youtube\.com|m\.youtube\.com|youtu\.be)$/, 'YouTube'], [/^instagram\.com$/, 'Instagram'], [/^(open\.)?spotify\.com$/, 'Spotify'],
  [/^music\.apple\.com$/, 'Apple Music'], [/^(x|twitter)\.com$/, 'X'], [/^(vm\.)?tiktok\.com$/, 'TikTok'], [/^(m\.)?facebook\.com$/, 'Facebook'],
  [/^airbnb\.[a-z.]+$/, 'Airbnb'], [/^reddit\.com$/, 'Reddit'], [/^linkedin\.com$/, 'LinkedIn'], [/^venmo\.com$/, 'Venmo'],
  [/^amazon\.[a-z.]+$|^a\.co$/, 'Amazon'], [/^([a-z0-9-]+\.)?zoom\.us$/, 'Zoom'], [/^docs\.google\.com$/, 'Google Docs'],
  [/^drive\.google\.com$/, 'Google Drive'], [/^(photos\.google\.com|photos\.app\.goo\.gl)$/, 'Google Photos'], [/^(share\.)?icloud\.com$/, 'iCloud'],
];
export function linkOf(text: string): Link | null {
  const m = /^\s*((?:https?:\/\/|www\.)\S+)\s*$/i.exec(text);
  if (!m) return null;
  let u: URL;
  try {
    u = new URL(/^www\./i.test(m[1]) ? `https://${m[1]}` : m[1]);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const google = host === 'maps.google.com' || host === 'maps.app.goo.gl' || (/^google\.[a-z.]+$/.test(host) && u.pathname.startsWith('/maps'))
    || (host === 'goo.gl' && u.pathname.startsWith('/maps'));
  if (google || host === 'maps.apple.com') {
    const p = u.searchParams;
    const place = u.pathname.match(/\/place\/([^/]+)/)?.[1];
    const raw = p.get('q') ?? p.get('query') ?? p.get('address') ?? p.get('daddr') ?? (place ? decodeURIComponent(place) : null) ?? p.get('ll');
    const said = raw?.replace(/\+/g, ' ').replace(/\s+/g, ' ').trim() || null;
    const detail = !said ? null : /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(said) ? 'A pinned location' : said.length > 60 ? `${said.slice(0, 59).trimEnd()}…` : said;
    return { site: google ? 'Google Maps' : 'Apple Maps', detail, map: true };
  }
  const named = SITES.find(([rx]) => rx.test(host));
  return { site: named ? named[1] : host, detail: named ? host : null, map: false };
}

// What a bubble shows: the words; or a bare link as its site's name; or, for a picture or file sent alone, what it
// was. Messages keeps what came with a text as "[attachment: name (type)]" after it (a link's preview, a photo), cut
// short with the text sometimes: those are left out of the words, and stand for the text when it's nothing else.
export type Bubble = { text: string } | { link: Link } | { attachment: 'Photo' | 'Video' | 'Attachment' };
const ATTACHMENT = /\s*\[attachment: ([^\]]*)(?:\]|$)/gi;
export function bubbleOf(text: string): Bubble {
  const kinds = [...text.matchAll(ATTACHMENT)].map((m) => /\((image)\//i.test(m[1]) ? 'Photo' : /\((video)\//i.test(m[1]) ? 'Video' : 'Attachment' as const);
  const words = text.replace(ATTACHMENT, '').trim();
  if (!words) return { attachment: kinds.includes('Video') ? 'Video' : kinds.includes('Photo') ? 'Photo' : 'Attachment' };
  const link = linkOf(words);
  return link ? { link } : { text: shortLinks(words) };
}

// A link inside other words, long enough to fill lines: its site and an ellipsis.
export const shortLinks = (text: string) => text.replace(/\b(?:https?:\/\/|www\.)[^\s]{28,}/gi, (url) => {
  const host = /^(?:https?:\/\/)?(?:www\.)?([^/?#\s]+)/i.exec(url)?.[1];
  return host ? `${host.toLowerCase()}/…` : url;
});

// A sender who's only a phone number, as Contacts shows one: "+1 (415) 555-0134" for North America; others as written.
// A short code (a business's five or six digits) stays as it is.
export function phoneName(s: string): string {
  const t = s.trim();
  if (!/^\+?[\d\s().-]{7,}$/.test(t)) return s;
  const d = t.replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') return `+1 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
  if (d.length === 10 && !t.startsWith('+')) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return t;
}
export const isPhone = (s: string) => /^\+?[\d\s().-]{5,}$/.test(s.trim());
