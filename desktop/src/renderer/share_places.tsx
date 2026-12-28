// Places and Trips as pictures to share. A trip's page has two:
//   Postcard (3:2): a large-letter card, one of the trip's photos showing through the place's name, and the page's own
//     stamp, canceled with a postmark of the trip's dates. Without a photo, the trip's map shows through it.
//   Trip (9:16): the trip day by day, up to six of them, a photo each down one road.
// The Places page has two, for the years chosen:
//   Map (square): the page's map, cropped to where you've been, the places as pins.
//   Passport (4:5): a page of the page's own stamps, one a country.
// Places are cities at the most exact. The choices last while the app is open.

import { type CSSProperties, useId, useMemo, useState } from 'react';
import type { Places, Trip, World } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { shareFileName, yearsShown } from '../shared/share.ts';
import { beenIn, type Been, cardLines, cardNames, cardShots, cityName, dateForm, dayShots, layStamps, mapPins, pickDays, pinNames, placeYears, stampText } from '../shared/share_places.ts';
import { counted, flagOf, shortRange, type Thumbed, tone, tripTitle, useThumbs, wrap } from './explore.tsx';
import { type Box, fit, graticule, hashOf, homeCountryOf, landPath, merc, Postage, proj, stampLook, stampsOf, tripDays } from './explore_places.tsx';
import { CAP, fitCaps, typeStyle, widthOf } from './fit_type.ts';
import { Glyph } from './icons.tsx';
import { MadeWith, type PictureSize, ShareSheet, StylePicker, YearTimeline } from './share.tsx';
import { Button, GroupRow } from './ui.tsx';

// The trip as its page titles it, with only its cities and countries.
const cityTitle = (t: Trip) => tripTitle({ places: t.places.filter((x) => cityName(x)), countries: t.countries });
const INTRO = 'It’s made on this Mac and goes only where you send it.';
const span = (years: string[]) => (years.length > 1 ? `${years[0]}–${years[years.length - 1]}` : years[0] ?? '');

// ---------------------------------------------------------------- a trip

type TripStyle = 'postcard' | 'trip';
const TRIP: Record<TripStyle, { label: string; size: PictureSize }> = {
  postcard: { label: 'Postcard', size: { w: 540, h: 360, scale: 3 } },
  trip: { label: 'Trip', size: { w: 400, h: 1920 / 2.7, scale: 2.7 } },
};
const CARD_PX = Math.ceil(((488 * 3) * 4) / 3), DAY_PX = 720; // the photos' longest sides: as wide as they're drawn in the saved picture, one on its end too
const TURNS = 12; // photos Another Photo goes through
const DAYS = 6;

let lastTrip: { style: TripStyle; id: string; turn: number } = { style: 'postcard', id: '', turn: 0 };

export function TripShareSheet({ t, world, onClose }: { t: Trip; world: World | null; onClose: () => void }) {
  const [style, setStyle] = useState(lastTrip.style);
  const [turn, setTurn] = useState(lastTrip.id === t.id ? lastTrip.turn : 0);
  lastTrip = { style, id: t.id, turn };
  const days = useMemo(() => tripDays(t).filter((d) => d.ids.length).map((d) => ({ n: d.n, date: d.date, stops: d.stops.map((x) => ({ place: x.s.place, ids: x.ids })) })), [t]);
  const road = useMemo(() => pickDays(days, 24).map((d) => ({ d, shots: dayShots(d, 4) })), [days]);
  // Which photos have a picture on this Mac (one kept only in iCloud can have none), from small ones.
  const small = useThumbs([...cardShots(t, days, () => true, TURNS).flat(), ...road.flatMap((x) => x.shots.map((s) => s.id))], 240);
  const here = (id: number) => !small.has(id) || !!small.get(id); // not asked yet: taken as there
  const cards = cardShots(t, days, here, TURNS);
  const shown = pickDays(road.filter((x) => x.shots.some((s) => here(s.id))).map((x) => ({ ...x.d, shots: x.shots.filter((s) => here(s.id)) })), DAYS);
  const at = (n: number) => cards.map((ids) => ids[n % ids.length]);
  const big = useThumbs([...at(turn), ...at(turn + 1)], CARD_PX); // the next ones too, so they're there when they're asked for
  const mid = useThumbs(shown.map((d) => d.shots[turn % d.shots.length].id), DAY_PX);
  const styles = (Object.keys(TRIP) as TripStyle[]).filter((s) => s !== 'trip' || shown.length > 1);
  const now = styles.includes(style) ? style : 'postcard';
  const several = now === 'trip' || cards.length > 1;
  const src = (th: Thumbed, id: number) => th.get(id) ?? small.get(id);
  const draw = (s: TripStyle, testId?: string) => (s === 'trip'
    ? <TripPicture t={t} testId={testId} days={shown.map((d) => { const x = d.shots[turn % d.shots.length]; return { n: d.n, date: d.date, place: x.place, id: x.id, src: src(mid, x.id) }; })} />
    : <Postcard t={t} world={world} photos={at(turn).map((id) => ({ id, src: src(big, id) }))} testId={testId} />);
  return (
    <ShareSheet title="Share This Trip" intro={`${cityTitle(t)}, as a picture to send to friends. ${INTRO}`}
      size={TRIP[now].size} name={`${cityTitle(t)} ${t.start.slice(0, 4)}.png`} onClose={onClose} picture={draw(now, 'share-picture')}
      controls={(
        <>
          <StylePicker value={now} onChange={setStyle} options={styles.map((id) => ({ value: id, label: TRIP[id].label, size: TRIP[id].size, sample: draw(id) }))} />
          {cards.some((ids) => ids.length > 1) && (
            <GroupRow title={several ? 'Photos' : 'Photo'} subtitle={now === 'trip' ? 'Another from each day' : several ? 'Another from each place' : 'Another from the trip'} chevron={false}
              trailing={<Button testAction="share-another" onClick={() => setTurn((n) => n + 1)}>{several ? 'Other Photos' : 'Another Photo'}</Button>} />
          )}
        </>
      )} />
  );
}

const upper = (s: string) => s.toLocaleUpperCase();
const accented = (s: string) => /[\u0300-\u036f]/.test(s.normalize('NFD').replace(/\u0327/g, '')); // a mark over a capital stands above it
// "Mar 27 – Apr 7, 2025", for a line of small type.
const dayMonth = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

// The card: its paper and ink are the same in light and dark, as a card's are.
const CARD = { w: 540, h: 360, edge: 26, letters: 184, gap: 11, land: '#e0a23c' };

function Postcard({ t, world, photos, testId }: { t: Trip; world: World | null; photos: { id: number; src?: string }[]; testId?: string }) {
  const lines = useMemo(() => cardLines(t).map(upper), [t]);
  const marks: number[] = lines.map((l) => (accented(l) ? 0.24 : 0)); // room over the line for them, of its height
  const cap = (CARD.letters - CARD.gap * (lines.length - 1)) / marks.reduce((a, m) => a + 1 + m, 0);
  const map = useMemo(() => (photos.length ? '' : cardMap(t, world)), [!photos.length, t, world]); // eslint-disable-line react-hooks/exhaustive-deps
  // A photo is as big as it takes to cover its letters, and no bigger: a line's own, or one behind them all.
  const through = (p?: { src?: string }): CSSProperties | undefined => (!p ? { backgroundImage: map }
    : p.src ? { backgroundImage: `linear-gradient(rgba(20, 30, 45, 0.14), rgba(20, 30, 45, 0.14)), url("${p.src}")` } : undefined);
  const each = photos.length > 1 && photos.length === lines.length;
  const text = (fill: boolean) => (
    <div className={`pc-letters ${fill ? 'fill' : 'edge'}`} style={fill && !each ? through(photos[0]) : undefined} aria-hidden={!fill}>
      {lines.map((l, i) => {
        const f = fitCaps(l, CARD.w - 2 * CARD.edge, cap);
        return (
          <div key={l} className={fill && each ? 'own' : undefined} data-photo={fill && each ? photos[i].id : undefined}
            style={{ ...typeStyle(f), textIndent: f.left, paddingTop: cap * marks[i], lineHeight: `${f.px * CAP + CARD.gap}px`, ...(fill && each && through(photos[i])) }}>{l}</div>
        );
      })}
    </div>
  );
  return (
    <div className="pic pc" style={{ width: CARD.w, height: CARD.h, ...tone('teal') }} data-testid={testId} data-style="postcard" data-photo={photos.map((p) => p.id).join() || undefined}>
      <div className="pc-where"><b>{cityTitle(t)}</b><span>{shortRange(t.start, t.end)}</span></div>
      <div className="pc-post"><Postage t={t} /><Postmark t={t} /></div>
      {text(false)}
      {text(true)}
      <MadeWith />
    </div>
  );
}

// What shows through the letters when there's no photo: the map around the trip, printed in the card's two inks.
function cardMap(t: Trip, world: World | null): string {
  const w = CARD.w - 2 * CARD.edge, h = CARD.letters + 40;
  const stops = t.route?.length ? t.route : [{ lat: t.lat, lon: t.lon }];
  const un = (lon: number) => stops[0].lon + wrap(lon - stops[0].lon);
  const box = fit(stops.map((s) => ({ lat: s.lat, lon: un(s.lon) })), w, h, 16, 0.3);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="${landPath(world, box, w, h)}" fill="${CARD.land}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const ROUND = (34 * Math.PI * 4) / 3; // two thirds of the way round the ring
// The postmark: a ring of ink with where and when, and the wavy lines that cancel the stamp.
function Postmark({ t }: { t: Trip }) {
  const id = useId();
  const where = upper(cardNames(t)[0] ?? 'Away');
  const a = dayMonth(t.start), b = dayMonth(t.end);
  // Round the top of the ring, or further round it for a long name, in letters as narrow as it takes.
  const [px, wdth, by] = [[11.5, 90, 0.08], [10.5, 80, 0.06], [9.5, 70, 0.05], [9, 56, 0.04], [9, 40, 0.03], [9, 30, 0]].find(([p, x, l]) => widthOf(where, p, 700, x, l) <= ROUND * 0.96) ?? [9, 30, 0];
  return (
    <svg className="pc-postmark" viewBox="0 0 176 92" aria-hidden>
      <defs><path id={id} d="M16.6,63 A34,34 0 1 1 75.4,63" /></defs>
      {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M90,${22 + i * 12} q10.5,-7 21,0 t21,0 t21,0 t21,0`} />)}
      <circle cx="46" cy="46" r="44" /><circle cx="46" cy="46" r="28.5" />
      <text style={{ fontSize: px, letterSpacing: `${by}em`, fontVariationSettings: `"wdth" ${wdth}` }}><textPath href={`#${id}`} startOffset="50%" textAnchor="middle">{where}</textPath></text>
      <text x="46" y={a === b ? 46 : 41} textAnchor="middle" className="when">{upper(a)}</text>
      {a !== b && <text x="46" y="53" textAnchor="middle" className="when">{upper(b)}</text>}
      <text x="46" y={a === b ? 58 : 65} textAnchor="middle" className="year">{t.end.slice(0, 4)}</text>
    </svg>
  );
}

// ---------------------------------------------------------------- a trip, day by day

interface Shown { n: number; date: string; place: string | null; id: number; src?: string }
const ROAD = { w: 352, photo: 150, mid: 176 };

function TripPicture({ t, days, testId }: { t: Trip; days: Shown[]; testId?: string }) {
  const { w, h } = TRIP.trip.size;
  // The title on one line, narrowed a little if it must be, or else on two.
  const title = cityTitle(t), wide = (x: number) => widthOf(title, 30, 800, x, -0.03);
  const one = [100, 92, 84, 76].find((x) => wide(x) <= ROAD.w);
  const wdth = one ?? [100, 90, 80, 70, 60, 50, 40].find((x) => wide(x) <= ROAD.w * 1.8) ?? 32;
  const head = one ? 104 : 135;
  const room = h - 28 - 14 - 34 - head; // under the title, over the foot
  const tall = Math.min((room / (days.length - 0.02)) * 1.06, 200);
  const row = (room - tall) / Math.max(1, days.length - 1);
  const several = new Set(days.map((d) => d.place)).size > 1;
  const at = days.map((_, i) => ({ x: ROAD.mid + (i % 2 ? 9 : -9), y: tall / 2 + i * row, left: i % 2 === 0 }));
  const road = at.map((p, i) => (i ? `C${at[i - 1].x},${(at[i - 1].y + p.y) / 2} ${p.x},${(at[i - 1].y + p.y) / 2} ${p.x},${p.y}` : `M${p.x},${p.y}`)).join(' ');
  return (
    <div className="pic tr" style={{ width: w, height: h, ...tone('teal') }} data-testid={testId} data-style="trip">
      <header className="tr-head" style={{ height: head }}>
        <div className="tr-title" style={{ fontVariationSettings: `"wdth" ${wdth}` }}>{title}</div>
        <div className="tr-sub">{shortRange(t.start, t.end)}</div>
        <div className="tr-sub">{counted(t.days, 'day')}{t.farthest_km ? ` · ${count(t.farthest_km)} km from home` : ''}</div>
      </header>
      <div className="tr-road" style={{ height: room }}>
        <svg width={ROAD.w} height={room} aria-hidden><path d={road} /></svg>
        {days.map((d, i) => {
          const p = at[i];
          const date = new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
          return (
            <div key={d.n} className={`tr-day ${p.left ? 'left' : 'right'}`} data-day={d.n} data-photo={d.id}>
              <span className="tr-photo" style={{ top: p.y - tall / 2, height: tall, width: ROAD.photo }}>{d.src && <img src={d.src} alt="" />}</span>
              <span className="tr-n" style={{ left: p.x, top: p.y }}>{d.n}</span>
              <span className="tr-text" style={{ top: p.y }}>{several && d.place && d.place !== days[i - 1]?.place && <b>{d.place}</b>}<span className={several ? undefined : 'alone'}>{date}</span></span>
            </div>
          );
        })}
      </div>
      <MadeWith />
    </div>
  );
}

// ---------------------------------------------------------------- everywhere

type PlacesStyle = 'map' | 'passport';
const PLACES: Record<PlacesStyle, { label: string; size: PictureSize }> = {
  map: { label: 'Map', size: { w: 540, h: 540, scale: 2 } },
  passport: { label: 'Passport', size: { w: 432, h: 540, scale: 2.5 } },
};
let lastPlaces: { style: PlacesStyle; from: string | null; to: string | null } = { style: 'map', from: null, to: null };

export function PlacesShareSheet({ data, world, onClose }: { data: Places; world: World | null; onClose: () => void }) {
  const all = useMemo(() => placeYears(data), [data]);
  const [style, setStyle] = useState(lastPlaces.style);
  const [from, setFrom] = useState(lastPlaces.from);
  const [to, setTo] = useState(lastPlaces.to);
  lastPlaces = { style, from, to };
  const years = yearsShown(all, from, to, all.length);
  const been = useMemo(() => beenIn(data, stampsOf(data), years), [data, years.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const styles = (Object.keys(PLACES) as PlacesStyle[]).filter((s) => s !== 'passport' || Object.keys(data.countries).length > 0);
  const now = styles.includes(style) ? style : 'map';
  const draw = (s: PlacesStyle, testId?: string) => (s === 'map' ? <MapPicture been={been} years={years} world={world} testId={testId} />
    : <PassportPicture been={been} years={years} home={homeCountryOf(data)} testId={testId} />);
  return (
    <ShareSheet title="Share Your Places" intro={`Where you’ve been, as a picture to send to friends. ${INTRO}`}
      size={PLACES[now].size} name={shareFileName(now === 'map' ? 'My Places' : 'My Passport', years)} onClose={onClose} picture={draw(now, 'share-picture')}
      controls={(
        <>
          <StylePicker value={now} onChange={setStyle} options={styles.map((id) => ({ value: id, label: PLACES[id].label, size: PLACES[id].size, sample: draw(id) }))} />
          {all.length > 1 && (
            <YearTimeline years={all} from={all.indexOf(years[0])} to={all.indexOf(years[years.length - 1])} max={all.length}
              onChange={(a, b) => {
                setFrom(all[a]);
                setTo(all[b]);
              }} />
          )}
        </>
      )} />
  );
}

// ---------------------------------------------------------------- the map

const MAP = { w: 540, h: 540, x0: 30, x1: 510, y0: 132, y1: 476 }; // the picture, and the part of it the places are in

function MapPicture({ been, years, world, testId }: { been: Been; years: string[]; world: World | null; testId?: string }) {
  const id = useId();
  const { spots, stamps } = been;
  const drawn = useMemo(() => {
    // The places where 98% of the photos are, as on the page, so one far-off stray doesn't zoom it out to the world.
    const total = spots.reduce((n, p) => n + p.n, 0);
    let acc = 0;
    const core = spots.filter((p) => (acc += p.n) - p.n < total * 0.98);
    const lons = core.map((p) => p.lon).sort((a, b) => a - b);
    // Turned so the widest stretch of the globe you haven't been to is at the edges.
    let cut = -180, gap = lons.length ? lons[0] + 360 - lons[lons.length - 1] : 360;
    lons.forEach((l, i) => { if (i && l - lons[i - 1] > gap + 20) [cut, gap] = [(l + lons[i - 1]) / 2, l - lons[i - 1]]; });
    const un = (lon: number) => (lon < cut ? lon + 360 : lon);
    const iw = MAP.x1 - MAP.x0, ih = MAP.y1 - MAP.y0;
    const b = fit(core.map((p) => ({ lat: p.lat, lon: un(p.lon) })), iw, ih, 24, 0.04);
    const deg = Math.min((b.x1 - b.x0) / iw, 360 / MAP.w);
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const px = (MAP.x0 + MAP.x1) / 2, py = (MAP.y0 + MAP.y1) / 2;
    const box: Box = { x0: cx - px * deg, x1: cx + (MAP.w - px) * deg, y0: cy - (MAP.h - py) * deg, y1: cy + py * deg };
    const P = proj(box, MAP.w, MAP.h);
    return { box, pins: mapPins(spots.map((p) => ({ x: P.x(un(p.lon)), y: P.y(p.lat), n: p.n, name: p.place })), 6) };
  }, [spots]);
  const land = useMemo(() => landPath(world, drawn.box, MAP.w, MAP.h), [world, drawn]);
  const names = pinNames(drawn.pins, { x0: 14, y0: 118, x1: MAP.w - 14, y1: 486 }, (s) => widthOf(s, 11.5, 600), 12, 11.5);
  return (
    <div className="pic pm" style={{ width: MAP.w, height: MAP.h, ...tone('teal') }} data-testid={testId} data-style="map">
      <svg className="pm-map" width={MAP.w} height={MAP.h} aria-hidden>
        <defs>
          <linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1"><stop offset="0.1" stopColor="#fff" stopOpacity="0" /><stop offset="0.27" stopColor="#fff" /><stop offset="0.86" stopColor="#fff" /><stop offset="0.96" stopColor="#fff" stopOpacity="0" /></linearGradient>
          <mask id={`${id}m`}><rect width={MAP.w} height={MAP.h} fill={`url(#${id}g)`} /></mask>
        </defs>
        <path d={land} className="map-land" mask={`url(#${id}m)`} />
        {drawn.box.x1 - drawn.box.x0 < 60 && <path d={graticule(drawn.box, MAP.w, MAP.h)} className="map-grid" mask={`url(#${id}m)`} />}
        {drawn.pins.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.r} className="pm-pin" />)}
        {names.map((l) => <text key={l.name} x={l.x} y={l.y} textAnchor={l.anchor} className="pm-name">{l.name}</text>)}
      </svg>
      <header className="pm-head">
        <div className="pm-title">Where I’ve been</div>
        <div className="pm-sub">{[stamps.length && counted(stamps.length, 'country', 'countries'), been.trips && counted(been.trips, 'trip'), counted(been.places, 'place')].filter(Boolean).join(' · ')}</div>
        <div className="pm-years">{span(years)}</div>
      </header>
      <MadeWith />
    </div>
  );
}

// ---------------------------------------------------------------- the passport

const PAGE = { x: 0, w: 432 - 2 * 14, h: 0 };

function PassportPicture({ been, years, home, testId }: { been: Been; years: string[]; home: string | null; testId?: string }) {
  const { w, h } = PLACES.passport.size;
  const { stamps } = been;
  const iw = PAGE.w - 28, ih = h - 28 - 76 - 38;
  const laid = layStamps(stamps.length, iw, ih, 1.24, 190, (i, what) => (hashOf(`${stamps[i].country}${what}`) % 997) / 997);
  // Every stamp on the page says as much: how you came, when they're all big enough, and the date, written one way.
  const top = Math.min(...laid.map((l) => l.w)) > 98;
  const ways = (['day', 'month', 'year'] as const).map((d) => stamps.map((s, i) => stampOf(s, top ? (s.country === home ? 'HOME' : 'ARRIVED') : null, laid[i].w, d)));
  const drawn = ways[dateForm(ways.map((w) => w.map((x) => !!x.text.date && !!x.text.top === top)))];
  return (
    <div className="pic pv" style={{ width: w, height: h }} data-testid={testId} data-style="passport">
      <div className="pv-page">
        <Paper />
        <header className="pv-head"><div className="pv-title">{counted(stamps.length, 'country', 'countries')}</div><div className="pv-years">{span(years)}</div></header>
        <div className="pv-stamps" style={{ width: iw, height: ih }}>
          {stamps.map((s, i) => <Stamp key={s.country} country={s.country} at={laid[i]} d={drawn[i]} />)}
        </div>
        <MadeWith />
      </div>
    </div>
  );
}

// The page's stamp at the size there's room for: the smaller, the less it says, so what it says can be read.
const DATES: Record<'day' | 'month' | 'year', Intl.DateTimeFormatOptions> = {
  day: { day: 'numeric', month: 'short', year: 'numeric' }, month: { month: 'short', year: 'numeric' }, year: { year: 'numeric' },
};
function stampOf(s: Been['stamps'][number], top: string | null, wide: number, way: keyof typeof DATES) {
  const look = stampLook(s.country);
  const k = wide / 136, small = k < 0.66;
  // For a country you'd been to before these years, only the year is known.
  const date = s.when.length > 4 ? upper(new Date(`${s.when}T12:00:00`).toLocaleDateString(undefined, DATES[way])) : way === 'year' ? s.when : '';
  const as = (shape: string) => {
    const w = wide * (shape === 'round' ? 0.82 : shape === 'oval' ? 1 : 0.94), h = shape === 'round' ? w : wide * 0.74;
    return { shape, w, h, k, small, ink: look.tone, text: stampText({ shape, w, h, inset: small ? 3.4 : 5 + 4 * k }, k, upper(s.country), top, date, widthOf) };
  };
  // Its own shape, or a square one when only that has room for its name.
  const own = as(look.shape);
  return own.shape !== 'rect' && (!own.text.lines.length || !own.text.flag || own.text.lines.some((l) => l.wdth < 50)) ? as('rect') : own;
}
function Stamp({ country, at, d: { shape, w, h, k, small, ink, text } }: { country: string; at: { x: number; y: number; turn: number }; d: ReturnType<typeof stampOf> }) {
  return (
    <span className={`stamp ${shape} ${small ? 'small' : ''}`} style={{ ...tone(ink), '--rot': `${at.turn}deg`, left: at.x - w / 2, top: at.y - h / 2, width: w, height: h } as CSSProperties} data-country={country}>
      <span className="stamp-ink" style={{ width: w, height: h }}>
        {text.top && <span className="stamp-top" style={{ fontSize: Math.max(9, 8.4 * k), lineHeight: `${text.small * 1.15}px` }}>{text.top}</span>}
        {text.flag > 0 && <span className="stamp-flag" style={{ fontSize: text.flag }}>{flagOf(country) ?? <Glyph name="globe" size={text.flag} />}</span>}
        {text.lines.map((l) => <span key={l.text} className="stamp-name" style={{ fontSize: text.px, fontVariationSettings: `"wdth" ${l.wdth}` }}>{l.text}</span>)}
        {text.date && <span className="stamp-date" style={{ fontSize: text.small }}>{text.date}</span>}
      </span>
    </span>
  );
}

// The fine lines printed in a passport's paper: one figure turned round and round.
function Paper() {
  return (
    <svg className="pv-paper" viewBox="-100 -100 200 200" aria-hidden>
      {Array.from({ length: 30 }, (_, i) => <ellipse key={i} rx="98" ry="46" transform={`rotate(${i * 6})`} />)}
    </svg>
  );
}
