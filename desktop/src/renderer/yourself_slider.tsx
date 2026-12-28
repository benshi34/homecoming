// Query a Past You's "which you": a row of pictures of you, one for now and one for each December 15 back, that works as a
// slider. Drag along it (the pictures swell under the pointer and settle on the nearest), click one, or use the arrow
// keys. A picture is a photo your named face is in from the months up to that day (yourself.py portraits); with none,
// the year stands in. Under the pointer the pictures light up and lift, and a large one of the picture it's on glides
// along beneath the row, so a face can be seen without picking it. Clicking the one that's selected offers the others.
//
// The motion is a few numbers on springs: where the slider is, where the pointer is along the row, where the large
// picture is, and how much it's showing. Each frame writes how near every picture is to the slider (--k) and to the
// pointer (--h), 0 to 1, and where the large picture is, straight onto the elements, so nothing is drawn again by React
// while it moves.

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NOW, versionLabel, versionMark, versionShort, type YPortrait } from '../shared/yourself.ts';
import { Glyph } from './icons.tsx';
import { reducedMotion } from './ui.tsx';

const SLOT = 62; // a picture's place along the row, in points
const PEEK = 212; // the large picture's card, in points wide (its picture is 196: yourself.py PICTURE is twice that)
const EDGE = 10; // the card keeps this far inside the page at either end
// The springs. The slider, let go, comes to rest in about a third of a second with the faintest overshoot; held, it's
// stiffer and doesn't overshoot at all, so it stays under the pointer rather than trailing it. The light under the
// pointer keeps right up with it; the card glides after it from picture to picture; and it shows and goes without a
// bounce.
const REST = { stiff: 250, damp: 27 };
const HELD = { stiff: 1100, damp: 66 };
const LENS = { stiff: 900, damp: 60 };
const GLIDE = { stiff: 340, damp: 33 };
const SHOW = { stiff: 360, damp: 38 };
const REACH = 1.6; // how many pictures either side of the pointer feel it
const SLOP = 4; // a press that moves less than this is a click, not a drag

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
type Spring = { x: number; to: number; v: number };
const spring = (x: number): Spring => ({ x, to: x, v: 0 });
const step = (s: Spring, k: { stiff: number; damp: number }, h: number) => {
  s.v += (-k.stiff * (s.x - s.to) - k.damp * s.v) * h;
  s.x += s.v * h;
};
const still = (s: Spring) => Math.abs(s.x - s.to) < 0.0015 && Math.abs(s.v) < 0.02;
const rest = (s: Spring) => {
  s.x = s.to;
  s.v = 0;
};

// A picture of one you: the photo; while it's still being found or made, a light passing over where it will be; with
// none, the year ('21), or a person for you now.
export function Portrait({ version, src, loading }: { version: string; src?: string; loading?: boolean }) {
  if (src) return <img src={src} alt="" draggable={false} />;
  if (loading) return <span className="y-wait" />;
  const mark = versionMark(version);
  return mark ? <span className="y-mark" data-mark={mark} /> : <Glyph name="person" size={20} />;
}

export function YouSlider({ versions, version, disabled, picture, loading, candidates, thumb, onPick, onChoose, onOpen, note, lead }: {
  versions: string[]; // newest first, as the app keeps them: drawn oldest first, now at the right
  version: string;
  disabled?: boolean;
  picture: (v: string) => string | undefined; // the photo shown for a you
  loading: (v: string) => boolean; // its photo is still being found or made
  candidates: (v: string) => YPortrait[]; // the photos to pick from, the one shown first
  thumb: (rowid: number) => string | undefined;
  onPick: (v: string) => void;
  onChoose: (v: string, p: YPortrait) => void;
  onOpen: (v: string) => void; // the chooser is opening: its pictures are wanted
  note?: ReactNode; // under the label: with no photo of you, how to get one
  lead?: string; // a word before the faces, as Messages has To: before whom a message goes to
}) {
  const order = [...versions].reverse();
  const at = Math.max(0, order.indexOf(version));
  const last = order.length - 1;
  const root = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  // pos: the slider. lens: the pointer along the row. glide: the card, under the picture the pointer is on. shown: how
  // much the card and the light are showing (0: the pointer isn't over the row).
  const motion = useRef({ pos: spring(at), lens: spring(at), glide: spring(at), shown: spring(0), frame: 0, time: 0, held: false });
  const [near, setNear] = useState(at); // the you the slider is nearest: named under it as it moves
  const [peek, setPeek] = useState<number | null>(null); // the you under the pointer: shown large
  const [choosing, setChoosing] = useState(false);
  const nearRef = useRef(near);

  // What each picture is near, written onto it; the card put where it's got to; and the row scrolled to keep the slider
  // in view. Where things are is read before anything is written, so a frame lays the page out once.
  const paint = () => {
    const m = motion.current;
    const stops = row.current?.children;
    if (!stops) return;
    const box = scroller.current;
    const c = card.current;
    const shown = clamp(m.shown.x, 0, 1);
    const showing = !!c && shown >= 0.004;
    let rowLeft = 0;
    let width = 0;
    if (showing && root.current && row.current) {
      const outer = root.current.getBoundingClientRect();
      rowLeft = row.current.getBoundingClientRect().left - outer.left;
      width = outer.width;
    }
    if (box && box.scrollWidth > box.clientWidth) {
      const x = m.pos.x * SLOT;
      const was = box.scrollLeft;
      let to = was;
      if (x < was + SLOT) to = x - SLOT;
      else if (x > was + box.clientWidth - 2 * SLOT) to = x - box.clientWidth + 2 * SLOT;
      to = clamp(to, 0, box.scrollWidth - box.clientWidth);
      if (to !== was) {
        box.scrollLeft = to;
        rowLeft -= to - was;
      }
    }
    for (let i = 0; i < stops.length; i++) {
      const d = Math.abs(i - m.pos.x);
      const k = d >= 1 ? 0 : 1 - d * d * (3 - 2 * d); // eased, so a picture gathers and lets go of its size gently
      const far = Math.min(1, Math.abs(i - m.lens.x) / REACH);
      const h = shown * (0.5 + 0.5 * Math.cos(Math.PI * far)); // a soft hump under the pointer, as in the Dock
      const s = (stops[i] as HTMLElement).style;
      s.setProperty('--k', k.toFixed(4));
      s.setProperty('--h', h.toFixed(4));
    }
    if (c) {
      if (!showing) {
        c.style.visibility = 'hidden';
        c.style.opacity = '0';
      } else {
        // Under the picture it's of, and kept inside the page at either end.
        const x = clamp(rowLeft + m.glide.x * SLOT + SLOT / 2, PEEK / 2 + EDGE, Math.max(PEEK / 2 + EDGE, width - PEEK / 2 - EDGE));
        c.style.visibility = 'visible';
        c.style.opacity = Math.min(1, shown * 1.25).toFixed(3);
        c.style.transform = `translate3d(${(x - PEEK / 2).toFixed(2)}px, ${((1 - shown) * -12).toFixed(2)}px, 0) scale(${(0.88 + 0.12 * shown).toFixed(4)})`;
      }
    }
    const n = clamp(Math.round(m.pos.x), 0, last);
    if (n !== nearRef.current) {
      nearRef.current = n;
      setNear(n);
    }
  };

  const springs = () => [motion.current.pos, motion.current.lens, motion.current.glide, motion.current.shown];
  const tick = (now: number) => {
    const m = motion.current;
    const dt = Math.min(0.032, (now - m.time) / 1000 || 0.016);
    m.time = now;
    // Four smaller steps a frame: the springs stay steady when a frame runs long.
    for (let i = 0; i < 4; i++) {
      step(m.pos, m.held ? HELD : REST, dt / 4);
      step(m.lens, LENS, dt / 4);
      step(m.glide, GLIDE, dt / 4);
      step(m.shown, SHOW, dt / 4);
    }
    if (!m.held && springs().every(still)) {
      springs().forEach(rest);
      m.frame = 0;
      paint();
      return;
    }
    paint();
    m.frame = requestAnimationFrame(tick);
  };

  // Set going, toward wherever the numbers are now headed. With motion reduced, they're simply there.
  const run = () => {
    const m = motion.current;
    if (reducedMotion()) {
      cancelAnimationFrame(m.frame);
      m.frame = 0;
      springs().forEach(rest);
      return paint();
    }
    if (!m.frame) {
      m.time = performance.now();
      m.frame = requestAnimationFrame(tick);
    }
  };
  const go = (target: number) => {
    motion.current.pos.to = target;
    run();
  };

  // Where it is when it's first drawn, and again when the yous change (the list arrives after the page does).
  useLayoutEffect(() => {
    const m = motion.current;
    if (!m.held) Object.assign(m.pos, spring(at));
    nearRef.current = at;
    setNear(at);
    paint();
  }, [order.length]);
  // Picked some other way (the keyboard, coming back to the page): it goes there.
  useEffect(() => {
    if (!motion.current.held) go(at);
  }, [at]);
  useEffect(() => () => cancelAnimationFrame(motion.current.frame), []);

  const settle = (i: number) => {
    const n = clamp(i, 0, last);
    go(n);
    if (order[n] !== version) onPick(order[n]);
  };

  // Where along the row a pointer is, as a place between the first you and the last: a little past either end is
  // allowed, and pulls back.
  const placeOf = (clientX: number) => {
    const r = row.current!.getBoundingClientRect();
    const x = (clientX - r.left - SLOT / 2) / SLOT;
    return x < 0 ? x * 0.3 : x > last ? last + (x - last) * 0.3 : x;
  };

  // The pointer is over the row (or has gone): the pictures under it light up, and the one it's on is shown large.
  const light = (clientX: number | null) => {
    const m = motion.current;
    if (clientX === null || disabled || choosing) {
      m.shown.to = 0;
      setPeek(null);
      return run();
    }
    const x = placeOf(clientX);
    const on = clamp(Math.round(x), 0, last);
    // Arriving: the light and the card start where the pointer is, rather than sliding over from where they last were.
    if (m.shown.x < 0.02 && m.shown.to === 0) {
      Object.assign(m.lens, spring(x));
      Object.assign(m.glide, spring(on));
    }
    m.lens.to = x;
    m.glide.to = on;
    m.shown.to = 1;
    setPeek(on);
    run();
  };

  const press = useRef<{ x: number; moved: boolean; on: number } | null>(null);
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { x: e.clientX, moved: false, on: clamp(Math.round(placeOf(e.clientX)), 0, last) };
    setChoosing(false);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (e.pointerType === 'mouse' || p) light(e.clientX);
    if (!p) return;
    if (!p.moved && Math.abs(e.clientX - p.x) < SLOP) return;
    p.moved = true;
    motion.current.held = true;
    go(placeOf(e.clientX));
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    motion.current.held = false;
    if (e.pointerType !== 'mouse') light(null); // a finger lifted isn't hovering
    if (p.moved) return settle(Math.round(clamp(placeOf(e.clientX), 0, last)));
    // A click on the you that's selected offers its other photos; on another, goes to it.
    if (p.on === at && candidates(order[at]).length > 1) {
      onOpen(order[at]);
      light(null);
      return setChoosing(true);
    }
    settle(p.on);
  };
  const key = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if ((e.key === 'Enter' || e.key === ' ') && candidates(version).length > 1) { // as a click on it does
      e.preventDefault();
      onOpen(version);
      byKey.current = true;
      return setChoosing(true);
    }
    const to = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? at - 1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? at + 1
      : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (to === null) return;
    e.preventDefault();
    setChoosing(false);
    settle(to);
  };
  // A reply being written, or the chooser open: nothing is lit, and no large picture.
  useEffect(() => {
    if (disabled || choosing) light(null);
  }, [disabled, choosing]);

  // The chooser closes on a click anywhere else, and with Esc, wherever in it you are.
  const sheet = useRef<HTMLDivElement>(null);
  const byKey = useRef(false); // opened from the keyboard: it goes to the photos, and back to the yous after
  useEffect(() => {
    if (!choosing) return;
    const from = byKey.current ? (document.activeElement as HTMLElement | null) : null;
    byKey.current = false;
    if (from) sheet.current?.querySelector('button')?.focus();
    const away = (e: PointerEvent) => !sheet.current?.contains(e.target as Node) && setChoosing(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setChoosing(false);
    const t = setTimeout(() => window.addEventListener('pointerdown', away), 0);
    window.addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key);
      from?.focus();
    };
  }, [choosing]);

  const named = order[clamp(near, 0, last)] ?? NOW;
  const offered = candidates(version);
  // The you last under the pointer stays in the card while it goes, rather than emptying first.
  const lastPeek = useRef<string | null>(null);
  if (peek !== null && order[peek]) lastPeek.current = order[peek];
  const large = lastPeek.current && order.includes(lastPeek.current) ? lastPeek.current : null;
  const hint = (v: string) => (v !== version ? 'Click to text this you' : candidates(v).length > 1 ? 'Click to choose another photo' : 'Answering now');
  return (
    <div className={`y-you no-drag ${disabled ? 'disabled' : ''}`} ref={root}>
      <div className="y-you-lead-wrap">
      {lead && <span className="y-you-lead" data-testid="yourself-replying">{lead}</span>}
      <div className="y-you-scroll" ref={scroller}>
        <div className="y-you-track" style={{ width: order.length * SLOT }} role="slider" tabIndex={disabled ? -1 : 0} aria-label="Which you answers"
          aria-valuemin={0} aria-valuemax={last} aria-valuenow={at} aria-valuetext={versionLabel(version)} aria-disabled={disabled || undefined}
          data-testid="yourself-version" data-version={version} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onPointerLeave={() => !press.current && light(null)} onKeyDown={key}>
          <div className="y-you-line" />
          <div className="y-you-row" ref={row}>
            {order.map((v) => (
              // Named by aria-label, not title: a tooltip would sit on top of the large picture.
              <div key={v} className={`y-stop ${v === version ? 'on' : ''}`} data-testid="yourself-you" data-version={v}
                data-picture={picture(v) ? 'photo' : loading(v) ? 'loading' : 'none'} aria-label={versionLabel(v)}>
                <div className="y-face"><Portrait version={v} src={picture(v)} loading={loading(v)} /></div>
                <div className="y-year">{versionShort(v)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      </div>
      <div className="y-you-label" key={named} data-testid="yourself-you-label">{versionLabel(named)}</div>
      {note}
      <div className="y-peek" ref={card} style={{ visibility: 'hidden', opacity: 0 }} aria-hidden data-testid="yourself-peek" data-version={peek !== null ? order[peek] : undefined}>
        {large && (
          <>
            {/* Every you's large picture, one on top of another: the one under the pointer fades in over the last, so
                moving along the row never shows an empty card. */}
            <div className="y-peek-picture">
              {order.map((v) => {
                const src = picture(v);
                const state = src ? 'photo' : loading(v) ? 'loading' : 'none';
                return (
                  <div key={v} className={`y-peek-layer ${v === large ? 'on' : ''}`} data-version={v} data-picture={state}>
                    <Portrait version={v} src={src} loading={loading(v)} />
                    {state === 'none' && <div className="y-peek-none">No photo</div>}
                  </div>
                );
              })}
            </div>
            <div className="y-peek-name" data-testid="yourself-peek-name">{versionLabel(large)}</div>
            <div className="y-peek-hint">{hint(large)}</div>
          </>
        )}
      </div>
      {choosing && offered.length > 1 && (
        <div className="y-choose" ref={sheet} data-testid="yourself-photos" role="group" aria-label="Choose a photo">
          <div className="y-choose-title">{version === NOW ? 'Recent photos of you' : `Photos of you up to ${versionLabel(version).replace(/^You on /, '')}`}</div>
          <div className="y-choose-grid" style={{ gridTemplateColumns: `repeat(${Math.min(offered.length, 6)}, 54px)` }}>
            {offered.map((p, i) => (
              <button key={p.id} className={`y-choice ${i === 0 ? 'on' : ''}`} data-testid="yourself-photo" aria-pressed={i === 0} title={i === 0 ? 'Shown now' : 'Use this photo'} aria-label={`Photo ${i + 1} of ${offered.length}${i ? '' : ', shown now'}`}
                style={{ animationDelay: `${i * 24}ms` }}
                onClick={() => {
                  setChoosing(false);
                  if (i) onChoose(version, p);
                }}>
                {thumb(p.rowid) ? <img src={thumb(p.rowid)} alt="" draggable={false} /> : <span className="y-wait" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
