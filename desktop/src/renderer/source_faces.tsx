// The faces of Your Sources' cards (source_cards.tsx): each kind of record drawn as the thing it is, so a card is clear
// before it's read. A stretch of a conversation, a call at rest, a few photos from the same days, a letter, a sheet of
// paper, a day with its event at its hour. What each shows is worked out in shared/cards.ts; a record without a shape
// of its own has no face, and keeps the plain card. Nothing here moves, and nothing in one can be clicked: the whole
// face is one button.

import type { ReactNode } from 'react';
import { type FaceOf, siteName } from '../shared/cards.ts';
import { byClock, count } from '../shared/format.ts';
import { Avatar, GroupAvatar, type Thumbed } from './explore.tsx';
import { artStyle, Disc } from './explore_media.tsx';
import { appIcon } from './explore_more.tsx';
import { ActivityRing } from './explore_rhythms.tsx';
import { Glyph, SourceIcon } from './icons.tsx';

const GOAL = 10_000; // the steps a ring closes at, as on Movement

// The faces that say when beside the name, on a second line: a person's name needs the room.
export const SAYS_WHEN = new Set<FaceOf['face']>(['chat', 'mail']);

export function Face({ f, when, thumbs }: { f: FaceOf; when: string; thumbs: Thumbed }) {
  switch (f.face) {
    case 'chat': return <Chat f={f} when={when} thumbs={thumbs} />;
    case 'call': return <Call f={f} />;
    case 'photos': return <Photos f={f} thumbs={thumbs} />;
    case 'mail': return (
      <span className="sf sf-mail">
        <Head icon={<Avatar name={f.who} who={f.who} size={28} />} when={when}>{f.to ? `To ${f.who}` : f.who}</Head>
        <span className="sf-letter"><b>{f.subject}</b>{f.body && <span>{f.body}</span>}</span>
        <Envelope />
      </span>
    );
    case 'note': return <span className={`sf sf-note ${f.yellow ? 'yellow' : ''}`}><span className="sf-paper"><b>{f.title}</b>{f.body && <span>{f.body}</span>}</span></span>;
    case 'doc': return (
      <span className="sf sf-mid">
        <span className="sf-page" aria-hidden><b>{f.name}</b>{f.body}{f.ext && <em>{f.ext}</em>}</span>
        <Says title={f.name} />
      </span>
    );
    case 'event': return <Day f={f} />;
    case 'todo': return (
      <span className={`sf sf-todo ${f.items.length < 3 ? 'few' : ''}`}>
        <Head tone="blue">{f.list}</Head>
        {f.items.map((x, i) => <span key={i} className={`sf-task ${x.done ? 'done' : ''}`}><i>{x.done && <Glyph name="check" size={9} strokeWidth={3.4} />}</i><span>{x.title}</span></span>)}
      </span>
    );
    case 'song': return <span className="sf sf-mid"><span className="sf-disc"><Disc artist={f.by || f.title} /></span><Says title={f.title} sub={f.by} /></span>;
    case 'episode': return <span className="sf sf-mid"><Cover name={f.show || f.title} className="square" /><Says title={f.title} /></span>;
    case 'video': return (
      <span className="sf sf-mid">
        <span className="sf-screen"><b>{f.title}</b><i><Glyph name="play" size={12} /></i></span>
        {f.by && <Says title={f.by} />}
      </span>
    );
    case 'site': return (
      <span className="sf sf-site">
        <Window bar={<span className="sf-address"><span>{f.host}</span></span>}>
          <SourceIcon id={appIcon(siteName(f.host))} name={siteName(f.host)} size={30} />
          <b>{f.title}</b>
        </Window>
      </span>
    );
    case 'search': return (
      <span className="sf sf-search">
        <span className="sf-field"><Glyph name="search" size={13} strokeWidth={2.2} /><span>{f.q}</span></span>
        {f.before.map((q, i) => <span key={i} className="sf-before"><Glyph name="clock" size={12} /><span>{q}</span></span>)}
      </span>
    );
    case 'commits': return (
      <span className="sf sf-commits">
        <Head>{f.repo}</Head>
        <span className="sf-branch">{f.rows.map((x, i) => <span key={i} className={x.on ? 'on' : ''}><i /><span>{x.title}</span></span>)}</span>
      </span>
    );
    case 'terminal': return (
      <span className="sf sf-term">
        <Window>
          {f.before.map((l, i) => <span key={i} className="sf-line"><i>%</i><span>{l}</span></span>)}
          <span className="sf-line on"><i>%</i><span>{f.line}<em /></span></span>
        </Window>
      </span>
    );
    case 'ai': return (
      <span className="sf sf-ai">
        {f.asked && <span className="sf-asked"><span>{f.asked}</span></span>}
        {f.reply && <span className="sf-reply">{f.reply}</span>}
      </span>
    );
    case 'steps': return (
      <span className="sf sf-mid">
        <span className="sf-ring"><ActivityRing frac={f.steps / GOAL} size={96} width={11} label={<><b>{count(f.steps)}</b><small>steps</small></>} /></span>
        <Says title={f.day} sub={f.more} />
      </span>
    );
    case 'sleep': return (
      <span className="sf sf-mid sf-sleep">
        <span className="sf-big">{f.asleep}</span>
        <span className="sf-night" aria-hidden><i style={{ left: `${f.at[0] * 100}%`, right: `${(1 - f.at[1]) * 100}%` }} /></span>
        <span className="sf-sub">{f.from} to {f.to}</span>
      </span>
    );
    case 'screen': return (
      <span className="sf sf-apps">
        <span className="sf-big">{f.total}</span>
        {f.apps.map((a) => (
          <span key={a.name} className="sf-app">
            <SourceIcon id={appIcon(a.name)} name={a.name} size={20} />
            <span><i style={{ width: `${Math.max(5, Math.round(a.of * 100))}%` }} /></span>
            <span>{a.time}</span>
          </span>
        ))}
      </span>
    );
    case 'memo': return (
      <span className="sf sf-mid sf-memo">
        <span className="sf-wave" aria-hidden>{f.wave.map((h, i) => <i key={i} style={{ height: `${Math.round(h * 100)}%` }} />)}</span>
        <Says title={f.title} sub={f.length} />
      </span>
    );
    case 'money': return (
      <span className="sf sf-mid sf-money">
        {f.names.length > 1 ? <GroupAvatar names={f.names} size={48} /> : <Avatar name={f.names[0]} who={f.names[0]} size={48} />}
        <span className={`sf-big ${f.amount.length > 9 ? 'long' : ''}`}>{f.amount}</span>
        {f.line && <span className="sf-sub">{f.line}</span>}
        {f.what && <span className="sf-for">{f.what}</span>}
        {f.under && <span className="sf-sub under">{f.under}</span>}
      </span>
    );
    case 'people': return <People names={f.names} />;
    case 'book': return <span className="sf sf-mid"><Cover name={f.title} by={f.by} className="book" />{f.read !== null && <span className="sf-sub">{f.read > 0.985 ? 'Finished' : `${Math.max(1, Math.round(f.read * 100))}%`}</span>}</span>;
    case 'quote': return <span className="sf sf-quote"><span>{f.text}</span>{f.from && <em>{f.from}</em>}</span>;
    case 'post': return (
      <span className="sf sf-post">
        {f.where && <Head>{f.where}</Head>}
        {f.title && <b>{f.title}</b>}
        <span>{f.text}</span>
        {f.likes > 0 && <em><Glyph name="heart" size={12} strokeWidth={2} />{count(f.likes)}</em>}
      </span>
    );
    case 'route': return (
      <span className="sf sf-route">
        <span className="from"><i /><span>{f.from}</span></span>
        <span className="to"><i><Glyph name="pin" size={14} /></i><span>{f.to}</span></span>
      </span>
    );
    case 'place': return <span className="sf sf-mid"><span className="sf-pin"><Glyph name="pin" size={26} /></span><Says title={f.name} sub={f.where} /></span>;
  }
}

// ---- What they're made of

// The line at the top, level with the date: who or what it's from.
function Head({ icon, when, tone, children }: { icon?: ReactNode; when?: string; tone?: string; children: ReactNode }) {
  return <span className={`sf-head ${icon ? 'who' : ''}`} data-tone={tone}>{icon}<span><b>{children}</b>{when && <span>{when}</span>}</span></span>;
}
// Under a thing in the middle: its name, and one line more.
function Says({ title, sub }: { title: string; sub?: string | null }) {
  return <span className="sf-says"><b>{title}</b>{sub && <span>{sub}</span>}</span>;
}
function Window({ bar, children }: { bar?: ReactNode; children: ReactNode }) {
  return <span className="sf-window"><span className="sf-bar"><i /><i /><i />{bar}</span><span className="sf-in">{children}</span></span>;
}
// A cover in the app's own art, colored by its name (Listening and Watching color theirs so): nothing is fetched.
function Cover({ name, by, className }: { name: string; by?: string | null; className: string }) {
  const long = name.split(/\s+/).some((w) => w.length > 9); // a word too long for its line at full size
  return <span className={`sf-cover ${className} ${long ? 'long' : ''}`} style={artStyle(name)}><b>{name}</b>{by && <span>{by}</span>}</span>;
}
function Envelope() {
  return (
    <svg className="sf-envelope" viewBox="0 0 200 64" preserveAspectRatio="none" aria-hidden>
      <path className="pocket" d="M0 6 L92 40 Q100 43 108 40 L200 6 V64 H0 Z" />
      <path className="fold" d="M0 6 L92 40 Q100 43 108 40 L200 6" />
    </svg>
  );
}

function Chat({ f, when, thumbs }: { f: Extract<FaceOf, { face: 'chat' }>; when: string; thumbs: Thumbed }) {
  return (
    <span className="sf sf-chat">
      <Head icon={f.others ? <GroupAvatar names={f.others} size={28} /> : <Avatar name={f.who} who={f.who} size={28} />} when={when}>{f.who}</Head>
      <span className="sf-said">
        {f.said.map((m) => {
          const is = m.is;
          const link = 'text' in is ? null : 'link' in is ? is.link : null;
          return (
            <span key={m.rowid} className={`sf-msg ${m.me ? 'me' : 'them'} ${m.first ? 'first' : ''}`}>
              {f.others && !m.me && <span className="sf-from">{m.last && <Avatar name={m.from} who={m.from} size={16} />}</span>}
              {'emoji' in is ? <span className="sf-emoji">{is.emoji}</span>
                : 'picture' in is && thumbs.get(is.picture) ? <span className="sf-pic"><img src={thumbs.get(is.picture)} alt="" draggable={false} /></span>
                : <span className={`sf-bubble ${'text' in is ? '' : 'thing'}`}>
                    {'text' in is ? <span>{is.text}</span> : link ? <><Glyph name={link.map ? 'pin' : 'external'} size={12} />{link.site}</>
                      : <><Glyph name={'attachment' in is && is.attachment === 'Video' ? 'video' : 'attachment' in is && is.attachment === 'Attachment' ? 'doc' : 'photo'} size={12} />{'attachment' in is ? is.attachment : 'Photo'}</>}
                  </span>}
            </span>
          );
        })}
      </span>
    </span>
  );
}

function Call({ f }: { f: Extract<FaceOf, { face: 'call' }> }) {
  const who = f.names.length > 2 ? `${f.names[0]} and ${f.names.length - 1} others` : f.names.join(' and ') || 'Unknown';
  return (
    <span className={`sf sf-mid sf-call ${f.missed ? 'missed' : ''}`}>
      <span className="sf-face">
        {f.names.length > 1 ? <GroupAvatar names={f.names} size={76} /> : <Avatar name={f.names[0] ?? ''} who={f.names[0]} size={76} />}
        <i><Glyph name={f.video ? 'video' : 'phone'} size={14} strokeWidth={2.2} /></i>
      </span>
      <Says title={who} sub={f.length ? `${f.how} · ${f.length}` : f.how} />
    </span>
  );
}

// The people in Contacts: one in the middle, up to six round them, evenly.
function People({ names }: { names: string[] }) {
  const n = names.length - 1;
  const from = n === 4 ? 45 : n % 2 ? -90 : 0; // where the first of them goes, so the ring stands level
  const at = names.map((_, i) => {
    const a = ((from + ((i - 1) * 360) / n) * Math.PI) / 180;
    return i ? { x: Math.cos(a) * 52, y: Math.sin(a) * 52 } : { x: 0, y: 0 };
  });
  if (n === 1) [at[0].x, at[1].x, at[1].y] = [-22, 30, 0]; // two, side by side
  const mid = (Math.max(...at.map((p) => p.y)) + Math.min(...at.map((p) => p.y))) / 2;
  return (
    <span className="sf sf-people">
      {names.map((name, i) => <span key={i} style={{ translate: `calc(-50% + ${at[i].x.toFixed(1)}px) calc(-50% + ${(at[i].y - mid + 8).toFixed(1)}px)` }}><Avatar name={name} who={name} size={i ? 38 : 56} /></span>)}
    </span>
  );
}

// One big and up to three beside it, edge to edge, as Photos lays out a day.
function Photos({ f, thumbs }: { f: Extract<FaceOf, { face: 'photos' }>; thumbs: Thumbed }) {
  const shown = f.rowids.filter((id, i) => !i || !thumbs.has(id) || thumbs.get(id)); // one with no picture after all leaves its place
  return (
    <span className="sf sf-photos" data-n={shown.length}>
      {shown.map((id) => <span key={id}>{thumbs.get(id) ? <img src={thumbs.get(id)} alt="" draggable={false} /> : thumbs.has(id) && <Glyph name="photo" size={22} />}</span>)}
      {f.video && <span className="rec-play"><Glyph name="play" size={11} /></span>}
    </span>
  );
}

function Day({ f }: { f: Extract<FaceOf, { face: 'event' }> }) {
  const weekday = byClock(f.day, { weekday: 'long' }, 'en-US'), date = byClock(f.day, { day: 'numeric' }, 'en-US');
  if (f.all) {
    return <span className="sf sf-mid"><span className="sf-leaf"><i>{weekday}</i><b>{date}</b></span><Says title={f.title} sub={f.where} /></span>;
  }
  return (
    <span className="sf sf-day">
      <span className="sf-date"><i>{weekday}</i><b>{date}</b></span>
      <span className="sf-hours">
        {f.hours.map((h) => <span key={h.label} className="sf-hour" style={{ top: `${h.top * 100}%` }}><i>{h.label}</i></span>)}
        {f.blocks.map((b, i) => (
          <span key={i} className={`sf-event ${b.mine ? '' : 'other'}`} style={{ top: `calc(${b.top * 100}% + 1px)`, height: `calc(${b.height * 100}% - 2px)` }}>
            <b>{b.title}</b>{b.mine && f.where && <span>{f.where}</span>}
          </span>
        ))}
      </span>
    </span>
  );
}
