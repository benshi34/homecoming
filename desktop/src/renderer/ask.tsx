// Ask: questions about your own data, answered by the model you pick, which looks things up with the corpus tools.
// Laid out like Messages: conversations on the left, the chosen one on the right with the composer under it. Every
// answer cites the records it rests on; a citation opens the record. An answer can also
// show things in place (embeds.tsx): a stretch of a conversation, photos, a map, a day, a chart over time, a person, an
// email, songs, a trip, a calendar, what a company decided about you. The agent that answers is picked from one
// list (AgentChoices), here and in AI Settings, for everything AI does; the composer says what it still needs, and fixes it in place.

import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type AgentReady, agentProvider, notYetTitle } from '../shared/setup.ts';
import {
  addEvent, type AgentNeed, agentNeed, answerOf, type AskConversation, type AskEvent, type AskProvider, type AskSummary, type AskTurn, companyOf,
  explainError, hostOf, isLocalAddress, keyCompany, type KeyKind, LINKS, LOCAL_SERVERS, type LocalServer, maybeNotYours, modelLabel, modelNow, modelsOf, needText, PROVIDER,
  providerLabel, PROVIDERS, RETENTION, retentionDetail, retentionOk, type SentFor,
} from '../shared/ask.ts';
import { CATALOG } from '../shared/catalog.ts';
import { ago, byClock } from '../shared/format.ts';
import { type Block, blocks, embedOf, embedWords, partialEmbed } from '../shared/markdown.ts';
import { PHONE_SOURCES } from '../shared/phone.ts';
import type { Snapshot } from '../shared/types.ts';
import { api, type AskRecord } from './api.ts';
import { markTried } from './tried.ts';
import { EmbedBlock, EmbedOpenContext } from './embeds.tsx';
import { Cite, CitedSheet, CiteContext, EventDetails } from './cited.tsx';
import { type ExploreAt, type ExploreMedia, isCalendarEvent, isError, placeOf, recordKind, recordTitle } from '../shared/explore.ts';
import { ConversationSheet, type ExploreLink, exploreOpenAt, exploreShow } from './explore.tsx';
import { Glyph } from './icons.tsx';
import { ASK_INTRO, AskIntroDemo, introSeen, IntroPage, markIntroSeen } from './intro.tsx';
import { animate, Banner, Button, GroupRow, Sheet, Spinner, useReadOnly, rowKeys } from './ui.tsx';
import { Verbs } from './verbs.tsx';

const EXAMPLES = [
  'Who have I texted the most this year?',
  'What was I doing this week last year?',
  'When did I last go to the dentist?',
  'What did I listen to most last month?',
];

// The conversation you were in, while the app runs: leaving Ask and coming back opens it again.
let lastOpen: string | null = null;
// A question to start with (Home's Ask card): a new conversation opens with it in the box, for you to send or change.
let startWith: string | null = null;
let aside: { example: string; draft: string } | null = null; // what was typed for a new conversation before that one, back once it's sent or left
const drafts = new Map<string | null, string>(); // typed and not sent, by conversation (null: a new one), while the app is open
export const DOUBLE_CLICK_MS = 600;
export function askWith(question: string) {
  startWith = question;
  lastOpen = null;
}

type AskSheet = null | 'provider' | { retention: AskProvider; then?: { q: string; retry?: boolean }; back?: 'provider' };

// onExplore: shows Explore, on the page a cited conversation's "Open in Explore" put it on.
// onAdd: to Add More, from an empty library.
export function AskPage({ snap, toolbar, onExplore, onAdd }: { snap: Snapshot; toolbar: ReactNode; onExplore?: () => void; onAdd?: () => void }) {
  const [list, setList] = useState<AskSummary[]>([]);
  const [sel, setSel] = useState<string | null>(lastOpen); // null: a new conversation
  const [conv, setConv] = useState<AskConversation | null>(null);
  const [running, setRunning] = useState(false);
  const [sheet, setSheet] = useState<AskSheet>(null);
  const [record, setRecord] = useState<number | null>(null);
  const [conversation, setConversation] = useState<number | null>(null);
  const [cited, setCited] = useState<number | null>(null); // a citation opened
  const toExplore = onExplore && ((at: ExploreAt) => {
    exploreOpenAt(at);
    onExplore();
  });
  // What an answer shows (a person, a trip, a day, What They Know) opens its page in Explore.
  const showInExplore = useMemo(() => onExplore && ((l: ExploreLink) => {
    exploreShow(l);
    onExplore();
  }), [onExplore]);
  const [error, setError] = useState<string | null>(null);
  // What's typed and not sent yet: each conversation's own, there again on coming back to it or to the page.
  const [draft, setDraftShown] = useState(() => {
    if (startWith) {
      const typed = drafts.get(null) ?? '';
      if (typed.trim() && typed !== startWith) aside = { example: startWith, draft: typed };
      drafts.set(null, startWith);
    }
    startWith = null;
    return drafts.get(lastOpen) ?? '';
  });
  const setDraft = (text: string, of = sel) => {
    drafts.set(of, text);
    setDraftShown(text);
  };
  const backFromAside = () => {
    if (aside && [undefined, '', aside.example].includes(drafts.get(null))) drafts.set(null, aside.draft);
    aside = null;
  };
  useEffect(() => backFromAside, []);
  const sending = useRef(false); // a question on its way: a second click or Return isn't another
  const [deleting, setDeleting] = useState<string | null>(null);
  // What Ask is for, with a demo (intro.tsx): in place of a new conversation, the first time; again from its See How Ask Works.
  const [intro, setIntro] = useState(() => !introSeen(snap, 'ask'));
  const introShown = intro && !sel;
  // The back button: the start page from any conversation, and Continue brings you back to the one you were in.
  const [before, setBefore] = useState<string | null>(null);
  const toIntro = () => animate(() => {
    setBefore(sel);
    if (sel) open(null);
    setIntro(true);
  }, 'back');
  const pastIntro = () => animate(() => {
    markIntroSeen(snap, 'ask');
    setIntro(false);
    if (before) open(before);
    setBefore(null);
  }, 'forward');
  const selRef = useRef(sel);
  selRef.current = sel;
  const s = snap.ask.settings;
  const need = agentNeed(snap.ask);

  const refreshList = () => void api.ask({ op: 'list' }).then(setList);
  useEffect(refreshList, []);

  useEffect(() => api.onAsk((ch, p) => {
    if (ch === 'ask-done') refreshList();
    if (p.id !== selRef.current) return;
    if (ch === 'ask-event' && p.event) {
      const e = p.event;
      setConv((c) => {
        if (!c?.turns[p.turn]) return c;
        const turns = c.turns.slice();
        const t = { ...turns[p.turn], events: turns[p.turn].events.slice() };
        addEvent(t, e);
        turns[p.turn] = t;
        return { ...c, turns };
      });
    } else if (ch === 'ask-done' && p.conversation) {
      setConv(p.conversation);
      setRunning(false);
    }
  }), []);

  const picked = useRef(0); // counts each conversation opened
  const open = (id: string | null) => {
    picked.current++;
    setSel(id);
    lastOpen = id;
    setDraftShown(drafts.get(id) ?? '');
    setError(null);
    if (!id) {
      setConv(null);
      setRunning(false);
      return;
    }
    void api.ask({ op: 'get', id }).then((r) => {
      if (selRef.current !== id) return;
      if (!r?.conversation) return open(null); // deleted since
      setConv(r.conversation);
      setRunning(!!r.running);
    });
  };
  useEffect(() => {
    if (sel) open(sel);
  }, []);

  // confirmed: the person just confirmed the provider's settings (this render's settings don't know yet).
  // retry: ask the last question again, in place of its answer.
  const send = async (question: string, opts: { confirmed?: boolean; retry?: boolean } = {}) => {
    const q = question.trim();
    if (!q || running || sending.current) return false;
    if (need) {
      // The composer says what's missing, with the fix; the question waits in the box.
      if (!opts.retry) setDraft(q);
      return false;
    }
    if (!opts.confirmed && !retentionOk(s, s.provider)) {
      setSheet({ retention: s.provider, then: { q, retry: opts.retry } });
      return false;
    }
    setError(null);
    sending.current = true;
    const at = picked.current;
    const r = await api.ask(opts.retry && sel ? { op: 'retry', id: sel } : { op: 'ask', id: sel, question: q }).finally(() => (sending.current = false));
    if (r.error === 'confirm-retention') {
      setSheet({ retention: r.provider ?? s.provider, then: { q, retry: opts.retry } }); // main's settings may be newer than this render's
      return false;
    }
    if (r.error !== undefined) {
      setError(r.error);
      return false;
    }
    // Sent from the box, it's gone from it; an example, or Try Again, leaves what you were typing.
    if (!opts.retry && drafts.get(sel)?.trim() === q) {
      drafts.set(sel, '');
      if (!sel) backFromAside();
    }
    refreshList();
    markTried('ask');
    if (picked.current !== at) return true; // another conversation was opened while it was on its way: stay there
    const now = new Date().toISOString();
    const turn: AskTurn = { question: q, provider: s.provider, model: modelNow(snap.ask), startedAt: now, events: [], answer: '' };
    setConv((c) => (c && c.id === r.id ? { ...c, turns: [...(opts.retry ? c.turns.slice(0, -1) : c.turns), turn] }
      : { id: r.id, title: q, createdAt: now, updatedAt: now, turns: [turn] }));
    setSel(r.id);
    selRef.current = r.id;
    lastOpen = r.id;
    setRunning(true);
    setDraftShown(drafts.get(r.id) ?? '');
    return true;
  };
  const last = conv?.turns.at(-1);
  // Whether an answer may not be from your data (nothing was looked up for it). With nothing in your library yet, it's not
  // the answer that's missing something.
  const unsure = (i: number) => snap.summary.records > 0 && maybeNotYours(conv?.turns ?? [], i);
  // (Not while the AI still needs something: the box says what, with the way to it.)
  const retry = last && !running && !need && (last.error || last.stopped || unsure(conv!.turns.length - 1)) ? () => void send(last.question, { retry: true }) : undefined;

  const remove = (id: string) => {
    setDeleting(null);
    void api.ask({ op: 'remove', id }).then(() => {
      refreshList();
      drafts.delete(id);
      if (selRef.current === id) open(null);
    });
  };
  const doomed = deleting ? list.find((c) => c.id === deleting) : null;

  return (
    <>
      {/* The start page has the whole page: the conversations come with Continue. */}
      {!introShown && <div className="column" data-testid="ask-list">
        <div className="toolbar drag">
          <div>
            <h1>Ask</h1>
            <div className="sub">{list.length === 1 ? '1 conversation' : `${list.length} conversations`}</div>
          </div>
          <div className="spacer" />
          <button className="icon-btn no-drag" onClick={() => open(null)} title="New Conversation" aria-label="New Conversation" data-testid="ask-new"><Glyph name="compose" size={16} /></button>
        </div>
        <div className="scroll">
          <div className="list">
            <div className={`lrow ${sel === null ? 'selected' : ''}`} onClick={() => open(null)} {...rowKeys(() => open(null))} data-testid="ask-row-new">
              <div className="main"><div className="name"><span className="n">New Conversation</span></div></div>
            </div>
            {list.map((c) => (
              <div key={c.id} className={`lrow ${sel === c.id ? 'selected' : ''}`} onClick={() => open(c.id)} {...rowKeys(() => open(c.id))} data-testid="ask-row">
                <div className="main">
                  <div className="name"><span className="n">{c.title}</span></div>
                  <div className="status">{ago(c.updatedAt, new Date())}{c.turns > 1 ? ` · ${c.turns} questions` : ''}{c.failed ? ' · Not answered' : ''}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>}
      <div className={`column ${introShown ? 'ask-alone' : ''}`} data-testid="ask">
        <div className={`toolbar drag ${introShown ? '' : 'lined'}`}>
          {!introShown && <button className="icon-btn no-drag ask-intro-back" onClick={toIntro} title="Back to the Introduction" aria-label="Back to the Introduction" data-testid="ask-intro-back"><Glyph name="chevronLeft" size={16} strokeWidth={2.2} /></button>}
          {introShown ? <h1>Ask</h1> : <button className={`provider-btn no-drag ${need ? 'needs' : ''}`} onClick={() => setSheet('provider')} data-testid="ask-provider"
            title={need ? needText(need) : 'Your assistant'}>
            <Glyph name={PROVIDER[s.provider].cloud ? 'globe' : 'laptop'} size={14} />
            {PROVIDER[s.provider].name}
            <span className="sub">{modelLabel(modelNow(snap.ask))}</span>
            {need && <span className="provider-warn" data-testid="ask-provider-needs"><Glyph name="warning" size={13} /></span>}
            <Glyph name="chevronDown" size={10} strokeWidth={2.4} />
          </button>}
          <div className="spacer" />
          {sel && <button className="icon-btn no-drag" onClick={() => setDeleting(sel)} title="Delete Conversation" aria-label="Delete Conversation" data-testid="ask-delete"><Glyph name="trash" size={16} /></button>}
          {toolbar}
        </div>
        {introShown ? <IntroPage {...ASK_INTRO} demo={<AskIntroDemo />} onContinue={pastIntro} /> : (
          <CiteContext.Provider value={setCited}>
            <EmbedOpenContext.Provider value={showInExplore ?? null}>
              <Chat conv={conv} running={running} now={s.provider} unsure={unsure} onRecord={setRecord} onConversation={setConversation} onExample={(q) => void send(q)} onRetry={retry}
                onSettings={() => setSheet('provider')} signingIn={snap.ask.signingIn} onIntro={toIntro} onAdd={snap.loaded !== false && !snap.summary.records ? onAdd : undefined} />
            </EmbedOpenContext.Provider>
          </CiteContext.Provider>
        )}
        {error && <div className="ask-error"><Banner kind="error">{error}</Banner></div>}
        {!introShown && <Composer text={draft} setText={setDraft} running={running} onSend={(q) => send(q)} onStop={() => sel && void api.ask({ op: 'stop', id: sel })} snap={snap}
          need={need} onRetention={() => setSheet({ retention: s.provider })} onChoose={() => setSheet('provider')} />}
      </div>
      {sheet === 'provider' && <ProviderSheet snap={snap} onClose={() => setSheet(null)} onRetention={(p) => setSheet({ retention: p, back: 'provider' })} />}
      {sheet && typeof sheet === 'object' && RETENTION[sheet.retention] && (
        <RetentionSheet provider={sheet.retention} confirmed={retentionOk(s, sheet.retention)} onClose={() => setSheet(sheet.back ?? null)}
          onConfirm={() => void api.ask({ op: 'confirm-retention', provider: sheet.retention }).then(() => {
            const then = sheet.then;
            setSheet(sheet.back ?? null);
            if (then) void send(then.q, { confirmed: true, retry: then.retry });
          })} />
      )}
      {doomed && (
        <ConfirmSheet title={`Delete “${doomed.title}”?`} testId="ask-delete-confirm" action="Delete" onCancel={() => setDeleting(null)} onConfirm={() => remove(doomed.id)}>
          {running && doomed.id === sel ? 'It\'s still answering: deleting the conversation stops the answer. ' : ''}It's deleted from this Mac, and can't be brought back.
        </ConfirmSheet>
      )}
      {conversation !== null && <ConversationSheet rowid={conversation} onClose={() => setConversation(null)} onRecord={setRecord} onExplore={toExplore} />}
      {cited !== null && <CitedSheet key={cited} rowid={cited} onClose={() => setCited(null)} onExplore={toExplore} />}
      {record !== null && <RecordSheet rowid={record} onClose={() => setRecord(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- the conversation

// onIntro: Ask's start page again (intro.tsx), from a new conversation. unsure: whether an answer may not be from your data.
// onAdd: there's nothing in the library to ask about, and this adds something.
function Chat({ conv, running, now, unsure, onRecord, onConversation, onExample, onRetry, onSettings, signingIn, onIntro, onAdd }: {
  conv: AskConversation | null; running: boolean; now: AskProvider; unsure: (i: number) => boolean; onRecord: (n: number) => void; onConversation: (n: number) => void; onExample: (q: string) => void;
  onRetry?: () => void; onSettings: () => void; signingIn?: Snapshot['ask']['signingIn']; onIntro: () => void; onAdd?: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const last = conv?.turns[conv.turns.length - 1];
  const tail = last?.events.at(-1);
  const size = last ? last.events.length + (tail?.t === 'text' || tail?.t === 'thinking' ? tail.text.length : 0) : 0;
  const turns = conv?.turns.length ?? 0;
  // Follow the answer as it streams, and what comes under it once it's done, unless you've scrolled up to read.
  useEffect(() => {
    const b = box.current;
    if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 160) end.current?.scrollIntoView({ block: 'end' });
  }, [size, running, conv?.id]);
  // A question just asked (or a conversation just opened) is shown, wherever you'd scrolled to.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' }); // (it returns a promise now: not an effect's cleanup)
  }, [turns, conv?.id]);
  if (!conv?.turns.length) {
    return (
      <div className="scroll ask-empty" data-testid="ask-empty">
        <div className="ask-hello">
          <Glyph name="bubble" size={30} />
          <h2>Ask about your life</h2>
          {onAdd ? <>
            <p data-testid="ask-nothing">There's nothing in your library to ask about yet.</p>
            <Button kind="primary" onClick={onAdd} testAction="ask-add">Add Sources…</Button>
          </> : <>
            <p>Every answer shows where it came from.</p>
            <div className="ask-examples">
              {EXAMPLES.map((q) => <button key={q} className="example no-drag" onClick={() => onExample(q)}>{q}</button>)}
            </div>
          </>}
          <button className="link ask-intro-again no-drag" onClick={onIntro} data-action="ask-intro-again"><Glyph name="play" size={9} />See How Ask Works</button>
        </div>
      </div>
    );
  }
  return (
    <div className="scroll" ref={box} data-testid="ask-chat">
      <div className="ask-turns">
        {conv.turns.map((t, i) => {
          const isLast = i === conv.turns.length - 1;
          return <Turn key={i} turn={t} live={running && isLast} by={t.provider !== now ? PROVIDER[t.provider]?.name : undefined} unsure={unsure(i)} onRecord={onRecord} onConversation={onConversation} onRetry={isLast ? onRetry : undefined} onSettings={onSettings} signingIn={signingIn} />;
        })}
        <div ref={end} />
      </div>
    </div>
  );
}

// onRetry: the last question can be asked again: it failed or was stopped, or its answer may not be from your data (unsure).
// onSettings: opens who does the work. signingIn: the sign-ins under way. by: who is answering, when that's no longer the AI picked.
export function Turn({ turn, live, by, unsure, onRecord, onConversation, onRetry, onSettings, signingIn }: {
  turn: AskTurn; live: boolean; by?: string; unsure?: boolean; onRecord: (n: number) => void; onConversation?: (n: number) => void; onRetry?: () => void; onSettings?: () => void;
  signingIn?: Snapshot['ask']['signingIn'];
}) {
  const failed = !!turn.error;
  // A failed turn has no answer: what the agent said on its way out was the error, shown below in plain words.
  const answer = failed ? '' : (live ? '' : turn.answer) || answerOf(turn.events);
  // What it's waiting for (another answer, the network), while that's the last thing that happened.
  const tail = turn.events.at(-1);
  const waiting = tail?.t === 'notice' ? tail.text : '';
  const again = onRetry && <> <button className="link" onClick={onRetry} data-action="ask-retry">Try Again</button></>;
  return (
    <div className="turn" data-testid="ask-turn">
      <div className="q-row"><div className="q selectable">{turn.question}</div></div>
      <div className="a">
        {answer && <div className="answer selectable" data-testid="ask-answer"><Markdown text={answer} live={live} onRecord={onRecord} onConversation={onConversation} /></div>}
        {live && !answer && <div className="thinking" role="status" aria-label={waiting || 'Answering…'} data-testid="ask-working"><Spinner size={13} />{waiting || (by ? `${by} is answering…` : <Verbs />)}</div>}
        {failed && <TurnError turn={turn} onRetry={onRetry} onSettings={onSettings} signingIn={signingIn} />}
        {turn.stopped && !failed && <div className="notice">Stopped.{again}</div>}
        {!live && unsure && <div className="notice" data-testid="ask-unsure">This may not be from your data.{!turn.missed && again}</div>}
        {!live && turn.missed && <TurnError turn={{ ...turn, ...turn.missed, errorDetail: turn.missed.errorDetail ?? '' }} had onRetry={onRetry} onSettings={onSettings} signingIn={signingIn} />}
      </div>
    </div>
  );
}

// What went wrong, in plain words, with what fixes it; the agent's own words under Details. A turn saved before errors
// were explained gets its explanation here.
function TurnError({ turn, had, onRetry, onSettings, signingIn }: { turn: AskTurn; had?: boolean; onRetry?: () => void; onSettings?: () => void; signingIn?: Snapshot['ask']['signingIn'] }) {
  const [open, setOpen] = useState(false);
  const saved = turn.errorDetail !== undefined;
  const raw = saved ? turn.errorDetail! : [...turn.events.filter((e) => e.t === 'error').map((e) => (e as { text: string }).text), turn.error!].join('\n');
  const x = saved ? { text: turn.error!, fix: turn.fix } : explainError(turn.provider, raw);
  const harness = PROVIDER[turn.provider]?.harness ?? 'claude-code';
  return (
    <div className="turn-error" data-testid="ask-turn-error">
      <Banner kind="error">
        <div data-testid="ask-error-text">{x.text}{had && ' The answer above is the one you had.'}</div>
        <div className="turn-error-actions">
          {x.fix === 'sign-in' && <SignInButton harness={harness} signing={signingIn?.[harness]} />}
          {(x.fix === 'key' || x.fix === 'model') && onSettings && <Button size="small" onClick={onSettings} testAction="ask-fix-settings">{x.fix === 'key' ? 'Check the Key…' : 'Choose a Model…'}</Button>}
          {x.fix === 'install' && <Button size="small" onClick={() => openLink(LINKS[harness].url)}>{LINKS[harness].label}…</Button>}
          {onRetry && <Button size="small" onClick={onRetry} testAction="ask-retry">Try Again</Button>}
          {raw.trim() && raw.trim() !== x.text && (
            <button className="disclose-btn" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="ask-error-details">
              <Glyph name="chevronRight" size={9} strokeWidth={2.4} className={`disclose ${open ? 'open' : ''}`} />Details
            </button>
          )}
        </div>
        {open && <pre className="error-detail selectable">{raw.trim()}</pre>}
      </Banner>
    </div>
  );
}

const openLink = (url: string) => void api.ask({ op: 'open-link', url });

function Composer({ text, setText, running, onSend, onStop, snap, need, onRetention, onChoose }: {
  text: string; setText: (t: string) => void; running: boolean; onSend: (q: string) => Promise<boolean>; onStop: () => void; snap: Snapshot;
  need: AgentNeed | null; onRetention: () => void; onChoose: () => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const t = ta.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${Math.min(160, t.scrollHeight)}px`;
  }, [text]);
  // Stop comes up where Ask was, so the second click of a double click isn't it.
  const asked = useRef(-DOUBLE_CLICK_MS);
  const go = () => {
    asked.current = performance.now();
    void onSend(text);
  };
  const stop = () => performance.now() - asked.current > DOUBLE_CLICK_MS && onStop();
  return (
    <div className="composer">
      <div className="composer-box">
        <textarea ref={ta} value={text} rows={1} placeholder="Ask about your data" data-testid="ask-input"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              go();
            }
          }} />
        {running
          ? <button className="send stop" onClick={stop} title="Stop" aria-label="Stop" data-testid="ask-stop"><span className="stop-square" /></button>
          : <button className="send" onClick={go} disabled={!text.trim() || !!need} title={need ? needText(need) : 'Ask'} aria-label="Ask" data-testid="ask-send"><Glyph name="arrowUp" size={14} strokeWidth={2.6} /></button>}
      </div>
      {need ? <AgentNeedNote snap={snap} need={need} onChoose={onChoose} /> : <PrivacyLine snap={snap} onOpen={onRetention} testId="ask-privacy" />}
    </div>
  );
}

// Under the composer (and in the agent sheet): whether the provider's data settings are checked, or that nothing
// leaves this Mac.
// provider: another than the one picked (Query a Past You's: your model).
export function PrivacyLine({ snap, onOpen, testId, provider }: { snap: Snapshot; onOpen: () => void; testId?: string; provider?: AskProvider }) {
  const s = snap.ask.settings;
  const p = provider ?? s.provider;
  const r = RETENTION[p];
  if (!r) return <div className="privacy" data-testid={testId}><Glyph name="lock" size={13} /><span>Answered on this Mac: nothing leaves it.</span></div>;
  const ok = retentionOk(s, p);
  const company = companyOf(p);
  const on = ok ? new Date(s.retention[p]!).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  return (
    <div className={`privacy ${ok ? '' : 'unconfirmed'}`} data-testid={testId}>
      <Glyph name={ok ? 'shield' : 'warning'} size={13} />
      {ok
        ? <span>Checked {on}: {r.done} <button className="link" onClick={onOpen}>Details</button></span>
        : <span>Before your data goes to {company}, check how long it's kept, and that it isn't used for training. <button className="link" onClick={onOpen}>Check now…</button></span>}
    </div>
  );
}

// What the agent picked still needs before it can answer, with the fix right there: its key, a way to get it, or a
// look at the local model's server again.
export function AgentNeedNote({ snap, need, onChoose }: { snap: Snapshot; need: AgentNeed; onChoose?: () => void }) {
  const [checking, setChecking] = useState(false);
  const signing = need.kind === 'sign-in' ? snap.ask.signingIn?.[need.harness] : undefined;
  const check = () => {
    setChecking(true);
    void api.ask({ op: 'check' }).finally(() => setChecking(false));
  };
  return (
    <div className="agent-need" data-testid="agent-need">
      <div className="agent-need-head"><Glyph name="warning" size={13} /><span data-testid="agent-need-text">{signing ? signingText(signing) : needText(need)}</span></div>
      {need.kind === 'key' && <KeyField key={need.key} snap={snap} kind={need.key} />}
      <div className="agent-need-actions">
        {need.kind === 'install' && <Button size="small" onClick={() => openLink(LINKS[need.harness].url)} testAction="agent-get">{LINKS[need.harness].label}…</Button>}
        {need.kind === 'sign-in' && <SignInButton harness={need.harness} signing={signing} />}
        {(need.kind === 'install' || need.kind === 'local' || need.kind === 'sign-in' || need.kind === 'local-model') && <Button size="small" onClick={check} disabled={checking} testAction="agent-check">{checking ? 'Checking…' : 'Check Again'}</Button>}
        {onChoose && <Button size="small" kind="plain" onClick={onChoose} testAction="agent-choose">{need.kind === 'local-address' ? 'Change the Address…' : need.kind === 'local-model' ? 'Pick a Model…' : 'Choose Another…'}</Button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- answers, as Markdown

export function Markdown({ text, live, onRecord, onConversation }: { text: string; live?: boolean; onRecord: (n: number) => void; onConversation?: (n: number) => void }) {
  // While it streams in, a conversation or photos still being named shows nothing yet, not half its name.
  const lines = text.split('\n');
  const shown = live && partialEmbed(lines[lines.length - 1]) ? lines.slice(0, -1).join('\n') : text;
  return <>{blocks(shown).map((b, i) => renderBlock(b, i, onRecord, onConversation))}</>;
}

function renderBlock(b: Block, key: number, onRecord: (n: number) => void, onConversation?: (n: number) => void): ReactNode {
  const inl = (s: string) => inline(s, onRecord);
  switch (b.t) {
    case 'embed': return <EmbedBlock key={`${key}:${b.lines[0]}`} embed={b.embed!} onRecord={onRecord} onConversation={onConversation} />;
    case 'code': return <pre key={key} className="md-code">{b.lines.join('\n')}</pre>;
    case 'h': return b.level === 1 ? <h3 key={key}>{inl(b.lines[0])}</h3> : <h4 key={key}>{inl(b.lines[0])}</h4>;
    case 'quote': return <blockquote key={key}>{inl(b.lines.join(' '))}</blockquote>;
    case 'table': {
      const cells = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const [head, ...rows] = b.lines;
      return (
        <div key={key} className="md-table"><table>
          <thead><tr>{cells(head).map((c, i) => <th key={i}>{inl(c)}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{cells(r).map((c, j) => <td key={j}>{inl(c)}</td>)}</tr>)}</tbody>
        </table></div>
      );
    }
    case 'ul':
    case 'ol': {
      const items: string[] = [];
      for (const l of b.lines) {
        if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) items.push(l.replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
        else items[items.length - 1] += ` ${l.trim()}`;
      }
      const Tag = b.t;
      return <Tag key={key}>{items.map((it, i) => <li key={i}>{inl(it)}</li>)}</Tag>;
    }
    default: return <p key={key}>{b.lines.map((l, i) => <span key={i}>{i > 0 && <br />}{inl(l)}</span>)}</p>;
  }
}

// Inline Markdown: `code`, **bold**, *italic*, [label](record:123) citations, [label](https://…) links (shown,
// not opened: they come from the data). A [[chat:…]], [[photos:…]] or the like inside a sentence is a citation of its
// first record, or just its words (a day, a person) when it names no record.
export function inline(s: string, onRecord: (n: number) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|(?<![\w*])\*([^*\s][^*]*?)\*(?!\w)|(\[\[\s*[a-z][a-z-]*\s*(?::[^\]\n]*)?\]\])|\[([^\]]+)\]\(([^)\s]+)\)|\b(record:|#)(\d{3,})\b/g;
  let at = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(s))) {
    if (m.index > at) out.push(s.slice(at, m.index));
    if (m[1] !== undefined) out.push(<code key={k++}>{m[1]}</code>);
    else if (m[2] !== undefined || m[3] !== undefined) out.push(<strong key={k++}>{inline(m[2] ?? m[3], onRecord)}</strong>);
    else if (m[4] !== undefined) out.push(<em key={k++}>{inline(m[4], onRecord)}</em>);
    else if (m[5] !== undefined) {
      const e = embedOf(m[5]);
      const w = e && embedWords(e);
      out.push(!w ? m[5] : w.rowid ? <Cite key={k++} rowid={w.rowid} onRecord={onRecord}>{w.words}</Cite> : w.words);
    } else if (m[6] !== undefined) {
      const rec = /^record:(\d+)$/.exec(m[7]);
      out.push(rec
        ? <Cite key={k++} rowid={Number(rec[1])} onRecord={onRecord}>{inline(m[6], onRecord)}</Cite>
        : <span key={k++} className="md-link" title={m[7]}>{inline(m[6], onRecord)}</span>);
    } else if (m[8] === 'record:') {
      const n = Number(m[9]);
      out.push(<Cite key={k++} rowid={n} onRecord={onRecord}>source</Cite>);
    } else out.push(m[0]); // "#1234" in prose stays text
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}

// ---------------------------------------------------------------- who does the work

// The five ways an agent can do the work, as one list. The one picked shows what it needs right under it (its key, the
// model, the local model's server), so nothing is behind another sheet. On AI Settings, in the Setup Assistant, and in
// Ask's sheet. An agent that isn't on this Mac can't be picked; if it's the one picked already, it says so.
// testPrefix: the rows' test ids ("ai-provider" on AI Settings, "provider" in Ask's sheet). Everything AI does uses the
// one picked: picking Codex says Do It for Me isn't there with it yet (it's coming); picking an API key for Claude Code
// says so too if Do It for Me was on. Then the key field, if it has one, is ready to paste into again.
// Picking the agent: saved, and said at once when Do It for Me won't work with it (the sheet). picked: the one just
// picked here, whose key field takes the focus.
function useChooseAgent(snap: Snapshot, onChoose?: (p: AskProvider) => void) {
  const [picked, setPicked] = useState<AskProvider | null>(null);
  const [notYet, setNotYet] = useState<AgentReady | null>(null);
  // Look again for the agents, and whether the local model's server answers (on this Mac only).
  useEffect(() => void api.ask({ op: 'check' }), []);
  const choose = (id: AskProvider) => {
    setPicked(id);
    onChoose?.(id);
    void api.ask({ op: 'settings', patch: { provider: id } });
    const can = agentProvider(id, providerLabel(id));
    if (!can.ok && snap.settings.aiOn === true && (can.soon || snap.settings.agentExports)) setNotYet(can);
  };
  const closeNotYet = () => {
    setNotYet(null);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-testid=provider-detail] [data-testid=ask-key]')?.focus());
  };
  const sheet = notYet && (
    <Sheet onClose={closeNotYet} testId="agent-not-yet" width={460}>
      <h2>{notYetTitle(notYet)}</h2>
      <p>{notYet.why}</p>
      <div className="sheet-actions"><Button kind="primary" onClick={closeNotYet} testAction="agent-not-yet-ok">OK</Button></div>
    </Sheet>
  );
  return { picked, choose, sheet };
}

// AI Settings' card for your assistant: the agent in a pop-up menu, how it's set up under it, and what it still needs.
export function AgentPicker({ snap }: { snap: Snapshot }) {
  const s = snap.ask.settings;
  const { picked, choose, sheet } = useChooseAgent(snap);
  const locked = useReadOnly();
  return (
    <>
      {sheet}
      <select className="select ai-pick" value={s.provider} onChange={(e) => choose(e.target.value as AskProvider)} aria-label="Your assistant runs on"
        data-testid="ai-provider-pick" disabled={!!locked} title={locked ?? undefined}>
        {PROVIDERS.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.auth}{snap.ask.installed[x.harness] ? '' : ' (not on this Mac)'}</option>)}
      </select>
      <div className="ai-card-status" data-testid="ai-assistant-status"><ChoiceStatus snap={snap} p={s.provider} /></div>
      <ProviderDetail snap={snap} focusKey={picked === s.provider} />
    </>
  );
}

export function AgentChoices({ snap, testPrefix, compact, onChoose }: {
  snap: Snapshot; testPrefix: string; compact?: boolean; onChoose?: (p: AskProvider) => void;
}) {
  const s = snap.ask.settings;
  const [advanced, setAdvanced] = useState(false);
  const { picked, choose, sheet } = useChooseAgent(snap, onChoose);
  return (
    <>
      {sheet}
      {(compact && !advanced ? [PROVIDER[s.provider]] : PROVIDERS).map((x) => {
        const sel = x.id === s.provider;
        const here = snap.ask.installed[x.harness];
        return (
          <Fragment key={x.id}>
            <GroupRow title={<>{x.name} <span className="sub">· {x.auth}</span></>} subtitle={<ChoiceStatus snap={snap} p={x.id} />} selected={sel} chevron={false}
              style={here || sel ? undefined : { opacity: 0.55 }} onClick={here && !sel ? () => choose(x.id) : undefined} testId={`${testPrefix}-${x.id}`}
              trailing={sel ? <Glyph name="check" size={14} strokeWidth={2.6} /> : undefined} />
            {sel && (!compact || advanced || ['install', 'key', 'local', 'local-address', 'local-model'].includes(agentNeed(snap.ask)?.kind ?? ''))
              && <ProviderDetail snap={snap} focusKey={picked === x.id} simple={compact && !advanced} />}
          </Fragment>
        );
      })}
      {compact && (
        // The other AIs, and the model the one picked runs: a row like the rest, that opens in place and folds back.
        <GroupRow title={advanced ? 'Fewer choices' : 'More choices'} chevron={false} onClick={() => setAdvanced(!advanced)} testId="ai-more"
          subtitle={advanced ? `Back to just ${PROVIDER[s.provider].name} · ${PROVIDER[s.provider].auth}` : `${PROVIDER[s.provider].harness === 'codex' ? 'Claude Code' : 'Codex'}, an API key or a model on this Mac`}
          trailing={<Glyph name={advanced ? 'chevronDown' : 'chevronRight'} size={12} strokeWidth={2.2} className="grow-chevron" />} />
      )}
    </>
  );
}

// A choice's line under its name: what it uses, or what it still needs (as a warning).
export function ChoiceStatus({ snap, p }: { snap: Snapshot; p: AskProvider }) {
  const x = PROVIDER[p];
  const a = snap.ask;
  const warn = (t: ReactNode) => <span className="warn-text"><Glyph name="warning" size={11} strokeWidth={2.2} />{t}</span>;
  if (!a.installed[x.harness]) {
    // The one picked has its way to get it right under it (ProviderDetail).
    return p === a.settings.provider ? warn(`${x.harness === 'codex' ? 'Codex' : 'Claude Code'} isn't on this Mac`) : <>Not on this Mac · <button className="link" onClick={(e) => {
      e.stopPropagation();
      openLink(LINKS[x.harness].url);
    }}>{LINKS[x.harness].label}…</button></>;
  }
  if (x.needsKey) return a.keys[x.needsKey] ? <>Key saved</> : warn('Needs a key');
  if (p === 'local') {
    const url = a.settings.localUrl;
    const name = LOCAL_SERVERS[a.settings.localServer]?.name ?? 'The model server';
    if (!isLocalAddress(url)) return warn(`${hostOf(url)} isn't on this Mac`);
    const st = a.local?.url === url ? a.local.up : null;
    if (st === true) return <span className="ok-text">{name} is running</span>;
    if (st === false) return warn(`${name} isn't running`);
    return <>{name}</>;
  }
  // Signed in with your account: whether it is, as Claude Code or Codex says, and as whom. A sign-in under way first.
  const si = a.signIn?.[x.harness];
  const under = a.signingIn?.[x.harness];
  if (under) {
    return <>{warn(signingText(under))} · <SignInButton harness={x.harness} signing={under} link /></>;
  }
  if (si?.state === 'in') {
    const who = si.who ? `Signed in as ${si.who}` : `Signed in${si.how ? ` with ${si.how}` : ''}`;
    return <span className="ok-text" data-testid={`signed-in-${x.harness}`}><Glyph name="checkCircle" size={11} strokeWidth={2.2} />{who}{si.plan ? ` · ${si.plan}` : ''}</span>;
  }
  if (si?.state === 'out') return <>{warn('Not signed in')} · <SignInButton harness={x.harness} link /></>;
  return x.harness === 'codex' ? <>Uses the sign-in in Codex on this Mac</> : <>Uses the sign-in in Claude Code on this Mac</>;
}

// What the choice picked needs set, in place: the key, the model, the local server. whose: your model's (with a snapshot
// of its settings: yourAgent), else the assistant's. sameServer: your model's is on the server your assistant's card sets.
export function ProviderDetail({ snap, focusKey, simple, whose, sameServer }: { snap: Snapshot; focusKey: boolean; simple?: boolean; whose?: 'you'; sameServer?: boolean }) {
  const s = snap.ask.settings;
  const p = s.provider;
  const info = PROVIDER[p];
  const installed = snap.ask.installed[info.harness];
  const [checking, setChecking] = useState(false);
  const check = () => {
    setChecking(true);
    void api.ask({ op: 'check' }).finally(() => setChecking(false));
  };
  return (
    <div className="provider-detail" data-testid={whose ? 'yours-detail' : 'provider-detail'}>
      {!installed && (
        <div className="provider-detail-banner">
          <Banner kind="warning">
            {p === 'local' ? 'Get Codex first. It\'s free, with no account needed.'
              : `${info.harness === 'codex' ? 'Codex comes with the ChatGPT app, or install it on its own.' : 'Install Claude Code.'}${info.auth.startsWith('Your') ? ' Then sign in here.' : ''}`}
            <div className="banner-actions">
              <Button size="small" onClick={() => openLink(LINKS[info.harness].url)}>{LINKS[info.harness].label}…</Button>
              <Button size="small" onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Check Again'}</Button>
            </div>
          </Banner>
        </div>
      )}
      <div className="form-grid">
        {info.needsKey && <><label>API key</label><KeyField key={info.needsKey} snap={snap} kind={info.needsKey} autoFocus={focusKey} /></>}
        {p === 'local' && (sameServer ? <><label>Server</label><div className="field-hint" data-testid="yours-same-server">The same as your assistant's</div></>
          : <LocalFields snap={snap} id={whose ? 'yours' : 'ask'} />)}
        {(!simple || p === 'local') && <><label htmlFor={whose ? 'yours-model' : 'ask-model'}>Model</label><ModelField snap={snap} whose={whose} /></>}
      </div>
    </div>
  );
}

// The local model's server: which one, its address, and whether it answers.
function LocalFields({ snap, id }: { snap: Snapshot; id: string }) {
  const s = snap.ask.settings;
  const [url, setUrl] = useState(s.localUrl);
  const [bad, setBad] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    setUrl(s.localUrl);
    setBad(false);
  }, [s.localUrl]);
  const save = () => {
    if (url.trim() === s.localUrl) return setBad(false);
    if (!isLocalAddress(url)) return setBad(true);
    setBad(false);
    void api.ask({ op: 'settings', patch: { localUrl: url.trim() } });
  };
  const local = isLocalAddress(s.localUrl);
  const st = snap.ask.local?.url === s.localUrl ? snap.ask.local.up : null;
  const name = LOCAL_SERVERS[s.localServer]?.name ?? 'the model server';
  const check = () => {
    setChecking(true);
    void api.ask({ op: 'check' }).finally(() => setChecking(false));
  };
  return (
    <>
      <label htmlFor={`${id}-local-server`}>Server</label>
      <div>
        <select id={`${id}-local-server`} className="select" value={s.localServer} onChange={(e) => void api.ask({ op: 'settings', patch: { localServer: e.target.value as LocalServer } })} data-testid={`${id}-local-server`}>
          {Object.entries(LOCAL_SERVERS).map(([id, x]) => <option key={id} value={id}>{x.name}</option>)}
        </select>
      </div>
      <label htmlFor={`${id}-local-url`}>Address</label>
      <form onSubmit={(e) => {
        e.preventDefault();
        save();
      }}>
        <input id={`${id}-local-url`} type="text" value={url} onChange={(e) => setUrl(e.target.value)} onBlur={save} data-testid={`${id}-local-url`} spellCheck={false} />
        {bad && <div className="field-error">Use an address on this Mac, like {LOCAL_SERVERS[s.localServer]?.url}.</div>}
        {local && !bad && (
          <div className={`field-status ${st === false ? 'down' : st ? 'up' : ''}`} data-testid={`${id}-local-status`}>
            {st === true ? `${name} is running.` : st === false ? `${name} isn't running. Open it, then check again.` : `Looking for ${name}…`}
            {st !== null && <> <button type="button" className="link" onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Check Again'}</button></>}
          </div>
        )}
        {!local && !bad && <div className="field-error">{hostOf(s.localUrl)} isn't on this Mac. Use the address your model server shows, like {LOCAL_SERVERS[s.localServer]?.url}.</div>}
      </form>
    </>
  );
}

// The model, from a menu: the ones Codex lists for your account or the built-in ones, the default first, or another by its
// name. On a local server, the ones it has.
function ModelField({ snap, whose }: { snap: Snapshot; whose?: 'you' }) {
  const id = whose ? 'yours-model' : 'ask-model';
  const s = snap.ask.settings;
  const p = s.provider;
  const local = p === 'local';
  const [typing, setTyping] = useState(false);
  useEffect(() => setTyping(false), [p]);
  const picked = s.models[p] ?? '';
  const models = local ? (snap.ask.local?.url === s.localUrl && snap.ask.local.models) || [] : modelsOf(snap.ask, p);
  const save = (m: string) => void api.ask({ op: 'settings', patch: { models: { [p]: m.trim() } }, whose });
  const leaving = useRef(false); // Escape: the one there stays
  return (
    <div>
      <select id={id} className="select" disabled={local && !models.length} value={typing ? OTHER : picked || (local ? '' : models[0])} data-testid={id} onChange={(e) => {
        const m = e.target.value;
        setTyping(m === OTHER);
        if (m !== OTHER) save(!local && m === models[0] ? '' : m);
      }}>
        {local && <option value="" disabled>Pick one {LOCAL_SERVERS[s.localServer]?.name ?? 'the server'} has</option>}
        {models.map((m, i) => <option key={m} value={m}>{m === 'default' ? 'Default' : `${modelLabel(m)}${!local && i === 0 ? ' (default)' : ''}`}</option>)}
        {picked && !models.includes(picked) && <option value={picked}>{modelLabel(picked)}</option>}
        {!local && <><hr /><option value={OTHER}>Other…</option></>}
      </select>
      {typing && <input type="text" className="model-other" autoFocus spellCheck={false} placeholder="The model’s name" aria-label="The model’s name" data-testid={`${id}-other`}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          leaving.current = e.key === 'Escape';
          e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (!leaving.current && e.target.value.trim()) save(e.target.value);
          leaving.current = false;
          setTyping(false);
        }} />}
      {local && <div className="field-hint">gpt-oss works best.{s.localServer === 'ollama' ? ' In Ollama\'s settings, set the context length to 64k or more.' : ''}</div>}
    </div>
  );
}
const OTHER = '…'; // the menu's last choice: one typed by its name

// An API key: pasted once, kept encrypted with the Keychain; changed or removed (after asking) later.
// check: tries it once it's saved; one that doesn't work isn't kept, and why is said here. onSaved: it's in.
const KEY_LOOKS: Record<KeyKind, string> = { anthropic: 'sk-ant-…', openai: 'sk-…', tinker: 'tml-…' };
export function KeyField({ snap, kind, autoFocus, check, onSaved }: { snap: Snapshot; kind: KeyKind; autoFocus?: boolean; check?: () => Promise<string | null>; onSaved?: () => void }) {
  const saved = snap.ask.keys[kind];
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [removing, setRemoving] = useState(false);
  const company = keyCompany(kind);
  const link = LINKS[kind];
  const [checking, setChecking] = useState(false);
  // Saved from the other card (it's one key for both): what was typed here isn't to come back once that one's removed.
  useEffect(() => {
    if (saved && !checking) setKey('');
  }, [saved]);
  const save = async () => {
    setError(null);
    setChecking(!!check);
    const r = await api.ask({ op: 'set-key', kind, key });
    const wrong = r.error ?? (check ? await check() : null);
    if (wrong && check && !r.error) await api.ask({ op: 'set-key', kind, key: null });
    setChecking(false);
    if (wrong) return setError(wrong);
    setKey('');
    setChanging(false);
    onSaved?.();
  };
  return (
    <div className="key-field" data-testid={`key-${kind}`}>
      {saved && !changing && !checking ? (
        <div className="key-row">
          <span className="sub"><Glyph name="checkCircle" size={13} />Saved in your Keychain</span>
          <Button size="small" onClick={() => setChanging(true)} testAction="key-change">Change…</Button>
          <Button size="small" onClick={() => setRemoving(true)} testAction="key-remove">Remove…</Button>
        </div>
      ) : (
        <form className="key-row" onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}>
          <input type="password" value={key} disabled={checking} onChange={(e) => setKey(e.target.value)} placeholder={KEY_LOOKS[kind]} data-testid="ask-key"
            aria-label={`${company} API key`} autoComplete="off" spellCheck={false} autoFocus={autoFocus || changing} />
          {changing && <Button onClick={() => { setKey(''); setError(null); setChanging(false); }}>Cancel</Button>}
          <Button type="submit" disabled={!key.trim() || checking} testAction="key-save">{checking ? 'Checking…' : 'Save'}</Button>
        </form>
      )}
      {(!saved || changing || checking) && (
        <div className="field-hint">Paste it here. It's kept in your Keychain. Make one at{' '}
          <button type="button" className="link" onClick={() => openLink(link.url)}>{link.label}</button>.</div>
      )}
      {error && <div className="field-error" data-testid="key-error">{error}</div>}
      {removing && (
        <ConfirmSheet title={`Remove your ${company} API key?`} action="Remove" testId="key-remove-confirm" onCancel={() => setRemoving(false)}
          onConfirm={() => void api.ask({ op: 'set-key', kind, key: null }).then(() => setRemoving(false))}>
          {kind === 'openai' ? 'Codex' : 'Claude Code'} can't answer with an API key until you paste one again.
        </ConfirmSheet>
      )}
    </div>
  );
}

// Ask's sheet for who does the work: the same list as AI Settings, and the same choice, for everything AI does.
export function ProviderSheet({ snap, onClose, onRetention }: { snap: Snapshot; onClose: () => void; onRetention: (p: AskProvider) => void }) {
  return (
    <Sheet onClose={onClose} testId="ask-provider-sheet" width={560}>
      <h2>Your assistant</h2>
      <p>It answers here, and does Do It for Me and new downloads. It sees only what it looks up, with passwords and keys blanked out of the text. Photos go as they are. Do It for Me needs Claude Code with a claude.ai account.</p>
      <div className="group-box" style={{ marginTop: 12 }}><AgentChoices snap={snap} testPrefix="provider" /></div>
      <div style={{ marginTop: 10 }}><PrivacyLine snap={snap} onOpen={() => onRetention(snap.ask.settings.provider)} /></div>
      <div className="sheet-actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </Sheet>
  );
}

// A question before something that can't be undone, as a small sheet of its own (over any sheet already up).
export function ConfirmSheet({ title, children, action, kind = 'destructive', onCancel, onConfirm, testId }: {
  title: string; children: ReactNode; action: string; kind?: 'destructive' | 'primary'; onCancel: () => void; onConfirm: () => void; testId?: string;
}) {
  return createPortal(
    <Sheet onClose={onCancel} testId={testId} width={360}>
      <div className="confirm-sheet">
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
      <div className="sheet-actions">
        <Button onClick={onCancel} testAction="confirm-cancel">Cancel</Button>
        <Button kind={kind} onClick={onConfirm} testAction="confirm">{action}</Button>
      </div>
    </Sheet>,
    document.body,
  );
}

// ---------------------------------------------------------------- sheets

// Before a cloud provider's first use (and every few months): what it keeps, and the setting that keeps it least.
// sent: what it's sent, by what it's for.
export function RetentionSheet({ provider, confirmed, sent, onClose, onConfirm }: { provider: AskProvider; confirmed: boolean; sent?: SentFor; onClose: () => void; onConfirm: () => void }) {
  const r = RETENTION[provider]!;
  const [checked, setChecked] = useState(false);
  const company = companyOf(provider);
  return (
    <Sheet onClose={onClose} testId="ask-retention" width={480}>
      <div className="retention-head">
        <Glyph name="shield" size={26} />
        <h2>Check what {company} keeps</h2>
      </div>
      <ul className="retention-list">{retentionDetail(r, sent).map((d) => <li key={d}>{d}</li>)}</ul>
      <Button kind="plain" onClick={() => void api.ask({ op: 'open-link', url: r.link.url })}>{r.link.label} <Glyph name="external" size={11} /></Button>
      {!confirmed && (
        <label className="check" data-testid="ask-retention-check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>{r.confirm}</span>
        </label>
      )}
      <div className="sheet-actions">
        {confirmed
          ? <Button kind="primary" onClick={onClose}>Done</Button>
          : <>
            <Button onClick={onClose}>Cancel</Button>
            <Button kind="primary" disabled={!checked} onClick={onConfirm} testAction="confirm-retention">Continue</Button>
          </>}
      </div>
    </Sheet>
  );
}

// "imessage" -> "Messages", "phone_whatsapp" -> "WhatsApp messages and calls": a record's source in plain words.
function sourceLabel(source: string): string {
  const s = CATALOG.find((c) => c.id === source || c.produces?.includes(source));
  if (s) return s.name;
  if (PHONE_SOURCES[source]) return PHONE_SOURCES[source][0];
  const words = source.replace(/^phone_/, '').replace(/_/g, ' ');
  return `${words[0]?.toUpperCase() ?? ''}${words.slice(1)}${source.startsWith('phone_') ? ' (iPhone)' : ''}`;
}

// A record by itself, in plain words: what it is, where it's from, when, who; a calendar event is laid out as Calendar
// lays one out (cited.tsx). A photo or video is shown as Photos shows one: the picture big, where and when under it,
// and the rest behind (i) (MediaView); a message's picture shows above its words. A video plays when its file is on
// this Mac (main's hc-media: protocol; with "Optimize Mac Storage" most are only in iCloud, and show their picture), a
// Live Photo moves while the pointer is on its LIVE mark, and one in Photos opens there.
// Put over the whole window, not inside the sheet it's opened from (whose animation would hold it to that sheet's size).
export function RecordSheet({ rowid, onClose }: { rowid: number; onClose: () => void }) {
  return createPortal(<Sheet onClose={onClose} testId="ask-record" width={560}><RecordDetails rowid={rowid} onDone={onClose} /></Sheet>, document.body);
}

// A sheet's content: the record, and Done.
export function RecordDetails({ rowid, onDone }: { rowid: number; onDone: () => void }) {
  const [r, setR] = useState<AskRecord | null | undefined>(undefined);
  const [pic, setPic] = useState<string | null | undefined>(undefined); // undefined: on its way; null: no picture
  const [info, setInfo] = useState(false); // a photo's or video's details, shown with (i)
  useEffect(() => void api.ask({ op: 'record', rowid }).then(setR), [rowid]);
  const picture = !!r && (r.kind === 'photo' || r.kind === 'video' || r.files.some((f) => /\.(heic|heif|jpe?g|png|gif|webp|tiff?)$/i.test(f)));
  const movie = !!r && r.files.some((f) => /\.(mov|mp4|m4v)$/i.test(f));
  const [media, setMedia] = useState<ExploreMedia | null>(null);
  const [photosSaid, setPhotosSaid] = useState<string | null>(null); // why Photos couldn't show it
  useEffect(() => {
    setMedia(null);
    setPhotosSaid(null);
    setInfo(false);
    if (!picture && !movie) return;
    let live = true;
    void api.explore<ExploreMedia>('media', [String(rowid)]).then((m) => live && setMedia(m && !isError(m) ? m : null));
    return () => {
      live = false;
    };
  }, [rowid, picture, movie]);
  const playable = !!media?.video && !!media.file;
  const openInPhotos = () => {
    setPhotosSaid(null);
    void api.explore<{ ok: true } | { error: string }>('open-in-photos', [String(rowid)]).then((x) => setPhotosSaid(isError(x) ? x.error : null));
  };
  useEffect(() => {
    if (!picture) return;
    let live = true;
    void api.explore<Record<string, string>>('thumbs', [String(rowid), '960']).then((t) => live && setPic(t && !('error' in t) ? t[String(rowid)] || null : null));
    return () => {
      live = false;
    };
  }, [rowid, picture]);
  // A whole day (a day in Health, an all-day event) by its date alone.
  const wholeDay = !!r && (r.kind === 'health_day' || r.meta?.all_day === true);
  const when = (ts?: string | null) => (!ts ? null : wholeDay ? byClock(ts.slice(0, 10), { dateStyle: 'medium' }) : byClock(ts, { dateStyle: 'medium', timeStyle: 'short' }));
  const what = r ? recordKind(r) : '';
  const group = !!r && (r.meta?.group === true || String(r.participants ?? '').split(',').length > 2);
  const withWhom = !!r && !group && ['message', 'call', 'reaction'].includes(r.kind);
  const away = media?.video && !playable
    ? <p className="record-note" data-testid="record-video-away">{media.photos_id ? 'This video is in iCloud, not on this Mac. Photos can play it.' : 'This video isn\'t on this Mac.'}</p> : null;
  // The picture, or the video to play: big for a photo or video, above the words for a message's.
  const shown = playable
    ? <div className="record-photo record-video" data-testid="record-video"><video src={`hc-media://video/${rowid}`} poster={pic || undefined} controls preload="metadata" /></div>
    : media?.live && media.file ? <LivePhoto rowid={rowid} pic={pic} />
      : picture && pic !== null && <div className="record-photo" data-testid="record-photo">{pic ? <img src={pic} alt="" draggable={false} /> : <Spinner />}</div>;
  const details = r && (
    <>
      <div className="group-box" style={{ marginTop: 8 }}>
        <div className="kv"><span>What</span><span>{what}</span></div>
        <div className="kv"><span>From</span><span>{sourceLabel(r.source)}</span></div>
        {r.ts && <div className="kv"><span>When</span><span>{when(r.ts)}{r.ts_end && !wholeDay ? ` to ${when(r.ts_end)}` : ''}</span></div>}
        {(r.author || Number(r.is_me) === 1) && <div className="kv"><span>By</span><span className="selectable">{Number(r.is_me) === 1 ? 'You' : r.author}</span></div>}
        {r.thread_name && <div className="kv"><span>{withWhom ? 'With' : 'In'}</span><span className="selectable">{r.thread_name}</span></div>}
        {r.url && <div className="kv"><span>Address</span><span className="selectable" style={{ overflowWrap: 'anywhere' }}>{r.url}</span></div>}
      </div>
      {r.text && <pre className="record-text selectable">{r.text}</pre>}
    </>
  );
  return (
    <>
      {r === undefined ? <div className="empty"><Spinner /></div> : r === null ? <p>This record isn't in your data any more.</p> : isCalendarEvent(r) ? (
        <>
          <h2 className="event-title">{r.title || 'Event'}</h2>
          <EventDetails r={r} from={sourceLabel(r.source)} />
        </>
      ) : r.kind === 'photo' || r.kind === 'video' ? (
        <MediaView r={r} shown={shown} away={away} info={info} onInfo={() => setInfo(!info)} details={details} />
      ) : (
        <>
          {shown}
          {away}
          <h2>{recordTitle(r) ?? (r.thread_name ? `${what} ${withWhom ? 'with' : 'in'} ${r.thread_name}` : `${what} from ${sourceLabel(r.source)}`)}</h2>
          {details}
        </>
      )}
      {photosSaid && <p className="record-note error" data-testid="photos-said">{photosSaid}</p>}
      <div className="sheet-actions">
        {media?.photos_id && <Button onClick={openInPhotos} testAction="open-in-photos" title={`Show this ${media.video ? 'video' : 'photo'} in Photos`}><Glyph name="photo" size={13} />Open in Photos</Button>}
        <Button kind="primary" onClick={onDone}>Done</Button>
      </div>
    </>
  );
}

// A photo or video as Photos shows one: the picture, then where it was taken and when (and who it's from, when it
// was shared with you), the way Photos titles one; what else there is (where it's from, what's in it) behind (i).
function MediaView({ r, shown, away, info, onInfo, details }: { r: AskRecord; shown: ReactNode; away: ReactNode; info: boolean; onInfo: () => void; details: ReactNode }) {
  const place = placeOf(r);
  const day = byClock(r.ts, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const time = byClock(r.ts, { hour: 'numeric', minute: '2-digit' });
  const from = Number(r.is_me) === 1 || !r.author ? null : `From ${r.author}`;
  const title = place ? (place.spot ? `${place.spot}, ${place.city}` : place.city) : day || recordKind(r);
  const sub = [place ? day : null, time, from].filter(Boolean).join(' · ');
  return (
    <div className="media-view" data-testid="record-media">
      {shown}
      {away}
      <div className="media-caption">
        <div className="media-words">
          <h2 data-testid="record-media-title">{title}</h2>
          {sub && <div className="media-sub">{sub}</div>}
        </div>
        <button className={`icon-btn media-info ${info ? 'on' : ''}`} onClick={onInfo} aria-pressed={info} title={info ? 'Hide Info' : 'Info'} aria-label="Info" data-action="record-info">
          <Glyph name="info" size={17} />
        </button>
      </div>
      {info && <div className="media-details" data-testid="record-info">{details}</div>}
    </div>
  );
}

// A Live Photo: its still, and its moving part (on this Mac) playing over it, muted, while the pointer is on the LIVE
// mark, as Photos plays one; a click on the photo plays it once.
function LivePhoto({ rowid, pic }: { rowid: number; pic: string | null | undefined }) {
  const v = useRef<HTMLVideoElement>(null);
  const [moving, setMoving] = useState(false);
  const play = () => {
    const el = v.current;
    if (!el) return;
    el.currentTime = 0;
    void el.play().then(() => setMoving(true), () => undefined);
  };
  const stop = () => {
    v.current?.pause();
    setMoving(false);
  };
  return (
    <div className={`record-photo live-photo ${moving ? 'moving' : ''}`} onClick={play} data-testid="record-live">
      {pic ? <img src={pic} alt="" draggable={false} /> : <Spinner />}
      <video ref={v} src={`hc-media://video/${rowid}`} muted playsInline preload="auto" onEnded={stop} aria-hidden />
      <span className="live-badge" onMouseEnter={play} onMouseLeave={stop} data-testid="record-live-badge"><Glyph name="live" size={13} strokeWidth={1.6} />LIVE</span>
    </div>
  );
}

// Signs you in to Claude Code or Codex with their own sign-in: Anthropic's or OpenAI's page opens in your browser, and
// nothing you type there comes to this app. While it's open: the page again, for when no browser opened.
type Signing = { url?: string; code?: boolean; paste?: boolean };
const signingText = (x: Signing) => x.paste ? 'Sign in on the page in your browser, then paste the code it shows here.'
  : 'Sign in on the page in your browser. It comes back here by itself.';
export function SignInButton({ harness, signing, link }: { harness: 'claude-code' | 'codex'; signing?: Signing; link?: boolean }) {
  const [started, setStarted] = useState(false);
  const on = !!signing || started;
  // The page that ends with a code, opened (asked for, or the only one): the code goes here, to Claude Code.
  if (signing?.paste) return <PasteCode harness={harness} url={signing.url} />;
  const start = (e?: { stopPropagation(): void }) => {
    e?.stopPropagation();
    setStarted(true);
    // Once it's going, signing says so, and that it's over too (cancelled, or left too long): it's heard a moment after.
    void api.ask({ op: 'sign-in', harness }).then((r) => setTimeout(() => setStarted(false), (r as { ok?: boolean } | null)?.ok === false ? 0 : 1000));
  };
  const reopen = (code?: boolean) => (e?: { stopPropagation(): void }) => {
    e?.stopPropagation();
    void api.ask({ op: 'open-sign-in-page', harness, code });
  };
  // Should the page not get back (it says it can't connect), the one that ends with a code instead.
  const withCode = signing?.code && <button className="link" onClick={reopen(true)} data-action={`sign-in-code-page-${harness}`}>Use a Code Instead</button>;
  if (link) {
    return on ? (signing?.url ? <><button className="link" onClick={reopen()} data-action={`reopen-sign-in-${harness}`}>Open the Page Again</button>{withCode && <> · {withCode}</>}</> : <Spinner size={11} />)
      : <button className="link" onClick={start} data-action={`sign-in-${harness}`}>Sign In…</button>;
  }
  return on
    ? <><Button size="small" onClick={reopen()} disabled={!signing?.url} testAction={`reopen-sign-in-${harness}`}>{signing?.url ? 'Open the Page Again' : 'Signing In…'}</Button>{withCode}</>
    : <Button size="small" onClick={start} testAction={`sign-in-${harness}`}>Sign In…</Button>;
}

// The page that ends with a code: once you've signed in there, the code is pasted here, and goes to Claude Code's
// sign-in as you'd type it in Terminal (the app keeps nothing of it).
function PasteCode({ harness, url }: { harness: 'claude-code' | 'codex'; url?: string }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const send = () => {
    setSending(true);
    setError(null);
    void api.ask({ op: 'sign-in-code', harness, code }).then((r) => {
      setSending(false);
      if (!r.ok) setError(r.error ?? 'That didn\'t work.');
    });
  };
  return (
    <span className="paste-code" data-testid={`paste-code-${harness}`} onClick={(e) => e.stopPropagation()}>
      <input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the code the page shows" spellCheck={false} autoComplete="off"
        onKeyDown={(e) => e.key === 'Enter' && code.trim() && send()} data-testid={`sign-in-code-${harness}`} />
      <Button size="small" kind="primary" disabled={!code.trim() || sending} onClick={send} testAction={`send-sign-in-code-${harness}`}>{sending ? 'Signing In…' : 'Sign In'}</Button>
      {url && <button className="link" onClick={() => void api.ask({ op: 'open-sign-in-page', harness })} data-action={`reopen-sign-in-${harness}`}>Open the Page Again</button>}
      {error && <span className="warn-text">{error}</span>}
    </span>
  );
}
