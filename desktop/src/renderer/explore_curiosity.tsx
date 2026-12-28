// Curiosity and What You Made, drawn as what they are: a search field that types your own searches, the year's
// words as bubbles, questions as speech bubbles, rabbit holes as chains, the run-up to a trip as a countdown, when
// you search as a clock; what you made as a calendar in each kind's own color, projects as lifespans, writing as a
// shelf of paper, and every year as stacked bars. Everything opens the record it rests on.

import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { byClock, count } from '../shared/format.ts';
import { hourLabel, type Made, type MadeKind, type MadeProject, type MadeWriting, type RabbitHole, type SearchRef, type SearchTopic, WEEKDAYS } from '../shared/explore.ts';
import { Glyph } from './icons.tsx';
import { Button, reducedMotion } from './ui.tsx';
import { binner, counted, dayLabel, fillMonths, iso, monthLabel, monthYear, type Tip, TipBox, tipAt, useKept, useWidth } from './explore.tsx';

const css = (o: Record<string, string | number>) => o as CSSProperties;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const timeOf = (ts: string) => byClock(ts, { hour: 'numeric', minute: '2-digit' });
const wordsIn = (s: string) => s.toLocaleLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

// ---------------------------------------------------------------- curiosity

// A search field that types your own searches, one after another, and opens the one showing. It stops while the
// pointer is on it; with Reduce Motion it shows each whole, a few seconds apiece.
export function TypingSearch({ items, onRecord }: { items: { q: string; rowid: number }[]; onRecord: (r: number) => void }) {
  const [i, setI] = useState(0);
  const [n, setN] = useState(0);
  const [held, setHeld] = useState(false);
  const still = reducedMotion();
  const item = items[i % Math.max(1, items.length)];
  useEffect(() => {
    if (!item || held) return;
    const full = item.q.length;
    if (still) {
      setN(full);
      const t = setTimeout(() => setI((x) => x + 1), 3600);
      return () => clearTimeout(t);
    }
    const t = n < full ? setTimeout(() => setN(n + 1), 38 + (n % 3) * 14)
      : setTimeout(() => { setN(0); setI((x) => x + 1); }, 2200);
    return () => clearTimeout(t);
  }, [item, n, held, still]);
  if (!item) return null;
  return (
    <button className="cu-spot" onClick={() => onRecord(item.rowid)} onPointerEnter={() => { setHeld(true); setN(item.q.length); }} onPointerLeave={() => setHeld(false)}
      title="Open this search" data-testid="curiosity-typing">
      <Glyph name="search" size={15} strokeWidth={2.2} />
      <span className="cu-spot-text"><span>{item.q.slice(0, n)}</span><i className="cu-caret" /></span>
      <span className="cu-spot-go"><Glyph name="chevronRight" size={12} /></span>
    </button>
  );
}

// Circles placed one by one, largest first, each as near the middle as it fits without touching another.
function pack(rs: number[], gap = 5): { x: number; y: number }[] {
  const out: { x: number; y: number; r: number }[] = [];
  for (const r of rs) {
    if (!out.length) { out.push({ x: 0, y: 0, r }); continue; }
    let placed = false;
    for (let d = 0; !placed && d < 2000; d += 3) {
      const steps = Math.max(12, Math.round(d / 4));
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * Math.PI * 2 + d * 0.37;
        const x = Math.cos(a) * d * 1.45, y = Math.sin(a) * d * 0.8; // wider than tall, as the panel is
        if (out.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r + r + gap)) { out.push({ x, y, r }); placed = true; break; }
      }
    }
    if (!placed) out.push({ x: 0, y: 0, r });
  }
  return out;
}

const BUBBLE_TONES = ['yellow', 'orange', 'pink', 'teal', 'indigo', 'green', 'blue', 'purple'];

// The year's own words as bubbles, sized by how often; one picked shows its months and its searches.
export function TopicBubbles({ topics, year, onRecord }: { topics: SearchTopic[]; year: string; onRecord: (r: number) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [pickedIn, setPickedIn] = useKept<Record<string, string>>('topic-picked', {}); // a word picked in each year
  const picked = pickedIn[year];
  const setPicked = (w: string) => setPickedIn((m) => ({ ...m, [year]: w }));
  const [hover, setHover] = useState<string | null>(null);
  const t = topics.find((x) => x.word === picked) ?? topics[0];
  const H = 250;
  const layout = useMemo(() => {
    if (!width || !topics.length) return [];
    const max = Math.max(...topics.map((x) => x.count));
    const big = Math.min(92, width * 0.2);
    const rs = topics.map((x) => Math.max(30, Math.sqrt(x.count / max) * big));
    const at = pack(rs);
    const minX = Math.min(...at.map((p, i) => p.x - rs[i])), maxX = Math.max(...at.map((p, i) => p.x + rs[i]));
    const minY = Math.min(...at.map((p, i) => p.y - rs[i])), maxY = Math.max(...at.map((p, i) => p.y + rs[i]));
    const k = Math.min(1, (width - 8) / (maxX - minX), (H - 8) / (maxY - minY));
    return topics.map((x, i) => ({ t: x, r: rs[i] * k, x: width / 2 + (at[i].x - (minX + maxX) / 2) * k, y: H / 2 + (at[i].y - (minY + maxY) / 2) * k, tone: BUBBLE_TONES[i % BUBBLE_TONES.length] }));
  }, [width, topics]);
  if (!topics.length) return <div className="tile-note">Nothing stood out that year.</div>;
  const months = t.months ?? [];
  const mMax = Math.max(1, ...months);
  const peak = months.indexOf(Math.max(...months));
  return (
    <div className="cu-topics" data-testid="curiosity-bubbles">
      <div ref={ref} className="cu-field" style={{ height: H }}>
        {width > 0 && (
          <svg width={width} height={H} role="img" aria-label={`What ${year} was about`}>
            {layout.map((b, i) => {
              const { lines, fs } = bubbleText(b.t.word, b.r);
              const on = b.t.word === t.word;
              return (
                <g key={b.t.word} transform={`translate(${b.x.toFixed(1)},${b.y.toFixed(1)})`}><g className="cu-bob" style={{ animationDelay: `${(i % 5) * -1.3}s` }}>
                  <g className={`cu-bubble ${on ? 'on' : ''} ${hover && hover !== b.t.word ? 'dim' : ''}`} style={css({ '--b': `var(--${b.tone})`, animationDelay: `${i * 60}ms` })}
                    onPointerEnter={() => setHover(b.t.word)} onPointerLeave={() => setHover(null)} onClick={() => setPicked(b.t.word)}
                    role="button" aria-label={`${b.t.word}: ${counted(b.t.count, 'search', 'searches')}`} data-word={b.t.word}>
                    <circle r={b.r} />
                    <text textAnchor="middle" style={{ fontSize: fs }}>
                      {lines.map((ln, j) => <tspan key={j} x={0} y={(j - (lines.length - 1) / 2) * fs * 1.05 - fs * 0.15}>{ln}</tspan>)}
                      <tspan className="cu-bubble-n" x={0} y={((lines.length - 1) / 2) * fs * 1.05 + fs * 0.95}>{count(b.t.count)}</tspan>
                    </text>
                  </g>
                </g></g>
              );
            })}
          </svg>
        )}
      </div>
      <div className="cu-topic-card" key={t.word} data-testid="curiosity-topic">
        <div className="cu-topic-word">{t.word}</div>
        <div className="cu-topic-sub">{counted(t.count, 'search', 'searches')} in {year}{months.length && months[peak] ? `, most in ${new Date(2000, peak, 15).toLocaleDateString(undefined, { month: 'long' })}` : ''}</div>
        {months.length > 0 && (
          <div className="cu-topic-months" aria-label="Month by month">
            {months.map((v, m) => (
              <div key={m} className={`cu-tm ${m === peak && v ? 'peak' : ''}`} title={`${MONTHS[m]}: ${counted(v, 'search', 'searches')}`}>
                <b><i style={{ height: `${v ? Math.max(8, (v / mMax) * 100) : 0}%`, animationDelay: `${m * 25}ms` }} /></b>
                <span>{MONTHS[m][0]}</span>
              </div>
            ))}
          </div>
        )}
        <div className="cu-topic-list">
          {(t.examples?.length ? t.examples : [{ q: t.word, rowid: t.rowid }]).map((e) => (
            <button key={e.rowid} className="link-row" onClick={() => onRecord(e.rowid)} title={e.q}><Glyph name="search" size={11} /> <span className="truncate">{e.q}</span></button>
          ))}
        </div>
      </div>
    </div>
  );
}

// A bubble's words, as large as fit inside it: on one line, two or three, whichever lets them be larger. Words too long
// for a small bubble even at the smallest size end in "…" (its name says them whole).
const FACE = '650 100px -apple-system, "SF Pro Text", system-ui, sans-serif';
let ruler: CanvasRenderingContext2D | null = null;
function wide(s: string): number { // at a size of 1
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return s.length * 0.56;
  ruler.font = FACE;
  return ruler.measureText(s).width / 100;
}
const MIN_FS = 9.5;
function bubbleText(word: string, r: number): { lines: string[]; fs: number } {
  const parts = word.split(' ');
  let best = { lines: [word], fs: 0 };
  for (let n = 1; n <= Math.min(3, parts.length); n++) {
    // n lines, as even as they come.
    const lines: string[] = [];
    for (let i = 0, left = parts; i < n; i++) {
      const goal = wide(left.join(' ')) / (n - i);
      let k = 1;
      while (k < left.length - (n - i - 1) && wide(left.slice(0, k + 1).join(' ')) <= goal * 1.15) k++;
      if (i === n - 1) k = left.length;
      lines.push(left.slice(0, k).join(' '));
      left = left.slice(k);
    }
    // Each line fits the circle's width at its height (its count is one more, below).
    const fits = (fs: number) => lines.every((ln, j) => {
      const y = Math.abs((j - (n - 1) / 2) * fs * 1.05 - fs * 0.45) + fs * 0.4;
      return y < r && wide(ln) * fs <= 2 * Math.sqrt(r * r - y * y) - 12;
    });
    let fs = Math.min(19, r / (n > 1 ? 3.1 : 2.7));
    while (fs > MIN_FS && !fits(fs)) fs -= 0.5;
    if (fits(fs) && fs > best.fs + 0.01) best = { lines, fs };
  }
  if (best.fs) return best;
  const room = (2 * r - 10) / MIN_FS;
  const cut = (s: string) => {
    let t = s;
    while (t.length > 1 && wide(`${t}…`) > room) t = t.slice(0, -1).trimEnd();
    return t === s ? s : `${t}…`;
  };
  const mid = Math.ceil(parts.length / 2);
  return { lines: (parts.length > 1 ? [parts.slice(0, mid).join(' '), parts.slice(mid).join(' ')] : [word]).map((s) => (wide(s) <= room ? s : cut(s))), fs: MIN_FS };
}

// Questions by how they start; the ones that want a yes or no together.
const ASKS: { id: string; label: string; test: (w: string) => boolean }[] = [
  { id: 'how', label: 'How', test: (w) => w === 'how' },
  { id: 'what', label: 'What', test: (w) => w === 'what' },
  { id: 'why', label: 'Why', test: (w) => w === 'why' },
  { id: 'where', label: 'Where', test: (w) => w === 'where' },
  { id: 'who', label: 'Who', test: (w) => w === 'who' },
  { id: 'when', label: 'When', test: (w) => w === 'when' },
  { id: 'which', label: 'Which', test: (w) => w === 'which' },
  { id: 'yes-no', label: 'Yes or No', test: (w) => /^(is|are|can|does|do|did|should|will)$/.test(w) },
];

// Every question you asked that year as a speech bubble, month by month, to sort by how it starts.
export function QuestionBubbles({ questions, year, onRecord }: { questions: SearchRef[]; year: string; onRecord: (r: number) => void }) {
  const [ask, setAsk] = useKept(`ask-${year}`, 'all');
  const [all, setAll] = useKept('all-questions', false);
  const kindOf = (q: string) => ASKS.find((a) => a.test(wordsIn(q)[0] ?? ''))?.id ?? 'other';
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const q of questions) c[kindOf(q.q)] = (c[kindOf(q.q)] ?? 0) + 1;
    return c;
  }, [questions]);
  if (!questions.length) return <div className="tile-note">No new questions that year.</div>;
  const which = ask === 'all' || counts[ask] ? ask : 'all';
  const list = which === 'all' ? questions : questions.filter((q) => kindOf(q.q) === which);
  const shown = all ? list : list.slice(0, 14);
  let lastMonth = '';
  return (
    <div className="cu-asks">
      <div className="cu-ask-chips" role="tablist">
        <button role="tab" aria-selected={which === 'all'} className={`cu-ask-chip ${which === 'all' ? 'on' : ''}`} onClick={() => setAsk('all')} data-testid="ask-all">All<em>{count(questions.length)}</em></button>
        {ASKS.filter((a) => counts[a.id]).map((a) => (
          <button key={a.id} role="tab" aria-selected={which === a.id} className={`cu-ask-chip ${which === a.id ? 'on' : ''}`} onClick={() => setAsk(a.id)} data-testid={`ask-${a.id}`}>{a.label}<em>{count(counts[a.id])}</em></button>
        ))}
      </div>
      <div className="cu-chat" key={which}>
        {shown.map((q, i) => {
          const m = q.ts.slice(0, 7);
          const head = m !== lastMonth ? monthLabel(m) : null;
          lastMonth = m;
          return (
            <div key={q.rowid} className="cu-chat-row">
              {head && <div className="cu-chat-month">{head}</div>}
              <button className="cu-q" onClick={() => onRecord(q.rowid)} title={dayLabel(q.ts.slice(0, 10))} style={{ animationDelay: `${Math.min(i, 16) * 35}ms` }} data-testid="question">{q.q}</button>
            </div>
          );
        })}
      </div>
      {!all && list.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)} testAction="curiosity-all-questions">Show All {count(list.length)}</Button></div>}
    </div>
  );
}

// A rabbit hole: searches one after another on one thing. Each step shows what you added to the one before.
export function RabbitHoles({ holes, year, onRecord }: { holes: RabbitHole[]; year: string; onRecord: (r: number) => void }) {
  const [picked, setPicked] = useKept<number>(`hole-${year}`, 0);
  const [all, setAll] = useKept(`holes-all-${year}`, false);
  if (!holes.length) return <div className="tile-note">No runs of searches on one thing that year.</div>;
  const h = holes[Math.min(picked, holes.length - 1)];
  const chips = all ? holes : holes.slice(0, 10);
  const mins = Math.max(1, Math.round((Date.parse(h.end) - Date.parse(h.start)) / 60_000));
  return (
    <div className="cu-holes">
      <div className="cu-hole-chips">
        {chips.map((x, i) => (
          <button key={`${x.word}-${x.start}`} className={`cu-hole-chip ${x === h ? 'on' : ''}`} onClick={() => setPicked(i)} data-testid="hole">
            {x.word}<em>{x.count}</em>
          </button>
        ))}
        {!all && holes.length > chips.length && <button className="cu-hole-chip more" onClick={() => setAll(true)} data-action="curiosity-all-holes">{count(holes.length - chips.length)} more</button>}
      </div>
      <div className="cu-hole" key={`${h.word}-${h.start}`} data-testid="hole-chain">
        <div className="cu-hole-head">
          <b>{dayLabel(h.start.slice(0, 10))}</b>
          <span>{timeOf(h.start)} · {counted(h.count, 'search', 'searches')} in {mins < 60 ? counted(mins, 'minute') : `${(mins / 60).toFixed(1)} hours`}</span>
        </div>
        <ol className="cu-chain">
          {h.searches.map((s, i) => {
            const before = new Set(i ? wordsIn(h.searches[i - 1].q) : []);
            const gap = i ? Math.round((Date.parse(s.ts) - Date.parse(h.searches[i - 1].ts)) / 60_000) : 0;
            return (
              <li key={s.rowid} style={{ animationDelay: `${i * 70}ms` }}>
                <button onClick={() => onRecord(s.rowid)} title={`${s.q} · ${timeOf(s.ts)}`}>
                  <span className="cu-step">{s.q.split(/(\s+)/).map((w, j) => (i && w.trim() && wordsIn(w).some((x) => !before.has(x)) ? <b key={j}>{w}</b> : <span key={j}>{w}</span>))}</span>
                  <span className="cu-gap">{i ? (gap ? `+${gap} min` : 'then') : timeOf(s.ts)}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {h.count > h.searches.length && <div className="tile-note">and {count(h.count - h.searches.length)} more</div>}
      </div>
    </div>
  );
}

type TripSearches = { trip: string; places: string[]; start: string; days: number; searches: SearchRef[]; count: number };

// The weeks before a trip as a runway: each search a light on it, closer to the plane the nearer the day you left.
export function TripRunways({ trips, onRecord }: { trips: TripSearches[]; onRecord: (r: number) => void }) {
  return (
    <div className="cu-runways">
      {trips.map((t, k) => <Runway key={t.trip} t={t} k={k} onRecord={onRecord} />)}
    </div>
  );
}

function Runway({ t, k, onRecord }: { t: TripSearches; k: number; onRecord: (r: number) => void }) {
  const [on, setOn] = useState<number | null>(null);
  const start = new Date(`${t.start}T12:00:00`).getTime();
  const before = (s: SearchRef) => Math.max(0, Math.round((start - new Date(`${s.ts.slice(0, 10)}T12:00:00`).getTime()) / 86_400_000));
  const span = Math.max(14, ...t.searches.map(before));
  const shown = on !== null ? t.searches[on] : null;
  const ago = (d: number) => (d === 0 ? 'the day you left' : d === 1 ? 'the day before' : `${d} days before`);
  return (
    <div className="cu-runway" style={{ animationDelay: `${k * 60}ms` }} data-testid="runway">
      <div className="cu-runway-head"><b>{t.places.slice(0, 2).join(' and ') || 'A trip'}</b><span>{dayLabel(t.start)} · {counted(t.count, 'search', 'searches')}</span></div>
      <div className="cu-track" onPointerLeave={() => setOn(null)}>
        <span className="cu-track-line" />
        {t.searches.map((s, i) => (
          <button key={s.rowid} className={`cu-light ${on === i ? 'on' : ''}`} style={{ left: `${(1 - before(s) / span) * 92}%`, bottom: 8 + Math.min(3, t.searches.slice(0, i).filter((x) => before(x) === before(s)).length) * 7, animationDelay: `${200 + i * 60}ms` }}
            onPointerEnter={() => setOn(i)} onFocus={() => setOn(i)} onClick={() => onRecord(s.rowid)} aria-label={`${s.q}, ${ago(before(s))}`} />
        ))}
        <span className="cu-plane"><Glyph name="airplane" size={14} /></span>
      </div>
      <div className="cu-runway-foot">{shown ? <><b>{ago(before(shown))}</b> <span className="truncate">{shown.q}</span></> : <span>{span} days before, to the day you left</span>}</div>
      <div className="cu-runway-list">
        {t.searches.slice().reverse().map((s) => (
          <button key={s.rowid} className="link-row" onClick={() => onRecord(s.rowid)} title={s.q}><Glyph name="search" size={11} /> <span className="truncate">{s.q}</span></button>
        ))}
      </div>
    </div>
  );
}

type Again = { q: string; count: number; first: string; last: string; rowid: number };

// What you searched again and again as lanes through the year: from the first time to the last, as often as it was.
export function AgainLanes({ top, year, onRecord }: { top: Again[]; year: string; onRecord: (r: number) => void }) {
  const [all, setAll] = useKept(`again-all-${year}`, false);
  if (!top.length) return <div className="tile-note">Nothing searched twice that year.</div>;
  const y0 = new Date(Number(year), 0, 1).getTime(), y1 = new Date(Number(year) + 1, 0, 1).getTime();
  const at = (ts: string) => Math.min(1, Math.max(0, (Date.parse(ts) - y0) / (y1 - y0))) * 100;
  const max = Math.max(...top.map((q) => q.count));
  const rows = all ? top : top.slice(0, 10);
  return (
    <div className="cu-lanes">
      <div className="cu-lane cu-lane-axis" aria-hidden><span /><div className="cu-lane-track">{MONTHS.filter((_, i) => i % 3 === 0).map((m, i) => <i key={m} style={{ left: `${i * 25}%` }}>{m}</i>)}</div><span /></div>
      {rows.map((q, i) => {
        const a = at(q.first), b = at(q.last);
        return (
          <button key={q.q} className="cu-lane" onClick={() => onRecord(q.rowid)} title={`${q.q}: ${count(q.count)} times, ${dayLabel(q.first.slice(0, 10))} to ${dayLabel(q.last.slice(0, 10))}`}
            style={{ animationDelay: `${i * 30}ms` }} data-testid="again">
            <span className="cu-lane-q truncate">{q.q}</span>
            <div className="cu-lane-track">
              <i className="cu-lane-bar" style={css({ left: `${a}%`, width: `${Math.max(0.8, b - a)}%`, '--w': `${0.35 + 0.65 * (q.count / max)}`, animationDelay: `${120 + i * 40}ms` })} />
            </div>
            <span className="row-num">{count(q.count)}×</span>
          </button>
        );
      })}
      {!all && top.length > rows.length && <div className="more-row"><Button onClick={() => setAll(true)} testAction="curiosity-all-again">Show All {count(top.length)}</Button></div>}
    </div>
  );
}

// When you search, as a clock: midnight at the top, a petal for each hour, as long as that hour was busy.
export function HourClock({ values, one, many }: { values: number[]; one: string; many: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const S = 240, c = S / 2, r0 = 34, L = c - r0 - 20;
  const max = Math.max(1, ...values);
  const peak = values.indexOf(Math.max(...values));
  const total = values.reduce((a, b) => a + b, 0);
  const h = hover ?? peak;
  const night = (x: number) => x < 6 || x >= 21;
  return (
    <div className="cu-clock" onPointerLeave={() => setHover(null)} data-testid="curiosity-clock">
      <svg viewBox={`0 0 ${S} ${S}`} width={S} height={S} role="img" aria-label={`${many} by hour of the day`}>
        <circle cx={c} cy={c} r={r0 + L} className="cu-clock-face" />
        <circle cx={c} cy={c} r={r0 + L / 2} className="cu-clock-ring" />
        {values.map((v, x) => {
          const a = ((x + 0.5) / 24) * Math.PI * 2 - Math.PI / 2;
          const len = (v / max) * L;
          const p = (r: number) => `${(c + Math.cos(a) * r).toFixed(1)},${(c + Math.sin(a) * r).toFixed(1)}`;
          return (
            <g key={x} onPointerEnter={() => setHover(x)}>
              <path d={`M${c},${c} L${p(r0 + L)}`} className="cu-clock-hit" />
              {v > 0 && <line x1={c + Math.cos(a) * r0} y1={c + Math.sin(a) * r0} x2={c + Math.cos(a) * (r0 + Math.max(3, len))} y2={c + Math.sin(a) * (r0 + Math.max(3, len))}
                className={`cu-petal ${night(x) ? 'night' : 'day'} ${x === h ? 'on' : ''}`} style={css({ animationDelay: `${x * 22}ms`, transformOrigin: `${c}px ${c}px` })} />}
            </g>
          );
        })}
        {[[0, '12 am'], [6, '6 am'], [12, 'noon'], [18, '6 pm']].map(([x, l]) => {
          const a = ((x as number) / 24) * Math.PI * 2 - Math.PI / 2;
          return <text key={x} x={c + Math.cos(a) * (r0 + L + 11)} y={c + Math.sin(a) * (r0 + L + 11) + 3.5} textAnchor="middle" className="tick">{l}</text>;
        })}
        <text x={c} y={c - 3} textAnchor="middle" className="cu-clock-n">{count(values[h])}</text>
        <text x={c} y={c + 12} textAnchor="middle" className="cu-clock-l">{hourLabel(h)}</text>
      </svg>
      <div className="cu-clock-side">
        <div className="cu-clock-big">{hourLabel(peak)}</div>
        <div className="cu-clock-sub">your busiest hour</div>
        <div className="cu-clock-split">
          <span><i className="day" /> {Math.round((values.filter((_, x) => !night(x)).reduce((a, b) => a + b, 0) / Math.max(1, total)) * 100)}% by day</span>
          <span><i className="night" /> {Math.round((values.filter((_, x) => night(x)).reduce((a, b) => a + b, 0) / Math.max(1, total)) * 100)}% at night</span>
        </div>
        {hover !== null && <div className="cu-clock-hover">{hourLabel(hover)} to {hourLabel(hover + 1)}: {counted(values[hover], one, many)}</div>}
      </div>
    </div>
  );
}

// Every month there's anything, with the year picked lit; a click on another year picks it.
export function MonthRiver({ months, year, unit, onYear }: { months: Record<string, number>; year: string; unit: string; onYear: (y: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const ms = fillMonths(Object.keys(months));
  const H = 140, top = 8, bottom = 20;
  const max = Math.max(1, ...ms.map((m) => months[m] ?? 0));
  const band = ms.length ? width / ms.length : 0;
  const years = [...new Set(ms.map((m) => m.slice(0, 4)))];
  return (
    <div ref={ref} className="viz cu-river" style={{ height: H }} onPointerLeave={() => setTip(null)} data-testid="curiosity-river">
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={`${unit}, every month`}>
          {years.map((y) => {
            const i0 = ms.findIndex((m) => m.startsWith(y)), n = ms.filter((m) => m.startsWith(y)).length;
            return (
              <g key={y} className={`cu-river-year ${y === year ? 'on' : ''}`} onClick={() => onYear(y)} data-year={y}>
                <rect x={i0 * band} y={0} width={n * band} height={H - bottom + 2} rx={8} className="cu-river-band" />
                <text x={i0 * band + 4} y={H - 5} className="tick">{y}</text>
              </g>
            );
          })}
          {ms.map((m, i) => {
            const v = months[m] ?? 0;
            const h = (v / max) * (H - top - bottom);
            const bw = Math.max(1, Math.min(18, band - (band > 4 ? 2 : 0)));
            return (
              <g key={m} onPointerMove={(e) => setTip(tipAt(e, ref, monthLabel(m), [[count(v), unit]]))} onClick={() => onYear(m.slice(0, 4))}>
                <rect x={i * band} y={top} width={band} height={H - top - bottom} fill="transparent" />
                {h > 0 && <rect x={i * band + (band - bw) / 2} y={H - bottom - h} width={bw} height={h} rx={Math.min(3, bw / 2)}
                  className={`cu-river-bar ${m.startsWith(year) ? 'on' : ''}`} style={{ animationDelay: `${Math.round((i / ms.length) * 500)}ms` }} />}
              </g>
            );
          })}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

// What the search field types: the year's questions, its words' searches and what it searched again, mixed.
export function typingItems(v: { questions: SearchRef[]; topics: SearchTopic[]; top?: Again[] }): { q: string; rowid: number }[] {
  const pools = [v.questions, v.topics.flatMap((t) => t.examples ?? []), v.top ?? []].map((p) => p.filter((x) => x.q.length <= 60));
  const out: { q: string; rowid: number }[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < 30 && i < 200; i++) {
    const pool = pools[i % pools.length];
    const x = pool[(i * 7 + Math.floor(i / 3)) % Math.max(1, pool.length)];
    if (x && !seen.has(x.q.toLowerCase())) { seen.add(x.q.toLowerCase()); out.push({ q: x.q, rowid: x.rowid }); }
  }
  return out;
}

// ---------------------------------------------------------------- what you made

export const MADE_TONE: Record<MadeKind, string> = { code: 'indigo', ai: 'teal', writing: 'orange', posts: 'pink', photos: 'yellow' };
const kindStyle = (k: MadeKind) => css({ '--k': `var(--${MADE_TONE[k]})` });
const MADE_ONE: Record<MadeKind, [string, string]> = { code: ['commit', 'commits'], ai: ['AI conversation', 'AI conversations'], writing: ['note or document', 'notes and documents'],
  posts: ['post', 'posts'], photos: ['photo', 'photos'] };

// A year as weeks by weekday, each day in the color of what you made most that day, deeper the more; your longest
// streak ringed. A click opens the day in Your Stream. Its height is held before it's measured, so a page coming back
// with Back is as tall as it was and lands where it was scrolled.
export function MadeCalendar({ year, days, kind, kinds, streak, onDay }: { year: number; days: Made['days']; kind: MadeKind | 'all'; kinds: MadeKind[];
  streak: Made['streak']; onDay: (d: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const shown = kind === 'all' ? kinds.filter((k) => k !== 'photos') : [kind];
  const start = new Date(year, 0, 1);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const today = iso(new Date());
  const cells: { d: string; date: Date; col: number; row: number }[] = [];
  let cols = 0;
  for (let t = new Date(start), i = 0; t.getFullYear() <= year && i < 380; t.setDate(t.getDate() + 1), i++) {
    if (t.getFullYear() !== year) continue;
    cols = Math.floor(i / 7) + 1;
    if (iso(t) <= today) cells.push({ d: iso(t), date: new Date(t), col: Math.floor(i / 7), row: i % 7 });
  }
  const val = (d: string) => shown.reduce((a, k) => a + (days[d]?.[k] ?? 0), 0);
  const vals = cells.map((x) => val(x.d));
  const bin = binner(vals);
  const top = (d: string) => shown.reduce<MadeKind | null>((a, k) => ((days[d]?.[k] ?? 0) > (a ? days[d]?.[a] ?? 0 : 0) ? k : a), null);
  const left = 28, head = 16;
  const cell = Math.max(8, Math.min(18, Math.floor((width - left) / Math.max(1, cols))));
  // (it's of making anything at all: drawn over one kind, it would ring days with none of that)
  const inStreak = (d: string) => kind === 'all' && !!streak.start && streak.days > 1 && d >= streak.start && d <= (streak.end ?? '');
  const first = cells.find((x) => inStreak(x.d));
  return (
    <div ref={ref} className="viz made-cal" style={{ minHeight: width ? undefined : head + 18 * 7 + (first ? 16 : 0) }} onPointerLeave={() => setTip(null)} data-testid="calendar">
      {width > 0 && (
        <svg width={left + cell * cols} height={head + cell * 7 + (first ? 16 : 0)} role="img" aria-label={`What you made in ${year}, day by day`}>
          {cells.filter((x) => x.date.getDate() === 1).map((x) => <text key={x.d} x={left + x.col * cell} y={10} className="tick">{x.date.toLocaleDateString(undefined, { month: 'short' })}</text>)}
          {[0, 2, 4].map((r) => <text key={r} x={left - 6} y={head + r * cell + cell / 2 + 3.5} className="tick" textAnchor="end">{WEEKDAYS[r].slice(0, 3)}</text>)}
          {cells.map((x, i) => {
            const k = top(x.d);
            return (
              <rect key={x.d} x={left + x.col * cell + 1.5} y={head + x.row * cell + 1.5} width={cell - 3} height={cell - 3} rx={Math.min(4, cell / 4)}
                className={`heat heat-${bin(vals[i])} pop ${vals[i] ? 'day-link' : ''} ${inStreak(x.d) ? 'streak' : ''}`} data-day={x.d} style={k ? css({ ...kindStyle(k), animationDelay: `${x.col * 9}ms` }) : { animationDelay: `${x.col * 9}ms` }}
                onClick={vals[i] ? () => onDay(x.d) : undefined}
                onPointerMove={(e) => setTip(tipAt(e, ref, dayLabel(x.d), shown.filter((kk) => days[x.d]?.[kk]).map((kk) => [count(days[x.d]![kk]!), MADE_ONE[kk][days[x.d]![kk] === 1 ? 0 : 1]] as [string, string])
                  .concat(vals[i] ? [] : [kind === 'all' ? ['Nothing', 'made'] : ['No', MADE_ONE[kind][1]]])))} />
            );
          })}
          {first && <text x={left + first.col * cell} y={head + cell * 7 + 12} className="made-streak-label">{`↑ ${counted(streak.days, 'day')} in a row, your longest`}</text>}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

export function MadeLegend({ kinds, kind }: { kinds: MadeKind[]; kind: MadeKind | 'all' }) {
  const shown = kind === 'all' ? kinds.filter((k) => k !== 'photos') : [kind];
  return (
    <span className="made-legend" aria-hidden>
      {shown.length > 1 ? shown.map((k) => <span key={k} style={kindStyle(k)}><i />{MADE_ONE[k][1].replace(/^./, (c) => c.toUpperCase())}</span>)
        : <span className="made-legend-steps" style={kindStyle(shown[0])}>Less {[1, 2, 3, 4, 5].map((b) => <i key={b} className={`heat-${b}`} />)} More</span>}
    </span>
  );
}

// Every project, from its first commit to its last, month by month; the year picked shaded. A click opens the latest.
export function ProjectLanes({ projects, year, onRecord }: { projects: MadeProject[]; year: string; onRecord: (r: number) => void }) {
  const [tip, setTip] = useState<Tip>(null);
  const ref = useRef<HTMLDivElement>(null);
  const ms = fillMonths(projects.flatMap((p) => Object.keys(p.months)));
  if (!ms.length) return null;
  const at = (m: string) => (ms.indexOf(m) / ms.length) * 100;
  const w = 100 / ms.length;
  const y0 = ms.findIndex((m) => m.startsWith(year));
  const yn = ms.every((m) => m.startsWith(year)) ? 0 : ms.filter((m) => m.startsWith(year)).length; // no shade when it's all one year
  const peak = Math.max(...projects.flatMap((p) => Object.values(p.months)));
  const ticks = ms.filter((m, i) => (ms.length <= 14 ? true : m.endsWith('-01') || i === 0));
  return (
    <div className="made-projects" ref={ref} onPointerLeave={() => setTip(null)} data-testid="made-projects">
      <div className="made-proj made-proj-axis" aria-hidden>
        <span />
        <div className="made-proj-track">
          {yn > 0 && <b className="made-proj-year" style={{ left: `${(y0 / ms.length) * 100}%`, width: `${(yn / ms.length) * 100}%` }} />}
          {ticks.map((m) => <i key={m} style={{ left: `${at(m)}%` }}>{ms.length <= 14 ? MONTHS[Number(m.slice(5)) - 1] : m.slice(0, 4)}</i>)}
        </div>
        <span />
      </div>
      {projects.map((p, i) => {
        const a = at(p.first.slice(0, 7)), b = at(p.last.slice(0, 7)) + w;
        return (
          <button key={p.name + p.first} className="made-proj" onClick={() => onRecord(p.rowid)} style={{ animationDelay: `${i * 40}ms` }}
            title={`${p.name}: ${counted(p.commits, 'commit')}, ${monthYear(p.first)} to ${monthYear(p.last)}`} data-testid="project">
            <span className="made-proj-name"><Glyph name="branch" size={12} /> <span className="truncate">{p.name}</span></span>
            <div className="made-proj-track">
              {yn > 0 && <b className="made-proj-year" style={{ left: `${(y0 / ms.length) * 100}%`, width: `${(yn / ms.length) * 100}%` }} />}
              <span className="made-proj-life" style={{ left: `${a}%`, width: `${b - a}%`, animationDelay: `${100 + i * 50}ms` }} />
              {Object.entries(p.months).map(([m, n]) => (
                <i key={m} className="made-proj-month" style={css({ left: `${at(m)}%`, width: `${w}%`, '--o': `${0.25 + 0.75 * Math.sqrt(n / peak)}` })}
                  onPointerMove={(e) => setTip(tipAt(e, ref, `${p.name}, ${monthLabel(m)}`, [[count(n), n === 1 ? 'commit' : 'commits']]))} />
              ))}
            </div>
            <span className="row-num">{count(p.commits)}</span>
          </button>
        );
      })}
      <TipBox tip={tip} />
    </div>
  );
}

const PAPER_TONE: Record<string, string> = { Notes: 'yellow', Notion: 'graphite', Documents: 'blue' };

// The year's writing as sheets of paper on a shelf, oldest first: as tall as it is long, in the color of where you
// wrote it. A sheet lifts under the pointer and opens on a click.
export function WritingShelf({ pieces, year, onRecord }: { pieces: MadeWriting[]; year: string; onRecord: (r: number) => void }) {
  const [all, setAll] = useKept(`writing-all-${year}`, false);
  const [on, setOn] = useState<MadeWriting | null>(null);
  const mine = useMemo(() => pieces.filter((p) => p.ts.startsWith(year)), [pieces, year]);
  if (!mine.length) return <div className="tile-note">No notes or documents in {year}.</div>;
  const words = mine.reduce((a, p) => a + p.words, 0);
  const longest = mine.reduce((a, p) => (p.words > a.words ? p : a), mine[0]);
  const from = Object.entries(mine.reduce<Record<string, number>>((a, p) => ({ ...a, [p.from]: (a[p.from] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const max = Math.log10(Math.max(10, longest.words));
  const shown = all ? mine : mine.slice(0, 400);
  const show = on ?? longest;
  return (
    <div className="made-writing" data-testid="writing-shelf">
      <div className="made-writing-head">
        <div className="made-writing-sum"><b>{count(words)}</b> words in {counted(mine.length, 'piece')}</div>
        <div className="made-legend">{from.map(([f, n]) => <span key={f} style={css({ '--k': `var(--${PAPER_TONE[f] ?? 'gray'})` })}><i />{f} {count(n)}</span>)}</div>
      </div>
      <div className="made-shelf" onPointerLeave={() => setOn(null)}>
        {shown.map((p, i) => (
          <button key={p.rowid} className={`made-sheet ${p === longest ? 'longest' : ''}`} onClick={() => onRecord(p.rowid)} onPointerEnter={() => setOn(p)} onFocus={() => setOn(p)}
            style={css({ '--k': `var(--${PAPER_TONE[p.from] ?? 'gray'})`, '--h': `${14 + 54 * (Math.log10(Math.max(1, p.words) + 1) / max)}px`, animationDelay: `${Math.min(i, 120) * 6}ms` })}
            aria-label={`${p.title}, ${counted(p.words, 'word')}`} data-testid="sheet"><i /></button>
        ))}
      </div>
      <button className="made-sheet-card" onClick={() => onRecord(show.rowid)} data-testid="sheet-card">
        <span className="made-sheet-dot" style={css({ '--k': `var(--${PAPER_TONE[show.from] ?? 'gray'})` })} />
        <span className="made-sheet-title truncate">{show === longest && !on ? 'Longest: ' : ''}{show.title}</span>
        <span className="row-num">{counted(show.words, 'word')} · {show.from} · {dayLabel(show.ts.slice(0, 10))}</span>
      </button>
      {!all && mine.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)} testAction="made-all-writing">Show All {count(mine.length)}</Button></div>}
    </div>
  );
}

const APP_TONE: Record<string, string> = { ChatGPT: 'green', Claude: 'orange', 'Claude Code': 'orange', Codex: 'indigo', Grok: 'graphite' };

// The year's AI conversations, split by the app they were in.
export function AiApps({ apps }: { apps: Record<string, number> }) {
  const rows = Object.entries(apps).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((a, [, n]) => a + n, 0);
  if (!total) return null;
  return (
    <div className="made-ai" data-testid="ai-apps">
      <div className="made-ai-bar">
        {rows.map(([app, n], i) => <i key={app} title={`${app}: ${counted(n, 'conversation')}`} style={css({ '--k': `var(--${APP_TONE[app] ?? BUBBLE_TONES[i % BUBBLE_TONES.length]})`, flexGrow: n, animationDelay: `${i * 80}ms` })} />)}
      </div>
      <div className="made-legend">
        {rows.map(([app, n], i) => <span key={app} style={css({ '--k': `var(--${APP_TONE[app] ?? BUBBLE_TONES[i % BUBBLE_TONES.length]})` })}><i />{app} <b>{count(n)}</b> <em>{Math.round((n / total) * 100)}%</em></span>)}
      </div>
    </div>
  );
}

// Every year as one bar, each kind its own color; a click picks the year.
export function YearStacks({ totals, kinds, kind, year, labels, onYear }: { totals: Made['totals']; kinds: MadeKind[]; kind: MadeKind | 'all'; year: string;
  labels: Made['labels']; onYear: (y: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip>(null);
  const shown = kind === 'all' ? kinds.filter((k) => k !== 'photos') : [kind];
  const years = Object.keys(totals).sort().reverse();
  const sum = (y: string) => shown.reduce((a, k) => a + (totals[y][k] ?? 0), 0);
  const max = Math.max(1, ...years.map(sum));
  return (
    <div className="made-years" ref={ref} onPointerLeave={() => setTip(null)} data-testid="made-years">
      {years.map((y, i) => (
        <button key={y} className={`made-year ${y === year ? 'on' : ''}`} onClick={() => onYear(y)} style={{ animationDelay: `${i * 25}ms` }} data-year={y}>
          <span className="made-year-y">{y}</span>
          <span className="made-year-bar" style={{ width: `${(sum(y) / max) * 100}%`, animationDelay: `${80 + i * 35}ms` }}>
            {shown.map((k) => (totals[y][k] ? (
              <i key={k} style={css({ ...kindStyle(k), flexGrow: totals[y][k]! })}
                onPointerMove={(e) => setTip(tipAt(e, ref, `${labels[k]}, ${y}`, [[count(totals[y][k]!), MADE_ONE[k][totals[y][k] === 1 ? 0 : 1]]]))} />
            ) : null))}
          </span>
          <span className="row-num">{count(sum(y))}</span>
        </button>
      ))}
      <TipBox tip={tip} />
    </div>
  );
}
