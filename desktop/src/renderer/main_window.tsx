// The main window, laid out like Mail or Notes: a vibrant sidebar of sections (with counts), the sources in
// the chosen section, and the selected source on the right. Home is the first page (home.tsx).

import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { count } from '../shared/format.ts';
import { progress } from '../shared/progress.ts';
import { type Badge, generalBadge, type Nav, navOf, setupBadge, tabBadge, todoBadge } from '../shared/lists.ts';
import { collected } from '../shared/collection.ts';
import type { Snapshot, SourceView } from '../shared/types.ts';
import { AiPage, AskAiGate } from './ai.tsx';
import { api } from './api.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { AskPage } from './ask.tsx';
import { ASK_INTRO, AskIntroDemo, introSeen, IntroPage, markIntroSeen, YOURSELF_INTRO, YourselfDemo } from './intro.tsx';
import { YourselfPage } from './yourself.tsx';
import { TrainPage } from './train.tsx';
import { ExplorePage, exploreHome, exploreVisit, Num, Segmented, type Visit } from './explore.tsx';
import { AddMorePage } from './add_more.tsx';
import { InProgressPage } from './in_progress.tsx';
import { addToQueue } from './queue.ts';
import { CollectedPage } from './collected.tsx';
import { ArrivalBanners, useArrivals } from './moments.tsx';
import { AddServiceSheet, Detail, LargeTitle, useScrolledPast, vt } from './parts.tsx';
import { HomePage } from './home.tsx';
import { RequestAllSheet } from './request_all.tsx';
import { locked, nextPart, tutorialOn } from '../shared/tutorial.ts';
import { LockedPage, type Run, SkipSheet, TutorialRun, Unlocked } from './tutorial.tsx';
import { GeneralPage } from './general.tsx';
import { SetupChecksPage } from './setup_checks.tsx';
import { AiMark, animate, Button, ProgressBar, scrollBack, Spinner, useBackKeys } from './ui.tsx';

export type { Nav } from '../shared/lists.ts';

// Sources is one page with three tabs: what's in your library; what's in progress, by step; and
// what to add. Each says what it's for in a line. A source opens as its own page, over its tab (Back returns to it).
// In Progress says nothing above its list: its groups say what's there (and it starts lower, for room under the tabs).
const TABS: { id: Nav; label: string; lede?: string }[] = [
  { id: 'done', label: 'Collected', lede: 'Everything in your library: each source with one of its records, and what you\'ve earned along the way.' },
  { id: 'progress', label: 'In Progress' },
  { id: 'more', label: 'Add More', lede: 'Search every source there is, or add what\'s suggested. Add puts it in your queue.' },
];
export const isSources = (n: Nav) => TABS.some((t) => t.id === n);
const TabBadge = ({ b }: { b: Badge }) => (b.n > 0 ? <span className={b.alert ? 'alert' : ''}>{b.n}</span> : null);

export function MainWindow({ snap, onAssistant, onExport, onWhatsNew, onUpdate, nav, setNav, adding, setAdding, focus, tutorial, onTutorial }: {
  snap: Snapshot; onAssistant: () => void; onExport: () => void; onWhatsNew: () => void; onUpdate: () => void; nav: Nav; setNav: (n: Nav) => void;
  adding: boolean; setAdding: (v: boolean) => void; focus?: { id?: string; list?: Nav; n: number } | null;
  tutorial: boolean; // chosen in the menu
  onTutorial: (on: boolean) => void; // begun, or over
}) {
  const [selected, setSelected] = useState<Partial<Record<Nav, string>>>({});
  // The sidebar's Sources opens the tab you were last on: at first, In Progress while anything's in it (what its badge
  // counts), else Collected, or Add More with nothing in yet.
  const lastTab = useRef<Nav | null>(null);
  const firstTab = (): Nav => (todoBadge(snap.sources).n ? 'progress' : collected(snap.sources).length ? 'done' : 'more');
  if (isSources(nav)) lastTab.current = nav;
  const [, setIntroPast] = useState(0); // a start page gone past (intro.tsx): drawn again, at once, even with no settings kept
  const all = snap.sources;
  // On Sources and Setup Checks, one opens as its own page over the list; Back returns to it.
  const opened = isSources(nav) || nav === 'setup' ? all.find((s) => s.id === selected[nav]) ?? null : null;
  const prog = useMemo(() => progress(all, new Date()), [all]);
  const loaded = snap.loaded !== false;
  const settled = loaded && !!snap.probeTime; // the library read and this Mac checked: a change from here on is news
  const { banners, dismiss } = useArrivals(all, settled);
  // Each time another source is collected, a light sweeps along the sidebar's bar (counted once the library is read).
  const lastCollected = useRef<number | null>(null);
  const [grew, setGrew] = useState(0);
  useEffect(() => {
    if (!settled) return;
    if (lastCollected.current !== null && prog.collected > lastCollected.current) setGrew((n) => n + 1);
    lastCollected.current = prog.collected;
  }, [prog.collected, settled]);

  // After you act on a source it moves (Add More -> Collected): its page stays open, under the tab it's in now, for a
  // couple of minutes. Skipped or set aside, it's put away: back to the list (the toast says where it went, with Undo).
  const follow = useRef<{ id: string; until: number; was?: SourceView['section']; aside?: boolean } | null>(null);
  // A source opened from the other tab (an achievement's next source, from Collected): Back goes back there.
  const cameFrom = useRef<Nav | null>(null);
  // The Sources tabs opened so far: their pages stay (hidden while the other's shown), so each is as you left it.
  const visited = useRef(new Set<Nav>());
  if (isSources(nav)) visited.current.add(nav);
  useEffect(() => {
    const f = follow.current;
    if (!f || Date.now() > f.until || !(isSources(nav) || nav === 'setup')) return;
    const v = all.find((s) => s.id === f.id);
    if (!v) return;
    if (isSources(nav) && ((v.section === 'unavailable' && f.was !== 'unavailable') || (v.deferred && !f.aside))) {
      follow.current = null;
      if (selected[nav] === v.id) animate(() => setSelected((s) => ({ ...s, [nav]: undefined })));
      return;
    }
    // Followed only when it moves: going to the other tab yourself meanwhile isn't undone.
    const moved = f.was !== v.section;
    f.was = v.section;
    const n = navOf(v);
    if (!moved || n === nav) return;
    animate(() => {
      setNav(n);
      setSelected((s) => ({ ...s, [n]: v.id, ...(isSources(nav) ? { [nav]: undefined } : {}) }));
    });
  }, [all, nav]);

  // id: a source to open there; null: its list, whichever source was left open over it; left out, as it was left.
  const go = (n: Nav, id?: string | null, how?: 'visit') => {
    if (follow.current && follow.current.id !== id) follow.current = null;
    if (!id || !(isSources(n) || n === 'setup')) cameFrom.current = null;
    return animate(() => {
      setNav(n);
      if (id !== undefined) setSelected((s) => ({ ...s, [n]: id ?? undefined }));
    }, how);
  };
  // To one of Explore's pages, by way of its home (explore.tsx). from: what was clicked, when it's a picture of the page.
  const visit = (v: Visit, from?: HTMLElement | null) => void exploreVisit(v, (how) => go('explore', undefined, how), from);
  const list = (n: Nav) => go(n, null);
  const jump = (id: string) => {
    const v = all.find((s) => s.id === id);
    if (!v) return;
    cameFrom.current = (isSources(nav) || nav === 'setup') && navOf(v) !== nav ? nav : null;
    go(navOf(v), v.id);
  };
  // A notification about a source was clicked: show it. Or the menu's Add More Sources: that list.
  useEffect(() => {
    if (focus?.list) list(focus.list);
    else if (focus?.id) jump(focus.id);
  }, [focus?.n]);

  const [addName, setAddName] = useState('');
  const addOther = (q?: string) => {
    setAddName(q ?? '');
    setAdding(true);
  };
  const [askAll, setAskAll] = useState(false); // Add More's Ask for All
  // The tutorial: where it is while it's being gone through, whether skipping it was pressed, and the moment it's done.
  const teaching = tutorialOn(snap.onboarding);
  const [run, setRun] = useState<Run | null>(null);
  const [skipping, setSkipping] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const teach = () => {
    setSkipping(false);
    const part = (teaching && nextPart(snap.onboarding.tutorial!)) || 'tour';
    animate(() => {
      if (part === 'tour') setNav('home');
      setRun({ part, again: !teaching });
    });
  };
  const busy = !!run || unlocked;
  useEffect(() => {
    if (!tutorial) return;
    teach();
    onTutorial(busy);
  }, [tutorial]);
  useEffect(() => {
    onTutorial(busy);
    return () => onTutorial(false);
  }, [busy]);
  const taught = () => {
    setUnlocked(teaching);
    animate(() => {
      setRun(null);
      setNav('home');
    });
  };
  const [past, onPast] = useScrolledPast();
  const todo = todoBadge(all);
  const setup = setupBadge(all);
  const general = generalBadge(all);
  const acted = (id: string) => {
    const v = all.find((s) => s.id === id);
    follow.current = { id, until: Date.now() + 120_000, was: v?.section, aside: v?.deferred };
  };
  const closeSource = () => {
    const to = cameFrom.current;
    cameFrom.current = null;
    animate(() => {
      setSelected((s) => ({ ...s, [nav]: undefined }));
      if (to && to !== nav) setNav(to);
    }, 'back');
  };
  useBackKeys(opened ? closeSource : null);
  // An export's steps, beside your browser, are for the page they were opened from: gone on to another, they go.
  useEffect(() => void api.guide('close', ''), [nav, opened?.id]);
  const back = opened && <button className="icon-btn no-drag" onClick={closeSource} title="Back" aria-label="Back" data-testid="sources-back"><Glyph name="chevronLeft" size={16} /></button>;
  const openedPage = opened && (
    <div className="scroll sources-open" key={`open-${opened.id}`}>
      <div className="sources-detail" style={vt('detail')}>
        <Detail key={opened.id} snap={snap} view={opened} onActed={acted} onExplore={(page) => visit({ tile: page })} />
      </div>
    </div>
  );

  return (
    <div className={`window ${nav === 'home' || isSources(nav) || nav === 'setup' || nav === 'explore' || nav === 'ai' || nav === 'train' || nav === 'general' || nav === 'yourself' || (nav === 'ask' && snap.settings.aiOn !== true) ? 'wide' : ''}`}>
      <nav className="sidebar drag" data-testid="sidebar">
        <div className="no-drag">
          <SideItem id="home" label="Home" glyph="house" nav={nav} onClick={() => go('home')} />
          <SideItem id="ask" label="Ask" glyph="bubble" nav={nav} lock={teaching} onClick={() => go('ask')} />
          {/* The other way to use an AI on your library: it answers as you, in one of your chats. */}
          <SideItem id="yourself" label="Query a Past You" glyph="bubbles" nav={nav} lock={teaching} onClick={() => go('yourself')} />
          {/* On Explore already: back to its home page, as a tab bar does. */}
          <SideItem id="explore" label="Explore" glyph="compass" nav={nav} lock={teaching} onClick={() => (nav === 'explore' && !teaching ? exploreHome() : go('explore'))} />
          {/* What Homecoming works from, apart from what you do with it: every source, in one place, in your library or not yet. */}
          <div className="sidebar-section">Your Data</div>
          {/* On Sources already: back to its tab from a source's page, as Explore's goes home. */}
          <SideItem id="sources" label="Sources" glyph="layers" nav={nav} on={isSources(nav)} count={todo.n} alert={todo.alert} onClick={() => (isSources(nav) ? opened && closeSource() : go(lastTab.current ?? firstTab()))} />
          <div className="sidebar-section">This Mac</div>
          {/* On it already: back to the list from a check's page, wherever that was opened from. */}
          <SideItem id="setup" label="Setup Checks" glyph="shield" nav={nav} count={setup.n} alert={setup.alert}
            onClick={() => {
              cameFrom.current = null;
              if (nav === 'setup') return void (opened && closeSource());
              setSelected((s) => ({ ...s, setup: undefined }));
              go('setup');
            }} />
          {/* Every setting has one home here: who you are, what's on this Mac and how Homecoming works; and what AI does. */}
          <div className="sidebar-section">Settings</div>
          <SideItem id="general" label="General" glyph="gear" nav={nav} count={general.n} alert={general.alert} onClick={() => go('general')} />
          <SideItem id="ai" label="AI Settings" glyph="sparkle" icon={<AiMark size={16} />} nav={nav} on={nav === 'ai' || nav === 'train'} onClick={() => go('ai')} />
        </div>
        <UpdateCard snap={snap} onClick={onUpdate} />
        <div className="sidebar-foot no-drag" data-testid="sidebar-progress">
          {loaded ? <><Num value={prog.collected} /> of {prog.applicable} sources collected</> : 'Opening your library…'}
          <div className="foot-bar"><ProgressBar value={prog.percent} small />{grew > 0 && <span className="foot-sweep" key={grew} aria-hidden />}</div>
        </div>
      </nav>

      {nav === 'home' ? (
        <div className="column grouped">
          <Toolbar onAssistant={onAssistant} snap={snap} />
          <div className="scroll"><HomePage snap={snap} go={list} onExplore={visit} onJump={jump} onAssistant={onAssistant} onTutorial={teach} onSkipTutorial={() => setSkipping(true)} /></div>
        </div>
      ) : locked(snap.onboarding, nav) ? (
        <div className="column grouped" key="locked">
          <Toolbar onAssistant={onAssistant} snap={snap} />
          <LockedPage nav={nav} state={snap.onboarding.tutorial!} onGo={teach} onSkip={() => setSkipping(true)} />
        </div>
      ) : (nav === 'ask' || nav === 'yourself') && snap.settings.aiOn !== true && !introSeen(snap, nav) ? (
        // The first time, what the page is for comes before agreeing to AI (with AI on, the page shows it itself).
        <div className="column" key={`intro-${nav}`}>
          <Toolbar title={nav === 'ask' ? 'Ask' : 'Query a Past You'} onAssistant={onAssistant} snap={snap} />
          <IntroPage {...(nav === 'ask' ? ASK_INTRO : YOURSELF_INTRO)} demo={nav === 'ask' ? <AskIntroDemo /> : <YourselfDemo />}
            onContinue={() => animate(() => {
              markIntroSeen(snap, nav);
              setIntroPast((n) => n + 1);
            }, 'forward')} />
        </div>
      ) : nav === 'ask' && snap.settings.aiOn !== true ? (
        <div className="column grouped">
          <Toolbar title="Ask" onAssistant={onAssistant} snap={snap} />
          <div className="scroll"><AskAiGate snap={snap} onSettings={() => go('ai')} /></div>
        </div>
      ) : nav === 'ask' ? (
        <AskPage snap={snap} toolbar={<ToolbarButtons onAssistant={onAssistant} />} onExplore={() => go('explore')} onAdd={() => list('more')} />
      ) : nav === 'yourself' && snap.settings.aiOn !== true ? (
        <div className="column grouped">
          <Toolbar title="Query a Past You" onAssistant={onAssistant} snap={snap} />
          <div className="scroll"><AskAiGate snap={snap} onSettings={() => go('ai')} onTrain={() => go('train')} why="Query a Past You uses AI to answer as you, from your library." /></div>
        </div>
      ) : nav === 'yourself' ? (
        <YourselfPage snap={snap} toolbar={<ToolbarButtons onAssistant={onAssistant} />} onPhotos={() => jump('photos')} onSetup={() => go('general')} onAi={() => go('ai')} onAdd={() => list('more')} />
      ) : nav === 'general' ? (
        <GeneralPage snap={snap} onAssistant={onAssistant} onTutorial={teach} onExport={onExport} onWhatsNew={onWhatsNew} onUpdate={onUpdate}
          editing={selected.general === 'identity'} onEdited={() => setSelected((x) => ({ ...x, general: undefined }))} toolbar={<ToolbarButtons onAssistant={onAssistant} />} />
      ) : nav === 'ai' ? (
        <AiPage snap={snap} onGeneral={() => go('general')} onTrain={() => animate(() => setNav('train'), 'forward')} toolbar={<ToolbarButtons onAssistant={onAssistant} />} />
      ) : nav === 'train' ? (
        <TrainPage snap={snap} onBack={() => animate(() => setNav('ai'), 'back')} toolbar={<ToolbarButtons onAssistant={onAssistant} />} />
      ) : nav === 'explore' ? (
        <ExplorePage snap={snap} onSource={jump} onAi={() => go('ai')} toolbar={<ToolbarButtons onAssistant={onAssistant} />} />
      ) : isSources(nav) ? (
        <div className="column grouped sources-page" data-testid="sources">
          <div className="toolbar drag sources-bar">
            <div className="bar-side">{back}
            {snap.label && <span className="tag" data-testid="label">{snap.label}</span>}
            {snap.readOnly && !snap.demo && <span className="tag">Read-only</span>}
            </div>
            {/* The tabs, in the middle, as Photos' and Calendar's; the selection sliding between them (as Explore's). The other tabs' pages are there already
                (below), so switching shows one at once. */}
            <div className="sources-tabs no-drag" aria-label="Sources">
              <Segmented value={nav} onChange={(t) => {
                cameFrom.current = null;
                setNav(t);
                setSelected((x) => ({ ...x, [t]: undefined }));
              }} items={TABS.map((t) => ({ id: t.id, testId: `sources-tab-${t.id}`,
                label: <>{t.label}<TabBadge b={tabBadge(t.id, all)} /></> }))} />
            </div>
            <div className="bar-side end">
              {snap.jobs.length > 0 && <span className="sub no-drag bar-job"><Spinner size={12} /><span className="truncate">{snap.jobs[0].label}</span></span>}
              <ToolbarButtons onAssistant={onAssistant} />
            </div>
          </div>
          {/* Each tab's page, once opened, stays: the one not shown is kept as it was (where it was scrolled to, its
              pictures, its medals already shone), so switching tabs, or coming Back from a source's page, shows it at once. */}
          <div className="sources-body">
            {TABS.filter((t) => visited.current.has(t.id)).map((t) => {
              const shown = t.id === nav && !opened;
              return (
                <TabPage key={t.id} id={t.id} shown={shown}>
                  <div className="sources-title"><LargeTitle title={t.label} lede={t.lede} ledeTestId={shown ? 'sources-lede' : undefined} /></div>
                  {!loaded ? <div className="note"><Spinner size={12} /><span>Opening your library…</span></div>
                    : t.id === 'done' ? <CollectedPage snap={snap} onOpen={jump} onTab={list} />
                    : t.id === 'progress' ? <InProgressPage snap={snap} onOpen={jump} onMore={() => list('more')} onAskAll={() => setAskAll(true)} />
                    : <AddMorePage snap={snap} onOpen={jump} onAddOther={addOther} />}
                </TabPage>
              );
            })}
            {openedPage}
          </div>
        </div>
      ) : (
        <div className="column grouped sources-page" data-testid="setup">
          <Toolbar title="Setup Checks" faded={!opened && !past} back={back} onAssistant={onAssistant} snap={snap} />
          <div className="sources-body">
            <div className={`scroll sources-tab ${opened ? '' : 'shown'}`} onScroll={onPast} aria-hidden={!!opened} inert={!!opened} style={opened ? undefined : vt('list')}><SetupChecksPage snap={snap} onOpen={jump} /></div>
            {openedPage}
          </div>
        </div>
      )}
      {run && <TutorialRun snap={snap} run={run} nav={nav} opened={opened?.id ?? null} go={list} onDone={taught} onClose={() => animate(() => setRun(null))} />}
      {skipping && teaching && <SkipSheet state={snap.onboarding.tutorial!} onClose={() => setSkipping(false)} onDo={teach} onSkip={() => {
        setSkipping(false);
        animate(() => void api.onboarding({ tutorial: { ...snap.onboarding.tutorial!, skippedAt: new Date().toISOString() } }));
      }} />}
      {unlocked && <Unlocked onOver={() => setUnlocked(false)} />}
      {askAll && <RequestAllSheet snap={snap} onClose={() => setAskAll(false)} onJump={jump} />}
      <ArrivalBanners banners={banners} onOpen={jump} onDismiss={dismiss} />
      {/* Added by name: into your queue, like Add anywhere in Add More (a source the app has already is put in it). */}
      {adding && <AddServiceSheet initialName={addName} onClose={() => setAdding(false)} onAdded={(id, existed) => void addToQueue([id], null, !existed)} />}
    </div>
  );
}

// One of Sources' tabs: back where it was scrolled to when you come back from another part of the window.
const scrolledTo: Partial<Record<Nav, number>> = {};
function TabPage({ id, shown, children }: { id: Nav; shown: boolean; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (el.current ? scrollBack(el.current, scrolledTo[id] ?? 0, (at) => { scrolledTo[id] = at; }) : undefined), []);
  return (
    <div ref={el} className={`scroll sources-tab ${shown ? 'shown' : ''}`} style={shown ? vt('list') : undefined} aria-hidden={!shown} inert={!shown}
      onScroll={(e) => { scrolledTo[id] = e.currentTarget.scrollTop; }} data-testid={shown ? 'sources-scroll' : undefined} data-tab={id}>{children}</div>
  );
}

// on: selected for a page that isn't one nav (Sources, whichever tab).
function SideItem({ id, label, glyph, icon, nav, on = nav === id, count: n, alert, lock, onClick }: { id: Nav | 'sources'; label: string; glyph: string; icon?: ReactNode; nav: Nav; on?: boolean;
  count?: number; alert?: boolean; lock?: boolean; onClick: () => void }) {
  return (
    <div className={`side-item ${lock ? 'locked' : ''} ${on ? 'selected' : ''}`} onClick={onClick} data-testid={`nav-${id}`} role="button" tabIndex={0} aria-current={on ? 'page' : undefined}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick())}>
      {on && <i className="side-pill" aria-hidden />}
      {icon ?? <Glyph name={glyph} size={16} />}
      <span>{label}</span>
      {lock && <Glyph name="lock" size={13} className="side-lock" />}
      {n !== undefined && n > 0 && <span className={`count ${alert ? 'alert' : ''}`}>{n}</span>}
    </div>
  );
}

// faded: the page's own large title is in sight, so this one isn't (parts.tsx useScrolledPast).
function Toolbar({ title, faded, back, snap, onAssistant }: { title?: string; faded?: boolean; back?: ReactNode; snap: Snapshot; onAssistant: () => void }) {
  return (
    <div className={`toolbar drag ${back !== undefined ? 'sources-bar' : ''}`}>
      {back}
      {title && <h1 className={`bar-title ${faded ? 'faded' : ''}`}>{title}</h1>}
      {snap.label && <span className="tag" data-testid="label">{snap.label}</span>}
      {snap.readOnly && !snap.demo && <span className="tag">Read-only</span>}
      <div className="spacer" />
      {snap.jobs.length > 0 && <span className="sub no-drag" style={{ display: 'flex', alignItems: 'center', gap: 6, marginRight: 6 }}><Spinner size={12} />{snap.jobs[0].label}</span>}
      <ToolbarButtons onAssistant={onAssistant} />
    </div>
  );
}

// The Setup Assistant, again: its name shows as soon as the pointer is over it. Settings are in the sidebar (and ⌘,).
function ToolbarButtons({ onAssistant }: { onAssistant: () => void }) {
  return (
    <button className="icon-btn no-drag" onClick={onAssistant} aria-label="Setup Assistant" data-tip="Setup Assistant" data-testid="open-assistant"><Glyph name="signpost" size={16} /></button>
  );
}

// A newer Homecoming, quietly, at the bottom of the sidebar: it's out (its sheet has what's new, and Update), it's
// updating, or it stopped. Nothing when this is the newest.
function UpdateCard({ snap, onClick }: { snap: Snapshot; onClick: () => void }) {
  const u = snap.update;
  const run = u?.run?.state === 'running' || u?.run?.state === 'failed' ? u.run : null;
  if (!run && !u?.available) return null;
  return (
    <button className="update-card no-drag" onClick={onClick} data-action="show-update" data-testid="update-card">
      {run?.state === 'running' ? <Spinner size={13} /> : <Glyph name={run ? 'warning' : 'house'} size={15} />}
      <span>
        <b>{run?.state === 'running' ? 'Updating Homecoming…' : run ? 'Homecoming wasn\'t updated' : `Homecoming ${u!.available!.version} is out`}</b>
        <small>{run?.state === 'running' ? 'Show where it is' : run ? 'See what to do' : 'See what\'s new'}</small>
      </span>
    </button>
  );
}
