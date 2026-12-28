// Shapes shared by the main process, the renderer and the tests.

import type { AskSettings, LocalStatus, SignIn } from './ask.ts';
import type { Inbox } from './inbox.ts';
import type { AgentReady, BrowserFound, PhoneInfo } from './setup.ts';
import type { TrainingState } from './training.ts';
import type { Tutorial } from './tutorial.ts';
import type { Release } from './version.ts';
import type { YMineView } from './yourself.ts';

export type Access = 'ok' | 'blocked' | 'absent';

export interface Backup {
  dir: string;
  id: string;
  udid?: string; // the device it's a backup of (bridge.py backups)
  device?: string | null;
  product?: string | null;
  ios?: string | null;
  date?: string | null;
  encrypted: boolean;
  finished: boolean;
  in_progress: boolean;
}

// Something that looks like it's you, and where it was seen (bridge.py identity-candidates).
export interface Candidate {
  kind: 'name' | 'email' | 'username' | 'phone';
  value: string;
  sources: { label: string; count?: number }[];
  strong: boolean;
}

export interface Identity {
  names: string[];
  emails: string[];
  usernames: string[];
  phones: string[];
}

export interface Probe {
  time: string;
  home: string;
  repo: string;
  python: { path: string; version: string; cryptography: boolean; pypdf: boolean };
  fda: boolean | null;
  fda_path: string | null;
  downloads?: 'ok' | 'blocked' | 'absent' | 'later'; // the Downloads folder: macOS can refuse it without Full Disk Access
  sources: Record<string, Access>;
  corpus: { path: string; exists: boolean; real_path: string; in_icloud: boolean; free_bytes: number; total_bytes: number };
  identity: Identity | null;
  identity_suggestion: Identity | null;
  backups: Backup[];
  mirror: { backup?: string; udid?: string; backed_up?: string; decrypted_at?: string; device?: string; product?: string } | null;
  keychain_password: boolean;
  ileapp_installed: boolean;
  mailbox_sources: string[];
  // Notification Center: whether it can be read (Full Disk Access), and whether the iPhone's notifications reach this Mac.
  notifications?: { readable: boolean; iphone: boolean };
  // General: the browsers here (installed, or with history), the region phone numbers are read in, Mail's accounts.
  browsers?: BrowserFound[];
  phone?: PhoneInfo;
  mail_accounts?: string[];
  retention: {
    claude: { present: boolean; days?: number | string | null; path?: string };
    messages: { readable: boolean; value: number | string | null };
    safari: { readable: boolean; value: number | string | null };
    iphone_messages?: { readable: boolean; value: number | string | null };
    codex?: { present: boolean };
    shell?: { shell: string | null; savehist?: number | null; extended?: boolean; rc?: string; ours?: boolean };
  };
}

export interface ManifestEntry {
  count: number;
  kinds?: Record<string, number>;
  first?: string | null;
  last?: string | null;
  ran_at?: string;
  avenue?: string;
  notes?: Record<string, unknown>;
  // Only on "index": the last rebuild was skipped for disk space (build_index.py), and the last index stayed
  not_rebuilt?: { free_bytes: number; need_bytes: number; at: string };
}

// Files of an export nothing read, by "<its folder in imports> :: <folder in it>" (imports.py's unclaimed_ledger).
export interface UnreadGroup {
  group: string;
  files: number;
  examples: string[];
  damaged?: string[]; // the first few that are cut short or broken
  damaged_files?: number;
}

export interface Stats {
  manifest: Record<string, ManifestEntry>;
  years: Record<string, Record<string, number>>;
  copies?: Record<string, Record<string, number>>; // source -> device copy ("iphone", "mac") -> records
  device?: string[]; // phone sources that are mostly phone internals (meta.tier = "device")
  facets?: Record<string, Record<string, number>>; // source -> value of its FACETS field (bridge.py) -> records
  db_mtime: number | null;
  manifest_mtime: number | null;
}

export interface Identified {
  path: string;
  name: string;
  kind: string | null;
  valid: boolean;
  size: number;
  reason?: string | null;
  export_id?: string | null;
  entries?: number;
  already_imported?: string | null; // the same bytes are already in corpus/imports/ (this path, relative)
  encrypted?: boolean; // a zip locked with a password (WeChat's): it has to be unzipped first
  needs_unzip?: boolean; // packed in a way Python can't unpack (Windows' Deflate64): unzipped in Finder first
  partial?: boolean; // a browser is still downloading it (.crdownload, .part, .download)
  empty?: boolean; // a zip or folder with no files in it
}

// Per-source memory the app keeps between launches (userData/state.json). Never holds passwords.
// "Do It for Me" (main/export_agent.ts): Claude Code requesting or downloading an export in the person's Chrome.
export type AgentMode = 'request' | 'download';
// stopped: by the person's Stop; dismissed: "I'll Do It Myself". Both are kept a while, so the page can say what to do next.
export type AgentStatus = 'queued' | 'running' | 'needs_you' | 'failed' | 'requested' | 'downloading' | 'not_ready' | 'stopped' | 'dismissed';
// auto: started by the app, not the person: a look while it's on its way ("check"), or the download after a ready email
// ("ready"). reason: why it needs you or failed, when that changes what the page offers.
export interface AgentState { mode: AgentMode; status: AgentStatus; at: string; step?: string; note?: string; session?: string;
  auto?: 'check' | 'ready'; reason?: 'chrome' | 'no-claude' | 'quit' | 'limit';
  waiting?: string; // running, and waiting in Chrome for the person to do this (a passkey, a sign-in, allowing Claude on a site)
  batch?: boolean; // one of Ask for Everything's: still queued when the app quits, it's set aside (it never started)
  inboxesOff?: string[]; // the inboxes its session was told are off, when it was told to look in your email
}

export interface SourceState {
  requestedAt?: string;
  repeatsFrom?: string; // when an export that comes again by itself was asked for (catalog.ts repeats)
  openedAt?: string; // its export page was last opened from the app
  // A notification or an email that looked like the service saying it's ready; an email from it carries the link.
  readySignal?: { at: string; via: string; text: string; link?: string; sender?: string };
  agent?: AgentState;
  notifyEmail?: string; // where the service said it would email the download link (Do It for Me saw it when requesting)
  checkedAt?: string; // Claude last looked for it (or that look was stopped): the next look waits from here
  noChecks?: string; // when the person said Stop Checking: Claude doesn't look for it by itself until they ask again
  looks?: { since: string; n: number }; // how many times Claude looked by itself since it was requested (since: requestedAt)
  saidNeeds?: { note: string; at: string }; // the last "Claude needs you" an automatic look said, not said again for a while
  stepsDone?: number[];
  skipped?: string; // reason
  unpicked?: boolean; // an account not picked when setting up asked for them (before 0.6): not added yet, there in Add More
  queuedAt?: string; // added to your queue (Add, in Add More): In Progress lists it until it's in your library
  undoSkip?: string; // it had been skipped before it was added (this reason): Undo skips it again
  siteAllowed?: string; // Claude has worked on its site (Claude in the browser asks to allow each site once)
  doneAt?: string; // guided sources marked done by hand
  lastError?: string;
  lastErrorAt?: string;
  // 'file': a download that couldn't be used (incomplete, locked, not this service's), so nothing was imported;
  // otherwise the import itself failed.
  lastErrorKind?: 'file';
  lastRunAt?: string;
  importedAt?: string;
  lastFileAt?: string; // a download for this source was last moved into corpus/imports/
  notified?: string[];
  failingSince?: string; // a Mac source whose reads have failed since then (main.ts tells you once it's been a while)
  accountName?: string; // other_mail: the folder under corpus/imports/
  libraryMapping?: string; // when the app's shared mapping for this service was put to use (taking it out sticks)
  libraryMappingIs?: string; // which version of it
}

export interface FoundFile extends Identified {
  foundAt: string;
  sourceId: string;
  ignoredAt?: string; // the person chose Ignore: kept here (it's in ignoredFiles too) so the page can show it again
}

// What the window asks to change: settings, or one switch of a list of what's off.
export type SettingsPatch = Partial<Settings> & { turn?: { list: 'inboxesOff' | 'historyOff'; id: string; on: boolean } };

export interface Settings {
  autoRefresh: boolean;
  watchDownloads: boolean;
  // "Do It for Me" is on (the person said yes once), and downloads start by themselves once an export is ready.
  agentExports?: boolean;
  agentDownloads?: boolean;
  // While an export is on its way, Claude opens Chrome every few hours to look for it (needs downloads on). On unless turned off.
  agentChecks?: boolean;
  // How many services Claude works on at once, each in a tab group of its own: 1 to 5, 3 unless set (shared/at_once.ts).
  agentsAtOnce?: number;
  // Closing the window leaves the app in the menu bar, reading and watching (the packaged app).
  background?: boolean;
  // Opening at login (the packaged app): follows background until the person sets it.
  openAtLogin?: boolean;
  backgroundNoticeAt?: string; // the window was first closed with the app staying in the menu bar, and it said so

  // AI as a whole (the AI page, agreed to once): undefined until the person decides; off stops Ask, Do It for Me and the
  // download helper. Which agent does the work is the Ask provider (AskSettings.provider), shared by all of them.
  aiOn?: boolean;
  aiAgreedAt?: string;

  // General (src/shared/setup.ts): unset means what was found on this Mac.
  pageBrowser?: string; // the browser export pages open in (browsers.py id); unset: the Mac's default
  agentBrowser?: string; // the browser Do It for Me works in; unset: the default, if Claude works in it, else the first here
  historyOff?: string[]; // browsers whose history isn't read
  phoneRegion?: string; // the region phone numbers without a country code belong to; unset: this Mac's region
  mailChecks?: boolean; // look in Mail on this Mac for "your data is ready" (on unless turned off)
  notificationChecks?: boolean; // and in this Mac's notifications (on unless turned off)
  inboxesOff?: string[]; // addresses Claude doesn't look in for those emails
  cloudFiles?: boolean; // read documents kept only in iCloud or a cloud drive: brought down, read, given back (off unless turned on)
  iphoneDevice?: string; // the device whose backup is read (a backup's udid); unset: the one read before, else the newest iPhone's
  updateChecks?: boolean; // look for a newer Homecoming once a day (main/updates.ts): on unless turned off

  explorePins?: string[]; // the tiles pinned to the top of Explore's home, first pinned first
  introsSeen?: string[]; // the start pages gone past with Continue (renderer/intro.tsx): 'yourself', 'ask'; and 'core', Core Memories' roll-in, once played
  tried?: string[]; // Home's things to try that have been done (shared/home.ts TryId), added to as each one is
  unlocked?: string[]; // the achievements you've been shown (shared/achievements.ts QUIPS), added to as each one is
}

export interface AppState {
  version: 2; // 2: accounts not picked are unpicked, not skipped (main/store.ts)
  sources: Record<string, SourceState>;
  found: FoundFile[];
  ignoredFiles: string[]; // "<path>|<size>" the user chose not to import
  importedFiles: string[]; // same key, already moved into corpus/imports
  settings: Settings;
  lastAutoRefresh?: string;
  onboarding: Onboarding;
  identityDismissed: string[]; // "kind:value" (lowercase) the person said aren't them
  services: ServiceEntry[];
  ask: AskSettings;
  notifyCheck?: NotifyCheck; // whether this app's notifications are shown (main.ts checkNotifications)
  agentPausedAt?: string; // Do It for Me's checks couldn't run (Claude Code signed out, say), and you were told then
  readers?: number; // the version of the exports' readers your exports were last read with (main.ts READERS)
  fdaOnAt?: string; // Full Disk Access was last seen on: losing it after an update is then said (status.ts fdaLost)
  stayedPut?: boolean; // said Not Now to moving to Applications (main/place.ts)
  zones?: [string, string][]; // the time zones this Mac has been in: from when, and which (main/zones.ts)
  lastVersion?: string; // the newest Homecoming that has run and shown what's new in it (shared/version.ts)
  // The last look for a newer Homecoming (main/updates.ts): when it last worked, the newer version it found and what's
  // new in it, the version a notification was shown for, and when it was last tried (a failed look waits a day too).
  update?: { at?: string; version?: string; releases?: Release[]; notified?: string; tried?: string };
}

// Which Homecoming this is (shared/version.ts): package.json's version, and the day it was built. from: the folder it was
// built from, which Update updates; download: built to be downloaded (the .dmg), signed with a Developer ID or not.
export interface BuildInfo { version: string; date: string | null; from?: string | null; download?: 'signed' | 'unsigned' | null }

// A newer Homecoming (main/updates.ts). how: how this copy updates. app: Update, from the clone it was built from;
// download: Update, which downloads the new one (a signed copy from the .dmg); move: the same, once it's in Applications;
// page: an unsigned copy from a .dmg, so download it again by hand;
// terminal: it's run from Terminal, so npm run update there; zip: downloaded as a ZIP, so download it again; other:
// built from a clone of something else; gone: the folder it was built from isn't there; off: never looked for (the
// demo, read-only mode, the tests). run: the update going, or how it ended.
export interface UpdateView {
  checks: boolean;
  checkedAt?: string;
  checking?: boolean;
  available?: { version: string; releases: Release[] };
  how: 'app' | 'download' | 'move' | 'page' | 'terminal' | 'zip' | 'other' | 'gone' | 'off';
  from?: string; // that folder, with ~ for your home folder
  run?: { state: 'running' | 'failed' | 'done'; step?: string; message?: string };
}

// The Setup Assistant: whether it's finished, and where it is.
export interface Onboarding {
  done: boolean;
  step?: string;
  skippedAt?: string; // left before the end: Home offers to carry on
  // Opened again once finished or left, and not left since: a restart (Full Disk Access's Quit & Reopen) comes back to it.
  open?: boolean;
  // What comes after, the first time (shared/tutorial.ts): begun when setting up is done.
  tutorial?: Tutorial;
  // From before 0.6, when it asked for your accounts too: the ones picked, and that it was all gone through.
  chosen?: string[];
  moreDone?: boolean;
}

export interface JobView {
  id: string;
  kind: 'connectors' | 'iphone' | 'index' | 'import';
  label: string;
  sourceIds: string[];
  connectors: string[];
  state: 'queued' | 'running';
  current?: string;
  finished?: string[];
  startedAt?: string;
  lastLine?: string;
  // How far it's come (shared/ready.ts): how long each reader takes on a recent Mac, how long the finished ones took and
  // how many records each brought, when the one it's at started, and how much of that one is done, when it says.
  plan?: Record<string, number>;
  took?: Record<string, number>;
  brought?: Record<string, number>;
  currentAt?: string;
  through?: { done: number; total: number };
  first?: boolean; // this Mac's first read: setting up waits for it (Mail's own run aside)
}

// Where a source is on its way into the library, which only moves forward: not started (todo), started and not
// finished (working, stuck or not), in the library (done), or not collected. Whether it needs you is needsYou, apart.
export type Section = 'todo' | 'working' | 'done' | 'unavailable';

export interface Action {
  id: string;
  label: string;
  primary?: boolean;
  ai?: boolean; // done by an AI agent: drawn with the AI mark
  // Extra input the renderer collects before calling the action.
  // reply: Claude asked something, and the answer box goes with this action.
  input?: 'password' | 'identity' | 'account' | 'skip-reason' | 'file' | 'reply';
  confirm?: string;
}

export interface SourceView {
  id: string;
  name: string;
  group: string;
  blurb: string;
  section: Section;
  needsYou?: boolean; // blocked on you right now (Claude waiting, a sign-in, a failed import...): first in In Progress, with a dot, wherever it is (a setup check: in Setup Checks)
  status: string;
  stage?: 'waiting' | 'reading' | 'read'; // where it is in a run that reads several sources in turn
  waiting?: boolean; // requested, and the service hasn't sent it yet
  detail?: string;
  records: number;
  first?: string | null;
  last?: string | null;
  warnings: string[];
  notes?: string[];
  actions: Action[];
  priority: number;
  optional?: boolean;
  // Not added yet: the iPhone, an account, or a setting that keeps future history, which are yours to add whenever you
  // like. Listed apart, and not counted as to do or in the percentage.
  later?: boolean;
  unpicked?: boolean; // later, because you were asked for your accounts (before 0.6) and didn't pick it
  queued?: boolean; // you added it (Add): it's in your queue, In Progress, until it's in
  blockedBy?: string;
  steps?: { text: string; detail?: string; done: boolean }[];
  url?: string;
  progress?: number; // 0..1 when known
  parts?: { name: string; records: number; device?: boolean; artifacts?: Record<string, number> }[];
  listed?: number; // how many of its records Browse All lists, when not all of them; unlisted: the rest, in words
  unlisted?: string;
  // iPhone backup: what the phone added to sources merged with the Mac's copy (Messages, calls).
  merged?: { id: string; name: string; fromPhone: number; onlyMac: number }[];
  // What a source holds, in words (shared/contents.ts).
  contents?: ContentGroup[];
  ranAt?: string;
  tag?: string;
  requestedAt?: string;
  accountName?: string;
  // Asked for and not in yet, as far as the app can tell: before its usual wait is up, ready (an email or a
  // notification said so), past its usual wait, late, or its link has probably expired.
  onTheWay?: 'waiting' | 'ready' | 'due' | 'late' | 'expired';
  deferred?: boolean; // skipped "for now": kept under Add More's optional ones, not put away
  inboxes?: Inbox[]; // where its "it's ready" email will come, for Look in Gmail and the like (shared/inbox.ts)
  sortable?: boolean; // a service you added, whose rows no reader knows: AI can sort them
  ignored?: string[]; // files in Downloads the person chose to ignore for this source
  arrived?: boolean; // came home while the window was closed: its banner shows when the window opens again
  // Whether Chrome is signed in to it (py/signins.py, from its session cookie's name and expiry): Do It for Me can then
  // do it without you. profile: the Chrome profile, when there are several; elsewhere: where it is signed in instead.
  signIn?: { state: 'in' | 'out' | 'unknown'; profile?: string; elsewhere?: string; since?: string | null };
  toRequest?: boolean; // not asked for yet, and nothing in the way: one for Ask for Everything (shared/request_all.ts)
  siteOk?: boolean; // Claude has worked on its site already: Claude in the browser won't ask to allow it
  requestEmail?: string; // a service you added that takes a request by email: where to
}

// Whether this app's notifications reach you: its switches in Notification settings (bridge.py notification-prefs), or
// before macOS has asked, whether a test one was put on screen (notification-shown). quiet: kept in Notification Center
// without being shown; off: turned off there; missing: the test one wasn't taken; unknown: neither can be read.
export interface NotifyCheck { at: string; state: 'shown' | 'quiet' | 'off' | 'missing' | 'unknown' }

// Which services this Mac's browsers are signed in to (bridge.py signins): from cookie names and dates, never values.
export interface SignInCheck {
  at: string;
  chrome: { installed: boolean; profiles: { dir: string; name: string; email?: string | null; claude: boolean }[] };
  safari: { readable: boolean };
  sources: Record<string, { chrome: { profile: string; until?: string | null; since?: string | null }[]; safari: boolean; unreadable?: string[] }>;
}

export interface Summary {
  records: number;
  sourcesDone: number;
  needsYou: number; // blocked on you (needsYou, not waiting on a setup check, not optional)
  todo: number; // sources not started that can be (Add More's Ready to add)
  working: number;
}

export interface Snapshot {
  sources: SourceView[];
  summary: Summary;
  next: string | null;
  jobs: JobView[];
  settings: Settings;
  probeTime?: string;
  corpusPath?: string;
  readOnly: boolean;
  macName?: string; // what this Mac is called, as AirDrop shows it
  packaged?: boolean; // the installed app (npm run install-app), not run from Terminal: only it can open at login
  // The library's numbers have been read. Before that every source looks empty, so nothing is taken as just arrived.
  loaded?: boolean;
  appleMail?: boolean; // Mail is set up on this Mac: requests by email can be sent from it
  notifyCheck?: NotifyCheck; // the last check of whether this app's notifications are shown
  loginOff?: boolean; // turned off in System Settings' Login Items, whatever General says (main.ts lookAtLogin)
  demo?: boolean; // a made-up library (scripts/demo.mjs)
  agentInstalled?: boolean; // Claude Code is on this Mac (or the demo's stand-in); whether Do It for Me can run is setup.agent
  // What Claude is at besides each service's own run: its first look at each site (and what it's waiting for you to do
  // there), and how far Ask for Everything has got.
  claudeWork?: { visit: { sites: string[]; step?: string; waiting?: string } | null; batch: { total: number; done: number } | null };
  label?: string;
  accent?: string;
  onboarding: Onboarding;
  identityCandidates: Candidate[];
  identityCandidatesReady: boolean;
  identityDismissed: string[];
  identity: Identity | null;
  identitySuggestion: Identity | null;
  services: ServiceEntry[];
  // corpus/mappings/<folder>.json: how a service's export is read (connectors/mapped_exports.py).
  mappings: Record<string, { service: string; items: { describe: string; kind: string }[] }>;
  // What can write a mapping for a download the app doesn't know: the agent Ask uses (Claude Code or Codex), if it's on
  // this Mac, or nothing (copy and paste). 'api' is no longer used.
  claude: 'cli' | 'api' | 'codex' | null;
  // Found in your data and not yet in the app: built-in accounts and services already added are left out.
  discovery: Discovery | null;
  defaultBrowser: string; // where export pages open: "Safari", "Google Chrome" (the one chosen in General, else the Mac's default)
  setup: SetupView;
  log: { time: string; line: string }[];
  ask: AskView;
  training: TrainingState; // Train Your Own: the run going, and the models trained (main train.ts)
  libraryExport: LibraryExportView | null; // Export Your Library: the one going, or the last one's result until it's put away
  build?: BuildInfo;
  update?: UpdateView;
  mine?: YMineView | null; // your own trained model, when Query a Past You runs on it
  // What's new since the version that last ran, shown once after an update (shared/version.ts); null once it's seen.
  whatsNew?: Release[] | null;
  unlocks?: boolean; // achievements pop up as they're unlocked (not in read-only mode, which can't keep that you saw them)
}

// Export Your Library (main library_export.ts, py/export_library.py): the library in one .zip, saved where you choose.
// records is always in it; media is the photos and attachments; originals is each download as it came, and what was
// read from this Mac as it was.
export type ExportPart = 'records' | 'media' | 'originals';
export interface LibraryExportView {
  state: 'waiting' | 'running' | 'done' | 'failed' | 'stopped'; // waiting: for an import to finish first
  parts: ExportPart[];
  path: string; // the .zip it's writing, or wrote
  done: number; // bytes read so far
  total: number; // of all it'll read
  bytes?: number; // the .zip's size, once it's done
  error?: string; // why it failed, in words
  waitingFor?: string; // the job it's waiting on
}
export interface LibrarySizes {
  parts: Record<ExportPart, number>; // as they are in the library
  estimate: Record<ExportPart, number>; // about what each takes in the .zip, erring large
  free: number; // free on this Mac's disk, where it's saved unless you pick another drive
  phoneBackup: boolean; // the library links to a decrypted iPhone backup, which isn't exported
}

// General, worked out (src/shared/setup.ts): what was found, and what's used.
export interface SetupView {
  browsers: BrowserFound[];
  macBrowser: string; // the Mac's own default, by name
  macBrowserId: string | null; // and which of `browsers` it is, when it's one of them
  pageBrowser: string | null; // chosen for export pages (an id), or null for the Mac's default
  fda: boolean | null; // Full Disk Access, when it's known: without it Mail, notifications and Safari's history can't be read
  agentBrowser: { id: string; name: string } | null; // where Do It for Me works
  agent: AgentReady; // whether Do It for Me can run here
  phone: PhoneInfo | null;
  mail: { accounts: string[]; checks: boolean; notifications: boolean };
  inboxes: { email: string; app: string; on: boolean }[]; // your addresses, and whether Claude may look in each
  // The devices backed up on this Mac (newest backup of each), the one read, and one read before that isn't it.
  devices: { udid: string; device: string; product: string; date: string | null }[];
  device: string | null;
  deviceRead: { device: string; udid: string } | null; // read before, and not the one now read: what came from it is still in the library
  phoneRead: string | null; // the device whose data is in the library, by name, whichever is picked
}

// The Ask assistant's settings, and what this Mac has for it.
export interface AskView {
  settings: AskSettings;
  installed: { 'claude-code': boolean; codex: boolean };
  keys: { anthropic: boolean; openai: boolean; tinker?: boolean };
  local?: LocalStatus; // whether the local model's server answers (checked on this Mac only)
  gpt?: string[]; // the models Codex lists on this Mac, the default first
  signIn?: Partial<Record<'claude-code' | 'codex', SignIn>>; // whether Claude Code and Codex are signed in, as they say
  // Signing in now (main.ts agentSignIn), in the browser: and the page to open, when the agent printed one.
  // A sign-in under way. url: the page that comes back to this Mac by itself. code: a page that ends with a code to paste
  // back is there too, should that one not work. paste: the page opened is that one.
  signingIn?: Partial<Record<'claude-code' | 'codex', { url?: string; code?: boolean; paste?: boolean }>>;
}

export interface ContentGroup { title: string; rows: { label: string; count: number }[] }

// A record as it is, for a source's samples (py/glance.py samples): what it is, when, who, what it says, and a few
// things from its meta (call length, steps, the repository...).
export interface SampleRecord {
  rowid: number; source: string; kind: string; ts: string | null; ts_end?: string | null; author?: string | null; is_me: boolean; // ts: null with no time of its own (a contact)
  thread?: string | null; thread_name?: string | null; title?: string | null; text?: string | null; url?: string | null;
  meta: Record<string, string | number | boolean>;
}

// A collected source at a glance (py/glance.py): records month by month (local time), by hour and weekday (Sunday
// first), day by day for the last year, and what's worth saying about them, in words.
export interface Glance {
  total: number;
  kinds?: Record<string, number>;
  months?: Record<string, number>; // "2019-03" -> records
  hours?: number[]; // 24
  weekdays?: number[]; // 7, Sunday first
  recent?: Record<string, number>; // "2026-10-15" -> records, the last year or so
  first?: string | null;
  last?: string | null;
  facts?: { label: string; value: string; detail?: string | null }[];
}

// A service found in your data (bridge.py discover-services), matched against data/services.json.
export interface FoundService {
  slug: string;
  name: string;
  domains: string[];
  site?: string; // its home page
  export?: { url?: string; notes?: string; difficulty?: string; email?: string }; // how to get your data (JustGetMyData)
  privacy_email?: string;
  popular?: boolean;
  emails: number; // mail from them
  automated: number; // ... of it from no-reply, account and notification addresses
  first?: string | null;
  last?: string | null;
  visits: number; // pages visited on their sites
  apps: string[]; // "Duolingo on your iPhone"
}

// Mail from a domain no directory knows: an obscure service, a shop, a club.
export interface UnknownSender { domain: string; name?: string; emails: number; automated: number; first?: string | null; last?: string | null; visits: number; apps: string[] }

export interface Discovery {
  found: FoundService[]; unmatched: UnknownSender[]; services: number;
  // Evidence for built-in accounts, kept separate from the hub's not-yet-added services.
  accounts?: Record<string, FoundService[]>;
}

// An account the person added (by hand, or by ticking a found one). It becomes a web source: request, wait,
// download, import. Files go to corpus/imports/<folder>/ and imports.py's catch-alls read whatever is there.
export interface ServiceEntry {
  id: string; // "svc_<folder>"
  slug: string;
  name: string;
  folder: string;
  domains: string[];
  url?: string; // where to get your data
  site?: string; // its home page, opened when no export page is known
  notes?: string;
  email?: string; // where an access request goes
  addedAt: string;
  from: 'found' | 'you';
}

// bridge.py try-mapping: what a mapping finds across the whole export, before anything is saved.
export interface MappingPreview {
  mapping: { service: string; version: number; items: Record<string, unknown>[] };
  rules: { describe: string; kind: string; items: number }[]; // items: how many it finds
  error?: string;
}

// One service in data/services.json: what the hub lists (scripts/build_services.py).
export interface DirectoryEntry {
  slug: string;
  name: string;
  domains: string[];
  category?: string;
  site?: string;
  export?: { url?: string; notes?: string; difficulty?: string; email?: string };
  privacy_email?: string;
  popular?: boolean;
}

