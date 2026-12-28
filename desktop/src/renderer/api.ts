import type { AskConversation, AskEvent, AskProvider, AskSettings, AskSummary, KeyKind } from '../shared/ask.ts';
import type { ExploreProgress } from '../shared/explore.ts';
import type { AskView, DirectoryEntry, ExportPart, LibrarySizes, Onboarding, Settings, SettingsPatch, Snapshot } from '../shared/types.ts';
import type { TrainCompare, TrainingState, TrainSettings, TrainSurvey } from '../shared/training.ts';
import type { Release } from '../shared/version.ts';
import type { YConversation, YFaceless, YIdea, YOpened, YPerson, YPortrait, YPortraits, YPush } from '../shared/yourself.ts';

export interface Api {
  snapshot(): Promise<Snapshot>;
  onSnapshot(cb: (s: Snapshot) => void): () => void;
  onToast(cb: (t: { text: string; kind: string; undo?: { sourceId: string; action: string }; about?: string }) => void): () => void; // undo: a button that runs it; about: its source; no text: errors about it are over
  onMenu(cb: (cmd: string) => void): () => void;
  action(sourceId: string, action: string, payload?: unknown): Promise<{ ok: boolean; error?: string; id?: string; ids?: string[]; data?: unknown }>;
  dropFiles(files: File[], sourceId: string | null): Promise<{ ok: boolean; error?: string }>;
  dragApp(): Promise<boolean>; // Homecoming itself, dragged out of the window: into System Settings' Full Disk Access list
  guide(op: 'close' | 'asked' | 'fit', id: string, height?: number): Promise<void>; // an export's steps, beside its page in your browser (main export_guide.ts)
  settings(patch: SettingsPatch): Promise<Settings>;
  onboarding(patch: Partial<Onboarding>): Promise<Onboarding>;
  directory(): Promise<DirectoryEntry[]>;
  aiChrome(): Promise<'connected' | 'not connected' | 'no claude code'>; // Do It for Me's Claude in Chrome, there or not
  icons(): Promise<Record<string, [string, string]>>; // brand logos: slug or source id -> [hex, svg path]
  ask: AskApi;
  explore<T = unknown>(op: string, args?: unknown[]): Promise<T | { error: string }>; // shared/explore.ts has the shapes
  exploreStatus(): Promise<ExploreProgress[]>; // where each artifact being built stands (main explore.ts status)
  exploreFirst(key: string): Promise<void>; // the page you're on, next in line
  onExploreProgress(cb: (p: ExploreProgress) => void): () => void;
  libraryExport: LibraryExportApi;
  // Share pictures (main share.ts): a PNG out through the Share menu (at: where the menu opens, in the window), the
  // clipboard or a save dialog; or the last one saved, shown in Finder.
  shareImage(op: { op: 'share' | 'copy' | 'save'; png: Uint8Array; name: string; at?: { x: number; y: number } } | { op: 'reveal' }): Promise<{ ok?: boolean; canceled?: boolean; error?: string; file?: string; folder?: string }>;
  // What's new (main.ts "whats-new"): this version's, for the menu's What's New; or the one shown once, seen now.
  whatsNew(op: 'get' | 'seen'): Promise<Release[]>;
  // A newer Homecoming (main.ts "update"): look now, update to it (error: why not, or how it updates instead), or put
  // away how an update ended.
  update(op: 'check' | 'start' | 'clear'): Promise<{ ok?: boolean; error?: string }>;
  onAsk(cb: (channel: 'ask-event' | 'ask-done', payload: AskPush) => void): () => void;
  yourself: YourselfApi;
  onYourself(cb: (channel: 'yourself-event' | 'yourself-done', payload: YPush) => void): () => void;
  train: TrainApi;
  onTraining(cb: (t: TrainingState) => void): () => void; // a run's numbers as they move, between snapshots
}

// Train Your Own (main train.ts op). One that didn't work says why, in words.
type TrainDone = { ok: true; error?: undefined } | { ok?: undefined; error: string };
export interface TrainApi {
  (op: { op: 'survey' }): Promise<TrainSurvey | { error: string }>;
  (op: { op: 'check-key' }): Promise<{ ok: true } | { ok: false; text: string }>;
  (op: { op: 'start'; settings: TrainSettings } | { op: 'pause' | 'resume' | 'pay' | 'discard' | 'own' } | { op: 'use'; model: string | null }): Promise<TrainDone>;
  (op: { op: 'delete'; model: string; here?: boolean }): Promise<TrainDone & { here?: true }>; // here: Tinker couldn't be asked, so only this Mac is left
  (op: { op: 'compare'; model: string }): Promise<TrainCompare[]>;
}

// Export Your Library (main.ts "library-export").
export interface LibraryExportApi {
  (op: 'sizes'): Promise<LibrarySizes | { error: string }>;
  (op: 'start', parts: ExportPart[]): Promise<{ ok?: boolean; canceled?: boolean; error?: string }>; // the save dialog first
  (op: 'stop' | 'clear' | 'reveal'): Promise<{ ok: boolean }>;
}

// Query a Past You (main.ts yourselfOp). A failed op answers { error }.
type YFailed = { error: string; provider?: AskProvider };
export interface YourselfApi {
  (op: { op: 'versions' }): Promise<string[] | YFailed>;
  (op: { op: 'people'; version: string }): Promise<YPerson[] | YFailed>;
  (op: { op: 'open'; person: YPerson; version: string }): Promise<YOpened | YFailed>;
  (op: { op: 'ideas'; person: YPerson; version: string }): Promise<YIdea[] | YFailed>; // what to text as them, for that you
  (op: { op: 'status' }): Promise<{ state: 'ready' | 'stale' | 'missing' | 'no-library' } | YFailed>; // the lookup file: a quick look
  (op: { op: 'prepare' }): Promise<{ ready: boolean } | YFailed>;
  (op: { op: 'photos-name' }): Promise<string | null | YFailed>; // the name you said is you in Photos
  (op: { op: 'portraits'; versions: string[] }): Promise<YPortraits | YFailed>; // photos of you for each you, the one shown first
  (op: { op: 'pictures'; photos: YPortrait[] }): Promise<Record<string, string> | YFailed>; // each as a square picture, by its row
  (op: { op: 'faces'; people: YPerson[] }): Promise<Record<string, string> | YFailed>; // a picture of each person there is one of, by their id
  (op: { op: 'faceless' }): Promise<YFaceless | YFailed>; // with no photo of you: why, and how to get one
  (op: { op: 'in-photos'; name: string | null; versions: string[] }): Promise<YPortraits | YFailed>; // your face's name in Photos; the photos again
  (op: { op: 'pick-portrait'; version: string; photo: string }): Promise<{ ok: true } | YFailed>; // photo: its id
  (op: { op: 'send'; person: YPerson; version: string; text: string } | { op: 'simulate'; person: YPerson; version: string; topic: string; exchanges?: number } | { op: 'retry'; id: string }): Promise<{ conversation: YConversation; error?: undefined } | YFailed>;
  (op: { op: 'stop' | 'reset'; id: string }): Promise<unknown>;
}

export type AskPush = { id: string; turn: number; event?: AskEvent; conversation?: AskConversation };

// Overloads of the one "ask" channel (main.ts askOp).
export interface AskApi {
  (op: { op: 'list' }): Promise<AskSummary[]>;
  (op: { op: 'get'; id: string }): Promise<{ conversation: AskConversation | null; running: boolean } | null>;
  (op: { op: 'ask'; id: string | null; question: string } | { op: 'retry'; id: string }): Promise<{ id: string; error?: undefined } | { error: string; provider?: AskProvider; id?: undefined }>;
  (op: { op: 'check' }): Promise<AskView>; // look again for the agents, and the local model's server
  (op: { op: 'open-terminal' }): Promise<null>;
  (op: { op: 'sign-in'; harness: 'claude-code' | 'codex' }): Promise<{ ok: boolean; error?: string }>;
  (op: { op: 'open-sign-in-page'; harness: 'claude-code' | 'codex'; code?: boolean }): Promise<null>;
  (op: { op: 'sign-in-code'; harness: 'claude-code' | 'codex'; code: string }): Promise<{ ok: boolean; error?: string }>;
  (op: { op: 'stop' | 'remove'; id: string }): Promise<unknown>;
  (op: { op: 'settings'; patch: Partial<AskSettings>; whose?: 'you' }): Promise<AskSettings>; // whose: your model's, not the assistant's
  (op: { op: 'confirm-retention'; provider: AskProvider }): Promise<AskSettings>;
  (op: { op: 'set-key'; kind: KeyKind; key: string | null }): Promise<{ ok?: boolean; error?: string }>;
  (op: { op: 'record'; rowid: number }): Promise<AskRecord | null>;
  (op: { op: 'open-link'; url: string }): Promise<null>;
}

export interface AskRecord {
  rowid: number; source: string; kind: string; ts: string | null; ts_end?: string | null; author?: string | null; is_me?: number;
  thread_name?: string | null; participants?: string | null; title?: string | null; text?: string | null; url?: string | null;
  meta: Record<string, unknown>; files: string[];
}

declare global {
  interface Window {
    api: Api;
  }
}

export const api = window.api;
