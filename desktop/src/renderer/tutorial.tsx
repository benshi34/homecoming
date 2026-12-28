// The tutorial (shared/tutorial.ts), once setting up is done, in the window itself (coach.tsx): labels on each part of it,
// then the first account added and asked for by pressing what you'd press any other time, then where it's followed in.
// Home shows how far it's come; Ask, Query a Past You and Explore open once it's done. Skipping it is possible, and advised
// against.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { BY_ID } from '../shared/catalog.ts';
import { waitRange } from '../shared/format.ts';
import { inQueue, type Nav } from '../shared/lists.ts';
import { FIRST_ACCOUNTS, firstAccount, minutesLeft, nextPart, type Part, PARTS, type Tutorial as State, underWay, withPart } from '../shared/tutorial.ts';
import type { Snapshot } from '../shared/types.ts';
import { api } from './api.ts';
import { confetti } from './celebrate.tsx';
import { CoachMarks, type Mark } from './coach.tsx';
import { TheLoop } from './export_guide.tsx';
import { Glyph, GlyphTile, SourceIcon } from './icons.tsx';
import { AiMark, Button, Checkmark, reducedMotion, Sheet, sheetOpen } from './ui.tsx';

// ---------------------------------------------------------------- pictures of each part, made up

const PHOTO = (name: string) => `demo_photos/explore/${name}.jpg`;
const YEAR = new Date().getFullYear();
export type Place = 'home' | 'ask' | 'yourself' | 'explore' | 'sources' | 'settings';
export function PlacePicture({ of }: { of: Place }): ReactNode {
  switch (of) {
    case 'home': return (
      <div className="pp pp-home"><span style={{ backgroundImage: `url(${PHOTO('golden-gate')})` }}><b>3 years ago today</b></span><div><i style={{ backgroundImage: `url(${PHOTO('latte-art')})` }} /><i className="tone" /></div></div>
    );
    case 'ask': return <div className="pp pp-ask"><p>When did I last see Maya?</p><p>Saturday, at the farmers market.</p></div>;
    case 'yourself': return (
      <div className="pp pp-you">{[YEAR - 7, YEAR - 4, YEAR - 1].map((y, i) => <span key={y} className={i === 1 ? 'on' : ''}><i><Glyph name="person" size={i === 1 ? 26 : 18} /></i>{y}</span>)}</div>
    );
    case 'explore': return (
      <div className="pp pp-explore">{['kyoto-gates', 'climbing-wall', 'lisbon-hill', 'denver-mountains', 'oaxaca-market'].map((n) => <i key={n} style={{ backgroundImage: `url(${PHOTO(n)})` }} />)}</div>
    );
    case 'sources': return <div className="pp pp-sources">{['imessage', 'photos', 'google_takeout', 'spotify', 'instagram'].map((id) => <SourceIcon key={id} id={id} size={42} />)}</div>;
    case 'settings': return <div className="pp pp-settings"><span><Glyph name="shield" size={15} />This Mac<Checkmark size={15} /></span><span><Glyph name="gear" size={15} />General<u className="on" /></span><span><AiMark size={15} />AI<u className="on" /></span></div>;
  }
}

const LOCKED: { nav: Nav; place: Place; title: string; icon: ReactNode; line: string }[] = [
  { nav: 'ask', place: 'ask', title: 'Ask', icon: <AiMark size={13} />, line: 'Ask your library anything' },
  { nav: 'yourself', place: 'yourself', title: 'Query a Past You', icon: <Glyph name="bubbles" size={13} />, line: 'Text the you from any year' },
  { nav: 'explore', place: 'explore', title: 'Explore', icon: <Glyph name="compass" size={13} />, line: 'Your life in pictures' },
];

// ---------------------------------------------------------------- Home, until it's done

const minutes = (n: number) => `About ${n === 1 ? 'a minute' : `${n} minutes`}`;
export function TutorialHome({ state, onGo, onSkip }: { state: State; onGo: () => void; onSkip: () => void }) {
  const next = nextPart(state);
  const begun = state.done.length > 0;
  // Return starts it, as in setting up.
  const go = useRef(onGo);
  go.current = onGo;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || e.target !== document.body || sheetOpen() || document.querySelector('.coach')) return;
      go.current();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return (
    <>
      <section className="tut" data-testid="tutorial-card">
        <div className="tut-head">
          <h3>{begun ? 'Carry on where you were' : 'Start with a quick tutorial'}</h3>
          <p>{begun ? 'Finish it to unlock everything below.' : 'It shows you around and starts your first account on its way home. Then everything below unlocks.'}</p>
        </div>
        <ol className="tut-parts">
          {PARTS.map((p, i) => {
            const done = state.done.includes(p.id);
            return (
              <li key={p.id} className={done ? 'done' : p.id === next ? 'next' : ''} data-testid={`tutorial-${p.id}`} data-done={done ? 'yes' : 'no'}>
                <span className="tut-n">{done ? <Glyph name="check" size={15} strokeWidth={2.8} /> : i + 1}</span>
                <b>{p.title}</b>
                <span>{p.text}</span>
              </li>
            );
          })}
        </ol>
        <div className="tut-foot">
          <Button kind="primary" size="large" onClick={onGo} testAction="tutorial-go">{begun ? 'Continue' : 'Start'}</Button>
          <span className="tut-time">{minutes(minutesLeft(state))}</span>
          <Button kind="plain" onClick={onSkip} testAction="tutorial-skip">Skip the Tutorial</Button>
        </div>
      </section>
      <div className="home-cards" data-testid="locked-cards">
        {LOCKED.map((c) => (
          <button key={c.nav} type="button" className="home-card lock-card" onClick={onGo} data-testid={`locked-${c.nav}`} aria-label={`${c.title}, locked until the tutorial is done`}>
            <span className="home-card-title">{c.icon}{c.title}</span>
            <span className="home-card-picture"><PlacePicture of={c.place} /></span>
            <span className="lock-line">{c.line}</span>
            <span className="lock-mark"><Glyph name="lock" size={17} strokeWidth={2.1} /></span>
          </button>
        ))}
      </div>
    </>
  );
}

// One of the three, opened before it's unlocked: what it's for, and the way there.
export function LockedPage({ nav, state, onGo, onSkip }: { nav: Nav; state: State; onGo: () => void; onSkip: () => void }) {
  const c = LOCKED.find((x) => x.nav === nav)!;
  return (
    <div className="scroll lock-page" data-testid="locked-page" data-page={nav}>
      <div className="lock-page-in">
        <div className="lock-stage"><PlacePicture of={c.place} /><span className="lock-mark"><Glyph name="lock" size={22} strokeWidth={2.1} /></span></div>
        <h2>{c.title} opens after the tutorial</h2>
        <p>{c.line}, once your data is coming in. The tutorial gets that going, in {minutes(minutesLeft(state)).toLowerCase()}.</p>
        <Button kind="primary" size="large" onClick={onGo} testAction="tutorial-go">{state.done.length ? 'Continue the Tutorial' : 'Start the Tutorial'}</Button>
        <Button kind="plain" onClick={onSkip} testAction="tutorial-skip">Skip the Tutorial</Button>
      </div>
    </div>
  );
}

export function SkipSheet({ state, onClose, onDo, onSkip }: { state: State; onClose: () => void; onDo: () => void; onSkip: () => void }) {
  const asked = state.done.includes('export');
  return (
    <Sheet onClose={onClose} testId="skip-tutorial" width={430}>
      <div className="skip-head"><GlyphTile glyph="signpost" color="blue" size={44} /></div>
      <h2 className="skip-title">We highly recommend the tutorial</h2>
      <p>{asked ? 'You’re nearly there: only a minute is left.'
        : 'Right now Homecoming only knows what’s on this Mac, so Ask and Query a Past You can’t say much about the rest of your life. In about five minutes, your first account is on its way.'}</p>
      <div className="sheet-actions skip-actions">
        <Button kind="primary" size="large" onClick={onDo} testAction="skip-do">{state.done.length ? 'Continue the Tutorial' : 'Do the Tutorial'}</Button>
        <Button kind="plain" onClick={onSkip} testAction="skip-anyway">Skip Anyway</Button>
      </div>
      <p className="skip-note">It’s in General if you change your mind.</p>
    </Sheet>
  );
}

// ---------------------------------------------------------------- the tutorial itself

const nav = (id: string) => `[data-testid=nav-${id}]`;
const tab = (id: string) => `[data-testid=sources-tab-${id}]`;
const shown = (sel: string) => `.sources-tab.shown ${sel}`; // on the tab in sight
const onPage = (sel: string) => `.sources-open ${sel}`; // on the source's own page
const isSources = (n: Nav) => n === 'done' || n === 'progress' || n === 'more';
// What each is called in Add More's search.
const ACCOUNT: Record<string, string> = { google_takeout: 'Google', instagram: 'Instagram', facebook: 'Facebook' };

// It's gone through in Homecoming itself: each part named, then the first account found, added and asked for by pressing
// what you'd press any other time, then followed in. part: where it begins. again: gone through once more, from General or
// the Help menu, which locks nothing and keeps nothing. nav, opened: the page the window's on, and the source open there.
export interface Run { part: Part; again?: boolean }
export function TutorialRun({ snap, run, nav: at, opened, go, onDone, onClose }: { snap: Snapshot; run: Run; nav: Nav; opened: string | null; go: (n: Nav) => void; onDone: () => void; onClose: () => void }) {
  const kept = useRef<State>(snap.onboarding.tutorial ?? { done: [] });
  const [pick, setPick] = useState(() => (kept.current.pick === 'none' && kept.current.done.includes('export') ? 'none' : firstAccount(snap.sources, kept.current.pick)));
  const save = (t: State) => {
    kept.current = t;
    return run.again ? Promise.resolve() : api.onboarding({ tutorial: t });
  };
  const none = pick === 'none';
  const view = none ? undefined : snap.sources.find((x) => x.id === pick);
  // As it is now, for what's asked between two drawings of it.
  const now = useRef({ at, opened, view, none });
  now.current = { at, opened, view, none };
  const added = () => !!now.current.view && inQueue(now.current.view);
  const asked = () => now.current.none || underWay(now.current.view);
  const [taught, setTaught] = useState(false); // how to add one was gone through, this time
  const name = none ? 'It' : ACCOUNT[pick];
  const others = FIRST_ACCOUNTS.slice(FIRST_ACCOUNTS.indexOf(pick) + 1).find((id) => snap.sources.find((x) => x.id === id)?.section !== 'unavailable');
  const useAnother = () => {
    setPick(others ?? 'none');
    void save({ ...kept.current, pick: others ?? 'none' });
    document.querySelector<HTMLInputElement>(shown('[data-testid=hub-search]'))?.select();
  };
  const src = none ? undefined : BY_ID[pick];
  const wait = src?.waitHours ? waitRange(src.waitHours) : 'a day or two';
  const typed = useRef({ q: '', since: 0 });
  // Its name typed, or as much of it as you'll type, and it's there to add.
  const found = () => {
    const q = document.querySelector<HTMLInputElement>(shown('[data-testid=hub-search]'))?.value.trim().toLowerCase() ?? '';
    if (q !== typed.current.q) typed.current = { q, since: performance.now() };
    return q.length > 1 && !!document.querySelector(shown(`[data-testid=hub-${pick}]`)) && (q === name.toLowerCase() || performance.now() - typed.current.since > 900);
  };
  const row = shown(`[data-testid=row-${pick}]`);
  const marks: Mark[] = [
    { id: 'home', part: 'tour', at: nav('home'), side: 'right', before: () => go('home'), icon: <Glyph name="house" size={15} />, title: 'Home', text: 'Where you start. Each day it brings back a few moments from your past.', picture: <PlacePicture of="home" /> },
    { id: 'ask', part: 'tour', at: nav('ask'), side: 'right', icon: <Glyph name="bubble" size={15} />, title: 'Ask', text: 'Ask anything about your life, in your own words. The answer comes from your library.', picture: <PlacePicture of="ask" /> },
    { id: 'yourself', part: 'tour', at: nav('yourself'), side: 'right', icon: <Glyph name="bubbles" size={15} />, title: 'Query a Past You', text: 'Pick a year and text the you from back then.', picture: <PlacePicture of="yourself" /> },
    { id: 'explore', part: 'tour', at: nav('explore'), side: 'right', icon: <Glyph name="compass" size={15} />, title: 'Explore', text: 'Your people, places, music and memories, as pages to look through.', picture: <PlacePicture of="explore" /> },
    { id: 'settings', part: 'tour', at: [nav('setup'), nav('general'), nav('ai')].join(), side: 'right', icon: <Glyph name="gear" size={15} />, title: 'Checks and settings', text: 'Setup Checks says if something on this Mac needs you. General and AI Settings change how Homecoming works.', picture: <PlacePicture of="settings" /> },

    { id: 'sources', part: 'export', at: nav('sources'), side: 'right', skip: asked, press: { until: () => isSources(now.current.at) },
      icon: <Glyph name="layers" size={15} />, title: 'Click Sources', text: `Everything in your library comes from here. Let’s add your first account: ${name}.` },
    { id: 'more', part: 'export', at: tab('more'), side: 'below', skip: () => asked() || added(), press: { until: () => now.current.at === 'more' },
      icon: <Glyph name="plus" size={15} />, title: 'Click Add More', text: 'This is where you find something new to add.' },
    { id: 'search', part: 'export', at: shown('.hub-search-big'), side: 'below', round: 14, skip: () => asked() || added(), press: { until: () => now.current.none || found() },
      icon: <Glyph name="search" size={15} />, title: `Type “${name}”`, text: 'There are thousands of services here. Search finds any of them.',
      extra: <Button kind="plain" onClick={useAnother} testAction="use-another">I Don’t Use {name}</Button> },
    { id: 'add', part: 'export', at: shown(`[data-testid=hub-${pick}]`), side: 'below', skip: () => asked() || added(), press: { on: shown(`[data-testid=hub-${pick}] button[data-action=hub-add]`), until: added },
      icon: <Glyph name="plus" size={15} />, title: 'Click Add', text: `${name} goes into your queue, ready for you to ask for your data.` },
    { id: 'progress', part: 'export', at: tab('progress'), side: 'below', skip: asked, press: { until: () => now.current.at === 'progress' },
      icon: <Glyph name="clock" size={15} />, title: 'Click In Progress', text: 'Everything you’ve added waits here until it’s in your library.' },
    { id: 'open', part: 'export', at: row, side: 'below', before: () => { if (now.current.opened && now.current.opened !== pick) go('progress'); }, skip: asked, press: { on: `${row} .grow-icon, ${row} .grow-main`, pad: 8, until: () => now.current.opened === pick },
      icon: <Glyph name="arrowRight" size={15} />, title: `Click ${name}`, text: 'Each account has a page of its own, with the steps to bring it home.' },
    { id: 'claude', part: 'export', at: onPage('button[data-action=agent-request]'), side: 'below', round: 9, skip: () => asked() || !now.current.view?.actions.some((a) => a.id === 'agent-request'),
      icon: <AiMark size={15} />, title: 'Not this one, for now', text: 'This tutorial doesn’t use Do It for Me. You’ll do the steps yourself once, to see how it works. After that, this button has Claude do them for you.' },
    { id: 'site', part: 'export', at: onPage('[data-testid=state]'), side: 'below', round: 14, skip: asked, press: { on: onPage('button[data-action=open]') },
      icon: <Glyph name="external" size={15} />, title: 'Click Open the Export Page', text: `${name} opens in your browser. The steps come along, in the corner of your screen.` },
    { id: 'asked', part: 'export', at: onPage('[data-testid=state]'), side: 'below', round: 14, skip: asked, press: { on: onPage('button[data-action=mark-requested]'), until: asked },
      icon: <Glyph name="check" size={15} />, title: 'Asked? Click I’ve Requested It', text: `Do the steps in your browser first. Once ${name} says your export is on its way, tell Homecoming here, so it looks out for it.`,
      extra: <Button kind="plain" onClick={() => void api.action(pick, 'open')} testAction="open-again">Open the Export Page Again</Button> },

    { id: 'back', part: 'sources', at: '[data-testid=sources-back]', side: 'below', skip: () => !now.current.opened, press: { until: () => !now.current.opened },
      icon: <Glyph name="chevronLeft" size={15} />, title: 'Click Back', text: 'That was the only hard part.' },
    { id: 'waiting', part: 'sources', at: row, side: 'below', before: () => { if (now.current.at !== 'progress' || now.current.opened) go('progress'); }, skip: () => !now.current.view || now.current.view.section === 'done' || !underWay(now.current.view),
      icon: <Glyph name="clock" size={15} />, title: `${name} is on its way`, picture: <TheLoop id={pick} />,
      text: `It usually takes ${wait}. ${name} emails you a link: download it, and Homecoming finds it in Downloads and brings it home.` },
    { id: 'add-more', part: 'sources', at: shown('.hub-search-big'), side: 'below', round: 14, before: () => go('more'), skip: () => taught,
      icon: <Glyph name="plus" size={15} />, title: 'Add More', text: 'Search for any service you use, and click Add. Start with the ones you open every day.' },
    { id: 'collected', part: 'sources', at: tab('done'), side: 'below', press: { until: () => now.current.at === 'done' },
      icon: <Glyph name="checkCircle" size={15} />, title: 'Click Collected', text: 'What’s come home is here.' },
    { id: 'stops', part: 'sources', at: shown('[data-testid=source-stops]'), side: 'below', round: 18,
      icon: <Glyph name="trophy" size={15} />, title: 'Watch it fill up', text: `Every source you add moves the bar along. Your first stop is 50.${none ? '' : ' Every account comes home the way you just did it.'}` },
  ];
  return <CoachMarks marks={marks} start={run.part} onClose={onClose}
    onMark={(m) => {
      if (m.id === 'add') setTaught(true);
      // The parts before the one it's on are done.
      const past = PARTS.slice(0, PARTS.findIndex((p) => p.id === m.part)).filter((p) => !kept.current.done.includes(p.id));
      if (past.length) void save({ ...past.reduce((t, p) => withPart(t, p.id), kept.current), ...(m.part === 'sources' ? { pick } : {}) });
    }}
    onDone={() => void save({ ...PARTS.reduce((t, p) => withPart(t, p.id), kept.current), pick, doneAt: new Date().toISOString() }).then(onDone)} />;
}

// ---------------------------------------------------------------- done

// Everything's open: the lock springs, with confetti, over Home as it fills in.
export function Unlocked({ onOver }: { onOver: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [leaving, setLeaving] = useState(false);
  const calm = reducedMotion();
  const over = useRef(onOver);
  over.current = onOver;
  useEffect(() => {
    const stop = !calm && canvas.current ? confetti(canvas.current, 260, false) : undefined;
    const t1 = setTimeout(() => setLeaving(true), calm ? 1600 : 2750);
    const t2 = setTimeout(() => over.current(), calm ? 1900 : 3100);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && over.current();
    window.addEventListener('keydown', esc);
    return () => {
      stop?.();
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener('keydown', esc);
    };
  }, []);
  return (
    <div className={`celebrate home ${leaving ? 'leaving' : ''} ${calm ? 'calm' : ''}`} role="status" aria-live="polite" data-testid="unlocked">
      <canvas ref={canvas} className="confetti" aria-hidden />
      <div className="celebrate-card">
        <svg className="unlock" width="96" height="96" viewBox="0 0 96 96" aria-hidden>
          <path className="unlock-bow" d="M32 46V32a16 16 0 0 1 32 0v14" fill="none" strokeWidth="7" strokeLinecap="round" />
          <rect className="unlock-body" x="22" y="44" width="52" height="40" rx="11" />
          <path d="M37 64l8 8 15-16" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" className="unlock-tick" />
        </svg>
        <div className="celebrate-title">Everything’s unlocked</div>
        <div className="celebrate-sub">Ask, Query a Past You and Explore are yours.</div>
      </div>
    </div>
  );
}
