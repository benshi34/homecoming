// Sources' Add More tab: a search bar over every source there is and, until something's searched for, what you could
// add: what you clearly use, what's on this Mac, your iPhone, your accounts, what turned up in your data, and the
// optional ones. hub.tsx draws the search, what you clearly use and what's in your data; one that isn't listed is added
// by name from there. Add puts a source in your queue, In Progress, and you stay here (queue.ts); a row opens its page.

import { type ReactNode, useMemo } from 'react';
import { listFor } from '../shared/lists.ts';
import type { Snapshot, SourceView } from '../shared/types.ts';
import { Hub } from './hub.tsx';
import { Glyph, SourceIcon } from './icons.tsx';
import { addToQueue } from './queue.ts';
import { Button, GroupRow, useReadOnly } from './ui.tsx';

export function AddMorePage({ snap, onOpen, onAddOther }: { snap: Snapshot; onOpen: (id: string) => void; onAddOther: (q?: string) => void }) {
  const all = snap.sources;
  const [ready, optional] = useMemo(() => listFor('more', all), [all]);
  const locked = useReadOnly();
  const mac = ready.rows.filter((v) => v.group === 'mac');
  const phone = ready.rows.filter((v) => v.group === 'iphone');
  const accounts = ready.rows.filter((v) => v.group !== 'mac' && v.group !== 'iphone');
  const section = (title: string, key: string, rows: SourceView[]): ReactNode => rows.length > 0 && (
    <section className="group" data-group={title}>
      <h3 className="group-title with-actions">{title} <span className="group-n">{rows.length}</span>
        {rows.length > 1 && <span className="group-actions"><Button size="small" disabled={!!locked} title={locked ?? undefined}
          onClick={(e) => void addToQueue(rows.map((v) => v.id), e?.currentTarget.closest('.group')?.querySelector('.grow-icon'))} testAction={`add-all-${key}`}>Add All {rows.length}</Button></span>}</h3>
      <div className="group-box">{rows.map((v) => <AddRow key={v.id} v={v} onOpen={onOpen} locked={locked} />)}</div>
    </section>
  );
  const nothing = !ready.rows.length && !optional.rows.length;
  return (
    <div className="overview add-more" data-testid="add-more">
      <Hub snap={snap} embedded onOpen={onOpen} onAddOther={onAddOther}
        before={<>
          {section('On this Mac', 'mac', mac)}
          {section('Your iPhone', 'iphone', phone)}
          {section('Your accounts', 'accounts', accounts)}
          {nothing && <div className="more-caught-up" data-testid="more-caught-up">Everything suggested is in your queue or your library. Search above for any other source.</div>}
        </>}
        after={section('Optional', 'optional', optional.rows)} />
    </div>
  );
}

// One you could add: what it is, and Add. The row opens its page.
export function AddRow({ v, onOpen, locked }: { v: SourceView; onOpen: (id: string) => void; locked: string | null }) {
  return (
    <GroupRow testId={`row-${v.id}`} onClick={() => onOpen(v.id)} icon={<SourceIcon id={v.id} group={v.group} size={28} />}
      title={<>{v.name}{v.tag && <span className="tag">{v.tag}</span>}</>}
      subtitle={v.blurb || v.status}
      trailing={<span onClick={(e) => e.stopPropagation()}><Button size="small" disabled={!!locked} title={locked ?? undefined}
        onClick={(e) => void addToQueue([v.id], e?.currentTarget.closest('.grow')?.querySelector('.grow-icon'))} testAction="add"><Glyph name="plus" size={11} strokeWidth={2.4} />Add</Button></span>} />
  );
}
