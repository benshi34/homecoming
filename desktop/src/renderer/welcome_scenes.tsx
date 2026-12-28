// The welcome page's first two demos (welcome.tsx), drawn large and played as one picture: a request page for each service,
// pressed one after another; a night's wait; then their downloads flying into the house, and what's in them circling it. Everything
// moves by transform and opacity, from where it was, and with Reduce Motion each demo is its last picture.

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { BY_ID } from '../shared/catalog.ts';
import { waitRange } from '../shared/format.ts';
import { AppIcon } from './access.tsx';
import { Num } from './explore.tsx';
import { Glyph, SourceIcon } from './icons.tsx';
import { Checkmark, reducedMotion } from './ui.tsx';

// cont: the demo before it played to its end, so this one starts from its last picture. leaving: another has taken its place.
export type SceneProps = { cont?: boolean; leaving?: boolean };

// A demo's clock, which ticks only at the moments something happens: whether that moment has come. All have with Reduce Motion.
function useMoments(moments: number[]): (ms: number) => boolean {
  const [now, setNow] = useState(() => (reducedMotion() ? Infinity : -1));
  useEffect(() => {
    if (reducedMotion()) return;
    const timers = [...new Set(moments)].map((ms) => setTimeout(() => setNow((n) => Math.max(n, ms)), ms));
    return () => timers.forEach(clearTimeout);
  }, []);
  return (ms) => now >= ms;
}

// From the middle of the stage: across, down, and how large.
const at = (x: number, y: number, s = 1, more: CSSProperties = {}): CSSProperties => ({ translate: `${x}px`, transform: `translateY(${y}px) scale(${s})`, ...more });

// The pointer: it moves on a slight curve, dips as it presses, and leaves a ring where it did (press: how many so far).
export function Pointer({ x, y, down, press, away }: { x: number; y: number; down?: boolean; press?: number; away?: boolean }) {
  return (
    <span className={`demo-pointer ${down ? 'down' : ''} ${away ? 'away' : ''}`} style={{ translate: `${x}px`, transform: `translateY(${y}px)` }} aria-hidden>
      {!!press && <i className="demo-press" key={press} />}
      <svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 3.5 18.5 12l-6.2 1.3 3.6 6.6-2.4 1.3-3.6-6.6L5 19z" fill="#000" stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" /></svg>
    </span>
  );
}

const SERVICES = [
  { id: 'google_takeout', name: 'Google', site: 'takeout.google.com' },
  { id: 'instagram', name: 'Instagram', site: 'accountscenter.instagram.com' },
  { id: 'spotify', name: 'Spotify', site: 'spotify.com' },
];
const APART = 190, ROW = -26; // the three in a row: how far apart, how high

// ---------------------------------------------------------------- 1. request your data

const AIM = 700, PRESS = [1650, 3050, 4250], AWAY = [2300, 3650, 4850], WAIT = 5500, READY = [7000, 7350, 7700];
export const ASK_FOR_MS = 9200;

export function AskFor({ leaving }: SceneProps) {
  const on = useMoments([80, AIM, WAIT, ...PRESS, ...PRESS.map((t) => t + 190), ...AWAY, ...AWAY.map((t) => t + 380), ...READY]);
  const gone = AWAY.filter(on).length, pressed = PRESS.filter(on).length;
  const down = PRESS.some((t) => on(t) && !on(t + 190));
  // Over the button, off it as the page goes, and back for the next one.
  const over = gone < 3 && (gone === 0 || on(AWAY[gone - 1] + 380));
  const [px, py] = !on(AIM) ? [250, 190] : over ? [38, 45] : gone < 3 ? [104, 92] : [230, 200];
  return (
    <div className={`scene scene-ask ${on(80) ? 'dealt' : ''} ${on(WAIT) ? 'waits' : ''}`}>
      <div className="scene-night" aria-hidden><i className="moon" />{STARS.map(([x, y], i) => <i key={i} style={{ left: `${17 + x * 0.66}%`, top: `${17 + y * 0.66}%`, animationDelay: `${i * -0.37}s` }} />)}</div>
      {SERVICES.map((s, i) => <span key={s.id} className="scene-slot" style={at((i - 1) * 84, 161)} />)}
      {SERVICES.map((s, i) => {
        const away = on(AWAY[i]), deep = Math.max(0, i - gone), asked = on(PRESS[i] + 120), wait = on(WAIT), ready = on(READY[i]);
        const small = 1 - deep * 0.07, y = -40 - deep * 26;
        return (
          <div key={s.id} style={{ '--i': i } as CSSProperties} data-testid="demo-service" data-state={ready ? 'ready' : asked ? 'asked' : 'to-ask'}>
            <div className={`ask-card ${away ? 'away' : ''} ${deep ? 'behind' : ''}`} style={at(away ? (i - 1) * 84 : 0, away ? 161 : y, away ? 0.1 : small, { zIndex: away ? 19 : 10 - i })}>
              <div className="ask-bar"><span className="fw-lights"><i /><i /><i /></span><em><Glyph name="lock" size={9} strokeWidth={2.6} />{s.site}</em></div>
              <b>Your {s.name} data</b>
              <span className={`ask-button ${asked ? 'asked' : ''} ${down && pressed === i + 1 ? 'down' : ''}`}>
                <span>Request a Copy</span><span><Checkmark size={17} color="rgba(255, 255, 255, 0.28)" />Requested</span>
              </span>
            </div>
            <div className={`scene-app ${away ? '' : 'on-card'} ${ready ? 'ready' : ''}`} style={{ ...(wait ? at((i - 1) * APART, ROW) : away ? at((i - 1) * 84, 161, 0.48) : at(0, y - 34 * small, 0.74 * small)), zIndex: away ? 20 : 10 - i }}>
              <svg className="scene-ring" viewBox="0 0 124 124" style={{ '--for': `${READY[i] - WAIT - 350}ms` } as CSSProperties} aria-hidden>
                <path d={RING} /><path className="fill" d={RING} pathLength={100} /></svg>
              <SourceIcon id={s.id} size={96} />
              <span className="scene-tick"><Checkmark size={32} /></span>
              <span className="scene-name"><b>{s.name}</b><span className="scene-swap"><i>{sentence(waitRange(BY_ID[s.id].waitHours!))}</i><i>Ready</i></span></span>
            </div>
          </div>
        );
      })}
      {!leaving && !reducedMotion() && <Pointer x={px} y={py} down={down} press={pressed} away={!on(AIM) || gone === 3} />}
    </div>
  );
}
const sentence = (t: string) => t[0].toUpperCase() + t.slice(1);
// Once round a service's icon, from the middle of its top.
const RING = 'M62 4H88A32 32 0 0 1 120 36V88A32 32 0 0 1 88 120H36A32 32 0 0 1 4 88V36A32 32 0 0 1 36 4Z';
const STARS = [[8, 22], [17, 58], [24, 14], [33, 34], [42, 12], [56, 24], [64, 10], [73, 40], [81, 18], [90, 52], [95, 26], [12, 82], [87, 80]];

// ---------------------------------------------------------------- 2. bring it home

const PAPER = 260, HOUSE = 420, FLY = [1350, 2500, 3500], TAKES = 760, REST = 5000, EACH = 130;
export const BRING_HOME_MS = 9400;
// What's in each download, then what's on this Mac and the iPhone: how many records, and which of the two rings it circles in.
const HOLDS: { id: string; from: number; n: number; ring: 0 | 1 }[] = [
  { id: 'found:gmail', from: 0, n: 31904, ring: 0 }, { id: 'found:youtube', from: 0, n: 21406, ring: 1 }, { id: 'maps_timeline', from: 0, n: 9871, ring: 1 }, { id: 'google_takeout', from: 0, n: 26843, ring: 0 },
  { id: 'instagram', from: 1, n: 6112, ring: 0 }, { id: 'spotify', from: 2, n: 22480, ring: 0 },
  { id: 'imessage', from: 3, n: 48210, ring: 0 }, { id: 'photos', from: 3, n: 12377, ring: 1 }, { id: 'apple_health', from: 3, n: 164020, ring: 1 }, { id: 'calls', from: 3, n: 1904, ring: 1 },
  { id: 'browser_history', from: 3, n: 38116, ring: 1 }, { id: 'apple_notes', from: 3, n: 412, ring: 1 }, { id: 'calendar', from: 3, n: 1288, ring: 1 }, { id: 'whatsapp_chats', from: 3, n: 7345, ring: 0 }, { id: 'contacts', from: 3, n: 316, ring: 0 },
];
const born = (h: (typeof HOLDS)[number]) => (h.from < 3 ? FLY[h.from] + TAKES + HOLDS.filter((x) => x.from === h.from).indexOf(h) * 70 : REST + HOLDS.filter((x) => x.from === 3).indexOf(h) * EACH);
const HOME_Y = -16;

export function BringHome({ cont, leaving }: SceneProps) {
  const on = useMoments([PAPER, HOUSE, REST, ...FLY, ...FLY.map((t) => t + TAKES), ...HOLDS.map(born)]);
  const home = useRef<HTMLSpanElement>(null);
  const landed = FLY.filter((t) => on(t + TAKES)).length;
  // The house takes each one in.
  useEffect(() => {
    if (landed && !reducedMotion()) home.current?.animate([{ scale: 1 }, { scale: 1.13, offset: 0.3 }, { scale: 0.98, offset: 0.65 }, { scale: 1 }], { duration: 620, easing: 'ease-out' });
  }, [landed]);
  return (
    <div className={`scene scene-home ${cont ? 'cont' : ''} ${leaving ? 'opens' : ''}`}>
      <Circling leaving={leaving} />
      <div className="home-house" style={at(0, HOME_Y, on(HOUSE) ? 1 : 0.2, { opacity: on(HOUSE) ? 1 : 0 })}>
        {landed > 0 && <i className="home-wave" key={landed} />}
        <span ref={home}><AppIcon size={116} /></span>
      </div>
      {SERVICES.map((s, i) => {
        const flies = on(FLY[i]), paper = on(PAPER);
        return (
          <div key={s.id} className={`scene-file ${flies ? 'flies' : ''} ${paper ? 'paper' : ''}`}
            style={{ '--i': i, ...(flies ? at(0, HOME_Y, 0.12) : paper ? at((i - 1) * 208, i === 1 ? -140 : -108, 0.88) : at((i - 1) * APART, ROW)), ...(flies ? { opacity: 0 } : {}) } as CSSProperties}>
            <span className="file-sheet"><i /><em>.zip</em></span>
            <SourceIcon id={s.id} size={96} />
            <span className="scene-tick"><Checkmark size={32} /></span>
            <span className="scene-name"><b>{s.name}</b><span className="scene-swap"><i /><i>Ready</i></span></span>
          </div>
        );
      })}
      <div className={`home-count ${landed ? 'on' : ''}`} data-testid="demo-count"><b><Num value={HOLDS.filter((h) => on(born(h))).reduce((n, h) => n + h.n, 0)} /></b><span>records in your library</span></div>
    </div>
  );
}

// Your apps circling the house on two tilted rings (each next one of a download across the ring from the last): larger and in front of it as they come round, smaller and behind it going
// away. Each springs out of the house once its download is in, or comes from the side it was on this Mac or iPhone.
const RINGS = [{ rx: 190, ry: 48, turn: 0.3 }, { rx: 358, ry: 110, turn: 0.2 }];
const spring = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-6.2 * t) * Math.cos(7.4 * t));
const glide = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;
function place(h: (typeof HOLDS)[number], ms: number, out: number) {
  const mates = HOLDS.filter((x) => x.ring === h.ring), k = mates.indexOf(h), r = RINGS[h.ring];
  const a = (((k * 3) % mates.length) / mates.length) * Math.PI * 2 + h.ring * 0.35 + r.turn * (Math.min(ms, 60_000) / 1000);
  const near = (Math.sin(a) + 1) / 2, wide = 1 + out * 1.7;
  const here = [r.rx * Math.cos(a) * wide, HOME_Y + r.ry * Math.sin(a) * wide], size = 0.62 + 0.42 * near;
  const age = ms - born(h), e = h.from < 3 ? spring(age / 1100) : glide(age / 1300);
  const start = h.from < 3 ? [0, HOME_Y] : [k % 2 ? 640 : -640, 60 - k * 22];
  return {
    transform: `translate(${start[0] + (here[0] - start[0]) * e}px, ${start[1] + (here[1] - start[1]) * e}px) scale(${size * (h.from < 3 ? 0.2 + 0.8 * Math.min(1, e) : 1) * (1 + out)})`,
    opacity: age <= 0 ? 0 : (0.76 + 0.24 * near) * Math.min(1, age / 160) * (1 - out),
    zIndex: near > 0.5 ? 20 + Math.round(near * 10) : Math.round(near * 10),
  };
}
function Circling({ leaving }: { leaving?: boolean }) {
  const all = useRef<HTMLDivElement>(null);
  const left = useRef(0);
  if (leaving && !left.current) left.current = performance.now();
  useEffect(() => {
    const put = (ms: number, out: number) => all.current?.querySelectorAll<HTMLElement>(':scope > span').forEach((el, i) => Object.assign(el.style, place(HOLDS[i], ms, out)));
    if (reducedMotion()) return put(30_000, 0);
    const t0 = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      put(now - t0, left.current ? Math.min(1, Math.max(0, now - left.current) / 620) ** 2 : 0);
      raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, []);
  return <div className="home-round" ref={all} aria-hidden>{HOLDS.map((h): ReactNode => <span key={h.id} style={{ opacity: 0 }}><SourceIcon id={h.id} size={46} /></span>)}</div>;
}
