"""Downloads a mapping can't read, because they aren't a table of things: chess games (.pgn), Kindle's My Clippings.txt, podcast
and feed subscriptions (.opml), a workout spread over a row a set (Strong), and Google Takeout's Fit, Play Store and old Hangouts; and
a Netflix profile's viewing, which its account's download can have too.
Each is a parser of imports.py's, name(es, W, used), told by what's in the file, wherever it was dropped. Where each format
comes from is in PARSERS.md.

What's read goes to its folder's own source (chess-com's games to chess_com), as a mapping's records do (home). A game, a
highlight or a workout is known by what it is, not its place in a file: in two downloads it's kept once, as the later one has it.
"""

import collections
import functools
import re
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone

import tables
from common import from_unix

PARSERS = {"chess_games", "kindle_clippings", "netflix_profile", "podcast_subscriptions", "strong_workouts", "google_fit", "google_play", "hangouts"}
WRITTEN = set()  # the sources they wrote this run: one that isn't any more is removed (imports.unclaimed_ledger)


def home(e):
    """The source for what's read of an entry: its folder's own, or the folder's _other when that name is another source's
    (a .pgn sent in a WhatsApp chat) or a Takeout's."""
    import imports as im
    key = im.leftover_source(e)
    mapped = key in {im.folder_key(f) for f in im.load_mappings()}
    source = key if mapped or not (im.in_takeout(e) or im.taken(key)) else f"{key}_other"
    im.AV.setdefault(source, f"The {key} download in corpus/imports/, read by connectors/more_exports.py. {im.DROP}")
    WRITTEN.add(source)
    return source


def newest(es):
    """Entries, those of the latest download first: what a later one says of the same thing is what's kept."""
    import imports as im
    exports = {im.export_of(e): e for e in es}
    when = functools.cache(lambda export: im.made(exports[export]))
    return sorted(es, key=lambda e: (when(im.export_of(e)), e.origin, e.path), reverse=True)


def start_of(e, n):
    """A text file's beginning, its lines ending as here; "" for one too damaged to look in (the reader it comes to says so)."""
    import imports as im
    try:
        return tables.decoded(im.head(e, n)).lstrip("\ufeff").replace("\r\n", "\n")
    except (OSError, *im.DAMAGED):
        return ""


def keep(w, recs, what):
    """Records into w, but for those it has already: the same thing in another download."""
    import imports as im
    for r in recs:
        if w.has(r["id"]):
            im.lost(w, reason="same_as_another", what=what, tally=True)
        else:
            w.add(**{k: v for k, v in r.items() if v is not None})


def filled(**about):
    return {k: v for k, v in about.items() if v not in (None, "", [])}


def whole(n):
    """1234567 -> "1,234,567"; 12.5 -> "12.5"."""
    return f"{round(n):,}" if abs(n - round(n)) < 0.05 else f"{n:,.1f}"


def lasted(seconds):
    m = round(seconds / 60)
    return f"{m // 60} h {m % 60} min" if m >= 60 else f"{m} min" if m else f"{round(seconds)} s"


def figure(v):
    """A number in a cell or a field; None for anything else (an empty one, NaN)."""
    try:
        n = float(str(v).replace(",", ""))
    except ValueError:
        return None
    return n if abs(n) < 1e15 else None


# ---------------------------------------------------------------- chess

PGN_TAG = re.compile(r'\s*\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$')


def pgn_games(text):
    """(tags, moves) for each game in a PGN file: the tags in brackets, then the moves, up to the next game's tags."""
    tags, moves, noted = {}, [], False  # noted: in a note among the moves, {which can go on for lines}
    for line in text.splitlines():
        m = None if noted else PGN_TAG.match(line)
        if m:
            if moves:
                yield tags, pgn_moves("\n".join(moves))
                tags, moves = {}, []
            tags.setdefault(m[1], re.sub(r"\\(.)", r"\1", m[2]).strip())
        elif line.strip() and not line.startswith("%"):
            moves.append(line)
            if "{" in line or "}" in line:
                noted = line.rfind("{") > line.rfind("}")
    if tags:
        yield tags, pgn_moves("\n".join(moves))


def pgn_moves(s):
    """Only the moves: "1. e4 e5 2. Nf3", without the clock times and notes among them ({[%clk 0:09:58]}, $1, side lines)."""
    s = re.sub(r"\{[^}]*\}?|;[^\n]*", " ", s)
    while (less := re.sub(r"\([^()]*\)", " ", s)) != s:
        s = less
    return " ".join(re.sub(r"\$\d+|\b\d+\.\.\.|(?<!\S)(1-0|0-1|1/2-1/2|\*)(?!\S)", " ", s).split())


def pgn_time(day, clock, zone):
    """A game's day and clock ("2024.04.06", "18:30:00"): in UTC when its tags are, else this Mac's clock; the day alone
    without a clock; None for a day that isn't all known ("2024.??.??")."""
    import imports as im
    d = re.fullmatch(r"(\d{4})[.\-/](\d\d)[.\-/](\d\d)", (day or "").strip())
    t = re.match(r"(\d{1,2}):(\d\d)(?::(\d\d))?", (clock or "").strip())
    try:
        if not d:
            return None
        if not t:
            return date(*map(int, d.groups())).isoformat()
        at = datetime(*map(int, d.groups()), *(int(x or 0) for x in t.groups()))
    except ValueError:
        return None
    return im.iso(at.replace(tzinfo=timezone.utc)) if zone == "UTC" else im.local_utc(at)


def pace(control):
    """A time control in words: "600+5" -> "10 min + 5 s a move", "1/86400" -> "1 day a move"."""
    if m := re.fullmatch(r"(\d+)(?:\+(\d+))?", control or ""):
        base = f"{whole(int(m[1]) / 60)} min" if int(m[1]) >= 60 else f"{m[1]} s"
        return base + (f" + {m[2]} s a move" if int(m[2] or 0) else "")
    if m := re.fullmatch(r"1/(\d+)", control or ""):
        days = int(m[1]) / 86400
        return f"{whole(days)} day{'' if days == 1 else 's'} a move"
    return ""


def chess_records(e):
    """A record for each game in a .pgn file."""
    import imports as im
    games = list(pgn_games(tables.text_of(e)))
    players = [{(t.get("White") or "").lower(), (t.get("Black") or "").lower()} - {"", "?"} for t, _ in games]
    online = [p for p, (t, _) in zip(players, games) if re.search(r"lichess\.org|chess\.com", t.get("Site", "") + t.get("Link", ""), re.I)]
    # Whose download it is, when no one in it has your name or username: the player its name names (lichess_ada_2024-04-06.pgn), else the
    # one in all of its games.
    named = [n for p in online for n in p if len(n) > 2 and re.search(rf"(?<![a-z0-9]){re.escape(n)}(?![a-z0-9])", e.name.lower())]
    always = set.intersection(*online) if len(online) == len(games) > 1 else set()
    whose = {max(named, key=len)} if named else always if len(always) == 1 else set()
    for tags, moves in games:
        white, black = tags.get("White") or "?", tags.get("Black") or "?"
        you = [n for n in (white, black) if im.is_me_name(n)] or [n for n in (white, black) if n.lower() in whose]
        you = you[0] if len(you) == 1 else None
        other = black if you == white else white
        link = next((tags[k] for k in ("Link", "Site") if re.match(r"https?://[^/]+/\S*\w", tags.get(k, ""))), None)
        zone = "UTC" if tags.get("UTCDate") else None
        ts = pgn_time(tags.get("UTCDate") or tags.get("Date"), tags.get("UTCTime") or tags.get("StartTime") or tags.get("Time"), zone)
        end = pgn_time(tags.get("EndDate"), tags.get("EndTime"), zone) if tags.get("EndDate") and tags.get("EndTime") else None
        score = tags.get("Result", "*")
        won = {"1-0": white, "0-1": black}.get(score)
        title = (f"Won against {other}" if won == you else f"Lost to {other}" if won else f"Drew with {other}" if score == "1/2-1/2"
                 else f"Game with {other}") if you else f"{white} against {black}" + (f", {score}" if score != "*" else "")
        rating = {n: v for n, v in ((white, tags.get("WhiteElo")), (black, tags.get("BlackElo"))) if (v or "").isdigit() and int(v)}
        opening = tags.get("Opening") or re.sub(r"[-_]+", " ", (re.search(r"/openings/([^/?]+)", tags.get("ECOUrl", "")) or ["", ""])[1])
        opening = opening.strip("? ")
        color = {white: "White", black: "Black"}[you] if you else None
        lines = [title, f"You played {color}" + (f", rated {rating[you]} against {rating[other]}" if len(rating) == 2 else "") if you else "",
                 ", ".join(x for x in (tags.get("Event", "").strip("?"), pace(tags.get("TimeControl"))) if x),
                 f"Opening: {opening}" if opening else "", tags.get("Termination", ""), moves]
        yield {"id": "game:" + (link or im.rid(white, black, tags.get("Event"), tags.get("Round"), ts, moves)), "kind": "game", "ts": ts,
               "ts_end": end if ts and end and end > ts else None, "author": "me" if you else None, "is_me": bool(you), "title": title,
               "text": "\n".join(x for x in lines if x), "url": link,
               "meta": filled(white=white, black=black, result=score, color=color, opponent=other if you else None, white_rating=rating.get(white),
                              black_rating=rating.get(black), event=tags.get("Event", "").strip("?"), variant=tags.get("Variant"),
                              time_control=tags.get("TimeControl"), eco=tags.get("ECO"), opening=opening, termination=tags.get("Termination"))}


def chess_games(es, W, used):
    """Chess.com's and Lichess's downloads (.pgn), and any other chess program's: a record a game."""
    import imports as im
    WRITTEN.clear()  # (the first of this file's parsers to run)
    for e in newest(es):
        if e.path not in used and e.name.lower().endswith(".pgn") and e.size:
            if recs := im.guarded(e, used, lambda e: list(chess_records(e))):
                used.add(e.path)
                keep(W(home(e)), recs, e.path)


# ---------------------------------------------------------------- Kindle

CLIP_LINE = re.compile(r"\r?\n={8,}[ \t]*(?:\r?\n|$)")
CLIP_KIND = re.compile(r"\b(highlight|note|bookmark|clip)", re.I)
CLIP_NOTE = re.compile(r"\b(note|notiz|nota|notitie)\b", re.I)  # English's, German's, Spanish's and more
CLIP_PAGE = re.compile(r"\b(?:page|seite|p[áa]gina) ([\w-]+)", re.I)  # (in the Kindle's language, as CLIP_NOTE)
CLIP_PLACE = re.compile(r"\b(?:loc(?:ation|\.)?|locatie|position|posici[óo]n|posizione|posição|emplacement) ([\d-]+)", re.I)
CLIP_FULL = re.compile(r"<\s*You have reached the clipping limit for this item\s*>", re.I)


def is_clippings(e):
    """Whether a text file is a Kindle's My Clippings.txt: a title, a line starting "- ", and a row of equals signs between entries."""
    if not e.name.lower().endswith(".txt") or not e.size:
        return False
    start = start_of(e, 1 << 14)
    return bool(re.match(r"[^\n]*\S[^\n]*\n- [^\n]*\d[^\n]*\n", start)) and ("\n==========\n" in start or start.endswith("\n=========="))


def clip_time(said):
    """When a clipping was added, on this Mac's clock (a Kindle writes no zone): "Added on Saturday, July 11, 2015 4:27:48 PM",
    "Monday, 11 May 2020 01:09:56"; or in another language, when its words for the date are known."""
    import imports as im
    said = re.sub(r"^Added on\s+", "", said.strip(), flags=re.I)
    plain = re.sub(r"^[^\W\d_]+,?\s+", "", said) if re.match(r"[A-Za-z]+day\b", said) else said
    plain = re.sub(r"(\d{4}),? +", r"\1 ", " ".join(plain.split()))
    for f in ("%B %d, %Y %I:%M:%S %p", "%d %B %Y %H:%M:%S", "%d %B %Y %I:%M:%S %p", "%B %d, %Y %I:%M %p", "%d %B %Y %H:%M", "%B %d, %Y %H:%M:%S",
              "%d %B %y %H:%M:%S", "%d %B %y %I:%M:%S %p"):
        try:
            return im.local_utc(datetime.strptime(plain, f))
        except ValueError:
            continue
    words = re.search(r"(?<!\d)\d{1,2}\b.*\d{4}.*\d:\d\d.*|[^\W\d_]+ \d{1,2}, \d{4}.*\d:\d\d.*", said)
    return im.loose_time(words[0]) if words else None


Clipping = collections.namedtuple("Clipping", "book author kind page place about ts words")


def clippings(text):
    """Every entry of a My Clippings.txt, in its order: the order they were made in."""
    for block in CLIP_LINE.split(text.replace("\ufeff", "")):
        lines = block.strip().splitlines()
        if len(lines) < 2 or not lines[1].lstrip().startswith("- "):
            continue
        name, about = lines[0].strip(), lines[1].strip()[2:].strip()
        m = re.fullmatch(r"(.*\S)\s*\(((?:[^()]|\([^()]*\))*)\)", name)  # Title (a subtitle) (Author): the last ones are the author's
        parts = [x.strip() for x in about.split("|")]
        said = CLIP_KIND.search(parts[0])
        kind = said[1].lower() if said else "note" if CLIP_NOTE.search(parts[0]) else "highlight"
        page, place = CLIP_PAGE.search(about), CLIP_PLACE.search(about)
        yield Clipping(m[1] if m else name, m[2].strip() if m else None, kind, page and page[1], place and place[1], about,
                       clip_time(parts[-1]) if len(parts) > 1 else None, "\n".join(lines[2:]).strip())


def kindle_clippings(es, W, used):
    """A Kindle's My Clippings.txt: a record a highlight or note, its book as the thread. The file only grows: a highlight made
    longer, or a note edited, is written again after the first, and only the last is kept."""
    import imports as im
    found = {}  # source -> {what a clipping says: it}
    for e in newest(es):
        if e.path in used or not is_clippings(e):
            continue
        got = im.guarded(e, used, lambda e: list(clippings(tables.text_of(e))))
        if got:
            used.add(e.path)
            source = home(e)
            w, mine = W(source), found.setdefault(source, {})
            for c in got:
                if c in mine:
                    im.lost(w, reason="same_as_another", what=e.path, tally=True)
                mine.setdefault(c, e.path)
    for source, mine in found.items():
        w, spots = W(source), {}  # (book, kind, where it starts) -> what's kept of it
        for c, path in sorted(mine.items(), key=lambda x: x[0].ts or ""):  # the last made last
            if not c.words:
                im.lost(w, reason="bookmark_without_words", what=path, tally=True)
            elif CLIP_FULL.fullmatch(c.words):
                im.lost(w, reason="clipping_limit_reached", what=path, tally=True)
            else:
                here = spots.setdefault((c.book, c.kind, (c.place or c.page or c.about).split("-")[0]), [])
                before = next((i for i, x in enumerate(here) if (c.place or c.page) and (x.words in c.words or c.words in x.words)), None)
                if before is None:
                    here.append(c)
                else:
                    here[before] = c
                    im.lost(w, reason="same_as_another", what=path, tally=True, detail="a highlight or note changed since: as it last was")
        for c in (c for here in spots.values() for c in here):
            if c.ts is None:
                im.lost(w, reason="time_not_understood", what="My Clippings.txt", cut=True, tally=True)
            keep(w, [{"id": "clipping:" + im.rid(c.book, c.author, c.about, c.words), "kind": "highlight", "ts": c.ts, "author": "me", "is_me": True,
                      "title": c.book, "thread": im.rid(c.book, c.author), "thread_name": c.book,
                      "text": f"Your note: {c.words}" if c.kind == "note" else f"“{c.words}”",
                      "meta": filled(book_author=c.author, note=c.words if c.kind == "note" else None, page=c.page, location=c.place)}], "My Clippings.txt")


# ---------------------------------------------------------------- Netflix

NETFLIX_PROFILE = re.compile(r"(^|/)NetflixViewingHistory[^/]*\.csv$", re.I)
NETFLIX_FULL = re.compile(r"(^|/)ViewingActivity(?: ?\(\d+\))?\.csv$")


def netflix_day(v, days_first):
    """A day as Netflix writes it for the profile's country: 9/25/24 in the US, 25/09/2024 and 25.9.2024 elsewhere, or 2024-09-25. What
    could be either is by the rest of the column (days_first), else by how the year is written."""
    import imports as im
    v = (v or "").strip()
    if days_first is None:
        days_first = "." in v or bool(re.search(r"\d{4}$", v))
    day = im.numbers_time(v, days_first) or im.leftover_time(v)
    return day[:10] if day else None


def netflix_profile(es, W, used):
    """The list a profile's Viewing activity page downloads (NetflixViewingHistory.csv: Title,Date): a record a title, by its day. The
    account's own download has the same viewing to the second (ViewingActivity.csv, read with a mapping): what's in that is left to it, a
    day of it for each day of the list. It has every profile's: the list is the one's that it says most of, and nobody else's watching
    stands for yours."""
    import imports as im
    from tables import Repeats
    files = [e for e in newest(es) if e.path not in used and NETFLIX_PROFILE.search(e.path) and e.size]
    if not files:
        return
    # (folder, profile) -> title -> {each day it was watched, by this Mac's clock: the list's day that's it}
    timed = collections.defaultdict(lambda: collections.defaultdict(dict))
    for e in es:
        if NETFLIX_FULL.search(e.path):
            for r in im.guarded(e, used, lambda e: tables.table(tables.text_of(e), ("Start Time", "Title"))[0]) or ():
                try:
                    at = datetime.fromisoformat((r.get("Start Time") or "")[:19]).replace(tzinfo=timezone.utc).astimezone()
                except (ValueError, OverflowError):
                    continue
                timed[(im.leftover_source(e), r.get("Profile Name") or "")][(r.get("Title") or "").strip()][at.date().isoformat()] = None
    repeats = Repeats()
    for e in files:
        rows = [r for r in im.guarded(e, used, lambda e: tables.table(tables.text_of(e), ("Title", "Date"))[0]) or [] if r.get("Title") and r.get("Date")]
        if not rows:  # headed in another language: the catch-all has it
            continue
        used.add(e.path)
        w, order, times = W(home(e)), im.day_first(r["Date"] for r in rows), collections.Counter()
        repeats.start(e)
        rows = [(r["Title"].strip(), netflix_day(r["Date"], order)) for r in rows]
        beside = lambda day: [(date.fromisoformat(day) + timedelta(days=n)).isoformat() for n in (-1, 1)] if day else []  # noqa: E731
        said = lambda theirs: sum(any(d in theirs.get(title, ()) for d in (day, *beside(day))) for title, day in rows)  # noqa: E731
        theirs = max((p for (folder, _), p in timed.items() if folder == im.leftover_source(e)), key=said, default={})
        plays = lambda title: theirs.get(title, {})  # noqa: E731
        for title, day in rows:
            if day in plays(title):
                plays(title)[day] = day
        for title, day in rows:  # then one watched where it was another day: the day before or after, if no other is it
            if day not in plays(title).values() and (at := next((d for d in beside(day) if plays(title).get(d, day) is None), None)):
                plays(title)[at] = day
        for title, day in rows:
            times[(title, day)] += 1
            if repeats.again("", f"{day} {title}") or day in plays(title).values():
                im.lost(w, reason="same_as_another", what=e.path, tally=True)
                continue
            keep(w, [{"id": "watched:" + im.rid(title, day, times[(title, day)]), "kind": "watch", "ts": day, "author": "me", "is_me": True, "title": title,
                      "text": title}], e.path)


# ---------------------------------------------------------------- subscriptions

PRIVATE_FEED = re.compile(r"[?&][^=&]*(auth|token|key|secret|user|pass)[^=&]*=", re.I)


def feeds(e):
    """(records, episodes never played) of an .opml file: each feed, however deep its folders, and, in Overcast's "All data", each
    episode you played, by when its place in it last changed."""
    import imports as im
    text = re.sub(r"^\s*<\?xml[^>]*\?>", "", tables.text_of(e))
    if re.search(r"<!DOCTYPE[^>]*\[|<!ENTITY", text[:4096], re.I):  # no entities of its own (a billion laughs)
        raise ValueError("XML that declares entities isn't read")
    try:
        root = ET.fromstring(text)
    except ET.ParseError:  # an & in a title or an address, not written as &amp;
        root = ET.fromstring(re.sub(r"&(?!#?\w+;)", "&amp;", text))
    out, unplayed = [], 0
    stack = [(root, None, None)]
    while stack:
        o, folder, show = stack.pop()
        has = {k.lower(): v.strip() for k, v in o.attrib.items()}
        feed, name = has.get("xmlurl"), has.get("title") or has.get("text")
        if feed:
            # A private feed's address (a paid show's) has your key to it, or your name and password: kept without them.
            public = re.sub(r"(?<=//)[^/@]+@", "", feed.split("?")[0] if PRIVATE_FEED.search(feed) else feed)
            show = {"title": name or public, "thread": "feed:" + im.rid(feed.lower())}
            if has.get("subscribed") != "0":  # (a show you've left is there for the episodes of it you played)
                out.append({"id": show["thread"], "kind": "subscription", "ts": im.parse_time(has.get("overcastaddeddate")), "author": "me",
                            "is_me": True, "title": show["title"], "text": f"Follows {show['title']}", "url": has.get("htmlurl") or None,
                            "meta": filled(feed=public, folder=folder if (folder or "").lower() not in ("feeds", "podcasts") else None)})
        elif has.get("type") == "podcast-episode" and name:
            seconds = figure(has.get("progress")) or 0
            if has.get("played") != "1" and not seconds:
                unplayed += 1
                continue
            of = show or {"title": None, "thread": None}
            out.append({"id": f"episode:{has.get('overcastid') or im.rid(of['thread'], name, has.get('pubdate'))}", "kind": "listen",
                        "ts": im.parse_time(has.get("userupdateddate")), "author": "me", "is_me": True, "title": name, "thread": of["thread"],
                        "thread_name": of["title"], "text": f"Listened to {name}" + (f" ({of['title']})" if of["title"] else ""),
                        "url": has.get("url") or has.get("overcasturl") or None,
                        "meta": filled(show=of["title"], seconds_in=round(seconds) or None, finished=has.get("played") == "1" or None,
                                       published=im.leftover_time(has.get("pubdate") or ""))})
        stack += [(x, name if o.tag.lower() == "outline" and not feed else folder, show) for x in reversed(list(o))]
    return out, unplayed


def podcast_subscriptions(es, W, used):
    """An .opml file: the podcasts you follow (most podcast apps export one), or a feed reader's sites. A record a feed, known by its
    address, and one an episode played when the file says."""
    import imports as im
    for e in newest(es):
        if e.path not in used and e.name.lower().endswith(".opml") and e.size:
            recs, unplayed = im.guarded(e, used, feeds) or ([], 0)
            if recs:
                used.add(e.path)
                w = W(home(e))
                keep(w, recs, e.path)
                if unplayed:
                    im.lost(w, reason="episode_never_played", what=e.path, tally=True, rows=unplayed)


# ---------------------------------------------------------------- workouts

def strong_columns(cols):
    """The columns of a Strong export: {what: its column}, or None for any other table."""
    named = {re.sub(r"\s*\((.*)\)$", "", c or "").strip().lower(): c for c in reversed(list(cols))}
    return named if {"date", "workout name", "exercise name", "set order"} <= set(named) else None


def strong_seconds(v):
    """"1h 12m" or "45s" or 4320 -> seconds."""
    v = str(v or "").strip()
    if v.isdigit():
        return int(v)
    return sum(int(n) * {"h": 3600, "m": 60, "s": 1}[u] for n, u in re.findall(r"(\d+)\s*(h|m|s)", v))


def strong_records(e):
    """A record for each workout in a Strong export: its exercises and their sets in the text."""
    import imports as im
    rows = tables.table(tables.text_of(e), ("Workout Name", "Exercise Name"))[0]
    c = strong_columns([k for k in rows[0] if k]) if rows else None
    workouts = {}
    cell = lambda r, k: (r.get(c.get(k)) or "").strip()  # noqa: E731
    for r in rows if c else ():
        workouts.setdefault((cell(r, "date"), cell(r, "workout name")), []).append(r)
    unit = (re.search(r"\((\w+)\)$", c.get("weight") or "") or ["", ""])[1] if c else ""
    for (at, name), sets in workouts.items():
        ts, seconds, done, notes = im.leftover_time(at), strong_seconds(cell(sets[0], "duration")), {}, []
        for r in sets:
            if cell(r, "set order").lower() in ("rest timer", "note"):  # not a set
                continue
            weight, reps, long, took = (figure(cell(r, k)) or 0 for k in ("weight", "reps", "distance", "seconds"))
            said = f"{whole(weight)}{f' {unit}' if unit else ''} × {whole(reps)}" if weight else f"{whole(reps)} reps" if reps else \
                " in ".join(x for x in (whole(long) if long else "", lasted(took) if took else "") if x)
            done.setdefault(cell(r, "exercise name"), []).append(said or "done")
            if cell(r, "notes"):
                notes.append(f"{cell(r, 'exercise name')}: {cell(r, 'notes')}")
        lines = [f"{name}: {lasted(seconds)}" if seconds else name, *(f"{x}: {', '.join(s)}" for x, s in done.items()), *dict.fromkeys(notes),
                 cell(sets[0], "workout notes")]
        end = im.iso(datetime.fromisoformat(ts.replace("Z", "+00:00")) + timedelta(seconds=seconds)) if ts and ts.endswith("Z") and seconds else None
        yield {"id": f"workout:{at}:{name}", "kind": "activity", "ts": ts, "ts_end": end, "author": "me", "is_me": True, "title": name or "Workout",
               "text": "\n".join(x for x in lines if x), "meta": filled(seconds=seconds, exercises=list(done), sets=sum(map(len, done.values())))}


def strong_workouts(es, W, used):
    """Strong's CSV, a row a set: a record a workout."""
    import imports as im
    for e in newest(es):
        if e.path in used or not e.name.lower().endswith(".csv") or not e.size:
            continue
        if strong_columns(re.split(r"[;,]", start_of(e, 2048).split("\n")[0].replace('"', "").strip())):
            if recs := im.guarded(e, used, lambda e: list(strong_records(e))):
                used.add(e.path)
                keep(W(home(e)), recs, e.path)


# ---------------------------------------------------------------- Google Fit

FIT_DAY = re.compile(r"\d{4}-\d\d-\d\d")
# A day's columns, as (the column, what it's called, how it's said).
FIT_FIGURES = (("Step count", "steps", "{} steps"), ("Distance (m)", "meters", None), ("Move Minutes count", "move_minutes", "{} Move Minutes"),
               ("Heart Points", "heart_points", "{} Heart Points"), ("Calories (kcal)", "kcal", "{} kcal"),
               ("Average weight (kg)", "weight_kg", "weight {} kg"))
FIT_METRICS = {"step_count": ("steps", "{} steps"), "distance": ("meters", None), "calories": ("kcal", "{} kcal"),
               "heart_minutes": ("heart_points", "{} Heart Points"), "active_minutes": ("move_minutes", "{} Move Minutes")}


def far(m):
    return f"{m / 1000:.1f} km" if m >= 100 else f"{m:.0f} m"


def fit_session(e):
    """The record for one of Fit's sessions (All Sessions/<when>_WALKING.json): a walk, a run, a night. None for any other file."""
    import imports as im
    d = e.json()
    if not isinstance(d, dict) or not d.get("startTime") or not d.get("fitnessActivity"):
        return None
    name = re.sub(r"[_.]+", " ", str(d["fitnessActivity"])).capitalize()
    seconds = figure(str(d.get("duration") or "").rstrip("s")) or 0
    got, said = {}, [lasted(seconds)] if seconds else []
    for a in im.listish(d.get("aggregate")):
        m = re.match(r"com\.google\.(\w+)", str(a.get("metricName") or "")) if isinstance(a, dict) else None
        v = figure(a.get("intValue", a.get("floatValue"))) if m and m[1] in FIT_METRICS else None
        if v:
            what, words = FIT_METRICS[m[1]]
            got[what] = round(v, 1)
            said.append(words.format(whole(v)) if words else far(v))
    ts = im.parse_time(d["startTime"])
    app = d.get("application") if isinstance(d.get("application"), dict) else {}
    return {"id": f"fit:session:{ts}:{d['fitnessActivity']}", "kind": "activity", "ts": ts, "ts_end": im.parse_time(d.get("endTime")), "author": "me",
            "is_me": True, "title": name, "text": name + (": " + ", ".join(said) if said else ""),
            "meta": filled(activity=d["fitnessActivity"], seconds=round(seconds) or None, **got, app=app.get("packageName"))}


def fit_day(day, row):
    """The record for a row of Daily activity metrics.csv; None for a day with nothing in it."""
    got, said = {}, []
    for col, what, words in FIT_FIGURES:
        v = figure(row.get(col))
        if v:
            got[what] = round(v, 1)
            said.append(words.format(whole(v)) if words else far(v))
    low, high, usual = (figure(row.get(f"{x} heart rate (bpm)")) for x in ("Min", "Max", "Average"))
    if low and high:
        said.append(f"heart rate {whole(low)} to {whole(high)}" + (f", average {whole(usual)}" if usual else ""))
    more = {k: v for k, v in row.items() if k and v and k != "Date" and k not in {f[0] for f in FIT_FIGURES}}
    return {"id": f"fit:day:{day}", "kind": "activity", "ts": f"{day}T00:00:00", "author": "me", "is_me": True, "title": "Your day in Google Fit",
            "text": ", ".join(said), "meta": {"day": day, **got, **filled(fields=more)}} if said else None


def google_fit(es, W, used):
    """Google Takeout's Fit folder: a record a day (Daily activity metrics.csv) and a record a session (All Sessions/*.json). The same days
    by the quarter hour, a file each, are those days' figures again."""
    import imports as im
    days, quarters, sessions = {}, [], []
    for e in newest(es):
        if e.path in used or not im.FIT.search(e.path):
            continue
        if e.name.lower().endswith(".csv"):
            rows = im.guarded(e, used, lambda e: tables.table(tables.text_of(e), ("Date", "Start time"))[0]) or [{}]
            if "Start time" in rows[0] and FIT_DAY.match(e.name):
                quarters.append((e, len(rows)))
            elif "Date" in rows[0]:
                used.add(e.path)
                for r in rows:
                    if FIT_DAY.fullmatch((r.get("Date") or "").strip()):
                        days.setdefault(r["Date"].strip(), r)  # the latest download's: an earlier one's last day was cut short
        elif re.search(r"/All Sessions/[^/]+\.json$|/\d{4}-\d\d-\d\dT[^/]+_[A-Z_]+\.json$", e.path):
            if rec := im.guarded(e, used, fit_session):
                used.add(e.path)
                sessions.append(rec)
    if not days and not sessions:
        return
    w = W("google_fit")
    WRITTEN.add("google_fit")
    keep(w, [r for r in (fit_day(day, row) for day, row in sorted(days.items())) if r], "Google Fit")
    keep(w, sessions, "Google Fit")
    for e, n in quarters:
        if e.name[:10] in days:  # else the catch-all has them
            used.add(e.path)
            im.lost(w, reason="readings_kept_as_a_days_figures", what="Google Fit", cut=True, tally=True, rows=n)


# ---------------------------------------------------------------- Google Play

PLAY = re.compile(r"(^|/)Google Play Store/(Installs|Order History|Purchase History)(?: ?\(\d+\))?\.json$")


def google_play(es, W, used):
    """Google Takeout's Play Store: the apps you installed, by when, and what you bought. A purchase is in both Order History and Purchase
    History, to the millisecond: kept once. Phones, cards, addresses and order numbers aren't kept."""
    import imports as im
    installs, orders, bought = {}, {}, {}
    text = lambda d, *ks: next((str(d[k]).strip() for k in ks if isinstance(d, dict) and d.get(k)), "")  # noqa: E731
    for e in newest(es):
        m = PLAY.search(e.path)
        if e.path in used or not m:
            continue

        def read(e):
            rows = e.json()
            if not isinstance(rows, list):
                return
            used.add(e.path)
            for r in rows:
                if not isinstance(r, dict):
                    continue
                if isinstance(r.get("install"), dict):
                    d = r["install"]
                    name, at = text(d.get("doc"), "title"), im.parse_time(d.get("firstInstallationTime")) or im.parse_time(d.get("lastUpdateTime"))
                    if name:
                        installs.setdefault((name, at), text(d.get("doc"), "documentType"))
                elif isinstance(r.get("orderHistory"), dict):
                    d = r["orderHistory"]
                    names = [n for x in im.listish(d.get("lineItem")) if isinstance(x, dict)
                             for n in [text(x.get("doc"), "title") or text(x, "title", "name", "description")] if n]
                    orders.setdefault(im.rid(d.get("orderId") or (d.get("creationTime"), names)),
                                      (im.parse_time(d.get("creationTime")), names, text(d, "totalPrice"), text(d, "refundAmount")))
                elif isinstance(r.get("purchaseHistory"), dict):
                    d = r["purchaseHistory"]
                    at, name, price = im.parse_time(d.get("purchaseTime")), text(d.get("doc"), "title"), text(d, "invoicePrice")
                    if at or name:
                        bought.setdefault((at, name, price), text(d.get("doc"), "documentType"))
        im.guarded(e, used, read)
    if not (installs or orders or bought):
        return
    w = W("google_play")
    WRITTEN.add("google_play")
    im.lost(w, reason="billing_and_device_details_not_kept", what="Google Play Store", cut=True, tally=True, rows=len(installs) + len(orders) + len(bought))
    for (name, at), what in installs.items():
        w.add(id="play:install:" + im.rid(name, at), kind="app", ts=at, author="me", is_me=True, title=name, text=f"Installed {name}",
              meta={"type": what or None})
    at_once = collections.defaultdict(list)  # when an order was made -> the names Purchase History has for it
    for (at, name, _), _ in bought.items():
        at_once[at].append(name)
    ordered = {o[0] for o in orders.values() if o[0]}
    for key, (at, names, price, refund) in orders.items():
        names = names or [n for n in at_once.get(at, []) if n]
        title = ", ".join(dict.fromkeys(names)) or "Google Play order"
        paid = price and not re.fullmatch(r"\D*0([.,]0+)?\D*", price)
        back = refund and not re.fullmatch(r"\D*0([.,]0+)?\D*", refund)
        w.add(id=f"play:order:{key}", kind="purchase", ts=at, author="me", is_me=True, title=title,
              text=(f"Bought {title} for {price}" if paid else f"Got {title} for free" if price else f"Bought {title}") + (f"; {refund} refunded" if back else ""),
              meta={"price": price or None, "refunded": refund if back else None})
    for (at, name, price), what in bought.items():
        if at in ordered:
            im.lost(w, reason="same_as_another", what="Google Play Store", tally=True, detail="a purchase that's an order too")
            continue
        w.add(id="play:purchase:" + im.rid(at, name, price), kind="purchase", ts=at, author="me", is_me=True, title=name or "Google Play purchase",
              text=f"Bought {name or 'something on Google Play'}" + (f" for {price}" if price else ""), meta={"price": price or None, "type": what or None})


# ---------------------------------------------------------------- Hangouts

HANGOUTS = re.compile(r"(^|/)Hangouts(?: ?\(\d+\))?\.json$")


def hangouts_records(e, left):
    """A record for each message in a Hangouts.json, in either of the shapes Takeout wrote it; left[why] counts the rest. None for any
    other file."""
    import imports as im
    part = lambda d, *path: part(d.get(path[0]), *path[1:]) if path and isinstance(d, dict) else {} if path else d if d is not None else {}  # noqa: E731
    ident = lambda d: next((str(d[k]) for k in ("gaia_id", "chat_id") if isinstance(d, dict) and d.get(k)), None)  # noqa: E731
    d = e.json()
    chats = im.listish(d.get("conversations") or d.get("conversation_state")) if isinstance(d, dict) else []
    if not chats:
        return None
    out = []
    for c in chats:
        c = part(c, "conversation_state") or c
        about = part(c, "conversation", "conversation") or part(c, "conversation")
        if not isinstance(about, dict):
            continue
        events = [x for x in im.listish(c.get("events") or c.get("event")) if isinstance(x, dict)]
        who = {ident(part(p, "id")): str(part(p, "fallback_name") or part(p, "phone_number", "e164") or "").strip()
               for p in im.listish(about.get("participant_data")) if ident(part(p, "id"))}
        me = ident(part(about, "self_conversation_state", "self_read_state", "participant_id")) or \
            next((i for x in events if (i := ident(part(x, "self_event_state", "user_id")))), None) or \
            next((i for i, n in who.items() if im.is_me_name(n)), None)
        thread = str(part(about, "id", "id") or im.rid(sorted(who)))
        others = [n for i, n in who.items() if n and i != me]
        name = str(about.get("name") or "").strip() or ", ".join(others) or thread
        for x in events:
            content = part(x, "chat_message", "message_content")
            said = "".join("\n" if s.get("type") == "LINE_BREAK" else str(s.get("text") or "")
                           for s in im.listish(part(content, "segment")) if isinstance(s, dict)).strip()
            photos = [part(a, "embed_item", "plus_photo") or part(a, "embed_item", "embeds.PlusPhoto.plus_photo")
                      for a in im.listish(part(content, "attachment"))]
            if not said and not photos:  # someone joined, left, called or renamed it
                left["chat_event_without_words"] += 1
                continue
            sender = ident(part(x, "sender_id"))
            yours = bool(me) and sender == me
            out.append({"id": f"hangouts:{x.get('event_id') or im.rid(thread, x.get('timestamp'), sender, said)}", "kind": "message",
                        "ts": from_unix(x.get("timestamp"), "us"), "author": who.get(sender) or ("me" if yours else None), "is_me": yours,
                        "thread": thread, "thread_name": name, "participants": [n for n in who.values() if n] or None,
                        "text": "\n".join([said] * bool(said) + ["[photo]"] * len(photos)),
                        "meta": {"group": about.get("type") == "GROUP" or len(who) > 2,
                                 **filled(attachments=len(photos) or None, links=[u for p in photos if (u := part(p, "url"))],
                                          sms=True if x.get("event_type") == "SMS" else None)}})
    return out


def hangouts(es, W, used):
    """Google Takeout's Hangouts.json (Hangouts, before it was Google Chat): a record a message, with Google Chat's. Google carried some of
    them over to Chat: one in both, the same words at the same second, is kept once."""
    import imports as im
    files = [e for e in newest(es) if e.path not in used and HANGOUTS.search(e.path) and e.size]
    if not files:
        return
    alike = lambda ts, text: (ts[:19] if ts else None, " ".join(str(text or "").split()))  # noqa: E731
    chat = set()  # Google Chat's own messages
    for e in es:
        if re.search(r"Google Chat/Groups/[^/]+/messages\.json$", e.path):
            try:
                chat |= {alike(im.chat_time(m.get("created_date")), m.get("text")) for m in im.listish(e.json().get("messages"))}
            except Exception:  # noqa: BLE001 - google_chat says so
                continue
    for e in files:
        left = collections.Counter()
        recs = im.guarded(e, used, lambda e: hangouts_records(e, left))
        if recs is None:
            continue
        used.add(e.path)
        w = W("google_chat")
        WRITTEN.add("google_chat")
        new = [r for r in recs if not r["ts"] or alike(r["ts"], r["text"]) not in chat]
        for why, n in (("same_as_another", len(recs) - len(new)), *left.items()):
            if n:
                im.lost(w, reason=why, what="Hangouts", tally=True, rows=n)
        keep(w, new, "Hangouts")


# ---------------------------------------------------------------- contacts in a table

CONTACT_COLUMNS = ({"First Name", "Last Name", "File As", "Labels"}, {"Given Name", "Family Name", "Group Membership"},
                   {"Given Name", "E-mail 1 - Value"}, {"First Name", "E-mail 1 - Value"}, {"Given Name", "Phone 1 - Value"},
                   {"First Name", "Phone 1 - Value"})


def is_contacts_csv(e):
    """Whether a table is Google Contacts' CSV (contacts.google.com's Export, or Takeout's), of now or of before 2024."""
    if not e.name.lower().endswith(".csv") or not e.size:
        return False
    cols = {c.strip().strip('"') for c in start_of(e, 4096).split("\n")[0].split(",")}
    return any(want <= cols for want in CONTACT_COLUMNS)


def contact_cards(e):
    """Google Contacts' CSV as cards, each as contacts.parse_vcards gives one ({FN: [...], TEL: [...], ...}). A cell with
    several values has " ::: " between them."""
    for r in tables.table(tables.text_of(e), ("Given Name", "First Name"))[0]:
        g = lambda *ks: next((r[k].strip() for k in ks if (r.get(k) or "").strip()), "")  # noqa: E731

        def each(kind, what="Value"):
            return [x.strip() for k, v in r.items() if k and v and re.fullmatch(rf"{kind} \d+ - {what}", k) for x in v.split(" ::: ") if x.strip()]
        name = g("Name") or " ".join(x for x in (g("First Name", "Given Name"), g("Middle Name", "Additional Name"), g("Last Name", "Family Name")) if x)
        org = [";".join(x for x in (g("Organization Name", "Organization 1 - Name"), g("Organization Department", "Organization 1 - Department")) if x)]
        card = {"FN": [name], "NICKNAME": [g("Nickname")], "TEL": each("Phone"), "EMAIL": each("E-mail"), "ORG": org,
                "TITLE": [g("Organization Title", "Organization 1 - Title")], "BDAY": [g("Birthday").strip()],
                "ADR": [a.replace("\n", ";") for a in each("Address", "Formatted")], "URL": each("Website"), "NOTE": [g("Notes")]}
        yield collections.defaultdict(list, {k: [x for x in v if x] for k, v in card.items() if any(v)})
