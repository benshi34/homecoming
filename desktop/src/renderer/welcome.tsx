// The Setup Assistant's first page: what Homecoming is for, by itself; then, with Next, those words move up and its three
// steps come in under them (request your data, bring it home, explore it), each played on made-up data, one opening out of the
// one before: request pages pressed one by one, their downloads flying into the house (welcome_scenes.tsx), and the house
// opening into the real Explore page, browsed by a pointer (examples.ts has the data), then a real Ask answer. The tour moves
// on by itself until you pick a step or take over the window; with Reduce Motion it doesn't, and each step shows its finished
// state.

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AskTurn } from '../shared/ask.ts';
import { AppIcon } from './access.tsx';
import { Turn } from './ask.tsx';
import { EmbedSourceContext } from './embeds.tsx';
import { EXAMPLES, exampleEmbed } from './examples.ts';
import { ExplorePage, Segmented } from './explore.tsx';
import { Glyph } from './icons.tsx';
import { reducedMotion } from './ui.tsx';
import { ASK_FOR_MS, AskFor, BRING_HOME_MS, BringHome, Pointer, type SceneProps } from './welcome_scenes.tsx';

type Demo = (p: SceneProps & { stop: () => void }) => ReactNode;

export function Welcome({ tour }: { tour: boolean }) {
  return (
    <div className={`welcome ${tour ? '' : 'first'}`} data-testid="welcome">
      <div className="hero">
        <AppIcon size={tour ? 58 : 104} />
        <h1>Welcome to Homecoming</h1>
        <div className="welcome-tagline">Bring your data home.</div>
        <p className="welcome-mission">Homecoming helps you collect your digital footprint into one place to explore.</p>
      </div>
      {tour && <Tour />}
    </div>
  );
}

// What was here before `now`, while it leaves (ms): the next one comes in over it.
function useLeaving<T>(now: T, ms: number): T | null {
  const [was, setWas] = useState<{ now: T; left: T | null }>({ now, left: null });
  if (was.now !== now) setWas({ now, left: reducedMotion() ? null : was.now });
  useEffect(() => {
    if (was.left === null) return;
    const t = setTimeout(() => setWas((w) => ({ ...w, left: null })), ms);
    return () => clearTimeout(t);
  }, [was]);
  return was.left;
}

// A demo being played: which, and whether the one before it played to its end.
type Playing = { step: number; cont: boolean; n: number };

function Tour() {
  const [now, setNow] = useState<Playing>({ step: 0, cont: false, n: 0 });
  const left = useLeaving(now, 900);
  const [auto, setAuto] = useState(() => !reducedMotion());
  const steps = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const to = (step: number, cont: boolean) => setNow((p) => (p.step === step ? p : { step, cont, n: p.n + 1 }));
  useEffect(() => {
    if (!auto) return;
    const t = setTimeout(() => to((now.step + 1) % STEPS.length, true), STEPS[now.step].ms);
    return () => clearTimeout(t);
  }, [now, auto]);
  // The pill behind the step it's on slides to the next.
  useLayoutEffect(() => {
    const el = steps.current?.querySelector<HTMLElement>('[aria-selected=true]');
    if (el) setPill({ x: el.offsetLeft, w: el.offsetWidth });
  }, [now.step]);
  const stop = () => setAuto(false);
  const pick = (i: number) => {
    stop();
    to(i, false);
  };
  return (
    <>
      <div className="tour">
        <div className="tour-steps" role="tablist" ref={steps}>
          {pill && <span className="tour-pill" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} aria-hidden>
            {auto && <span className="tour-timer"><i key={now.n} style={{ animationDuration: `${STEPS[now.step].ms}ms` }} /></span>}
          </span>}
          {STEPS.map((s, i) => (
            <button key={s.title} className={`tour-step ${i === now.step ? 'on' : ''}`} role="tab" aria-selected={i === now.step} onClick={() => pick(i)} data-testid={`tour-step-${i + 1}`}>
              <span className="n">{i + 1}</span>
              <b>{s.title}</b>
            </button>
          ))}
        </div>
        <div className="tour-stage" data-testid="tour-stage" data-step={now.step + 1}>
          {[left, now].map((p) => p && (
            <div className={`tour-demo ${p !== now ? 'leaving' : ''}`} key={p.n} data-of={p.step + 1} aria-hidden={p !== now || undefined}>{STEPS[p.step].demo({ stop, cont: p.cont, leaving: p !== now })}</div>
          ))}
        </div>
      </div>
      <p className="welcome-foot"><Glyph name="lock" size={12} />Everything is completely local, unless you choose to turn on AI features.</p>
    </>
  );
}

// Milliseconds since the demo appeared (everything at once with Reduce Motion), until `until`.
function useElapsed(until: number): number {
  const [t, setT] = useState(() => (reducedMotion() ? Infinity : 0));
  useEffect(() => {
    if (reducedMotion()) return;
    const t0 = performance.now();
    const id = setInterval(() => {
      const now = performance.now() - t0;
      setT(now);
      if (now > until) clearInterval(id);
    }, 50);
    return () => clearInterval(id);
  }, [until]);
  return t;
}

// ---------------------------------------------------------------- 3. explore it: browse, then ask

const LAST_YEAR = new Date().getFullYear() - 1; // the examples' last whole year, when this person moved to Chicago
const QUESTION = 'Who did I talk to most the year I moved to Chicago?';
const ANSWER = `Mostly **Maya Chen**: [4,212 messages](record:101) in ${LAST_YEAR}, almost twice anyone else. Then Jordan Reyes (2,180) and your [Climbing crew](record:102) group chat (1,544). August was your busiest month, the month you moved.\n\nThe evening Maya found the apartment:\n[[chat:201-206]]\n\nAnd your first weeks there, by the lake:\n[[photos:401,402,403]]`;
// Tokens of the answer as it streams in: a link or bold phrase arrives whole, so no half-written markup shows.
const TOKENS = ANSWER.match(/(\[[^\]]*\]\([^)]*\)|\*\*[^*]+\*\*|\S+)\s*/g) ?? [ANSWER];
const TEXT_AT = 2000, PER_TOKEN = 55;

function turnAt(t: number): { turn: AskTurn; live: boolean } {
  const n = Math.min(TOKENS.length, Math.max(0, Math.floor((t - TEXT_AT) / PER_TOKEN)));
  const live = n < TOKENS.length;
  return { live, turn: { question: QUESTION, provider: 'claude-code', model: 'default', startedAt: '', events: n ? [{ t: 'text', text: TOKENS.slice(0, n).join('') }] : [], answer: live ? '' : ANSWER } };
}

// A window that opens out of the house: Explore first, browsed by the pointer; when that's done (and you haven't taken it
// over), a question for Ask, sliding in beside it.
function ExploreDemo({ stop, leaving }: SceneProps & { stop: () => void }) {
  const [phase, setPhase] = useState<{ id: 'explore' | 'ask' }>({ id: 'explore' });
  const left = useLeaving(phase, 700);
  const pages = [left, phase].filter((p) => !!p);
  return (
    <div className="demo-window">
      <div className="demo-bar">
        <span className="fw-lights" aria-hidden><i /><i /><i /></span>
        <Segmented value={phase.id} onChange={(id) => { stop(); if (id !== phase.id) setPhase({ id }); }} items={[
          { id: 'explore', label: <><Glyph name="sparkle" size={13} />Explore</>, testId: 'demo-explore-tab' }, { id: 'ask', label: <><Glyph name="bubble" size={13} />Ask</>, testId: 'demo-ask-tab' }]} />
      </div>
      <div className="demo-pages">
        {pages.map((p) => (
          <div key={p.id} className={`demo-page on-${p.id} ${p !== phase ? 'leaving' : left ? 'coming' : ''}`}>
            {p.id === 'explore' ? <BrowseDemo stop={stop} still={leaving || p !== phase} onDone={() => setPhase({ id: 'ask' })} /> : <AskDemo />}
          </div>
        ))}
      </div>
    </div>
  );
}

// How long the Ask demo takes to play through (Ask's start page plays it again after a pause: intro.tsx).
export const ASK_DEMO_MS = TEXT_AT + TOKENS.length * PER_TOKEN + 200;

export function AskDemo() {
  const t = useElapsed(ASK_DEMO_MS);
  const { turn, live } = turnAt(t);
  // The answer outgrows the stage once the conversation comes in: follow it down, the way Ask does. Shown finished, with
  // Reduce Motion, it stays at the top, the question in view.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el && !reducedMotion() && el.scrollHeight > el.clientHeight) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [Math.floor(t / 150), live]);
  // Only a picture of one: its citations and photos open nothing, so neither Tab nor a click stops at them. It still scrolls.
  return <div className="demo-ask" ref={box}><div inert><EmbedSourceContext.Provider value={exampleEmbed}><Turn turn={turn} live={live} onRecord={() => {}} /></EmbedSourceContext.Provider></div></div>;
}

// The Explore page at a desktop size, scaled to fit, and a pointer that browses it: the home tiles, then into Core Memories,
// Your People and Journeys and back, then Your Year's story. It comes closer to what it's on, and back out. Clicking in the
// window hands it to you (and then it stays: no Ask after it).
const VIEW_W = 1240;
const TILE = (id: string) => `[data-testid=explore-card-${id}]`;
const BACK = '[data-testid=explore-back]', NEXT = '[data-testid=story-next]';
type Move = [number, 'point' | 'click' | 'scroll' | 'closer', string | number, number?]; // closer: to what, how close (1: all of it)
const BROWSE: Move[] = [
  [1300, 'point', TILE('core')], [2100, 'click', TILE('core')], [3100, 'closer', '[data-testid=core-hero]', 1.16],
  [6000, 'closer', '', 1], [6100, 'point', BACK], [6800, 'click', BACK],
  [7500, 'point', TILE('people')], [8500, 'click', TILE('people')], [9300, 'scroll', 330], [9700, 'closer', '.orbit', 1.3],
  [12_400, 'closer', '', 1], [12_500, 'point', BACK], [13_200, 'click', BACK],
  [13_900, 'point', TILE('journeys')], [14_900, 'click', TILE('journeys')], [15_900, 'closer', '.explore-hero', 1.2],
  [18_400, 'closer', '', 1], [18_500, 'point', BACK], [19_200, 'click', BACK],
  [19_900, 'point', TILE('year')], [20_900, 'click', TILE('year')],
  [22_600, 'point', NEXT], [23_300, 'click', NEXT], [25_300, 'click', NEXT], [27_300, 'click', NEXT],
];
const BROWSE_MS = 29_400; // the last slide's had its moment

function BrowseDemo({ stop, onDone, still }: { stop: () => void; onDone: () => void; still?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const camera = useRef<HTMLDivElement>(null);
  const win = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ s: 0.7, h: 600 });
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const [pointer, setPointer] = useState({ x: 0, y: 0, down: false, press: 0, away: true });
  const [driving, setDriving] = useState(() => !reducedMotion());
  useLayoutEffect(() => {
    const f = frame.current;
    if (!f) return;
    const size = () => {
      const s = f.clientWidth / VIEW_W;
      setFit({ s, h: f.clientHeight / s });
    };
    size();
    setPointer((p) => ({ ...p, x: f.clientWidth * 0.86, y: f.clientHeight + 20 }));
    const ro = new ResizeObserver(size);
    ro.observe(f);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!driving || still) return;
    const timers: number[] = [];
    const q = (sel: string) => win.current?.querySelector<HTMLElement>(sel) ?? null;
    const scroller = () => q('.explore-scroll');
    const fitNow = () => frame.current!.clientWidth / VIEW_W;
    // Where the middle of `el` is in the frame, however close the camera is.
    const spot = (el: HTMLElement) => {
      const r = el.getBoundingClientRect(), o = camera.current!.getBoundingClientRect(), k = o.width / frame.current!.clientWidth;
      return { x: (r.left + r.width / 2 - o.left) / k, y: (r.top + r.height / 2 - o.top) / k };
    };
    // Scrolls `el` into the window's view if it isn't, and says how far that is.
    const reveal = (el: HTMLElement) => {
      const sc = scroller();
      if (!sc?.contains(el)) return 0;
      const r = el.getBoundingClientRect(), box = sc.getBoundingClientRect(), s = box.width / sc.offsetWidth;
      const top = (r.top - box.top) / s, bottom = (r.bottom - box.top) / s, h = box.height / s;
      if (top >= 0 && bottom <= h) return 0;
      const to = Math.min(sc.scrollHeight - sc.clientHeight, Math.max(0, sc.scrollTop + (top < 0 ? top - 24 : bottom - h + 24)));
      sc.scrollTo({ top: to, behavior: 'smooth' });
      return to - sc.scrollTop;
    };
    // To where it will be once that's done: the two move together.
    const aim = (sel: string) => {
      const el = q(sel);
      if (!el) return;
      const to = spot(el);
      to.y -= reveal(el) * fitNow();
      setPointer((p) => ({ ...p, ...to, away: false }));
    };
    const closer = (sel: string, z: number) => {
      const el = sel ? q(sel) : null, f = frame.current;
      if (!f || z === 1 || !el) return setView({ z: 1, x: 0, y: 0 });
      const c = spot(el), clamp = (v: number, size: number) => Math.min(0, Math.max(size * (1 - z), v));
      setView({ z, x: clamp(f.clientWidth / 2 - c.x * z, f.clientWidth), y: clamp(f.clientHeight / 2 - c.y * z, f.clientHeight) });
    };
    // A tile opens out into its page from where it is; back, the page it was on comes in from closer.
    const press = (sel: string) => {
      const el = q(sel), from = el && spot(el);
      setPointer((p) => ({ ...p, down: true, press: p.press + 1 }));
      timers.push(window.setTimeout(() => setPointer((p) => ({ ...p, down: false })), 200));
      timers.push(window.setTimeout(() => {
        const was = q('.explore');
        el?.click();
        if (sel === NEXT || !from) return;
        const t0 = performance.now();
        requestAnimationFrame(function opened() { // once it's there: it's made between frames
          const page = q('.explore'), k = fitNow();
          if (!page) return;
          if (page === was) return void (performance.now() - t0 < 1500 && requestAnimationFrame(opened));
          const o = scroller()!.getBoundingClientRect(), c = camera.current!.getBoundingClientRect();
          page.style.transformOrigin = sel === BACK ? '50% 200px' : `${from.x / k - page.offsetLeft}px ${(from.y - (o.top - c.top)) / k + scroller()!.scrollTop}px`;
          page.animate([{ opacity: 0, transform: sel === BACK ? 'scale(1.08)' : 'scale(0.72)' }, { opacity: 1, offset: 0.45 }, { opacity: 1, transform: 'none' }], { duration: 620, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
        });
      }, 110));
    };
    for (const [when, what, arg, z] of BROWSE) {
      timers.push(window.setTimeout(() => {
        if (what === 'scroll') scroller()?.scrollTo({ top: arg as number, behavior: 'smooth' });
        else if (what === 'point') aim(arg as string);
        else if (what === 'closer') closer(arg as string, z!);
        else press(arg as string);
      }, when));
    }
    timers.push(window.setTimeout(onDone, BROWSE_MS));
    return () => timers.forEach(clearTimeout);
  }, [driving, still]);
  // Your own click (or scroll) inside the window stops the tour: it's yours to browse.
  const takeOver = () => {
    if (!driving) return;
    setDriving(false);
    setView({ z: 1, x: 0, y: 0 });
    stop();
  };
  return (
    <div className="browse-frame" ref={frame} onPointerDownCapture={takeOver} onWheelCapture={takeOver} data-testid="demo-browse" data-driving={driving ? 'yes' : 'no'}>
      <div className="browse-camera" ref={camera} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        <div className="mini-window" ref={win} style={{ width: VIEW_W, height: fit.h, transform: `scale(${fit.s})` }}>
          <ExplorePage example={EXAMPLES} />
        </div>
        {driving && <Pointer {...pointer} />}
      </div>
    </div>
  );
}

const STEPS: { title: string; ms: number; demo: Demo }[] = [
  { title: 'Request your data', ms: ASK_FOR_MS, demo: (p) => <AskFor {...p} /> },
  { title: 'Bring it home', ms: BRING_HOME_MS, demo: (p) => <BringHome {...p} /> },
  { title: 'Explore it', ms: BROWSE_MS + ASK_DEMO_MS + 3500, demo: (p) => <ExploreDemo {...p} /> },
];
