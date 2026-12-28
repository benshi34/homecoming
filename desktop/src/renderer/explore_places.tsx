// Explore's travel pages, each part drawn as what it is: Places and Trips (a map you play through the years, where
// home was and when you were away, a passport of every country), a trip (a postcard, and its route day by day with
// that day's photos), and Journeys (how far that is, the longest and most travelled, a departures board, the
// countries in the order you went). Maps are drawn from the coastlines that come with the app: no tiles, nothing
// fetched. Everything animates in once and holds still under Reduce Motion; anything from a record opens it.

import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { type HomeBase, type Journeys, type JourneyPlace, type Leg, overDateLine, type PassportStamp, type Places, type Trip, type TripStop, type World } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { placeYears } from '../shared/share_places.ts';
import {
  atDateLine, Avatar, counted, dayLabel, Eyebrow, flagOf, monthYear, Num, Segmented, shortRange, tone, tripTitle,
  useKept, useSize, useThumbs, wrap,
} from './explore.tsx';
import { Glyph } from './icons.tsx';
import { type PhotoCard, spreadOf, usePhotoHover } from './photo_hover.tsx';
import { Button, reducedMotion } from './ui.tsx';

// ---------------------------------------------------------------- maps

export const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360)) * (180 / Math.PI);
export type Box = { x0: number; x1: number; y0: number; y1: number }; // longitude, and Mercator y in degrees
const WORLD_BOX = { x0: -180, x1: 180, y0: merc(-58), y1: merc(78) };

// A box around these places, padded, at least `min` degrees across, grown on its short side to the w:h of the map.
export function fit(pts: { lat: number; lon: number }[], w: number, h: number, min = 1, pad = 0.1): Box {
  let b = pts.length ? { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity } : { ...WORLD_BOX };
  for (const p of pts) b = { x0: Math.min(b.x0, p.lon), x1: Math.max(b.x1, p.lon), y0: Math.min(b.y0, merc(p.lat)), y1: Math.max(b.y1, merc(p.lat)) };
  const px = (b.x1 - b.x0) * pad, py = (b.y1 - b.y0) * pad;
  b = { x0: b.x0 - px, x1: b.x1 + px, y0: b.y0 - py, y1: b.y1 + py };
  if (b.x1 - b.x0 < min) b = { ...b, x0: (b.x0 + b.x1 - min) / 2, x1: (b.x0 + b.x1 + min) / 2 };
  if (b.y1 - b.y0 < min) b = { ...b, y0: (b.y0 + b.y1 - min) / 2, y1: (b.y0 + b.y1 + min) / 2 };
  const aspect = w / h || 2, bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  if (bw / bh > aspect) { const g = (bw / aspect - bh) / 2; b = { ...b, y0: b.y0 - g, y1: b.y1 + g }; } else { const g = (bh * aspect - bw) / 2; b = { ...b, x0: b.x0 - g, x1: b.x1 + g }; }
  return b;
}
export const proj = (b: Box, w: number, h: number) => ({
  x: (lon: number) => ((lon - b.x0) / (b.x1 - b.x0)) * w,
  y: (lat: number) => ((b.y1 - merc(lat)) / (b.y1 - b.y0)) * h,
});

// The coastlines cut at the date line, each with its box, worked out once.
const piecesOf = (() => {
  const seen = new WeakMap<World, { r: [number, number][]; b: Box }[]>();
  return (world: World) => {
    let p = seen.get(world);
    if (!p) {
      p = world.rings.flatMap(atDateLine).map((r) => {
        let b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
        for (const [lon, lat] of r) b = { x0: Math.min(b.x0, lon), x1: Math.max(b.x1, lon), y0: Math.min(b.y0, merc(lat)), y1: Math.max(b.y1, merc(lat)) };
        return { r, b };
      });
      seen.set(world, p);
    }
    return p;
  };
})();

// The land in a box as one path; the land a world over either side too, for a box past the date line.
export function landPath(world: World | null, box: Box, w: number, h: number): string {
  if (!world || !w || !h) return '';
  const P = proj(box, w, h);
  let d = '';
  for (const shift of [0, -360, 360]) {
    for (const { r, b } of piecesOf(world)) {
      if (b.x1 + shift < box.x0 || b.x0 + shift > box.x1 || b.y1 < box.y0 || b.y0 > box.y1) continue;
      let last = '';
      let part = '';
      for (const [lon, lat] of r) {
        const pt = `${P.x(lon + shift).toFixed(1)},${P.y(lat).toFixed(1)}`;
        if (pt !== last) part += `${part ? 'L' : 'M'}${pt}`;
        last = pt;
      }
      d += `${part}Z`;
    }
  }
  return d;
}

// Faint lines of latitude and longitude, a few across the box, so a map of somewhere inland isn't a blank.
const unmerc = (y: number) => ((2 * Math.atan(Math.exp((y * Math.PI) / 180)) - Math.PI / 2) * 180) / Math.PI;
export function graticule(box: Box, w: number, h: number): string {
  const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30].find((s) => (box.x1 - box.x0) / s <= 7) ?? 30;
  const P = proj(box, w, h);
  let d = '';
  for (let lon = Math.ceil(box.x0 / step) * step; lon < box.x1; lon += step) d += `M${P.x(lon).toFixed(1)},0V${h}`;
  for (let lat = Math.ceil(unmerc(box.y0) / step) * step; lat < unmerc(box.y1); lat += step) d += `M0,${P.y(lat).toFixed(1)}H${w}`;
  return d;
}
// A scale bar's length in km and pixels: a round distance about a fifth of the map across, at its middle.
function scaleOf(box: Box, w: number): { km: number; px: number } {
  const kmPx = (111.32 * Math.cos((unmerc((box.y0 + box.y1) / 2) * Math.PI) / 180) * (box.x1 - box.x0)) / w;
  const km = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter((k) => k / kmPx <= Math.max(60, w / 5)).pop() ?? 1;
  return { km, px: km / kmPx };
}

const PauseIcon = () => <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden><rect x="1.5" y="1" width="3" height="9" rx="1" fill="currentColor" /><rect x="6.5" y="1" width="3" height="9" rx="1" fill="currentColor" /></svg>;
const PlayIcon = () => <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden><path d="M2.5 1.2v8.6a.6.6 0 0 0 .9.5l7-4.3a.6.6 0 0 0 0-1L3.4.7a.6.6 0 0 0-.9.5Z" fill="currentColor" /></svg>;

// Steps through `steps` while playing, `ms` each, then calls done.
function usePlay(playing: boolean, at: number, steps: number, step: (i: number) => void, done: () => void, ms: number) {
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => (at + 1 < steps ? step(at + 1) : done()), at < 0 ? 120 : ms);
    return () => clearTimeout(t);
  }, [playing, at, steps]);
}

export const hashOf = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.codePointAt(0)!) | 0; return Math.abs(h); };
const nextDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
const weekdayDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const shortKm = (n: number) => (n >= 100_000 ? `${Math.round(n / 1000)}k` : n >= 10_000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : count(Math.round(n)));

// ---------------------------------------------------------------- places and trips

const photosIn = (p: Places['points'][number], y: string) => (p.years ? p.years[y] ?? 0 : p.first.slice(0, 4) <= y && y <= p.last.slice(0, 4) ? p.photos : 0);

// Every country, from the first day you were there; from the counts alone (no dates) for a library built before.
export const stampsOf = (d: Places): PassportStamp[] => d.passport ?? Object.entries(d.countries).map(([country, photos]) => ({
  country, photos, first: d.first ?? '', last: d.last ?? '', days: 0, places: [], years: [], trips: d.trips.filter((t) => t.countries.includes(country)).length, rowid: 0,
}));
export const homeCountryOf = (d: Places) => {
  const h = [...(d.homes ?? [])].sort((a, b) => b.days - a.days)[0];
  return h?.country ?? Object.keys(d.countries)[0] ?? null;
};

// The hero: where you've been, and a scrubber under it to go through the years (or play them), the places of a year
// lit and the ones before it faded, a place new that year ringed.
export function PlacesHero({ data, world, onRecord, share }: { data: Places; world: World | null; onRecord: (n: number) => void; share?: ReactNode }) {
  const years = useMemo(() => placeYears(data), [data]);
  const [picked, setYear] = useKept('places-year', 'all');
  const [zoom, setZoom] = useKept<'yours' | 'world'>('map-zoom', 'yours');
  const [playing, setPlaying] = useState(false);
  const y = picked === 'all' || years.includes(picked) ? picked : 'all';
  usePlay(playing, years.indexOf(y), years.length, (i) => setYear(years[i]), () => { setYear('all'); setPlaying(false); }, 1400);
  const stamps = useMemo(() => stampsOf(data), [data]);
  const perYear = useMemo(() => Object.fromEntries(years.map((yy) => [yy, data.points.reduce((a, p) => a + photosIn(p, yy), 0)])), [data, years]);
  const all = y === 'all';
  const countries = all ? Object.keys(data.countries).length : stamps.filter((s) => s.years.includes(y)).length;
  const trips = all ? data.trips.length : data.trips.filter((t) => t.start.startsWith(y) || t.end.startsWith(y)).length;
  const places = all ? data.places : new Set(data.points.filter((p) => photosIn(p, y) > 0).map((p) => p.place ?? `${p.lat},${p.lon}`)).size;
  const fresh = all ? [] : stamps.filter((s) => s.first.startsWith(y));
  const span = data.first?.slice(0, 4) === data.last?.slice(0, 4) ? `in ${data.first?.slice(0, 4)}` : `${data.first?.slice(0, 4)} to ${data.last?.slice(0, 4)}`;
  return (
    <section className="explore-hero map-hero atlas-hero" style={tone('teal')} data-year={y}>
      <Atlas points={data.points} world={world} onRecord={onRecord} year={y} zoom={zoom} />
      <div className="map-bar">
        <Segmented glass value={zoom} onChange={setZoom} items={[{ id: 'yours', label: 'Where You\'ve Been' }, { id: 'world', label: 'World' }]} />
      </div>
      {share && <div className="map-share">{share}</div>}
      <div className="atlas-foot">
      <div className="map-overlay glass-panel atlas-stats">
        <Eyebrow glyph="globe">{all ? 'Places and Trips' : `Places and Trips in ${y}`}</Eyebrow>
        <div className="map-stats">
          <div><b><Num value={countries} id="places-countries" /></b><span>{countries === 1 ? 'country' : 'countries'}</span></div>
          <div><b><Num value={trips} id="places-trips" /></b><span>{trips === 1 ? 'trip' : 'trips'}</span></div>
          <div><b><Num value={places} id="places-places" /></b><span>{places === 1 ? 'place' : 'places'}</span></div>
        </div>
        <div className="map-note" key={y}>
          {all ? `${counted(data.photos_with_place, 'photo')}, ${span}`
            : fresh.length ? <>First time in {fresh.map((s) => <span key={s.country} className="atlas-new">{flagOf(s.country) ?? ''} {s.country}</span>)}</>
            : counted(perYear[y] ?? 0, 'photo')}
        </div>
      </div>
      {years.length > 1 && (
        <YearScrubber years={years} counts={perYear} value={y} playing={playing}
          onChange={(v) => { setPlaying(false); setYear(v); }} onPlay={() => { if (!playing && y !== 'all' && y === years[years.length - 1]) setYear('all'); setPlaying(!playing); }} />
      )}
      </div>
    </section>
  );
}

function Atlas({ points, world, onRecord, year, zoom }: { points: Places['points']; world: World | null; onRecord: (n: number) => void; year: string; zoom: 'yours' | 'world' }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const hover = usePhotoHover();
  const w = size.w, h = Math.round(Math.min(540, Math.max(360, w * 0.54)));
  // Fit the places where 98% of the photos are, so one far-off stray doesn't zoom the map out to the world; the same
  // box for every year, so scrubbing doesn't move the map.
  const [box, un] = useMemo(() => {
    if (zoom === 'world' || !points.length) return [fit([{ lon: -180, lat: -58 }, { lon: 180, lat: 78 }], w, h, 1, 0), (lon: number) => lon] as const;
    const sorted = [...points].sort((a, b) => b.photos - a.photos);
    const total = points.reduce((a, p) => a + p.photos, 0);
    let acc = 0;
    const core = sorted.filter((p) => (acc += p.photos) - p.photos < total * 0.98), near = overDateLine(core.map((p) => p.lon));
    return [fit(core.map((p) => ({ lat: p.lat, lon: near(p.lon) })), w, h, 4, 0.08), near] as const;
  }, [zoom, points, w, h]);
  const land = useMemo(() => landPath(world, box, w, h), [world, box, w, h]);
  const P = proj(box, w, h);
  const all = year === 'all';
  const maxAll = Math.max(1, ...points.map((p) => p.photos));
  const maxYear = all ? maxAll : Math.max(1, ...points.map((p) => photosIn(p, year)));
  const order = useMemo(() => [...points].sort((a, b) => b.photos - a.photos), [points]); // biggest under, smallest on top
  return (
    <div ref={ref} className="viz map atlas" style={{ height: h }}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label={`Map of ${counted(points.length, 'place')}`}>
          <rect width={w} height={h} className="map-sea" />
          <path d={land} className="map-land" />
          {order.map((p, i) => {
            const x = P.x(un(p.lon)), yy = P.y(p.lat);
            if (x < -20 || x > w + 20 || yy < -20 || yy > h + 20) return null;
            const n = all ? p.photos : photosIn(p, year), first = p.first.slice(0, 4);
            const state = all ? 'on' : first > year ? 'later' : n === 0 ? 'past' : first === year ? 'new' : 'on';
            const r = state === 'later' ? 0 : state === 'past' ? 2 + 2.5 * Math.sqrt(p.photos / maxAll) : 3 + 10 * Math.sqrt(n / maxYear);
            return (
              <g key={`${p.lat},${p.lon}`} className={`atlas-dot ${state}`} data-testid="map-dot" onClick={() => onRecord(p.rowid)}
                {...hover.bind({ key: `${p.lat},${p.lon},${year}`, photos: p.sample ?? [p.rowid], title: p.place ?? 'A place', hint: 'Click to open the first photo there',
                  ...(all || n === 0
                    ? { rows: [[count(p.photos), p.photos === 1 ? 'photo' : 'photos'], [count(p.days), p.days === 1 ? 'day' : 'days']], sub: shortRange(p.first, p.last) }
                    : { rows: [[count(n), `${n === 1 ? 'photo' : 'photos'} in ${year}`], [count(p.photos), 'in all']],
                        sub: state === 'new' ? `First time: ${monthYear(`${p.first}T12:00:00`)}` : `Since ${monthYear(`${p.first}T12:00:00`)}` }) })}>
                <circle cx={x} cy={yy} r={Math.max(10, r)} fill="transparent" />
                <circle cx={x} cy={yy} r={r} className="dot" style={{ animationDelay: `${150 + Math.min(700, i * 2)}ms` }} />
                {state === 'new' && <circle key={year} cx={x} cy={yy} r={r} className="atlas-ring" />}
              </g>
            );
          })}
        </svg>
      )}
      {hover.card}
    </div>
  );
}

// A year scrubber: drag along it, click a year, step with the arrow keys, or play the years one after another. Each
// year's bar is how many photos with a place it has.
function YearScrubber({ years, counts, value, playing, onChange, onPlay }: { years: string[]; counts: Record<string, number>; value: string; playing: boolean;
  onChange: (y: string) => void; onPlay: () => void }) {
  const [track, size] = useSize<HTMLDivElement>();
  const at = value === 'all' ? -1 : years.indexOf(value);
  const max = Math.max(1, ...Object.values(counts));
  const every = size.w && size.w / years.length < 38 ? 2 : 1; // a label every other year when they don't fit
  const pick = (clientX: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r) return;
    const y = years[Math.max(0, Math.min(years.length - 1, Math.floor(((clientX - r.left) / r.width) * years.length)))];
    if (y !== value) onChange(y);
  };
  return (
    <div className="atlas-scrub glass-panel" data-testid="places-scrubber">
      <button className="atlas-play" onClick={onPlay} aria-label={playing ? 'Stop' : 'Play the years'} title={playing ? 'Stop' : 'Play the years'} data-testid="places-play">
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <button className={`atlas-all ${value === 'all' ? 'on' : ''}`} onClick={() => onChange('all')} aria-pressed={value === 'all'} data-testid="places-year-all">All</button>
      <div className="atlas-track" ref={track} role="slider" tabIndex={0} aria-label="Year" aria-valuemin={+years[0]} aria-valuemax={+years[years.length - 1]}
        aria-valuenow={at >= 0 ? +years[at] : undefined} aria-valuetext={value === 'all' ? 'All years' : value} data-testid="places-years"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pick(e.clientX); }}
        onPointerMove={(e) => { if (e.buttons & 1) pick(e.clientX); }}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
          if (step) { e.preventDefault(); onChange(years[Math.max(0, Math.min(years.length - 1, at < 0 ? (step > 0 ? 0 : years.length - 1) : at + step))]); }
          if (e.key === 'Home') onChange(years[0]);
          if (e.key === 'End') onChange(years[years.length - 1]);
          if (e.key === 'Escape' && value !== 'all') { e.stopPropagation(); onChange('all'); } // on All already, Esc is Back
        }}>
        {at >= 0 && <span className="atlas-thumb" style={{ left: `${(at / years.length) * 100}%`, width: `${100 / years.length}%` }} />}
        {years.map((y, i) => (
          <span key={y} className={`atlas-tick ${i === at ? 'on' : ''} ${counts[y] ? '' : 'none'}`} data-year={y} title={`${y}: ${counted(counts[y] ?? 0, 'photo')}`}>
            <i style={{ height: counts[y] ? 3 + 15 * Math.sqrt(counts[y] / max) : 2, animationDelay: `${300 + i * 40}ms` }} />
            <b>{(years.length - 1 - i) % every === 0 ? y : ''}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

// Everything under the hero: when you were home and away, every trip, and the passport.
export function PlacesBody({ data, onOpen, onRecord }: { data: Places; onOpen: (t: Trip) => void; onRecord: (n: number) => void }) {
  const [country, setCountry] = useKept<string | null>('trip-country', null);
  const tripsAt = useRef<HTMLDivElement>(null);
  const stamps = useMemo(() => stampsOf(data), [data]);
  const pick = (c: string | null) => {
    setCountry(c);
    if (c) requestAnimationFrame(() => tripsAt.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));
  };
  return (
    <>
      {data.trips.length > 0 && <HomeAndAway trips={data.trips} homes={data.homes ?? []} onOpen={onOpen} onRecord={onRecord} />}
      <div ref={tripsAt} className="trips-head">
        <h3 className="section-title">{country ? `Trips to ${country}` : 'Trips'}</h3>
        {country && <button className="chip trips-filter" onClick={() => pick(null)} data-testid="trips-filter">{flagOf(country) ?? ''} {country}<Glyph name="xmark" size={10} strokeWidth={2.4} /></button>}
      </div>
      <TripPostcards trips={country ? data.trips.filter((t) => t.countries.includes(country)) : data.trips} onOpen={onOpen} keep={country ?? 'all'} />
      <h3 className="section-title">Passport</h3>
      <p className="section-note">Every country, stamped the first time you were there. Click a stamp for its trips.</p>
      <Passport stamps={stamps} home={homeCountryOf(data)} picked={country} onPick={pick} onRecord={onRecord} />
    </>
  );
}

const HOME_TONES = ['blue', 'orange', 'purple', 'green', 'pink', 'indigo', 'brown', 'red'];
const doy = (d: string) => (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${d.slice(0, 4)}-01-01T00:00:00Z`)) / 864e5;
const yearDays = (y: number) => (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 366 : 365);
// A tooltip near the right edge goes on the pointer's left, so it never runs off the panel.
const tipSide = (tip: { x: number } | null, w: number) => (tip && w && tip.x > w - 230 ? ' tip-left' : '');

const homeName = (h: HomeBase) => h.place ?? h.country ?? 'Home';

// Each year a line from January to December, colored by where home was, with a bump for every trip: when you were
// away, at a glance. A trip or a home shows a few of its photos on hover and opens on a click.
function HomeAndAway({ trips, homes, onOpen, onRecord }: { trips: Trip[]; homes: HomeBase[]; onOpen: (t: Trip) => void; onRecord: (n: number) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const hover = usePhotoHover();
  const homeTone = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of homes) if (!m.has(homeName(h))) m.set(homeName(h), HOME_TONES[m.size % HOME_TONES.length]);
    return m;
  }, [homes]);
  const dates = [...trips.flatMap((t) => [t.start, t.end]), ...homes.flatMap((h) => [h.from, h.to])].sort();
  const y0 = +dates[0].slice(0, 4), y1 = +dates[dates.length - 1].slice(0, 4);
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y1 - i); // newest first
  const label = 46, right = size.w < 520 ? 0 : 118, top = 20, row = 34;
  const tw = Math.max(0, size.w - label - right);
  const x = (y: number, d: string) => label + (Math.max(0, Math.min(yearDays(y), doy(d))) / yearDays(y)) * tw;
  const inYear = (y: number, a: string, b: string) => a.slice(0, 4) <= String(y) && b.slice(0, 4) >= String(y);
  const clip = (y: number, a: string, b: string): [string, string] => [a.slice(0, 4) < String(y) ? `${y}-01-01` : a, b.slice(0, 4) > String(y) ? `${y}-12-31` : b];
  const height = top + years.length * row + 4;
  return (
    <section className="panel home-away" data-testid="home-and-away">
      <header className="panel-head"><div><h3>Home and away</h3><p>Each line is a year. Its color is where home was, and each bump is a trip.</p></div></header>
      <div ref={ref} className="viz away-viz" style={{ height }}>
        {tw > 0 && (
          <svg width={size.w} height={height} role="img" aria-label={`${counted(trips.length, 'trip')} over ${counted(years.length, 'year')}`}>
            {'JFMAMJJASOND'.split('').map((m, i) => (
              <text key={i} x={label + ((i + 0.5) / 12) * tw} y={12} className="tick" textAnchor="middle">{m}</text>
            ))}
            {years.map((y, j) => {
              const mid = top + j * row + row / 2;
              const ts = trips.filter((t) => inYear(y, t.start, t.end));
              const away = ts.reduce((a, t) => { const [s, e] = clip(y, t.start, t.end); return a + (doy(e) - doy(s) + 1); }, 0);
              return (
                <g key={y} className="away-row" style={{ '--row': j } as CSSProperties}>
                  <text x={0} y={mid + 4} className="away-year">{y}</text>
                  <rect x={label} y={mid - 2} width={tw} height={4} rx={2} className="away-track" />
                  {Array.from({ length: 11 }, (_, i) => <line key={i} x1={label + ((i + 1) / 12) * tw} x2={label + ((i + 1) / 12) * tw} y1={mid - 5} y2={mid + 5} className="away-month" />)}
                  {homes.filter((hm) => inYear(y, hm.from, hm.to)).map((hm) => {
                    const [s, e] = clip(y, hm.from, hm.to);
                    return (
                      <rect key={hm.from} x={x(y, s)} y={mid - 3} width={Math.max(3, x(y, e) - x(y, s))} height={6} rx={3} className="away-home"
                        style={tone(homeTone.get(homeName(hm)) ?? 'gray')} {...hover.bind(homeCard(hm))} onClick={() => onRecord(hm.rowid)} />
                    );
                  })}
                  {ts.map((t, i) => {
                    const [s, e] = clip(y, t.start, t.end);
                    const a = x(y, s), wd = Math.max(8, x(y, e) + tw / yearDays(y) - a);
                    return (
                      <g key={t.id} className="away-trip" data-testid="away-trip" onClick={() => onOpen(t)} {...hover.bind(tripCard(t))}>
                        <rect x={a - 3} y={mid - 13} width={wd + 6} height={26} fill="transparent" />
                        <rect x={a} y={mid - 8} width={wd} height={16} rx={8} className="away-bump" style={{ animationDelay: `${200 + j * 60 + i * 30}ms` }} />
                      </g>
                    );
                  })}
                  {right > 0 && <text x={size.w} y={mid + 4} textAnchor="end" className="away-sum">{ts.length ? `${counted(ts.length, 'trip')} · ${counted(Math.round(away), 'day')}` : 'Home all year'}</text>}
                </g>
              );
            })}
          </svg>
        )}
        {hover.card}
      </div>
      {homes.length > 0 && (
        <div className="away-homes">
          {[...homeTone.keys()].map((name) => {
            const stays = homes.filter((hm) => homeName(hm) === name);
            const a = stays[0].from.slice(0, 4), b = stays[stays.length - 1].to.slice(0, 4);
            return (
              <button key={name} className="away-home-chip" style={tone(homeTone.get(name) ?? 'gray')} onClick={() => onRecord(stays[0].rowid)} data-testid="home-base"
                aria-label={`Home in ${name}: ${stays.map((hm) => shortRange(hm.from, hm.to)).join('; ')}`}
                {...hover.bind({ key: `home ${name}`, photos: spreadOf(stays.flatMap((hm) => hm.sample ?? [hm.rowid]), 4), title: `Home in ${name}`,
                  rows: [[count(stays.reduce((a, hm) => a + hm.days, 0)), 'days with photos']], sub: stays.map((hm) => shortRange(hm.from, hm.to)).join('; '),
                  hint: 'Click to open the first photo there' })}>
                <i />{name}<em>{a === b ? a : `${a}–${b}`}</em>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

// The hover cards for a trip (photos from its days, its place and when) and a stretch at home.
const tripCard = (t: Trip): PhotoCard => ({
  key: `trip ${t.id}`, photos: [...new Set([t.sample[Math.floor(t.sample.length / 4)], coverOf(t), t.sample[Math.floor((t.sample.length * 3) / 4)]])].filter((r) => r !== undefined), title: tripTitle(t), flag: t.countries.map(flagOf).filter(Boolean).slice(0, 3).join(''),
  rows: [[count(t.days), t.days === 1 ? 'day' : 'days'], [count(t.photos), t.photos === 1 ? 'photo' : 'photos']], sub: shortRange(t.start, t.end), hint: 'Click for the trip',
});
const homeCard = (hm: HomeBase): PhotoCard => ({
  key: `home ${hm.from}`, photos: hm.sample ?? [hm.rowid], title: `Home: ${homeName(hm)}${hm.country && hm.place ? `, ${hm.country}` : ''}`,
  rows: [[count(hm.days), hm.days === 1 ? 'day with photos' : 'days with photos']], sub: shortRange(hm.from, hm.to), hint: 'Click to open the first photo there',
});

// The photo from the middle of a trip, where you were by then, not the plane window on the way.
const coverOf = (t: Trip) => t.sample[Math.floor((t.sample.length - 1) / 2)] ?? t.sample[0];

// Every trip as a postcard, by year: the first two dozen, and the rest on request.
function TripPostcards({ trips, onOpen, keep }: { trips: Trip[]; onOpen: (t: Trip) => void; keep: string }) {
  const [all, setAll] = useKept(`all-trips-${keep}`, false);
  const shown = all ? trips : trips.slice(0, 24);
  const byYear: [string, Trip[]][] = [];
  for (const t of shown) {
    const y = t.start.slice(0, 4);
    if (byYear[byYear.length - 1]?.[0] !== y) byYear.push([y, []]);
    byYear[byYear.length - 1][1].push(t);
  }
  let i = 0;
  return (
    <>
      {byYear.map(([y, ts]) => (
        <div key={y} className="trip-year">
          <div className="trip-year-head"><b>{y}</b><span>{counted(trips.filter((t) => t.start.startsWith(y)).length, 'trip')} · {counted(trips.filter((t) => t.start.startsWith(y)).reduce((a, t) => a + t.days, 0), 'day')} away</span></div>
          <div className="trips">{ts.map((t) => <TripPostcard key={t.id} t={t} i={i++} onOpen={() => onOpen(t)} />)}</div>
        </div>
      ))}
      {!all && trips.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)}>Show All {count(trips.length)} Trips</Button></div>}
    </>
  );
}

function TripPostcard({ t, i, onOpen }: { t: Trip; i: number; onOpen: () => void }) {
  const cover = coverOf(t);
  const th = useThumbs(cover ? [cover] : [], 480);
  const src = cover ? th.get(cover) : undefined;
  const flags = t.countries.map(flagOf).filter(Boolean).slice(0, 3);
  return (
    <button className="trip-card postcard" onClick={onOpen} data-testid="trip" style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}>
      <div className="trip-cover">{src && <img src={src} alt="" draggable={false} />}</div>
      <span className="trip-days-badge">{counted(t.days, 'day')}</span>
      {t.people.length > 0 && <div className="trip-people">{t.people.slice(0, 3).map((p) => <Avatar key={p.key} name={p.name} who={p.key} size={22} />)}</div>}
      <div className="trip-text">
        <div className="trip-title" title={tripTitle(t)}>{flags.length > 0 && <span className="trip-flag">{flags.join('')}</span>}<span className="truncate">{tripTitle(t)}</span></div>
        <div className="trip-sub">{shortRange(t.start, t.end)} · {counted(t.photos, 'photo')}</div>
      </div>
    </button>
  );
}

const STAMP_TONES = ['red', 'blue', 'green', 'purple', 'orange', 'indigo', 'teal', 'pink', 'brown'];
const STAMP_SHAPES = ['rect', 'round', 'oval'];
// A country's stamp is always the same: its shape, its ink, and how it's turned (degrees).
export function stampLook(country: string): { shape: string; tone: string; turn: number } {
  const h = hashOf(country);
  return {
    shape: country.length > 10 ? STAMP_SHAPES[h % 2 ? 0 : 2] : STAMP_SHAPES[h % STAMP_SHAPES.length], // round only fits a short name
    tone: STAMP_TONES[(h >> 2) % STAMP_TONES.length], turn: ((h >> 5) % 13) - 6,
  };
}

// A passport: a stamp for every country, the first time you were there, in the order you went. A stamp straightens
// up on hover; a click shows that country's trips (or, with none, the first photo there).
function Passport({ stamps, home, picked, onPick, onRecord }: { stamps: PassportStamp[]; home: string | null; picked: string | null;
  onPick: (c: string | null) => void; onRecord: (n: number) => void }) {
  const hover = usePhotoHover();
  return (
    <div className="passport" data-testid="passport">
      {hover.card}
      {stamps.map((s, i) => {
        const { shape, tone: ink, turn } = stampLook(s.country);
        const on = picked === s.country;
        return (
          <button key={s.country} className={`stamp ${shape} ${on ? 'on' : ''}`} data-testid="stamp" aria-pressed={on}
            style={{ ...tone(ink), '--rot': `${turn}deg`, animationDelay: `${150 + Math.min(i, 30) * 55}ms` } as CSSProperties}
            aria-label={`${s.country}: first ${s.first ? dayLabel(s.first) : ''}${s.places.length ? `, in ${s.places.join(', ')}` : ''}. ${counted(s.photos, 'photo')}${s.trips ? `, ${counted(s.trips, 'trip')}` : ''}`}
            {...hover.bind({ key: `stamp ${s.country}`, photos: s.sample ?? (s.rowid ? [s.rowid] : []), title: s.country, flag: flagOf(s.country),
              rows: [[count(s.photos), s.photos === 1 ? 'photo' : 'photos'], ...(s.trips ? [[count(s.trips), s.trips === 1 ? 'trip' : 'trips'] as [string, string]] : [])],
              sub: [s.first && `First ${dayLabel(s.first)}`, s.places.length && `in ${s.places.join(', ')}`].filter(Boolean).join(', '),
              hint: s.trips ? `Click for ${s.trips === 1 ? 'its trip' : 'its trips'}` : s.rowid ? 'Click to open the first photo there' : undefined })}
            onClick={() => (s.trips ? onPick(on ? null : s.country) : s.rowid && onRecord(s.rowid))}>
            <span className="stamp-ink">
              <span className="stamp-top">{s.country === home ? 'Home' : 'Arrived'}</span>
              <span className="stamp-flag">{flagOf(s.country) ?? <Glyph name="globe" size={22} />}</span>
              <span className="stamp-name">{s.country}</span>
              {s.first && <span className="stamp-date">{new Date(`${s.first}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
              <span className="stamp-foot"><span>{s.days ? counted(s.days, 'day') : counted(s.photos, 'photo')}</span>{s.trips > 0 && <><i> · </i><span>{counted(s.trips, 'trip')}</span></>}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- a trip

// The hero's postage stamp and postmark: the country, how long, and the day it began.
export function TripStamp({ t }: { t: Trip }) {
  const c = t.countries[0];
  const where = (t.places[0] ?? c ?? 'Away').toUpperCase();
  const when = new Date(`${t.start}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
  return (
    <div className="trip-postage" aria-hidden>
      <svg className="postmark" viewBox="0 0 132 132">
        <defs><path id="postmark-arc" d="M66,66 m-45,0 a45,45 0 1,1 90,0 a45,45 0 1,1 -90,0" /></defs>
        <circle cx="66" cy="66" r="56" /><circle cx="66" cy="66" r="34" />
        <text><textPath href="#postmark-arc" startOffset="0">{`${where} · ${when} · `.repeat(2).slice(0, 44)}</textPath></text>
        <text x="66" y="63" textAnchor="middle" className="postmark-big">{t.days}</text>
        <text x="66" y="78" textAnchor="middle" className="postmark-small">{t.days === 1 ? 'DAY' : 'DAYS'}</text>
      </svg>
      <Postage t={t} />
    </div>
  );
}
export function Postage({ t }: { t: Trip }) {
  const c = t.countries[0];
  return (
    <div className="postage"><div className="postage-in">
      <span className="postage-flag">{(c && flagOf(c)) || '✈︎'}</span>
      <span className="postage-name">{c ?? 'Trip'}</span>
      <span className="postage-year">{t.start.slice(0, 4)}</span>
    </div></div>
  );
}

export type TripDay = { n: number; date: string; stops: { s: TripStop; i: number; ids: number[] }[]; ids: number[] };

// The trip's days, each with its stops and their photos (a stop's photos are the next ones in photo_ids).
export function tripDays(t: Trip): TripDay[] {
  const ids = t.photo_ids ?? [];
  const by = new Map<string, TripDay['stops']>();
  let at = 0;
  (t.route ?? []).forEach((s, i) => {
    const part = ids.slice(at, at + s.photos);
    at += s.photos;
    by.set(s.date, [...(by.get(s.date) ?? []), { s, i, ids: part }]);
  });
  const out: TripDay[] = [];
  for (let d = t.start, n = 1; d <= t.end && n <= 400; d = nextDay(d), n++) {
    const stops = by.get(d) ?? [];
    out.push({ n, date: d, stops, ids: stops.flatMap((x) => x.ids) });
  }
  return out;
}
const placesLine = (d: TripDay) => d.stops.map((x) => x.s.place).filter((p, i, a): p is string => !!p && p !== a[i - 1]).join(' → ');

// Day by day: the route on a map, drawing itself in order, the itinerary beside it, and the photos of the day picked
// under it. Play goes through the days one by one.
export function TripDays({ t, world, onRecord }: { t: Trip; world: World | null; onRecord: (n: number) => void }) {
  const days = useMemo(() => tripDays(t), [t]);
  const [day, setDay] = useKept('trip-day', 0); // 0: every day
  const [playing, setPlaying] = useState(false);
  const withPhotos = days.filter((d) => d.ids.length || d.stops.length).map((d) => d.n);
  usePlay(playing, withPhotos.indexOf(day), withPhotos.length, (i) => setDay(withPhotos[i]), () => { setDay(0); setPlaying(false); }, 2000);
  // The day picked stays in sight in the list, which scrolls by itself (the page doesn't move).
  const itin = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const ol = itin.current, row = ol?.querySelector<HTMLElement>('[aria-pressed=true]')?.parentElement;
    if (!ol || !row) return;
    if (row.offsetTop < ol.scrollTop) ol.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > ol.scrollTop + ol.clientHeight) ol.scrollTop = row.offsetTop + row.offsetHeight - ol.clientHeight;
  }, [day]);
  if (!t.route?.length) return null;
  const d = days.find((x) => x.n === day);
  const choose = (n: number) => { setPlaying(false); setDay(n); };
  const at = withPhotos.indexOf(day);
  return (
    <section className="panel trip-days" data-testid="trip-days">
      <header className="panel-head">
        <div><h3>Day by day</h3><p>{counted(t.route.length, 'stop')}{t.home?.place ? `, from home in ${t.home.place}` : ''}</p></div>
        <div className="day-controls">
          <button className="icon-btn" onClick={() => { if (!playing && at === withPhotos.length - 1) setDay(0); setPlaying(!playing); }} aria-label={playing ? 'Stop' : 'Play the days'} title={playing ? 'Stop' : 'Play the days'} data-testid="trip-play">
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button className="icon-btn" disabled={day === 0 ? false : at <= 0} onClick={() => choose(day === 0 ? withPhotos[withPhotos.length - 1] : withPhotos[at - 1])} aria-label="Previous Day" data-testid="trip-day-prev"><Glyph name="chevronLeft" size={14} /></button>
          <span className="day-now" data-testid="trip-day-now">{d ? `Day ${d.n} of ${days.length}` : `All ${counted(days.length, 'day')}`}</span>
          <button className="icon-btn" disabled={day !== 0 && at >= withPhotos.length - 1} onClick={() => choose(day === 0 ? withPhotos[0] : withPhotos[at + 1])} aria-label="Next Day" data-testid="trip-day-next"><Glyph name="chevronRight" size={14} /></button>
          {day !== 0 && <button className="chip" onClick={() => choose(0)} data-testid="trip-day-all">All Days</button>}
        </div>
      </header>
      <div className="trip-days-top">
        <RouteMap t={t} days={days} day={day} world={world} onRecord={onRecord} onDay={choose} />
        <div className="itin-box"><ol className="itinerary" data-testid="itinerary" key={t.id} ref={itin}>
          {days.map((x) => (
            <li key={x.date}>
              <button className={`itin-day ${day === x.n ? 'on' : ''} ${x.stops.length ? '' : 'quiet'}`} onClick={() => choose(day === x.n ? 0 : x.n)} data-testid="itin-day" aria-pressed={day === x.n}>
                <span className="itin-n">{x.n}</span>
                <span className="itin-main"><b>{weekdayDay(x.date)}</b><span className="truncate">{placesLine(x) || (x.stops.length ? 'Somewhere' : 'No photos')}</span></span>
                {x.ids.length > 0 && <em>{count(x.ids.length)}</em>}
              </button>
            </li>
          ))}
        </ol></div>
      </div>
      {d ? (
        <div className="film-wrap" key={d.n}>
          <div className="film-head"><b>{weekdayDay(d.date)}</b>{placesLine(d) && <span>{placesLine(d)}</span>}<em>{counted(d.ids.length, 'photo')}</em></div>
          {d.ids.length ? <Filmstrip ids={d.ids} onRecord={onRecord} /> : <div className="film-none">No photos that day.</div>}
        </div>
      ) : (
        <DayCovers days={days} onDay={choose} />
      )}
    </section>
  );
}

// A strip of the day's photos, every one, drawn as you scroll along it.
function Filmstrip({ ids, onRecord }: { ids: number[]; onRecord: (n: number) => void }) {
  const [upto, setUpto] = useState(30);
  const strip = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const shown = ids.slice(0, upto);
  const th = useThumbs(shown, 240);
  useEffect(() => {
    if (!end.current || ids.length <= upto) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setUpto((n) => n + 30), { root: strip.current, rootMargin: '0px 600px 0px 0px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [ids.length, upto]);
  return (
    <div className="filmstrip" ref={strip} data-testid="filmstrip">
      {shown.map((r, i) => (
        <button key={r} className="film-cell" onClick={() => onRecord(r)} title="Open this photo" data-testid="film-photo" style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}>
          {th.get(r) ? <img src={th.get(r)} alt="" draggable={false} /> : th.has(r) ? <Glyph name="photo" size={18} /> : null}
        </button>
      ))}
      {ids.length > upto && <span ref={end} className="film-more" />}
    </div>
  );
}

// Every day with photos as one picture from it: click one for that day.
function DayCovers({ days, onDay }: { days: TripDay[]; onDay: (n: number) => void }) {
  const covers = days.filter((d) => d.ids.length).map((d) => ({ d, id: d.ids[Math.floor(d.ids.length / 2)] }));
  const th = useThumbs(covers.map((c) => c.id), 240);
  if (!covers.length) return null;
  return (
    <div className="filmstrip day-covers" data-testid="day-covers">
      {covers.map(({ d, id }, i) => (
        <button key={d.n} className="film-cell day-cover" onClick={() => onDay(d.n)} title={`Day ${d.n}: ${placesLine(d) || weekdayDay(d.date)}`} style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}>
          {th.get(id) && <img src={th.get(id)} alt="" draggable={false} />}
          <span className="day-cover-n">Day {d.n}</span>
        </button>
      ))}
    </div>
  );
}

// The trip's route: stop to stop on gentle arcs, the day picked bright, the days before it drawn, the ones after it
// faint. Home, when it's off the map, is an arrow at the edge pointing to it.
function RouteMap({ t, days, day, world, onRecord, onDay }: { t: Trip; days: TripDay[]; day: number; world: World | null; onRecord: (n: number) => void; onDay: (n: number) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const hover = usePhotoHover();
  const stops = t.route ?? [];
  const w = size.w, h = Math.round(Math.max(300, Math.min(400, w * 0.62)));
  const lon0 = stops[0]?.lon ?? 0;
  const un = (lon: number) => lon0 + wrap(lon - lon0); // around the first stop, so a route over the date line stays whole
  const box = useMemo(() => fit(stops.map((s) => ({ lat: s.lat, lon: un(s.lon) })), w, h, 0.35, 0.16), [stops, w, h]);
  const land = useMemo(() => landPath(world, box, w, h), [world, box, w, h]);
  const P = proj(box, w, h);
  const dayOf = useMemo(() => new Map(days.flatMap((d) => d.stops.map((x) => [x.i, d.n] as [number, number]))), [days]);
  const idsOf = useMemo(() => new Map(days.flatMap((d) => d.stops.map((x) => [x.i, x.ids] as [number, number[]]))), [days]); // each stop's photos
  const rel = (n: number) => (day === 0 ? 'all' : n < day ? 'done' : n === day ? 'now' : 'later');
  const maxP = Math.max(1, ...stops.map((s) => s.photos));
  const pts = stops.map((s) => ({ x: P.x(un(s.lon)), y: P.y(s.lat) }));
  // Names for the biggest stops (or the day's), each name once, the way Maps labels a few towns.
  const named = useMemo(() => {
    const seen = new Set<string>();
    const pool = stops.map((s, i) => ({ s, i })).filter(({ i }) => day === 0 || dayOf.get(i) === day).sort((a, b) => b.s.photos - a.s.photos);
    return pool.filter(({ s }) => s.place && !seen.has(s.place) && seen.add(s.place)).slice(0, day === 0 ? 5 : 6);
  }, [stops, day, dayOf]);
  const firstOfDay = new Set(days.map((d) => d.stops[0]?.i).filter((i): i is number => i !== undefined));
  // Home's arrow: from the middle of the map toward home, stopped at the edge.
  let homeAt: { x: number; y: number; a: number } | null = null;
  if (t.home && w) {
    const hx = P.x(un(t.home.lon)), hy = P.y(t.home.lat);
    if (hx < 0 || hx > w || hy < 0 || hy > h) {
      const cx = w / 2, cy = h / 2, dx = hx - cx, dy = hy - cy;
      const k = Math.min(dx ? (w / 2 - 70) / Math.abs(dx) : Infinity, dy ? (h / 2 - 26) / Math.abs(dy) : Infinity);
      homeAt = { x: cx + dx * k, y: cy + dy * k, a: (Math.atan2(dy, dx) * 180) / Math.PI };
    }
  }
  const arc = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
    return `M${a.x.toFixed(1)},${a.y.toFixed(1)}Q${(mx - dy * 0.18).toFixed(1)},${(my + dx * 0.18).toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
  };
  return (
    <div ref={ref} className="viz map route-map" style={{ height: h, ...tone('teal') }} data-day={day}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label={`Route of ${counted(stops.length, 'stop')}`}>
          <rect width={w} height={h} className="map-sea" />
          <path d={land} className="map-land route-land" />
          <path d={graticule(box, w, h)} className="map-grid" />
          {pts.slice(1).map((b, i) => {
            const n = dayOf.get(i + 1) ?? 0;
            return <path key={i} d={arc(pts[i], b)} pathLength={1} className={`route-leg ${rel(n)}`} style={{ animationDelay: `${150 + Math.round((i / Math.max(1, pts.length - 1)) * 1300)}ms` }} />;
          })}
          {/* The day picked last, so it's on top where another day's stop is in the same place. */}
          {stops.map((_, i) => i).sort((a, b) => Number(rel(dayOf.get(a) ?? 0) === 'now') - Number(rel(dayOf.get(b) ?? 0) === 'now')).map((i) => {
            const s = stops[i];
            const n = dayOf.get(i) ?? 0, r = 3.5 + 6 * Math.sqrt(s.photos / maxP);
            return (
              <g key={i} className={`route-stop ${rel(n)}`} data-testid="route-stop" onClick={() => onRecord(s.rowid)}
                {...hover.bind({ key: `stop ${i}`, photos: spreadOf(idsOf.get(i)?.length ? idsOf.get(i)! : [s.rowid], 4), title: s.place ?? 'A stop',
                  rows: [[`Day ${n}`, ''], [count(s.photos), s.photos === 1 ? 'photo' : 'photos']], sub: weekdayDay(s.date), hint: 'Click to open the first photo there' })}>
                <circle cx={pts[i].x} cy={pts[i].y} r={Math.max(11, r)} fill="transparent" />
                <circle cx={pts[i].x} cy={pts[i].y} r={r} className="dot" style={{ animationDelay: `${200 + Math.round((i / Math.max(1, stops.length)) * 1300)}ms` }} />
              </g>
            );
          })}
          {days.length <= 21 && [...firstOfDay].map((i) => {
            const n = dayOf.get(i) ?? 0;
            if (day !== 0 && n !== day) return null;
            return (
              <g key={`n${i}`} className="route-day" onClick={() => onDay(day === n ? 0 : n)} transform={`translate(${pts[i].x.toFixed(1)} ${(pts[i].y - 16).toFixed(1)})`}>
                <circle r={9} /><text y={3.5} textAnchor="middle">{n}</text>
              </g>
            );
          })}
          {named.map(({ s, i }) => {
            const left = pts[i].x + 12 + (s.place?.length ?? 0) * 6.4 > w;
            return <text key={`l${i}`} x={left ? pts[i].x - 10 : pts[i].x + 10} y={pts[i].y + 4} textAnchor={left ? 'end' : 'start'} className="map-label">{s.place}</text>;
          })}
        </svg>
      )}
      {w > 0 && (() => {
        const sc = scaleOf(box, w);
        return <div className="map-scale" style={{ width: sc.px }}><span>{count(sc.km)} km</span></div>;
      })()}
      {homeAt && t.home && (
        <div className="route-home" style={{ left: homeAt.x, top: homeAt.y }} title={`Home: ${t.home.place ?? ''}`}>
          <span className="route-home-arrow" style={{ transform: `rotate(${homeAt.a}deg)` }}><Glyph name="arrowRight" size={11} strokeWidth={2.4} /></span>
          <Glyph name="house" size={11} />{t.home.place ?? 'Home'}
        </div>
      )}
      {hover.card}
    </div>
  );
}

// ---------------------------------------------------------------- journeys

const EARTH = 40075, MOON = 384400, JET = 850; // km around the equator, km to the Moon, km an hour a plane flies
type Hover = ReturnType<ReturnType<typeof usePhotoHover>['bind']>;
const placeName = (p: JourneyPlace) => p.place ?? p.country ?? 'Somewhere';
// A journey's hover card: the last photo where you left and the first where you got to, side by side.
export const legCard = (l: Leg): PhotoCard => ({
  key: `leg ${l.left} ${l.to_rowid}`, photos: [l.from_rowid, l.to_rowid],
  pair: [[`Leaving ${dayLabel(l.left)}`, placeName(l.from), l.from.country && flagOf(l.from.country)],
    [`Arriving ${dayLabel(l.arrived)}`, placeName(l.to), l.to.country && flagOf(l.to.country)]],
  rows: [[count(l.km), 'km'], [l.flew ? 'Flew' : 'By land', '']], hint: 'Click to open the first photo when you got there',
});

// How far that is: laps around the Earth (a globe each, filled as far as you got), the way to the Moon, and the time
// it would be in the air.
export function JourneyNumbers({ legs, y, onOpen }: { legs: Leg[]; y: string; onOpen: (l: Leg) => void }) {
  const km = legs.reduce((a, l) => a + l.km, 0), flown = legs.filter((l) => l.flew).reduce((a, l) => a + l.km, 0);
  const laps = km / EARTH;
  const per = laps > 40 ? 5 : 1; // a globe a lap; five laps a globe past forty
  const globes = Math.max(1, Math.ceil(laps / per));
  const moon = km / MOON;
  const hours = flown / JET;
  return (
    <>
      <div className="journey-numbers" data-testid="journey-numbers" key={y}>
        <div className="jn-cell">
          <div className="jn-label">Around the Earth</div>
          <div className="jn-big"><Num value={Math.round(laps * 10)} id="jn-laps" format={(n) => (n / 10).toFixed(1)} />×</div>
          <div className="globes" title={`${count(EARTH)} km around the equator${per > 1 ? '; each globe is five times around' : ''}`}>
            {Array.from({ length: globes }, (_, i) => {
              const f = Math.max(0, Math.min(1, laps / per - i));
              return <Globe key={i} fill={f} i={i} />;
            })}
          </div>
          <div className="jn-sub">{per > 1 ? 'Each globe is five times around' : `${count(EARTH)} km around the equator, each`}</div>
        </div>
        <div className="jn-cell">
          <div className="jn-label">To the Moon</div>
          <div className="jn-big"><Num value={Math.round(moon * 100)} id="jn-moon" />%</div>
          <MoonTrack f={moon} />
          <div className="jn-sub">{moon >= 2 ? `There and back ${Math.floor(moon / 2) === 1 ? 'once' : `${Math.floor(moon / 2)} times`}, and then some` : moon >= 1 ? `There, and ${Math.round((moon - 1) * 100)}% of the way back` : `of the ${count(MOON)} km there`}</div>
        </div>
        <div className="jn-cell">
          <div className="jn-label">In the air</div>
          <div className="jn-big"><Num value={Math.round(hours)} id="jn-hours" /><small> hours</small></div>
          <HourDots hours={hours} />
          <div className="jn-sub">{flown ? `${count(Math.round(flown))} km flown, about ${hours >= 48 ? `${Math.round(hours / 24)} days` : `${Math.round(hours)} hours`} in the air` : 'No flights'}</div>
        </div>
      </div>
      <Passes legs={legs} onOpen={onOpen} />
    </>
  );
}

function Globe({ fill, i }: { fill: number; i: number }) {
  // A pie of the lap, from twelve o'clock round.
  const a = fill * 2 * Math.PI, r = 9, big = fill > 0.5 ? 1 : 0;
  const pie = fill >= 1 ? null : `M10,10 L10,${10 - r} A${r},${r} 0 ${big} 1 ${(10 + r * Math.sin(a)).toFixed(2)},${(10 - r * Math.cos(a)).toFixed(2)} Z`;
  return (
    <svg className="globe" viewBox="0 0 20 20" style={{ animationDelay: `${120 + Math.min(i, 30) * 45}ms` }} aria-hidden>
      <circle cx="10" cy="10" r="9" className="globe-empty" />
      {fill >= 1 ? <circle cx="10" cy="10" r="9" className="globe-full" /> : fill > 0 && <path d={pie!} className="globe-full" />}
      <ellipse cx="10" cy="10" rx="4" ry="9" className="globe-line" /><line x1="1" y1="10" x2="19" y2="10" className="globe-line" />
    </svg>
  );
}

function MoonTrack({ f }: { f: number }) {
  // Out along the top, back along the bottom; past one round trip, a full track and a count.
  const out = Math.min(1, f), back = Math.max(0, Math.min(1, f - 1));
  return (
    <div className="moon-track" aria-hidden>
      <span className="moon-earth">🌍</span>
      <div className="moon-lines">
        <div className="moon-line"><i style={{ width: `${out * 100}%` }} /><b style={{ left: `${out * 100}%` }}><Glyph name="airplane" size={11} strokeWidth={2.2} /></b></div>
        {f > 1 && <div className="moon-line back"><i style={{ width: `${back * 100}%` }} /></div>}
      </div>
      <span className="moon-moon">🌕</span>
    </div>
  );
}

function HourDots({ hours }: { hours: number }) {
  // A dot a day in the air (a dot an hour under two days), filled as far as it goes.
  const unit = hours >= 48 ? 24 : 1;
  const n = Math.min(60, Math.ceil(hours / unit));
  return (
    <div className="hour-dots" aria-hidden>
      {Array.from({ length: n }, (_, i) => <i key={i} style={{ opacity: Math.max(0.25, Math.min(1, hours / unit - i)), animationDelay: `${150 + i * 25}ms` }} />)}
      {Math.ceil(hours / unit) > n && <em>+{count(Math.ceil(hours / unit) - n)}</em>}
    </div>
  );
}

// Boarding passes for the longest journey, the one you made most often, and the first.
function Passes({ legs, onOpen }: { legs: Leg[]; onOpen: (l: Leg) => void }) {
  const hover = usePhotoHover();
  if (!legs.length) return null;
  const longest = legs.reduce((a, l) => (l.km > a.km ? l : a));
  const routes = new Map<string, { legs: Leg[] }>();
  for (const l of legs) {
    const k = [placeName(l.from), placeName(l.to)].sort().join(' ⇄ ');
    routes.set(k, { legs: [...(routes.get(k)?.legs ?? []), l] });
  }
  const often = [...routes.values()].filter((r) => r.legs.length > 1).sort((a, b) => b.legs.length - a.legs.length || b.legs[0].km - a.legs[0].km)[0];
  const first = legs[legs.length - 1];
  return (
    <div className="passes" data-testid="passes">
      <Pass label="Longest" l={longest} note={`${count(longest.km)} km`} onOpen={onOpen} i={0} hover={hover.bind(legCard(longest))} />
      {often && <Pass label="Most often" l={often.legs[0]} both note={`${counted(often.legs.length, 'time')}`} onOpen={onOpen} i={1} hover={hover.bind(legCard(often.legs[0]))} />}
      {first !== longest && <Pass label="The first" l={first} note={`${count(first.km)} km`} onOpen={onOpen} i={2} hover={hover.bind(legCard(first))} />}
      {hover.card}
    </div>
  );
}

function Pass({ label, l, note, both, onOpen, i, hover }: { label: string; l: Leg; note: string; both?: boolean; onOpen: (l: Leg) => void; i: number; hover: Hover }) {
  const ff = l.from.country ? flagOf(l.from.country) : null, tf = l.to.country ? flagOf(l.to.country) : null;
  return (
    <button className={`pass ${l.flew ? 'flew' : ''}`} onClick={() => onOpen(l)} data-testid="pass" style={{ animationDelay: `${100 + i * 90}ms` }}
      aria-label={`${label}: ${placeName(l.from)} to ${placeName(l.to)}, ${dayLabel(l.arrived)}: open the first photo when you got there`} {...hover}>
      <span className="pass-top"><b>{label}</b><span>{dayLabel(l.arrived)}</span></span>
      <span className="pass-route">
        <span className="pass-end"><em>From</em><b>{placeName(l.from)}</b><span>{ff}</span></span>
        <span className="pass-mid">
          <svg viewBox="0 0 80 26" preserveAspectRatio="none" aria-hidden><path d="M2,22 Q40,-6 78,22" pathLength={1} /></svg>
          <span className="pass-plane"><Glyph name={l.flew ? 'airplane' : 'pin'} size={13} strokeWidth={2.2} /></span>
        </span>
        <span className="pass-end right"><em>To</em><b>{placeName(l.to)}</b><span>{tf}</span></span>
      </span>
      <span className="pass-foot"><span>{note}</span><span>{both ? 'Both ways' : l.flew ? 'Flew' : 'By land'}</span></span>
    </button>
  );
}

// Every journey on a departures board, newest first: flights, the ones on the ground, or both.
export function DeparturesBoard({ legs, y, onOpen }: { legs: Leg[]; y: string; onOpen: (l: Leg) => void }) {
  const [kind, setKind] = useKept<'all' | 'flew' | 'ground'>('board-kind', 'all');
  const [all, setAll] = useKept(`board-all-${y}-${kind}`, false);
  const flights = legs.filter((l) => l.flew).length;
  const rows = kind === 'all' ? legs : legs.filter((l) => (kind === 'flew') === l.flew);
  const shown = all ? rows : rows.slice(0, 40);
  const hover = usePhotoHover();
  return (
    <>
      {hover.card}
      <div className="board-head">
        <div>
          <h3 className="section-title">{y === 'all' ? 'Every journey' : `Every journey in ${y}`}</h3>
          <p className="section-note">Click one for the first photo when you got there.</p>
        </div>
        <Segmented value={kind} onChange={setKind} items={[
          { id: 'all', label: <>All<span>{count(legs.length)}</span></>, testId: 'board-all' },
          { id: 'flew', label: <>Flights<span>{count(flights)}</span></>, testId: 'board-flew' },
          { id: 'ground', label: <>By Land<span>{count(legs.length - flights)}</span></>, testId: 'board-ground' },
        ]} />
      </div>
      <div className="board" data-testid="board" key={`${y}-${kind}`}>
        <div className="board-row board-cols" aria-hidden><span>Date</span><span>From</span><span /><span>To</span><span className="board-km">Km</span><span>How</span></div>
        {shown.map((l, i) => (
          <button key={`${l.left}${l.to_rowid}`} className={`board-row ${l.flew ? 'flew' : ''}`} data-testid="leg" onClick={() => onOpen(l)} style={{ '--i': Math.min(i, 18) } as CSSProperties}
            {...hover.bind(legCard(l))}>
            <span className="board-date">{new Date(`${l.arrived}T12:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: '2-digit' })}</span>
            <span className="board-place truncate">{l.from.country && <i>{flagOf(l.from.country)}</i>}{placeName(l.from)}</span>
            <span className="board-arrow">→</span>
            <span className="board-place truncate">{l.to.country && <i>{flagOf(l.to.country)}</i>}{placeName(l.to)}</span>
            <span className="board-km">{count(l.km)}</span>
            <span className="board-how">{l.flew ? <><Glyph name="airplane" size={11} strokeWidth={2.2} />Flew</> : 'Land'}</span>
          </button>
        ))}
        {!rows.length && <div className="board-none">None {y === 'all' ? '' : `in ${y}`}</div>}
      </div>
      {!all && rows.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)}>Show All {count(rows.length)}</Button></div>}
    </>
  );
}

// The countries in the order you went, on a path that winds down the panel like a board game's: a flag a stop.
export function CountryTrail({ countries, onRecord }: { countries: Journeys['countries']; onRecord: (n: number) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const hover = usePhotoHover();
  const per = Math.max(2, Math.floor((size.w || 600) / 116));
  const rows = Math.ceil(countries.length / per);
  const rowH = 104, cellW = (size.w || 600) / per;
  const at = (i: number) => {
    const r = Math.floor(i / per), c = i % per;
    return { x: (r % 2 ? per - 1 - c : c) * cellW + cellW / 2, y: r * rowH + 30 };
  };
  let d = '';
  countries.forEach((_, i) => {
    const p = at(i);
    if (!i) { d = `M${p.x},${p.y}`; return; }
    const q = at(i - 1);
    d += q.y === p.y ? `L${p.x},${p.y}` : `C${q.x + (Math.floor(i / per) % 2 ? 1 : -1) * cellW * 0.7},${q.y} ${p.x + (Math.floor(i / per) % 2 ? 1 : -1) * cellW * 0.7},${p.y} ${p.x},${p.y}`;
  });
  return (
    <div ref={ref} className="trail" style={{ height: Math.max(1, rows) * rowH }}>
      {size.w > 0 && <svg width={size.w} height={rows * rowH} aria-hidden><path d={d} pathLength={1} className="trail-path" /></svg>}
      {size.w > 0 && countries.map((c, i) => {
        const p = at(i);
        return (
          <button key={c.country} className="trail-stop" style={{ left: p.x, top: p.y, animationDelay: `${200 + Math.min(i, 30) * 70}ms` }} onClick={() => onRecord(c.rowid)}
            aria-label={`${c.country}: first on ${dayLabel(c.date)}`} data-testid="trail-stop"
            {...hover.bind({ key: `country ${c.country}`, photos: c.sample ?? [c.rowid], title: c.country, flag: flagOf(c.country),
              sub: `First on ${dayLabel(c.date)}`, hint: 'Click to open the first photo there' })}>
            <span className="trail-flag">{flagOf(c.country) ?? <Glyph name="globe" size={18} />}</span>
            <span className="trail-name">{c.country}</span>
            <em>{monthYear(`${c.date}T12:00:00`)}</em>
          </button>
        );
      })}
      {hover.card}
    </div>
  );
}

// Kilometers each year, flown and on the ground, as columns you can click to see that year.
export function KmByYear({ data, years, y, onYear }: { data: Journeys; years: string[]; y: string; onYear: (y: string) => void }) {
  const [tip, setTip] = useState<{ x: number; yy: string } | null>(null);
  const asc = [...years].sort();
  const flownOf = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of data.legs) if (l.flew) m[l.arrived.slice(0, 4)] = (m[l.arrived.slice(0, 4)] ?? 0) + l.km;
    return m;
  }, [data]);
  const max = Math.max(1, ...asc.map((yy) => data.by_year[yy].km));
  const box = useRef<HTMLDivElement>(null);
  return (
    <div className={`km-years${tipSide(tip, box.current?.clientWidth ?? 0)}`} ref={box} data-testid="km-years" onPointerLeave={() => setTip(null)}>
      {asc.map((yy, i) => {
        const b = data.by_year[yy], fl = Math.min(b.km, flownOf[yy] ?? 0);
        return (
          <button key={yy} className={`km-col ${yy === y ? 'on' : ''} ${y !== 'all' && yy !== y ? 'dim' : ''}`} onClick={() => onYear(yy === y ? 'all' : yy)} data-testid="km-year" aria-pressed={yy === y}
            onPointerMove={(e) => { const r = box.current?.getBoundingClientRect(); if (r) setTip({ x: e.clientX - r.left, yy }); }}>
            <span className="km-plot">
              <span className="km-val">{shortKm(b.km)}</span>
              <span className="km-bar" style={{ height: `${(b.km / max) * 86}%`, animationDelay: `${100 + i * 50}ms` }}>
                <i className="km-ground" style={{ flexGrow: Math.max(0, b.km - fl) }} /><i className="km-flown" style={{ flexGrow: fl }} />
              </span>
            </span>
            <span className="km-year">{yy}</span>
          </button>
        );
      })}
      {tip && (() => {
        const b = data.by_year[tip.yy], fl = Math.min(b.km, flownOf[tip.yy] ?? 0);
        return (
          <div className="viz-tip" style={{ left: tip.x, top: 40 }} role="status">
            <div><b>{count(b.km)}</b> km</div><div><b>{count(Math.round(fl))}</b> km flown, {counted(b.flights, 'flight')}</div>
            <div className="viz-tip-title">{tip.yy}: {counted(b.legs, 'journey')}</div>
          </div>
        );
      })()}
    </div>
  );
}

export const Legend = ({ items }: { items: [string, ReactNode][] }) => (
  <div className="km-legend">{items.map(([cls, text]) => <span key={cls}><i className={cls} />{text}</span>)}</div>
);
