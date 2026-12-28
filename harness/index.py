"""Build the library index: a search target made for retrieval, separate from the raw records table (README, "Filtering").

    python3 harness/index.py build [--corpus corpus.nosync/corpus.db] [--out corpus.nosync/training/harness/library.db]
    python3 harness/index.py stats --out …

One `docs` row per searchable thing, with a full-text index over it:
- chats as moments: consecutive messages in a thread no more than 10 minutes apart, at most 8 messages or 700 characters,
  rendered "Name: text" a line, both sides, with the member record ids kept so evidence scoring still works per message;
  every record whole, nothing cut (the library shows a passage at a time);
- mail by its category (Gmail's own, or for mail with none the Mac Mail app's): yours and personal mail on the plain shelf;
  purchases, travel, bills and transactions on `receipts`; updates, social and forums on `updates`; promotions on `promotions`;
  mail with no category on the plain shelf when you replied in at least a fifth of the sender's threads, or in three or more,
  else on `updates` (until 2026-11-17 that reply rule decided all mail, and everything else went to one `receipts` shelf);
- notes, documents, calendar, calls, payments, posts, commits, contacts, one doc each, near-duplicates across sources
  collapsed (the richest copy kept: Apple notes vs the phone backup, Notion vs its export, reminders twice);
- photos collapsed to one doc per place per day ("photos at <place>, N photos; people …; events …; scenes …; text in
  images …"), and one per day for the photos with no place on them, `photos` shelf;
- web activity (searches, pages visited, videos watched) one doc per day per source, every entry of the day, `web` shelf;
- ride, flight, stay and order records from the phone, `receipts` shelf; never: sensors, caches, the sessions that built the evals.

Shelves (the `tier` column): `person` (a plain search), and by name: `receipts`, `updates`, `promotions`, `photos`, `web`.
"""
import argparse, collections, hashlib, json, re, sqlite3, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'training'))
import build_sft  # noqa: E402  (clean_text, label, is_name, mask: render text the way the training sets do)

CHATS = ('imessage', 'google_chat', 'instagram', 'messenger', 'discord', 'phone_whatsapp', 'phone_wechat')
MAIL = ('gmail', 'hotmail', 'mail')  # exports of Gmail and Outlook.com; and `mail`, every account read from the Mail app on a Mac
ONE_EACH = {  # source -> tier, deduped by normalized text + day
    'documents': 'person', 'phone_googledocs': 'person', 'notion': 'person', 'notion_export': 'person', 'apple_notes': 'person',
    'phone_notes': 'person', 'google_keep': 'person', 'calendar': 'person', 'google_calendar': 'person', 'phone_calendarall': 'person',
    'calls': 'person', 'phone_venmo': 'person', 'phone_splitwise': 'person', 'x': 'person', 'tiktok': 'person', 'git_commits': 'person',
    'linkedin': 'person', 'contacts': 'person', 'iphone_contacts': 'person', 'google_contacts': 'person', 'reminders': 'person',
    'phone_uberclient': 'receipts', 'phone_united_airlines': 'receipts', 'phone_airbnb': 'receipts', 'phone_amazonshopping': 'receipts',
    'phone_netflix': 'receipts'}
SHELVES = ('person', 'receipts', 'updates', 'promotions', 'photos', 'web')  # an index built before 2026-11-17 has person, context, receipts
SEARCHES = ('google_activity', 'phone_safarihistory', 'phone_safariwebsearch', 'browser_history')
PHOTOS = ('photos', 'shared_photos')
NEVER = ('ai_coding', 'editor_history', 'shell_history')
GAP, MAX_MSGS, MAX_CHARS = 600, 8, 700  # a moment: 10 minutes between messages, 8 messages or 700 characters
WHOLE = 10 ** 9  # no cut: every record is indexed whole (until 2026-11-13 a chat message was cut at 240 characters, a mail at 900, a note or a document at 1,200,
                 # which left 84% of the mail's text and 85% of the documents' unsearchable); the library shows a passage of it at a time


def when(ts):
    """A record time as a datetime; many sources store no zone, which counts as UTC here (only gaps between neighbours matter)."""
    from datetime import datetime, timezone
    t = datetime.fromisoformat((ts or '').replace('Z', '+00:00'))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


NAIVE_UTC = ('discord', 'gmail', 'hotmail')  # exports that write no zone and mean UTC: Discord (his hours of activity match the other chats'), mail (a Date header ending -0000)


def canon(ts):
    """A record time as fixed-width UTC text, 'YYYY-MM-DDTHH:MM:SS.ffffff', so that comparing two as text compares them as
    times (the records table holds five formats). A time with no zone is read as UTC, a bare date as its first instant."""
    if not ts: return None
    from datetime import datetime, timezone
    try: t = datetime.fromisoformat(ts.replace('Z', '+00:00'))
    except ValueError: return None
    t = t.astimezone(timezone.utc) if t.tzinfo else t
    return t.strftime('%Y-%m-%dT%H:%M:%S.%f')


EDIT_END = ('apple_notes', 'phone_notes')  # sources whose ts_end is the last edit; elsewhere ts_end is when the thing ended (an event, a call)


def last_edit(source, ts_end, meta, ts=None):
    """(created, edited) for a single record, where the corpus says: the edit time in its metadata, or a note's ts_end; a
    calendar event's creation time; a call's end (its start `ts` plus its length: until it ended, how long it lasted was not known)."""
    try: m = json.loads(meta) if meta else {}
    except ValueError: m = {}
    if source == 'calls' and ts and canon(ts) and float(m.get('seconds') or 0) > 0:
        from datetime import datetime, timedelta
        zoned = ts.endswith('Z') or '+' in ts[10:] or '-' in ts[10:] or source in NAIVE_UTC
        end = datetime.fromisoformat(canon(ts)) + timedelta(seconds=float(m['seconds']))
        return None, end.strftime('%Y-%m-%dT%H:%M:%S.%f') + ('Z' if zoned else '')
    return m.get('created') if source == 'calendar' else None, m.get('modified') or (ts_end if source in EDIT_END else None)


def changed(meta):
    """When a message was last edited, or unsent, as its record says (canon()); None when it wasn't, or there's no time for it."""
    if not meta or '"edited"' not in meta and '"unsent"' not in meta: return None
    try: m = json.loads(meta)
    except ValueError: return None
    when = (m.get('edited') or m.get('unsent')) if isinstance(m, dict) else None
    return canon(when) if isinstance(when, str) else None


def as_of(text, meta, cut):
    """A message's words as they were at `cut` (canon()): one edited since says what it said then, from the versions Messages
    keeps (meta.edits, oldest first: the first is what was sent), and nothing when they aren't there."""
    if (changed(meta) or '') < cut: return text
    versions = [e for e in json.loads(meta).get('edits') or [] if isinstance(e, dict) and isinstance(e.get('text'), str)]
    then = [e['text'] for i, e in enumerate(versions) if not i or (canon(e.get('at')) or cut) < cut]
    return then[-1] if then else ''


def known_from(ts, source, edited=None, created=None):
    """The time from which a single record may be shown. Its text is the text as last edited, so: its last edit when it
    has one, else its own time. A calendar event with a creation time is known from then (or its last edit), before it
    happens; without one, from its start. Where the export says less than the instant, the latest it could mean: a time
    with no zone from a source not known to write UTC is taken 14 hours later, a bare date (an all-day event) at the
    end of that day anywhere on earth. Never earlier than the truth as far as the corpus tells; for some records, later."""
    from datetime import datetime, timedelta
    base = created or ts
    if not canon(base): return None
    t = max(x for x in (canon(base), canon(edited)) if x)
    exact = lambda x: len(x) > 10 and (x.endswith('Z') or '+' in x[10:] or '-' in x[10:] or source in NAIVE_UTC)
    used = edited if edited and canon(edited) == t else base
    slack = 0 if exact(used) else 38 if len(used) == 10 else 14
    return (datetime.fromisoformat(t) + timedelta(hours=slack)).strftime('%Y-%m-%dT%H:%M:%S.%f') if slack else t


PHOTO_KEYS = ('Place', 'People', 'Scenes', 'Events', 'Albums', 'App', 'Text in image', 'Caption')


def photo_fields(text):
    """A photo record's fields: PHOTO_KEYS as the record names them, and `Kind` (Video, Selfies, Screenshots) from its first line.
    A piece that opens with no known name belongs to the field before it (a caption with a colon or a bar in it)."""
    f, last = {}, None
    for i, piece in enumerate(re.split(r'\n| \| ', text or '')):
        key, _, val = piece.partition(': ')
        if key in PHOTO_KEYS and val.strip():
            f[key] = val.strip(); last = key
        elif i == 0:
            kinds = [k.strip() for k in re.findall(r'[A-Za-z][A-Za-z ]*', piece) if k.strip() != 'Photo']
            if kinds: f['Kind'] = ', '.join(kinds)
        elif last and piece.strip():
            f[last] += ' | ' + piece.strip()
    return f


def photos_text(place, photos):
    """A day's photos at one place as one line (no place: the day's photos that carry none): how many; who is in them, the
    events, albums, apps and kinds, each with how many photos; the eight commonest scene words; every text read in an image and
    every caption. `photos`: each photo's fields (photo_fields), as a dict or as JSON (a bare string: its scenes, as older indexes kept)."""
    items = [p if isinstance(p, dict) else json.loads(p) if p.startswith('{') else {'Scenes': p} for p in photos]
    def tally(key, top=None, counts=True):
        count = collections.Counter(s.strip() for f in items for s in f.get(key, '').split(',') if s.strip())
        return ', '.join(f'{s} ({n})' if counts and n > 1 else s for s, n in count.most_common(top))
    def each(key):
        return ' / '.join(dict.fromkeys(f[key] for f in items if f.get(key)))
    out = [f"photos {'at ' + place if place else 'with no place'}, {len(items)} photo{'s' if len(items) > 1 else ''}"]
    for name, got in (('people', tally('People')), ('events', tally('Events')), ('albums', tally('Albums')), ('apps', tally('App')), ('kinds', tally('Kind')),
                      ('scenes', tally('Scenes', 8, False)), ('text in images', each('Text in image')), ('captions', each('Caption'))):
        if got: out.append(f'{name}: {got}')
    return '; '.join(out)


def searches_text(source, day, queries):
    """A day's activity in one source as one line: every search, page and video of the day once, in the order they came."""
    return f"{source.replace('_', ' ')} on {day}: " + ' | '.join(dict.fromkeys(q for q in queries if q))


def norm(text):
    return re.sub(r'\W+', ' ', (text or '').lower()).strip()[:400]


def people_senders(con):
    """Senders of received mail who are people: the user replied in a fifth of their threads, or in three or more."""
    threads = collections.defaultdict(set); replied = collections.defaultdict(set)
    me_threads = {t for (t,) in con.execute("select distinct thread from records where kind='email' and is_me in ('1','True')")}
    for author, thread in con.execute("select author, thread from records where kind='email' and is_me not in ('1','True') and author is not null"):
        threads[author].add(thread)
        if thread in me_threads:
            replied[author].add(thread)
    return {a for a, ts in threads.items() if len(replied[a]) >= 3 or len(replied[a]) / len(ts) >= 0.2}


CALL_LENGTH = re.compile(r',\s*[\d.]+\s*min\s*$')


def call_during(text, ts):
    """A call's line while it is going on: the same line without its length, which is not known until it ends
    ("outgoing facetime video call with Sam, 18.8 min" -> "outgoing facetime video call with Sam, still going (began 22:33 UTC)")."""
    return f"{CALL_LENGTH.sub('', (text or '').rstrip())}, still going (began {canon(ts)[11:16]} UTC)"


CATEGORIES = ('travel', 'purchases', 'bills', 'personal', 'updates', 'forums', 'social', 'promotions')  # a mail with several: the first of these it has
# (a receipt Gmail also put in Personal is a receipt: until 2026-11-16 Personal came first, and 154 such mails went on the plain shelf)


def category(source, meta):
    """Gmail's own sorting of a mail, from the labels its export carries ("Inbox,Category Updates,Category Travel" -> travel); None for
    anything else. A mail Gmail gave two categories takes the more specific one (a booking is Updates and Travel). A mail read from the Mail
    app (source `mail`) carries how it was sorted in its record (the collector's meta.category: the Mail app's, or Gmail's when the account
    is one): that, when it's one of the categories there are."""
    if source not in ('gmail', 'mail') or not meta: return None
    try: said = json.loads(meta)
    except ValueError: return None
    if not isinstance(said, dict): return None
    if source == 'mail':
        return said.get('category') if said.get('category') in CATEGORIES + tuple(MAIL_APP.values()) else None
    labels = said.get('labels') or ''
    # One string, as the connectors write it; a list, as the demo library wrote it until 2026-12-03 (its lookup file stopped there).
    names = [str(l) for l in labels] if isinstance(labels, list) else str(labels).split(',')
    have = {l.strip()[len('Category '):].lower() for l in names if l.strip().startswith('Category ')}
    return next((c for c in CATEGORIES if c in have), None)


MAIL_APP = {0: 'personal', 1: 'transactions', 2: 'updates', 3: 'promotions'}  # Apple Mail's Primary, Transactions, Updates, Promotions, as it numbers them


def mail_app_db():
    """The Mail app's own database on this Mac (its newest data folder), or None."""
    found = sorted(Path.home().glob('Library/Mail/V[0-9]*/MailData/Envelope Index'), key=lambda p: int(re.sub(r'\D', '', p.parts[-3]) or 0))
    return str(found[-1]) if found else None


def mail_app_categories(path):
    """Message-ID -> the category Apple's Mail app gave the message (it sorts every message of every account added to it, on the Mac, and
    keeps the result in its database beside the message files the mail connector reads). For mail whose own service has no categories:
    Outlook.com only splits an inbox into Focused and Other. {} when there is no such database, or it cannot be read."""
    if not path or not Path(path).exists(): return {}
    try:
        con = sqlite3.connect(f'file:{Path(path).resolve()}?mode=ro', uri=True, timeout=5)
        return {h.strip().strip('<>'): MAIL_APP[c] for h, c in con.execute('select message_id_header, model_category from message_global_data where message_id_header is not null') if c in MAIL_APP}
    except sqlite3.Error:
        return {}


def mail_shelf(mine, replied, cat):
    """Which shelf a mail goes on: yours and personal mail on the plain one; the rest by its category (see SHELVES); a mail with
    no category from someone you have written back to on the plain one, any other in updates."""
    if mine or cat == 'personal': return 'person'
    if cat in ('purchases', 'travel', 'bills', 'transactions'): return 'receipts'
    if cat == 'promotions': return 'promotions'
    if cat in ('updates', 'social', 'forums'): return 'updates'
    return 'person' if replied else 'updates'


def mine_text(text):
    """His own lines of a chat moment ("Ben: ..."), for mine:yes; '' when it has none."""
    return '\n'.join(l for l in (text or '').split('\n') if l.startswith('Ben: '))


def add_filter_table(db):
    """filt: for every doc, the columns a search filters on (shelf, source, kind, chat, its times, whether it holds a message of his),
    in a table of their own. A search joins the word index's matches to this small table, which stays in memory, and reads the wide
    docs table only for the results it shows; joined to docs itself, a common word meant tens of thousands of scattered reads.
    With it, mine: a word index over his own lines (mine_text) for mine:yes."""
    db.executescript("""drop table if exists filt;
        create table filt(id integer primary key, tier text, source text, kind text, thread text, ts text, ts_end text, mine integer);
        insert into filt select id, tier, source, kind, thread, ts, ts_end, text like '%Ben: %' from docs;
        drop table if exists mine;
        create virtual table mine using fts5(text, content='', tokenize='porter unicode61 remove_diacritics 2');""")
    # mine: a word index of his own lines only, so mine:yes matches words he wrote, not words anywhere in a moment he took part in
    db.executemany('insert into mine(rowid, text) values (?, ?)', ((i, mine_text(t)) for i, t in db.execute("select id, text from docs where text like '%Ben: %'").fetchall()))
    db.commit()


def build(a):
    t0 = time.time()
    src = sqlite3.connect(f'file:{Path(a.corpus).resolve()}?mode=ro', uri=True)
    out = Path(a.out); out.unlink(missing_ok=True)
    db = sqlite3.connect(out)
    db.executescript("""
        create table docs(id integer primary key, doc text unique, kind text, source text, tier text, ts text, ts_end text, who text,
                          thread text, thread_name text, text text, members text, n integer, parts text);
        create index docs_ts on docs(ts); create index docs_src_thread on docs(source, thread, ts);
        create virtual table fts using fts5(text, who, thread_name, content='docs', content_rowid='id', tokenize='porter unicode61 remove_diacritics 2');
    """)
    counts = collections.Counter(); seen = set()

    def add(doc, kind, source, tier, ts, ts_end, who, thread, thread_name, text, members, parts=None):
        """`ts`, `ts_end`: canon() times. A doc of several records (a chat moment, a day's photos or searches) carries `parts`,
        one [time, text] per member in order, so the library can show only the members from before a cutoff; it runs from
        its first member to its last. A single record has no parts: `ts` is its own time, `ts_end` when it may be shown."""
        key = hashlib.sha1(f'{source}:{norm(text)}:{(ts or "")[:10]}'.encode()).hexdigest()
        dkey = hashlib.sha1(f'{norm(text)}:{(ts or "")[:10]}'.encode()).hexdigest()  # across sources: the same note twice
        if dkey in seen or not (text or '').strip():
            counts['dropped as duplicate or empty'] += 1; return
        seen.add(dkey)
        db.execute('insert or ignore into docs(doc, kind, source, tier, ts, ts_end, who, thread, thread_name, text, members, n, parts) values (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                   (doc, kind, source, tier, ts, ts_end, who, thread, thread_name, text, json.dumps(members), len(members), json.dumps(parts) if parts else None))
        counts[f'{tier}:{kind}'] += 1

    # chats as moments
    rows = src.execute(f"select id, source, ts, author, is_me, thread, thread_name, text from records where kind='message' and source in ({','.join('?' * len(CHATS))}) and ts is not null and text is not null order by source, thread, ts", CHATS)
    cur = []
    def flush():
        if not cur: return
        lines = []
        for r in cur:
            name = 'Ben' if str(r[4]) in ('1', 'True') else (build_sft.label(r[3]) or 'someone')
            lines.append(f"{name}: {build_sft.one_line(build_sft.mask(build_sft.clean_text(r[7]))[0], WHOLE)}")
        where = build_sft.label(cur[0][6]) if build_sft.is_name(cur[0][6]) else 'a chat'
        times = [canon(r[2]) for r in cur]
        add(f"m:{cur[0][1]}:{cur[0][0]}", 'moment', cur[0][1], 'person', min(times), max(times), ', '.join(sorted({l.split(':')[0] for l in lines})),
            cur[0][5], where, '\n'.join(lines), [r[0] for r in cur], [[t, l] for t, l in zip(times, lines)])
    last = None
    for r in rows:
        if cur and (r[5] != last[5] or r[1] != last[1] or (when(r[2]) - when(last[2])).total_seconds() > GAP
                    or len(cur) >= MAX_MSGS or sum(len(x[7] or '') for x in cur) >= MAX_CHARS):
            flush(); cur = []
        cur.append(r); last = r
    flush()
    # mail
    people = people_senders(src); sorted_by_mail = mail_app_categories(getattr(a, 'mail', None))
    for rid, source, ts, author, is_me, thread, tname, title, text, meta in src.execute(f"select id, source, ts, author, is_me, thread, thread_name, title, text, meta from records where kind='email' and source in ({','.join('?' * len(MAIL))})", MAIL):
        mine = str(is_me) in ('1', 'True')
        tier = mail_shelf(mine, author in people, category(source, meta) or sorted_by_mail.get((rid or '').strip().strip('<>')))
        body = f"mail {'you sent' if mine else 'from ' + (build_sft.label(author) or 'someone')}: {build_sft.clean_text(title)} / {build_sft.one_line(build_sft.mask(build_sft.clean_text(text))[0], WHOLE)}"
        add(f"e:{source}:{rid}", 'email', source, tier, canon(ts), known_from(ts, source), 'Ben' if mine else (build_sft.label(author) or 'someone'), thread, build_sft.clean_text(title), body, [rid])
    # one each
    for source, tier in ONE_EACH.items():
        for rid, kind, ts, author, is_me, thread, tname, title, text, ts_end, meta in src.execute("select id, kind, ts, author, is_me, thread, thread_name, title, text, ts_end, meta from records where source=?", (source,)):
            title, text = build_sft.clean_text(title), build_sft.clean_text(text)
            created, edited = last_edit(source, ts_end, meta, ts)
            body = f"{source.replace('_', ' ')}: {title + ' / ' if title and not (text or '').startswith(title) else ''}{build_sft.one_line(build_sft.mask(text or '')[0], WHOLE)}"
            if source == 'calls' and edited:  # a connected call: shown from its start, with its length once it has ended (two parts, cut at the moment like a chat moment)
                start, end = known_from(ts, source), known_from(ts, source, edited)
                add(f"r:{source}:{rid}", kind or 'record', source, tier, canon(ts), end, build_sft.label(author) or '', thread, tname, body, [rid, rid],
                    [[start, call_during(body, ts)], [end, body]])
                continue
            add(f"r:{source}:{rid}", kind or 'record', source, tier, canon(ts), known_from(ts, source, edited, created), build_sft.label(author) or '', thread, tname, body, [rid])
    # photos: one doc per place per day, and one per day for those with no place
    groups = collections.defaultdict(list)
    for rid, source, ts, text in src.execute(f"select id, source, ts, text from records where source in ({','.join('?' * len(PHOTOS))}) and ts is not null", PHOTOS):
        f = photo_fields(text)
        groups[(ts[:10], f.pop('Place', ''))].append((rid, f, ts))
    for (day, place), items in groups.items():
        if not place and not any(f for _, f, _ in items):
            counts['photos with no place and nothing else on them'] += len(items); continue
        items.sort(key=lambda x: canon(x[2]) or '')
        times = [canon(t) for _, _, t in items]
        add(f"p:{day}:{hashlib.sha1(place.encode()).hexdigest()[:10]}", 'photos', 'photos', 'photos', min(times), max(times), 'Ben', None, place or None,
            photos_text(place, [f for _, f, _ in items]), [rid for rid, _, _ in items], [[t, json.dumps(f, ensure_ascii=False)] for t, (_, f, _) in zip(times, items)])
    # searches: one doc per day per source
    days = collections.defaultdict(list)
    for rid, source, ts, title, text in src.execute(f"select id, source, ts, title, text from records where source in ({','.join('?' * len(SEARCHES))}) and ts is not null", SEARCHES):
        days[(source, ts[:10])].append((rid, build_sft.clean_text(title or text or ''), ts))
    for (source, day), items in days.items():
        items.sort(key=lambda x: canon(x[2]) or '')
        times = [canon(t) for _, _, t in items]
        add(f"s:{source}:{day}", 'searches', source, 'web', min(times), max(times), 'Ben', None, None,
            searches_text(source, day, [q for _, q, _ in items]), [rid for rid, _, _ in items], [[t, q] for t, (_, q, _) in zip(times, items)])
    db.commit()
    db.execute("insert into fts(fts) values ('rebuild')"); db.commit()
    add_filter_table(db)
    db.execute('create table info(key text primary key, value text)'); db.execute("insert into info values ('shelves', 'person receipts updates promotions photos web')"); db.commit()
    counts['docs'] = db.execute('select count(*) from docs').fetchone()[0]
    counts['people senders'] = len(people)
    (out.with_suffix('.json')).write_text(json.dumps(dict(counts), indent=1))
    print(json.dumps(dict(counts), indent=1)); print(f'{time.time() - t0:.0f}s -> {out}')


def stats(a):
    db = sqlite3.connect(f'file:{Path(a.out).resolve()}?mode=ro', uri=True)
    for row in db.execute("select tier, kind, count(*), sum(n) from docs group by tier, kind order by 3 desc"):
        print(row)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('step', choices=('build', 'stats', 'filt'))
    p.add_argument('--corpus', default='corpus.nosync/corpus.db')
    p.add_argument('--out', default='corpus.nosync/training/harness/library.db')
    p.add_argument('--mail', default=mail_app_db(), help="the Mail app's database, for the category of mail whose service has none (default: this Mac's; 'none' to leave it out)")
    a = p.parse_args()
    if a.mail == 'none': a.mail = None
    def filt(a):  # add the filter table to an index built before 2026-11-16
        db = sqlite3.connect(a.out); add_filter_table(db); print(db.execute('select count(*) from filt').fetchone()[0], 'docs in filt')
    {'build': build, 'stats': stats, 'filt': filt}[a.step](a)
