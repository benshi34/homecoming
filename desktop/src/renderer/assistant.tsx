// The Setup Assistant: one thing per page, like setting up a new Mac. Every page shows live status from the
// same snapshot as the main window, so a step that finishes in the background turns green in place. It ends with this Mac
// in your library; the tutorial (tutorial.tsx) then brings home the first account, and the rest are added in Sources.

import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { agentNeed, type AskProvider, needText, recommendedProvider } from '../shared/ask.ts';
import { FDA_LOST, READ_ONLY_NOTE } from '../shared/status.ts';
import { gettingReady, stuck } from '../shared/ready.ts';
import { assistantSteps, LIBRARY_SOURCES, STEP_GROUPS, type Step, stepIndex } from '../shared/progress.ts';
import { someOf } from '../shared/home.ts';
import { type Nav, quietCheck, waitsOn } from '../shared/lists.ts';
import type { Action, Snapshot, SourceView } from '../shared/types.ts';
import { AccessOn, DragToAllow } from './access.tsx';
import { api } from './api.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { AiAgreement, AiSettings } from './ai.tsx';
import { forgetPicker, IdentityPicker, vt } from './parts.tsx';
import { GettingReady } from './ready.tsx';
import { IphoneStep, iphoneToDo, NoContactsSheet, type PhoneAt, phoneSteps, type Way } from './iphone_step.tsx';
import { AiMark, Button, Checkmark, flow, Group, GroupRow, Hero, Sheet, sheetOpen, Spinner, StatusGlyph } from './ui.tsx';
import { Welcome } from './welcome.tsx';

interface PageSpec {
  body: ReactNode;
  // quiet: drawn as a plain button, when the page has its own thing to do first (one blue button per page).
  primary?: { label: string; onClick: () => void; disabled?: boolean; ai?: boolean; quiet?: boolean };
  secondary?: ReactNode;
  wide?: boolean;
}

// Read-only mode (not the demo): nothing chosen on a page is kept, so its controls are disabled, with the note.
const lockedHere = (ctx: { snap: Snapshot }) => ctx.snap.readOnly && !ctx.snap.demo;

// onFinish: to the main window, at a section. onExit: setting up again, left before the end (the first time, there's no
// leaving it).
export function Assistant({ snap, onFinish, onExit }: { snap: Snapshot; onFinish: (nav?: Nav) => void; onExit: () => void }) {
  const views = snap.sources;
  const steps = useMemo(() => assistantSteps(views), [views]);
  // The page, by id: when the step list changes (Library, once its checks pass), the same page stays up.
  // Opened again once it's all done: from the start (part-way, where it was).
  const [at, setAt] = useState(() => {
    const i = stepIndex(steps, snap.onboarding.step);
    return steps[snap.onboarding.done && steps[i].kind === 'done' ? 0 : i].id;
  });
  // The iPhone page: all of it or only its contacts, then a step at a time; and what going on without either means, asked once.
  const [phone, setPhone] = useState<PhoneAt>({ way: null, at: 0 });
  const [without, setWithout] = useState(false);
  const [aiChoice, setAiChoice] = useState<AskProvider | null>(null);
  const aiProvider = aiChoice ?? (snap.settings.aiAgreedAt ? snap.ask.settings.provider : recommendedProvider(snap.ask));
  const i = stepIndex(steps, at);
  const step = steps[i];
  useEffect(() => {
    if (at === step.id) return;
    setAt(step.id);
    void api.onboarding({ step: step.id });
  }, [at, step.id]);
  const v = (id: string) => views.find((x) => x.id === id)!;
  // The welcome page's demos, shown once its first words have been read (Next).
  const [tour, setTour] = useState(false);
  const goTo = (n: number, dir: 'step' | 'unstep') => {
    if (n < 0 || n >= steps.length) return;
    flow(() => setAt(steps[n].id), dir);
    void api.onboarding({ step: steps[n].id });
  };
  const next = () => goTo(i + 1, 'step');
  const toured = step.kind === 'welcome' && tour;
  // Its contacts are taken from Downloads as soon as they land there, without asking.
  const pickWay = (way: Way) => {
    flow(() => setPhone({ way, at: 0 }), 'step');
    if (way === 'contacts' && !lockedHere({ snap }) && !v('iphone_vcard').records) void api.action('iphone_vcard', 'expect');
  };
  const phoneBack = () => flow(() => setPhone((p) => (p.at > 0 && phoneSteps(p.way, v('iphone_backup'), v('iphone_vcard')) ? { ...p, at: p.at - 1 } : { way: null, at: 0 })), 'unstep');
  const back = () => (toured ? flow(() => setTour(false), 'close') : step.kind === 'iphone' && phone.way ? phoneBack() : goTo(i - 1, 'unstep'));
  const jump = (id: string) => {
    const n = steps.findIndex((s) => s.id === id);
    if (n >= 0) goTo(n, n > i ? 'step' : 'unstep');
  };
  // Set up already (or left part-way, when that could be done) and only looked at again: Close, and Esc, go back to the page
  // you were on. The first time through there's no leaving it: nothing works until it's done.
  const again = !!snap.onboarding.done || !!snap.onboarding.skippedAt;
  const close = useRef<(() => void) | null>(null);
  close.current = again && step.kind !== 'done' ? onExit : null;
  // Return is the blue button, as in macOS's own, with nothing else focused.
  const enter = useRef<(() => void) | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (sheetOpen()) return;
      if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('input, textarea, select')) close.current?.();
      if (e.key === 'Enter' && !e.repeat && e.target === document.body) enter.current?.();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  // Each page from its top, however far down the last one was read.
  const wrap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    wrap.current?.scrollTo(0, 0);
  }, [step.id, phone.way, phone.at]);
  // The last page, while this Mac is read: it stays as it was once that's done.
  const reading = step.kind === 'done' && (!snap.probeTime || gettingReady(snap.sources, snap.jobs, snap.settings.autoRefresh));
  const watched = useRef(false);
  if (reading) watched.current = true;
  // One that stopped getting anywhere says nothing: looked at now and then (stuck).
  const [, look] = useState(0);
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => look((n) => n + 1), 20_000);
    return () => clearInterval(t);
  }, [reading]);
  const page = renderStep(step, { snap, v, next, jump, onFinish, reading, stuck: reading && stuck(snap.jobs, Date.now()), watched: watched.current, tour, phone, pickWay, nextPhone: () => flow(() => setPhone((p) => ({ ...p, at: p.at + 1 })), 'step'), withoutPhone: () => setWithout(true), showTour: () => flow(() => setTour(true), 'open'), aiProvider, setAiProvider: setAiChoice });
  enter.current = page.primary && !page.primary.quiet && !page.primary.disabled ? page.primary.onClick : null;
  return (
    <div className={`assistant ${step.kind === 'welcome' && !tour ? 'opening' : ''}`} data-testid="assistant" data-step={step.id}>
      <StepsBar steps={steps} index={i} />
      <div className="page-wrap" ref={wrap}>
        <div style={vt('page')} key={step.id}>
          <div className={`page ${page.wide ? 'wide' : ''}`}>{page.body}</div>
        </div>
      </div>
      <div className="footer-bar">
        {(i > 0 || toured) && <Button onClick={back} testAction="assistant-back">Back</Button>}
        {again && step.kind !== 'done' && <Button kind="plain" onClick={onExit} testAction="assistant-exit">Close</Button>}
        <div className="spacer" />
        <StepCount steps={steps} index={i} />
        {page.secondary}
        {page.primary && <Button kind={page.primary.quiet ? 'default' : 'primary'} size="large" onClick={page.primary.onClick} disabled={page.primary.disabled} testAction="assistant-continue" ai={page.primary.ai}>{page.primary.label}</Button>}
      </div>
      {without && step.kind === 'iphone' && (
        <NoContactsSheet onClose={() => setWithout(false)} onLater={() => { setWithout(false); next(); }}
          onContacts={() => { setWithout(false); pickWay('contacts'); }} />
      )}
    </div>
  );
}

// The steps drawn: not one that's only there while its checks are pending, unless it's the page you're on.
const groupsOf = (steps: Step[], index: number) => STEP_GROUPS.filter((g) => steps.some((s, k) => s.group === g && (!s.pending || k === index)));
function StepCount({ steps, index }: { steps: Step[]; index: number }) {
  const groups = groupsOf(steps, index);
  return <span className="where" data-testid="step-count">{groups.indexOf(steps[index].group) + 1} of {groups.length}</span>;
}

function StepsBar({ steps, index }: { steps: Step[]; index: number }) {
  const groups = groupsOf(steps, index);
  const current = steps[index].group;
  const ci = groups.indexOf(current);
  return (
    <div className="steps-bar drag" data-testid="steps-bar">
      {groups.map((g, k) => (
        <div key={g} className={`sb-item ${k < ci ? 'done' : ''} ${k === ci ? 'current' : ''}`} data-testid={`sb-${g}`}>
          <div className="sb-dot" />
          <div className="sb-label">{g}</div>
        </div>
      ))}
    </div>
  );
}

interface Ctx {
  snap: Snapshot;
  v: (id: string) => SourceView;
  next: () => void;
  jump: (stepId: string) => void;
  onFinish: (nav?: Nav) => void;
  reading: boolean; // the last page: this Mac is on its first read (Mail aside)
  stuck: boolean; // and has been on the same thing far too long
  watched: boolean; // and that was seen here
  tour: boolean; // the welcome page: its demos shown
  showTour: () => void;
  phone: PhoneAt; // the iPhone page: what was picked, and which of its steps
  pickWay: (w: Way) => void;
  nextPhone: () => void;
  withoutPhone: () => void; // going on with neither: asked first
  aiProvider: AskProvider;
  setAiProvider: (p: AskProvider) => void;
}

function renderStep(step: Step, ctx: Ctx): PageSpec {
  switch (step.kind) {
    case 'welcome': return welcome(ctx);
    case 'identity': return identity(ctx);
    case 'access': return access(ctx);
    case 'library': return { body: <LibraryPage ctx={ctx} />, primary: { label: 'Continue', onClick: ctx.next } };
    case 'iphone': return iphone(ctx);
    case 'ai': return ai(ctx);
    case 'done': return done(ctx);
  }
}

// ---------------------------------------------------------------- pages

function welcome(ctx: Ctx): PageSpec {
  return { primary: ctx.tour ? { label: 'Get Started', onClick: ctx.next } : { label: 'Next', onClick: ctx.showTour }, wide: true, body: <Welcome tour={ctx.tour} /> };
}

function iphone(ctx: Ctx): PageSpec {
  const [backup, contacts] = [ctx.v('iphone_backup'), ctx.v('iphone_vcard')];
  const wanted = iphoneToDo(backup, contacts) && !lockedHere(ctx);
  return {
    primary: ctx.phone.at < phoneSteps(ctx.phone.way, backup, contacts) - 1 ? { label: 'Next', onClick: ctx.nextPhone }
      : wanted ? { label: 'Later', onClick: ctx.withoutPhone, quiet: true } : { label: 'Continue', onClick: ctx.next },
    body: <IphoneStep snap={ctx.snap} v={ctx.v} next={ctx.next} phone={ctx.phone} pick={ctx.pickWay} />,
  };
}

function identity(ctx: Ctx): PageSpec {
  // Read-only mode keeps who you are as it is (the form says so): Continue just goes on.
  const locked = lockedHere(ctx);
  return {
    primary: { label: 'Continue', onClick: locked ? ctx.next : () => (document.getElementById('identity-step') as HTMLFormElement | null)?.requestSubmit() },
    // Not now is fine: it's asked again at the top of Add More, and collecting doesn't wait for it.
    secondary: ctx.v('identity').section !== 'done' && !locked ? <Button onClick={ctx.next} testAction="identity-later">Skip for Now</Button> : undefined,
    body: <IdentityPage ctx={ctx} />,
  };
}

function IdentityPage({ ctx }: { ctx: Ctx }) {
  const view = ctx.v('identity');
  const [err, setErr] = useState('');
  const save = (id: unknown, dismissed: string[]) => void api.action('identity', 'save-identity', { identity: id, dismissed })
    .then((r) => (r.ok ? (forgetPicker('assistant'), ctx.next()) : setErr(r.error === 'read-only' ? READ_ONLY_NOTE : 'Couldn\'t save it. Try again, or skip it for now.')));
  const found = ctx.snap.identityCandidates ?? [];
  const looking = !found.length && !ctx.snap.identityCandidatesReady;
  return (
    <>
      <Hero icon={<SourceIcon id="identity" size={64} />} title={found.length || looking ? 'Which of these are you?' : 'Who are you?'}>
        {found.length ? 'Tick the ones that are you, so your messages and emails are marked as yours.'
          : looking ? 'It\'s how your messages and emails are marked as yours.'
            : 'Add your name and an email address, so your messages and emails are marked as yours.'}
      </Hero>
      {looking && <div className="note" style={{ justifyContent: 'center', marginTop: 14 }}><Spinner size={12} /><span>Looking around this Mac…</span></div>}
      <IdentityPicker snap={ctx.snap} formId="identity-step" busy={false} hideSubmit onSubmit={save} keep="assistant" />
      {err && <div className="form-error error" data-testid="identity-error">{err}</div>}
      <div className="note"><Glyph name="info" size={13} /><span>You can change this later, in General.</span></div>
      {view.section === 'done' && <div className="note" style={{ justifyContent: 'center' }}><Checkmark size={13} /><span>Saved: {view.status}</span></div>}
    </>
  );
}

function access(ctx: Ctx): PageSpec {
  const view = ctx.v('fda');
  const granted = view.section === 'done';
  const missing = !granted && view.section === 'todo';
  const lost = missing && view.detail === FDA_LOST; // on before: said as that, with what to do about it
  return {
    // There's no going on without it: nothing on this Mac could be read. What to do about it is in the card.
    primary: { label: 'Continue', onClick: ctx.next, quiet: missing, disabled: missing || view.section === 'working' },
    body: (
      <>
        <Hero icon={<SourceIcon id="fda" size={64} />} title="Allow Full Disk Access">
          Homecoming needs it to read your Messages, Mail, Notes and the rest of this Mac. Your library stays on this Mac.
        </Hero>
        <div className="group-box" style={{ marginTop: 22 }} data-testid="fda-status">
          {granted ? <AccessOn /> : missing ? (
            <>
              <DragToAllow />
              <p className="fda-words">{lost ? FDA_LOST : 'Drag Homecoming into the list, or turn it on if it\'s already there. If macOS asks, choose Quit & Reopen.'}</p>
              <div className="fda-open"><Button kind="primary" size="large" onClick={() => void api.action('fda', 'open-fda-settings')} testAction="open-fda-settings">Open System Settings…</Button></div>
              <FdaCheck />
            </>
          ) : <div className="status-box"><div className="big">{view.section === 'unavailable' ? 'Nothing on this Mac needs it' : 'Checking this Mac…'}</div></div>}
        </div>
      </>
    ),
  };
}

// Whether it's on (looked for by itself too, once System Settings is open). Still off after a check: macOS only gives it to Homecoming once it's opened again (its
// own Quit & Reopen, if that was turned down), so that's offered.
function FdaCheck() {
  const [stillOff, setStillOff] = useState(false);
  return (
    <>
      <div className="fda-check">
        <span className="status-dot needs" style={{ width: 7, height: 7 }} /><span>Not on yet</span>
        <Button onClick={() => void api.action('fda', 'recheck').then(() => setStillOff(true))} testAction="recheck">Check Again</Button>
      </div>
      {stillOff && (
        <div className="fda-reopen" data-testid="fda-reopen">
          <span>Turned it on already? Homecoming needs to reopen.</span>
          <Button onClick={() => void api.action('fda', 'relaunch')} testAction="relaunch">Quit & Reopen</Button>
        </div>
      )}
    </>
  );
}

// Confirm sheets for checks whose fix moves things (the library out of iCloud).
function useConfirm() {
  const [confirm, setConfirm] = useState<{ id: string; a: Action } | null>(null);
  const run = (id: string, a: Action) => (a.confirm ? setConfirm({ id, a }) : void api.action(id, a.id));
  const sheet = confirm && (
    <Sheet onClose={() => setConfirm(null)} testId="confirm">
      <h2>{confirm.a.label}?</h2>
      <p>{confirm.a.confirm}</p>
      <div className="sheet-actions">
        <Button onClick={() => setConfirm(null)}>Cancel</Button>
        <Button kind="primary" onClick={() => { void api.action(confirm.id, confirm.a.id, { confirmed: true }); setConfirm(null); }}>Continue</Button>
      </div>
    </Sheet>
  );
  return { run, sheet };
}

function LibraryPage({ ctx }: { ctx: Ctx }) {
  const { run, sheet } = useConfirm();
  const ABOUT: Record<string, string> = { corpus_location: 'It holds every message and email you have, so it stays out of iCloud Drive.' };
  const checks = LIBRARY_SOURCES.map((id) => ctx.v(id)).filter((x) => x && x.section !== 'unavailable' && !quietCheck(x));
  const open = checks.filter((x) => x.section !== 'done'); // what's fine isn't said, beside what isn't
  return (
    <>
      <Hero icon={<SourceIcon id="corpus_location" size={64} />} title={open.length === 1 && open[0].id === 'disk_space' ? 'Room for your library' : 'Where your library lives'}>
        Everything you collect goes into one private folder on this Mac. A full library takes 10 to 30 GB.
      </Hero>
      <div className="group-box" style={{ marginTop: 22 }} data-testid="library">
        {(open.length ? open : checks).map((x) => {
          const a = x.actions.find((y) => y.primary) ?? x.actions.find((y) => y.id === 'recheck'); // going on anyway is Continue
          return (
            <GroupRow key={x.id} testId={`check-${x.id}`} icon={<SourceIcon id={x.id} size={26} />} title={x.name}
              subtitle={<>{x.section === 'done' ? x.status : <span style={{ color: 'var(--orange)' }}>{x.status}</span>}{ABOUT[x.id] && <><br />{ABOUT[x.id]}</>}
                {x.section !== 'done' && x.detail && <div className="pre selectable" style={{ marginTop: 4 }}>{x.detail}</div>}
                {x.section !== 'done' && x.notes?.map((n) => <div key={n} style={{ marginTop: 4 }}>{n}</div>)}</>}
              trailing={x.section === 'done' ? <Checkmark size={18} /> : a ? <Button kind={a.primary ? 'primary' : 'default'} onClick={() => run(x.id, a)} testAction={a.id}>{a.label}</Button> : <StatusGlyph section={x.section} needsYou={x.needsYou} />} />
          );
        })}
      </div>
      {sheet}
    </>
  );
}

// Use AI or not, said once, and which agent: Ask, Do It for Me and making sense of new downloads all use it.
function ai(ctx: Ctx): PageSpec {
  const s = ctx.snap.settings;
  const decided = s.aiOn !== undefined && !!s.aiAgreedAt;
  const enabled = decided && s.aiOn;
  // Preview the recommendation without changing settings until the person accepts it or picks an alternative.
  const preview = { ...ctx.snap, ask: { ...ctx.snap.ask, settings: { ...ctx.snap.ask.settings, provider: ctx.aiProvider } } };
  const decide = (on: boolean) => {
    if (!on) return void api.settings({ aiOn: false }).then(ctx.next);
    void api.ask({ op: 'settings', patch: { provider: ctx.aiProvider } })
      .then(() => api.settings({ aiOn: true, aiAgreedAt: s.aiAgreedAt ?? new Date().toISOString() })).then(ctx.next);
  };
  return {
    primary: enabled ? { label: 'Continue', onClick: ctx.next } : { label: 'Turn On AI', onClick: () => decide(true), ai: true },
    secondary: enabled ? undefined : <Button onClick={() => decide(false)} testAction="ai-not-now">Not Now</Button>,
    body: (
      <>
        <Hero icon={<AiMark size={64} />} title="AI in Homecoming">
          It's up to you. Everything that uses it has this mark.
        </Hero>
        <div style={{ marginTop: decided ? 4 : 22 }}>
          {!decided && <AiAgreement snap={preview} bare />}
          <AiSettings snap={preview} only="agents" compact onProviderChange={ctx.setAiProvider} />
        </div>
      </>
    ),
  };
}

// The end of setting up: this Mac on its way into your library, how long is left, then into Homecoming by itself, which
// doesn't open before; or that it's in already. What still waits on you (Full Disk Access, the AI you turned on) is said,
// a click from its page, and then it doesn't go on by itself. With nothing to explore yet, it goes on to Home.
function done(ctx: Ctx): PageSpec {
  const mac = ctx.snap.sources.filter((s) => s.group === 'mac' && s.section !== 'unavailable');
  const read = mac.some((s) => s.section === 'done' || (!!s.ranAt && s.records > 0)); // (being read again counts)
  const fda = ctx.v('fda').section === 'todo';
  const room = ctx.v('disk_space').needsYou; // too full for what was read to be shown
  const need = ctx.snap.settings.aiOn === true ? agentNeed(ctx.snap.ask) : null;
  const ask = ctx.snap.settings.aiOn === true && !need;
  const what = room ? 'Your library shows once there\'s room for it.'
    : read && fda ? 'What\'s in so far is ready to explore.'
    : read && !ctx.snap.onboarding.done ? 'Next, a quick tutorial.'
    : read ? `Explore it${ask ? ', or ask it a question' : ''}.`
      : fda ? 'Full Disk Access lets Homecoming read this Mac.' : 'Your iPhone and your accounts bring the most.';
  const first = !ctx.snap.onboarding.done; // Home has the tutorial then, before anything can be explored
  const coming = ctx.reading || (ctx.watched && read && !room);
  const needs = fda || room || !!need;
  return {
    // Not before it's ready, the first time: there'd be little to look at, and nothing to ask.
    primary: ctx.reading ? { label: 'Open Homecoming', onClick: () => ctx.onFinish(), disabled: first && !ctx.stuck }
      : coming ? { label: 'Open Homecoming', onClick: () => ctx.onFinish() }
      : read && !room ? (first ? { label: 'Continue', onClick: () => ctx.onFinish() } : { label: 'Start Exploring', onClick: () => ctx.onFinish('explore') })
      : { label: 'Open Home', onClick: () => ctx.onFinish() },
    body: (
      <>
        {coming ? <GettingReady snap={ctx.snap} first={first} reading={ctx.reading} stuck={ctx.stuck} stay={needs} onOpen={() => ctx.onFinish()} />
          : <Hero icon={<Checkmark size={72} />} title={read && !fda && !room ? 'This Mac is in your library' : 'You\'re set up'}>{what}</Hero>}
        {needs && (
          <Group title="Still to do" testId="done-needs">
            {room && <GroupRow icon={<SourceIcon id="disk_space" size={26} />} title="Make room on this Mac" testId="done-room" onClick={() => ctx.jump('library')} subtitle={ctx.v('disk_space').status} />}
            {fda && <GroupRow icon={<SourceIcon id="fda" size={26} />} title="Allow Full Disk Access" testId="done-fda" onClick={() => ctx.jump('access')}
              subtitle={`${someOf(waitsOn(mac, 'fda').map((s) => s.name)) || 'The rest of this Mac'} can't be read without it.`} />}
            {need && <GroupRow icon={<AiMark size={26} />} title="Set up your AI" testId="done-ai" onClick={() => ctx.jump('ai')}
              subtitle={needText(need).replace(/ Sign In opens.*$/, '')} />}
          </Group>
        )}
      </>
    ),
  };
}
