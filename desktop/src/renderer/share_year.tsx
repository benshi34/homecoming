// Your Year as a picture to share, three ways, of the year the page shows.
//   Cover (4:5): the year as a magazine's cover: one of its photos edge to edge, the year its masthead, and two or three
//     lines about it, each true. Another Photo goes on to the next.
//   Twelve (square): a contact sheet, a frame a month, its best photo in each; a month with none is a blank frame.
//   Board (9:16): the year's own widgets put together (the globe, faces, trips, the record, steps, the hours), the ones
//     it has, filling the picture whichever those are.
// A year without photos has only its board. The people on it are faces, without their names. Light or dark is the
// window's; a cover is its photo's own.

import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from 'react';
import { hourLabel, type World, type YearStory } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { andList, boardRows, boardTiles, coverLines, farSaid, scrim, type Tile, twelve, yearPhotos } from '../shared/share_year.ts';
import { Avatar, type Thumbed, tone, useThumbs } from './explore.tsx';
import { MadeWith, type PictureSize, ShareSheet, StylePicker } from './share.tsx';
import { Button, GroupRow } from './ui.tsx';
import { drawGlobe, MONTH_LETTERS, pack, useGlobe } from './year_widgets.tsx';

export type YearStyle = 'cover' | 'twelve' | 'board';
const STYLES: Record<YearStyle, { label: string; size: PictureSize }> = {
  cover: { label: 'Cover', size: { w: 432, h: 540, scale: 2.5 } },
  twelve: { label: 'Twelve', size: { w: 540, h: 540, scale: 2 } },
  board: { label: 'Board', size: { w: 400, h: 1920 / 2.7, scale: 2.7 } },
};

// What was chosen last: the style, and while it's the same year, which photo is on its cover.
let last: { style: YearStyle; year: string; photo: number | null } = { style: 'cover', year: '', photo: null };

export function YearShareSheet({ d, world, onClose }: { d: YearStory; world: World | null; onClose: () => void }) {
  const [style, setStyle] = useState(last.style);
  const [photo, setPhoto] = useState(last.year === d.year ? last.photo : null);
  last = { style, year: d.year, photo };
  // Its photos this Mac has a picture of. They're asked for here rather than in the picture: a photo that arrives has to
  // draw the sheet again for it to be in what's saved.
  const ids = useMemo(() => [...new Set([...yearPhotos(d), ...d.trips.flatMap((t) => t.sample.slice(0, 1))])], [d]);
  const small = useThumbs(ids, 480);
  const there = (r: number) => !small.has(r) || !!small.get(r);
  const photos = yearPhotos(d).filter(there);
  const at = Math.max(0, photos.indexOf(photo ?? -1));
  const next = photos[(at + 1) % Math.max(1, photos.length)];
  const big = useThumbs(photos.length ? [...new Set([photos[at], next])] : [], 1800); // the next one too, so it's there when it's asked for
  const cover = photos.length ? big.get(photos[at]) ?? small.get(photos[at]) : undefined;
  const shades = useShades(cover);
  const months = twelve(d).map((r) => (r !== null && there(r) ? r : null));
  const styles: YearStyle[] = [...(photos.length ? ['cover' as const] : []), ...(months.filter((r) => r !== null).length >= 3 ? ['twelve' as const] : []), 'board'];
  const now = styles.includes(style) ? style : styles[0];
  // The board's photos: its trips', and others of the year than those, from months it wasn't on them first.
  const trips = d.trips.filter((t) => t.sample[0] && there(t.sample[0])).slice(0, 3);
  const away = new Set(d.photos.months.filter((m) => trips.some((t) => t.start.slice(0, 7) <= m.month && m.month <= t.end.slice(0, 7))).map((m) => m.rowid));
  const rest = photos.filter((r) => !trips.some((t) => t.sample[0] === r)), others = [...rest.filter((r) => !away.has(r)), ...rest.filter((r) => away.has(r))].slice(0, 4);
  const mid = useThumbs([...trips.map((t) => t.sample[0]), ...others], 1080);
  const globe = useGlobeImage(d, world, boardOf(d, others.length, trips.length).find((r) => r.tiles[0] === 'globe')?.h ?? 0);
  const p: Props = { d, cover, shades, months, small, board: { trips, others, t: mid, globe } };
  return (
    <ShareSheet title="Share Your Year" intro={`A picture of your ${d.year} to send to friends. It’s made on this Mac and goes only where you send it.`}
      size={STYLES[now].size} name={`My ${d.year}.png`} onClose={onClose}
      picture={<YearPicture style={now} {...p} testId="share-picture" />}
      controls={(
        <>
          <StylePicker value={now} onChange={setStyle} options={styles.map((id) => ({ value: id, label: STYLES[id].label, size: STYLES[id].size, sample: <YearPicture style={id} {...p} /> }))} />
          {now === 'cover' && photos.length > 1 && (
            <GroupRow title="Photo" subtitle={`${at + 1} of ${photos.length}`} chevron={false} trailing={<Button testAction="share-another" onClick={() => setPhoto(next)}>Another Photo</Button>} />
          )}
        </>
      )} />
  );
}

interface Props {
  d: YearStory; cover?: string; shades: Shades; months: (number | null)[]; small: Thumbed;
  board: { trips: YearStory['trips']; others: number[]; t: Thumbed; globe?: string };
}
export function YearPicture({ style, testId, ...p }: Props & { style: YearStyle; testId?: string }) {
  const { size } = STYLES[style];
  return (
    <div className={`pic ys-${style}`} style={{ width: size.w, height: size.h }} data-testid={testId} data-style={style} data-year={p.d.year}>
      {style === 'cover' ? <Cover {...p} /> : style === 'twelve' ? <Twelve {...p} /> : <Board {...p} />}
    </div>
  );
}

// The largest of these sizes a name can be said at, whole, in so many lines of a width: a long one is smaller rather than
// cut short or broken inside a word.
let pen: CanvasRenderingContext2D | null = null;
const fit = (text: string, weight: number, width: number, lines: number, sizes: number[]): number =>
  sizes.find((size) => fits(text, weight, width, lines, size)) ?? sizes[sizes.length - 1];
function fits(text: string, weight: number, width: number, lines: number, size: number): boolean {
  const g = (pen ??= document.createElement('canvas').getContext('2d')!);
  g.font = `${weight} ${size}px -apple-system, BlinkMacSystemFont, sans-serif`;
  let n = 1, x = 0;
  const space = g.measureText(' ').width;
  for (const w of text.split(/\s+/).map((t) => g.measureText(t).width * 0.985)) {
    if (w > width) return false;
    if (x && x + space + w > width) [n, x] = [n + 1, w];
    else x += (x ? space : 0) + w;
  }
  return n <= lines;
}

// ---------------------------------------------------------------- Cover

// How light a photo is where the words go, as the cover cuts it: the top third and the bottom half, each by its lighter
// parts, so the shade under the words is only as dark as it needs to be.
interface Shades { top: number; bottom: number }
const NO_SHADES: Shades = { top: scrim(0.6, 0.56), bottom: scrim(0.6, 0.42) };
function useShades(src?: string): Shades {
  const [got, setGot] = useState<{ src: string; s: Shades } | null>(null);
  useEffect(() => {
    if (!src) return;
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (!live) return;
      const W = 32, H = 40, c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      const k = Math.max(W / img.naturalWidth, H / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
      g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      const light = (y0: number, y1: number) => {
        const px = g.getImageData(0, y0, W, y1 - y0).data, ls: number[] = [];
        for (let i = 0; i < px.length; i += 4) ls.push((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255);
        return ls.sort((a, b) => a - b)[Math.floor(ls.length * 0.8)];
      };
      setGot({ src, s: { top: scrim(light(0, 13), 0.56), bottom: scrim(light(24, H), 0.42) } });
    };
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return got && got.src === src ? got.s : NO_SHADES;
}

// The masthead as wide as the cover inside its margins, whatever its digits: measured, then drawn at that size.
const HEAD = { x: 20, y: 24, w: 392 };
function useMasthead(year: string): { size: number; x: number; y: number; h: number } {
  return useMemo(() => {
    const g = document.createElement('canvas').getContext('2d')!;
    g.font = '800 100px -apple-system, BlinkMacSystemFont, sans-serif';
    g.letterSpacing = '-5px';
    const m = g.measureText(year), ink = m.actualBoundingBoxRight + m.actualBoundingBoxLeft;
    const k = HEAD.w / (ink || 240);
    return { size: 100 * k, x: HEAD.x + m.actualBoundingBoxLeft * k, y: HEAD.y + m.actualBoundingBoxAscent * k, h: m.actualBoundingBoxAscent * k };
  }, [year]);
}

function Cover({ d, cover, shades }: Props) {
  const m = useMasthead(d.year);
  const [lead, ...rest] = coverLines(d);
  return (
    <>
      {cover && <img className="ys-cover-photo" src={cover} alt="" />}
      <div className="ys-shade top" style={{ '--a': shades.top } as CSSProperties} />
      <div className="ys-shade bottom" style={{ '--a': shades.bottom } as CSSProperties} />
      <svg className="ys-masthead" width={432} height={540} aria-label={d.year}>
        <text x={m.x} y={m.y} style={{ fontSize: m.size, letterSpacing: -m.size * 0.05 }}>{d.year}</text>
      </svg>
      {d.so_far && <div className="ys-sofar" style={{ top: HEAD.y + m.h + 12 }}>So far</div>}
      <div className="ys-lines">
        {lead && <div className="ys-lead"><b style={{ fontSize: fit(lead.big, 800, rest.length ? 212 : 380, 3, [32, 29, 26, 23, 20]) }}>{lead.big}</b><span>{lead.small}</span></div>}
        {rest.length > 0 && <div className="ys-rest">{rest.map((l) => <div key={l.id}><b style={{ fontSize: fit(l.big, 700, 148, 4, l.big.length > 40 ? [13, 12] : [17, 15, 13]) }}>{l.big}</b><span>{l.small}</span></div>)}</div>}
      </div>
      <MadeWith />
    </>
  );
}

// ---------------------------------------------------------------- Twelve

const monthName = (i: number) => new Date(2000, i, 15).toLocaleDateString(undefined, { month: 'long' });
function Twelve({ d, months, small }: Props) {
  return (
    <>
      <div className="ys-sheet">
        {months.map((r, i) => (
          <div key={i} className="ys-frame" title={monthName(i)}>
            <span className={r === null ? 'blank' : ''}>{r !== null && small.get(r) && <img src={small.get(r)} alt="" />}</span>
            <em>{MONTH_LETTERS[i]}</em>
          </div>
        ))}
      </div>
      <div className="ys-sheet-foot"><b>{d.year}</b><MadeWith /></div>
    </>
  );
}

// ---------------------------------------------------------------- Board

const BOARD = { w: 400 - 2 * 18, h: 572, gap: 8 };
const boardOf = (d: YearStory, photos: number, trips: number) => boardRows(boardTiles(d, photos, trips > 0), BOARD.h, BOARD.gap);

// The globe as a picture: the page's is a canvas, which a picture can't hold.
function useGlobeImage(d: YearStory, world: World | null, h: number): string | undefined {
  const parts = useGlobe(d.travel.legs, world);
  return useMemo(() => {
    if (!d.travel.legs.length || !h) return undefined;
    const c = document.createElement('canvas'), dpr = 2.7, R = Math.min(150, Math.max(104, h * 0.46));
    c.width = Math.round(BOARD.w * dpr);
    c.height = Math.round(h * dpr);
    drawGlobe(c.getContext('2d')!, parts, { W: BOARD.w, H: h, dpr, R, cx: BOARD.w - R * 0.86, cy: Math.max(R + 14, h * 0.46), lon: parts.start.lon, lat: parts.start.lat });
    return c.toDataURL('image/png');
  }, [parts, d.travel.legs, h]);
}

function Board({ d, board }: Props) {
  const rows = boardOf(d, board.others.length, board.trips.length);
  return (
    <>
      <header className="ys-head"><b>{d.year}</b>{d.so_far && <span>so far</span>}</header>
      <div className="ys-rows" style={{ gap: BOARD.gap, height: BOARD.h }}>
        {rows.map((r) => {
          const w = (BOARD.w - BOARD.gap * (r.tiles.length - 1)) / r.tiles.length;
          return <div key={r.tiles.join()} className="ys-row" style={{ height: r.h, gap: BOARD.gap }}>{r.tiles.map((t) => <BoardTile key={t} t={t} d={d} board={board} w={w} h={r.h} />)}</div>;
        })}
      </div>
      <MadeWith />
    </>
  );
}

const many = (n: number, one: string, more: string) => `${count(n)} ${n === 1 ? one : more}`;
const TONE: Partial<Record<Tile, string>> = { people: 'green', line: 'orange', record: 'pink', steps: 'red', clock: 'indigo', messages: 'blue', made: 'indigo' };

// A widget: what it's about drawn, and a few words of it.
function BoardTile({ t, d, board, w, h }: { t: Tile; d: YearStory; board: Props['board']; w: number; h: number }) {
  const at = (cls: string, body: ReactNode) => <div className={`ys-tile ${cls}`} style={{ width: w, height: h, ...(TONE[t] && tone(TONE[t]!)) }} data-tile={t}>{body}</div>;
  const words = (big: string, small: string) => <div className="ys-words"><b style={t === 'globe' ? undefined : { fontSize: fit(big, 700, w - 28, 2, [17, 15, 13, 12]) }}>{big}</b><span>{small}</span></div>;
  if (t.startsWith('photo')) {
    const src = board.t.get(board.others[Number(t.slice(5))]);
    return at('photo', src && <img src={src} alt="" />);
  }
  if (t === 'globe') return at('globe', <>{board.globe && <img src={board.globe} alt="" />}{words(`${count(d.travel.km)} km`, farSaid(d.travel))}</>);
  if (t === 'people') {
    const ps = d.people.circle?.length ? d.people.circle : d.people.top;
    // Smaller until they all fit, and in the middle.
    const box = { w: w - 20, h: h - 58 }, sizes = ps.slice(0, w > 200 ? 20 : 8).map((x) => x.messages);
    let faces = pack(sizes, box.w, box.h);
    for (let fill = 0.46; faces.length < sizes.length && fill > 0.2; fill -= 0.04) faces = pack(sizes, box.w, box.h, fill);
    const off = (box.w - Math.min(...faces.map((c) => c.x - c.r)) - Math.max(...faces.map((c) => c.x + c.r))) / 2;
    return at('people', <>
      <div className="ys-faces" style={{ width: box.w, height: box.h }}>
        {faces.map((c, i) => (
          <span key={ps[i].key} style={{ left: c.x - c.r + off, top: c.y - c.r }}><Avatar name={ps[i].name} who={ps[i].key} size={Math.round(c.r * 2)} /></span>
        ))}
      </div>
      {words(many(d.people.count, 'person', 'people'), 'I talked to')}
    </>);
  }
  if (t === 'line') return at('line', <><YearLine d={d} />{words(many(d.trip_count, 'trip', 'trips'), andList([...new Set(d.trips.map((x) => x.places[0] ?? x.countries[0]).filter(Boolean))].slice(0, 3)))}</>);
  if (t === 'trips') {
    return at('trips', [...board.trips].sort((a, b) => a.start.localeCompare(b.start)).map((x) => {
      // Both of its cities where there's room (the photo may be of either), else the first.
      const names = x.places.length ? x.places : x.countries, room = w / board.trips.length - 24, sizes = [14, 12.5, 11];
      const two = andList(names.slice(0, 2)), place = fits(two, 700, room, 2, 11) ? two : names[0] ?? '';
      return <span key={x.id} className="ys-trip">{board.t.get(x.sample[0]) && <img src={board.t.get(x.sample[0])} alt="" />}<b style={{ fontSize: fit(place, 700, room, 2, [...sizes, 10]) }}>{place}</b></span>;
    }));
  }
  if (t === 'record') {
    const a = d.listening?.artist, plays = d.counts['songs played'] ?? 0;
    return at('record', <><div className="ys-art"><span className="yw-vinyl"><i /></span></div>{a ? words(a.name, many(a.plays, 'play', 'plays')) : words(count(plays), 'songs played')}</>);
  }
  if (t === 'steps') {
    const s = d.steps!, days = d.days?.steps ?? {}, y = Date.UTC(Number(d.year), 0, 1);
    // A bar a week, each its days' average.
    const weeks = Array.from({ length: 52 }, () => [] as number[]), week = (day: string) => Math.min(51, Math.floor((Date.parse(day) - y) / (7 * 864e5)));
    for (const [day, n] of Object.entries(days)) weeks[week(day)]?.push(n);
    const avg = weeks.map((ns) => (ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 0)), most = Math.max(1, ...avg);
    const top = avg.indexOf(most), room = (w - 26) / 52, k = w > 200 ? room : Math.round(room * 2.7) / 2.7, tall = h - 72; // side by side, each a whole number of the picture's own dots wide
    return at('steps', <><svg className="ys-weeks" width={k * 52} height={tall} aria-hidden>{avg.map((n, i) => n > 0 && <rect key={i} x={i * k} width={k * 0.63} y={tall - Math.max(2, (n / most) * tall)} height={Math.max(2, (n / most) * tall)} rx={0.8} className={i === top ? 'best' : ''} />)}</svg>{words(count(s.total), `steps, ${count(s.average)} a day`)}</>);
  }
  if (t === 'clock') {
    const hours = d.rhythm.hours ?? [], most = Math.max(1, ...hours), peak = d.rhythm.peak_hour ?? hours.indexOf(most);
    return at('clock', <>
      <div className="ys-art"><span className="yw-clock"><svg viewBox="-50 -50 100 100" aria-hidden>
        {hours.map((n, i) => {
          const a = (i / 24) * Math.PI * 2 - Math.PI / 2, len = 6 + (n / most) * 24;
          return <line key={i} x1={Math.cos(a) * 18} y1={Math.sin(a) * 18} x2={Math.cos(a) * (18 + len)} y2={Math.sin(a) * (18 + len)} className={i === peak ? 'peak' : ''} />;
        })}
      </svg></span></div>
      {words(hourLabel(peak), 'my busiest hour')}
    </>);
  }
  if (t === 'messages') {
    const ms = d.messages.months ?? [], most = Math.max(1, ...ms.flat());
    return at('messages', <>{words(count(d.counts.messages ?? d.messages.sent + d.messages.received), 'messages, mine and theirs')}
      <div className="ys-mirror">{ms.map(([a, b], i) => <span key={i}><i style={{ height: `${(a / most) * 50}%`, bottom: '50%' }} /><i className="theirs" style={{ height: `${(b / most) * 50}%`, top: '50%' }} /></span>)}</div>
    </>);
  }
  return at('made', <><MadeDays d={d} months={h > 300} />{words(many(d.made.days, 'day', 'days'), 'I made something')}</>);
}

// The year from January to December, its trips on it.
function YearLine({ d }: { d: YearStory }) {
  const t0 = Date.UTC(Number(d.year), 0, 1), all = Date.UTC(Number(d.year) + 1, 0, 1) - t0;
  const pos = (iso: string, days = 0) => Math.max(0, Math.min(1, (Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + days * 864e5 - t0) / all)) * 100;
  return (
    <div className="ys-line">
      <div className="ys-line-track">{(d.timeline ?? d.trips).map((t) => <i key={t.id} style={{ left: `${pos(t.start)}%`, width: `${Math.max(1.6, pos(t.end, 1) - pos(t.start))}%` }} />)}</div>
      <div className="ys-line-months">{MONTH_LETTERS.map((m, i) => <span key={i}>{m}</span>)}</div>
    </div>
  );
}

// The days you made something, a column a week; or, with the room for it, a calendar of the year.
function MadeDays({ d, months }: { d: YearStory; months: boolean }) {
  const made = d.days?.made ?? {}, y = Number(d.year), vals = Object.values(made).filter(Boolean).sort((a, b) => a - b);
  const level = (v: number) => (v ? 1 + Math.min(3, Math.floor((vals.indexOf(v) / vals.length) * 4)) : 0);
  // The days from one to another, each where its weekday is: a row, or a column in the calendar.
  const days = (from: number, to: number) => {
    const lead = new Date(from).getUTCDay();
    return Array.from({ length: Math.round((to - from) / 864e5) }, (_, i) => {
      const day = new Date(from + i * 864e5).toISOString().slice(0, 10), k = i + lead, week = Math.floor(k / 7) + 1, on = (k % 7) + 1;
      return <i key={day} className={`l${level(made[day] ?? 0)}`} style={months ? { gridColumn: on, gridRow: week } : { gridColumn: week, gridRow: on }} />;
    });
  };
  if (!months) return <div className="ys-art ys-heat">{days(Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1))}</div>;
  return <div className="ys-art ys-calendar">{MONTH_LETTERS.map((m, i) => <span key={i}><em>{m}</em><span>{days(Date.UTC(y, i, 1), Date.UTC(y, i + 1, 1))}</span></span>)}</div>;
}
