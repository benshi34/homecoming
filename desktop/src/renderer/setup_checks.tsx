// Setup Checks: the settings on this Mac and your accounts that let sources be read, and keep their history from being
// deleted. Laid out as In Progress is: a row each, with its next step on it, and what it unlocks; a row opens its page.
// What's set is out of the way under them, a slim stack that opens.

import { type ReactNode, useMemo, useState } from 'react';
import { listFor } from '../shared/lists.ts';
import type { Snapshot, SourceView } from '../shared/types.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { QueueRow } from './in_progress.tsx';
import { LargeTitle } from './parts.tsx';
import { animate } from './ui.tsx';

const SET = 'All set';

export function SetupChecksPage({ snap, onOpen }: { snap: Snapshot; onOpen: (id: string) => void }) {
  const all = snap.sources;
  const groups = useMemo(() => listFor('setup', all), [all]);
  const now = new Date();
  const row = (v: SourceView) => <QueueRow key={v.id} snap={snap} v={v} onOpen={onOpen} now={now} unlocks={all.filter((s) => s.blockedBy === v.id && s.group !== 'setup')} />;
  const left = groups.filter((g) => g.title !== SET && g.rows.length);
  const set = groups.find((g) => g.title === SET)?.rows ?? [];
  return (
    <div className="overview in-progress" data-testid="setup-checks">
      <LargeTitle title="Setup Checks" lede="What lets sources be read, and keeps their history from being deleted." />
      {left.map((g) => (
        <section className="group" key={g.title} data-group={g.title}>
          <h3 className="group-title">{g.title} <span className="group-n">{g.rows.length}</span></h3>
          <div className="group-box">
            {g.rows.map(row)}
          </div>
        </section>
      ))}
      {set.length > 0 && <AllSet rows={set} row={row} alone={!left.length} />}
    </div>
  );
}

// What's set: one slim row, the rest of the stack peeking out from under it, until it's opened. With nothing left to do
// it's the page, so it's open.
function AllSet({ rows, row, alone }: { rows: SourceView[]; row: (v: SourceView) => ReactNode; alone: boolean }) {
  const [picked, setPicked] = useState<boolean | null>(null);
  const open = picked ?? alone;
  const flip = () => animate(() => setPicked(!open));
  return (
    <section className="group all-set" data-group={SET} data-open={open}>
      {open ? (
        <>
          <h3 className="group-title with-actions">{SET} <span className="group-n">{rows.length}</span>
            {!alone && <span className="group-actions"><button type="button" className="link-btn" onClick={flip} data-testid="all-set-hide">Hide</button></span>}</h3>
          <div className="group-box">{rows.map(row)}</div>
        </>
      ) : (
        <button type="button" className={`set-stack ${rows.length > 1 ? 'deep' : ''}`} onClick={flip} aria-expanded={false} data-testid="all-set">
          <span className="set-icons" aria-hidden>{rows.slice(0, 6).map((v) => <SourceIcon key={v.id} id={v.id} group={v.group} size={22} />)}</span>
          <span className="set-n">{rows.length} all set</span>
          <Glyph name="chevronDown" size={13} />
        </button>
      )}
    </section>
  );
}
