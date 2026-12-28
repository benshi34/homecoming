// General settings, in five groups: you (who you are, your phone numbers' country, your iPhone); this Mac (reading it,
// each browser's history, documents in the cloud); exports coming home (where they're looked for, and the browser their
// pages open in); Homecoming itself (notifications, working in the background, updates: main/updates.ts); and your
// library. A row says more only when there's something to say: what's off, missing or to be looked at. Everything AI does
// is in AI Settings. ⌘, and the menu bar's Settings… open this page. At the bottom, quietly, which version this is, with
// What's New.

import type { ReactNode } from 'react';
import { ago } from '../shared/format.ts';
import { READ_ONLY_NOTE } from '../shared/status.ts';
import type { Settings, Snapshot } from '../shared/types.ts';
import { api } from './api.ts';
import { GlyphTile } from './icons.tsx';
import { NotificationsRow } from './notifications.tsx';
import { useScrolledPast } from './parts.tsx';
import { Button, Group, GroupRow, Toggle } from './ui.tsx';
import { BrowserRows, CloudFilesRow, PageBrowserRow, You, CHECKING, NEEDS_ACCESS } from './you_and_mac.tsx';

const set = (patch: Partial<Settings>) => void api.settings(patch);

// editing, onEdited: who you are, open to change (you_and_mac.tsx You).
export function GeneralPage({ snap, toolbar, onAssistant, onTutorial, onExport, onWhatsNew, onUpdate, editing, onEdited }: { snap: Snapshot; toolbar?: ReactNode;
  onAssistant: () => void; onTutorial?: () => void; onExport: () => void; onWhatsNew: () => void; onUpdate: () => void; editing?: boolean; onEdited?: () => void }) {
  const s = snap.settings;
  const su = snap.setup;
  const [past, onPast] = useScrolledPast();
  // Read-only mode: its switches are shown, not changed (ui.tsx ReadOnly).
  const locked = snap.readOnly && !snap.demo;
  return (
    <div className="column grouped" data-testid="general">
      <div className="toolbar drag"><h1 className={`bar-title ${past ? '' : 'faded'}`}>General</h1><div className="spacer" />{toolbar}</div>
      <div className="scroll" onScroll={onPast}>
        <div className="ai-page">
          <div className="ai-hero"><GlyphTile glyph="gear" color="gray" size={40} /><h2>General</h2></div>

          <You snap={snap} editing={editing} onEdited={onEdited} />

          <Group title="This Mac">
            <GroupRow icon={<GlyphTile glyph="laptop" color="blue" />} title="Read this Mac every day" chevron={false} testId="general-daily"
              subtitle="Some apps delete old history. Reading daily keeps it."
              trailing={<><Button size="small" onClick={() => void api.action('*', 'run-all-mac')} disabled={locked} title={locked ? READ_ONLY_NOTE : undefined} testAction="run-all-mac">Read Now</Button>
                <Toggle checked={s.autoRefresh} onChange={(v) => set({ autoRefresh: v })} label="Read this Mac every day" testId="toggle-daily" /></>} />
            <BrowserRows snap={snap} />
            <CloudFilesRow snap={snap} />
          </Group>

          <Group title="Exports coming home">
            <GroupRow icon={<GlyphTile glyph="tray" color="indigo" />} title="Watch Downloads" chevron={false} testId="general-watch"
              subtitle={s.watchDownloads ? undefined : 'Off: add each download on its page.'}
              trailing={<Toggle checked={s.watchDownloads} onChange={(v) => set({ watchDownloads: v })} label="Watch Downloads" testId="toggle-watch" />} />
            <GroupRow icon={<GlyphTile glyph="envelope" color="blue" />} title="Look in Mail" chevron={false} testId="general-mail"
              subtitle={su.fda === false ? NEEDS_ACCESS : su.mail.accounts.join(', ') || (snap.probeTime ? 'Mail on this Mac has no accounts yet.' : CHECKING)}
              trailing={<Toggle checked={su.mail.checks} onChange={(v) => set({ mailChecks: v })} label="Look in Mail" testId="toggle-mail-checks" />} />
            <GroupRow icon={<GlyphTile glyph="bell" color="red" />} title="Look in notifications" chevron={false} testId="general-notification-checks" subtitle={su.fda === false ? NEEDS_ACCESS : undefined}
              trailing={<Toggle checked={su.mail.notifications} onChange={(v) => set({ notificationChecks: v })} label="Look in notifications" testId="toggle-notification-checks" />} />
            <PageBrowserRow snap={snap} />
          </Group>

          <Group title="Homecoming">
            <NotificationsRow snap={snap} />
            <GroupRow icon={<GlyphTile glyph="layers" color="gray" />} title="Keep working when the window is closed" chevron={false} subtitle="Homecoming stays in the menu bar."
              trailing={<Toggle checked={!!s.background} onChange={(v) => set({ background: v })} label="Keep working when closed" testId="toggle-background" />} />
            {/* Only the installed app can: one run from Terminal would add Electron itself, so it says so instead. */}
            <GroupRow icon={<GlyphTile glyph="play" color="gray" />} title="Open at login" chevron={false} testId="general-login"
              subtitle={s.openAtLogin && snap.loginOff ? <span className="warn-text">Turned off in System Settings, under Login Items.</span> : undefined}
              trailing={snap.packaged === false ? <span className="tag">Installed app only</span>
                : <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {s.openAtLogin && snap.loginOff && <Button size="small" onClick={() => void api.action('*', 'open-login-items')} testAction="open-login-items">Open Settings</Button>}
                  <Toggle checked={!!s.openAtLogin} onChange={(v) => set({ openAtLogin: v })} label="Open at login" testId="toggle-login" />
                </span>} />
            {snap.update && <Updates snap={snap} onUpdate={onUpdate} />}
          </Group>

          <Group title="Your library">
            <GroupRow icon={<GlyphTile glyph="drive" color="gray" />} title="Where it's kept" chevron={false} subtitle={<code className="selectable">{snap.corpusPath}</code>}
              trailing={<Button size="small" onClick={onExport} testAction="settings-export">Export…</Button>} />
            <GroupRow icon={<GlyphTile glyph="signpost" color="blue" />} title="Setup Assistant" onClick={onAssistant} testId="general-assistant" />
            {onTutorial && <GroupRow icon={<GlyphTile glyph="lightbulb" color="yellow" />} title="Tutorial" onClick={onTutorial} testId="general-tutorial" />}
          </Group>

          {snap.build && (
            <div className="about-line" data-testid="general-version">
              <span className="selectable">Homecoming {snap.build.version}</span>
              <button className="link" onClick={onWhatsNew} data-action="general-whats-new">What's New</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Looking for a newer Homecoming: once a day unless it's off, or now. Found, it has a row of its own, with the way to
// what's new and Update.
function Updates({ snap, onUpdate }: { snap: Snapshot; onUpdate: () => void }) {
  const u = snap.update!;
  const off = u.how === 'off';
  const when = u.checking ? 'Looking now…' : u.checkedAt ? `Last looked ${ago(u.checkedAt, new Date())}.` : '';
  return (
    <>
      {u.available && <GroupRow icon={<GlyphTile glyph="house" color="blue" />} chevron={false} testId="general-update-status" title={`Homecoming ${u.available.version} is out`}
        trailing={<Button size="small" kind="primary" onClick={onUpdate} testAction="general-see-update">See What's New…</Button>} />}
      <GroupRow icon={<GlyphTile glyph="sync" color="blue" />} title="Look for updates every day" chevron={false} testId="general-updates"
        subtitle={off ? 'Not in the demo or read-only mode.' : `${when} Nothing installs until you click Update.`.trim()}
        trailing={<>{!u.available && <Button size="small" onClick={() => void api.update('check')} disabled={off || u.checking} testAction="update-check">Check Now</Button>}
          <Toggle checked={u.checks} onChange={(v) => set({ updateChecks: v })} label="Look for updates every day" testId="toggle-updates" /></>} />
    </>
  );
}
