// Sources' In Progress tab: your queue, in one list, by the step each source is on (added, asked for, ready, read), the
// furthest along first. Each row says its step, on a track of how far it's come, and has its next step on it; one that
// waits on a setup check has the check's fix as its next step (the check itself lives in Setup Checks). A row opens the
// source's page.

import { type ReactNode, useMemo, useState } from 'react';
import { READ_ONLY_NOTE, READ_ONLY_OK } from '../shared/status.ts';
import { ago } from '../shared/format.ts';
import { isAccount } from '../shared/catalog.ts';
import { byStep, listFor, needsYou, STEPS, stepsDone, stepWord } from '../shared/lists.ts';
import { progress, readyIn } from '../shared/progress.ts';
import { requestPlan } from '../shared/request_all.ts';
import type { Action, Snapshot, SourceView } from '../shared/types.ts';
import { api } from './api.ts';
import { SourceIcon } from './icons.tsx';
import { WaitClock } from './moments.tsx';
import { AgentButton } from './parts.tsx';
import { Button, GroupRow, ProgressBar, Spinner } from './ui.tsx';

const readingNow = (snap: Snapshot) => (id: string) => snap.jobs.some((j) => j.sourceIds?.includes(id));

export function InProgressPage({ snap, onOpen, onMore, onAskAll }: { snap: Snapshot; onOpen: (id: string) => void; onMore: () => void; onAskAll: () => void }) {
  const all = snap.sources;
  const rows = useMemo(() => byStep(listFor('progress', all)[0].rows, readingNow(snap)), [all, snap.jobs]);
  const now = new Date();
  const way = useMemo(() => new Map(progress(all, now).waiting.map((w) => [w.id, w])), [all]); // eslint-disable-line react-hooks/exhaustive-deps
  // Those to ask for: Ask for Everything (request_all.tsx) does them together.
  const plan = useMemo(() => requestPlan(all), [all]);
  const toAsk = plan.claude.length + plan.signIn.length + plan.email.length;
  return (
    <div className="overview in-progress" data-testid="in-progress">
      {rows.length > 0 && (
        <section className="group" data-testid="queue">
          <h3 className="group-title with-actions"><span className="quiet">{rows.length > 1 ? 'Closest to done first' : ''}</span>
            {toAsk > 1 && (
              <span className="group-actions" data-testid="queue-several"><Button size="small" onClick={onAskAll} testAction="queue-ask-all">Ask for All {toAsk}…</Button></span>
            )}</h3>
          <div className="group-box">
            {rows.map((v) => <QueueRow key={v.id} snap={snap} v={v} onOpen={onOpen} now={now} wait={way.get(v.id)} />)}
          </div>
        </section>
      )}
      {!rows.length && (
        <div className="empty appear" data-testid="progress-empty"><h2>Nothing in progress</h2>What you add comes here until it's in your library.
          <div style={{ marginTop: 12 }}><Button size="small" onClick={onMore} testAction="progress-empty-more">Add More</Button></div></div>
      )}
    </div>
  );
}

// The next step of a source that waits on a setup check: the check's fix (Full Disk Access: Open System Settings…). One
// whose fix asks something first, or has none to press, is shown in Setup Checks.
function CheckStep({ snap, id, onOpen }: { snap: Snapshot; id: string; onOpen: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const a = snap.sources.find((s) => s.id === id)?.actions.find((x) => x.primary && !x.input && !x.confirm);
  const locked = !!a && snap.readOnly && !snap.demo && !READ_ONLY_OK.has(a.id);
  return (
    <span className="q-next" data-testid="check-step" onClick={(e) => e.stopPropagation()}>
      {a ? <Button size="small" disabled={busy || locked} title={locked ? READ_ONLY_NOTE : undefined} testAction={a.id}
        onClick={() => { setBusy(true); void api.action(id, a.id).finally(() => setBusy(false)); }}>{a.label}</Button>
        : <Button size="small" onClick={() => onOpen(id)} testAction="show-check">Show in Setup Checks</Button>}
    </span>
  );
}

// The track: a mark a step, and the step it's on. One on this Mac or the iPhone has two, added and read.
function Track({ v, reading }: { v: SourceView; reading: boolean }) {
  const n = stepsDone(v, reading);
  const word = stepWord(n);
  const steps = isAccount(v) ? STEPS.map((s, i) => ({ s, fill: i < Math.floor(n) ? 'd' : i < n ? 'h' : '' }))
    : [{ s: STEPS[0], fill: 'd' }, { s: STEPS[3], fill: n >= 4 ? 'd' : n > 3 ? 'h' : '' }];
  return (
    <div className="q-track" data-testid="q-track" data-step={word} aria-label={`${word}, of ${steps.map((x) => x.s).join(', ')}`}>
      {steps.map((x) => <i key={x.s} className={x.fill} title={x.s} />)}<span>{word}</span>
    </div>
  );
}

// On its way and not needing you: nothing to do but wait, so no button for what its page offers meanwhile.
const MEANWHILE = new Set(['open', 'open-download', 'add-file', 'open-inbox', 'mark-requested', 'cancel-job', 'agent-stop', 'agent-no-checks', 'recheck']);

// A row's next step, on the row: what its page would do first. One that asks for something first (a password, a file,
// a yes) opens its page, where that's asked; Do It for Me asks the first time, as its page does. One asked for and due
// goes to where it's downloaded: its file comes in from Downloads by itself.
function NextStep({ snap, v, onOpen }: { snap: Snapshot; v: SourceView; onOpen: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const a = (v.onTheWay && v.actions.find((x) => x.id === 'open-download')) || v.actions.find((x) => x.primary) || null;
  if (!a || (v.section === 'working' && !needsYou(v) && MEANWHILE.has(a.id))) return null;
  const locked = snap.readOnly && !snap.demo && !READ_ONLY_OK.has(a.id);
  const asks = !!a.input || !!a.confirm || a.id === 'open-inbox' || a.id === 'draft-request';
  const go = (x: Action) => {
    if (asks) return onOpen(v.id);
    setBusy(true);
    void api.action(v.id, x.id).finally(() => setBusy(false));
  };
  const second = a.id === 'open' ? v.actions.find((x) => x.id === 'mark-requested') : undefined; // opened it and asked: say so
  return (
    <span className="q-next" onClick={(e) => e.stopPropagation()}>
      {a.id === 'agent-request' || a.id === 'agent-download' || a.id === 'agent-continue'
        ? <AgentButton snap={snap} id={v.id} action={a} size="small" />
        : <Button size="small" kind={needsYou(v) ? 'primary' : 'default'} ai={a.ai} disabled={busy || locked} title={locked ? READ_ONLY_NOTE : undefined}
          onClick={() => go(a)} testAction={a.id}>{a.label}{asks && !/(…|\.\.\.)$/.test(a.label) ? '…' : ''}</Button>}
      {second && <Button size="small" disabled={busy || (snap.readOnly && !snap.demo)} onClick={() => go(second)} testAction={second.id}>{second.label}</Button>}
    </span>
  );
}

// A row with its next step on it: a source in In Progress (with its track), and a check in Setup Checks (setup_checks.tsx;
// unlocks: the sources it holds up).
export function QueueRow({ snap, v, onOpen, now, wait, unlocks = [] }: { snap: Snapshot; v: SourceView; onOpen: (id: string) => void; now: Date;
  wait?: ReturnType<typeof progress>['waiting'][number]; unlocks?: SourceView[] }) {
  // The dot marks each row that needs you: something's stuck, or ready.
  const side = needsYou(v) ? <span className="status-dot needs" role="img" aria-label="Needs you" data-testid="needs-dot" />
    : v.waiting ? <WaitClock size={15} started={v.requestedAt} /> : v.section === 'working' ? <Spinner size={13} /> : null;
  const status = wait && v.requestedAt && !needsYou(v) ? `Asked ${ago(v.requestedAt, now)} · ${readyIn(wait, now)}` : v.status;
  const check = v.group === 'setup';
  const reading = readingNow(snap)(v.id);
  // A check that's set, or waits on another, has nothing to press here.
  const next = check && (v.section !== 'todo' || v.blockedBy) ? null
    : v.blockedBy ? <CheckStep snap={snap} id={v.blockedBy} onOpen={onOpen} /> : <NextStep snap={snap} v={v} onOpen={onOpen} />;
  return (
    <GroupRow testId={`row-${v.id}`} onClick={() => onOpen(v.id)} icon={<SourceIcon id={v.id} group={v.group} size={28} />}
      title={<>{v.name}{v.tag && <span className="tag">{v.tag}</span>}</>}
      subtitle={<>
        {status}
        {v.warnings[0] && <div className="warn">{v.warnings[0]}</div>}
        {unlocks.length > 0 && <div className="unlocks">Unlocks {unlocks.map((u) => u.name).join(', ')}</div>}
        {!check && <Track v={v} reading={reading} />}
        {!check && !isAccount(v) && v.section === 'working' && !v.waiting && !v.needsYou && <div className="more-bar"><ProgressBar value={v.progress} small /></div>}
      </>}
      trailing={next || side ? <>{next}{side}</> : undefined} />
  );
}
