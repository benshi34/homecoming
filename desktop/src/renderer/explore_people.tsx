// Explore's people pages, each number drawn as what it is: your people as an orbit around you, nearer for the ones you
// talked to most, that you can scrub or play through the years; each person's years as a lifeline; the story of you two
// as a wave (yours above, theirs below, as Messages colors them); who reaches out as a seesaw; your hours as a clock;
// your biggest days as calendar pages; the words you both use side by side; a group chat as its members' faces, sized
// by who talks. Everything opens what it came from. Motion follows Reduce Motion (styles.css turns it off there).

import { type CSSProperties, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { toneOf } from '../shared/avatar.ts';
import { hourLabel, type Person } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { Avatar, counted, fillMonths, monthLabel, type Tip, TipBox, tipAt, tone, useWidth, yearTicks } from './explore.tsx';
import { Glyph } from './icons.tsx';

const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const firstName = (name: string) => name.split(/\s+/)[0] || name;

// ---------------------------------------------------------------- your people, as an orbit

const FACES = 28; // the closest this many show their faces; everyone else is a dot, still there to point at
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

type Ranked = { p: Person; n: number; rank: number };
const rankedIn = (people: Person[], year: string): Ranked[] => {
  const xs = year === 'all'
    ? people.filter((p) => p.messages + p.calls > 0).map((p) => ({ p, n: p.messages }))
    : people.filter((p) => (p.years[year] ?? 0) > 0).map((p) => ({ p, n: p.years[year] }));
  xs.sort((a, b) => b.n - a.n || b.p.calls - a.p.calls || a.p.name.localeCompare(b.p.name));
  return xs.map((x, rank) => ({ ...x, rank }));
};

// A face's size by how close they are: the closest biggest, falling away to dots.
const sizeOf = (rank: number) => Math.max(5, 60 / (1 + rank / 11));

// Everyone in a sunflower around you: each further out than the one before, at the golden angle from them, so the
// rings fill evenly however many there are. Returns positions in a box of the given size, you at its middle.
function sunflower(ranked: Ranked[], w: number, h: number) {
  const you = 54;
  let area = 0;
  const raw = ranked.map((r) => {
    const s = sizeOf(r.rank);
    const gap = r.rank < FACES ? 6 : 2.5;
    area += ((s + gap) / 2) ** 2 * 3.6;
    return { s, r: you / 2 + 8 + Math.sqrt(area / Math.PI), a: r.rank * GOLDEN - Math.PI / 2 };
  });
  const outer = Math.max(you, ...raw.map((x) => x.r + x.s / 2));
  const k = Math.min(1.25, (Math.min(w, h) / 2 - 8) / outer);
  return { k, you: you * Math.min(1, k + 0.15), at: raw.map((x) => ({ x: w / 2 + Math.cos(x.a) * x.r * k, y: h / 2 + Math.sin(x.a) * x.r * k, s: Math.max(4, x.s * Math.min(1, k + 0.15)) })) };
}

export function PeopleOrbit({ people, year, onYear, onOpen }: { people: Person[]; year: string; onYear: (y: string) => void; onOpen: (p: Person) => void }) {
  const years = useMemo(() => [...new Set(people.flatMap((p) => Object.keys(p.years)))].sort(), [people]);
  const totals = useMemo(() => Object.fromEntries(years.map((y) => [y, people.reduce((a, p) => a + (p.years[y] ?? 0), 0)])), [people, years]);
  const ranked = useMemo(() => rankedIn(people, year), [people, year]);
  const prev = useMemo(() => {
    const i = years.indexOf(year);
    return i > 0 ? new Map(rankedIn(people, years[i - 1]).map((r) => [r.p.key, r.rank])) : null;
  }, [people, years, year]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const side = width >= 720;
  const w = side ? width - 290 : width, h = Math.round(Math.min(560, Math.max(320, w * 0.86)));
  const layout = useMemo(() => sunflower(ranked, w, h), [ranked, w, h]);
  const pos = useMemo(() => new Map(ranked.map((r, i) => [r.p.key, { ...layout.at[i], r }])), [ranked, layout]);
  const [hover, setHover] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      const i = years.indexOf(year);
      if (i >= years.length - 1) { setPlaying(false); return; }
      onYear(years[i + 1]);
      if (i + 1 === years.length - 1) setPlaying(false);
    }, 1500);
    return () => clearInterval(t);
  }, [playing, year, years]);
  const play = () => {
    if (playing) { setPlaying(false); return; }
    if (year === 'all' || year === years[years.length - 1]) onYear(years[0]);
    setPlaying(true);
  };
  const newIn = (p: Person) => year !== 'all' && p.first?.ts.slice(0, 4) === year;
  const hp = hover ? pos.get(hover) : undefined;
  const move = (r: Ranked) => {
    if (newIn(r.p)) return { cls: 'new', text: 'New' };
    const before = prev?.get(r.p.key);
    if (before === undefined) return prev ? { cls: 'new', text: 'Back' } : null;
    const d = before - r.rank;
    return d > 0 ? { cls: 'up', text: `▲ ${d}` } : d < 0 ? { cls: 'down', text: `▼ ${-d}` } : { cls: 'same', text: '–' };
  };
  const top = ranked.slice(0, 8);
  const total = year === 'all' ? ranked.reduce((a, r) => a + r.n, 0) : totals[year] ?? 0;
  const maxYear = Math.max(1, ...Object.values(totals));
  return (
    <div className={`orbit-wrap ${side ? 'side' : ''}`} ref={ref} data-testid="orbit">
      <div className="orbit" style={{ width: w, height: h }} onMouseLeave={() => setHover(null)} data-year={year}>
        <svg className="orbit-rings" width={w} height={h} aria-hidden>
          {[0.36, 0.64, 0.92].map((f, i) => <circle key={i} cx={w / 2} cy={h / 2} r={(Math.min(w, h) / 2) * f} style={{ animationDelay: `${i * 120}ms` }} />)}
        </svg>
        <span className="orbit-you" style={{ width: layout.you, height: layout.you, left: w / 2 - layout.you / 2, top: h / 2 - layout.you / 2 }}>You</span>
        {people.map((p) => {
          const at = pos.get(p.key);
          const s = at?.s ?? 6;
          // Not in this year: tucked away just past the edge, so they fly in from outside when they come back.
          const x = at?.x ?? w / 2 + Math.cos(p.name.length * 2.4) * (w / 2 + 40), y = at?.y ?? h / 2 + Math.sin(p.name.length * 2.4) * (h / 2 + 40);
          const face = at && at.r.rank < FACES;
          const style = { transform: `translate(${x - 30}px, ${y - 30}px) scale(${s / 60})`, ...tone(toneOf(p.name)),
            '--d': `${at ? Math.min(at.r.rank, 60) * 9 : 0}ms` } as CSSProperties;
          return (
            <button key={p.key} className={`orbit-node${face ? ' face' : ''}${at ? '' : ' gone'}${hover === p.key ? ' on' : ''}${at && newIn(p) ? ' fresh' : ''}`} style={style}
              tabIndex={face ? 0 : -1} aria-hidden={!at} aria-label={at ? `${p.name}, ${ordinal(at.r.rank + 1)}` : undefined} data-testid={face ? 'orbit-face' : undefined}
              onMouseEnter={() => at && setHover(p.key)} onFocus={() => at && setHover(p.key)} onBlur={() => setHover(null)} onClick={() => at && onOpen(p)}>
              {face ? <Avatar name={p.name} who={p.key} size={60} /> : <i />}
            </button>
          );
        })}
        {hp && (
          <div className="viz-tip orbit-tip" style={{ left: hp.x + hp.s / 2 - 8, top: hp.y - hp.s / 2 + 4 }} role="status" data-testid="orbit-tip">
            <div><b>{hp.r.p.name}</b></div>
            <div>{ordinal(hp.r.rank + 1)} {year === 'all' ? 'of all time' : `in ${year}`} · {counted(hp.r.n, 'message')}</div>
            {(() => { const m = move(hp.r); return m && m.cls !== 'same' ? <div className="viz-tip-title">{m.cls === 'new' && m.text === 'New' ? `First talked in ${year}` : m.text === 'Back' ? `Back after a quiet ${years[years.indexOf(year) - 1]}` : `${m.cls === 'up' ? 'Up' : 'Down'} from ${ordinal(prev!.get(hp.r.p.key)! + 1)} the year before`}</div> : null; })()}
          </div>
        )}
      </div>
      <div className="orbit-side" data-testid="circle">
        <div className="orbit-year" key={year}>{year === 'all' ? 'All Time' : year}</div>
        <div className="orbit-sub tnum">{counted(ranked.length, 'person', 'people')} · {counted(total, 'message')}</div>
        <ol className="orbit-list">
          {top.map((r) => {
            const m = move(r);
            return (
              <li key={r.p.key}>
                <button className={hover === r.p.key ? 'on' : ''} onMouseEnter={() => setHover(r.p.key)} onMouseLeave={() => setHover(null)} onClick={() => onOpen(r.p)} data-testid="orbit-row">
                  <span className="orbit-n">{r.rank + 1}</span>
                  <Avatar name={r.p.name} who={r.p.key} size={26} />
                  <span className="truncate">{r.p.name}</span>
                  {m && <em className={`orbit-move ${m.cls}`}>{m.text}</em>}
                  <span className="num">{count(r.n)}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="orbit-legend"><i className="dot-you" />Nearer you, more messages{year !== 'all' ? <> · <i className="dot-new" />first talked that year</> : null}</p>
      </div>
      <div className="orbit-scrub">
        <button className="glass-pill" onClick={play} data-testid="orbit-play" aria-label={playing ? 'Pause' : 'Play the years'}>
          {playing ? <span className="pause-glyph" aria-hidden><i /><i /></span> : <Glyph name="play" size={11} />}{playing ? 'Pause' : 'Play the Years'}
        </button>
        <Scrubber years={years} totals={totals} max={maxYear} value={year} onChange={(y) => { setPlaying(false); onYear(y); }} />
      </div>
    </div>
  );
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

// The years as a track to drag along (or arrow through), each with a little bar of how much you talked that year.
function Scrubber({ years, totals, max, value, onChange }: { years: string[]; totals: Record<string, number>; max: number; value: string; onChange: (y: string) => void }) {
  const all = ['all', ...years];
  const every = Math.ceil(years.length / 12); // with many years, every few labeled (and the one you're on)
  const track = useRef<HTMLDivElement>(null);
  const down = useRef(false);
  const at = (x: number) => {
    const el = track.current;
    if (!el) return;
    const cells = [...el.querySelectorAll<HTMLElement>('[data-y]')];
    const hit = cells.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; });
    if (hit && hit.dataset.y !== value) onChange(hit.dataset.y!);
  };
  return (
    <div className="scrubber" ref={track} role="slider" tabIndex={0} aria-label="Year" aria-valuetext={value === 'all' ? 'All time' : value}
      aria-valuemin={0} aria-valuemax={all.length - 1} aria-valuenow={all.indexOf(value)} data-testid="orbit-years"
      onPointerDown={(e) => { down.current = true; e.currentTarget.setPointerCapture(e.pointerId); at(e.clientX); }}
      onPointerMove={(e) => down.current && at(e.clientX)} onPointerUp={() => { down.current = false; }} onPointerCancel={() => { down.current = false; }}
      onKeyDown={(e) => {
        const i = all.indexOf(value);
        if (e.key === 'ArrowRight' && i < all.length - 1) { e.preventDefault(); onChange(all[i + 1]); }
        if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); onChange(all[i - 1]); }
      }}>
      {all.map((y) => (
        <span key={y} data-y={y} className={`scrub-cell${y === value ? ' on' : ''}${y === 'all' ? ' all' : ''}`} data-testid={`orbit-year-${y}`}>
          {y !== 'all' && <i style={{ height: `${Math.max(5, ((totals[y] ?? 0) / max) * 58)}%` }} />}
          <b className={y === 'all' || y === value || (years.indexOf(y) % every === 0) ? '' : 'quiet'}>{y === 'all' ? 'All' : `’${y.slice(2)}`}</b>
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- a lifeline: someone's years with you

// Each year of yours as a cell, filled by how much you talked with them that year (against their own busiest year),
// so you can see when in your life someone was there. However many years, it stays about as wide as a dozen.
const cellsOf = (n: number) => {
  const gap = n > 24 ? 1 : 2;
  return { cell: n <= 12 ? 12 : Math.max(3, Math.floor((166 - (n - 1) * gap) / n)), gap };
};
const lifeVars = (n: number) => { const { cell, gap } = cellsOf(n); return { '--cell': `${cell}px`, '--gap': `${gap}px` } as CSSProperties; };
export function Lifeline({ years, by, tint }: { years: string[]; by: Record<string, number>; tint?: string }) {
  const max = Math.max(1, ...Object.values(by));
  return (
    <span className="lifeline" aria-hidden style={{ ...lifeVars(years.length), ...(tint ? tone(tint) : {}) }}>
      {years.map((y) => {
        const n = by[y] ?? 0;
        return <i key={y} title={n ? `${y}: ${counted(n, 'message')}` : `${y}: none`} style={n ? { opacity: 0.22 + 0.78 * Math.sqrt(n / max) } : undefined} className={n ? 'on' : ''} />;
      })}
    </span>
  );
}

export function LifelineAxis({ years }: { years: string[] }) {
  if (years.length < 2) return null;
  const { cell, gap } = cellsOf(years.length);
  return <span className="lifeline-axis" aria-hidden style={{ width: years.length * cell + (years.length - 1) * gap }}><span>{years[0]}</span><span>{years[years.length - 1]}</span></span>;
}

// ---------------------------------------------------------------- the story of you two

type Mark = { month: string; label: string; glyph: string };

// Month by month from the first message to the last: yours above the line, theirs below (blue and gray, as Messages
// colors them), or one wave when there's no telling sides. Hover reads a month; a click opens that month's first
// message, when there is one.
export function StoryWave({ months, up, down, upLabel, downLabel, photos, marks, onMonth, testId = 'story' }: {
  months: string[]; up: Record<string, number>; down?: Record<string, number>; upLabel: string; downLabel?: string; photos?: Record<string, number>;
  marks?: Mark[]; onMonth?: (m: string) => void; testId?: string;
}) {
  const ms = useMemo(() => fillMonths(months), [months]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip>(null);
  const h = down ? 220 : 160, top = 26, base = down ? top + (h - top - 26) / 2 : h - 26;
  const half = down ? (h - top - 26) / 2 - 4 : h - top - 26 - 4;
  const max = Math.max(1, ...ms.map((m) => Math.max(up[m] ?? 0, down?.[m] ?? 0)));
  const x = (i: number) => (ms.length < 2 ? width / 2 : 6 + (i / (ms.length - 1)) * (width - 12));
  const path = (vals: number[], dir: 1 | -1) => {
    if (!width || !ms.length) return '';
    const pts = vals.map((v, i) => [x(i), base - dir * (v / max) * half] as const);
    const side = pts.length < 2 ? 14 : 0; // one month alone is a bar
    let d = `M${pts[0][0] - side},${base} L${pts[0][0] - side},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
      d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
    }
    const [end, y] = pts[pts.length - 1];
    return `${d} L${end + side},${y} L${end + side},${base} Z`;
  };
  const ups = ms.map((m) => up[m] ?? 0), downs = down ? ms.map((m) => down[m] ?? 0) : [];
  const ticks = yearTicks(ms);
  const pmax = Math.max(1, ...Object.values(photos ?? {}));
  const monthAt = (e: MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || !ms.length) return null;
    return Math.max(0, Math.min(ms.length - 1, Math.round(((e.clientX - r.left - 6) / Math.max(1, width - 12)) * (ms.length - 1))));
  };
  const pick = (e: MouseEvent) => {
    const i = monthAt(e);
    if (i === null) return;
    setAt(i);
    const m = ms[i];
    const rows: [string, string][] = [[count(up[m] ?? 0), upLabel]];
    if (down) rows.push([count(down[m] ?? 0), downLabel ?? '']);
    if (photos?.[m]) rows.push([count(photos[m]), photos[m] === 1 ? 'photo together' : 'photos together']);
    setTip(tipAt(e, ref, onMonth && (up[m] || down?.[m]) ? `${monthLabel(m)} · click to read it` : monthLabel(m), rows));
  };
  return (
    <div className={`wave ${onMonth ? 'clickable' : ''}`} ref={ref} style={{ height: h }} data-testid={testId}
      onMouseMove={pick} onMouseLeave={() => { setAt(null); setTip(null); }}
      onClick={(e) => { const i = monthAt(e); if (i !== null && onMonth && ((up[ms[i]] ?? 0) + (down?.[ms[i]] ?? 0)) > 0) onMonth(ms[i]); }}>
      {width > 0 && (
        <svg width={width} height={h} aria-hidden>
          <defs>
            <linearGradient id={`${testId}-up`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--wave-up)" stopOpacity="0.95" /><stop offset="1" stopColor="var(--wave-up)" stopOpacity="0.55" /></linearGradient>
            <linearGradient id={`${testId}-down`} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="var(--wave-down)" stopOpacity="0.95" /><stop offset="1" stopColor="var(--wave-down)" stopOpacity="0.5" /></linearGradient>
          </defs>
          {ticks.map((t) => { const i = ms.indexOf(t.key); return <line key={t.key} className="wave-year" x1={x(i)} x2={x(i)} y1={top - 6} y2={h - 20} />; })}
          <g className="wave-waves">
            <path d={path(ups, 1)} fill={`url(#${testId}-up)`} />
            {down && <path d={path(downs, -1)} fill={`url(#${testId}-down)`} />}
          </g>
          <line className="wave-base" x1={0} x2={width} y1={base} y2={base} />
          {photos && ms.map((m, i) => photos[m] ? <circle key={m} className="wave-photo" cx={x(i)} cy={h - 22} r={1.5 + 3 * Math.sqrt(photos[m] / pmax)} style={{ animationDelay: `${400 + i * 6}ms` }} /> : null)}
          {at !== null && <line className="wave-cursor" x1={x(at)} x2={x(at)} y1={top - 8} y2={h - 18} />}
          {ticks.map((t) => <text key={t.key} className="wave-tick" x={x(ms.indexOf(t.key)) + 3} y={h - 4}>{t.label}</text>)}
        </svg>
      )}
      {width > 0 && marks?.map((k, j) => {
        const i = ms.indexOf(k.month);
        if (i < 0) return null;
        const left = Math.max(0, Math.min(width - 10, x(i)));
        return <span key={j} className={`wave-mark ${left > width * 0.7 ? 'end' : left < width * 0.15 ? 'start' : ''}`} style={{ left, animationDelay: `${700 + j * 120}ms` }}><Glyph name={k.glyph} size={10} />{k.label}</span>;
      })}
      {down && width > 0 && <><span className="wave-side up">{upLabel}</span><span className="wave-side down">{downLabel}</span></>}
      <TipBox tip={tip} />
    </div>
  );
}

// ---------------------------------------------------------------- who reaches out: a seesaw

// Two people on a seesaw that tips toward whoever does more of something, by how much more (up to 16°).
export function Seesaw({ title, left, right, leftName, rightName, rightWho, verb, testId }: {
  title: string; left: number; right: number; leftName: string; rightName: string; rightWho?: string | null; verb: string; testId?: string;
}) {
  const total = Math.max(1, left + right);
  const lean = ((right - left) / total) * 16; // degrees, clockwise: the right side goes down
  const lp = Math.round((left / total) * 100);
  return (
    <div className="seesaw" data-testid={testId}>
      <div className="seesaw-title">{title}</div>
      <div className="seesaw-stage" style={{ '--lean': `${lean}deg` } as CSSProperties}>
        <div className="seesaw-beam">
          <span className="seesaw-seat l"><span className="seesaw-you">You</span></span>
          <span className="seesaw-seat r"><Avatar name={rightName} who={rightWho} size={40} /></span>
        </div>
        <span className="seesaw-pivot" />
      </div>
      <div className="seesaw-scores">
        <span><b>{lp}%</b> {leftName === 'You' ? 'you' : leftName}</span>
        <span><b>{100 - lp}%</b> {firstName(rightName)}</span>
      </div>
      <div className="seesaw-note">{lp === 50 ? `You ${verb} ${left === right ? '' : 'about '}as often as each other` : left > right ? `You ${verb} more often` : `${firstName(rightName)} ${verb.replace(/^(\w+)/, '$1s')} more often`}</div>
    </div>
  );
}

// ---------------------------------------------------------------- your hours, as a clock

// The day as a clock face, midnight at the top: each hour a petal as long as how much you talked then, the night
// half shaded. Hover an hour for its count.
export function HourClock({ hours, unit = 'messages', testId = 'hour-clock' }: { hours: number[]; unit?: string; testId?: string }) {
  const S = 220, c = S / 2, r0 = 30, r1 = c - 16;
  const max = Math.max(1, ...hours);
  const peak = hours.indexOf(Math.max(...hours));
  const [on, setOn] = useState<number | null>(null);
  const arc = (h: number, len: number) => {
    const a0 = ((h - 0.42) / 24) * 2 * Math.PI - Math.PI / 2, a1 = ((h + 0.42) / 24) * 2 * Math.PI - Math.PI / 2;
    const r = r0 + len * (r1 - r0);
    const p = (a: number, rr: number) => `${c + Math.cos(a) * rr},${c + Math.sin(a) * rr}`;
    return `M${p(a0, r0)} L${p(a0, r)} A${r},${r} 0 0 1 ${p(a1, r)} L${p(a1, r0)} A${r0},${r0} 0 0 0 ${p(a0, r0)} Z`;
  };
  const total = hours.reduce((a, b) => a + b, 0);
  const shown = on ?? peak;
  return (
    <div className="hour-clock" data-testid={testId}>
      <svg viewBox={`0 0 ${S} ${S}`} width={S} height={S} onMouseLeave={() => setOn(null)} role="img" aria-label={`Most often around ${hourLabel(peak)}`}>
        <path className="clock-night" d={`M${c},${c - r1 - 6} A${r1 + 6},${r1 + 6} 0 0 0 ${c},${c + r1 + 6} Z`} transform={`rotate(90 ${c} ${c})`} />
        <circle className="clock-face" cx={c} cy={c} r={r1 + 6} />
        {[0.5, 1].map((f) => <circle key={f} className="clock-ring" cx={c} cy={c} r={r0 + f * (r1 - r0)} />)}
        {hours.map((n, h) => (
          <path key={h} d={arc(h, Math.max(0.03, n / max))} className={`clock-petal${h === shown ? ' on' : ''}`} style={{ animationDelay: `${h * 22}ms` }}
            onMouseEnter={() => setOn(h)} data-hour={h} />
        ))}
        {[0, 6, 12, 18].map((h) => {
          const a = (h / 24) * 2 * Math.PI - Math.PI / 2;
          return <text key={h} className="clock-label" x={c + Math.cos(a) * (r1 + 9)} y={c + Math.sin(a) * (r1 + 9) + 3.5}>{h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`}</text>;
        })}
      </svg>
      <div className="clock-center">
        <b>{hourLabel(shown)}</b>
        <span className="tnum">{total ? `${Math.round((hours[shown] / total) * 100)}%` : '–'}</span>
      </div>
      <div className="clock-note">{on === null ? <>Most often around <b>{hourLabel(peak)}</b></> : <>{counted(hours[on], unit.replace(/s$/, ''), unit)} around {hourLabel(on)}</>}</div>
    </div>
  );
}

// ---------------------------------------------------------------- biggest days, as calendar pages

export function DayCards({ days, onOpen, testId = 'day-card' }: { days: { date: string; messages: number; rowid: number }[]; onOpen: (rowid: number) => void; testId?: string }) {
  const max = Math.max(1, ...days.map((d) => d.messages));
  return (
    <div className="day-cards">
      {days.map((d, i) => {
        const t = new Date(`${d.date}T12:00:00`);
        return (
          <button key={d.date} className="day-card" onClick={() => onOpen(d.rowid)} data-testid={testId} style={{ animationDelay: `${i * 55}ms` }}
            title={`${dayLabel(d.date)}: ${counted(d.messages, 'message')}. Click to read that day`}>
            <span className="day-top">{t.toLocaleDateString(undefined, { weekday: 'short' })}</span>
            <span className="day-num">{t.getDate()}</span>
            <span className="day-month">{t.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</span>
            <span className="day-meter"><i style={{ width: `${Math.max(8, (d.messages / max) * 100)}%` }} /></span>
            <span className="day-count tnum">{counted(d.messages, 'message')}</span>
            {i === 0 && <span className="day-badge" title="The busiest of all"><Glyph name="sparkle" size={10} /></span>}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- words you both use

export function WordDuet({ words, emoji, them, onWord }: {
  words: { word: string; mine: number; theirs: number; rowid: number }[]; emoji: { emoji: string; mine: number; theirs: number }[]; them: string; onWord: (rowid: number) => void;
}) {
  const max = Math.max(1, ...words.flatMap((w) => [w.mine, w.theirs]));
  return (
    <div className="duet" data-testid="word-duet">
      <div className="duet-head"><span>You</span><span>{firstName(them)}</span></div>
      {words.map((w, i) => (
        <button key={w.word} className="duet-row" onClick={() => onWord(w.rowid)} style={{ animationDelay: `${i * 35}ms` }} data-testid="duet-word"
          title={`You said it ${counted(w.mine, 'time')}, ${firstName(them)} ${counted(w.theirs, 'time')}. Click for the first time either of you did`}>
          <span className="duet-bar l"><i style={{ width: `${(w.mine / max) * 100}%` }} /><em className="tnum">{count(w.mine)}</em></span>
          <span className="duet-word">{w.word}</span>
          <span className="duet-bar r"><i style={{ width: `${(w.theirs / max) * 100}%` }} /><em className="tnum">{count(w.theirs)}</em></span>
        </button>
      ))}
      {emoji.length > 0 && (
        <div className="duet-emoji">
          {emoji.map((e, i) => (
            <span key={e.emoji} className="duet-e" style={{ animationDelay: `${200 + i * 50}ms` }} title={`You: ${counted(e.mine, 'time')} · ${firstName(them)}: ${counted(e.theirs, 'time')}`}>
              <span>{e.emoji}</span><b><i style={{ width: `${(e.mine / Math.max(1, e.mine + e.theirs)) * 100}%` }} /></b>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- a group chat, as its members' faces

// Circles packed tight around the biggest, each as big (by area) as its share: each next one goes where it touches
// one already placed, nearest the middle without overlapping any.
export function packCircles(rs: number[], gap = 1.5): { x: number; y: number; r: number }[] {
  const out: { x: number; y: number; r: number }[] = [];
  for (const r of rs) {
    if (!out.length) { out.push({ x: 0, y: 0, r }); continue; }
    let best: { x: number; y: number; r: number } | null = null, bd = Infinity;
    for (const p of out) {
      for (let k = 0; k < 36; k++) {
        const a = (k / 36) * 2 * Math.PI + out.length;
        const x = p.x + Math.cos(a) * (p.r + r + gap), y = p.y + Math.sin(a) * (p.r + r + gap);
        const d = Math.hypot(x, y);
        if (d >= bd) continue;
        if (out.every((q) => Math.hypot(q.x - x, q.y - y) >= q.r + r + gap - 0.01)) { best = { x, y, r }; bd = d; }
      }
    }
    out.push(best!);
  }
  return out;
}

type Member = { name: string; messages: number; who?: string | null; onOpen?: () => void };

export function FaceCluster({ members, size, max = 12, interactive, testId }: { members: Member[]; size: number; max?: number; interactive?: boolean; testId?: string }) {
  const ms = members.filter((m) => m.messages > 0).slice(0, max);
  const total = Math.max(1, members.reduce((a, m) => a + m.messages, 0));
  const [on, setOn] = useState<string | null>(null);
  const placed = useMemo(() => {
    if (!ms.length) return [];
    const big = Math.max(...ms.map((m) => m.messages));
    const rs = ms.map((m) => Math.max(0.3, Math.sqrt(m.messages / big)) * 10);
    const ps = packCircles(rs, interactive ? 0.9 : 0.6);
    const x0 = Math.min(...ps.map((p) => p.x - p.r)), x1 = Math.max(...ps.map((p) => p.x + p.r));
    const y0 = Math.min(...ps.map((p) => p.y - p.r)), y1 = Math.max(...ps.map((p) => p.y + p.r));
    const k = size / Math.max(x1 - x0, y1 - y0);
    const ox = (size - (x1 - x0) * k) / 2 - x0 * k, oy = (size - (y1 - y0) * k) / 2 - y0 * k;
    return ps.map((p) => ({ x: p.x * k + ox, y: p.y * k + oy, d: p.r * 2 * k }));
  }, [ms.map((m) => `${m.name}:${m.messages}`).join('|'), size, interactive]);
  if (!ms.length) return <span className="face-cluster" style={{ width: size, height: size }} aria-hidden />;
  const hit = ms.find((m) => m.name === on);
  return (
    <span className={`face-cluster${interactive ? ' live' : ''}`} style={{ width: size, height: size }} aria-hidden={!interactive} data-testid={testId} onMouseLeave={() => setOn(null)}>
      {ms.map((m, i) => {
        const p = placed[i];
        if (!p) return null;
        const style = { left: p.x - p.d / 2, top: p.y - p.d / 2, width: p.d, height: p.d, animationDelay: `${i * 50}ms` } as CSSProperties;
        const face = m.name === 'You' ? <span className="cluster-you" style={{ fontSize: p.d * 0.3 }}>You</span> : <Avatar name={m.name} who={m.who ?? m.name} size={p.d} />;
        return interactive && m.onOpen
          ? <button key={m.name} className={`cluster-face${on === m.name ? ' on' : ''}`} style={style} onMouseEnter={() => setOn(m.name)} onFocus={() => setOn(m.name)} onClick={m.onOpen} aria-label={m.name} data-testid="cluster-face">{face}</button>
          : <span key={m.name} className={`cluster-face${on === m.name ? ' on' : ''}`} style={style} onMouseEnter={() => interactive && setOn(m.name)}>{face}</span>;
      })}
      {interactive && hit && (() => {
        const p = placed[ms.indexOf(hit)];
        return (
          <span className="viz-tip" style={{ left: p.x + p.d / 2 - 10, top: p.y - p.d / 2 + 6 }} role="status">
            <div><b>{hit.name}</b></div>
            <div>{counted(hit.messages, 'message')} · {Math.round((hit.messages / total) * 100)}%</div>
            {hit.onOpen && <div className="viz-tip-title">Click for their page</div>}
          </span>
        );
      })()}
    </span>
  );
}

// Who talks in a chat: the faces, and beside them everyone in order with their share.
export function WhoTalks({ members, size }: { members: Member[]; size: number }) {
  const total = Math.max(1, ...members.map((m) => m.messages));
  return (
    <div className="who-talks">
      <FaceCluster members={members} size={size} interactive testId="who-talks" />
      <ol className="who-list">
        {members.map((m, i) => {
          const body: ReactNode = <><span className="truncate">{m.name}</span><span className="who-share"><i style={{ width: `${(m.messages / total) * 100}%`, animationDelay: `${i * 40}ms` }} /></span><span className="num">{count(m.messages)}</span></>;
          return <li key={m.name}>{m.onOpen ? <button onClick={m.onOpen} title={`${m.name}: open their page`}>{body}</button> : <span title={m.name}>{body}</span>}</li>;
        })}
      </ol>
    </div>
  );
}
