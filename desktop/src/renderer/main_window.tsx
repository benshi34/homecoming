// The main window, laid out like Mail or Notes: a vibrant sidebar of sections (with counts), the sources in
// the chosen section, and the selected source on the right. Home is the first page (home.tsx).

import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { count } from '../shared/format.ts';
import { offersMore, progress } from '../shared/progress.ts';
import { type Badge, generalBadge, type Nav, navOf, needsYou, setupBadge, tabBadge, todoBadge } from '../shared/lists.ts';
import { collected } from '../shared/collection.ts';
import type { Snapshot, SourceView } from '../shared/types.ts';
import { AiPage, AskAiGate } from './ai.tsx';
import { api } from './api.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { AskPage } from './ask.tsx';
import { ASK_INTRO, AskIntroDemo, introSeen, IntroPage, markIntroSeen, YOURSELF_INTRO, YourselfDemo } from './intro.tsx';
import { YourselfPage } from './yourself.tsx';
import { TrainPage } from './train.tsx';
import { ExplorePage, exploreHome, exploreOpen, Num, Segmented } from './explore.tsx';
import { AddMorePage } from './add_more.tsx';
import { InProgressPage } from './in_progress.tsx';
import { addToQueue } from './queue.ts';
import { CollectedPage } from './collected.tsx';
import { ArrivalBanners, useArrivals } from './moments.tsx';
import { AddServiceSheet, Detail, LargeTitle, useScrolledPast, vt } from './parts.tsx';
import { HomePage } from './home.tsx';
import { RequestAllSheet } from './request_all.tsx';
import { GeneralPage } from './general.tsx';
import { SetupChecksPage } from './setup_checks.tsx';
import { AiMark, animate, Button, ProgressBar, Spinner } from './ui.tsx';

export type { Nav } from '../shared/lists.ts';

// Sources is one page with three tabs: what's in your library; what's in progress, by step; and
// what to add. Each says what it's for in a line. A source opens as its own page, over its tab (Back returns to it).
// In Progress says nothing above its list: its groups say what's there (and it starts lower, for room under the tabs).
const TABS: { id: Nav; label: string; lede?: string }[] = [
  { id: 'done', label: 'Collected', lede: 'Everything in your library: each source with one of its records, and what you\'ve earned along the way.' },
  { id: 'progress', label: 'In Progress' },
  { id: 'more', label: 'Add More', lede: 'Search every source there is, or add what\'s suggested. Add puts it in your queue.' },
];
const isSources = (n: Nav) => TABS.some((t) => t.id === n);
const TabBadge = ({ b }: { b: Badge }) => (b.n > 0 ? <span className={b.alert ? 'alert' : ''}>{b.n}</span> : null);

export function MainWindow({ snap, onAssistant, onMore, onExport, onWhatsNew, onUpdate, nav, setNav, adding, setAdding, focus }: {
  snap: Snapshot; onAssistant: () => void; onMore: () => void; onExport: () => void; onWhatsNew: () => void; onUpdate: () => void; nav: Nav; setNav: (n: Nav) => void;
  adding: boolean; setAdding: (v: boolean) => void; focus?: { id: string; n: number } | null;
}) {
  const [selected, setSelected] = useState<Partial<Record<Nav, string>>>({});
  // The sidebar's Sources opens the tab you were last on: at first, In Progress while something needs you, Add More while
  // nothing's in yet, else Collected.
  const lastTab = useRef<Nav>(snap.sources.some((v) => needsYou(v) && v.group !== 'setup') ? 'progress' : !collected(snap.sources).length ? 'more' : 'done');
  if (isSources(nav)) lastTab.current = nav;
  const [, setIntroPast] = useState(0); // a start page gone past (intro.tsx): drawn again, at once, even with no settings kept
  const all = snap.sources;
  // On Sources and Setup Checks, one opens as its own page over the list; Back returns to it.
  const opened = isSources(nav) || nav === 'setup' ? all.find((s) => s.id === selected[nav]) ?? null : null;
  const prog = useMemo(() => progress(all, new Date()), [all]);
  // The toolbar's Setup Assistant: once setting up is done, the part still ahead (the iPhone and accounts), if it is.
  const signpost = snap.onboarding.done && offersMore(snap.onboarding) ? onMore : onAssistant;
  const loaded = snap.loaded !== false;
  const { banners, dismiss } = useArrivals(all, loaded);
  // Each time another source is collected, a light sweeps along the sidebar's bar (counted once the library is read).
  const lastCollected = useRef<number | null>(null);
  const [grew, setGrew] = useState(0);
  useEffect(() => {
    if (!loaded) return;
    if (lastCollected.current !== null && prog.collected > lastCollected.current) setGrew((n) => n + 1);
    lastCollected.current = prog.collected;
  }, [prog.collected, loaded]);

  // After you act on a source it moves (Add More -> Collected): its page stays open, under the tab it's in now, for a
  // couple of minutes. Skipped, it's put away: back to the list (the toast says where it went, with Undo).
  const follow = useRef<{ id: string; until: number; was?: SourceView['section'] } | null>(null);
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
    if (isSources(nav) && v.section === 'unavailable' && f.was !== 'unavailable') {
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

  const go = (n: Nav, id?: string) => {
    if (follow.current && follow.current.id !== id) follow.current = null;
    if (!id || !(isSources(n) || n === 'setup')) cameFrom.current = null;
    animate(() => {
      setNav(n);
      if (id) setSelected((s) => ({ ...s, [n]: id }));
    });
  };
  const jump = (id: string) => {
    const v = all.find((s) => s.id === id);
    if (!v) return;
    cameFrom.current = (isSources(nav) || nav === 'setup') && navOf(v) !== nav ? nav : null;
    go(navOf(v), v.id);
  };
  // A notification about a source was clicked: show it.
  useEffect(() => {
    if (focus) jump(focus.id);
  }, [focus?.n]);

  const [addName, setAddName] = useState('');
  const addOther = (q?: string) => {
    setAddName(q ?? '');
    setAdding(true);
  };
  const [askAll, setAskAll] = useState(false); // Add More's Ask for All
  const [past, onPast] = useScrolledPast();
  const todo = todoBadge(all);
  const setup = setupBadge(all);
  const general = generalBadge(all);
  const acted = (id: string) => (follow.current = { id, until: Date.now() + 120_000, was: all.find((s) => s.id === id)?.section });
  const closeSource = () => {
    const to = cameFrom.current;
    cameFrom.current = null;
    animate(() => {
      setSelected((s) => ({ ...s, [nav]: undefined }));
      if (to && to !== nav) setNav(to);
    }, 'back');
  };
  const back = opened && <button className="icon-btn no-drag" onClick={closeSource} title="Back" aria-label="Back" data-testid="sources-back"><Glyph name="chevronLeft" size={16} /></button>;
  const openedPage = opened && (
    <div className="scroll sources-open" key={`open-${opened.id}`}>
      <div className="sources-detail" style={vt('detail')}>
        <Detail key={opened.id} snap={snap} view={opened} onActed={acted} onExplore={(page) => { exploreOpen(page); go('explore'); }} />
      </div>
    </div>
  );

  return (
    <div className={`window ${nav === 'home' || isSources(nav) || nav === 'setup' || nav === 'explore' || nav === 'ai' || nav === 'train' || nav === 'general' || nav === 'yourself' || (nav === 'ask' && snap.settings.aiOn !== true) ? 'wide' : ''}`}>
      <nav className="sidebar drag" data-testid="sidebar">
        <div className="no-drag">
          <SideItem id="home" label="Home" glyph="house" nav={nav} onClick={() => go('home')} />
          <SideItem id="ask" label="Ask" glyph="bubble" nav={nav} onClick={() => go('ask')} />
          {/* The other way to use an AI on your library: it answers as you, in one of your chats. */}
          <SideItem id="yourself" label="Query a Past You" glyph="bubbles" nav={nav} onClick={() => go('yourself')} />
          {/* On Explore already: back to its home page, as a tab bar does. */}
          <SideItem id="explore" label="Explore" glyph="compass" nav={nav} onClick={() => (nav === 'explore' ? exploreHome() : go('explore'))} />
          {/* Every source, in one place: what's in your library, and everything that isn't yet (two tabs). */}
          {/* On Sources already: back to its tab from a source's page, as Explore's goes home. */}
          <SideItem id="sources" label="Sources" glyph="layers" nav={nav} on={isSources(nav)} count={todo.n} alert={todo.alert} onClick={() => (isSources(nav) ? opened && closeSource() : go(lastTab.current))} />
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
          <Num value={prog.collected} /> of {prog.applicable} sources collected
          <div className="foot-bar"><ProgressBar value={prog.percent} small />{grew > 0 && <span className="foot-sweep" key={grew} aria-hidden />}</div>
        </div>
      </nav>

      {nav === 'home' ? (
        <div className="column grouped">
          <Toolbar onAssistant={signpost} snap={snap} />
          <div className="scroll"><HomePage snap={snap} go={go} onJump={jump} onAssistant={onAssistant} onMore={onMore} /></div>
        </div>
      ) : (nav === 'ask' || nav === 'yourself') && snap.settings.aiOn !== true && !introSeen(snap, nav) ? (
        // The first time, what the page is for comes before agreeing to AI (with AI on, the page shows it itself).
        <div className="column" key={`intro-${nav}`}>
          <Toolbar title={nav === 'ask' ? 'Ask' : 'Query a Past You'} onAssistant={signpost} snap={snap} />
          <IntroPage {...(nav === 'ask' ? ASK_INTRO : YOURSELF_INTRO)} demo={nav === 'ask' ? <AskIntroDemo /> : <YourselfDemo />}
            onContinue={() => animate(() => {
              markIntroSeen(snap, nav);
              setIntroPast((n) => n + 1);
            }, 'forward')} />
        </div>
      ) : nav === 'ask' && snap.settings.aiOn !== true ? (
        <div className="column grouped">
          <Toolbar title="Ask" onAssistant={signpost} snap={snap} />
          <div className="scroll"><AskAiGate snap={snap} onSettings={() => go('ai')} /></div>
        </div>
      ) : nav === 'ask' ? (
        <AskPage snap={snap} toolbar={<ToolbarButtons onAssistant={signpost} />} onExplore={() => go('explore')} />
      ) : nav === 'yourself' && snap.settings.aiOn !== true ? (
        <div className="column grouped">
          <Toolbar title="Query a Past You" onAssistant={signpost} snap={snap} />
          <div className="scroll"><AskAiGate snap={snap} onSettings={() => go('ai')} why="Query a Past You uses an AI agent to answer as you, from your chats and your library." /></div>
        </div>
      ) : nav === 'yourself' ? (
        <YourselfPage snap={snap} toolbar={<ToolbarButtons onAssistant={signpost} />} onPhotos={() => jump('photos')} onSetup={() => go('general')} onAi={() => go('ai')} />
      ) : nav === 'general' ? (
        <GeneralPage snap={snap} onAssistant={onAssistant} onExport={onExport} onWhatsNew={onWhatsNew} onUpdate={onUpdate} onSource={jump}
          editing={selected.general === 'identity'} onEdited={() => setSelected((x) => ({ ...x, general: undefined }))} toolbar={<ToolbarButtons onAssistant={signpost} />} />
      ) : nav === 'ai' ? (
        <AiPage snap={snap} onGeneral={() => go('general')} onTrain={() => animate(() => setNav('train'), 'forward')} toolbar={<ToolbarButtons onAssistant={signpost} />} />
      ) : nav === 'train' ? (
        <TrainPage snap={snap} onBack={() => animate(() => setNav('ai'), 'back')} toolbar={<ToolbarButtons onAssistant={signpost} />} />
      ) : nav === 'explore' ? (
        <ExplorePage snap={snap} onSource={jump} toolbar={<ToolbarButtons onAssistant={signpost} />} />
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
              <ToolbarButtons onAssistant={signpost} />
            </div>
          </div>
          {/* Each tab's page, once opened, stays: the one not shown is kept as it was (where it was scrolled to, its
              pictures, its medals already shone), so switching tabs, or coming Back from a source's page, shows it at once. */}
          <div className="sources-body">
            {TABS.filter((t) => visited.current.has(t.id)).map((t) => {
              const shown = t.id === nav && !opened;
              return (
                <div key={t.id} className={`scroll sources-tab ${shown ? 'shown' : ''}`} style={shown ? vt('list') : undefined} aria-hidden={!shown} inert={!shown}
                  data-testid={shown ? 'sources-scroll' : undefined} data-tab={t.id}>
                  <div className="sources-title"><LargeTitle title={t.label} lede={t.lede} ledeTestId={shown ? 'sources-lede' : undefined} /></div>
                  {t.id === 'done' ? <CollectedPage snap={snap} onOpen={jump} onTab={go} />
                    : t.id === 'progress' ? <InProgressPage snap={snap} onOpen={jump} onMore={() => go('more')} onAskAll={() => setAskAll(true)} />
                    : <AddMorePage snap={snap} onOpen={jump} onAddOther={addOther} />}
                </div>
              );
            })}
            {openedPage}
          </div>
        </div>
      ) : (
        <div className="column grouped sources-page" data-testid="setup">
          <Toolbar title="Setup Checks" faded={!opened && !past} back={back} onAssistant={signpost} snap={snap} />
          <div className="sources-body">
            <div className={`scroll sources-tab ${opened ? '' : 'shown'}`} onScroll={onPast} aria-hidden={!!opened} inert={!!opened} style={opened ? undefined : vt('list')}><SetupChecksPage snap={snap} onOpen={jump} /></div>
            {openedPage}
          </div>
        </div>
      )}
      {askAll && <RequestAllSheet snap={snap} onClose={() => setAskAll(false)} onJump={jump} />}
      <ArrivalBanners banners={banners} onOpen={jump} onDismiss={dismiss} />
      {/* Added by name: into your queue, like Add anywhere in Add More (a source the app has already is put in it). */}
      {adding && <AddServiceSheet initialName={addName} onClose={() => setAdding(false)} onAdded={(id, existed) => void addToQueue([id], null, !existed)} />}
    </div>
  );
}

// on: selected for a page that isn't one nav (Sources, whichever tab).
function SideItem({ id, label, glyph, icon, nav, on = nav === id, count: n, alert, onClick }: { id: Nav | 'sources'; label: string; glyph: string; icon?: ReactNode; nav: Nav; on?: boolean;
  count?: number; alert?: boolean; onClick: () => void }) {
  return (
    <div className={`side-item ${on ? 'selected' : ''}`} onClick={onClick} data-testid={`nav-${id}`} role="button" tabIndex={0} aria-current={on ? 'page' : undefined}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick())}>
      {icon ?? <Glyph name={glyph} size={16} />}
      <span>{label}</span>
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
        <small>{run ? 'Show where it is' : 'See what\'s new'}</small>
      </span>
    </button>
  );
}
