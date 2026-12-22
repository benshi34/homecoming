// Start pages: what a page is for, shown the first time it opens, the way Apple's apps open with a welcome. A short demo
// plays at the top, then the page's name, one line on what it's for, a line for each thing it does, and Continue. The
// demos are made up and the same for everyone: nothing here is read from your library. Each page has a way back here
// (Query a Past You's back button, Ask's See How Ask Works), so the demo can be watched again.

import { type ReactNode, useEffect, useState } from 'react';
import type { Snapshot } from '../shared/types.ts';
import { MODES, NOW, versionLabel, versionShort } from '../shared/yourself.ts';
import { api } from './api.ts';
import { Glyph, GlyphTile } from './icons.tsx';
import { vt } from './parts.tsx';
import { AiMark, Button, reducedMotion } from './ui.tsx';
import { ASK_DEMO_MS, AskDemo } from './welcome.tsx';
import { Portrait } from './yourself_slider.tsx';

export type IntroId = 'yourself' | 'ask' | 'core'; // core: Core Memories' roll-in (explore_core.tsx)

// Gone past with Continue: kept in the settings (Settings.introsSeen), and here too while the window is open, for
// Read-only mode, which keeps no settings.
const seenHere = new Set<string>();
export const introSeen = (snap: Snapshot, id: IntroId) => seenHere.has(id) || !!snap.settings.introsSeen?.includes(id);
export function markIntroSeen(snap: Snapshot, id: IntroId) {
  seenHere.add(id);
  const was = snap.settings.introsSeen ?? [];
  if (!was.includes(id)) void api.settings({ introsSeen: [...new Set([...was, ...seenHere])] });
}

type Feature = { glyph: string; color: string; title: string; text: string };

export function IntroPage({ id, title, line, demo, features, onContinue }: {
  id: IntroId; title: string; line: string; demo: ReactNode; features: Feature[]; onContinue: () => void;
}) {
  return (
    <>
      <div className="scroll intro" style={vt('intro')} data-testid={`${id}-intro`}>
        <div className="intro-in">
          <div className="intro-stage">{demo}</div>
          <h2 className="intro-title">{title}</h2>
          <p className="intro-line">{line}</p>
          <ul className="intro-features">
            {features.map((f) => (
              <li key={f.title}>
                <GlyphTile glyph={f.glyph} color={f.color} size={30} />
                <div><b>{f.title}</b><span>{f.text}</span></div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="intro-go" style={vt('intro-go')}>
        <Button kind="primary" size="large" onClick={onContinue} testAction={`${id}-intro-continue`}>Continue</Button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Query a Past You

export const YOURSELF_INTRO: Omit<Parameters<typeof IntroPage>[0], 'demo' | 'onContinue'> = {
  id: 'yourself',
  title: 'Query a Past You',
  line: 'Text a model of you from any year, made from your messages and library.',
  features: [
    { glyph: 'person', color: 'blue', title: MODES.text, text: 'Type to the you from a year back, and that you replies.' },
    { glyph: 'bubbles', color: 'purple', title: MODES.simulate, text: 'Pick two yous, and AI writes both sides of their chat.' },
    { glyph: 'clock', color: 'orange', title: 'Each you knows its own time', text: 'A past you knows only what had happened by its day.' },
  ],
};

// The yous in the demo, as the slider draws them, oldest first: four Decembers back and now. Counted back from this
// year, so the demo doesn't date.
const YEAR = new Date().getFullYear();
const YOUS = [String(YEAR - 7), String(YEAR - 5), String(YEAR - 3), String(YEAR - 1), NOW];

// A moment of a demo: who texts as whom, the texts so far (theirs on the right, the replying you's on the left, as the
// page draws them), who's typing, and what's in the box. Each scene is a list of them, each shown from `at` on.
type Text = { mine: boolean; text: string };
type Frame = { at: number; as: string; replying: string; thread: number; texts: Text[]; typing: 'theirs' | 'mine' | null; draft: string };
type Scene = { title: string; ai: boolean; frames: Frame[]; ms: number };

function scene(title: string, ai: boolean, build: (f: (patch: Partial<Frame>, wait: number) => void, now: () => Frame) => void): Scene {
  const frames: Frame[] = [];
  let cur: Frame = { at: 0, as: NOW, replying: NOW, thread: 0, texts: [], typing: null, draft: '' };
  build((patch, wait) => {
    cur = { ...cur, ...patch, at: cur.at + wait };
    frames.push(cur);
  }, () => cur);
  return { title, ai, frames, ms: cur.at };
}

// A you from seven years back texts you now, AI writing both sides.
const TALK = scene(MODES.simulate, true, (f, now) => {
  f({ as: YOUS[0], replying: NOW }, 0);
  const theirs = (texts: string[]) => {
    f({ typing: 'theirs' }, 500);
    texts.forEach((t, i) => f({ texts: [...now().texts, { mine: false, text: t }], typing: null }, i ? 750 : 1300));
  };
  const mine = (texts: string[]) => {
    f({ typing: 'mine' }, 500);
    texts.forEach((t, i) => f({ texts: [...now().texts, { mine: true, text: t }], typing: null }, i ? 650 : 1700));
  };
  theirs(['Wait. You’re actually me, from the future??', 'Ok quick question', 'Do we ever learn to cook']);
  mine(['Haha yes', 'We make a pretty great curry now', 'You’ll set off the smoke alarm a few more times first though']);
  theirs(['Worth it 😂']);
  f({}, 3000);
});

// You now ask the same thing of three past yous, the slider moving to each one's own chat.
const QUESTION = 'What were you most worried about this month?';
const REPLIES = [['Finals, honestly', 'And whether anyone would come to my birthday 😅'], ['Finding a new apartment before our lease ran out'], ['Whether I picked the right job', 'I did, right?']];
const ASK = scene(MODES.text, false, (f, now) => {
  REPLIES.forEach((reply, j) => {
    f({ as: NOW, replying: YOUS[j + 1], thread: j, texts: [], typing: null, draft: '' }, j ? 1800 : 0);
    if (!j) for (let n = 1; n <= QUESTION.length; n++) f({ draft: QUESTION.slice(0, n) }, n === 1 ? 700 : 38);
    f({ texts: [{ mine: false, text: QUESTION }], draft: '' }, j ? 600 : 350);
    f({ typing: 'mine' }, 450);
    reply.forEach((t, i) => f({ texts: [...now().texts, { mine: true, text: t }], typing: null }, i ? 650 : 1500));
  });
  f({}, 3000);
});

const SCENES = [ASK, TALK]; // in the start page's order

// The demo's two scenes, one after the other and round again. Picking one plays it and stays there. With Reduce Motion
// each is shown finished, and nothing moves.
export function YourselfDemo() {
  const still = reducedMotion();
  const [at, setAt] = useState(0);
  const [auto, setAuto] = useState(!still);
  const [t, setT] = useState(still ? Infinity : 0);
  useEffect(() => {
    if (still) return;
    const t0 = performance.now();
    const id = setInterval(() => {
      const now = performance.now() - t0;
      if (now <= SCENES[at].ms) return setT(now);
      clearInterval(id);
      if (auto) setAt((i) => (i + 1) % SCENES.length);
      setT(auto ? 0 : SCENES[at].ms);
    }, 40);
    return () => clearInterval(id);
  }, [at, auto, still]);
  const pick = (i: number) => {
    setAuto(false);
    setAt(i);
    setT(still ? Infinity : 0);
  };
  const s = SCENES[at];
  const frame = s.frames.findLast((x) => x.at <= t) ?? s.frames[0];
  return (
    <div className="intro-y" data-testid="yourself-intro-demo" data-scene={at + 1}>
      <div className="demo-phases" role="tablist">
        {SCENES.map((x, i) => (
          <button key={x.title} role="tab" aria-selected={i === at} className={i === at ? 'on' : ''} onClick={() => pick(i)} data-testid={`yourself-intro-scene-${i + 1}`}>
            {x.ai ? <AiMark size={12} /> : <Glyph name="person" size={13} />}{x.title}
            {auto && i === at && <span className="tour-timer" aria-hidden><i key={at} style={{ animationDuration: `${x.ms}ms` }} /></span>}
          </button>
        ))}
      </div>
      <div className={`intro-y-window ${s.ai ? 'y-sim' : ''}`} key={at}>
        <div className="intro-y-head">
          <span className="y-who-face" aria-hidden><Portrait version={frame.as} /></span>
          <b>{versionLabel(frame.as)}</b>
          <Glyph name="arrowRight" size={11} strokeWidth={2.2} className="y-who-arrow" />
          <span className="y-who-face" aria-hidden><Portrait version={frame.replying} /></span>
          <span className="y-who-you">{versionLabel(frame.replying)}</span>
        </div>
        <div className="intro-y-yous" aria-hidden>
          {YOUS.map((v) => (
            <span key={v} className={`intro-y-you ${v === frame.replying ? 'on' : ''}`}>
              <span className="intro-y-face"><Portrait version={v} /></span>
              <span className="intro-y-year">{versionShort(v)}</span>
            </span>
          ))}
        </div>
        <div className="intro-y-thread" key={frame.thread}>
          <div className="intro-y-texts">
            {frame.texts.map((x, i) => {
              const tail = frame.texts[i + 1]?.mine !== x.mine;
              return (
                <div key={i} className={`y-bubble ${x.mine ? '' : 'them'} ${tail ? 'tail' : ''}`} data-testid="yourself-intro-text">
                  {s.ai && <span className="y-made"><AiMark size={11} /></span>}
                  {x.text}
                </div>
              );
            })}
            {frame.typing && <div className={`y-typing ${frame.typing === 'theirs' ? 'intro-y-theirs' : ''}`}><i /><i /><i /></div>}
          </div>
        </div>
        <div className={`composer-box intro-y-box ${s.ai ? 'y-simulating' : ''}`}>
          {s.ai ? <><AiMark size={12} /><span className="intro-y-draft placeholder">AI writes both sides</span></>
            : <span className={`intro-y-draft ${frame.draft ? '' : 'placeholder'}`}>{frame.draft || 'Text as you now'}</span>}
          <span className={`send ${s.ai ? 'y-run' : ''} ${s.ai || frame.draft ? '' : 'off'}`}>
            {s.ai ? <Glyph name="play" size={10} strokeWidth={2} className="y-play" /> : <Glyph name="arrowUp" size={12} strokeWidth={2.6} />}
          </span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Ask

export const ASK_INTRO: Omit<Parameters<typeof IntroPage>[0], 'demo' | 'onContinue'> = {
  id: 'ask',
  title: 'Ask',
  line: 'Ask about your life in your own words, and get an answer from your library.',
  features: [
    { glyph: 'search', color: 'blue', title: 'It looks things up', text: 'In your messages, mail, photos, calendar and more.' },
    { glyph: 'doc', color: 'green', title: 'Every answer shows where it came from', text: 'Click a citation to see the message or record it rests on.' },
    { glyph: 'lock', color: 'gray', title: 'Your library stays on this Mac', text: 'The AI you pick sees only what Ask looks up.' },
  ],
};

// The Setup Assistant's Ask demo (welcome.tsx), played over and over with a pause between. With Reduce Motion it's
// shown answered, once.
export function AskIntroDemo() {
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (reducedMotion()) return;
    const id = setTimeout(() => setRound((r) => r + 1), ASK_DEMO_MS + 4500);
    return () => clearTimeout(id);
  }, [round]);
  return <div className="intro-ask" key={round} data-testid="ask-intro-demo"><AskDemo /></div>;
}
