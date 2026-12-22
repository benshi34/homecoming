// Train Your Own, as the window shows it (main/train.ts does it): the rows on Your model's card in AI Settings, and the
// page they open, which is one of three: the settings, how a run is going, or how the trained model did.

import { type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { agentNeed, aiName, type AskProvider, LINKS, PROVIDER, PROVIDERS, RETENTION, retentionOk, TEACHER, yourSettings } from '../shared/ask.ts';
import { count } from '../shared/format.ts';
import { currentStep, dollars, enough, enoughWords, estimate, estimateNote, estimateWords, goingRun, leftWords, pauseWords, runWords, sidesOf, sizeWords, stepShare, TRAIN_DEFAULTS, TRAIN_STEPS,
  trainedOn, TRAINED_NAME, type TrainCompare, type TrainedModel, type TrainingState, type TrainRun, type TrainScore, type TrainSettings, type TrainSide, type TrainSurvey, verdict, workedWords } from '../shared/training.ts';
import type { Snapshot } from '../shared/types.ts';
import { decideAi } from './ai.tsx';
import { api } from './api.ts';
import { AgentNeedNote, ConfirmSheet, KeyField, RetentionSheet, SignInButton } from './ask.tsx';
import { Glyph } from './icons.tsx';
import { LargeTitle, useScrolledPast } from './parts.tsx';
import { animate, Button, Checkmark, Group, GroupRow, ProgressBar, Sheet, Spinner, useReadOnly } from './ui.tsx';
import { Picker } from './you_and_mac.tsx';

const TINKER = LINKS.tinker;
const openTinker = () => void api.ask({ op: 'open-link', url: TINKER.url });

// A run's numbers come on a channel of their own between snapshots (main.ts pushTraining): the newest of the two.
export function useTraining(snap: Snapshot): TrainingState {
  const [live, setLive] = useState<TrainingState | null>(null);
  useEffect(() => api.onTraining(setLive), []);
  useEffect(() => setLive(null), [snap.training]);
  return live ?? snap.training;
}

// ---------------------------------------------------------------- Your model's card

// What it runs on: one of the AIs your assistant can be, or one you train. One or the other: picking an AI while yours is
// being trained pauses that, once it's said. snap: with your model's settings (yourAgent). onPicked: which AI, just now.
export function RunsOnPicker({ snap, t, onPicked }: { snap: Snapshot; t: TrainingState; onPicked: (p: AskProvider) => void }) {
  const locked = useReadOnly();
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<AskProvider | null>(null);
  const done = (r: { error?: string }) => setError(r.error ?? null);
  const run = (p: AskProvider) => {
    onPicked(p);
    void api.ask({ op: 'settings', whose: 'you', patch: { provider: p } }).then(() => setError(null));
  };
  const pick = (v: string) => {
    if (v === 'own') void api.train({ op: 'own' }).then(done);
    else if (!(v in PROVIDER)) void api.train({ op: 'use', model: v }).then(done);
    else if (goingRun(t.run) && t.run!.pause?.why !== 'you') setLeaving(v as AskProvider);
    else run(v as AskProvider);
  };
  return (
    <>
      <select className="select ai-pick" value={t.using ?? (t.own ? 'own' : snap.ask.settings.provider)} onChange={(e) => pick(e.target.value)} aria-label="Your model runs on" disabled={!!locked} title={locked ?? undefined} data-testid="ai-your-model-pick">
        {PROVIDERS.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.auth}{snap.ask.installed[x.harness] ? '' : ' (not on this Mac)'}</option>)}
        <hr />
        {t.models.map((m) => <option key={m.id} value={m.id}>Mine · trained {trainedOn(m)}</option>)}
        {!t.using && <option value="own">Train your own · Tinker</option>}
      </select>
      {error && <div className="field-error">{error}</div>}
      {leaving && (
        <ConfirmSheet title={`Switch to ${aiName(leaving)}?`} action="Pause and Switch" kind="primary" testId="leave-own-confirm" onCancel={() => setLeaving(null)}
          onConfirm={() => { setLeaving(null); run(leaving); }}>
          Your own is still being trained. It pauses and keeps what it finished, so you can switch back and resume it.
        </ConfirmSheet>
      )}
    </>
  );
}

// The AI your model runs on when it isn't one you trained.
const theirs = (snap: Snapshot) => aiName(yourSettings(snap.ask.settings).provider);

export const usingModel = (t: TrainingState): TrainedModel | null => t.models.find((m) => m.id === t.using) ?? null;

// Shown with your own picked: the key it's trained with, and training itself. A run going shows where it is, a trained model
// when it was.
export function TrainRows({ snap, t, onOpen }: { snap: Snapshot; t: TrainingState; onOpen: () => void }) {
  const locked = useReadOnly();
  const [sheet, setSheet] = useState<null | 'add' | 'remove'>(null);
  const run = t.run;
  const last = t.models.at(-1);
  const at = run && (goingRun(run) || run.status === 'failed') ? run : null;
  const share = at ? stepShare(at.steps[currentStep(at)]) : null;
  const say = at ? `${at.status === 'paused' ? 'Paused · ' : at.status === 'failed' ? 'Stopped · ' : ''}${runWords(at)}` : last ? `Trained ${trainedOn(last, true)}` : t.key ? 'On your own messages' : 'Needs a Tinker API key';
  const what = <><span className="ai-row-main"><b>{last && !at ? 'Your trained model' : 'Training'}</b><span data-testid="train-row-status">{say}</span></span></>;
  return (
    <div className="ai-card-rows">
      <div className="ai-row" data-testid="tinker-key">
        <span className="ai-row-main"><b>Tinker API key</b><span>{t.key ? 'Added. Kept in your Keychain.' : 'Needed for training. Kept in your Keychain.'}</span></span>
        <Button size="small" onClick={() => setSheet(t.key ? 'remove' : 'add')} disabled={!!locked} title={locked ?? undefined} testAction={t.key ? 'tinker-key-remove' : 'tinker-key-add'}>{t.key ? 'Remove' : 'Add key…'}</Button>
      </div>
      {at || last ? (
        <button type="button" className="ai-row opens" onClick={onOpen} data-testid="train-row" data-action="train-open">
          {what}
          {at?.status === 'running' && <Spinner size={13} />}
          <Glyph name="chevronRight" size={12} className="grow-chevron" strokeWidth={2.2} />
          {at && share !== null && <span className="ai-row-bar"><ProgressBar value={share} small /></span>}
        </button>
      ) : (
        <div className="ai-row" data-testid="train-row">
          {what}
          <Button size="small" onClick={onOpen} disabled={!t.key} title={t.key ? undefined : 'It needs a Tinker API key first'} testAction="train-open">Train…</Button>
        </div>
      )}
      {sheet === 'add' && <TinkerKeySheet snap={snap} onClose={() => setSheet(null)} />}
      {sheet === 'remove' && (
        <ConfirmSheet title="Remove your Tinker API key?" action="Remove" testId="tinker-key-confirm" onCancel={() => setSheet(null)}
          onConfirm={() => void api.ask({ op: 'set-key', kind: 'tinker', key: null }).then(() => setSheet(null))}>
          {[goingRun(run) && 'The training under way stops until you add one again.', usingModel(t) && `Your model can’t answer without it, so Query a Past You goes back to ${theirs(snap)}.`,
            !goingRun(run) && !usingModel(t) && 'Training needs one. You can add it again any time.'].filter(Boolean).join(' ')}
        </ConfirmSheet>
      )}
    </div>
  );
}

// The key, tried with Tinker before it's kept: a wrong one is said here.
export function TinkerKeySheet({ snap, onClose }: { snap: Snapshot; onClose: () => void }) {
  return (
    <Sheet onClose={onClose} testId="tinker-key-sheet" width={440}>
      <h2>Add your Tinker API key</h2>
      <p>Tinker is where your model is trained, by Thinking Machines. Training is paid from your account there.</p>
      <div className="train-key-field">
        <KeyField snap={snap} kind="tinker" autoFocus check={() => api.train({ op: 'check-key' }).then((r) => (r.ok ? null : r.text))} onSaved={onClose} />
      </div>
      <div className="sheet-actions"><Button onClick={onClose}>Cancel</Button></div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- the page

// Kept while other pages are looked at: what's chosen so far, and Train again's settings page over a finished model.
let draft: TrainSettings | null = null;
let againOpen = false;

export function TrainPage({ snap, toolbar, onBack }: { snap: Snapshot; toolbar?: ReactNode; onBack: () => void }) {
  const t = useTraining(snap);
  const [again, setAgainNow] = useState(againOpen);
  const setAgain = (v: boolean) => {
    againOpen = v;
    setAgainNow(v);
  };
  const [past, onPast] = useScrolledPast();
  const run = t.run;
  const view = run && (goingRun(run) || run.status === 'failed') ? 'progress' : t.models.length && !again ? 'result' : 'settings';
  useEffect(() => {
    if (view === 'progress') setAgain(false);
  }, [view]);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [view]);
  const back = () => (view === 'settings' && t.models.length ? animate(() => setAgain(false), 'back') : onBack());
  const title = view === 'settings' ? 'Train your own' : view === 'result' ? 'Your model' : run!.status === 'failed' ? 'Training stopped' : run!.status === 'paused' ? 'Training is paused' : 'Training your model';
  return (
    <div className="column grouped" data-testid="train-page" data-view={view}>
      <div className="toolbar drag">
        <button className="icon-btn no-drag" onClick={back} title="Back" aria-label="Back" data-testid="train-back"><Glyph name="chevronLeft" size={16} /></button>
        <h1 className={`bar-title ${past ? '' : 'faded'}`}>{title}</h1><div className="spacer" />{toolbar}
      </div>
      <div className="scroll" onScroll={onPast} ref={scroll}>
        <div className="ai-page train-page">
          {view === 'progress' ? <Progress snap={snap} t={t} run={run!} title={title} />
            : view === 'result' ? <Result snap={snap} t={t} title={title} onAgain={() => animate(() => setAgain(true), 'forward')} />
              : <Settings snap={snap} t={t} title={title} />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- settings

function Settings({ snap, t, title }: { snap: Snapshot; t: TrainingState; title: string }) {
  const locked = useReadOnly();
  const [s, setNow] = useState<TrainSettings>(() => draft ?? t.models.at(-1)?.settings ?? TRAIN_DEFAULTS);
  const set = (patch: Partial<TrainSettings>) => setNow((x) => (draft = { ...x, ...patch }));
  const [survey, setSurvey] = useState<TrainSurvey | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [sheet, setSheet] = useState<null | 'people' | 'key' | 'retention'>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const look = () => {
    setFailed(null);
    void api.train({ op: 'survey' }).then((r) => ('error' in r ? setFailed(r.error) : setSurvey(r)));
  };
  useEffect(look, []);
  // Someone gone from the library since they were left out isn't counted as left out.
  const out = useMemo(() => new Set(survey ? survey.people.filter((p) => s.leaveOut.includes(p.id)).map((p) => p.id) : []), [survey, s.leaveOut]);
  const all = survey && enough(survey, { from: null, leaveOut: [] });
  const chosen = survey && enough(survey, s);
  const lede = 'A model that learns from your messages, for Query a Past You to run on.';

  const start = async (confirmed = false) => {
    if (!confirmed && !retentionOk(snap.ask.settings, TEACHER)) return setSheet('retention');
    setError(null);
    setStarting(true);
    const r = await api.train({ op: 'start', settings: s });
    setStarting(false);
    if (r.error) return setError(r.error);
    draft = null;
  };

  if (!survey) {
    return (
      <>
        <LargeTitle title={title} lede={lede} />
        {failed ? (
          <div className="train-note" data-testid="train-survey-failed"><Glyph name="warning" size={15} /><div><b>Your messages couldn’t be counted</b><p>{failed}</p><Button size="small" onClick={look}>Try again</Button></div></div>
        ) : <div className="train-wait" data-testid="train-counting"><Spinner size={14} />Counting your messages…</div>}
      </>
    );
  }
  if (!all!.ok) {
    return (
      <>
        <LargeTitle title={title} lede={lede} />
        <div className="train-note" data-testid="train-too-little"><Glyph name="bubbles" size={15} />
          <div><b>There isn’t enough to learn from yet</b><p>{enoughWords(all!)}</p><p>More messages in your library (Messages, WhatsApp, Instagram) would help. They’re in Sources.</p></div></div>
      </>
    );
  }
  const year = new Date().getFullYear();
  const lately = year - 2;
  const years = survey.years.filter((y) => y.replies > 0).map((y) => y.year).sort((a, b) => a - b);
  const e = estimate(s);
  const people = survey.people.filter((p) => p.practice).length;
  return (
    <>
      <LargeTitle title={title} lede={lede} />
      <Needs snap={snap} t={t} onKey={() => setSheet('key')} />

      <Group title="Learns from">
        <GroupRow title="Years" subtitle="One model covers every you in between." testId="train-years"
          trailing={<Picker value={s.from === null ? '' : String(s.from)} onChange={(v) => set({ from: v ? Number(v) : null })} label="Years it learns from" testId="train-from"
            options={[{ value: '', label: 'From the start' }, { value: String(lately), label: 'Last 3 years' }, ...years.slice(1).filter((y) => y !== lately).map((y) => ({ value: String(y), label: `From ${y}` }))]} />} />
        <GroupRow title="People" testId="train-people"
          subtitle={`${people} ${people === 1 ? 'person has' : 'people have'} enough messages. ${out.size ? `${out.size} left out.` : 'Leave anyone out.'}`}
          trailing={<Button size="small" onClick={() => setSheet('people')} testAction="train-choose-people">Choose…</Button>} />
      </Group>

      <Group title="Training">
        <GroupRow title="Size" subtitle="More examples take longer and use more of Codex."
          trailing={<Picker value={s.size} onChange={(v) => set({ size: v as TrainSettings['size'] })} label="Size" testId="train-size"
            options={(['standard', 'full'] as const).map((x) => ({ value: x, label: `${x === 'full' ? 'Full' : 'Standard'}, ${sizeWords(x)}` }))} />} />
        <GroupRow title="Tinker speed" subtitle={s.speed === 'paid' ? 'Paid from your Tinker balance.' : 'Slower. Tinker still asks for a balance above zero.'}
          trailing={<Picker value={s.speed} onChange={(v) => set({ speed: v as TrainSettings['speed'] })} label="Tinker speed" testId="train-speed"
            options={[{ value: 'paid', label: 'Paid, faster' }, { value: 'free', label: 'Free, slower' }]} />} />
        <button type="button" className="grow clickable train-fold" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced} data-testid="train-advanced">
          <Glyph name="chevronRight" size={11} strokeWidth={2.2} className={`train-chevron ${advanced ? 'open' : ''}`} />Advanced
        </button>
        {advanced && <>
          <GroupRow title="Rank" trailing={<Picker value={String(s.rank)} onChange={(v) => set({ rank: Number(v) as TrainSettings['rank'] })} label="Rank" testId="train-rank"
            options={[8, 16, 32, 64].map((n) => ({ value: String(n), label: String(n) }))} />} />
          <GroupRow title="Learning rate" trailing={<Picker value={String(s.rate)} onChange={(v) => set({ rate: Number(v) })} label="Learning rate" testId="train-rate"
            options={[...new Set([0.0001, 0.0002, 0.0003, 0.0005, 0.001, s.rate])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: String(n) }))} />} />
          <GroupRow title="Passes" trailing={<Picker value={String(s.passes)} onChange={(v) => set({ passes: Number(v) as TrainSettings['passes'] })} label="Passes" testId="train-passes"
            options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} />} />
        </>}
      </Group>

      <Group title="What leaves this Mac" testId="train-leaves">
        <GroupRow title="To OpenAI, through Codex" subtitle="The conversations it writes examples from, with other people’s messages in them." />
        <GroupRow title="To Thinking Machines, through Tinker" subtitle="The finished examples and, later, each chat with your model." />
        <label className="grow train-agree" data-testid="train-agree">
          <input type="checkbox" checked={agreed} onChange={(ev) => setAgreed(ev.target.checked)} disabled={!!locked} /><span>It’s OK to send these</span>
        </label>
      </Group>

      <div className="train-go">
        {chosen!.ok ? <>
          <div className="train-estimate"><b data-testid="train-estimate">{estimateWords(e)}</b>{estimateNote(e) && <p>{estimateNote(e)}</p>}</div>
          <Button kind="primary" size="large" ai disabled={!agreed || starting || !t.key || !canRun(snap) || !!locked} title={locked ?? undefined} onClick={() => void start()} testAction="train-start">{starting ? 'Starting…' : 'Train'}</Button>
        </> : (
          <div className="train-estimate" data-testid="train-chosen-too-little"><b>That leaves too little to learn from</b><p>{enoughWords(chosen!)} Go back further, or leave fewer people out.</p></div>
        )}
      </div>
      {error && <div className="field-error train-error" data-testid="train-error">{error}</div>}

      {sheet === 'people' && <PeopleSheet survey={survey} out={out} onChange={(leaveOut) => set({ leaveOut })} onClose={() => setSheet(null)} />}
      {sheet === 'key' && <TinkerKeySheet snap={snap} onClose={() => setSheet(null)} />}
      {sheet === 'retention' && (
        <RetentionSheet provider={TEACHER} confirmed={false} onClose={() => setSheet(null)}
          onConfirm={() => void api.ask({ op: 'confirm-retention', provider: TEACHER }).then(() => { setSheet(null); void start(true); })} />
      )}
    </>
  );
}

const canRun = (snap: Snapshot) => snap.settings.aiOn === true && !agentNeed(snap.ask, TEACHER);

// What has to be there before it can train, each with its way forward: AI on, Codex signed in, a key.
function Needs({ snap, t, onKey }: { snap: Snapshot; t: TrainingState; onKey: () => void }) {
  const need = agentNeed(snap.ask, TEACHER);
  return (
    <>
      {snap.settings.aiOn !== true ? (
        <div className="agent-need" data-testid="train-ai-off">
          <div className="agent-need-head"><Glyph name="warning" size={13} /><span>AI is off. Codex writes the examples, so it has to be on.</span></div>
          <div className="agent-need-actions"><Button size="small" ai onClick={() => void decideAi(snap, true)} testAction="train-ai-on">Turn On AI</Button></div>
        </div>
      ) : need && <AgentNeedNote snap={snap} need={need} />}
      {!t.key && (
        <div className="agent-need" data-testid="train-no-key">
          <div className="agent-need-head"><Glyph name="warning" size={13} /><span>It needs your Tinker API key.</span></div>
          <div className="agent-need-actions"><Button size="small" onClick={onKey} testAction="train-add-key">Add key…</Button></div>
        </div>
      )}
    </>
  );
}

// Everyone it could learn from, all in to start with: untick anyone to leave them out.
function PeopleSheet({ survey, out, onChange, onClose }: { survey: TrainSurvey; out: Set<string>; onChange: (leaveOut: string[]) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const find = q.trim().toLowerCase();
  const shown = survey.people.filter((p) => !find || p.name.toLowerCase().includes(find));
  const toggle = (id: string) => onChange(out.has(id) ? [...out].filter((x) => x !== id) : [...out, id]);
  return (
    <Sheet onClose={onClose} testId="train-people-sheet" width={420}>
      <h2>Who it learns from</h2>
      <p>Untick anyone to leave them out. Nothing with them is read, looked up or sent.</p>
      <input type="text" className="train-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search people" autoFocus data-testid="train-people-search" />
      <div className="train-people" role="group" aria-label="People">
        {shown.map((p) => (
          <label key={p.id} className="train-person" data-testid="train-person">
            <input type="checkbox" checked={!out.has(p.id)} onChange={() => toggle(p.id)} />
            <span className="truncate">{p.name}</span><span className="sub">{count(p.messages)}</span>
          </label>
        ))}
        {!shown.length && <div className="train-none">Nobody by that name</div>}
      </div>
      <div className="sheet-actions">
        <span className="train-left-out" data-testid="train-left-out">{out.size ? `${out.size} left out` : 'Everyone is in'}</span>
        {out.size > 0 && <Button onClick={() => onChange([])} testAction="train-everyone">Include everyone</Button>}
        <Button kind="primary" onClick={onClose} testAction="train-people-done">Done</Button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- how it's going

function Progress({ snap, t, run, title }: { snap: Snapshot; t: TrainingState; run: TrainRun; title: string }) {
  const locked = useReadOnly();
  const [stopping, setStopping] = useState(false);
  const now = currentStep(run);
  const running = run.status === 'running';
  const lede = running ? 'You can close the window: it keeps going in the menu bar. Quitting pauses it, and it carries on when Homecoming opens again.' : undefined;
  const so = [`${workedWords(run.worked)} so far`, run.asked > 0 && `${count(run.asked)} Codex ${run.asked === 1 ? 'message' : 'messages'}`, run.cost > 0 && `${dollars(run.cost)} at Tinker`].filter(Boolean).join(' · ');
  return (
    <>
      <LargeTitle title={title} lede={lede} />
      {!running && <Waiting snap={snap} t={t} run={run} />}
      <div className="group-box train-steps" data-testid="train-steps">
        {run.steps.map((s, i) => {
          const about = TRAIN_STEPS[i];
          const on = i === now && s.status !== 'done';
          const share = stepShare(s);
          return (
            <div key={s.id} className={`train-step ${s.status === 'done' ? 'done' : on ? 'on' : ''}`} data-testid={`train-step-${s.id}`} aria-current={on ? 'step' : undefined}>
              <span className="train-mark">{s.status === 'done' ? <Checkmark size={18} /> : on && running ? <Spinner size={16} /> : <i>{i + 1}</i>}</span>
              <div className="train-step-main">
                <div className="train-step-head"><b>{about.title}</b><span>{s.status === 'done' ? 'Done' : on ? s.note ?? (s.total ? `${count(s.done)} of ${count(s.total)}` : '') : ''}</span></div>
                <div className="train-step-where">{about.where}</div>
                {on && <>
                  <p>{about.what}</p>
                  <ProgressBar value={share ?? (running ? undefined : 0)} />
                  {running && leftWords(run.left) && <div className="train-step-left" data-testid="train-left">{leftWords(run.left)}</div>}
                </>}
                {s.id === 'train' && run.curve.length > 1 && <Curve curve={run.curve} />}
              </div>
            </div>
          );
        })}
      </div>
      <div className="train-foot">
        <span data-testid="train-so-far">{so}</span>
        <Button onClick={() => setStopping(true)} disabled={!!locked} testAction="train-stop">Stop and delete…</Button>
        {running && <Button onClick={() => void api.train({ op: 'pause' })} disabled={!!locked} testAction="train-pause">Pause</Button>}
      </div>
      {stopping && (
        <ConfirmSheet title="Stop and delete this training?" action="Stop and delete" testId="train-stop-confirm" onCancel={() => setStopping(false)}
          onConfirm={() => void api.train({ op: 'discard' }).then(() => setStopping(false))}>
          Everything it made so far is deleted, and training again starts from the beginning.{run.cost > 0 ? ' What Tinker charged isn’t given back.' : ''}
        </ConfirmSheet>
      )}
    </>
  );
}

// Why it isn't going, in a line, and what carries it on.
function Waiting({ snap, t, run }: { snap: Snapshot; t: TrainingState; run: TrainRun }) {
  const locked = useReadOnly();
  const [sheet, setSheet] = useState<null | 'key' | 'retention'>(null);
  const [error, setError] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  const p = run.pause;
  const resume = () => {
    setTrying(true);
    void api.train({ op: 'resume' }).then((r) => {
      setError(r.error ?? null);
      setTrying(false);
    });
  };
  const go = (label: string, primary = true) => <Button size="small" kind={primary ? 'primary' : 'default'} onClick={resume} disabled={trying || !!locked} testAction="train-resume">{label}</Button>;
  const why = run.status === 'failed' ? 'failed' : p?.why ?? 'you';
  const signing = snap.ask.signingIn?.codex;
  const act = why === 'failed' ? go('Try again')
    : why === 'signin' ? <>{agentNeed(snap.ask, TEACHER)?.kind === 'install' ? null : <SignInButton harness="codex" signing={signing} />}{go('Try again', false)}</>
      : why === 'tinker-key' ? (t.key ? go('Resume') : <Button size="small" kind="primary" onClick={() => setSheet('key')} disabled={!!locked} testAction="train-add-key">Add key…</Button>)
        : why === 'tinker-balance' ? <><Button size="small" onClick={openTinker} testAction="train-open-tinker">Open Tinker</Button>{go('Resume')}</>
          : why === 'ai-off' ? (snap.settings.aiOn !== true ? <Button size="small" kind="primary" ai onClick={() => void decideAi(snap, true)} testAction="train-ai-on">Turn On AI</Button>
            : !retentionOk(snap.ask.settings, TEACHER) ? <Button size="small" kind="primary" onClick={() => setSheet('retention')} testAction="train-check-settings">Check them…</Button> : go('Resume'))
            : why === 'limit' || why === 'network' || why === 'other' ? go('Try now', false) : go('Resume');
  const say = why === 'failed' ? 'Something went wrong, but what it finished is saved.' : pauseWords(p ?? { why: 'you', text: '' }, new Date());
  return (
    <div className={`train-note ${why}`} data-testid="train-waiting" data-why={why}>
      <Glyph name={why === 'you' || why === 'quit' ? 'moon' : why === 'limit' || why === 'network' ? 'clock' : 'warning'} size={15} />
      <div>
        <p className="train-why" data-testid="train-why">{say}</p>
        {why === 'failed' && run.error && <p className="train-detail selectable">{run.error}</p>}
        {error && error !== say && <p className="field-error">{error}</p>}
      </div>
      <div className="train-note-actions">{act}</div>
      {sheet === 'key' && <TinkerKeySheet snap={snap} onClose={() => setSheet(null)} />}
      {sheet === 'retention' && RETENTION[TEACHER] && (
        <RetentionSheet provider={TEACHER} confirmed={false} onClose={() => setSheet(null)}
          onConfirm={() => void api.ask({ op: 'confirm-retention', provider: TEACHER }).then(() => setSheet(null))} />
      )}
    </div>
  );
}

// How far off its guesses at your words are, a point a training step: one line, going down as it learns.
const W = 560, H = 132, L = 30, R = 34, T = 8, B = 18;
export function niceTicks(lo: number, hi: number): number[] {
  const span = Math.max(1e-6, hi - lo);
  const step = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5].find((x) => span / x <= 3) ?? 10;
  const from = Math.floor(lo / step) * step;
  return Array.from({ length: Math.ceil((hi - from) / step - 1e-9) + 1 }, (_, i) => Math.round((from + i * step) * 100) / 100);
}
function Curve({ curve }: { curve: TrainRun['curve'] }) {
  const [at, setAt] = useState<number | null>(null);
  const last = curve[curve.length - 1];
  const of = Math.max(last.of, last.k, 2);
  const losses = curve.map((c) => c.loss);
  const ticks = niceTicks(Math.min(...losses), Math.max(...losses));
  const [lo, hi] = [ticks[0], ticks[ticks.length - 1]];
  const x = (k: number) => L + ((k - 1) / (of - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / Math.max(1e-6, hi - lo)) * (H - T - B);
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setAt(curve.reduce((best, c, i) => (Math.abs(x(c.k) - px) < Math.abs(x(curve[best].k) - px) ? i : best), 0));
  };
  const c = at === null ? null : curve[Math.min(at, curve.length - 1)];
  return (
    <figure className="train-curve" data-testid="train-curve">
      <figcaption><b>How far off its guesses are</b><span>{c ? `Step ${c.k} of ${of}: ${c.loss.toFixed(2)}` : 'Lower is closer to how you write'}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`It started at ${curve[0].loss.toFixed(2)} and is at ${last.loss.toFixed(2)}, step ${last.k} of ${of}`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="train-grid" /><text x={L - 6} y={y(v) + 3.5} textAnchor="end">{v}</text></g>)}
        <text x={L} y={H - 3}>Step 1</text><text x={W - R} y={H - 3} textAnchor="end">{of}</text>
        <polyline points={curve.map((p) => `${x(p.k).toFixed(1)},${y(p.loss).toFixed(1)}`).join(' ')} className="train-line" />
        {c && <line x1={x(c.k)} x2={x(c.k)} y1={T} y2={H - B} className="train-cross" />}
        <circle cx={x((c ?? last).k)} cy={y((c ?? last).loss)} r={4} className="train-dot" />
        {!c && <text x={x(last.k) + 8} y={y(last.loss) + 3.5} className="train-now">{last.loss.toFixed(2)}</text>}
      </svg>
    </figure>
  );
}

// ---------------------------------------------------------------- how it did

let shownModel: string | null = null;

function Result({ snap, t, title, onAgain }: { snap: Snapshot; t: TrainingState; title: string; onAgain: () => void }) {
  const locked = useReadOnly();
  const [id, setIdNow] = useState(shownModel);
  const setId = (v: string) => setIdNow(shownModel = v);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const m = t.models.find((x) => x.id === id) ?? t.models[t.models.length - 1];
  const using = t.using === m.id;
  const use = (model: string | null) => void api.train({ op: 'use', model }).then((r) => setError(r.error ?? null));
  const learned = m.examples.decisions + m.examples.practice;
  return (
    <>
      <LargeTitle title={title} lede={`${TRAINED_NAME}, trained on ${trainedOn(m, true)}${learned ? ` from ${count(learned)} examples` : ''}.`} />
      {t.models.length > 1 && (
        <div className="train-which"><span>Shown</span><Picker value={m.id} onChange={setId} label="Which model" testId="train-which"
          options={[...t.models].reverse().map((x) => ({ value: x.id, label: `Trained ${trainedOn(x, true)}` }))} /></div>
      )}
      {m.scores && m.checked ? (
        <section className="group-box train-scores" data-testid="train-scores">
          <p className="train-verdict" data-testid="train-verdict">{verdict(m.scores, m.checked)}</p>
          <Bars name="Same decision and sounds like you" of="both" s={m.scores} main />
          <Bars name="Same decision" of="call" s={m.scores} />
          <Bars name="Sounds like you" of="voice" s={m.scores} />
          <p className="train-how">{m.checked} moments neither had seen, graded next to what you really sent.</p>
        </section>
      ) : <div className="train-note"><Glyph name="info" size={15} /><div><p>It wasn’t checked against Codex, so there are no scores.</p></div></div>}

      <div className="train-pick" role="radiogroup" aria-label="Query a Past You runs on" data-testid="train-pick">
        <Choice on={!using} title={`${using ? 'Go back to' : 'Keep'} ${theirs(snap)}`} sub="With your library, as now" onClick={() => use(null)} disabled={!!locked} testId="keep-ai" />
        <Choice on={using} title="Use mine" sub="For Query a Past You" onClick={() => use(m.id)} disabled={!!locked} testId="use-mine" />
      </div>
      <p className="train-pick-note">{using ? 'Query a Past You runs on your model.' : 'Nothing changes until you pick yours.'} You can switch any time in AI Settings.</p>
      {error && <p className="field-error train-error" data-testid="train-error">{error}</p>}

      <Compare key={m.id} model={m.id} />

      <div className="train-foot">
        <span>{[m.cost > 0 ? `${dollars(m.cost)} at Tinker` : m.settings.speed === 'free' ? 'Free at Tinker' : '', m.steps > 0 && `${count(m.steps)} training steps`].filter(Boolean).join(' · ')}</span>
        <Button onClick={() => setDeleting(true)} disabled={!!locked} testAction="train-delete">Delete this model…</Button>
        <Button onClick={onAgain} disabled={!!locked} testAction="train-again">Train again</Button>
      </div>
      {deleting && <DeleteSheet snap={snap} m={m} using={using} onClose={() => setDeleting(false)} />}
    </>
  );
}

function Choice({ on, title, sub, onClick, disabled, testId }: { on: boolean; title: string; sub: string; onClick: () => void; disabled: boolean; testId: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`train-choice ${on ? 'on' : ''}`} onClick={onClick} disabled={disabled} data-testid={testId}>
      <span className="train-radio" aria-hidden /><span><b>{title}</b><span>{sub}</span></span>
    </button>
  );
}

// Halves up, as said out loud: 0.575 is 57.499… to a computer.
const percent = (v: number) => Math.round(Math.round(v * 1000) / 10);

function Bars({ name, of, s, main }: { name: string; of: keyof TrainScore; s: NonNullable<TrainedModel['scores']>; main?: boolean }) {
  return (
    <div className={`train-bars ${main ? 'main' : ''}`} role="group" aria-label={name}>
      <span className="train-bars-name">{name}</span>
      {([['Yours', s.yours[of], 'yours'], ['Codex', s.codex[of], 'codex']] as const).map(([who, v, cls]) => (
        <div key={who} className="train-bar-row">
          <span>{who}</span><span className="train-bar"><i className={cls} style={{ width: `${v * 100}%` }} /></span><b data-testid={`score-${of}-${cls}`}>{percent(v)}%</b>
        </div>
      ))}
    </div>
  );
}

// Moments it was checked on, one at a time: the chat, what you really sent, and what each would have, without saying whose
// is whose until you've picked the one closer to you. Your picks are only for this look.
function Compare({ model }: { model: string }) {
  const [all, setAll] = useState<TrainCompare[] | null>(null);
  const [i, setI] = useState(0);
  const [picks, setPicks] = useState<Record<string, TrainSide>>({});
  useEffect(() => {
    let on = true;
    void api.train({ op: 'compare', model }).then((r) => on && setAll(Array.isArray(r) ? r : []));
    return () => {
      on = false;
    };
  }, [model]);
  if (!all?.length) return null;
  const c = all[i];
  const when = new Date(c.at);
  const step = (d: number) => setI((x) => (x + d + all.length) % all.length);
  const picked = picks[c.id];
  const times = (side: TrainSide) => Object.values(picks).filter((x) => x === side).length;
  return (
    <section className="group" data-testid="train-compare">
      <div className="group-title train-compare-head"><span>Compare</span>
        <span className="train-stepper">
          <button type="button" className="icon-btn" onClick={() => step(-1)} aria-label="Previous moment" data-testid="compare-previous"><Glyph name="chevronLeft" size={13} /></button>
          <span data-testid="compare-at">{i + 1} of {all.length}</span>
          <button type="button" className="icon-btn" onClick={() => step(1)} aria-label="Next moment" data-testid="compare-next"><Glyph name="chevronRight" size={13} /></button>
        </span>
      </div>
      <div className="group-box train-moment">
        {!Number.isNaN(when.getTime()) && <div className="train-when">{when.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</div>}
        <div className="train-chat selectable" data-testid="compare-chat">{c.chat.map((x, k) => <div key={k} className={`train-bubble ${x.who}`}>{x.text}</div>)}</div>
        <div className="train-answers">
          <Answer who="What you sent" text={c.real} me testId="compare-real" />
          {sidesOf(c.id).map((side, k) => (
            <Answer key={side} who={picked ? SIDE[side] : 'AB'[k]} text={c[side]} mine={picked === side} testId={`compare-${'ab'[k]}`}
              onPick={picked ? undefined : () => setPicks((was) => ({ ...was, [c.id]: side }))} />
          ))}
        </div>
        <p className="train-blind" data-testid="compare-say">{picked ? `${graded(c, picked)}Your picks so far: ${times('yours')} for yours, ${times('codex')} for Codex.` : 'Which is closer to you? Pick one to see whose it is.'}</p>
      </div>
    </section>
  );
}

const SIDE: Record<TrainSide, string> = { yours: 'Yours', codex: 'Codex' };
// What the check made of the same moment, once you've picked.
const graded = (c: TrainCompare, picked: TrainSide) => (!c.better ? '' : c.better === 'same' ? 'The grader called it even. ' : c.better === picked ? 'The grader agreed. ' : 'The grader picked the other one. ');

// onPick: whose it is isn't said yet, and the whole of it can be picked.
function Answer({ who, text, me, mine, onPick, testId }: { who: string; text: string; me?: boolean; mine?: boolean; onPick?: () => void; testId: string }) {
  const said = text.trim() ? text.split('\n').filter((x) => x.trim()) : ['(nothing)'];
  const inside = (
    <>
      <span className="train-answer-who">{who}{mine && <span className="train-picked">Your pick</span>}</span>
      {said.map((x, i) => <span key={i} className={`train-bubble ${me ? 'me' : 'as-you'} ${onPick ? '' : 'selectable'}`}>{x}</span>)}
    </>
  );
  return onPick
    ? <button type="button" className="train-answer pickable" onClick={onPick} aria-label={`${who}: ${said.join(' ')}. Closer to you`} data-testid={testId}>{inside}</button>
    : <div className="train-answer" data-testid={testId}>{inside}</div>;
}

// From Tinker and this Mac; should Tinker not do it, that's said, and it can go from this Mac alone.
function DeleteSheet({ snap, m, using, onClose }: { snap: Snapshot; m: TrainedModel; using: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [stuck, setStuck] = useState<{ error: string; here?: true } | null>(null);
  const go = (here?: boolean) => {
    setBusy(true);
    void api.train({ op: 'delete', model: m.id, ...(here ? { here } : {}) }).then((r) => {
      setBusy(false);
      if (r.error) setStuck({ error: r.error, here: r.here });
      else onClose();
    });
  };
  return (
    <Sheet onClose={onClose} testId="train-delete-sheet" width={380}>
      <h2>Delete this model?</h2>
      <p>It’s deleted from Tinker and from this Mac, and can’t be brought back.{using ? ` Query a Past You goes back to ${theirs(snap)}.` : ''}</p>
      {stuck && <p className="field-error" data-testid="train-delete-error">{stuck.error}</p>}
      <div className="sheet-actions">
        <Button onClick={onClose} testAction="confirm-cancel">Cancel</Button>
        {stuck?.here && <Button onClick={() => go(true)} disabled={busy} testAction="train-delete-here">From this Mac only</Button>}
        <Button kind="destructive" onClick={() => go()} disabled={busy} testAction="confirm">{busy ? 'Deleting…' : stuck ? 'Try again' : 'Delete'}</Button>
      </div>
    </Sheet>
  );
}
