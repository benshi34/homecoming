"""The library as a table a model can query itself: every record known before a moment, and nothing else.

    build(corpus, out)                 once: each record's own time and the time it is known from, in one fixed form
    v = View(corpus, known, cutoff)    one moment's library
    v.sql('select ...')                the model's own SELECT, on the table `records` only    -> the ~ lines it sees
                                       (`text MATCH 'words'` in it is answered by the full-text index: see View.matches)
    v.find('words source:gmail')       full-text search, filtered to the moment by this code  -> the ~ lines it sees

`records` is a view: the rows of the sources index.py covers whose known-from time (index.known_from: a note from its
last edit, a calendar event from when it was made, a time with no zone 14 hours later; a record with no time never) is
before the cutoff. The model's SQL can read that view and nothing else: an authorizer refuses the base table, the
full-text index (it covers all time; even a count from it would say something about later) and every statement that
is not a SELECT. A query is stopped after `seconds`. Text in results is masked like the transcripts.

Speed (2026-11-14): `ts` and `source` are real columns of the known-times file, indexed, so a date range or a source is
looked up, not computed for every row; and a word is looked up in the full-text index (`text MATCH`), not scanned for
(`text LIKE '%word%'` reads every row's text: three quarters of one model's statements, and most of its timeouts).
"""
import json, re, secrets, sqlite3, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent / 'training'))
import build_sft  # noqa: E402
import index  # noqa: E402

MULTI = index.CHATS + index.PHOTOS + index.SEARCHES          # known from their own time: a message, a photo, a web search
SOURCES = MULTI + index.MAIL + tuple(index.ONE_EACH)
# What a library made only on a Mac and an iPhone holds: the apps Homecoming reads on the Mac and an iPhone backup, with no
# service's download (desktop/src/shared/catalog.ts, groups 'mac' and 'iphone'). The study runs on these alone; test_sqlview
# checks this list against the catalog.
MAC_IPHONE = ('imessage', 'mail', 'apple_notes', 'calendar', 'reminders', 'calls', 'browser_history', 'photos', 'shared_photos',
              'documents', 'git_commits', 'notion', 'contacts', 'iphone_contacts', 'health')


def local_sources(extra=()):
    """The lookups' sources a Mac-and-iPhone library has (every phone_* source comes from the iPhone backup), plus `extra`:
    an export that stands in for an app's own data (a mailbox the Mail app also holds)."""
    return tuple(s for s in SOURCES if s in MAC_IPHONE or s.startswith('phone_') or s in extra)


COLS = ('id', 'source', 'kind', 'category', 'ts', 'author', 'is_me', 'thread', 'thread_name', 'participants', 'title', 'text')
FILTER = re.compile(r'\bsource:(\S+)')
WORD = re.compile(r"[\w']+")
MATCHES = re.compile(r"(?is)'(?:[^']|'')*'|\b((?:\w+\s*\.\s*)?)(text|title|author|thread_name|participants)\s+match\s+('(?:[^']|'')*')")  # a string literal (left alone), or [alias.]<column> MATCH '<words>'
RANK = re.compile(r"(?is)'(?:[^']|'')*'|\brank\b(?!\s*\()")  # a string literal (left alone), or the word rank where it is not the window function rank()
BULK = ('promotions', 'updates', 'social', 'forums')  # mail sorted as marketing or notices: nine tenths of the mail's text, one mail in twenty-five personal
AGGREGATE = re.compile(r'(?i)\b(?:count|sum|avg|min|max|total|group_concat|json_group_array|json_group_object)\s*\(')
NOT_PLAIN = re.compile(r'(?i)\b(?:distinct|group\s+by|having|union|intersect|except|join|window|over)\b')  # a statement whose rows are not rows of the view
OTHER = re.compile(r'(?i)\b(?:main|temp|k)\s*\.|\b(?:fts\w*|known|sqlite_\w+|pragma_\w+)\b')  # a schema prefix, or any table but `records`: a bare count(*) on one would pass the authorizer


# What a model is told (sql_agent.py for decision moments, sql_recall.py for fact questions): the chat's format, then nothing, or the table.
CHAT = """You are {name}. Below is one of your text conversations, up to now.
- The other people's messages come in turns, each line with the time it was sent and who sent it; extra lines of a message are indented. Your own earlier texts are the turns in between.
- The first turn begins with the chat's name, the app and your time zone. Times are your local time; a place after a time means you were in that place's time zone then.
- The last line of each turn, "Now:", is the current time. A turn with only "Now:" means nothing new happened before you wrote again.
- [photo], [sticker] and other tags in brackets stand for things not shown as text.
"""
NONE = CHAT + "Your next turn is the text you send in this chat: only the message, as you'd type it.\n"
SQL = CHAT + """Your library is everything you've written and kept up to now, as one table you can query. Nothing in it is from after this moment. To look something up, write lines of their own, up to 3 at a time:
SQL: <one SELECT statement>    runs on the table `records` (SQLite, read-only)
FIND: <words>                  full-text search: the rows containing all the words, newest first; add source:<name> to narrow. Every row shows its thread: a statement with thread = '<that thread>' and a range of ts reads the messages around it

Table `records`, one row per item:
  id            the row's id
  source        where it came from (listed below)
  kind          message, email, note, document, event, reminder, call, transaction, photo, search, contact, ...
  category      for mail, how it was sorted: personal, updates or promotions; gmail also has social, purchases, travel, bills and forums, and hotmail and mail have transactions (receipts, payments, bank notices). Empty ('') for everything that is not mail, and for the few mails with no category. Promotions are most of the mail's text.
  ts            when, in UTC, as 'YYYY-MM-DD HH:MM:SS'. It is now {now_utc} UTC; where you are now, local time is UTC{offset}.
                Calendar events are listed under the day they happen, so some are after now; add ts <= '{now_utc}' to see only what has happened.
  author        who wrote or sent it
  is_me         1 if you wrote or sent it, else 0
  thread        the conversation it belongs to: a chat's id, a mail thread's id
  thread_name   the chat's name, or the mail's subject
  participants  the other people in it
  title         a subject, title or file name, when there is one
  text          the content. To search by word write: text MATCH 'words' (rows with all the words in the text or title; 'a OR b' for either, '"a b"' for a phrase). It is far faster than LIKE, and works the same on author, thread_name, participants and title. With a MATCH, ORDER BY rank lists the best matches first.
Sources: imessage, instagram, messenger, google_chat, discord, phone_whatsapp, phone_wechat (chats); gmail, hotmail, mail (mail); apple_notes, phone_notes, notion, notion_export, google_keep (notes); documents; calendar, google_calendar, phone_calendarall (events); reminders; calls; phone_venmo, phone_splitwise (payments); photos, shared_photos (photos: yours, and shared albums); google_activity, browser_history, phone_safarihistory, phone_safariwebsearch (web activity: searches, pages visited, videos watched); phone_uberclient, phone_united_airlines, phone_airbnb, phone_amazonshopping (rides, flights, stays, orders); phone_netflix (what you watched); x, tiktok, linkedin, git_commits, phone_googledocs, contacts, iphone_contacts.
{this_chat}
Results come back as lines starting with ~, one row a line, at most {rows} rows. Short values come whole, and the long ones share what is left of {budget:,} characters a result: the fewer rows you ask for, the more of each you get. With many long values in a result, each is cut at about {chars} characters. Marketing and notification mail (category promotions, updates, social or forums) is always cut there. A value that was cut ends with how much of it is shown, as "… (2,000 of 9,500 characters shown)": substr(text, 2001) returns it from there on. An error comes back as a line starting with "~ error". You can look things up {steps} times at most.
Your next turn that has no SQL or FIND line is the text you send in this chat: only the message, as you'd type it.
"""
TOOL = re.compile(r'(?s)(SQL|FIND):[ \t]*(.*?)(?=(?:SQL|FIND):|\Z)')  # a call runs to the next call: a statement may take several lines
# A call may start anywhere, as SEARCH may (agent.TOOL_RE): Inkling runs calls together ("... LIMIT 10FIND: Kelly"). Until 2026-11-16 only at a line's start.



KEPT = ('ts', 'source', 'kind', 'is_me', 'thread', 'thread_name', 'id', 'category')  # the columns a model filters on by value or range, kept in the known-times file
# Records whose text is newer than their date: a LinkedIn connection is dated the day you connected but names the job the
# person had when the data was exported, and a position or school is dated its start but carries its end. They are known
# from the export (the newest record of their source), never before: a past "you" in Text Yourself read people's later jobs.
SNAPSHOTS = {'linkedin': ('contact', 'position', 'education', 'honor')}
KNOWN_RULES = 3  # raised whenever who is known from when changes, so a lookup file made under older rules is rebuilt
INDEXES = ('ts', 'source, ts', 'thread, ts', 'thread_name, ts', 'id', 'category, ts', 'ended')
CATEGORIES, MAIL_APP = index.CATEGORIES, index.MAIL_APP  # a mail's category: index.category (Gmail's), index.mail_app_categories (the Mail app's)
category, mail_app_db, mail_app_categories = index.category, index.mail_app_db, index.mail_app_categories


def only(text, present):
    """The prompt's "Sources:" line with only the sources in `present`: a library holds what its owner collected, and a
    source it has none of is a lookup that comes back empty. A group left with no source goes with its description."""
    def line(m):
        groups = []
        for group in m.group(1).rstrip('.').split('; '):
            names, _, about = group.partition(' (')
            kept = [n for n in names.split(', ') if n in present]
            if kept: groups.append(', '.join(kept) + (' (' + about if about else ''))
        return 'Sources: ' + ('; '.join(groups) if groups else 'none yet') + '.'
    return re.sub(r'(?m)^Sources: (.*)$', line, text, count=1)


def system(name, at, zones, src, thread, rows, chars, steps, budget=12000, *, identify_chat=True, present=None):
    """The SQL arm's system prompt for one moment: `at` the cut (the reply's time), `zones` a build_sft.Zones for the offset
    where the person is then, (src, thread) the moment's own chat. `present`: the sources this library has, when the prompt
    should list only those (only()); None lists them all, as every evaluation run has."""
    from datetime import datetime, timezone
    t = datetime.fromisoformat(index.canon(at)).replace(tzinfo=timezone.utc)
    mins = int(zones.zone(t).utcoffset(t).total_seconds() // 60)
    offset = f"{'+' if mins >= 0 else '-'}{abs(mins) // 60:02d}:{abs(mins) % 60:02d}"
    this_chat = f"This chat is source '{src}', thread '{thread}'.\n" if identify_chat else ''
    text = SQL.format(name=name, now_utc=t.strftime('%Y-%m-%d %H:%M'), offset=offset, this_chat=this_chat, rows=rows, chars=chars, steps=steps, budget=budget)
    return text if present is None else only(text, set(present))


def build(corpus, out, mail=None):
    """known(rowid, at, known_from, and KEPT) for every record of the covered sources that has a time: `ts` is `at` as the model sees it
    ('YYYY-MM-DD HH:MM:SS', UTC), `is_me` 1 or 0. The columns a model filters on by value or range are kept here, narrow and indexed (the
    records table's own times are in several forms, and it has no index on a chat's name or an id alone), with a mail's `category`: Gmail's own
    (category(), which also reads the one a mail from the Mail app carries in its record), or for a mail with none the Mail app's, from its
    database at `mail` (mail_app_categories()); the wide ones (text, title, author,
    participants) stay in the records table, read only for the rows that pass, and are searched by word with MATCH."""
    sorted_by_mail = mail_app_categories(mail)
    src = sqlite3.connect(f'file:{Path(corpus).resolve()}?mode=ro', uri=True)
    out = Path(out); out.unlink(missing_ok=True)
    db = sqlite3.connect(out)
    db.execute(f"create table known(rowid integer primary key, at text, known_from text, {', '.join(c + (' integer' if c == 'is_me' else ' text') for c in KEPT)}, "
               "ended text, during text)")  # a connected call: when it ended, and its line until then (index.call_during); a message: when it was last edited
    exported = {}  # a snapshot source's export: its newest record
    for snap in SNAPSHOTS:
        times = [t for t in (index.canon(x) for (x,) in src.execute('select ts from records where source = ?', (snap,))) if t]
        if times: exported[snap] = max(times)
    n = 0
    for rowid, source, ts, ts_end, meta, kind, is_me, thread, tname, rid in src.execute(
            f"select rowid, source, ts, ts_end, meta, kind, is_me, thread, thread_name, id from records where source in ({','.join('?' * len(SOURCES))})", SOURCES):
        at = index.canon(ts)
        if not at: continue
        ended = during = None
        if source in MULTI: known, ended = at, index.changed(meta) if kind == 'message' else None  # (its words before that: View, index.as_of)
        else:
            created, edited = index.last_edit(source, ts_end, meta, ts)
            known = index.known_from(ts, source, edited, created)
            if source == 'calls' and edited:  # shown from its start; its length only once it has ended
                ended, known = known, index.known_from(ts, source)
                during = index.call_during(src.execute('select text from records where rowid = ?', (rowid,)).fetchone()[0], ts)
        if kind in SNAPSHOTS.get(source, ()) and source in exported:
            known = max(known or at, exported[source])
        db.execute('insert into known values (?,?,?,?,?,?,?,?,?,?,?,?,?)', (rowid, at, known, at[:19].replace('T', ' '), source, kind, 1 if str(is_me) in ('1', 'True') else 0, thread, tname, rid,
                    category(source, meta) or (sorted_by_mail.get((rid or '').strip().strip('<>')) if source in index.MAIL else None) or '', ended, during)); n += 1  # '' not null: category != 'x' keeps the rest
    for cols in INDEXES: db.execute(f"create index known_{cols.replace(', ', '_')} on known({cols})")
    db.execute('analyze')
    db.commit(); db.close()
    return n


def fts_words(words):
    """A MATCH string FTS5 rejects, written the way it was meant: a word with punctuation in it (lu.ma, fine-tuning) becomes a phrase
    ("lu.ma": lu then ma), and AND is written out between terms, which FTS5 leaves implicit only between plain words, not next to
    brackets. Used only when the string as written fails, so a string that works is never changed."""
    out = []
    for tok in re.findall(r'"(?:[^"]|"")*"|[()]|[^\s()"]+', words):
        operand = tok not in ('(', ')', 'AND', 'OR', 'NOT')
        if operand and not tok.startswith('"') and not re.fullmatch(r'(?:[A-Za-z0-9_]|[^\x00-\x7f])+\*?', tok):
            star = tok.endswith('*') and len(tok) > 1; base = tok[:-1] if star else tok
            tok = '"' + base.replace('"', '""') + '"' + ('*' if star else '')
        if out and (operand or tok == '(') and out[-1] not in ('(', 'AND', 'OR', 'NOT'): out.append('AND')
        out.append(tok)
    return ' '.join(out)


def level(lengths, budget, floor):
    """Where a result's long values are cut so that its values fill `budget` characters: the greatest length at which every value
    at or under it comes whole and the rest are cut to it. Never under `floor`."""
    lengths = sorted(lengths); left = budget
    for i, n in enumerate(lengths):
        share = left // (len(lengths) - i)  # what each value not yet placed may take
        if n > share: return max(share, floor)
        left -= n
    return max(lengths[-1] if lengths else 0, floor)


class View:
    def __init__(self, corpus, known, cutoff, rows=40, chars=300, seconds=5.0, name='Ben', many=10000, budget=12000, only=None):
        self.rows, self.chars, self.seconds, self.name, self.many, self.budget = rows, chars, seconds, name, many, budget
        self.only = tuple(only) if only else None  # a library of these sources alone (local_sources()), as a Mac-and-iPhone library would be
        if self.only and not all(re.fullmatch(r'[a-z_0-9]+', x) for x in self.only): raise ValueError(f'bad source names: {self.only}')
        keep = (" and {t}.source in (" + ','.join(f"'{x}'" for x in self.only) + ")") if self.only else ''
        self.cut = index.canon(cutoff)
        if not self.cut: raise ValueError(f'no cutoff: {cutoff!r}')
        self.con = sqlite3.connect(f'file:{Path(corpus).resolve()}?mode=ro', uri=True, check_same_thread=False)
        self.con.execute('attach ? as k', (f'file:{Path(known).resolve()}?mode=ro',))
        cols = {r[1] for r in self.con.execute('pragma k.table_info(known)')}
        fast = self.fast = 'category' in cols  # a known-times file from before 2026-11-14 has only the times
        self.ongoing = {}  # rowid -> its line, for the calls going on at the cutoff and the messages edited since: it stands in for the record's text, whose length, or new words, are not known yet
        if 'ended' in cols:
            self.ongoing = {i: index.as_of(text, meta, self.cut) if during is None else during for i, during, text, meta in self.con.execute(
                'select k.rowid, k.during, r.text, r.meta from k.known k cross join main.records r on r.rowid = k.rowid where k.ended >= ? and k.known_from < ?', (self.cut, self.cut))}
        self.con.execute("create temp table ongoing(id integer primary key, during text)")
        self.con.executemany('insert into temp.ongoing values (?, ?)', self.ongoing.items())
        self.con.execute("create virtual table temp.ongoing_fts using fts5(text, tokenize='porter unicode61 remove_diacritics 2')")
        self.con.executemany('insert into temp.ongoing_fts(rowid, text) values (?, ?)', self.ongoing.items())
        # the cutoff is ours (26 characters of digits and punctuation from canon()), written into the view because a view takes no parameter
        if fast:  # CROSS JOIN fixes the order: rows are found in the narrow table, by its indexes, and the wide one is read only for those that pass
            self.con.execute(f"""create temp view records as
                select k.rowid as _row, k.id as id, k.source as source, k.kind as kind, k.category as category, k.ts as ts, case when k.is_me then 'me' else r.author end as author, k.is_me as is_me,
                       k.thread as thread, k.thread_name as thread_name, r.participants as participants, r.title as title,
                       {"case when k.ended >= '" + self.cut + "' then (select during from temp.ongoing where id = k.rowid) else r.text end" if 'ended' in cols else 'r.text'} as text
                from k.known k cross join main.records r on r.rowid = k.rowid where k.known_from < '{self.cut}'{keep.format(t='k')}""")
        else:
            self.con.execute(f"""create temp view records as
                select r.rowid as _row, r.id as id, r.source as source, r.kind as kind, '' as category, replace(substr(k.at, 1, 19), 'T', ' ') as ts,
                       case when r.is_me in ('1', 'True') then 'me' else r.author end as author,
                       case when r.is_me in ('1', 'True') then 1 else 0 end as is_me,
                       r.thread as thread, r.thread_name as thread_name, r.participants as participants, r.title as title, r.text as text
                from main.records r join k.known k on k.rowid = r.rowid where k.known_from < '{self.cut}'{keep.format(t='r')}""")
        self.calls = []; self.scratch = set()  # the scratch tables of the statement running now
        self.guard(True)

    def guard(self, on):
        """With the guard on, only a SELECT over the `records` view runs: reads of any table are allowed only from inside that view."""
        def allow(action, a1, a2, db, inside):
            if action == sqlite3.SQLITE_SELECT: return sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_FUNCTION: return sqlite3.SQLITE_DENY if (a2 or '').lower() in ('load_extension', 'fts5', 'snippet', 'highlight', 'bm25') else sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_READ:  # a column is read only from inside the view; count(*) over the view reads no column, and arrives as a bare table read
                return sqlite3.SQLITE_OK if inside == 'records' or (a1 == 'records' and db == 'temp') or (not a2 and a1 in ('records', 'known')) or (db == 'temp' and a1 in self.scratch) else sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_DENY
        self.con.set_authorizer(allow if on else None)

    def shown(self, s):
        """A value as the model sees it: cleaned, credentials masked, on one line."""
        return build_sft.mask(build_sft.clean_text(s))[0].replace('\n', ' / ')

    def fit(self, values, used=0, low=()):
        """The values of one result as shown, in order. Short values come whole and the long ones share what is left of `budget`
        characters, all cut at one length (level()): one long mail among short rows comes whole, forty long mails come cut. No value
        is cut shorter than `chars`, so a result of many long values runs past the budget, as every result did while each value was
        cut at `chars` whatever else the result held (until 2026-11-17: 99% of the mail a run was shown came cut, 3% of the chat
        messages). Lengths are counted in the record's own characters and a cut falls on a space when one is near, so the count a
        cut value ends with is where substr() reads on from. `used`: characters of the result shown as they are (FIND's time, source, id).
        `low`: the places of values that take no part in the sharing and are cut at `chars` (bulk()): with the budget shared by all,
        nine marketing mails among fifteen rows took nine tenths of a result (2026-11-17)."""
        raw = ['' if v is None else str(v) for v in values]; low = set(low)
        share = level([min(len(s), self.chars) if i in low else len(s) for i, s in enumerate(raw)], self.budget - used, self.chars)
        out = []
        for i, s in enumerate(raw):
            cut = self.chars if i in low else share
            if len(s) <= cut:
                out.append(self.shown(s)); continue
            end = max(s.rfind(' ', max(0, cut - 40), cut), s.rfind('\n', max(0, cut - 40), cut))
            end = end if end > 0 else cut
            out.append(f'{self.shown(s[:end])}… ({end:,} of {len(s):,} characters shown)')
        return out

    def matches(self, statement):
        """The statement with each `<column> MATCH '<words>'` answered ahead of it: the full-text index lists the rows with the words in that
        column (`text`: the text or the title) into a scratch table, and the clause becomes a test of the view's row being in it. The model's
        SQL still never reads the index, which covers all time: a scratch table is tested only against rows of the view, and its name is drawn
        after the statement was written, so no statement can name it.

        A statement that says `rank` (ORDER BY rank) gets the best matches first: each scratch table then also keeps the index's score
        for its rows (bm25: lower is better, as `rank` is in SQLite's own full-text tables), and `rank` becomes the sum of those scores
        for the view's row. Until 2026-11-17 a word search came back only in the order the statement could name, newest first in
        practice. The score rests on word counts over all time, as the search index's does."""
        bare = re.sub(r"'(?:[^']|'')*'", "''", statement)
        ranked = bool(re.search(r'(?i)\brank\b(?!\s*\()', re.sub(r'(?i)\bas\s+rank\b', '', bare)))
        tables = []

        def swap(m):
            if m.group(3) is None: return m.group(0)
            name = f'_m{secrets.token_hex(8)}'; self.scratch.add(name); tables.append(name)
            self.con.execute(f'create temp table {name}(_r integer primary key, _s real)')
            cols = 'title text' if m.group(2).lower() == 'text' else m.group(2).lower()
            words = m.group(3)[1:-1].replace("''", "'")
            put = f"insert into temp.{name} select rowid, {'bm25(fts)' if ranked else 'null'} from main.fts where fts match ?"
            try:
                n = self.con.execute(put, ('{' + cols + '} : (' + words + ')',)).rowcount
            except sqlite3.OperationalError:  # words the full-text engine rejects (lu.ma, fine-tuning, two bracketed groups side by side): read as meant
                words = fts_words(words)
                n = self.con.execute(put, ('{' + cols + '} : (' + words + ')',)).rowcount
            if self.ongoing and 'text' in cols:  # a call going on is matched on its line so far, not on the length it will have; a message edited since, on what it said
                self.con.execute(f'delete from temp.{name} where _r in (select id from temp.ongoing)')
                self.con.execute(f'insert or ignore into temp.{name}(_r) select rowid from temp.ongoing_fts where ongoing_fts match ?', (words,))
            # Words in few rows are the way in: those rows are fetched and the rest of the statement tested on them (the planner is told how many).
            # Words in many rows are only a test (the +) on rows found by the statement's other terms or read in its ORDER BY: fetching 100,000
            # rows to sort them for the newest 40 took seconds, where reading from the newest back takes milliseconds.
            if n < self.many: self.con.execute(f'analyze temp.{name}')
            return f"{'' if n < self.many else '+'}{m.group(1)}_row in (select _r from temp.{name})"

        def score(m):  # the view's row is the only _row in reach of these: the scratch tables name theirs _r
            if m.group(0).startswith("'") or not tables or re.search(r'(?i)\bas\s*$', out[:m.start()]): return m.group(0)
            return '(' + ' + '.join(f'coalesce((select _s from temp.{t} where _r = _row), 0)' for t in tables) + ')'
        self.guard(False)
        try:
            out = MATCHES.sub(swap, statement)
            return RANK.sub(score, out) if ranked else out
        finally: self.guard(True)

    @staticmethod
    def rowed(stmt, bare):
        """A plain SELECT from `records` with the view's row number added to what it selects, so that which records came back is
        known (bulk()); None for any other statement (DISTINCT, an aggregate, grouping, a join, a compound, a nested FROM, a WITH),
        whose rows are not rows of the view. `bare`: the statement as the model wrote it, without its string literals."""
        if not re.match(r'(?is)^\s*select\b', bare) or NOT_PLAIN.search(bare): return None
        depth, quote, i = 0, None, 0
        word = lambda c: c.isalnum() or c == '_'
        while i < len(stmt):
            c = stmt[i]
            if quote:
                if c == quote:
                    if quote == "'" and stmt[i + 1:i + 2] == "'": i += 1  # '' inside a string
                    else: quote = None
            elif c in '\'"`': quote = c
            elif c == '(': depth += 1
            elif c == ')': depth -= 1
            elif depth == 0 and stmt[i:i + 4].lower() == 'from' and not (i and word(stmt[i - 1])) and not word(stmt[i + 4:i + 5] or ' '):
                if AGGREGATE.search(stmt[:i]) or not re.match(r'(?i)\s+records\b', stmt[i + 4:]): return None
                return stmt[:i].rstrip() + ', _row as _row_ ' + stmt[i:]
            i += 1
        return None

    def bulk(self, rows):
        """Which of these rows of the view (their row numbers, in the order shown) are marketing or notification mail: the places in
        the list. Their values stay cut at `chars` (fit())."""
        ids = sorted({r for r in rows if isinstance(r, int)})
        if not self.fast or not ids: return set()
        self.guard(False)
        try:
            hit = {r for (r,) in self.con.execute(f"select rowid from k.known where kind = 'email' and category in ({','.join('?' * len(BULK))}) "
                                                 f"and rowid in ({','.join('?' * len(ids))})", [*BULK, *ids])}
        finally: self.guard(True)
        return {j for j, r in enumerate(rows) if r in hit}

    def sql(self, statement):
        """The model's SELECT, run on `records` only. Returns the ~ lines."""
        statement = statement.strip().rstrip(';').strip()
        statement = re.sub(r'^<one SELECT statement>\s*', '', statement)  # the prompt's placeholder, copied in front of a statement
        if statement.startswith('<') and statement.endswith('>'): statement = statement[1:-1].strip().rstrip(';').strip()  # in its brackets: no statement starts with <
        call = {'tool': 'SQL', 'arg': statement, 'rows': 0}; self.calls.append(call); t0 = time.time()
        bare = re.sub(r"'(?:[^']|'')*'", "''", statement)  # the statement without its string literals (a chat's id has semicolons in it)
        if not re.match(r'(?is)^\s*(select|with)\b', statement) or ';' in bare:
            call['error'] = 'not one SELECT'; return '~ error: write one SELECT statement'
        if OTHER.search(re.sub(r'["`\[\]]', '', bare)):  # names outside string literals: only `records` exists for the model
            call['error'] = 'names another table'; return '~ error: only the table `records` can be read'
        self.con.set_progress_handler(lambda: 1 if time.time() - t0 > self.seconds else 0, 20000)
        cur = None
        try:
            stmt = self.matches(statement); rowed = self.rowed(stmt, bare)
            try:
                cur = self.con.execute(rowed or stmt); got = cur.fetchmany(self.rows + 1)
            except sqlite3.Error as e:  # with our column the statement does not run: as it was written, then
                if not rowed or 'interrupted' in str(e): raise
                if cur is not None: cur.close()
                cur = self.con.execute(stmt); got = cur.fetchmany(self.rows + 1)
            names = ['rank' if d[0].startswith('(coalesce((select _s from temp._m') else d[0] for d in cur.description]  # rank, selected: under its own name, not what it was rewritten to
        except sqlite3.Error as e:
            msg = str(e)
            if 'interrupted' in msg and re.search(r'(?i)\brank\b(?!\s*\()', bare): msg = f"the query ran over {self.seconds:g} seconds: ORDER BY rank scores every row that has the words; use rarer words, or narrow it by source, thread or ts"
            elif 'interrupted' in msg: msg = f"the query ran over {self.seconds:g} seconds; narrow it by source, thread or ts, and search words with text MATCH 'words', not LIKE"
            elif 'not authorized' in msg or 'prohibited' in msg: msg = 'only the table `records` can be read'
            elif 'fts5' in msg: msg = 'MATCH: ' + msg
            elif 'MATCH' in msg: msg = "MATCH is written: text MATCH 'words' (or author, thread_name, participants, title)"
            elif 'no such column: rank' in msg: msg = "rank is the score of a MATCH: use it in a statement that has one (text MATCH 'words' ... ORDER BY rank)"
            call['error'] = msg[:200]; return f'~ error: {msg[:200]}'
        finally:
            self.con.set_progress_handler(None, 0); call['secs'] = round(time.time() - t0, 2)
            if cur is not None: cur.close()  # a statement with rows left to give still holds its scratch tables
            self.guard(False); [self.con.execute(f'drop table if exists temp.{name}') for name in self.scratch]; self.scratch.clear(); self.guard(True)
        ours = [i for i, n in enumerate(names) if n in ('_row', '_row_')]  # the view's row number is ours, for MATCH and bulk(): not shown (select * would list it)
        low = self.bulk([row[ours[-1]] for row in got[:self.rows]]) if ours else set()
        keep = [i for i in range(len(names)) if i not in ours]
        names = [names[i] for i in keep]; got = [[row[i] for i in keep] for row in got]
        call['rows'] = min(len(got), self.rows)
        if 'id' in names: call['returned'] = [row[names.index('id')] for row in got[:self.rows]]  # the records shown, when the statement asked for their ids
        call['shown'] = [str(v)[:60] for row in got[:self.rows] for n, v in zip(names, row) if n == 'text' and v]
        if not got: return '~ no rows'
        shown = iter(self.fit([v for row in got[:self.rows] for v in row], low={j * len(names) + c for j in low for c in range(len(names))}))
        lines = ['~ ' + ' | '.join(f'{n}={next(shown)}' for n in names) for _ in got[:self.rows]]
        if len(got) > self.rows: lines.append(f'~ (more rows than {self.rows}: add LIMIT/OFFSET or narrow the query)')
        return '\n'.join(lines)

    def find(self, text):
        """Full-text search over the same rows, newest first: the corpus's index finds the words, and only rows in the view come back."""
        source = None
        for m in FILTER.finditer(text): source = m.group(1)
        words = [w for w in WORD.findall(FILTER.sub(' ', text).lower()) if len(w) > 1]
        call = {'tool': 'FIND', 'arg': text, 'rows': 0}; self.calls.append(call); t0 = time.time()
        if not words: return '~ no rows'
        allowed = [x for x in SOURCES if not self.only or x in self.only]
        if source and source not in allowed: return f'~ find "{text}": no rows'
        where = 'k.known_from < ?' + (' and r.source = ?' if source else f" and r.source in ({','.join('?' * len(allowed))})")
        args = [' AND '.join(f'"{w}"' for w in words), self.cut] + ([source] if source else allowed)
        self.guard(False)  # this query is ours: it reads the full-text index, and keeps only rows known before the cutoff
        self.con.set_progress_handler(lambda: 1 if time.time() - t0 > self.seconds else 0, 20000)
        try:
            pick = f"""select r.id, r.source, replace(substr(k.at, 1, 19), 'T', ' '), case when r.is_me in ('1','True') then 'me' else r.author end, r.thread_name,
                {{text}}, k.at, r.thread, k.rowid from main.records r join k.known k on k.rowid = r.rowid"""
            got = self.con.execute(pick.format(text="coalesce(nullif(r.text, ''), r.title)") + f" join main.fts f on f.rowid = r.rowid where f.fts match ? and {where}"
                                   " and r.rowid not in (select id from temp.ongoing) order by k.at desc limit ?", args + [self.rows + 1]).fetchall()
            if self.ongoing:  # a call going on, a message edited since: matched on its line so far, which is what is shown
                got = sorted(got + self.con.execute(pick.format(text='o.during') + f" join temp.ongoing o on o.id = r.rowid join temp.ongoing_fts f on f.rowid = r.rowid "
                                                    f"where f.ongoing_fts match ? and {where}", args).fetchall(), key=lambda g: g[6], reverse=True)[:self.rows + 1]
            got = [(*g[:6], g[7], g[8]) for g in got]
        except sqlite3.Error as e:
            call['error'] = str(e)[:200]
            return '~ error: the search ran too long; use fewer or rarer words, or add source:<name>' if 'interrupted' in str(e) else f'~ error: {str(e)[:200]}'
        finally:
            self.con.set_progress_handler(None, 0); self.guard(True); call['secs'] = round(time.time() - t0, 2)
        call['rows'] = min(len(got), self.rows); call['returned'] = [g[0] for g in got[:self.rows]]
        if not got: return f'~ find "{text}": no rows'
        rows = got[:self.rows]  # the time, source, thread and id are shown as they are (a thread's id is for a statement to name); the three values that can be long share the rest
        low = self.bulk([g[7] for g in rows])
        shown = iter(self.fit([v for i, s, ts, a, tn, t, th, _ in rows for v in (tn, a, t)], used=sum(len(str(x or '')) for i, s, ts, a, tn, t, th, _ in rows for x in (ts, s, i, th)),
                              low={j * 3 + c for j in low for c in range(3)}))
        lines = [f"~ ts={ts} | source={s} | thread={th or ''} | thread_name={next(shown)} | author={next(shown)} | id={i} | text={next(shown)}" for i, s, ts, a, tn, t, th, _ in rows]
        if len(got) > self.rows: lines.append(f'~ (more rows than {self.rows}: add words or source:<name>)')
        return '\n'.join(lines)


if __name__ == '__main__':
    import argparse
    p = argparse.ArgumentParser(); p.add_argument('step', choices=('build',))
    p.add_argument('--corpus', default='corpus.nosync/corpus.db'); p.add_argument('--out', default='corpus.nosync/training/harness/known.db')
    p.add_argument('--mail', default=mail_app_db(), help="the Mail app's database, for the category of mail whose service has none (default: this Mac's; 'none' to leave it out)")
    a = p.parse_args(); t0 = time.time()
    print(f"{build(a.corpus, a.out, None if a.mail in (None, 'none') else a.mail):,} records with a time -> {a.out} ({time.time() - t0:.0f}s)")
