// General's parts about you and this Mac (general.tsx): who you are (seen and changed here, with any new finds to look
// at), the region your phone numbers are in, your iPhone, the browsers it reads and opens pages in, and whether documents
// only in the cloud are read. Everything starts as what was found; a choice here replaces it
// (src/shared/setup.ts).

import { useEffect, useState } from 'react';
import type { Settings, Snapshot } from '../shared/types.ts';
import { api } from './api.ts';
import { GlyphTile } from './icons.tsx';
import { forgetPicker, IdentityPicker } from './parts.tsx';
import { Button, Group, GroupRow, Toggle, useReadOnly } from './ui.tsx';

const REGION = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();
const regionName = (r: string) => REGION?.of(r) ?? r;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const set = (patch: Partial<Settings>) => void api.settings(patch);

export function Picker({ value, onChange, options, label, testId }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[];
  label: string; testId?: string }) {
  const locked = useReadOnly(); // read-only mode: nothing is saved
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} data-testid={testId} disabled={!!locked} title={locked ?? undefined}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

// Who you are, open to change: kept open, with what's ticked and typed in it, while another page is looked at, until
// it's saved or closed with Done.
let youOpen = false;
const YOU = 'general';

// editing: who you are is open to change (Up next or a notification brought you here for it); onEdited: it's closed again.
export function You({ snap, editing, onEdited }: { snap: Snapshot; editing?: boolean; onEdited?: () => void }) {
  const id = snap.identity;
  // New addresses or accounts turned up in what came home: to look at, here.
  const check = snap.sources.find((v) => v.id === 'identity');
  const fresh = check?.section === 'todo' && check.status.endsWith('found');
  const [open, setOpenNow] = useState(!!editing || youOpen);
  const setOpen = (v: boolean) => {
    youOpen = v;
    setOpenNow(v);
  };
  const locked = useReadOnly();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (editing) setOpen(true);
  }, [editing]);
  const close = () => {
    forgetPicker(YOU);
    setOpen(false);
    onEdited?.();
  };
  const save = (identity: unknown, dismissed: unknown) => {
    setBusy(true);
    setError(null);
    void api.action('identity', 'save-identity', { identity, dismissed }).then((r) => {
      setBusy(false);
      if (r.ok !== false) close();
      else if (r.error && r.error !== 'read-only') setError(r.error);
    });
  };
  const phone = snap.setup.phone;
  const parts = id ? [id.names[0], id.emails.length && plural(id.emails.length, 'email address', 'email addresses'), id.phones.length && plural(id.phones.length, 'phone number'),
    id.usernames.length && plural(id.usernames.length, 'username')].filter(Boolean) : [];
  const mac = phone?.mac;
  const regions = phone?.regions ?? [];
  return (
    <Group title="You" why="So Homecoming knows which messages, emails and posts are yours.">
      <GroupRow icon={<GlyphTile glyph="person" color="blue" />} title={id?.names[0] ?? 'Who you are'} chevron={false} testId="setup-identity"
        subtitle={<>{parts.length > 1 ? parts.slice(1).join(' · ') : id ? 'No addresses or numbers yet' : snap.probeTime ? 'Not set yet' : CHECKING}
          {fresh && <><br /><span className="warn-text" data-testid="setup-identity-new">{check!.status}: are they yours?</span></>}</>}
        trailing={open ? <span style={{ display: 'flex', gap: 8 }}>
          <Button size="small" onClick={close} testAction="setup-identity-close">Cancel</Button>
          <Button size="small" kind="primary" disabled={busy || !!locked} title={locked ?? undefined} testAction="setup-identity-save"
            onClick={() => (document.getElementById('who-you-are') as HTMLFormElement | null)?.requestSubmit()}>Save</Button></span>
          : <Button size="small" kind={fresh ? 'primary' : 'default'} onClick={() => setOpen(true)} testAction="setup-identity-change">{fresh ? 'Review…' : 'Change…'}</Button>} />
      {open && <div className="setup-identity-form" data-testid="setup-identity-form"><IdentityPicker snap={snap} onSubmit={save} busy={busy} keep={YOU} formId="who-you-are" />{error && <div className="error">{error}</div>}</div>}
      {phone && (
        <GroupRow icon={<GlyphTile glyph="phone" color="green" />} title="Country for phone numbers" chevron={false} testId="setup-phone"
          subtitle="For numbers saved without a country code."
          trailing={<Picker value={snap.settings.phoneRegion ?? ''} onChange={(v) => set({ phoneRegion: v })} label="Phone number region" testId="setup-phone-region"
            options={[{ value: '', label: mac ? `${regionName(mac)} (this Mac's region)` : 'This Mac\'s region' },
              ...regions.map((r) => ({ value: r, label: regionName(r) })).sort((a, b) => a.label.localeCompare(b.label))]} />} />
      )}
      <Phone snap={snap} />
    </Group>
  );
}

const kindOf = (product: string) => (/^iPad/.test(product) ? 'iPad' : /^iPod/.test(product) ? 'iPod' : /^iPhone/.test(product) ? 'iPhone' : 'device');
const dated = (d: string | null) => (d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'unknown');

// Your iPhone: the device backed up on this Mac, in one row. When several are (a family's), the one whose backup is read
// is picked. What came from one can be taken out of the library: on its row, or on a row of its own when it isn't the one
// picked now, or there are others to pick.
function Phone({ snap }: { snap: Snapshot }) {
  const su = snap.setup;
  const locked = useReadOnly();
  const [sure, setSure] = useState(false);
  const many = su.devices.length > 1, one = many ? undefined : su.devices[0];
  const read = su.deviceRead?.device ?? su.phoneRead;
  const apart = !!su.deviceRead || many; // what was read is said apart from which one it is
  const takeOut = !read ? undefined : sure ? (
    <>
      <Button size="small" onClick={() => setSure(false)} testAction="setup-device-keep">Keep It</Button>
      <Button size="small" kind="destructive" testAction="setup-device-forget"
        onClick={() => void api.action('iphone_backup', 'forget-phone', { confirmed: true }).then(() => setSure(false))}>Take It Out</Button>
    </>
  ) : <Button size="small" disabled={!!locked} title={locked ?? undefined} onClick={() => setSure(true)} testAction="setup-device-forget-ask">{apart ? 'Take It Out…' : 'Not Yours?'}</Button>;
  const what = 'Its messages, calls, Health and apps come out, and Homecoming\'s copy of its backup is deleted. What this Mac has of its own stays. If it\'s an older phone of yours, keep it.';
  return (
    <>
      {many && <GroupRow icon={<GlyphTile glyph="iphone" color="gray" />} title="Your iPhone" chevron={false} testId="setup-device"
        subtitle={`${su.devices.length} devices are backed up on this Mac. Only the one you pick is read.`}
        trailing={<Picker value={su.device ?? ''} onChange={(v) => { setSure(false); set({ iphoneDevice: v }); }} label="Your iPhone" testId="setup-device-pick"
          options={su.devices.map((d) => ({ value: d.udid, label: `${d.device}${d.device.includes(kindOf(d.product)) ? '' : ` (${kindOf(d.product)})`}, ${dated(d.date)}` }))} />} />}
      {!many && (one || read) && <GroupRow icon={<GlyphTile glyph="iphone" color="gray" />} title={one?.device ?? read} chevron={false} testId="setup-device"
        subtitle={sure && !apart ? what : one ? `${one.device.includes(kindOf(one.product)) ? 'Backed up' : `${kindOf(one.product)}, backed up`} ${dated(one.date)}` : 'Read into your library'} trailing={apart ? undefined : takeOut} />}
      {apart && read && <GroupRow icon={su.deviceRead ? <GlyphTile glyph="warning" color="orange" /> : <GlyphTile glyph="iphone" color="gray" />} chevron={false} testId="setup-device-read"
        title={`What was read from ${read} is ${su.deviceRead ? 'still ' : ''}in your library`}
        subtitle={sure ? what : 'Take it out if it isn\'t yours. An older phone of yours is your history too.'} trailing={takeOut} />}
    </>
  );
}

// What macOS keeps closed without Full Disk Access: not empty, only not seen yet (Setup Checks has the way to turn it on).
export const NEEDS_ACCESS = <span className="warn-text">Needs Full Disk Access.</span>;
// Until this Mac has been looked at (snap.probeTime), nothing is said to be missing from it.
export const CHECKING = 'Checking…';

// Each browser with history on this Mac, and whether it's read.
export function BrowserRows({ snap }: { snap: Snapshot }) {
  const { browsers } = snap.setup;
  if (!snap.probeTime) return <GroupRow icon={<GlyphTile glyph="compass" color="gray" />} title="Browser history" subtitle={CHECKING} chevron={false} />;
  if (!browsers.length) return <GroupRow icon={<GlyphTile glyph="compass" color="gray" />} title="No browsers found" subtitle="Safari's history needs Full Disk Access." chevron={false} />;
  return browsers.map((b) => (
    <GroupRow key={b.id} icon={<GlyphTile glyph="compass" color={b.read && b.history ? 'blue' : 'gray'} />} title={`${b.name} history`} chevron={false} testId={`setup-browser-${b.id}`}
      subtitle={!b.history ? (b.id === 'safari' && snap.setup.fda === false ? NEEDS_ACCESS : 'None on this Mac yet') : !b.read ? 'Off. What was already read stays in your library.' : b.profiles > 1 ? plural(b.profiles, 'profile') : undefined}
      trailing={b.history ? <Toggle checked={b.read} label={`Read ${b.name} history`} testId={`toggle-history-${b.id}`}
        onChange={(v) => void api.settings({ turn: { list: 'historyOff', id: b.id, on: v } })} /> : undefined} />
  ));
}

// The browser each service's download page opens in: this Mac's default, or another (one you're signed in with).
export function PageBrowserRow({ snap }: { snap: Snapshot }) {
  const su = snap.setup;
  // The Mac's default is its own choice, listed once: not again under its name.
  const apps = su.browsers.filter((b) => b.app && b.id !== su.macBrowserId);
  return (
    <GroupRow icon={<GlyphTile glyph="external" color="blue" />} title="Open export pages in" chevron={false} testId="setup-page-browser"
      trailing={<Picker value={su.pageBrowser && su.pageBrowser !== su.macBrowserId ? su.pageBrowser : ''} onChange={(v) => set({ pageBrowser: v })} label="Open export pages in" testId="setup-page-browser-pick"
        options={[{ value: '', label: `${su.macBrowser} (this Mac's default)` }, ...apps.map((b) => ({ value: b.id, label: b.name }))]} />} />
  );
}

// Documents kept only in iCloud Drive or a cloud drive (Optimize Mac Storage, OneDrive's and Google Drive's files on
// demand) aren't read unless this is on: then each is downloaded, read, and its space freed again (connectors/documents.py).
export function CloudFilesRow({ snap }: { snap: Snapshot }) {
  const on = !!snap.settings.cloudFiles;
  return (
    <GroupRow icon={<GlyphTile glyph="doc" color="blue" />} title="Documents kept only in the cloud" chevron={false} testId="setup-cloud-files"
      subtitle={on ? 'Each one is downloaded to be read.' : 'Only their names are read.'}
      trailing={<Toggle checked={on} label="Read documents kept only in the cloud" testId="toggle-cloud-files" onChange={(v) => set({ cloudFiles: v })} />} />
  );
}
