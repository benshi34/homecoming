// Query a Past You (once Query a Past You): write as a contact or simulate their side, with replies from the you of a chosen date. Or another you
// texts the you on the slider, the two of them written by AI (desktop/py/selves.py). Their texts are on the right and yours
// on the left.

import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { agentNeed, aiName, modelLabel, modelNow, needText, PROVIDER, RETENTION, retentionOk, yourAgent, yourSettings, type AskProvider } from '../shared/ask.ts';
import { count } from '../shared/format.ts';
import { firstRead } from '../shared/home.ts';
import { untilYours } from '../shared/training.ts';
import type { Snapshot } from '../shared/types.ts';
import { bubbles, cap, conversationId, DEFAULT_EXCHANGES, IDEAS_SHOWN, ideasPage, MODES, NOW, said, selfGap, selfPerson, selfSaid, selvesNote, initials, PREPARING, validExchangeCount, VERB_MS, verbs, versionLabel, versionNote, versionShort, type YConversation, type YFaceless, type YIdea, type YInput, type YMessage, type YPerson, type YPortrait, type YPortraits, type YStage, type YTurn, WAITS } from '../shared/yourself.ts';
import { api } from './api.ts';
import { markTried } from './tried.ts';
import { AgentNeedNote, ConfirmSheet, DOUBLE_CLICK_MS, PrivacyLine, RetentionSheet, SignInButton } from './ask.tsx';
import { Glyph } from './icons.tsx';
import { introSeen, IntroPage, markIntroSeen, YOURSELF_INTRO, YourselfDemo } from './intro.tsx';
import { Segmented, useLibraryAt } from './explore.tsx';
import { vt } from './parts.tsx';
import { AiMark, animate, Banner, Button, Spinner } from './ui.tsx';
import { Verbs } from './verbs.tsx';
import { Portrait, YouSlider } from './yourself_slider.tsx';

type Action = YInput | 'retry';
type Sheet = null | { retention: AskProvider; then?: { id: string; action: Action } };
// The start page's choices: texting as someone yourself, or a conversation AI writes both sides of; who; and which you.
type Mode = 'text' | 'simulate';
type Plan = { mode: Mode; who: YPerson | null; version: string };
// Who you'll be to start with (or who's on the other side, simulating): another you, not someone you text. With you now
// on the slider, the oldest you (the most to tell apart); with a past you, you now. None while there's only you now.
const otherYou = (versions: string[], v: string): YPerson | null => {
  const other = v === NOW ? versions.filter((x) => x !== NOW).at(-1) : NOW;
  return other && versions.includes(other) ? selfPerson(other) : null;
};

let lastVersion = NOW; // kept while the window is open, so coming back to the page is coming back to the chat
let lastPerson: YPerson | null = null;
let lastAutomatic = false;
let lastPlan: Plan | null = null; // what's set up on the start page, and whether it's what was open
let lastOnStart = true;
let lastCount = String(DEFAULT_EXCHANGES);
// The page on its start page with this you picked (Home's card: Text 2019 You).
export function yourselfAt(version: string) {
  lastVersion = version;
  lastPerson = null;
  lastPlan = null;
}
const typed = new Map<string, { text: string; topic: string }>(); // typed and not sent, by chat, while the window is open
const typedIn = (id: string) => typed.get(id) ?? { text: '', topic: '' };
let lastPortraits: YPortraits = {}; // the photos of you for each you, and their pictures as they've come: there at once on coming back
let lastThumbs: Record<number, string> = {};
// A picture of each person there is one of (their card's photo, or the one they shared in Messages), by their id; and
// who has been asked about, once each while the window is open.
let lastFaces: Record<string, string> = {};
const facesAsked = new Set<string>();
let portraitsPicked = 0; // how many times you've said here which photos are you: Home's pictures of you are looked for again
export const pickedPortraits = () => portraitsPicked;
let portraitsKnown = false; // the photos for each you have been found (before that, every picture is still coming)
let lastFaceless: YFaceless | null = null; // with no photo of you for any you: why, there at once on coming back
// What the page showed, kept while the window is open: coming back to it shows the same at once and only looks again
// quietly (each of these is a read of the whole library), not from empty with everything loading.
let lastVersions: string[] | null = null;
const lastPeople = new Map<string, YPerson[]>(); // by which you
const lastChats = new Map<string, { messages: YMessage[]; conv: YConversation | null }>(); // by conversation
const lastIdeas = new Map<string, YIdea[]>(); // by conversation: what to text as them, for that you
const SKELETON = [58, 34, 46, 70, 28, 52]; // a thread still loading, as texts of these widths (percent), theirs and yours in turn
const ROWS = 300; // people in the menu at first; the rest with Show All, or by searching
const PICKS = 6; // people shown on the start page at first
const MORE = 10; // and each Show More adds // people on the start page at first, those you text most

const failed = (r: unknown): r is { error: string; provider?: AskProvider } => !!r && typeof r === 'object' && 'error' in r && typeof (r as { error: unknown }).error === 'string';
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// onPhotos: Homecoming's Photos page; onSetup: General (where your name is).
// onAi: to AI Settings, where your model (what writes the replies) is.
export function YourselfPage({ snap, toolbar, onPhotos, onSetup, onAi, onAdd }: { snap: Snapshot; toolbar: ReactNode; onPhotos?: () => void; onSetup?: () => void; onAi?: () => void; onAdd?: () => void }) {
  const [versions, setVersions] = useState<string[]>(lastVersions ?? [NOW]);
  const [version, setVersion] = useState(lastVersion);
  const [people, setPeople] = useState<YPerson[] | null>(lastPeople.get(lastVersion) ?? null);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const [person, setPerson] = useState<YPerson | null>(lastPerson);
  // The start page: shown with no one picked, and again with Change… (what's open stays open behind it).
  const [onStart, setOnStart] = useState(!lastPerson || lastOnStart);
  lastOnStart = onStart;
  // Before it, the first time: what the page is for, with a demo (intro.tsx). The back button brings it again, over
  // whatever is open.
  const [intro, setIntro] = useState(() => !introSeen(snap, 'yourself'));
  // To start with, querying a past you: you type, as another you, and the you on the slider replies. On your own trained
  // model it's someone you text, for you to pick: a chat between two yous isn't its to write.
  const atFirst = (vs: string[], v: string) => (snap.mine ? null : otherYou(vs, v));
  const [plan, setPlan] = useState<Plan>(lastPlan ?? { mode: 'text', who: atFirst(lastVersions ?? [NOW], lastVersion), version: lastVersion });
  lastPlan = plan;
  const lastId = lastPerson ? conversationId(lastPerson.id, lastVersion) : null; // the chat that was open
  const back = lastId ? lastChats.get(lastId) : undefined;
  const [messages, setMessages] = useState<YMessage[] | null>(back?.messages ?? null);
  const [conv, setConv] = useState<YConversation | null>(back?.conv ?? null);
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState<YStage>('writing');
  const [draft, showDraft] = useState(lastId ? typedIn(lastId).text : '');
  // Whether AI writes their side: picked on the start page or beside the box, and kept through another year, someone else,
  // and leaving the page.
  const [automatic, setAutomatic] = useState(lastAutomatic);
  lastAutomatic = automatic;
  const [topic, showTopic] = useState(lastId ? typedIn(lastId).topic : '');
  const [countInput, setCountInput] = useState(lastCount);
  lastCount = countInput;
  const exchanges = Number(countInput);
  const countValid = validExchangeCount(exchanges);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [resetting, setResetting] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [portraits, setPortraits] = useState<YPortraits>(lastPortraits);
  const [thumbs, setThumbs] = useState<Record<number, string>>(lastThumbs);
  const [faces, setFaces] = useState<Record<string, string>>(lastFaces);
  const asked = useRef(new Set<number>(Object.keys(lastThumbs).map(Number)));
  const [coming, setComing] = useState<ReadonlySet<number>>(new Set()); // pictures asked for and not here yet
  const [found, setFound] = useState(portraitsKnown);
  const [faceless, setFaceless] = useState<YFaceless | null>(lastFaceless);
  const [justSaid, setJustSaid] = useState(false); // said in a chat, it's said there too
  const [mine, setMine] = useState<string | null>(null); // the name you said is you in Photos: to take back
  const [ideas, setIdeas] = useState<YIdea[] | null>(lastPerson ? lastIdeas.get(conversationId(lastPerson.id, lastVersion)) ?? null : null);
  const [ideasPageNo, setIdeasPageNo] = useState(0);
  const [ideasOpen, setIdeasOpen] = useState<boolean | null>(null); // null: shown while the chat and the box are empty
  const [picked, setPicked] = useState<string | null>(null); // the idea put in the box, while it's there as it was
  const input = useRef<HTMLTextAreaElement>(null);
  const [naming, setNaming] = useState(false);
  const s = yourSettings(snap.ask.settings);
  const id = person ? conversationId(person.id, version) : null;
  const idRef = useRef(id);
  idRef.current = id;
  const startShown = onStart || !person;
  const listVersion = startShown ? plan.version : version; // whose people and other yous are listed: the start page's you, or the chat's
  // What writes: your own trained model answers as you when it's the one in use, except between two yous; the AI picked for
  // your model does the rest, whichever does the rest of the app's work. What each still needs is said under the box.
  const chosen = startShown ? plan.who : person;
  const own = chosen?.self === undefined ? snap.mine ?? null : null;
  const ai = s.provider;
  // Between two yous the AI writes whether yours is trained or not.
  const twoYous = chosen?.self !== undefined && (!!snap.mine || snap.training.own);
  const until = snap.mine || twoYous ? null : untilYours(snap.training);
  const aiNeed = agentNeed(yourAgent(snap.ask));
  const need = !own || (startShown ? plan.mode === 'simulate' : automatic) ? aiNeed : null;
  const keyless = !!own && !own.key;
  const blocked = need ? needText(need) : keyless ? 'Your own model needs your Tinker key' : null;

  const grown = useLibraryAt(!!people && !people.length); // the library's changes, while there's no one to text
  // Which you there is, and the lookup file made ready while you pick someone (the first reply would wait for it).
  useEffect(() => {
    void api.yourself({ op: 'versions' }).then((v) => {
      if (failed(v)) return setError(v.error);
      lastVersions = v;
      setVersions(v);
      if (!v.includes(lastVersion)) pick(NOW);
      setPlan((was) => {
        const at = v.includes(was.version) ? was.version : NOW;
        return { ...was, version: at, who: was.who && !(was.who.self && (was.who.self === at || !v.includes(was.who.self))) ? was.who : atFirst(v, at) };
      });
      void api.yourself({ op: 'photos-name' }).then((n) => !failed(n) && setMine(n));
      // A picture of each you: the photos first, then the first couple's pictures (the second in case the first has none).
      void api.yourself({ op: 'portraits', versions: v }).then((found) => {
        portraitsKnown = true;
        setFound(true);
        if (failed(found)) return;
        showPortraits(found);
      });
    });
    // The lookup file, made while you pick someone: "Getting your library ready" only when it's being made, the first
    // time or after the library was rebuilt, not for the quick look that finds it ready.
    void api.yourself({ op: 'status' }).then((st) => {
      if (failed(st)) return setError(st.error);
      if (st.state !== 'stale' && st.state !== 'missing') return;
      setPreparing(true);
      void api.yourself({ op: 'prepare' }).then((r) => {
        setPreparing(false);
        if (failed(r)) setError(r.error);
      });
    });
  }, [grown]);

  // Who there was to text, for this you. With no one yet (this Mac still being read, say), looked for again as the library grows.
  useEffect(() => {
    let stale = false;
    setPeople(lastPeople.get(listVersion) ?? null);
    void api.yourself({ op: 'people', version: listVersion }).then((p) => {
      if (stale) return;
      if (failed(p)) {
        setError(p.error);
        return setPeople([]);
      }
      lastPeople.set(listVersion, p);
      setPeople(p);
    });
    return () => {
      stale = true;
    };
  }, [listVersion, grown]);

  // The chat with them, for this you: the real thread as it stood, and what's been typed since.
  useEffect(() => {
    let stale = false;
    const kept = person ? lastChats.get(conversationId(person.id, version)) : undefined;
    setMessages(kept?.messages ?? null);
    setConv(kept?.conv ?? null);
    setRunning(false);
    setError(null);
    if (!person) return;
    const mine = typedIn(conversationId(person.id, version));
    showDraft(mine.text);
    showTopic(mine.topic);
    void api.yourself({ op: 'open', person, version }).then((o) => {
      if (stale) return;
      if (failed(o)) return setError(o.error);
      setMessages(o.messages);
      setConv(o.conversation);
      setRunning(o.running);
      const partner = o.conversation?.turns.at(-1)?.partner;
      if (o.running && partner) {
        setAutomatic(true);
        showTopic(partner.topic);
        if (o.exchanges) setCountInput(String(o.exchanges));
      }
      if (o.stage) setStage(o.stage);
    });
    return () => {
      stale = true;
    };
  }, [person?.id, version]);

  // Ideas for what to text as them, for this you: its chat, photos and day (another you, other ideas).
  useEffect(() => {
    let stale = false;
    const key = person ? conversationId(person.id, version) : null;
    setIdeas(key ? lastIdeas.get(key) ?? null : null);
    setIdeasPageNo(0);
    setIdeasOpen(null);
    setPicked(null);
    if (!person || !key) return;
    void api.yourself({ op: 'ideas', person, version }).then((got) => {
      if (stale || failed(got)) return; // no ideas is no row: the chat works without them
      lastIdeas.set(key, got);
      setIdeas(got);
    });
    return () => {
      stale = true;
    };
  }, [person?.id, version]);

  // The chat as shown, kept for coming back to it.
  useEffect(() => {
    if (id && messages) lastChats.set(id, { messages, conv });
  }, [id, messages, conv]);

  useEffect(() => api.onYourself((ch, p) => {
    if (p.id !== idRef.current) return;
    if (ch === 'yourself-event' && p.event) {
      const e = p.event;
      if (p.conversation) {
        setConv(p.conversation);
        setRunning(true);
      }
      setStage(e.stage);
    } else if (ch === 'yourself-done' && p.conversation) {
      setConv(p.conversation);
      setRunning(false);
    }
  }), []);

  // Another you, or another person, is another chat: the one that was open goes in the same breath, so it's never
  // drawn under the new one's name while the new one is fetched.
  const leave = () => {
    setMessages(null);
    setConv(null);
    setRunning(false);
    setSubmitting(false);
    showDraft('');
    showTopic('');
  };
  // What's typed and not sent yet: each chat's own, there again on coming back to it.
  const setDraft = (text: string) => {
    if (id) typed.set(id, { ...typedIn(id), text });
    showDraft(text);
  };
  const setTopic = (t: string) => {
    if (id) typed.set(id, { ...typedIn(id), topic: t });
    showTopic(t);
  };
  const pick = (v: string) => {
    if (v !== version) {
      // What's typed goes along to another you of the same chat, to ask each the same thing (unless something's typed there).
      if (person && id && person.self !== v) {
        const to = conversationId(person.id, v), from = typedIn(id), there = typedIn(to);
        if (from.text.trim() || from.topic.trim()) {
          typed.set(to, { text: there.text.trim() ? there.text : from.text, topic: there.topic.trim() ? there.topic : from.topic });
          typed.set(id, { text: there.text.trim() ? from.text : '', topic: there.topic.trim() ? from.topic : '' }); // what didn't go along stays here
        }
      }
      leave();
      // The you on the slider can't text itself: with that you open, the start page, another you picked instead.
      if (person?.self === v) {
        lastPerson = null;
        setPerson(null);
        setPlan({ mode: automatic ? 'simulate' : 'text', who: otherYou(versions, v), version: v });
      }
    }
    lastVersion = v;
    setVersion(v);
  };
  // The photos of you for each you, and their first pictures; with none for any you, why, to say how to get one.
  const showPortraits = (found: YPortraits) => {
    lastPortraits = found;
    setPortraits(found);
    wantThumbs(Object.values(found).flatMap((list) => list.slice(0, 2)));
    if (Object.values(found).some((list) => list.length)) {
      lastFaceless = null;
      return setFaceless(null);
    }
    void api.yourself({ op: 'faceless' }).then((f) => {
      lastFaceless = failed(f) ? null : f;
      setFaceless(lastFaceless);
    });
  };
  // The name your face has in Photos, said here (null: taken back): the photos of you looked for again.
  const inPhotos = (name: string | null) => {
    setNaming(true);
    void api.yourself({ op: 'in-photos', name, versions }).then((found) => {
      setNaming(false);
      if (failed(found)) return setError(found.error);
      portraitsPicked++;
      setMine(name);
      setJustSaid(!!name);
      showPortraits(found);
    });
  };

  // Their pictures, as the people come: each person asked about once.
  useEffect(() => {
    const need = (people ?? []).filter((p) => !facesAsked.has(p.id));
    if (!need.length) return;
    for (const p of need) facesAsked.add(p.id);
    void api.yourself({ op: 'faces', people: need }).then((f) => {
      if (!f || failed(f) || !Object.keys(f).length) return;
      lastFaces = { ...lastFaces, ...f };
      setFaces(lastFaces);
    });
  }, [people]);

  // The photos as pictures: each cut to a square round your face, where the library knows where it is.
  const wantThumbs = (photos: YPortrait[]) => {
    const need = photos.filter((x) => !asked.current.has(x.rowid));
    if (!need.length) return;
    for (const x of need) asked.current.add(x.rowid);
    setComing((was) => new Set([...was, ...need.map((x) => x.rowid)]));
    void api.yourself({ op: 'pictures', photos: need }).then((t) => {
      setComing((was) => new Set([...was].filter((r) => !need.some((x) => x.rowid === r))));
      if (!t || failed(t)) return;
      lastThumbs = { ...lastThumbs, ...Object.fromEntries(Object.entries(t).map(([k, src]) => [Number(k), src])) };
      setThumbs(lastThumbs);
    });
  };
  const picture = (v: string) => (portraits[v] ?? []).map((x) => thumbs[x.rowid]).find(Boolean);
  // A you's picture is still coming: its photos aren't found yet, or the first of them are being made.
  const pictureComing = (v: string) => !picture(v) && (!found || (portraits[v] ?? []).slice(0, 2).some((x) => coming.has(x.rowid)));
  // Another photo for this you: shown from now on, and remembered.
  const choosePhoto = (v: string, photo: YPortrait) => {
    portraitsPicked++;
    lastPortraits = { ...lastPortraits, [v]: [photo, ...(lastPortraits[v] ?? []).filter((x) => x.id !== photo.id)] };
    setPortraits(lastPortraits);
    void api.yourself({ op: 'pick-portrait', version: v, photo: photo.id });
  };
  const choose = (p: YPerson) => {
    if (p.id !== person?.id) leave();
    lastPerson = p;
    setPerson(p);
  };
  // Start: the chat the start page set up, its faces moving to where they are in the chat (styles.css, y-*).
  const begin = () => {
    const who = plan.who;
    if (!who) return;
    animate(() => {
      if (plan.version !== version) pick(plan.version);
      choose(who);
      setAutomatic(plan.mode === 'simulate');
      setOnStart(false);
      // The next time the start page shows, a few faces again.
      setAll(false);
      setQuery('');
    }, 'move');
  };
  // Change…: the start page again, with the chat's choices. A reply being written carries on behind it.
  const change = () => animate(() => {
    setPlan({ mode: automatic ? 'simulate' : 'text', who: person, version });
    setOnStart(true);
  }, 'move');
  const backToChat = () => animate(() => setOnStart(false), 'move');
  const toIntro = () => animate(() => setIntro(true), 'back');
  const pastIntro = () => animate(() => {
    markIntroSeen(snap, 'yourself');
    setIntro(false);
  }, 'forward');

  // confirmed: the provider's data settings were just confirmed (this render's settings don't know yet).
  const send = async (action: Action, confirmed = false) => {
    // The AI has a part in it: all of it, or only their side when it's written for them.
    const withAi = !own || (action === 'retry' ? !conv?.turns.at(-1)?.texts.length : 'topic' in action);
    if (!person || !id || running || submitting || (withAi && aiNeed)) return;
    if (action !== 'retry' && 'text' in action && !action.text.trim()) return;
    if (withAi && !confirmed && !retentionOk(s, ai)) {
      setSheet({ retention: ai, then: { id, action } });
      return;
    }
    setError(null);
    setSubmitting(true);
    // What's said first: their message when the AI writes it, else the reply. Set before asking, so the stages the
    // reply sends as it's made (they can come before the answer) are never put back.
    const last = conv?.turns.at(-1);
    setStage((action === 'retry' ? last && !last.texts.length : 'topic' in action) ? 'partner' : 'writing');
    const r = await api.yourself(action === 'retry' ? { op: 'retry', id } : 'topic' in action
      ? { op: 'simulate', person, version, ...action } : { op: 'send', person, version, text: action.text.trim() });
    if (id !== idRef.current) return;
    setSubmitting(false);
    if (failed(r)) {
      if (r.error === 'confirm-retention') setSheet({ retention: r.provider ?? ai, then: { id, action } });
      else setError(r.error);
      return;
    }
    setConv(r.conversation);
    setRunning(true);
    markTried('yourself');
    if (action !== 'retry' && 'text' in action) setDraft('');
    setIdeasOpen(null); // something's been sent: the ideas step back (the bulb brings them again)
    setPicked(null);
  };
  const sentAt = useRef(-DOUBLE_CLICK_MS);
  const start = () => {
    sentAt.current = performance.now();
    if (!automatic) void send({ text: draft });
    else if (countValid) void send({ topic: topic.trim(), exchanges });
  };
  const reset = () => {
    setResetting(false);
    if (!id || !person) return;
    void api.yourself({ op: 'reset', id }).then(() => {
      if (idRef.current !== id) return;
      setConv(null);
      setRunning(false);
      // The real thread again, as it stands for this you now.
      void api.yourself({ op: 'open', person, version }).then((o) => !failed(o) && idRef.current === id && setMessages(o.messages));
    });
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (people ?? []).filter((p) => !q || p.name.toLowerCase().includes(q) || p.app.toLowerCase().includes(q));
  }, [people, query]);
  const rows = all || query.trim() ? shown : shown.slice(0, ROWS);
  // The other yous, to text the you on the slider: each a chat between the two.
  const selves = useMemo(() => {
    const q = query.trim().toLowerCase();
    return versions.filter((v) => v !== listVersion).map(selfPerson).filter((p) => !q || p.name.toLowerCase().includes(q) || 'yourself another you'.includes(q));
  }, [versions, listVersion, query]);
  const last = conv?.turns.at(-1);
  // Stop comes up where Send was, so the second click of a double click isn't it.
  const stopButton = <button className="send stop" onClick={() => id && performance.now() - sentAt.current > DOUBLE_CLICK_MS && void api.yourself({ op: 'stop', id })} title="Stop" aria-label="Stop" data-testid="yourself-stop"><span className="stop-square" /></button>;
  // The field the ideas fill: the text when you type as them, the topic when AI writes their side.
  const field = automatic ? topic : draft;
  const replaced = useRef(''); // what you had typed when an idea took its place: there again when the idea is taken back out
  const ideasShown = !!person && !!ideas?.length && messages !== null && !running && (ideasOpen ?? (!conv?.turns.length && (!field.trim() || field === picked)));

  // With no photo of you: why, and how to get one; or the name you said is you in Photos, to take back.
  const faceNote = faceless?.why ? <Faceless f={faceless} busy={naming} onPhotos={onPhotos} onSetup={onSetup} onMine={inPhotos} />
    : mine && (startShown || naming || justSaid) ? (
      <div className="y-faceless" data-testid="yourself-in-photos">
        <span>Your photos are the ones Photos names “{mine}”. <button className="link" onClick={() => inPhotos(null)} disabled={naming} data-action="yourself-not-me">Not you?</button></span>
      </div>
    ) : null;

  // The slider of yous: on the start page at the you picked there (a you there can't be the one you text as), and in a
  // chat at its you. The same one in both, so Start only moves it up.
  const slider = (at: string, busy: boolean, onPick: (v: string) => void, lead?: string) => (
    <div className="y-slider-wrap" style={vt('y-slider')}>
      <YouSlider versions={versions} version={at} disabled={busy} picture={picture} loading={pictureComing} candidates={(v) => portraits[v] ?? []} thumb={(r) => thumbs[r]}
        onPick={onPick} onChoose={choosePhoto} onOpen={(v) => wantThumbs(portraits[v] ?? [])} lead={lead} note={faceNote} />
    </div>
  );

  return (
    <>
      <div className="column" data-testid="yourself">
        <div className="toolbar drag lined y-bar" style={vt('y-bar')}>
          {!intro && <button className="icon-btn no-drag y-intro-back" onClick={toIntro} title="Back to the Introduction" aria-label="Back to the Introduction" data-testid="yourself-intro-back"><Glyph name="chevronLeft" size={16} strokeWidth={2.2} /></button>}
          {startShown || intro ? <h1>Query a Past You</h1> : person && (
            <WhoMenu person={person} version={version} picture={picture} loading={pictureComing} faces={faces} selves={selves} people={people} shown={shown}
              rows={rows} query={query} onQuery={setQuery} onAll={() => setAll(true)} onChoose={choose} />
          )}
          <div className="spacer" />
          {!startShown && !intro && <Button size="small" className="no-drag" onClick={change} testAction="yourself-change">Change…</Button>}
          {!intro && <button className={`provider-btn no-drag ${blocked ? 'needs' : ''}`} onClick={onAi} data-testid="yourself-provider" title={blocked ?? 'AI Settings'}>
            <Glyph name="person" size={14} />
            Your model
            <span className="sub">{own ? `Trained ${trained(own.trainedAt)}` : twoYous ? `${cap(aiName(ai))}, between two yous` : until ? `${cap(aiName(ai))}, ${until}` : [PROVIDER[ai].name, modelLabel(modelNow(yourAgent(snap.ask)))].join(' · ')}</span>
            {blocked && <span className="provider-warn"><Glyph name="warning" size={13} /></span>}
          </button>}
          {conv && !startShown && !intro && <button className="icon-btn no-drag" onClick={() => setResetting(true)} title="Start Over" aria-label="Start Over" data-testid="yourself-reset"><Glyph name="trash" size={16} /></button>}
          {toolbar}
        </div>
        {/* A bar sweeping under the words; with motion reduced, the app's spinner beside them instead. */}
        {preparing && !intro && <div className="y-preparing" data-testid="yourself-preparing"><span><Spinner size={11} />{PREPARING}</span><div className="bar small indeterminate"><div /></div></div>}
        {intro ? <IntroPage {...YOURSELF_INTRO} demo={<YourselfDemo />} onContinue={pastIntro} /> : startShown ? (
          <Start plan={plan} onPlan={setPlan} slider={slider(plan.version, false, (v) => setPlan((was) => ({ ...was, version: v, who: was.who?.self === v ? otherYou(versions, v) : was.who })))}
            people={people} shown={shown} selves={versions.filter((v) => v !== plan.version).map(selfPerson)} query={query} onQuery={setQuery} picture={picture} loading={pictureComing} faces={faces} onBegin={begin} onBack={person ? backToChat : undefined} onAdd={onAdd} reading={firstRead(snap.sources).length > 0} />
        ) : person && (
          <>
            {slider(version, running, pick, 'Replying')}
            <Thread key={`${person.id}-${version}`} person={person} version={version} face={picture(version)} theirFace={<Who person={person} picture={picture} face={faces[person.id]} />}
              messages={messages} conv={conv} running={running} stage={stage}
              onRetry={last && !running && !blocked && !(aiNeed && !last.texts.length) ? () => void send('retry') : undefined} onSettings={onAi ?? (() => undefined)} signingIn={snap.ask.signingIn} />
          </>
        )}
        {error && <div className="ask-error"><Banner kind="error">{error}</Banner></div>}
        {person && !startShown && !intro && (
          <div className="composer" style={vt('y-composer')}>
            {ideasShown && ideas && (
              <Ideas person={person} ideas={ideas} page={ideasPageNo} topics={automatic} chosen={field === picked ? picked : null} onMore={() => setIdeasPageNo((n) => n + 1)}
                onPick={(text) => {
                  // Picked: in the box (with AI writing their side, as the topic), and the row stays to pick another; the
                  // one in the box again takes it back out.
                  const undo = text === picked && field === picked;
                  if (field !== picked) replaced.current = field;
                  (automatic ? setTopic : setDraft)(undo ? replaced.current : text);
                  setPicked(undo ? null : text);
                  input.current?.focus();
                }} />
            )}
            <div className={`composer-box ${automatic ? 'y-simulating' : ''}`}>
              <button className={`y-auto ${automatic ? 'on' : ''}`} aria-pressed={automatic} disabled={running || submitting} onClick={() => setAutomatic(!automatic)}
                title={automatic ? `Type as ${said(person)} yourself` : `Let AI write as ${said(person)}`} aria-label={`Let AI write as ${said(person)}`} data-testid="yourself-auto">
                <span className="y-auto-face"><Who person={person} picture={picture} face={faces[person.id]} /></span>
                <span className="y-auto-badge">{automatic ? <AiMark size={9} /> : <Glyph name="sparkle" size={8} strokeWidth={2.4} />}</span>
              </button>
              <textarea ref={input} value={automatic ? topic : draft} rows={1} placeholder={automatic ? `What should ${said(person)} bring up? (optional)` : `Text as ${said(person)}`}
                aria-label={automatic ? 'Topic (optional)' : `Text as ${said(person)}`} data-testid={automatic ? 'yourself-topic' : 'yourself-input'}
                readOnly={automatic && (submitting || running)}
                onChange={(e) => automatic ? setTopic(e.target.value) : setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    start();
                  }
                }} />
              {!!ideas?.length && !running && (
                <button className={`icon-btn y-ideas-btn ${ideasShown ? 'on' : ''}`} onClick={() => setIdeasOpen(!ideasShown)} aria-pressed={ideasShown}
                  title={ideasShown ? 'Hide Ideas' : 'Ideas for What to Text'} aria-label={ideasShown ? 'Hide Ideas' : 'Ideas for What to Text'} data-testid="yourself-ideas-toggle">
                  <Glyph name="lightbulb" size={15} />
                </button>
              )}
              {automatic && <Exchanges value={countInput} onChange={setCountInput} onEnter={start} disabled={submitting || running} name={said(person)} />}
              {running ? stopButton : automatic
                ? <button className="send y-run" onClick={start} disabled={submitting || !!blocked || !countValid} data-testid="yourself-simulate"
                  title={blocked ? blocked : countValid ? `Run ${exchanges} ${exchanges === 1 ? 'exchange' : 'exchanges'}` : 'How many exchanges?'} aria-label="Run"><Glyph name="play" size={12} strokeWidth={2} className="y-play" /></button>
                : <button className="send" onClick={start} disabled={submitting || !draft.trim() || !!blocked} title={blocked ?? 'Send'} aria-label="Send" data-testid="yourself-send"><Glyph name="arrowUp" size={14} strokeWidth={2.6} /></button>}
            </div>
            {own && <OwnLine keyless={keyless} ai={ai} theirs={automatic ? said(person) : null} onAi={onAi} />}
            {twoYous && <div className="privacy" data-testid="yourself-selves-ai"><Glyph name="person" size={13} /><span>{cap(aiName(ai))} writes chats between two yous.</span></div>}
            {need ? <AgentNeedNote snap={snap} need={need} onChoose={onAi} />
              : (!own || automatic) && <PrivacyLine snap={snap} provider={ai} onOpen={() => setSheet({ retention: ai })} testId="yourself-privacy" />}
          </div>
        )}
      </div>
      {sheet && typeof sheet === 'object' && RETENTION[sheet.retention] && (
        <RetentionSheet provider={sheet.retention} sent="you" confirmed={retentionOk(s, sheet.retention)} onClose={() => setSheet(null)}
          onConfirm={() => void api.ask({ op: 'confirm-retention', provider: sheet.retention }).then(() => {
            const then = sheet.then;
            setSheet(null);
            if (then && then.id === idRef.current) void send(then.action, true);
          })} />
      )}
      {resetting && person && (
        <ConfirmSheet title={`Start over with ${said(person)}?`} testId="yourself-reset-confirm" action="Start Over" onCancel={() => setResetting(false)} onConfirm={reset}>
          {running ? 'Starting over stops this exchange. ' : ''}The simulated conversation leaves this chat and is archived on this Mac. Your real messages aren't touched.
        </ConfirmSheet>
      )}
    </>
  );
}

const trained = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// Under the box on your own trained model: where what you send goes, and who writes their side (theirs) when it isn't
// you; or that it has no key to answer with.
function OwnLine({ keyless, ai, theirs, onAi }: { keyless: boolean; ai: AskProvider; theirs: string | null; onAi?: () => void }) {
  if (keyless) {
    return <div className="privacy unconfirmed" data-testid="yourself-own"><Glyph name="warning" size={13} />
      <span>Your own model answers with your Tinker key. {onAi && <button className="link" onClick={onAi} data-testid="yourself-own-key">Add it in AI Settings…</button>}</span></div>;
  }
  return <div className="privacy" data-testid="yourself-own"><Glyph name="person" size={13} />
    <span>This chat and parts of your library go to Thinking Machines.{theirs && ` ${cap(aiName(ai))} writes as ${theirs}.`}</span></div>;
}

// Whoever you text as, small: another you's picture; someone's own (face: their card's photo, or the one they shared in
// Messages); else their initials in a gray circle, as Contacts draws someone with no photo (a person's outline when the
// name has no letters, a number say).
function Who({ person, picture, loading, face }: { person: YPerson; picture: (v: string) => string | undefined; loading?: (v: string) => boolean; face?: string }) {
  if (person.self) return <Portrait version={person.self} src={picture(person.self)} loading={loading?.(person.self)} />;
  if (face) return <img className="y-contact" src={face} alt="" draggable={false} />;
  const mono = initials(person.name);
  return mono ? <span className="y-mono" data-mono={mono} /> : <Glyph name="person" size={16} />;
}

// A person's line under their name: where you text, and how much by this you's day.
const personStatus = (p: YPerson) => `${p.app} · ${p.count ? `${count(p.count)} ${p.count === 1 ? 'message' : 'messages'}` : 'no messages yet then'}`;

type Pictures = { picture: (v: string) => string | undefined; loading: (v: string) => boolean; faces: Record<string, string> };

// The start page, kept short for someone new: what to do, then which you (on the slider the chat has, so Start only
// moves it up), then who you'll be, from a few faces. The faces and the slider picked here move to where they are in the
// chat (styles.css, y-who-face and y-slider). onBack: a chat is open behind it, to go back to as it was.
function Start({ plan, onPlan, slider, people, shown, selves, query, onQuery, picture, loading, faces, onBegin, onBack, onAdd, reading }: Pictures & {
  plan: Plan; onPlan: (p: Plan) => void; slider: ReactNode; people: YPerson[] | null; shown: YPerson[]; selves: YPerson[];
  query: string; onQuery: (q: string) => void; onBegin: () => void; onBack?: () => void; onAdd?: () => void; reading?: boolean;
}) {
  const text = plan.mode === 'text';
  const who = plan.who;
  const searching = !!query.trim();
  // A few people you text most, ten more at a time or everyone, and back to a few; whoever is picked though further down
  // too. In a search, everyone it finds.
  const [limit, setLimit] = useState(PICKS);
  const top = searching ? shown : shown.slice(0, limit);
  const extra = who && !who.self && !searching && !top.some((p) => p.id === who.id) ? shown.find((p) => p.id === who.id) : undefined;
  const faced = extra ? [...top, extra] : top;
  const hidden = shown.length - top.length;
  const face = (p: YPerson) => {
    const on = who?.id === p.id;
    return (
      <button key={p.id} className={`y-pick ${p.self ? 'y-self-pick' : ''} ${on ? 'on' : ''} ${p.self || p.count ? '' : 'y-none'}`} aria-pressed={on} title={p.self ? versionLabel(p.self) : personStatus(p)}
        onClick={() => onPlan({ ...plan, who: p })} data-testid={p.self ? 'yourself-self' : 'yourself-person'}>
        <span className="y-pick-face" aria-hidden><Who person={p} picture={picture} loading={loading} face={faces[p.id]} /></span>
        <span className="n">{p.self ? versionShort(p.self) : p.name}</span>
      </button>
    );
  };
  const summary = !who ? (text ? 'Pick who you’ll be.' : 'Pick who’s on the other side.')
    : text ? `You’ll be ${said(who)}, texting ${selfSaid(plan.version)}.`
      : `AI writes both sides: ${said(who)} and ${selfSaid(plan.version)}.`;
  return (
    <>
      {/* Simulating is AI's: the page takes its light (purple, as the AI mark), and Start its gradient. */}
      <div className={`scroll y-start ${text ? '' : 'y-sim'}`} style={vt('y-body')} data-testid="yourself-start">
        <div className="y-start-body y-start-top">
          <div className="y-hello-line" data-testid="yourself-hello"><Glyph name="bubbles" size={22} />Text a model of you, made from your messages and library.</div>
          <Segmented<Mode> items={[{ id: 'text', label: MODES.text, testId: 'yourself-mode-text' }, { id: 'simulate', label: MODES.simulate, testId: 'yourself-mode-simulate' }]}
            value={plan.mode} onChange={(mode) => onPlan({ ...plan, mode })} />
          <p className="y-step-sub" data-testid="yourself-mode-note">{!text && <AiMark size={12} />}{text ? 'You type, and that you replies.' : 'AI writes both sides.'}</p>
        </div>
        {/* The two choices, each in its own box, numbered. */}
        <div className="y-start-body y-steps">
          <section className="y-step" data-testid="yourself-step">
            <h3 className="y-step-h">Who are you querying?</h3>
            {slider}
          </section>
          <section className="y-step y-start-people" data-testid="yourself-step">
          <h3 className="y-step-h">{text ? 'Who will you be?' : 'Who’s on the other side?'}</h3>
          {/* Another you first: who's picked to start with. Drawn as on the slider above: the same small faces and years,
              the oldest at the left and now at the right. */}
          {selves.length > 0 && (
            <>
              <div className="y-picks-head" data-testid="yourself-selves-head">Another you</div>
              <div className="y-picks y-self-picks">{[...selves.filter((p) => p.self !== NOW).reverse(), ...selves.filter((p) => p.self === NOW)].map(face)}</div>
              <div className="y-picks-head" data-testid="yourself-people-head">Or someone you text</div>
            </>
          )}
          <div className="y-search no-drag"><Glyph name="search" size={13} />
            <input type="search" placeholder="Search" value={query} onChange={(e) => onQuery(e.target.value)} data-testid="yourself-search" /></div>
          <div className="y-picks">
            {faced.map(face)}
            {people === null && Array.from({ length: PICKS }, (_, i) => (
              <div key={i} className="y-pick y-skel-pick" style={{ animationDelay: `${i * 45}ms` }} aria-hidden data-testid="yourself-people-loading">
                <span className="y-pick-face y-wait" /><span className="y-skel" />
              </div>
            ))}
          </div>
          {!searching && (hidden > 0 || limit > PICKS) && (
            <div className="y-picks-more">
              {hidden > 0 && <Button size="small" onClick={() => setLimit(limit + MORE)} testAction="yourself-more">Show {Math.min(MORE, hidden)} More</Button>}
              {hidden > MORE && <Button size="small" onClick={() => setLimit(shown.length)} testAction="yourself-all">Show All {count(shown.length)}</Button>}
              {limit > PICKS && <Button size="small" onClick={() => setLimit(PICKS)} testAction="yourself-less">Show Less</Button>}
            </div>
          )}
          {people !== null && !shown.length && <div className="empty">{searching ? 'Nobody by that name.' : reading ? 'This Mac is being read. The people you text show up here.' : <>No one-to-one chats in your library yet. Texts come from Messages, WhatsApp, Instagram, Messenger, Google Chat, WeChat and X.
            {onAdd && <div className="empty-actions"><Button onClick={onAdd} testAction="yourself-add">Add Sources…</Button></div>}</>}</div>}
          </section>
        </div>
      </div>
      <div className={`y-start-go ${text ? '' : 'y-sim'}`}>
        <div className="y-start-go-in" style={vt('y-composer')}>
          {/* Who texts whom, drawn as the chat's toolbar draws it: on Start each face and name flies up to its place there. */}
          {who ? (
            <div className="y-start-pair" role="group" data-testid="yourself-summary" aria-label={summary} title={summary}>
              <span className="y-who-face" aria-hidden style={vt('y-who-face')}><Who person={who} picture={picture} loading={loading} face={faces[who.id]} /></span>
              <span className="y-start-pair-name" style={vt('y-who-name')}>{who.name}</span>
              <Glyph name="arrowRight" size={12} strokeWidth={2.2} className="y-who-arrow" />
              <span className="y-who-face" aria-hidden style={vt('y-who-you-face')}><Portrait version={plan.version} src={picture(plan.version)} loading={loading(plan.version)} /></span>
              <span className="y-who-you" style={vt('y-who-you')}>{versionLabel(plan.version)}</span>
            </div>
          ) : <span className="y-start-sum" data-testid="yourself-summary">{summary}</span>}
          {onBack && <Button size="large" onClick={onBack} testAction="yourself-back">Back to Chat</Button>}
          <Button kind="primary" size="large" className="y-begin" ai={!text} disabled={!who} onClick={onBegin} testAction="yourself-begin">
            Start{text && <Glyph name="arrowRight" size={13} strokeWidth={2.4} />}</Button>
        </div>
      </div>
    </>
  );
}

// "You on December 15, 2024"; in a narrow window the month is short, so two of them fit with their years.
function YouName({ version }: { version: string }) {
  const long = versionLabel(version), short = long.replace(/ ([A-Z][a-z]{2})[a-z]+ (?=\d)/, ' $1 ');
  return long === short ? <>{long}</> : <><span className="y-long">{long}</span><span className="y-short" aria-hidden>{short}</span></>;
}

// At the top of a chat, who texts whom: the one you text as, whose name opens a menu of everyone to switch to, then the
// you who replies (the slider under it switches that).
function WhoMenu({ person, version, picture, loading, faces, selves, people, shown, rows, query, onQuery, onAll, onChoose }: Pictures & {
  person: YPerson; version: string; selves: YPerson[]; people: YPerson[] | null; shown: YPerson[]; rows: YPerson[];
  query: string; onQuery: (q: string) => void; onAll: () => void; onChoose: (p: YPerson) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
      onQuery(''); // the start page lists the same people: not through what was searched here
    };
  }, [open]);
  const close = () => {
    setOpen(false);
    box.current?.querySelector('button')?.focus();
  };
  const toggle = () => {
    onQuery('');
    setOpen(!open);
  };
  const choose = (p: YPerson) => {
    setOpen(false);
    onChoose(p);
  };
  // The arrows go through the rows, from the search; Return picks one (from the search, the first it found).
  const keys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')];
    const on = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const to = on + (e.key === 'ArrowDown' ? 1 : -1);
      if (to < 0) e.currentTarget.querySelector('input')?.focus();
      else items[Math.min(to, items.length - 1)]?.focus();
    } else if (e.key === 'Enter' && (on >= 0 || (query.trim() && document.activeElement instanceof HTMLInputElement))) {
      e.preventDefault();
      items[Math.max(on, 0)]?.click();
    } else if (e.key === 'Tab') setOpen(false);
  };
  const row = (p: YPerson) => (
    <div key={p.id} role="menuitem" tabIndex={-1} className={`lrow ${p.self ? 'y-self-row' : ''} ${person.id === p.id ? 'selected' : ''} ${p.self || p.count ? '' : 'y-none'}`} onClick={() => choose(p)}
      data-testid={p.self ? 'yourself-self' : 'yourself-person'}>
      <span className="y-row-face" aria-hidden><Who person={p} picture={picture} loading={loading} face={faces[p.id]} /></span>
      <div className="main">
        <div className="name"><span className="n">{p.name}</span></div>
        <div className="status">{p.self ? selfGap(version, p.self, new Date()) : personStatus(p)}</div>
      </div>
    </div>
  );
  return (
    <div className="y-who" ref={box} data-testid="yourself-pair" aria-label={`${person.name} texting ${said(selfPerson(version))}`}>
      <button className="y-who-btn no-drag" onClick={toggle} aria-haspopup="menu" aria-expanded={open} title="Text as someone else" data-testid="yourself-who">
        <span className="y-who-face" aria-hidden style={vt('y-who-face')}><Who person={person} picture={picture} loading={loading} face={faces[person.id]} /></span>
        <h1 data-testid="yourself-name" title={person.self ? undefined : person.app} style={vt('y-who-name')}>{person.self ? <YouName version={person.self} /> : person.name}</h1>
        <Glyph name="chevronDown" size={10} strokeWidth={2.4} className="y-who-chevron" />
      </button>
      <Glyph name="arrowRight" size={12} strokeWidth={2.2} className="y-who-arrow" />
      <span className="y-who-face" aria-hidden style={vt('y-who-you-face')}><Portrait version={version} src={picture(version)} loading={loading(version)} /></span>
      <span className="y-who-you" data-testid="yourself-pair-you" style={vt('y-who-you')}><YouName version={version} /></span>
      {open && (
        <div className="y-menu no-drag" role="menu" aria-label="Text as" data-testid="yourself-menu" onKeyDown={keys}>
          <div className="y-search"><Glyph name="search" size={13} />
            <input type="search" autoFocus placeholder="Search" value={query} onChange={(e) => onQuery(e.target.value)} data-testid="yourself-search" /></div>
          <div className="y-menu-list list">
            {selves.length > 0 && (
              <>
                <div className="y-section" data-testid="yourself-selves-head">Yourself</div>
                {selves.map(row)}
                {rows.length > 0 && <div className="y-section">People</div>}
              </>
            )}
            {rows.map(row)}
            {rows.length < shown.length && <div className="y-more"><Button size="small" onClick={onAll} testAction="yourself-all">Show All {count(shown.length)}</Button></div>}
            {people === null && <div className="empty" data-testid="yourself-people-loading">Looking through your chats…</div>}
            {people !== null && !shown.length && !selves.length && <div className="empty">Nobody by that name.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

// Not sure what to say: a line of a few texts they might send. Over one, a bubble with all of it, and what of yours it came from.
// A pick goes in the box to change before sending, never sent as it is, and shows as chosen; its × takes it back out.
// The shuffle shows the next few; the bulb in the box hides them.
function Ideas({ person, ideas, page, topics, chosen, onPick, onMore }: {
  person: YPerson; ideas: YIdea[]; page: number; topics: boolean; chosen: string | null; onPick: (text: string) => void; onMore: () => void;
}) {
  const shown = ideasPage(ideas, page);
  const first = person.self ? said(person) : person.name.split(' ')[0];
  return (
    <div className="y-ideas" role="group" aria-label={topics ? `Ideas for ${first} to bring up` : `Ideas to text as ${first}`} data-testid="yourself-ideas">
      <Glyph name="lightbulb" size={12} className="y-ideas-mark" />
      <div className="y-ideas-list" key={page}>
        {shown.map((x, i) => {
          const on = x.text === chosen;
          return (
            <span key={x.text} className="y-idea-wrap" data-at={i === 0 ? 'start' : i === shown.length - 1 ? 'end' : 'middle'} style={{ animationDelay: `${i * 40}ms` }}>
              <button className={`y-idea ${on ? 'on' : ''}`} data-kind={x.kind} aria-pressed={on} aria-describedby={`y-peek-${i}`} onClick={() => onPick(x.text)} data-testid="yourself-idea">
                <span className="y-idea-label">{x.text}</span>
                {on && <Glyph name="xmark" size={10} strokeWidth={2.4} className="y-idea-undo" />}
              </button>
              <span className="y-idea-peek" role="tooltip" id={`y-peek-${i}`} data-testid="yourself-idea-peek">
                <span className="y-peek-text">{x.text}</span>
                {(on || x.why) && <span className="y-peek-why">{on ? 'In the box. Click it again to take it out' : x.why}</span>}
              </span>
            </span>
          );
        })}
      </div>
      {ideas.length > IDEAS_SHOWN && (
        <button className="icon-btn y-ideas-more" onClick={onMore} title="Other Ideas" aria-label="Other Ideas" data-testid="yourself-ideas-more">
          <Glyph name="arrows" size={13} />
        </button>
      )}
    </div>
  );
}

// theirFace: the picture of the one you text as (another you's, or someone's initials), beside their texts.
function Thread({ person, version, face, theirFace, messages, conv, running, stage, onRetry, onSettings, signingIn }: {
  person: YPerson; version: string; face?: string; theirFace: ReactNode; messages: YMessage[] | null; conv: YConversation | null; running: boolean; stage: YStage; onRetry?: () => void; onSettings: () => void;
  signingIn: Snapshot['ask']['signingIn'];
}) {
  // Beside what this you writes: its picture, as on the slider. Theirs beside what's written as them.
  const you = <span className="y-avatar" aria-hidden><Portrait version={version} src={face} /></span>;
  const other = person.self;
  const them = <span className="y-avatar theirs" aria-hidden>{theirFace}</span>;
  const end = useRef<HTMLDivElement>(null);
  const turns = conv?.turns ?? [];
  // The newest text in view, as in Messages: when the thread opens, and as a reply comes.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' }); // (it returns a promise now: not an effect's cleanup)
  }, [messages, turns.length, running, stage, turns.at(-1)?.reply]);
  const note = other ? selvesNote(version, other) : versionNote(version);
  return (
    <div className="scroll" style={vt('y-body')}>
      <div className={`y-thread ${other ? 'selves' : ''}`} data-testid="yourself-thread">
        {note && <div className="y-note" data-testid="yourself-note"><Glyph name="clock" size={13} />{note}</div>}
        {messages === null ? (
          <div className="y-loading" data-testid="yourself-loading" aria-label="Loading the chat">
            {SKELETON.map((w, i) => <span key={i} className={`y-skel y-skel-text ${i % 2 ? 'mine' : 'theirs'}`} style={{ width: `${w}%`, animationDelay: `${i * 70}ms, ${i * 120}ms` }} />)}
          </div>
        ) : !messages.length && !other && (
          <div className="y-day">{version === NOW ? `No messages with ${person.name} yet.` : `You and ${person.name} hadn't texted yet.`}</div>
        )}
        {(messages ?? []).map((m, i, all) => (
          <Bubble key={`r${i}`} who={m.who} text={m.text} real tail={all[i + 1]?.who !== m.who} testId="yourself-real"
            before={i === 0 || day(all[i - 1].at) !== day(m.at) ? day(m.at) : undefined} />
        ))}
        {conv && <div className="y-day" data-testid="yourself-since">{day(conv.since)} at {time(conv.since)}</div>}
        {turns.map((t, i) => (
          <div key={i} className="y-turn" data-testid="yourself-turn">
            {t.texts.map((m, j) => <Bubble key={j} who="them" text={m.text} tail={j === t.texts.length - 1} testId={t.partner ? 'yourself-generated' : 'yourself-typed'}
              face={j === t.texts.length - 1 ? them : undefined}
              made={t.partner && j === 0 ? `Written by AI as ${said(person)}${t.partner.topic ? `: ${t.partner.topic}` : ''}` : undefined} />)}
            {t.reply && bubbles(t.reply).map((line, j, lines) => <Bubble key={`a${j}`} who="me" text={line} tail={j === lines.length - 1} face={j === lines.length - 1 ? you : undefined} testId="yourself-reply" />)}
            {i === turns.length - 1 && running
              ? <div className={`y-stage ${stage === 'partner' ? 'y-partner-stage' : ''}`} role="status" aria-label={WAITS[stage] ?? `Writing as ${stage === 'partner' ? said(person) : 'you'}…`} data-testid="yourself-stage" data-stage={stage}>
                  <span className="y-typing">{stage === 'partner' ? them : you}<i /><i /><i /></span>
                  {WAITS[stage] ? <span className="y-stage-text">{WAITS[stage]}</span> : <Verbs />}
                </div>
              : i === turns.length - 1 && t.reply && !t.missed && onRetry && <button className="link y-again" onClick={onRetry} data-testid="yourself-again">Write Another</button>}
            {t.error && <Failed turn={t} onRetry={i === turns.length - 1 ? onRetry : undefined} onSettings={onSettings} signingIn={signingIn} />}
            {t.missed && !(i === turns.length - 1 && running) && <Failed turn={{ ...t, ...t.missed }} had onRetry={i === turns.length - 1 ? onRetry : undefined} onSettings={onSettings} signingIn={signingIn} />}
            {t.stopped && !t.error && <div className="y-stopped" data-testid="yourself-stopped">Stopped.{i === turns.length - 1 && onRetry && <> <button className="link" onClick={onRetry} data-testid="yourself-retry">Try Again</button></>}</div>}
          </div>
        ))}
        <div ref={end} />
      </div>
    </div>
  );
}

// How many exchanges to run, each a text from them and your reply: a number and a stepper, as in a Mac form.
function Exchanges({ value, onChange, onEnter, disabled, name }: { value: string; onChange: (v: string) => void; onEnter: () => void; disabled: boolean; name: string }) {
  const n = Number(value);
  const ok = validExchangeCount(n);
  const step = (d: number) => onChange(String(Math.max(1, (ok ? n : Math.floor(n) || 1) + d)));
  return (
    <div className="y-count" title={`Each exchange is a text from ${name} and your reply`}>
      <label>
        <input type="number" min={1} step={1} required value={value} disabled={disabled} aria-label="Exchanges" aria-invalid={!ok}
          style={{ width: `${Math.max(1, value.length) + 0.3}ch` }} onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }} />
        <span>{n === 1 ? 'exchange' : 'exchanges'}</span>
      </label>
      <span className="y-stepper">
        <button tabIndex={-1} disabled={disabled} onClick={() => step(1)} aria-label="One more exchange"><Glyph name="chevronUp" size={9} strokeWidth={3} /></button>
        <button tabIndex={-1} disabled={disabled || (ok && n <= 1)} onClick={() => step(-1)} aria-label="One fewer exchange"><Glyph name="chevronDown" size={9} strokeWidth={3} /></button>
      </span>
    </div>
  );
}

// made: written by AI as them, said by a sparkle beside the bubble (and its tooltip).
function Bubble({ who, text, real, tail, before, face, made, testId }: { who: 'me' | 'them'; text: string; real?: boolean; tail?: boolean; before?: string; face?: ReactNode; made?: string; testId: string }) {
  return (
    <>
      {before && <div className="y-day">{before}</div>}
      <div className={`y-bubble selectable ${who} ${real ? 'real' : ''} ${tail ? 'tail' : ''}`} data-testid={testId}>
        {made && <span className="y-made" role="img" aria-label={made} title={made} data-testid="yourself-made"><AiMark size={12} /></span>}
        {text}{face}
      </div>
    </>
  );
}

// With no photo of you for any you, how to get one (yourself.py faceless): Photos read, your name in General, your
// face named in Photos, or which of the names Photos has is you (kept by Query a Past You alone, for the pictures: it
// never marks a message as yours).
function Faceless({ f, busy, onPhotos, onSetup, onMine }: {
  f: YFaceless; busy: boolean; onPhotos?: () => void; onSetup?: () => void; onMine: (name: string) => void;
}) {
  const photos = onPhotos && <button className="link" onClick={onPhotos} data-action="yourself-faceless-photos">Photos…</button>;
  return (
    <div className="y-faceless" data-testid="yourself-faceless" data-why={f.why ?? undefined}>
      {f.why === 'no-photos' && <span>Your face shows here once Homecoming has read your photos. {photos}</span>}
      {f.why === 'no-names' && <span>To find your face in your photos, Homecoming needs your name. {onSetup && <button className="link" onClick={onSetup} data-action="yourself-faceless-setup">Add it in General…</button>}</span>}
      {f.why === 'none-named' && <span>To see your face here, name it in the Photos app: in People, pick your face and call it “{f.name}”. It shows once Homecoming reads Photos again. {photos}</span>}
      {f.why === 'other-names' && (
        <>
          <span>No face in your photos is named “{f.name}”. Is one of these you in Photos?</span>
          <div className="y-faceless-names">
            {f.names.map((n) => (
              <Button key={n.name} size="small" disabled={busy} onClick={() => onMine(n.name)} testAction="yourself-faceless-name">
                {n.name} <span className="sub">{count(n.photos)}</span>
              </Button>
            ))}
          </div>
          <span className="sub">If not, call your face “{f.name}” in the Photos app (People), and it shows once Homecoming reads Photos again.</span>
        </>
      )}
    </div>
  );
}

function Failed({ turn, had, onRetry, onSettings, signingIn }: { turn: YTurn; had?: boolean; onRetry?: () => void; onSettings: () => void; signingIn: Snapshot['ask']['signingIn'] }) {
  const [open, setOpen] = useState(false);
  const harness = turn.provider === 'mine' ? 'codex' : PROVIDER[turn.provider]?.harness ?? 'claude-code'; // whose sign-in it is
  const raw = turn.errorDetail?.trim();
  return (
    <div className="turn-error" data-testid="yourself-error">
      <Banner kind="error">
        <div data-testid="yourself-error-text">{turn.error}{had && ' The reply above is the one you had.'}</div>
        <div className="turn-error-actions">
          {turn.fix === 'sign-in' && <SignInButton harness={harness} signing={signingIn?.[harness]} />}
          {(turn.fix === 'key' || turn.fix === 'model' || turn.fix === 'local' || turn.fix === 'install') && <Button size="small" onClick={onSettings}>Your Model…</Button>}
          {onRetry && <Button size="small" onClick={onRetry} testAction="yourself-retry">Try Again</Button>}
          {raw && raw !== turn.error && (
            <button className="disclose-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
              <Glyph name="chevronRight" size={9} strokeWidth={2.4} className={`disclose ${open ? 'open' : ''}`} />Details
            </button>
          )}
        </div>
        {open && <pre className="error-detail selectable">{raw}</pre>}
      </Banner>
    </div>
  );
}
