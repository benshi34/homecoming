// The Setup Assistant's iPhone page. Names come from your contacts, and an iPhone's are the ones kept up to date: so it's
// all of it (a backup, read in the background), or only the contacts, which takes a minute. One is picked, then it's one
// thing to do at a time, each with a picture of what to press (iphone_pictures.tsx). Later is fine, once it's said what goes
// missing meanwhile.

import { useState } from 'react';
import { READ_ONLY_NOTE, READ_ONLY_OK } from '../shared/status.ts';
import type { Snapshot, SourceView } from '../shared/types.ts';
import { api } from './api.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { PhonePicture, type PhoneShot } from './iphone_pictures.tsx';
import { PasswordForm, PhoneParts } from './parts.tsx';
import { Banner, Button, Checkmark, Group, Hero, ProgressBar, Sheet, Spinner, StatusGlyph } from './ui.tsx';

export type Way = 'backup' | 'contacts';
export interface PhoneAt { way: Way | null; at: number } // no way yet: picking one. at: which of its steps

interface HowTo { shot: PhoneShot; title: string; text: string }
const HOW: Record<Way, HowTo[]> = {
  contacts: [
    { shot: 'lists', title: 'Open Contacts, then tap Lists', text: 'On your iPhone. Lists is at the top left.' },
    { shot: 'hold', title: 'Hold your finger on All Contacts', text: 'Keep it there until a menu opens.' },
    { shot: 'menu', title: 'Tap Export', text: 'It’s in the menu that opened.' },
    { shot: 'done', title: 'Tap Done', text: 'It’s at the top right. Leave everything ticked.' },
    { shot: 'airdrop', title: 'Tap AirDrop', text: 'It’s the first one in the row of apps.' },
    { shot: 'mac', title: 'Tap this Mac', text: 'Your contacts show up here by themselves.' },
  ],
  backup: [
    { shot: 'cable', title: 'Plug your iPhone into this Mac', text: 'Unlock it. If it asks, tap Trust.' },
    { shot: 'finder', title: 'Click your iPhone in Finder', text: 'It’s on the left, under Locations.' },
    { shot: 'encrypt', title: 'Tick Encrypt local backup', text: 'Pick a password you’ll remember. You’ll type it here next.' },
    { shot: 'now', title: 'Click Back Up Now', text: 'Keep it plugged in until it’s done.' },
  ],
};

// The backup has something for you to do: none yet, one to read, or a read to try again.
const toDo = (v: SourceView) => v.section === 'todo' || !!v.needsYou || (v.section === 'done' && !!v.actions.find((a) => a.id === 'iphone-run')?.primary);
const has = (v: SourceView) => v.records > 0 || (v.section === 'working' && !v.needsYou);
// Neither the backup nor its contacts are in, or on their way: the page still has something to do.
export const iphoneToDo = (backup: SourceView, contacts: SourceView) => backup.section !== 'unavailable' && toDo(backup) && !has(backup) && !has(contacts);
// How many steps the way picked still takes: none once it's there (a backup to read, or contacts that are in).
export const phoneSteps = (way: Way | null, backup: SourceView, contacts: SourceView) =>
  (way === 'backup' ? (toDo(backup) && backup.steps ? HOW.backup.length : 0) : way === 'contacts' && !contacts.records ? HOW.contacts.length : 0);

const lockTitle = (locked: boolean) => (locked ? READ_ONLY_NOTE : undefined);

export function IphoneStep({ snap, v, next, phone, pick }: { snap: Snapshot; v: (id: string) => SourceView; next: () => void; phone: PhoneAt; pick: (w: Way) => void }) {
  const backup = v('iphone_backup');
  const contacts = v('iphone_vcard');
  const none = backup.section === 'unavailable'; // no iPhone, said here before
  const locked = snap.readOnly && !snap.demo;
  const note = locked && <div className="note" data-testid="iphone-locked"><Glyph name="info" size={13} /><span>{READ_ONLY_NOTE}</span></div>;
  if (none || !phone.way) return (
    <>
      <Hero icon={<SourceIcon id="iphone_backup" size={64} />} title="Add your iPhone" badge={none ? undefined : 'Highly Recommended'}>
        Without it, your messages may only show a number, not a name.
      </Hero>
      {none ? (
        <div className="group-box" style={{ marginTop: 22 }} data-testid="iphone-status">
          <div className="status-box"><div className="big" data-testid="status">{backup.status}</div></div>
          <div className="actions"><Button onClick={() => void api.action('iphone_backup', 'unskip')} disabled={locked} title={lockTitle(locked)} testAction="unskip">Include It Again</Button></div>
        </div>
      ) : (
        <>
          <div className="ip-ways">
            <WayCard way="backup" onPick={pick} icon="iphone_backup" title="Your whole iPhone" view={backup} text="Contacts, messages, calls and Health." small="With a cable, about half an hour" best />
            <WayCard way="contacts" onPick={pick} icon="iphone_vcard" title="Just your contacts" view={contacts} text="So your messages have names." small="With AirDrop, about a minute" />
          </div>
          {iphoneToDo(backup, contacts) && (
            <div className="ip-none"><Button kind="plain" onClick={() => void api.action('iphone_backup', 'skip', { reason: 'No iPhone', quiet: true }).then(next)} testAction="iphone-none" disabled={locked} title={lockTitle(locked)}>I Don’t Have an iPhone</Button></div>
          )}
        </>
      )}
      {note}
    </>
  );
  const steps = phoneSteps(phone.way, backup, contacts);
  const at = Math.min(phone.at, steps - 1);
  return (
    <>
      {!steps ? (phone.way === 'backup' ? <Backup view={backup} locked={locked} /> : <ContactsIn view={contacts} />) : (
        <div className="ip-how" data-testid="iphone-how" data-way={phone.way} data-at={at + 1}>
          <h1>{HOW[phone.way][at].title}</h1>
          <p>{HOW[phone.way][at].text}</p>
          <PhonePicture key={at} of={HOW[phone.way][at].shot} mac={snap.macName} />
          {HOW[phone.way][at].shot === 'finder' && <div className="ip-act"><Button onClick={() => openFinder(locked)} testAction="open-app">Open Finder</Button></div>}
          {at === steps - 1 && (phone.way === 'backup' ? <BackupWait view={backup} locked={locked} /> : <ContactsWait view={contacts} locked={locked} />)}
          <span className="dots ip-dots" role="img" aria-label={`Step ${at + 1} of ${steps}`}>{HOW[phone.way].map((h, i) => <i key={h.shot} className={i === at ? 'on' : ''} />)}</span>
        </div>
      )}
      {note}
    </>
  );
}

function WayCard({ way, onPick, icon, title, text, small, view, best }: {
  way: Way; onPick: (w: Way) => void; icon: string; title: string; text: string; small: string; view: SourceView; best?: boolean;
}) {
  const state = view.records > 0 ? <Checkmark size={20} /> : view.section === 'working' && !view.needsYou && view.id === 'iphone_backup' ? <Spinner size={16} /> : null;
  return (
    <button type="button" className="ip-way" onClick={() => onPick(way)} data-testid={`iphone-way-${way}`}>
      <span className="ip-way-top"><SourceIcon id={icon} size={46} />{state ?? (best && <em>Best</em>)}</span>
      <b>{title}</b>
      <span>{text}</span>
      <small>{small}</small>
    </button>
  );
}

// Off to make a backup: it's one you're adding, so In Progress has it from here on, wherever this page is left.
function openFinder(locked: boolean) {
  if (!locked) void api.action('iphone_backup', 'queue', { quiet: true });
  void api.action('iphone_backup', 'open-app');
}

// The last step's: looked for here, and gone on from by itself once it's there.
function BackupWait({ view, locked }: { view: SourceView; locked: boolean }) {
  return (
    <div className="ip-wait" data-testid="iphone-status">
      <Spinner size={14} /><span data-testid="status">Waiting for the backup…</span>
      <Button onClick={() => void api.action('iphone_backup', 'recheck')} disabled={locked && !READ_ONLY_OK.has('recheck')} testAction="recheck" title={view.status}>Check Again</Button>
    </div>
  );
}
// Taken from Downloads as they land there.
function ContactsWait({ view, locked }: { view: SourceView; locked: boolean }) {
  const reading = view.section === 'working' && !view.needsYou;
  return (
    <div className="ip-wait" data-testid="contacts-status">
      {view.needsYou ? <Glyph name="warning" size={16} /> : <Spinner size={14} />}
      <span>{view.needsYou ? view.status : reading ? 'Adding your contacts…' : 'Waiting for your contacts…'}</span>
      <Button onClick={() => void api.action('iphone_vcard', 'add-file')} disabled={locked} title={lockTitle(locked)} testAction="contacts-file">Choose File…</Button>
    </div>
  );
}
const ContactsIn = ({ view }: { view: SourceView }) => (
  <div className="ip-in" data-testid="contacts-status"><Checkmark size={72} /><h1>Your contacts are in</h1><p>{view.records === 1 ? '1 contact' : `${view.records.toLocaleString()} contacts`}</p></div>
);

// The backup, once there's one on this Mac: its password, reading it, and what came of it.
function Backup({ view, locked }: { view: SourceView; locked: boolean }) {
  const [busy, setBusy] = useState(false);
  const off = (id: string) => locked && !READ_ONLY_OK.has(id);
  const pw = view.actions.find((a) => a.id === 'iphone-run');
  const forget = view.actions.find((a) => a.id === 'forget-phone');
  const act = toDo(view);
  const reading = view.section === 'working' && !view.needsYou;
  // Over what was read from another device: asked first, as its page does (status.ts), with Take It Out.
  const [asking, setAsking] = useState<{ password?: string } | null>(null);
  const read = (password?: string, confirmed = false) => {
    if (pw?.confirm && !confirmed) return setAsking({ password });
    setBusy(true);
    void api.action('iphone_backup', 'iphone-run', { ...(password ? { password } : {}), ...(confirmed ? { confirmed } : {}) }).finally(() => setBusy(false));
  };
  const press = (id: string) => (id === 'open-app' ? openFinder(locked) : void api.action(id === 'open-fda-settings' ? 'fda' : 'iphone_backup', id));
  return (
    <>
      <Hero icon={<SourceIcon id="iphone_backup" size={64} />} title={act && pw?.input === 'password' ? 'Type your backup’s password' : reading ? 'Your iPhone is coming in' : view.section === 'done' ? 'Your iPhone is in' : 'Your iPhone'} />
      <div className="group-box" style={{ marginTop: 22 }} data-testid="iphone-status">
        <div className="status-box">
          <div style={{ marginTop: 1 }}>{view.section === 'done' ? <Checkmark size={20} /> : <StatusGlyph section={view.section} needsYou={view.needsYou} size={20} />}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="big" data-testid="status">{view.status}</div>
            {view.detail && <div className="pre">{view.detail}</div>}
            {reading && <><ProgressBar /><div className="pre">It keeps going in the background. Continue whenever you like.</div></>}
          </div>
        </div>
        {act && pw && !pw.input && <div className="actions"><Button kind="primary" onClick={() => read()} disabled={busy || off('iphone-run')} title={lockTitle(off('iphone-run'))} testAction="iphone-run">{pw.label}</Button></div>}
        {act && !pw && (
          <div className="actions">
            {view.actions.filter((a) => a.id !== 'skip' && a.id !== 'forget-phone').map((a) => (
              <Button key={a.id} kind={a.primary ? 'primary' : 'default'} onClick={() => press(a.id)} testAction={a.id} disabled={off(a.id)} title={lockTitle(off(a.id))}>{a.label}</Button>
            ))}
          </div>
        )}
      </div>
      {act && pw?.input === 'password' && <Group title="Unlock the backup"><PasswordForm onSubmit={(p) => read(p)} busy={busy || locked} /></Group>}
      {forget && view.notes?.map((n) => <div key={n} className="note" data-testid="iphone-other"><Glyph name="warning" size={13} /><span>{n}</span></div>)}
      {asking && (
        <Sheet onClose={() => setAsking(null)} testId="confirm">
          <h2>Read Backup?</h2>
          <p>{pw?.confirm}</p>
          <div className="sheet-actions">
            <Button onClick={() => setAsking(null)}>Cancel</Button>
            {forget && <Button kind="destructive" onClick={() => { setAsking(null); void api.action('iphone_backup', 'forget-phone', { confirmed: true }); }} testAction="forget-phone">Take It Out First</Button>}
            <Button kind="primary" onClick={() => { const x = asking; setAsking(null); read(x.password, true); }} testAction="iphone-run-anyway">Read Anyway</Button>
          </div>
        </Sheet>
      )}
      {view.warnings.map((w) => <div key={w} style={{ marginTop: 12 }}><Banner kind="warning">{w}</Banner></div>)}
      {view.section === 'done' && !act && <PhoneParts view={view} />}
    </>
  );
}

// Going on with neither: what that means, once, and the one-minute way there.
export function NoContactsSheet({ onClose, onContacts, onLater }: { onClose: () => void; onContacts: () => void; onLater: () => void }) {
  return (
    <Sheet onClose={onClose} testId="no-contacts" width={420}>
      <h2>Add your contacts first?</h2>
      <p>We highly recommend it. Without your iPhone’s contacts, Ask and Query a Past You may not know who you’re talking about. Just the contacts takes about a minute.</p>
      <div className="sheet-actions">
        <Button onClick={onLater} testAction="iphone-later">Later</Button>
        <Button kind="primary" onClick={onContacts} testAction="iphone-contacts">Add Just My Contacts</Button>
      </div>
    </Sheet>
  );
}
