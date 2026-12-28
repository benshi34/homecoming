// Explore's Firsts, Your Stream and What They Know, drawn as what they are.
//   Firsts: every first as an award on a shelf, a shelf a year, under a ribbon of all of them by year. An award tilts
//     under the pointer and flips over when clicked, to say when and where, with a button that opens it.
//   Your Stream: the month's days as stacked columns by kind (the one on screen marked), and each day as a river: its
//     hours across, a lane for each kind of thing. Scrub across a day to see what was going on at that time, click to
//     open it in the list; step from day to day.
//   What They Know: a card for each service that keeps something about you: what it holds, each part sized by how
//     much, since when.
// The page views themselves (explore.tsx) load the data and keep the controls; these are the pictures.

import { type CSSProperties, type MouseEvent as ReactMouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type FirstItem, type FirstKind, GROUP_OF, STREAM_GROUPS, type StreamEvent } from '../shared/explore.ts';
import { toneOf } from '../shared/avatar.ts';
import { count } from '../shared/format.ts';
import { andList, Avatar, type Ctx, FIRST_GLYPH, FIRST_LEAD, FIRST_TONE, flagOf, tone } from './explore.tsx';
import { Glyph, SourceIcon } from './icons.tsx';
import { reducedMotion, sheetOpen } from './ui.tsx';

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const cs = getComputedStyle(ref.current); // at once, so the first paint has it
    setW(Math.floor(ref.current.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const day = (ts: string) => new Date(`${ts.slice(0, 10)}T12:00:00`);
const shortDay = (ts: string) => day(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const longDay = (ts: string) => day(ts).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
function ago(ts: string): string {
  const days = Math.round((Date.now() - day(ts).getTime()) / 864e5);
  if (days < 1) return 'Today';
  if (days < 2) return 'Yesterday';
  if (days < 45) return `${days} days ago`;
  const months = Math.round(days / 30.44);
  if (months < 18) return `${months} months ago`;
  const years = Math.round(days / 365.25);
  return `${years} years ago`;
}

// ---------------------------------------------------------------- firsts

// A day's firsts as cards: new places that day are one card (with that day's new country, when there is one), and so
// are projects started the same day.
export type FirstCard = { i: FirstItem; also: string[] };
export function firstCards(items: FirstItem[]): FirstCard[] {
  const out: FirstCard[] = [];
  const day = new Map<string, FirstCard>(); // date -> the card that day's places join
  const repos = new Map<string, FirstCard>(); // date -> the card that day's projects join
  for (const i of items) {
    const d = i.ts.slice(0, 10);
    if (i.kind === 'country') {
      const c: FirstCard = { i, also: [] };
      const at = day.get(d);
      if (at && at.i.kind === 'place') { // places came first that day: they join the country instead
        c.also.push(at.i.what, ...at.also);
        out.splice(out.indexOf(at), 1);
      }
      day.set(d, c);
      out.push(c);
    } else if (i.kind === 'place' && day.has(d)) {
      day.get(d)!.also.push(i.what);
    } else if (i.kind === 'project' && repos.has(d)) {
      repos.get(d)!.also.push(i.what);
    } else {
      const c: FirstCard = { i, also: [] };
      if (i.kind === 'place') day.set(d, c);
      if (i.kind === 'project') repos.set(d, c);
      out.push(c);
    }
  }
  return out;
}

export const firstKey = (i: FirstItem) => `${i.kind}|${i.what}|${i.rowid}`;
const homeOrWork = (i: FirstItem) => i.kind === 'place' && /^(home|work)$/i.test(i.what);
// The names on a card: the place or project and the others that day, or the one thing.
function namesOf({ i, also }: FirstCard): string[] {
  const what = homeOrWork(i) ? i.what.toLowerCase() : i.what;
  return i.kind === 'place' || i.kind === 'project' ? [what, ...also] : [what];
}
const leadOf = (c: FirstCard) => (c.also.length && c.i.kind === 'place' ? 'First photos in' : c.also.length && c.i.kind === 'project' ? 'First commits to' : FIRST_LEAD[c.i.kind](c.i));
const OPEN: Record<FirstKind, string> = { person: 'Open the Conversation', place: 'Open the Photo', country: 'Open the Photo', project: 'Open the Commit', app: 'Open', milestone: 'Open' };
// The source an app's first came from, by the name explore.py gives it, for its icon.
const APP_SOURCE: Record<string, string> = {
  Messages: 'imessage', Instagram: 'instagram', Discord: 'discord', WhatsApp: 'whatsapp', Calls: 'calls', Gmail: 'gmail', Mail: 'apple_mail', X: 'x', Reddit: 'reddit',
  LinkedIn: 'linkedin', TikTok: 'tiktok', Spotify: 'spotify', ChatGPT: 'chatgpt', Claude: 'claude_ai', Notion: 'notion', Venmo: 'venmo', Uber: 'uber', Airbnb: 'airbnb',
  Facebook: 'facebook', Photos: 'photos', Calendar: 'calendar', Notes: 'apple_notes', Git: 'git_commits',
  // And the rest of the names the stream (connectors/stream.py) and Explore's pages give apps.
  Phone: 'calls', Files: 'documents', Documents: 'documents', 'Code editor': 'editor_history', Terminal: 'shell_history',
  Browser: 'browser_history', Safari: 'browser_history', Chrome: 'browser_history', Maps: 'apple_maps', Podcasts: 'podcasts', Books: 'books',
  'Voice Memos': 'voice_memos', Contacts: 'contacts', Reminders: 'reminders', 'Shared Albums': 'photos', 'Claude Code': 'ai_coding',
};
// An app's icon by its name: one of the app's sources, else its brand's logo (data/service_icons.json's names), else its letter.
export const appIcon = (name: string) => APP_SOURCE[name] ?? `found:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
const MILESTONE_GLYPH: Record<string, string> = { 'Your first photo': 'camera', 'Your first note': 'note', 'Your first commit': 'branch' };
export const FIRST_WORD: Record<FirstKind, [string, string]> = { person: ['person', 'people'], place: ['place', 'places'], country: ['country', 'countries'],
  project: ['project', 'projects'], app: ['app', 'apps'], milestone: ['milestone', 'milestones'] };

// The award itself: a medal in the kind's color, shaped by kind (people and places round, projects six-sided, apps
// the shape of an app icon, milestones eight-pointed), with what it's for in the middle.
export function Medal({ c, size = 76 }: { c: FirstCard; size?: number }) {
  const { i } = c;
  const flag = i.kind === 'country' ? flagOf(i.what) : null;
  const inner = i.kind === 'person' ? <Avatar name={i.what} who={i.what} size={Math.round(size * 0.7)} />
    : flag ? <span className="fx-flag" style={{ fontSize: size * 0.44 }}>{flag}</span>
    : i.kind === 'app' ? <SourceIcon id={appIcon(i.what)} name={i.what} size={size - 12} />
    : <Glyph name={i.kind === 'milestone' ? MILESTONE_GLYPH[i.what] ?? 'sparkle' : FIRST_GLYPH[i.kind]} size={Math.round(size * 0.36)} strokeWidth={2.1} />;
  const stack = c.also.length > 0 && (i.kind === 'place' || i.kind === 'project') ? c.also.length + 1 : 0;
  return (
    <span className={`fx-medal k-${i.kind}`} style={{ width: size, height: size }}>
      {stack > 0 && <><i className="fx-ghost g2" /><i className="fx-ghost g1" /></>}
      <span className="fx-coin"><span className="fx-disc">{inner}</span></span>
      {stack > 0 && <b className="fx-count">{stack}</b>}
    </span>
  );
}

// One award: the medal, its name and day; clicked, it turns over to its story and a button that opens it.
function Award({ c, n, flipped, onFlip, ctx }: { c: FirstCard; n: number; flipped: boolean; onFlip: (on: boolean) => void; ctx: Ctx }) {
  const { i } = c;
  const front = useRef<HTMLButtonElement>(null);
  const names = namesOf(c);
  const title = names.length > 2 ? `${names[0]} and ${count(names.length - 1)} more` : andList(names);
  const detail = i.kind === 'person' ? (i.detail ? `In ${i.detail}` : null)
    : i.kind === 'country' ? (c.also.length ? `Also ${andList(c.also.slice(0, 3))}${c.also.length > 3 ? ` and ${count(c.also.length - 3)} more` : ''}` : i.detail)
    : i.kind === 'place' ? (homeOrWork(i) ? null : i.detail)
    : i.kind === 'project' ? (c.also.length ? null : i.detail)
    : i.kind === 'app' ? 'The first thing from it' : null;
  const tilt = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const el = front.current?.querySelector<HTMLElement>('.fx-medal');
    if (!el || reducedMotion()) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--rx', `${(-y * 26).toFixed(1)}deg`);
    el.style.setProperty('--ry', `${(x * 32).toFixed(1)}deg`);
    el.style.setProperty('--mx', `${Math.round((x + 0.5) * 100)}%`);
  };
  const still = () => {
    const el = front.current?.querySelector<HTMLElement>('.fx-medal');
    el?.style.removeProperty('--rx');
    el?.style.removeProperty('--ry');
    el?.style.removeProperty('--mx');
  };
  const open = () => (i.kind === 'person' ? ctx.onConversation(i.rowid) : ctx.onRecord(i.rowid));
  const openSays = i.kind !== 'milestone' ? OPEN[i.kind] : /photo/.test(i.what) ? 'Open the Photo' : /note/.test(i.what) ? 'Open the Note' : /commit/.test(i.what) ? 'Open the Commit' : OPEN.milestone;
  return (
    <div className={`fx-award ${flipped ? 'flipped' : ''}`} data-testid="first" data-kind={i.kind} id={`fx-${firstKey(i)}`}
      style={{ ...tone(i.kind === 'person' ? toneOf(i.what) : FIRST_TONE[i.kind]), animationDelay: `${Math.min(n, 16) * 32}ms` } as CSSProperties}>
      <div className="fx-turn">
        <button className="fx-face fx-front" ref={front} onClick={() => onFlip(true)} onMouseMove={tilt} onMouseLeave={still}
          aria-label={`${leadOf(c)} ${names.join(', ')}, ${longDay(i.ts)}`} aria-expanded={flipped} tabIndex={flipped ? -1 : 0} data-testid="first-front">
          <Medal c={c} />
          <span className="fx-name">{title}</span>
          <span className="fx-day">{shortDay(i.ts)}</span>
        </button>
        <div className="fx-face fx-back" onClick={(e) => !(e.target as HTMLElement).closest('button') && onFlip(false)} aria-hidden={!flipped} data-testid="first-back">
          <span className="fx-lead">{leadOf(c)}</span>
          <b className={`fx-what ${names.length > 2 ? 'many' : ''}`} title={names.join(', ')}>{names.length > 2 ? names.join(', ') : andList(names)}</b>
          <span className="fx-when">{longDay(i.ts)}</span>
          {detail && <span className="fx-detail" title={detail}>{detail}</span>}
          <span className="fx-ago">{ago(i.ts)}</span>
          <button className="fx-open" onClick={open} tabIndex={flipped ? 0 : -1} title={openSays} aria-label={openSays} data-testid="first-open">Open<Glyph name="chevronRight" size={9} strokeWidth={2.8} /></button>
          <button className="fx-back-x" onClick={() => onFlip(false)} tabIndex={flipped ? 0 : -1} aria-label="Turn back over"><Glyph name="arrows" size={11} strokeWidth={2.2} /></button>
        </div>
      </div>
    </div>
  );
}

// Every first, a shelf a year, newest year first and newest first on each. One award is turned over at a time;
// Escape, or a click on its back, turns it back.
export function FirstShelves({ cards, ctx, flipped, setFlipped }: { cards: FirstCard[]; ctx: Ctx; flipped: string | null; setFlipped: (k: string | null) => void }) {
  const byYear = useMemo(() => {
    const m = new Map<string, FirstCard[]>();
    for (const c of cards) m.set(c.i.ts.slice(0, 4), [...(m.get(c.i.ts.slice(0, 4)) ?? []), c]);
    return [...m.entries()].reverse();
  }, [cards]);
  useEffect(() => {
    if (!flipped) return;
    // Before Escape's Back (explore.tsx), and after a sheet over the page, which closes first.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || sheetOpen()) return;
      e.stopPropagation();
      setFlipped(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [flipped]);
  return (
    <div className="fx-shelves">
      {byYear.map(([y, cs]) => {
        const kinds = new Map<FirstKind, number>();
        for (const c of cs) {
          const k = c.i.kind === 'milestone' ? 'app' : c.i.kind;
          kinds.set(k, (kinds.get(k) ?? 0) + 1);
          // What shares its card counts too: projects with a project, places with a place or their new country.
          if (c.also.length) kinds.set(k === 'project' ? k : 'place', (kinds.get(k === 'project' ? k : 'place') ?? 0) + c.also.length);
        }
        const total = [...kinds.values()].reduce((a, b) => a + b, 0);
        return (
          <section key={y} className="fx-year" id={`fx-year-${y}`} data-testid="first-year">
            <header className="fx-year-head">
              <b>{y}</b>
              <span>{count(total)} {total === 1 ? 'first' : 'firsts'}</span>
              <span className="fx-year-kinds">{[...kinds].sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                <span key={k} style={tone(FIRST_TONE[k])}><i />{count(v)} {FIRST_WORD[k][v === 1 ? 0 : 1]}</span>
              ))}</span>
            </header>
            <div className="fx-shelf">
              {[...cs].reverse().map((c, n) => {
                const k = firstKey(c.i);
                return <Award key={k} c={c} n={n} ctx={ctx} flipped={flipped === k} onFlip={(on) => setFlipped(on ? k : null)} />;
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// All of them at once: a jar a year, a dot a first in its kind's color, filled from the bottom in order. Hover a dot
// to see what it is; click it to find its award, turned over. The years below jump to their shelves.
export function FirstsRibbon({ cards, on, onPick }: { cards: FirstCard[]; on: (c: FirstCard) => boolean; onPick: (c: FirstCard) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<{ x: number; y: number; c: FirstCard } | null>(null);
  const H = 92;
  const { years, by } = useMemo(() => {
    const by = new Map<string, FirstCard[]>();
    for (const c of cards) by.set(c.i.ts.slice(0, 4), [...(by.get(c.i.ts.slice(0, 4)) ?? []), c]);
    const ys = [...by.keys()].map(Number).sort((a, b) => a - b);
    const years = ys.length ? Array.from({ length: ys[ys.length - 1] - ys[0] + 1 }, (_, k) => String(ys[0] + k)) : [];
    return { years, by };
  }, [cards]);
  if (!years.length) return <div className="fx-ribbon" ref={ref} />;
  const cell = w / years.length;
  const most = Math.max(1, ...years.map((y) => by.get(y)?.length ?? 0));
  let p = 13;
  for (; p > 3; p -= 0.5) if (Math.ceil(most / Math.max(1, Math.floor((cell - 3) / p))) * p <= H) break;
  const cols = Math.max(1, Math.floor((cell - 3) / p));
  const every = Math.max(1, Math.ceil(34 / Math.max(cell, 1)));
  let at = 0;
  return (
    <div className="fx-ribbon" ref={ref} data-testid="firsts-ribbon">
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label={`${count(cards.length)} firsts by year, ${years[0]} to ${years[years.length - 1]}`} onMouseLeave={() => setTip(null)}>
          {years.map((y, yi) => (by.get(y) ?? []).map((c, k) => {
            const cx = yi * cell + (cell - cols * p) / 2 + (k % cols) * p + p / 2, cy = H - Math.floor(k / cols) * p - p / 2;
            const lit = on(c);
            return (
              <circle key={firstKey(c.i)} className={`fx-dot ${lit ? '' : 'dim'}`} cx={cx} cy={cy} r={p * 0.36} data-testid="firsts-dot"
                style={{ ...tone(FIRST_TONE[c.i.kind]), animationDelay: `${Math.min(at++, 400) * 2.5}ms` }}
                onMouseEnter={() => setTip({ x: cx, y: cy, c })} onClick={() => lit && onPick(c)} />
            );
          }))}
        </svg>
      )}
      <div className="fx-ribbon-years">
        {years.map((y, yi) => {
          const n = (by.get(y) ?? []).filter(on).length;
          return (
            <button key={y} disabled={!n} style={{ width: cell }} title={`${y}: ${count(n)} ${n === 1 ? 'first' : 'firsts'}`} data-testid="firsts-year-jump"
              onClick={() => document.getElementById(`fx-year-${y}`)?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })}>
              {(years.length - 1 - yi) % every === 0 ? `’${y.slice(2)}` : ''}
            </button>
          );
        })}
      </div>
      {tip && (
        <div className="viz-tip fx-tip" style={{ left: Math.min(Math.max(tip.x, 0), w - 170), top: tip.y - 4 }} role="status">
          <div><b>{tip.c.also.length && tip.c.i.kind !== 'country' ? `${namesOf(tip.c)[0]} and ${count(tip.c.also.length)} more` : namesOf(tip.c)[0]}</b></div>
          <div className="viz-tip-title">{leadOf(tip.c)} · {shortDay(tip.c.i.ts)}, {tip.c.i.ts.slice(0, 4)}</div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the stream

const groupOf = (e: StreamEvent) => GROUP_OF[e.kind] ?? STREAM_GROUPS[STREAM_GROUPS.length - 1];
// Minutes into its own day, from an event's own wall-clock time (not this Mac's zone); 1440 for a time on a later day.
function minuteOf(iso: string, date: string): number {
  if (iso.slice(0, 10) > date) return 1440;
  const m = /T(\d\d):(\d\d)/.exec(iso);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}
const clock = (min: number) => {
  const h = Math.floor(min / 60) % 24, m = Math.floor(min % 60);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const eventKey = (e: StreamEvent) => `${e.start}|${e.kind}|${e.rowids[0]}`;
// Each kind its own color in these pictures: a kind sharing its color with one before it (Calls after Messages, Web
// after Email) takes a deeper shade of it.
const SHADES: Record<string, string> = {};
{
  const seen = new Map<string, number>();
  for (const g of STREAM_GROUPS) {
    const k = seen.get(g.tone) ?? 0;
    seen.set(g.tone, k + 1);
    SHADES[g.id] = k === 0 ? `var(--${g.tone})` : `color-mix(in srgb, var(--${g.tone}) ${k === 1 ? 74 : 60}%, ${k === 1 ? '#000' : '#fff'})`;
  }
}
export const shade = (id: string) => ({ '--tone': SHADES[id] ?? 'var(--gray)' } as CSSProperties);

// The month by kind, as Screen Time shows a day by category: one bar, a part for each kind sized by how many events,
// and a key under it. Clicking a part (or its key) shows only that kind; again, everything.
export function KindsBar({ events, group, onGroup }: { events: StreamEvent[]; group: string; onGroup: (g: string) => void }) {
  const parts = useMemo(() => {
    const c = new Map<string, number>();
    for (const e of events) c.set(groupOf(e).id, (c.get(groupOf(e).id) ?? 0) + 1);
    return STREAM_GROUPS.filter((g) => c.get(g.id)).map((g) => ({ g, n: c.get(g.id)! })).sort((a, b) => b.n - a.n);
  }, [events]);
  const [tip, setTip] = useState<string | null>(null);
  if (!parts.length) return null;
  const total = parts.reduce((a, p) => a + p.n, 0);
  const pick = (id: string) => onGroup(group === id ? 'all' : id);
  return (
    <div className="sx-kinds" data-testid="stream-kinds-bar">
      <div className="sx-kinds-bar" onMouseLeave={() => setTip(null)}>
        {parts.map(({ g, n }, k) => (
          <button key={g.id} className={`${group !== 'all' && group !== g.id ? 'dim' : ''}`} style={{ ...shade(g.id), flexGrow: n, animationDelay: `${120 + k * 60}ms` }}
            onMouseEnter={() => setTip(g.id)} onClick={() => pick(g.id)} aria-label={`${g.label}: ${count(n)}`} data-testid={`stream-part-${g.id}`}>
            {tip === g.id && <span className="viz-tip sx-kinds-tip"><b>{count(n)}</b> {g.label.toLowerCase()} · {Math.max(1, Math.round((n / total) * 100))}%</span>}
          </button>
        ))}
      </div>
      <div className="sx-kinds-key">
        {parts.map(({ g, n }) => (
          <button key={g.id} className={group === g.id ? 'on' : group !== 'all' ? 'dim' : ''} style={shade(g.id)} onClick={() => pick(g.id)}>
            <i />{g.label}<span>{count(n)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// The days of the month as columns, each stacked by kind; the day on screen is marked as the month scrolls by.
// A day with nothing shown is greyed and can't be clicked.
export function DayStrip({ days, perDay, shownOn, group, today, here, onJump }: {
  days: { date: string; total: number }[]; perDay: Map<string, Map<string, number>>; shownOn: Map<string, number>; group: string; today: string; here: string | null;
  onJump: (date: string) => void;
}) {
  const max = Math.max(1, ...days.map((d) => d.total));
  return (
    <div className="stream-days sx-days" aria-label="Days">
      {days.map((d, k) => {
        const n = shownOn.get(d.date) ?? 0;
        const ahead = d.date > today;
        const by = perDay.get(d.date);
        const parts = STREAM_GROUPS.filter((g) => by?.get(g.id));
        return (
          <button key={d.date} className={`${n ? '' : 'none'} ${ahead ? 'ahead' : ''} ${here === d.date ? 'here' : ''}`} disabled={!n} data-testid="stream-day-jump"
            title={`${new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}: ${count(n)} ${n === 1 ? 'event' : 'events'}${ahead ? ', still to come' : ''}`}
            onClick={() => onJump(d.date)}>
            <span className="sx-col" style={{ height: `${d.total ? Math.max(10, (d.total / max) * 100) : 4}%`, animationDelay: `${k * 14}ms` }}>
              {parts.map((g) => <i key={g.id} className={group !== 'all' && group !== g.id ? 'dim' : ''} style={{ ...shade(g.id), flexGrow: by!.get(g.id)! }} />)}
            </span>
            <span>{Number(d.date.slice(8))}</span>
          </button>
        );
      })}
    </div>
  );
}

// Which day's heading is at the top of the page, below the controls (stuck: their height), as it scrolls.
export function useDayInView(stuck: number, ready: unknown): string | null {
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    const first = document.querySelector('.stream-day');
    const sc = first?.closest('.explore-scroll') as HTMLElement | null;
    if (!sc) return;
    let raf = 0;
    const look = () => {
      raf = 0;
      const top = sc.getBoundingClientRect().top + stuck + 40;
      let at: string | null = null;
      for (const el of sc.querySelectorAll<HTMLElement>('.stream-day')) {
        const r = el.getBoundingClientRect();
        if (r.top <= top) at = el.id.replace('stream-day-', '');
        else break;
      }
      setHere(at ?? (first as HTMLElement).id.replace('stream-day-', ''));
    };
    const on = () => (raf ||= requestAnimationFrame(look));
    look();
    sc.addEventListener('scroll', on, { passive: true });
    return () => {
      sc.removeEventListener('scroll', on);
      cancelAnimationFrame(raf);
    };
  }, [stuck, ready]);
  return here;
}

// Step to the day before or after in the list, from a day's heading.
export function DaySteps({ prev, next, onJump }: { prev?: string; next?: string; onJump: (date: string) => void }) {
  return (
    <span className="sx-steps">
      <button disabled={!prev} onClick={() => prev && onJump(prev)} aria-label="Day before" title="Day before" data-testid="stream-day-prev"><Glyph name="chevronUp" size={11} strokeWidth={2.4} /></button>
      <button disabled={!next} onClick={() => next && onJump(next)} aria-label="Day after" title="Day after" data-testid="stream-day-next"><Glyph name="chevronDown" size={11} strokeWidth={2.4} /></button>
    </span>
  );
}

const HOURS = [0, 6, 12, 18, 24];
const hourName = (h: number) => (h === 12 ? 'Noon' : h === 0 || h === 24 ? '12 AM' : `${h % 12} ${h < 12 ? 'AM' : 'PM'}`);

// A day as a river: its hours across, night shaded at either end, a lane for each kind of thing that day, each event
// a mark from when it started to when it ended. Move across it to see what was going on at that time (the events in
// the list below light up too); click to open one in the list. Left and right arrows step from event to event.
export function DayRiver({ date, events, today, onPick }: { date: string; events: StreamEvent[]; today: string; onPick: (e: StreamEvent) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null); // the minute under the pointer
  const [step, setStep] = useState(-1); // the event stepped to with the keyboard
  const lanes = useMemo(() => {
    const by = new Map<string, StreamEvent[]>();
    for (const e of events) by.set(groupOf(e).id, [...(by.get(groupOf(e).id) ?? []), e]);
    return STREAM_GROUPS.filter((g) => by.has(g.id)).map((g) => ({ g, es: by.get(g.id)! }));
  }, [events]);
  const timed = useMemo(() => events.filter((e) => !e.all_day).map((e) => {
    const a = minuteOf(e.start, date);
    const b = e.end ? Math.max(a, minuteOf(e.end, date)) : e.seconds ? Math.min(1440, a + e.seconds / 60) : a;
    return { e, a, b };
  }).sort((x, y) => x.a - y.a), [events, date]);
  const lane = 9, gap = 4, gutter = 22;
  const H = lanes.length * (lane + gap) - gap;
  const span = Math.max(1, w - gutter);
  const x = (min: number) => gutter + (min / 1440) * span;
  const slack = (6 / span) * 1440; // a mark is at least 4 points wide, and easy to hit: this much of the day either side of a moment
  const under = (m: number) => timed.filter((t) => t.a - slack <= m && m <= Math.max(t.b, t.a + slack));
  const shown = at !== null ? under(at) : step >= 0 && timed[step] ? [timed[step]] : [];
  const hot = new Set(shown.map((t) => eventKey(t.e)));
  useEffect(() => { // the same events, lit in the list
    const els = [...hot].map((k) => document.querySelector(`[data-ev="${CSS.escape(k)}"]`)).filter(Boolean) as Element[];
    for (const el of els) el.classList.add('hot');
    return () => els.forEach((el) => el.classList.remove('hot'));
  }, [[...hot].join()]);
  const minuteAt = (clientX: number) => {
    const r = (ref.current!.querySelector('svg') ?? ref.current!).getBoundingClientRect();
    return Math.min(1440, Math.max(0, ((clientX - r.left - gutter) / span) * 1440));
  };
  const nearest = (m: number) => timed.reduce<typeof timed[number] | null>((best, t) => (!best || Math.abs(t.a - m) < Math.abs(best.a - m) ? t : best), null);
  const now = date === today ? (() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); })() : null;
  const mark = at ?? (step >= 0 && timed[step] ? timed[step].a : null);
  return (
    <div className="sx-river" ref={ref} data-testid="stream-river" tabIndex={0} aria-label={`${count(events.length)} ${events.length === 1 ? 'event' : 'events'} across the day. Left and right arrows step through them; Return opens one.`}
      onMouseMove={(ev) => setAt(minuteAt(ev.clientX))} onMouseLeave={() => setAt(null)}
      onClick={(ev) => {
        const m = minuteAt(ev.clientX), hits = under(m);
        // Of several at that time, the one in the lane clicked.
        const inLane = lanes[Math.floor((ev.clientY - (ref.current!.querySelector('svg') ?? ref.current!).getBoundingClientRect().top + gap / 2) / (lane + gap))]?.es;
        const t = hits.find((h) => inLane?.includes(h.e)) ?? hits[0] ?? nearest(m);
        if (t) onPick(t.e);
      }}
      onKeyDown={(ev) => {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault();
          setStep((s) => Math.max(0, Math.min(timed.length - 1, s + (ev.key === 'ArrowRight' ? 1 : -1))));
        } else if (ev.key === 'Enter' && timed[step]) onPick(timed[step].e);
      }}
      onBlur={() => setStep(-1)}>
      {w > 0 && (
        <svg width={w} height={H + 18} aria-hidden="true">
          <defs>
            <linearGradient id={`sky-${date}`} x1="0" x2="1">
              <stop offset="0" className="sx-night" /><stop offset="0.21" className="sx-night" /><stop offset="0.3" className="sx-day" />
              <stop offset="0.76" className="sx-day" /><stop offset="0.88" className="sx-night" /><stop offset="1" className="sx-night" />
            </linearGradient>
          </defs>
          <rect x={gutter} y={-3} width={span} height={H + 6} rx={6} fill={`url(#sky-${date})`} />
          {[3, 6, 9, 12, 15, 18, 21].map((h) => <line key={h} className="sx-grid" x1={x(h * 60)} x2={x(h * 60)} y1={-3} y2={H + 3} />)}
          {lanes.map(({ g, es }, li) => {
            const y = li * (lane + gap);
            return (
              <g key={g.id} style={shade(g.id)}>
                <rect className="sx-lane" x={gutter} y={y} width={span} height={lane} rx={lane / 2} />
                {es.map((e) => {
                  if (e.all_day) return <rect key={eventKey(e)} className="sx-allday" x={gutter} y={y} width={span} height={lane} rx={lane / 2} />;
                  const a = minuteOf(e.start, date), b = e.end ? Math.max(a, minuteOf(e.end, date)) : e.seconds ? Math.min(1440, a + e.seconds / 60) : a;
                  const x0 = x(a), wd = Math.max(4, x(b) - x0);
                  return <rect key={eventKey(e)} className={`sx-mark ${hot.has(eventKey(e)) ? 'on' : ''}`} x={Math.min(x0, gutter + span - 4)} y={y} width={wd} height={lane} rx={Math.min(lane / 2, wd / 2)} />;
                })}
              </g>
            );
          })}
          {now !== null && <line className="sx-now" x1={x(now)} x2={x(now)} y1={-5} y2={H + 5} />}
          {mark !== null && <line className="sx-head" x1={x(mark)} x2={x(mark)} y1={-5} y2={H + 5} />}
          {HOURS.map((h) => <text key={h} className="sx-hour" x={x(h * 60)} y={H + 15} textAnchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}>{hourName(h)}</text>)}
        </svg>
      )}
      <div className="sx-glyphs" aria-hidden="true">
        {lanes.map(({ g }) => <span key={g.id} style={{ ...shade(g.id), height: lane + gap }} title={g.label}><Glyph name={g.glyph} size={10} strokeWidth={2.4} /></span>)}
      </div>
      {mark !== null && (
        <div className="viz-tip sx-tip" style={{ left: Math.min(Math.max(x(mark) + 4, 120), w - 120) }} role="status">
          <div className="viz-tip-title">{clock(mark)}</div>
          {shown.length ? shown.slice(0, 4).map((t) => (
            <div key={eventKey(t.e)} className="sx-tip-row" style={shade(groupOf(t.e).id)}><i /><span>{t.e.title}</span></div>
          )) : <div className="sx-tip-row quiet">Nothing then</div>}
          {shown.length > 4 && <div className="viz-tip-title">and {count(shown.length - 4)} more</div>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- what they know

const SERVICE_ICON: Record<string, string> = { Facebook: 'facebook', Instagram: 'instagram', X: 'x', LinkedIn: 'linkedin', Google: 'google_takeout', TikTok: 'tiktok' };
const serviceIcon = (s: string) => SERVICE_ICON[s] ?? `found:${s.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
function monthsBetween(a: string, b: string): string[] {
  const out: string[] = [];
  let [y, m] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  while ((y < by || (y === by && m <= bm)) && out.length < 600) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

// Small columns, a month each, from the first month to the last; hover one for its month and count.
function MonthBars({ months, range, unit, tone: t }: { months: Record<string, number>; range: string[]; unit: [string, string]; tone: string }) {
  const max = Math.max(1, ...range.map((m) => months[m] ?? 0));
  const [at, setAt] = useState<string | null>(null);
  return (
    <div className="tx-months" style={tone(t)} onMouseLeave={() => setAt(null)}>
      <div className="tx-bars">
        {range.map((m, k) => {
          const n = months[m] ?? 0;
          return <i key={m} className={n ? '' : 'none'} style={{ height: `${n ? Math.max(8, (n / max) * 100) : 3}%`, animationDelay: `${100 + k * 8}ms` }} onMouseEnter={() => setAt(m)} />;
        })}
      </div>
      <div className="tx-axis">{at ? <span className="tx-at">{monthName(at)}: {count(months[at] ?? 0)} {(months[at] ?? 0) === 1 ? unit[0] : unit[1]}</span>
        : <><span>{monthName(range[0])}</span><span>{monthName(range[range.length - 1])}</span></>}</div>
    </div>
  );
}

type Holding = { id: 'advertisers' | 'decided' | 'told' | 'ads'; n: number; label: (n: number) => string; tone: string; go: string };
const HOLDINGS: Omit<Holding, 'n'>[] = [
  { id: 'advertisers', label: (n) => `${count(n)} ${n === 1 ? 'company has' : 'companies have'} you`, tone: 'blue', go: 'tk-advertisers' },
  { id: 'decided', label: (n) => `${count(n)} ${n === 1 ? 'guess' : 'guesses'} about you`, tone: 'purple', go: 'tk-guesses' },
  { id: 'told', label: (n) => `${count(n)} told on you`, tone: 'orange', go: 'tk-told' },
  { id: 'ads', label: (n) => `${count(n)} ${n === 1 ? 'ad' : 'ads'} shown`, tone: 'pink', go: 'tk-ads' },
];
type ServiceRow = { service: string; advertisers: number; how: Partial<Record<string, number>>; decided: number; told: number; ads: number; since?: string | null; months?: Record<string, number> };

// A card for each service, as a file it keeps on you: what's in it, each part as large as how much there is, since
// when, and when it was busiest. A part takes you to where the page shows it.
// onOnly: a list that mixes services is cut to this one's, so the ones you pressed for are there to see.
export function Dossiers({ services, onOnly }: { services: ServiceRow[]; onOnly?: (part: 'advertisers' | 'told', service: string) => void }) {
  const max = Math.max(1, ...services.flatMap((s) => [s.advertisers, s.decided, s.told, s.ads]));
  const dated = services.flatMap((s) => Object.keys(s.months ?? {})).sort();
  const range = dated.length ? monthsBetween(dated[0], dated[dated.length - 1]) : [];
  const go = (h: Holding, service: string) => {
    const el = h.id === 'decided'
      ? [...document.querySelectorAll<HTMLElement>('[data-testid=tk-card]')].find((c) => (c.dataset.services ?? '').split(',').includes(service))
      : document.querySelector<HTMLElement>(`[data-testid=${h.go}]`);
    if (!el) return;
    if (h.id === 'advertisers' || h.id === 'told') onOnly?.(h.id, service);
    el.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    el.classList.remove('tx-flash');
    requestAnimationFrame(() => el.classList.add('tx-flash'));
  };
  return (
    <div className="tx-files" data-testid="tk-dossiers">
      {services.map((s, k) => {
        const parts = HOLDINGS.map((h) => ({ ...h, n: s[h.id] })).filter((h) => h.n > 0);
        const list = s.how.list ?? 0, seen = (s.how.activity ?? 0) + (s.how.store ?? 0);
        return (
          <section key={s.service} className="tx-file" data-testid="tk-dossier" style={{ animationDelay: `${k * 70}ms` }}>
            <i className="tx-tab" aria-hidden="true" />
            <header>
              <SourceIcon id={serviceIcon(s.service)} name={s.service} size={24} />
              <b className="truncate">{s.service}</b>
              {s.since && <span className="tx-since">Since {monthName(s.since.slice(0, 7))}</span>}
            </header>
            <div className="tx-holds">
              {parts.map((h, j) => {
                const z = Math.sqrt(h.n / max);
                return (
                  <button key={h.id} className="tx-hold" style={{ ...tone(h.tone), fontSize: `${(11.5 + z * 9).toFixed(1)}px`, animationDelay: `${180 + k * 70 + j * 60}ms` }}
                    onClick={() => go(h as Holding, s.service)} title="Show it on this page" data-testid={`tk-hold-${h.id}`}>
                    {h.label(h.n)}
                  </button>
                );
              })}
              {!parts.length && <span className="tx-none">Nothing about you in its export</span>}
            </div>
            {s.advertisers > 0 && list + seen > 0 && (
              <div className="tx-how" title={`${count(list)} had you on a list; ${count(seen)} saw what you did`}>
                <span style={{ flexGrow: list, background: 'var(--tk-list)' }} /><span style={{ flexGrow: seen, background: 'var(--tk-activity)' }} />
              </div>
            )}
            {range.length > 1 && s.months && Object.keys(s.months).length > 0 && <MonthBars months={s.months} range={range} unit={['item', 'items']} tone="graphite" />}
          </section>
        );
      })}
    </div>
  );
}

type Brand = { name: string; count: number; rowid: number; services?: string[] };
// Every company whose ads you saw, as a wall of posters: the more ads, the bigger its poster. Each opens one of its
// ads. Above, how many you were shown each month.
export function AdWall({ brands, months, onRecord }: { brands: Brand[]; months: Record<string, number>; onRecord: (r: number) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? brands : brands.slice(0, 48);
  const max = Math.max(1, ...brands.map((b) => b.count));
  const ms = Object.keys(months).sort();
  return (
    <>
      {ms.length > 1 && <MonthBars months={months} range={monthsBetween(ms[0], ms[ms.length - 1])} unit={['ad', 'ads']} tone="pink" />}
      <div className="tx-wall" data-testid="tk-wall">
        {shown.map((b, k) => {
          const z = b.count / max;
          return (
            <button key={`${b.name}-${b.rowid}`} className={`tx-poster ${z > 0.66 && k < 4 ? 'big' : z > 0.33 && k < 16 ? 'wide' : ''}`} data-testid="tk-poster"
              style={{ ...tone(toneOf(b.name)), animationDelay: `${Math.min(k, 30) * 22}ms` }} onClick={() => onRecord(b.rowid)} title={`${b.name}: ${count(b.count)} ${b.count === 1 ? 'ad' : 'ads'}`}>
              <b>{b.name}</b>
              <span>{count(b.count)} {b.count === 1 ? 'ad' : 'ads'}</span>
              {b.services && b.services.length > 0 && <span className="tx-poster-svc">{b.services.map((s) => <SourceIcon key={s} id={serviceIcon(s)} name={s} size={14} />)}</span>}
            </button>
          );
        })}
      </div>
      {brands.length > shown.length && <div className="tk-more"><button className="tx-all" onClick={() => setAll(true)} data-testid="tk-wall-all">Show All {count(brands.length)}</button></div>}
    </>
  );
}
