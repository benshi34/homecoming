// Share pictures: an Explore page as a picture to send to friends. The picture is made of the page's own parts (its
// hero, avatars, cards and rows, in the app's stylesheet), drawn at the app's own sizes and saved larger. The sheet
// shows it as it will be saved, with the page's choices beside it in grouped rows, and three ways out: the Mac's Share
// menu (AirDrop, Messages, Mail…), Copy, and Save. Nothing goes anywhere until you choose where.
//
// How it's drawn: the picture's React tree is rendered out of sight, its markup put with the app's stylesheet into an
// SVG (as a foreignObject), and that SVG is both the preview (an <img>) and, drawn onto a canvas, the PNG. Light or
// dark follows the window, and is written into the picture (the stylesheet's dark rules kept or left out) so the saved
// PNG is the same wherever it's opened.

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fitRange } from '../shared/share.ts';
import { api } from './api.ts';
import { photosComing } from './explore.tsx';
import { markTried } from './tried.ts';
import { Glyph } from './icons.tsx';
import { Button, Sheet, Spinner } from './ui.tsx';

export type Look = 'light' | 'dark';

// A picture's size: the app's points it's laid out in (w by h), and how many pixels a point is when it's saved.
export interface PictureSize { w: number; h: number; scale: number }

// The app's stylesheet for a picture: with its dark rules or without, and nothing moving.
const cssCache = new Map<Look, string>();
export function pictureCss(look: Look): string {
  const hit = cssCache.get(look);
  if (hit) return hit;
  const out: string[] = [];
  const add = (rules: CSSRuleList) => {
    for (const r of Array.from(rules)) {
      if (r instanceof CSSMediaRule && /prefers-color-scheme:\s*dark/.test(r.conditionText)) {
        if (look === 'dark') add(r.cssRules);
      } else if (r instanceof CSSMediaRule && /prefers-color-scheme:\s*light/.test(r.conditionText)) {
        if (look === 'light') add(r.cssRules);
      } else out.push(r.cssText);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      add(sheet.cssRules);
    } catch { /* a sheet it may not read */ }
  }
  out.push(`:root { color-scheme: ${look}; } *, *::before, *::after { animation: none !important; transition: none !important; }`);
  const css = out.join('\n');
  cssCache.set(look, css);
  return css;
}

// The picture as an SVG: its markup (XHTML) with the stylesheet, `scale` pixels to a point. A part of a point at the foot
// (a story's 711.1) is drawn whole, so the last line of pixels isn't see-through.
export function pictureSvg(markup: string, size: PictureSize, look: Look, scale = 1): string {
  const css = pictureCss(look).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.w * scale}" height="${size.h * scale}" viewBox="0 0 ${size.w} ${size.h}">`
    + `<foreignObject x="0" y="0" width="${size.w}" height="${Math.ceil(size.h)}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${size.w}px;height:${size.h}px">`
    + `<style>${css} .pic { min-height: ${Math.ceil(size.h)}px; }</style>${markup}</div></foreignObject></svg>`;
}
const dataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// The picture as a PNG, at its saved size.
export async function pictureToPng(markup: string, size: PictureSize, look: Look): Promise<Uint8Array> {
  const img = new Image();
  img.src = dataUrl(pictureSvg(markup, size, look, size.scale));
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(size.w * size.scale);
  canvas.height = Math.round(size.h * size.scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('The picture couldn’t be made. Try again.');
  return new Uint8Array(await blob.arrayBuffer());
}

// The window's light or dark, as it changes.
function useLook(): Look {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const q = matchMedia('(prefers-color-scheme: dark)');
    const f = () => setDark(q.matches);
    q.addEventListener('change', f);
    return () => q.removeEventListener('change', f);
  }, []);
  return dark ? 'dark' : 'light';
}

// The picture's markup once the photos asked for are here and on it, so one sent the moment the sheet opens has them all.
// Up to ten seconds: a photo that never comes doesn't hold it.
async function settled(latest: () => string): Promise<string> {
  for (let end = Date.now() + 10_000, before = ''; Date.now() < end && (photosComing() || latest() !== before);) {
    before = latest();
    await new Promise((r) => setTimeout(r, 50));
  }
  return latest();
}

// The sheet. `picture` is the picture's React tree (laid out at `size`); `controls` its choices (a StylePicker and a
// YearTimeline); `name` the file's; `note` says something about the choices under them.
const BOX = 340;
export function ShareSheet({ title, intro, size, picture, name, controls, note, onClose }: {
  title: string; intro: string; size: PictureSize; picture: ReactNode; name: string; controls: ReactNode; note?: ReactNode; onClose: () => void;
}) {
  const look = useLook();
  const offstage = useRef<HTMLDivElement>(null);
  const [markup, setMarkup] = useState('');
  const latest = useRef(markup);
  latest.current = markup;
  const [busy, setBusy] = useState<'share' | 'copy' | 'save' | null>(null);
  const [said, setSaid] = useState<{ text: string; saved?: boolean; error?: boolean } | null>(null);
  const [did, setDid] = useState(false);
  useEffect(() => setSaid(null), [look]); // light or dark, it's another picture than the one copied
  // The picture's markup, each time it's drawn again.
  useLayoutEffect(() => {
    const el = offstage.current?.firstElementChild;
    const m = el ? new XMLSerializer().serializeToString(el) : '';
    if (m !== markup) {
      setMarkup(m);
      setSaid(null);
    }
  });
  const go = async (op: 'share' | 'copy' | 'save', at?: DOMRect) => {
    if (!markup || busy) return;
    setBusy(op);
    setSaid(null);
    try {
      const png = await pictureToPng(await settled(() => latest.current), size, look);
      const res = await api.shareImage({ op, png, name, at: at ? { x: Math.round(at.left), y: Math.round(at.bottom + 4) } : undefined });
      if (res.error) setSaid({ text: res.error, error: true });
      else if (op === 'copy') setSaid({ text: 'Copied. Paste it into a message.' });
      else if (op === 'save' && res.ok) setSaid({ text: `Saved “${res.file}” in ${res.folder}.`, saved: true });
      if (res.ok) {
        setDid(true);
        markTried('share');
      }
    } catch (e) {
      setSaid({ text: (e as Error).message, error: true });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Sheet onClose={onClose} testId="share-sheet" width={BOX + 20 + 340 + 40}>
      <div className="share-layout">
        <Preview markup={markup} size={size} look={look} />
        <div className="share-side">
          <h2>{title}</h2>
          <p className="sheet-text">{intro}</p>
          <div className="group-box share-controls">{controls}</div>
          {note && <div className="note"><Glyph name="info" size={13} /><span>{note}</span></div>}
          {said && (
            <div className={`note ${said.error ? 'error' : ''}`} data-testid="share-said">
              <Glyph name={said.error ? 'warning' : 'checkCircle'} size={13} />
              <span>{said.text}{said.saved && <> <Button kind="plain" testAction="share-reveal" onClick={() => void api.shareImage({ op: 'reveal' })}>Show in Finder</Button></>}</span>
            </div>
          )}
        </div>
      </div>
      <div className="sheet-actions">
        <Button testAction="share-copy" disabled={!!busy} onClick={() => void go('copy')}>{busy === 'copy' && <Spinner size={11} />}Copy</Button>
        <Button testAction="share-save" disabled={!!busy} onClick={() => void go('save')}>{busy === 'save' && <Spinner size={11} />}Save…</Button>
        <div className="spacer" />
        <Button testAction="share-done" onClick={onClose}>{did ? 'Done' : 'Cancel'}</Button>
        <span className="share-main" onClick={(e) => void go('share', (e.currentTarget as HTMLElement).getBoundingClientRect())}>
          <Button kind="primary" testAction="share-share" disabled={!!busy}>{busy === 'share' && <Spinner size={11} />}Share…</Button>
        </span>
      </div>
      {/* The picture itself, out of sight: what the preview and the PNG are made from. */}
      <div className="share-offstage" ref={offstage} aria-hidden>{picture}</div>
    </Sheet>
  );
}

// The picture as it will be saved. Each new one fades in over the last once it's drawn, so dragging through the years
// or changing the style cross-fades rather than flickers. The one showing is marked data-current.
function Preview({ markup, size, look }: { markup: string; size: PictureSize; look: Look }) {
  const [layers, setLayers] = useState<{ id: number; src: string; w: number; h: number; ready: boolean }[]>([]);
  const next = useRef(0);
  useEffect(() => {
    if (!markup) return;
    const k = Math.min(BOX / size.w, BOX / size.h);
    const layer = { id: ++next.current, src: dataUrl(pictureSvg(markup, size, look)), w: size.w * k, h: size.h * k, ready: false };
    setLayers((ls) => [...ls.filter((l) => l.ready).slice(-1), layer]); // one not drawn yet is passed over
  }, [markup, look, size]);
  const shown = layers.findLastIndex((l) => l.ready);
  const drawn = (id: number) => {
    setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, ready: true } : l)));
    setTimeout(() => setLayers((ls) => { // faded in: the ones under it go
      const at = ls.findIndex((l) => l.id === id);
      return at > 0 ? ls.slice(at) : ls;
    }), 400);
  };
  return (
    <div className="share-preview" style={{ width: BOX, height: BOX }} data-testid="share-preview">
      {layers.map((l, i) => (
        <img key={l.id} src={l.src} width={l.w} height={l.h} alt="" draggable={false} className={i === shown ? 'shown' : undefined}
          data-current={i === shown ? '' : undefined} onLoad={() => drawn(l.id)} />
      ))}
    </div>
  );
}

// The picture's style: each a small sample of the picture drawn that way (the page's own parts, scaled down), the one
// chosen ringed in the accent color, as System Settings shows Appearance.
const THUMB = { w: 92, h: 82 };
export function StylePicker<T extends string>({ options, value, onChange }: {
  options: { value: T; label: string; size: PictureSize; sample: ReactNode }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div className="share-styles" role="radiogroup" aria-label="Style">
      {options.map((o) => {
        const k = Math.min(THUMB.w / o.size.w, THUMB.h / o.size.h);
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} className={`share-style ${on ? 'on' : ''}`} data-testid={`share-style-${o.value}`}
            onClick={() => onChange(o.value)}>
            <span className="share-thumb-box" style={{ height: THUMB.h }}>
              <span className="share-thumb" style={{ width: o.size.w * k, height: o.size.h * k }}>
                <span className="share-thumb-in" style={{ width: o.size.w, height: o.size.h, transform: `scale(${k})` }} inert>{o.sample}</span>
              </span>
            </span>
            <span className="share-style-label">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// Which years: a timeline with a knob at each end. Drag a knob, or the stretch between them to move both; click a year
// to bring the nearer knob there; or use the arrow keys on a knob. A knob follows the pointer while it's dragged and
// settles onto its year when let go, and the picture changes as each year is passed. At most `max` years: the other
// knob is pushed along. Both knobs on one year: dragging left takes the first year back, dragging right the last one
// on. `from` and `to` are indexes into `years`.
export function YearTimeline({ years, from, to, max, foot, onChange }: {
  years: string[]; from: number; to: number; max: number; foot?: string; onChange: (from: number, to: number) => void;
}) {
  const n = years.length;
  const track = useRef<HTMLDivElement>(null);
  // Which end is dragged: 'either' while both knobs are on one year and the pointer hasn't gone one way yet.
  const drag = useRef<{ which: 'from' | 'to' | 'both' | 'either'; f0: number; a0: number; b0: number } | null>(null);
  const [live, setLive] = useState<{ a: number; b: number } | null>(null);
  const atX = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, ((x - r.left) / r.width) * (n - 1)));
  };
  const pick = (a: number, b: number) => {
    if (a !== from || b !== to) onChange(a, b);
  };
  const start = (e: React.PointerEvent, which: 'from' | 'to' | 'both') => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).closest('.yr')!.setPointerCapture(e.pointerId);
    drag.current = { which: which !== 'both' && from === to ? 'either' : which, f0: atX(e.clientX), a0: from, b0: to };
    (e.currentTarget as HTMLElement).focus?.();
  };
  // A press on the timeline away from the knobs: the nearer knob goes to that year (gliding there), and keeps on
  // following if the press turns into a drag.
  const onTrack = (e: React.PointerEvent) => {
    const i = Math.round(atX(e.clientX));
    const which = i <= from || (i < to && i - from < to - i) ? 'from' : 'to';
    const [a, b] = fitRange(which === 'from' ? i : from, which === 'to' ? i : to, which, n, max);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { which, f0: atX(e.clientX), a0: a, b0: b };
    pick(a, b);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const f = atX(e.clientX);
    if (d.which === 'either') {
      if (Math.abs(f - d.f0) < 0.08) return;
      d.which = f < d.f0 ? 'from' : 'to'; // one knob on another: left widens back, right widens on
    }
    if (d.which === 'both') {
      const span = d.b0 - d.a0;
      const a = Math.min(n - 1 - span, Math.max(0, d.a0 + f - d.f0));
      setLive({ a, b: a + span });
      const ra = Math.round(a);
      pick(ra, ra + span);
    } else {
      const [a, b] = fitRange(d.which === 'from' ? f : d.a0, d.which === 'to' ? f : d.b0, d.which, n, max);
      setLive({ a, b });
      pick(...fitRange(Math.round(a), Math.round(b), d.which, n, max));
    }
  };
  const onUp = () => {
    drag.current = null;
    setLive(null); // and the knobs settle onto their years
  };
  const onKey = (e: React.KeyboardEvent, which: 'from' | 'to') => {
    const at = which === 'from' ? from : to;
    const to2 = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? at - 1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? at + 1
      : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (to2 === null) return;
    e.preventDefault();
    pick(...fitRange(which === 'from' ? to2 : from, which === 'to' ? to2 : to, which, n, max));
  };
  const a = live?.a ?? from, b = live?.b ?? to;
  const pct = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 50);
  const every = Math.ceil(n / 9); // room for nine years' labels
  const knob = (which: 'from' | 'to', i: number, at: number) => (
    <div className="yr-knob" style={{ left: `${pct(at)}%` }} role="slider" tabIndex={0} aria-label={which === 'from' ? 'First year' : 'Last year'}
      aria-valuemin={Number(years[0])} aria-valuemax={Number(years[n - 1])} aria-valuenow={Number(years[i])} data-testid={`share-${which}`}
      onPointerDown={(e) => start(e, which)} onKeyDown={(e) => onKey(e, which)} />
  );
  return (
    <div className="share-years-box">
      <div className="share-years-head">
        <span>Years</span>
        <span className="share-years-span" data-testid="share-years">{from === to ? years[from] : `${years[from]} – ${years[to]}`}</span>
      </div>
      <div className={`yr ${live ? 'dragging' : ''}`} onPointerDown={onTrack} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="yr-track" ref={track}>
          {years.map((y, i) => <span key={y} className={`yr-dot ${i >= from && i <= to ? 'in' : ''}`} style={{ left: `${pct(i)}%` }} />)}
          <div className="yr-fill" style={{ left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%` }} onPointerDown={(e) => start(e, 'both')} />
          {knob('from', from, a)}
          {knob('to', to, b)}
        </div>
        <div className="yr-labels">
          {years.map((y, i) => ((n - 1 - i) % every === 0 || i === from || i === to) && (
            <span key={y} className={`yr-label ${i === from || i === to ? 'end' : i > from && i < to ? 'in' : ''}`} style={{ left: `${pct(i)}%` }}>{y}</span>
          ))}
        </div>
      </div>
      {foot && <div className="share-years-foot">{foot}</div>}
    </div>
  );
}

// Homecoming's icon (data/appIcon.png, drawn in CSS) and "Made with Homecoming": the foot of every picture.
export function MadeWith() {
  return (
    <div className="pic-made">
      <span className="pic-icon"><Glyph name="house" size={10} strokeWidth={2.4} /></span>
      Made with Homecoming
    </div>
  );
}
