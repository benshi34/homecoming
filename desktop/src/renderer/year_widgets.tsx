// Your Year's numbers as widgets, the way the Home Screen and Fitness show theirs: each number drawn as what it is.
// Where you went on a globe that turns (drag it), the people you talked to as faces, your messages month by month
// (yours above the line, theirs below), your steps as a ring and a skyline of days, the days you made something as a
// calendar, your photos by month, your trips on the year's line, the hours you messaged on a clock, the songs on a
// record; every other number with its months. Every number the year has is here: one no widget knows gets a small one.
// A widget opens the page it comes from, on the same year.

import { type CSSProperties, Fragment, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { count } from '../shared/format.ts';
import { hourLabel, type Leg, type World, type YearStory } from '../shared/explore.ts';
import { Avatar, type Ctx, dayLabel, FirstBadge, flagOf, greatCircle, Num, shortRange, tone, tripTitle, useSize, useThumbs, type View, YEAR_WORD } from './explore.tsx';
import { Glyph } from './icons.tsx';
import { reducedMotion } from './ui.tsx';

export const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const monthName = (i: number) => new Date(2000, i, 15).toLocaleDateString(undefined, { month: 'long' });
const unit = (n: number, label: string) => (YEAR_WORD[label] ? YEAR_WORD[label][n === 1 ? 0 : 1] : label);
const EARTH_KM = 40075;
const STRIDE_KM = 0.000762; // an average walking step, for steps as a distance

// The small widgets: each number's picture and color, and the page it opens.
const SMALL: Record<string, { glyph: string; tone: string; page?: View }> = {
  emails: { glyph: 'envelope', tone: 'blue' },
  searches: { glyph: 'search', tone: 'orange', page: { id: 'curiosity' } },
  'pages visited': { glyph: 'globe', tone: 'teal', page: { id: 'rhythms', kind: 'browsing' } },
  calls: { glyph: 'phone', tone: 'green' },
  'AI conversations': { glyph: 'sparkle', tone: 'purple', page: { id: 'made' } },
  commits: { glyph: 'branch', tone: 'indigo', page: { id: 'made' } },
  'notes and documents': { glyph: 'doc', tone: 'yellow', page: { id: 'made' } },
  posts: { glyph: 'hash', tone: 'teal', page: { id: 'made' } },
  events: { glyph: 'calendar', tone: 'red' },
  payments: { glyph: 'card', tone: 'green' },
  'voice memos': { glyph: 'wave', tone: 'pink' },
  'videos watched': { glyph: 'video', tone: 'red', page: { id: 'watching' } },
  videos: { glyph: 'video', tone: 'purple' },
  'songs played': { glyph: 'music', tone: 'pink', page: { id: 'listening' } },
};

export function YearWidgets({ d, world, ctx, openTrip }: { d: YearStory; world: World | null; ctx: Ctx; openTrip: (id: string) => void }) {
  const counts = d.counts;
  const months = d.months ?? {};
  const shown = new Set<string>(); // the numbers a big widget shows
  const out: { size: Size; make: (wide?: Wide) => ReactNode }[] = [];
  const add = (size: Size, make: (wide?: Wide) => ReactNode) => out.push({ size, make });
  const msgs = d.messages.sent + d.messages.received;
  if (d.travel.km > 0) add('l', () => <GlobeWidget key="globe" d={d} world={world} onOpen={() => ctx.open({ id: 'journeys', year: d.year })} />);
  if (d.people.count) add('m', () => <PeopleWidget key="people" d={d} ctx={ctx} />);
  if (msgs) {
    shown.add('messages');
    add('m', () => <MessagesWidget key="messages" d={d} total={counts.messages ?? msgs} />);
  }
  if (d.steps) add('m', () => <StepsWidget key="steps" d={d} onOpen={() => ctx.open({ id: 'movement', year: d.year })} />);
  if (d.made.days) {
    for (const k of ['commits', 'notes and documents', 'posts', 'AI conversations']) shown.add(k);
    add('m', () => <MadeWidget key="made" d={d} onOpen={() => ctx.open({ id: 'made', year: d.year })} />);
  }
  if (d.photos.count) {
    shown.add('photos');
    shown.add('videos');
    add('m', () => <PhotosWidget key="photos" d={d} onRecord={ctx.onRecord} />);
  }
  if (d.trip_count) add('m', () => <TripsWidget key="trips" d={d} openTrip={openTrip} onOpen={() => ctx.open({ id: 'places', year: d.year })} />);
  if (d.rhythm.hours?.some(Boolean)) add('s', (w) => <ClockWidget key="clock" d={d} wide={w} onOpen={() => ctx.open({ id: 'rhythms', year: d.year })} />);
  if (counts['songs played']) {
    shown.add('songs played');
    add('s', (w) => <RecordWidget key="songs" d={d} wide={w} plays={counts['songs played']} onOpen={() => ctx.open({ id: 'listening', year: d.year })} />);
  }
  if (d.firsts.count) add('s', (w) => <FirstsWidget key="firsts" d={d} wide={w} onOpen={() => ctx.open({ id: 'firsts', year: d.year })} />);
  for (const [label, n] of Object.entries(counts)) {
    if (shown.has(label) || !n) continue;
    const s = SMALL[label] ?? { glyph: 'stream', tone: 'graphite' };
    add('s', (w) => <SmallWidget key={label} label={label} n={n} wide={w} months={months[label]} glyph={s.glyph} t={s.tone} onOpen={s.page ? () => ctx.open({ ...s.page!, year: d.year } as View) : undefined} />);
  }
  const wide = fill(out.map((o) => o.size));
  return <div className="yw-grid" data-testid="year-numbers" key={d.year}>{out.map((o, i) => <Slot key={i} i={i}>{o.make(wide[i])}</Slot>)}</div>;
}

type Size = 's' | 'm' | 'l';
type Wide = 'm' | 'full';
// Four columns: a large widget takes four places, a medium two, a small one. What's left over in the last row goes
// to the small ones at the end (two left: both widen; one: the last widens; three: the last takes the whole row), so
// the grid ends square. With two columns, the same choices leave an even number of small ones, so it ends square too.
function fill(sizes: Size[]): (Wide | undefined)[] {
  const wide: (Wide | undefined)[] = sizes.map(() => undefined);
  const used = sizes.reduce((a, s) => a + (s === 'l' ? 4 : s === 'm' ? 2 : 1), 0);
  const left = (4 - (used % 4)) % 4;
  const smalls = sizes.flatMap((s, i) => (s === 's' ? [i] : []));
  const last = smalls[smalls.length - 1];
  if (left === 1 && last !== undefined) wide[last] = 'm';
  else if (left === 2 && smalls.length >= 2) wide[smalls[smalls.length - 2]] = wide[last] = 'm';
  else if (left === 3 && last !== undefined) wide[last] = 'full';
  else if (left === 2 && !smalls.length) {
    const lastM = sizes.lastIndexOf('m');
    if (lastM >= 0) wide[lastM] = 'full';
  }
  return wide;
}

// Each widget comes in a beat after the one before it.
function Slot({ i, children }: { i: number; children: ReactNode }) {
  return <div className="yw-slot" style={{ '--i': Math.min(i, 14) } as CSSProperties}>{children}</div>;
}

// A widget: its size (small, a square; medium, two wide; large, two by two), its color, a small heading, and what it
// shows. With onOpen, a click (or Return) opens its page; a picture inside it can open something of its own.
function Card({ size, wide, t, glyph, title, onOpen, className, testId, children, style }: {
  size: Size; wide?: Wide; t: string; glyph: string; title: string; onOpen?: () => void; className?: string; testId: string; children: ReactNode; style?: CSSProperties;
}) {
  const key = (e: KeyboardEvent) => {
    if (onOpen && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault();
      onOpen();
    }
  };
  return (
    <div className={`yw yw-${size} ${wide ? `yw-w${wide}` : ''} ${onOpen ? 'go' : ''} ${className ?? ''}`} style={{ ...tone(t), ...style }} onClick={onOpen} onKeyDown={key}
      tabIndex={onOpen ? 0 : undefined} role={onOpen ? 'link' : undefined} data-testid={testId}>
      <div className="yw-head"><Glyph name={glyph} size={12} strokeWidth={2.2} /><span>{title}</span>{onOpen && <Glyph name="chevronRight" size={10} strokeWidth={2.6} className="yw-go" />}</div>
      {children}
    </div>
  );
}

const stop = (f: () => void) => (e: { stopPropagation: () => void }) => {
  e.stopPropagation();
  f();
};

// ---------------------------------------------------------------- the globe

// Where you went: the Earth as dots of land, turning slowly (not with Reduce Motion), each journey an arc drawing
// itself in the order you went, a light where each began and ended. Drag to turn it.
function GlobeWidget({ d, world, onOpen }: { d: YearStory; world: World | null; onOpen: () => void }) {
  const t = d.travel;
  const around = t.km / EARTH_KM;
  const flags = t.countries.map((c) => flagOf(c)).filter(Boolean) as string[];
  const sub = [t.flights ? `${count(t.flights)} ${t.flights === 1 ? 'flight' : 'flights'}` : '', `${count(t.countries.length)} ${t.countries.length === 1 ? 'country' : 'countries'}`].filter(Boolean).join(' · ');
  return (
    <Card size="l" t="blue" glyph="globe" title="On the move" onOpen={onOpen} className="yw-globe" testId="yw-globe">
      <Globe legs={t.legs} world={world} />
      <div className="yw-globe-words">
        <div className="yw-num"><Num value={t.km} /> <small>km</small></div>
        <div className="yw-sub">{sub}</div>
        {around >= 0.25 && <div className="yw-sub">{around.toFixed(1)}× around the Earth</div>}
      </div>
      {flags.length > 0 && <div className="yw-flags" title={t.countries.join(', ')}>{flags.map((f, i) => <span key={i} style={{ animationDelay: `${600 + i * 60}ms` }}>{f}</span>)}</div>}
    </Card>
  );
}

const landCache = new WeakMap<World, Float32Array>();
// The land as dots about two degrees apart (fewer toward the poles, so they're as far apart there): [lat, lon, ...].
function landDots(world: World): Float32Array {
  const kept = landCache.get(world);
  if (kept) return kept;
  const out: number[] = [];
  const STEP = 1.9;
  for (let lat = -57; lat <= 80; lat += STEP) {
    // Where this row crosses a coast, west to east: with an odd number still to come, it's on land.
    const coasts: number[] = [];
    for (const r of world.rings) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i], [xj, yj] = r[j];
        if ((yi > lat) !== (yj > lat)) coasts.push(((xj - xi) * (lat - yi)) / (yj - yi) + xi);
      }
    }
    coasts.sort((a, b) => a - b);
    const step = STEP / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    let past = 0;
    for (let lon = -180; lon < 180; lon += step) {
      while (past < coasts.length && coasts[past] <= lon) past++;
      if ((coasts.length - past) % 2) out.push(lat, lon);
    }
  }
  const dots = new Float32Array(out);
  landCache.set(world, dots);
  return dots;
}

const RAD = Math.PI / 180;

// What a globe shows: the land's dots, each journey's arc (oldest first), a light at each place, and the way it faces to
// begin with, toward where you went.
export interface GlobeParts { dots: Float32Array; arcs: { pts: [number, number][]; flew: boolean; km: number }[]; lights: [number, number, number][]; start: { lon: number; lat: number } }
export function useGlobe(legs: Leg[], world: World | null): GlobeParts {
  const dots = useMemo(() => (world ? landDots(world) : new Float32Array()), [world]);
  const arcs = useMemo(() => [...legs].reverse().map((l) => ({ pts: greatCircle(l.from, l.to, 36), flew: l.flew, km: l.km })), [legs]);
  const lights = useMemo(() => {
    const m = new Map<string, [number, number, number]>();
    for (const l of legs) for (const p of [l.from, l.to]) {
      const k = `${Math.round(p.lat * 2)},${Math.round(p.lon * 2)}`;
      const e = m.get(k) ?? [p.lat, p.lon, 0];
      e[2] += 1;
      m.set(k, e);
    }
    return [...m.values()];
  }, [legs]);
  // Facing where you went: the middle of the places, on a circle for longitude.
  const start = useMemo(() => {
    if (!lights.length) return { lon: -30, lat: 20 };
    const sx = lights.reduce((a, [, lon, n]) => a + Math.cos(lon * RAD) * n, 0), sy = lights.reduce((a, [, lon, n]) => a + Math.sin(lon * RAD) * n, 0);
    const lat = lights.reduce((a, [la, , n]) => a + la * n, 0) / lights.reduce((a, [, , n]) => a + n, 0);
    return { lon: Math.atan2(sy, sx) / RAD, lat: Math.max(-25, Math.min(45, lat)) };
  }, [lights]);
  return useMemo(() => ({ dots, arcs, lights, start }), [dots, arcs, lights, start]);
}

// Draws it: in a W by H box, a globe of radius R in the middle of (cx, cy), facing (lon, lat). drawn: how much of an arc
// is there yet, 0 to 1.
export function drawGlobe(ctx2: CanvasRenderingContext2D, { dots, arcs, lights }: GlobeParts, o: {
  W: number; H: number; dpr: number; R: number; cx: number; cy: number; lon: number; lat: number; drawn?: (n: number) => number;
}) {
  const { W, H, dpr, R, cx, cy } = o;
  const l0 = o.lon * RAD, p0 = o.lat * RAD, sp0 = Math.sin(p0), cp0 = Math.cos(p0);
  ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx2.clearRect(0, 0, W, H);
  // The glow round it, then the sea.
  const halo = ctx2.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.32);
  halo.addColorStop(0, 'rgba(80,150,255,0.30)');
  halo.addColorStop(1, 'rgba(80,150,255,0)');
  ctx2.fillStyle = halo;
  ctx2.fillRect(0, 0, W, H);
  const sea = ctx2.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
  sea.addColorStop(0, '#1b2d55');
  sea.addColorStop(1, '#070c1a');
  ctx2.fillStyle = sea;
  ctx2.beginPath();
  ctx2.arc(cx, cy, R, 0, Math.PI * 2);
  ctx2.fill();
  // [x, y, facing] for a point at a height over the ground (h, of the radius); facing < 0 is the far side.
  const at = (lat: number, lon: number, h = 0): [number, number, number] => {
    const p = lat * RAD, dl = lon * RAD - l0, cp = Math.cos(p), sp = Math.sin(p), cd = Math.cos(dl);
    const k = R * (1 + h);
    return [cx + k * cp * Math.sin(dl), cy - k * (cp0 * sp - sp0 * cp * cd), sp0 * sp + cp0 * cp * cd];
  };
  // The land: brighter toward you, fading at the edge.
  for (let i = 0; i < dots.length; i += 2) {
    const [x, y, f] = at(dots[i], dots[i + 1]);
    if (f <= 0.02) continue;
    ctx2.fillStyle = `rgba(150,195,255,${(0.18 + f * 0.62).toFixed(3)})`;
    const s = 0.9 + f * 0.9;
    ctx2.fillRect(x - s / 2, y - s / 2, s, s);
  }
  // The journeys, oldest first, lifted off the ground in the middle.
  arcs.forEach((a, n) => {
    const k = o.drawn ? o.drawn(n) : 1;
    if (!k) return;
    const lift = Math.min(0.15, 0.03 + a.km / 50000);
    const upto = Math.max(1, Math.round(k * (a.pts.length - 1)));
    ctx2.beginPath();
    let pen = false;
    for (let i = 0; i <= upto; i++) {
      const s = i / (a.pts.length - 1);
      const [x, y, f] = at(a.pts[i][0], a.pts[i][1], Math.sin(Math.PI * s) * lift);
      const shows = f > 0 || Math.hypot(x - cx, y - cy) > R;
      if (!shows) {
        pen = false;
        continue;
      }
      if (pen) ctx2.lineTo(x, y);
      else ctx2.moveTo(x, y);
      pen = true;
    }
    ctx2.strokeStyle = a.flew ? 'rgba(255,200,90,0.9)' : 'rgba(120,230,200,0.85)';
    ctx2.lineWidth = a.flew ? 1.4 : 1.1;
    ctx2.shadowColor = a.flew ? 'rgba(255,190,80,0.9)' : 'rgba(110,230,200,0.9)';
    ctx2.shadowBlur = 6;
    ctx2.stroke();
    ctx2.shadowBlur = 0;
  });
  // A light at each place: bigger where more journeys began or ended.
  for (const [lat, lon, n] of lights) {
    const [x, y, f] = at(lat, lon);
    if (f <= 0) continue;
    const r = 1.6 + Math.sqrt(n) * 0.8;
    const glow = ctx2.createRadialGradient(x, y, 0, x, y, r * 3);
    glow.addColorStop(0, 'rgba(255,240,200,0.95)');
    glow.addColorStop(1, 'rgba(255,220,150,0)');
    ctx2.fillStyle = glow;
    ctx2.beginPath();
    ctx2.arc(x, y, r * 3, 0, Math.PI * 2);
    ctx2.fill();
  }
}

function Globe({ legs, world }: { legs: Leg[]; world: World | null }) {
  const [box, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const parts = useGlobe(legs, world);
  const { arcs, start } = parts;
  const view = useRef({ lon: start.lon, lat: start.lat, drag: null as null | { x: number; y: number; lon: number; lat: number }, idle: 0 });
  useEffect(() => {
    view.current.lon = start.lon;
    view.current.lat = start.lat;
  }, [start]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !size.w || !size.h) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d')!;
    const still = reducedMotion();
    const born = performance.now();
    let raf = 0, seen = true, last = born;
    const io = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      if (seen && !raf) raf = requestAnimationFrame(frame);
    });
    io.observe(c);
    function frame(now: number) {
      raf = 0;
      const v = view.current, dt = Math.min(64, now - last);
      last = now;
      if (!still && !v.drag && now > v.idle) v.lon += dt * 0.006; // a turn a minute
      draw(g, now - born, still);
      if (seen && document.visibilityState === 'visible') raf = requestAnimationFrame(frame);
    }
    const draw = (ctx2: CanvasRenderingContext2D, age: number, motionless: boolean) => {
      const W = size.w, H = size.h, v = view.current;
      // The globe sits to the right and a little low, the words over the space it leaves. Each journey draws itself in
      // over a second, one after another.
      drawGlobe(ctx2, parts, { W, H, dpr, R: Math.min(H * 0.5, W * 0.46), cx: W * 0.62, cy: H * 0.62, lon: v.lon, lat: v.lat,
        drawn: (n) => (motionless ? 1 : Math.max(0, Math.min(1, (age - 500 - (n / Math.max(1, arcs.length)) * 2200) / 900))) });
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [size.w, size.h, parts]);

  // Dragging turns it (and doesn't open Journeys); it starts turning by itself again a moment after.
  const moved = useRef(false);
  return (
    <div ref={box} className="yw-globe-box" data-testid="yw-globe-canvas"
      onPointerDown={(e) => {
        moved.current = false;
        view.current.drag = { x: e.clientX, y: e.clientY, lon: view.current.lon, lat: view.current.lat };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const g = view.current.drag;
        if (!g) return;
        if (Math.abs(e.clientX - g.x) + Math.abs(e.clientY - g.y) > 3) moved.current = true;
        view.current.lon = g.lon - (e.clientX - g.x) * 0.45;
        view.current.lat = Math.max(-60, Math.min(70, g.lat + (e.clientY - g.y) * 0.35));
      }}
      onPointerUp={() => {
        view.current.drag = null;
        view.current.idle = performance.now() + 1800;
      }}
      onClickCapture={(e) => moved.current && e.stopPropagation()}>
      <canvas ref={canvas} style={{ width: size.w, height: size.h }} role="img" aria-label={`A globe with ${legs.length} journeys`} />
    </div>
  );
}

// ---------------------------------------------------------------- people

// The people you talked to most as faces, bigger for more messages, packed together; the new ones ringed. A face
// opens their page.
function PeopleWidget({ d, ctx }: { d: YearStory; ctx: Ctx }) {
  const p = d.people;
  const circle = p.circle?.length ? p.circle : p.top.map((x) => ({ ...x, new: false }));
  const nm = p.new_months ?? [];
  const peak = nm.length && Math.max(...nm) > 0 ? nm.indexOf(Math.max(...nm)) : -1;
  const [box, size] = useSize<HTMLDivElement>();
  const placed = useMemo(() => pack(circle.map((c) => c.messages), size.w, size.h), [circle, size.w, size.h]);
  return (
    <Card size="m" t="green" glyph="people" title="Your people" onOpen={() => ctx.open({ id: 'people' })} testId="yw-people" className="yw-split">
      <div className="yw-side">
        <div className="yw-num"><Num value={p.count} /></div>
        <div className="yw-sub">{unit(p.count, 'people you talked to')}</div>
        {p.new > 0 && <div className="yw-pill"><b><Num value={p.new} /></b> new{peak >= 0 ? `, most in ${monthName(peak)}` : ''}</div>}
      </div>
      <div className="yw-faces" ref={box}>
        {placed.map((c, i) => {
          const who = circle[i];
          return (
            <button key={who.key} className={`yw-face ${who.new ? 'new' : ''}`} title={`${who.name} · ${count(who.messages)} ${who.messages === 1 ? 'message' : 'messages'}${who.new ? ' · new this year' : ''}`}
              style={{ left: c.x - c.r, top: c.y - c.r, width: c.r * 2, height: c.r * 2, animationDelay: `${120 + i * 35}ms`, '--drift': `${(i % 5) * 0.7}s` } as CSSProperties}
              onClick={stop(() => ctx.open({ id: 'person', key: who.key, name: who.name }))}>
              <Avatar name={who.name} who={who.key} size={Math.round(c.r * 2)} />
            </button>
          );
        })}
      </div>
    </Card>
  );
}

// Circles for these sizes packed toward the middle of a box: the biggest first, each where it first fits on a spiral
// out from the center. [x, y, r] in the box; ones that don't fit are left out. `fill`: how much of the box they cover.
export function pack(values: number[], w: number, h: number, fill = 0.5): { x: number; y: number; r: number }[] {
  if (!w || !h || !values.length) return [];
  const area = w * h * fill;
  const total = values.reduce((a, v) => a + Math.sqrt(Math.max(1, v)), 0);
  const rs = values.map((v) => Math.max(9, Math.min(h * 0.34, Math.sqrt((Math.sqrt(Math.max(1, v)) / total) * area / Math.PI))));
  const out: { x: number; y: number; r: number }[] = [];
  for (const r of rs) {
    let spot: { x: number; y: number; r: number } | null = null;
    for (let s = 0; s < 2400 && !spot; s++) {
      const a = s * 0.31, dist = s * 0.35;
      const x = w / 2 + Math.cos(a) * dist * (w / h) ** 0.5, y = h / 2 + Math.sin(a) * dist / (w / h) ** 0.5;
      if (x - r < 1 || x + r > w - 1 || y - r < 1 || y + r > h - 1) continue;
      if (out.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r + r + 2)) spot = { x, y, r };
    }
    if (spot) out.push(spot);
    else break;
  }
  return out;
}

// ---------------------------------------------------------------- messages

// Your messages and theirs, month by month: yours rising above the line, theirs hanging below.
function MessagesWidget({ d, total }: { d: YearStory; total: number }) {
  const ms = d.messages.months ?? [];
  const max = Math.max(1, ...ms.map(([a, b]) => Math.max(a, b)));
  const busiest = ms.length ? ms.map(([a, b]) => a + b).reduce((bi, v, i, arr) => (v > arr[bi] ? i : bi), 0) : -1;
  const names = d.messages.apps.map((a) => a.app);
  const apps = names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return (
    <Card size="m" t="blue" glyph="bubbles" title="Messages" testId="yw-messages" className="yw-split">
      <div className="yw-side">
        <div className="yw-num"><Num value={total} /></div>
        <div className="yw-sub">{unit(total, 'messages')}{apps ? ` in ${apps}` : ''}</div>
        <div className="yw-legend"><span><i className="mine" />{count(d.messages.sent)} yours</span><span><i className="theirs" />{count(d.messages.received)} theirs</span></div>
      </div>
      {ms.length === 12 && (
        <div className="yw-mirror" aria-label="Messages by month">
          {ms.map(([mine, theirs], i) => (
            <div key={i} className={`yw-mcol ${i === busiest ? 'peak' : ''}`} title={`${monthName(i)}: ${count(mine)} yours, ${count(theirs)} theirs`}>
              <span className="up"><i style={{ height: `${(mine / max) * 100}%`, animationDelay: `${200 + i * 40}ms` }} /></span>
              <span className="down"><i style={{ height: `${(theirs / max) * 100}%`, animationDelay: `${260 + i * 40}ms` }} /></span>
              <em>{MONTH_LETTERS[i]}</em>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- steps

// Your steps: a ring for a day's average against 10,000 (as Fitness closes one), and every day as a skyline, your
// best day lit.
function StepsWidget({ d, onOpen }: { d: YearStory; onOpen: () => void }) {
  const s = d.steps!;
  const days = d.days?.steps ?? {};
  const list = Object.entries(days);
  const max = Math.max(1, ...list.map(([, n]) => n));
  const share = Math.min(1.5, s.average / 10000);
  const C = 2 * Math.PI * 26;
  return (
    <Card size="m" t="red" glyph="heart" title="Steps" onOpen={onOpen} testId="yw-steps" className="yw-split">
      <div className="yw-side">
        <div className="yw-ringrow">
          <svg className="yw-ring" viewBox="0 0 64 64" aria-hidden>
            <circle cx="32" cy="32" r="26" className="track" />
            <circle cx="32" cy="32" r="26" className="fill" style={{ strokeDasharray: C, '--to': C * (1 - Math.min(1, share)) } as CSSProperties} />
            {share > 1 && <circle cx="32" cy="32" r="26" className="fill lap" style={{ strokeDasharray: C, '--to': C * (2 - share) } as CSSProperties} />}
          </svg>
          <div>
            <div className="yw-num"><Num value={s.total} /></div>
            <div className="yw-sub">{unit(s.total, 'steps')} · {count(s.average)} a day</div>
          </div>
        </div>
        <div className="yw-pill">≈ {count(Math.round(s.total * STRIDE_KM))} km on foot</div>
      </div>
      {list.length > 20 && (
        <div className="yw-skyline" title={`Your best: ${count(s.best.steps)} on ${dayLabel(s.best.date)}`}>
          {list.map(([day, n], i) => <i key={day} className={day === s.best.date ? 'best' : ''} style={{ height: `${Math.max(2, (n / max) * 100)}%`, animationDelay: `${150 + i * 2}ms` }} />)}
          <em>Best: {count(s.best.steps)}, {new Date(`${s.best.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</em>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- what you made

const MADE_WORDS: Record<string, string> = { commits: 'commits', 'notes and documents': 'notes and documents', posts: 'posts', 'AI conversations': 'AI conversations' };
const MADE_KEY: Record<string, string> = { code: 'commits', writing: 'notes and documents', posts: 'posts', ai: 'AI conversations' };

// The days you made something, as a calendar of the year a column a week (as a contributions graph shows one), your
// longest run of days outlined; and what you made, in all.
function MadeWidget({ d, onOpen }: { d: YearStory; onOpen: () => void }) {
  const made = d.days?.made ?? {};
  const y = Number(d.year);
  const first = new Date(y, 0, 1);
  const lead = first.getDay(); // the week starts on Sunday, as Calendar's does
  const days = Math.round((new Date(y + 1, 0, 1).getTime() - first.getTime()) / 864e5);
  const vals = Object.values(made).sort((a, b) => a - b);
  const q = (p: number) => vals[Math.min(vals.length - 1, Math.floor(vals.length * p))] ?? 1;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  const streak = d.made.streak;
  const inStreak = (iso: string) => !!streak.start && !!streak.end && iso >= streak.start && iso <= streak.end && streak.days > 1;
  const cells: ReactNode[] = [];
  for (let i = 0; i < days; i++) {
    const dt = new Date(y, 0, 1 + i);
    const iso = `${y}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const n = made[iso] ?? 0;
    const level = !n ? 0 : n <= cuts[0] ? 1 : n <= cuts[1] ? 2 : n <= cuts[2] ? 3 : 4;
    const k = i + lead;
    cells.push(<i key={iso} className={`l${level} ${inStreak(iso) ? 'run' : ''}`} style={{ gridColumn: Math.floor(k / 7) + 1, gridRow: (k % 7) + 1, animationDelay: `${100 + Math.floor(k / 7) * 14}ms` }}
      title={`${dayLabel(iso)}${n ? `: ${count(n)}` : ''}`} />);
  }
  const totals = Object.entries(d.made.totals).filter(([, n]) => n).map(([k, n]) => [MADE_KEY[k] ?? k, n] as [string, number]);
  return (
    <Card size="m" t="indigo" glyph="code" title="What you made" onOpen={onOpen} testId="yw-made">
      <div className="yw-row">
        <div className="yw-num"><Num value={d.made.days} /> <small>{d.made.days === 1 ? 'day' : 'days'}</small></div>
        <div className="yw-sub">you made something{streak.days > 1 ? `, ${streak.days} in a row at best` : ''}</div>
      </div>
      <div className="yw-heat" style={{ gridTemplateColumns: `repeat(${Math.ceil((days + lead) / 7)}, 1fr)` }}>{cells}</div>
      {totals.length > 0 && <div className="yw-chips">{totals.map(([k, n]) => <span key={k}><b>{count(n)}</b> {unit(n, MADE_WORDS[k] ?? k)}</span>)}</div>}
    </Card>
  );
}

// ---------------------------------------------------------------- photos

// A photo from each month, January to December, its month over it; one opens it.
function PhotosWidget({ d, onRecord }: { d: YearStory; onRecord: (n: number) => void }) {
  const ms = d.photos.months;
  const th = useThumbs(ms.map((m) => m.rowid), 240);
  const counts = d.months?.photos ?? [];
  const peak = counts.length ? counts.indexOf(Math.max(...counts)) : -1;
  return (
    <Card size="m" t="purple" glyph="photo" title="Photos" testId="yw-photos" className="yw-split">
      <div className="yw-side">
        <div className="yw-num"><Num value={d.photos.count} /></div>
        <div className="yw-sub">{d.photos.count === 1 ? 'photo or video' : 'photos and videos'}</div>
        {peak >= 0 && counts[peak] > 0 && <div className="yw-pill">Most in {monthName(peak)}</div>}
      </div>
      <div className="yw-mosaic">
        {ms.map((m, i) => (
          <button key={m.month} onClick={stop(() => onRecord(m.rowid))} style={{ animationDelay: `${150 + i * 45}ms` }} title={`${monthName(Number(m.month.slice(5)) - 1)} · ${count(m.count)} ${m.count === 1 ? 'photo' : 'photos'}`}>
            {th.get(m.rowid) && <img src={th.get(m.rowid)} alt="" draggable={false} />}
            <span>{MONTH_LETTERS[Number(m.month.slice(5)) - 1]}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- trips

// Your trips on the year's line, January to December: each a bar as long as it lasted, its flag on a stem over it
// (raised a row when trips are close together); a flag opens its trip.
function TripsWidget({ d, openTrip, onOpen }: { d: YearStory; openTrip: (id: string) => void; onOpen: () => void }) {
  const y = Number(d.year);
  const t0 = new Date(y, 0, 1).getTime(), span = new Date(y + 1, 0, 1).getTime() - t0;
  const trips = d.timeline ?? d.trips;
  const pos = (iso: string) => Math.max(0, Math.min(1, (new Date(`${iso.slice(0, 10)}T12:00:00`).getTime() - t0) / span));
  // Two rows of flags: a flag goes in the first row with room for it, else the row whose last flag is furthest back.
  const rows = [-1, -1];
  const marks = [...trips].sort((a, b) => a.start.localeCompare(b.start)).map((t) => {
    const a = pos(t.start), b = Math.max(a + 0.006, pos(t.end) + 1 / 365), mid = (a + b) / 2;
    let row = rows.findIndex((x) => x < mid - 0.065);
    if (row < 0) row = rows[0] <= rows[1] ? 0 : 1;
    rows[row] = mid;
    return { t, a, b, mid, row };
  });
  const longest = [...trips].sort((a, b) => b.days - a.days)[0];
  return (
    <Card size="m" t="orange" glyph="airplane" title="Trips" onOpen={onOpen} testId="yw-trips">
      <div className="yw-row">
        <div className="yw-num"><Num value={d.trip_count} /></div>
        <div className="yw-sub">{d.trip_count === 1 ? 'trip' : 'trips'} away from home{longest ? `, the longest ${longest.days} ${longest.days === 1 ? 'day' : 'days'} (${tripTitle(longest)})` : ''}</div>
      </div>
      <div className="yw-line">
        {marks.map(({ t, a, b, mid, row }, i) => {
          const flag = t.countries.map(flagOf).find(Boolean);
          const delay = `${250 + i * 70}ms`;
          return (
            <Fragment key={t.id}>
              <i className="yw-trip-bar" style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%`, animationDelay: delay }} />
              <button className="yw-trip" onClick={stop(() => openTrip(t.id))} title={`${tripTitle(t)} · ${shortRange(t.start, t.end)}`}
                style={{ left: `${mid * 100}%`, '--row': row, animationDelay: delay } as CSSProperties}>
                {flag ?? <Glyph name="airplane" size={12} strokeWidth={2.2} />}
              </button>
            </Fragment>
          );
        })}
        <div className="yw-months">{MONTH_LETTERS.map((m, i) => <span key={i}>{m}</span>)}</div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- the clock

// The hours you messaged, round a clock face: midnight at the top, noon at the bottom, the busiest hour lit.
function ClockWidget({ d, wide, onOpen }: { d: YearStory; wide?: Wide; onOpen: () => void }) {
  const hours = d.rhythm.hours ?? [];
  const max = Math.max(1, ...hours);
  const peak = d.rhythm.peak_hour ?? hours.indexOf(max);
  return (
    <Card size="s" wide={wide} t="indigo" glyph="clock" title="Your hours" onOpen={onOpen} testId="yw-clock">
      <div className="yw-clock">
        <svg viewBox="-50 -50 100 100" aria-label={`Messages by hour; most at ${hourLabel(peak)}`}>
          <circle r="17" className="face" />
          {hours.map((n, h) => {
            const a = (h / 24) * Math.PI * 2 - Math.PI / 2, len = 6 + (n / max) * 24;
            return <line key={h} x1={Math.cos(a) * 20} y1={Math.sin(a) * 20} x2={Math.cos(a) * (20 + len)} y2={Math.sin(a) * (20 + len)} className={h === peak ? 'peak' : ''}
              style={{ animationDelay: `${150 + h * 25}ms` }} />;
          })}
          <text y="3.5" className="mid">{hourLabel(peak)}</text>
        </svg>
      </div>
      <div className="yw-sub yw-center">when you messaged most</div>
    </Card>
  );
}

// ---------------------------------------------------------------- songs

// The songs you played, on a record that spins (not with Reduce Motion): your artist and song of the year.
function RecordWidget({ d, wide, plays, onOpen }: { d: YearStory; wide?: Wide; plays: number; onOpen: () => void }) {
  const l = d.listening;
  return (
    <Card size="s" wide={wide} t="pink" glyph="music" title="Listening" onOpen={onOpen} testId="yw-songs">
      <div className="yw-vinyl-row">
        <div className="yw-vinyl" aria-hidden><i /></div>
        <div className="yw-vinyl-words">
          <div className="yw-num"><Num value={plays} /></div>
          <div className="yw-sub">{unit(plays, 'songs played')}</div>
        </div>
      </div>
      {l?.artist && <div className="yw-sub yw-top truncate" title={l.track ? `${l.track.title} · ${l.track.artist}` : l.artist.name}><b>{l.artist.name}</b>{l.minutes ? ` · ${count(Math.round(l.minutes / 60))} h in all` : ''}</div>}
    </Card>
  );
}

// ---------------------------------------------------------------- firsts

// The things you did for the first time, as cards fanned in a hand: each its badge and what it was. They spread a
// little when you point at them.
function FirstsWidget({ d, wide, onOpen }: { d: YearStory; wide?: Wide; onOpen: () => void }) {
  const f = d.firsts;
  const top = f.highlights.slice(0, wide ? 5 : 3);
  return (
    <Card size="s" wide={wide} t="orange" glyph="sparkle" title="Firsts" onOpen={onOpen} testId="yw-firsts">
      <div className="yw-fan">{top.map((x, i) => (
        <span key={`${x.kind}${x.what}`} title={x.detail ? `${x.what}, ${x.detail}` : x.what} style={{ '--k': i - (top.length - 1) / 2, animationDelay: `${200 + i * 90}ms` } as CSSProperties}>
          <FirstBadge i={x} /><em>{x.what}</em>
        </span>
      ))}</div>
      <div className="yw-row yw-center">
        <div className="yw-num"><Num value={f.count} /></div>
        <div className="yw-sub">{f.count === 1 ? 'first' : 'firsts'} this year</div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- the rest

// A number and its months as bars, its busiest month darker.
function SmallWidget({ label, n, wide, months, glyph, t, onOpen }: { label: string; n: number; wide?: Wide; months?: number[]; glyph: string; t: string; onOpen?: () => void }) {
  const ms = months?.length === 12 && months.some(Boolean) ? months : null;
  const max = ms ? Math.max(...ms) : 0;
  const peak = ms ? ms.indexOf(max) : -1;
  const title = label[0].toUpperCase() + label.slice(1);
  return (
    <Card size="s" wide={wide} t={t} glyph={glyph} title={title} onOpen={onOpen} testId="yw-small" className="yw-small">
      <div className="yw-num"><Num value={n} /></div>
      <div className="yw-sub">{unit(n, label)}{peak >= 0 ? `, most in ${monthName(peak)}` : ''}</div>
      {ms && (
        <div className="yw-spark" aria-hidden>
          {ms.map((v, i) => <i key={i} className={i === peak ? 'peak' : ''} style={{ height: `${Math.max(4, (v / max) * 100)}%`, animationDelay: `${180 + i * 30}ms` }} />)}
        </div>
      )}
    </Card>
  );
}
