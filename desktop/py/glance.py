"""A collected source at a glance (bridge.py glance): when its records are from, month by month and day by day; the
hours and weekdays they fall on; and what's worth saying about them in words, by the kind of record they are (talk
time for calls, words for notes, steps for Health...). Read-only, from corpus.db, by the clock where you were then.

  python3 bridge.py glance imessage            one source's manifest keys
  python3 bridge.py glance gmail google_activity   several: a source made of several parts (Google)"""

import datetime as dt
import json
import os
import re
import sqlite3
import sys
from itertools import zip_longest
from pathlib import Path
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(os.environ.get("UMP_REPO") or Path(__file__).resolve().parents[2]) / "connectors"))
import zones  # noqa: E402

# Records that are a whole day, not a moment: no hour to put them at.
DAY_KINDS = {"health_day", "app_usage_day", "sleep"}
# In SQL: a record that's a day, by its kind or because its time is only a date: 2024-04-05, or that day's midnight with no zone (a
# bank's payments). A real midnight has one.
WHOLE_DAY = (f"kind in ({','.join(repr(k) for k in sorted(DAY_KINDS))}) or length(ts) = 10 or ts like '____-__-__T00:00:00' "
             "or (kind = 'event' and json_extract(meta, '$.all_day') = 1)")
# In SQL: the zone a record keeps itself (a photo's, Health's), if it does.
OWN_ZONE = ("case when (meta like '%\"timezone\"%' or meta like '%\"tz\"%') and json_valid(meta) "
            "then coalesce(json_extract(meta, '$.timezone'), json_extract(meta, '$.tz')) end")
# Not something you did: left out of the charts (they'd drown them), and of what's said about it.
NOT_ACTIVITY = {"health_sample", "contact", "record", "app", "profile", "inference", "advertiser", "interaction", "ad", "off_platform"}
WORD = {"message": ("message", "messages"), "email": ("email", "emails"), "photo": ("photo", "photos"), "video": ("video", "videos"),
        "visit": ("page visited", "pages visited"), "search": ("search", "searches"), "call": ("call", "calls"), "note": ("note", "notes"),
        "event": ("event", "events"), "commit": ("commit", "commits"), "document": ("document", "documents"), "ai_turn": ("AI message", "AI messages"),
        "media": ("video watched", "videos watched"), "song": ("song played", "songs played"), "app_usage": ("app session", "app sessions"),
        "health_day": ("day of Health data", "days of Health data"), "transaction": ("payment", "payments"), "voice_memo": ("recording", "recordings"),
        "reaction": ("reaction", "reactions"), "post": ("post", "posts"), "comment": ("comment", "comments"), "listen": ("episode played", "episodes played"),
        "file_edit": ("saved version", "saved versions"), "command": ("command", "commands"),
        "saved": ("thing saved", "things saved"), "activity": ("activity", "activities"), "watch": ("thing watched", "things watched"),
        "read": ("thing read", "things read"), "play": ("play", "plays"),
        "app_usage_day": ("day of Screen Time", "days of Screen Time"), "sleep": ("night of sleep", "nights of sleep"),
        "workout": ("workout", "workouts"), "measurement": ("measurement", "measurements")}


# Kept as media, as a video watched is, but listened to.
LISTENED = {"spotify", "apple_music", "soundcloud", "pandora", "tidal", "deezer", "last_fm", "audible", "podcasts"}


def _said(kind, sources):
    """The kind to say for these sources' records: what's listened to is a play, not a video."""
    return "play" if kind == "media" and all(re.sub(r"_(other|files)$", "", s) in LISTENED for s in sources) else kind


def _word(kind):
    return WORD.get(kind, (kind.replace("_", " "), kind.replace("_", " ") + "s"))


def _plural(n, kind):
    one, many = _word(kind)
    return f"1 {one}" if n == 1 else f"{n:,} {many}"


def _n(n, one, many=None):
    return f"{n:,} {one if n == 1 else many or one + 's'}"


def _hours(seconds):
    h = seconds / 3600
    if h < 1:
        return _n(round(seconds / 60), "minute")
    if h < 48:
        return _n(round(h) if round(h, 1) == round(h) else round(h, 1), "hour")
    return f"{round(h):,} hours ({h / 24:,.0f} days)"


def _day(d):
    return dt.date.fromisoformat(d).strftime("%b %-d, %Y")


def _snippet(s, n=90):
    s = " ".join((s or "").split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def _streak(days):
    """The longest run of days in a row, from a sorted list of ISO dates: (length, first, last)."""
    best, start, prev, run_start, run = (0, None, None), None, None, None, 0
    for d in days:
        x = dt.date.fromisoformat(d)
        if prev and (x - prev).days == 1:
            run += 1
        else:
            run, run_start = 1, x
        if run > best[0]:
            best = (run, run_start.isoformat(), x.isoformat())
        prev = x
    return best


def _whole_day(ts, meta):
    """Health's own date when its time is zoned; otherwise the written date, as for all-day calendars."""
    if not ts:
        return None
    try:
        m = json.loads(meta) if meta else {}
        zone = m.get("timezone") or m.get("tz")
        t = dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
        if zone and t.tzinfo:
            return t.astimezone(ZoneInfo(zone)).date().isoformat()
        return t.date().isoformat()
    except (ValueError, TypeError, KeyError):
        return ts[:10]


def _times(kind, meta, there, *times):
    """A record's times as the window is given them (zones.shown); a whole day's as its date."""
    m = _meta(meta)
    if kind in ("health_day", "app_usage_day") or (kind == "event" and m.get("all_day") in (1, True)):
        return [_whole_day(ts, meta) for ts in times]
    return [zones.shown(ts, there, m.get("timezone") or m.get("tz")) for ts in times]


def counted(con, what, where, args, there):
    """How many records there were, by what (SQL columns), day and hour (no hour for a whole day): [(*what, "2024-02-14",
    22, n)]. They're counted by the quarter of an hour first, which every zone's clock is whole ones from UTC by: so each
    is put in the zone it was in once, however many records it has."""
    con.create_function("whole_day", 2, _whole_day)
    clock = {}
    for *cols, day, quarter, tz, n in con.execute(
            f"select {what}, case when {WHOLE_DAY} then whole_day(ts, meta) end d, "
            f"case when not coalesce(({WHOLE_DAY}), 0) then (strftime('%s', ts) + 9000000000) / 900 end q, "  # above 0, so it rounds down
            f"case when not coalesce(({WHOLE_DAY}), 0) then {OWN_ZONE} end z, count(*) from records where {where} group by {what}, d, q, z", args):
        hour = None
        if quarter is not None:
            if (quarter, tz) not in clock:
                try:
                    t = dt.datetime.fromtimestamp((quarter - 10_000_000) * 900, dt.timezone.utc)
                    t = t.astimezone(zones.zone_of(tz) or there.zone(t))
                    clock[quarter, tz] = t.date().isoformat(), t.hour
                except (ValueError, OverflowError):
                    clock[quarter, tz] = None, None
            day, hour = clock[quarter, tz]
        yield *cols, day, hour, n


def glance(db_path, sources):
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=10)
    there = zones.then(db_path)
    q = ",".join("?" * len(sources))
    where = f"source in ({q}) and ts is not null and kind not in ({','.join('?' * len(NOT_ACTIVITY))})"
    args = [*sources, *sorted(NOT_ACTIVITY)]
    total = con.execute(f"select count(*) from records where {where}", args).fetchone()[0]
    if not total:
        return {"total": 0}
    kinds = dict(con.execute(f"select kind, count(*) from records where {where} group by kind order by 2 desc", args).fetchall())
    months, days, hours, weekdays = {}, {}, [0] * 24, [0] * 7  # weekdays: Sunday first
    for _, d, h, n in counted(con, "kind", where, args, there):
        if d:
            days[d] = days.get(d, 0) + n
            months[d[:7]] = months.get(d[:7], 0) + n
        if h is not None:
            hours[h] += n
            weekdays[dt.date.fromisoformat(d).isoweekday() % 7] += n
    today = dt.datetime.now(zones.local_zone()).date()
    year_ago = (today - dt.timedelta(days=371)).isoformat()
    recent = {d: n for d, n in days.items() if d >= year_ago}
    ordered = sorted(days)
    first = con.execute(f"select ts, kind, title, text, thread_name, is_me, meta from records where {where} order by ts limit 1", args).fetchone()
    last = con.execute(f"select ts, kind, meta from records where {where} order by ts desc limit 1", args).fetchone()
    busiest = max(days.items(), key=lambda x: x[1]) if days else None
    streak = _streak(ordered)

    main_kind = next(iter(kinds))
    facts = []
    # The first one, in words: "Your first message: Jan 3, 2014, with Maya Chen: “hey”".
    if first:
        ts, kind, title, text, thread_name, is_me, meta = first
        what = _word(_said(kind, sources))[0]
        began = _times(kind, meta, there, ts)[0]
        try:
            bits = [_day(began[:10])]
        except ValueError:  # not a date
            bits = [ts]
        if thread_name and kind in ("message", "call"):  # an email's is its subject
            bits.append(f"with {thread_name}")
        said = _snippet(title or text, 70)
        facts.append({"label": f"Your first {what}", "value": ", ".join(bits), "detail": f"“{said}”" if said and kind not in ("call", "photo", "health_day") else None})
    # A source of whole days (Health, a day's Screen Time) has one a day: no busiest day to speak of.
    if busiest and main_kind not in DAY_KINDS:
        facts.append({"label": "Busiest day", "value": _day(busiest[0]), "detail": _plural(busiest[1], _said(main_kind, sources)) if len(kinds) == 1 else _n(busiest[1], "record")})
    if streak[0] > 1:
        facts.append({"label": "Longest run", "value": f"{streak[0]:,} days in a row", "detail": f"{_day(streak[1])} to {_day(streak[2])}"})
    if ordered and main_kind not in DAY_KINDS:
        facts.append({"label": "Days with any", "value": f"{len(ordered):,}"})
    facts += _kind_facts(con, sources, kinds, there)
    con.close()
    return {"total": total, "kinds": kinds, "months": months, "hours": hours, "weekdays": weekdays, "recent": recent,
            "first": began if first else None, "last": _times(last[1], last[2], there, last[0])[0] if last else None, "facts": [f for f in facts if f]}


def _kind_facts(con, sources, kinds, there):
    """What's worth saying about each kind of record there is, from what its records carry."""
    q = ",".join("?" * len(sources))
    one = lambda sql, *a: con.execute(sql, (*sources, *a)).fetchone()
    out = []
    if "message" in kinds:
        mine, threads = one(f"select sum(is_me = '1'), count(distinct thread) from records where source in ({q}) and kind = 'message'")
        # None marked as yours: the export doesn't say who wrote what (not that you wrote nothing).
        if mine:
            out.append({"label": "Written by you", "value": f"{(mine or 0) / kinds['message']:.0%}", "detail": f"{(mine or 0):,} of {_plural(kinds['message'], 'message')}"})
        if threads:
            out.append({"label": "Conversations", "value": f"{threads:,}"})
    if "email" in kinds:
        mine, people = one(f"select sum(is_me = '1'), count(distinct case when is_me != '1' then author end) from records where source in ({q}) and kind = 'email'")
        if mine:
            out.append({"label": "Sent by you", "value": f"{(mine or 0):,}", "detail": f"of {_plural(kinds['email'], 'email')}"})
        if people:
            out.append({"label": "People who wrote to you", "value": f"{people:,}"})
    if "call" in kinds:
        secs, longest = one(f"select sum(cast(json_extract(meta, '$.seconds') as real)), max(cast(json_extract(meta, '$.seconds') as real)) from records where source in ({q}) and kind = 'call'")
        if secs:
            out.append({"label": "Time on calls", "value": _hours(secs)})
            row = one(f"select ts, thread_name, meta from records where source in ({q}) and kind = 'call' order by cast(json_extract(meta, '$.seconds') as real) desc limit 1")
            out.append({"label": "Longest call", "value": _hours(longest), "detail": ", ".join(x for x in [_day(_times("call", row[2], there, row[0])[0][:10]) if row[0] else "", f"with {row[1]}" if row[1] else ""] if x)})
    if "photo" in kinds or "video" in kinds:
        placed, fav, cams = one(f"select sum(json_extract(meta, '$.lat') is not null), sum(json_extract(meta, '$.favorite') in (1, 'true', '1')), count(distinct json_extract(meta, '$.camera')) "
                                f"from records where source in ({q}) and kind in ('photo', 'video')")
        n = kinds.get("photo", 0) + kinds.get("video", 0)
        if placed:
            out.append({"label": "With a place", "value": f"{placed / n:.0%}", "detail": f"{placed:,} of {n:,}"})
        if fav:
            out.append({"label": "Favorites", "value": f"{fav:,}"})
        if cams and cams > 1:
            out.append({"label": "Cameras", "value": f"{cams:,}", "detail": "phones and cameras they were taken with"})
    if "visit" in kinds:
        sites = set()
        for (url,) in con.execute(f"select url from records where source in ({q}) and kind = 'visit' and url is not null", sources):
            h = (urlparse(url).hostname or "").removeprefix("www.")
            if h:
                sites.add(h)
        out.append({"label": "Sites visited", "value": f"{len(sites):,}", "detail": _n(kinds["visit"], "page visit")})
    if "search" in kinds:
        distinct = one(f"select count(distinct lower(coalesce(title, text))) from records where source in ({q}) and kind = 'search'")[0]
        out.append({"label": "Different searches", "value": f"{distinct:,}", "detail": f"of {kinds['search']:,}"})
    if "app_usage" in kinds:
        secs, apps = one(f"select sum(cast(json_extract(meta, '$.seconds') as real)), count(distinct title) from records where source in ({q}) and kind = 'app_usage'")
        if secs:
            out.append({"label": "Screen time", "value": _hours(secs), "detail": f"in {_n(apps, 'app')}"})
    if "health_day" in kinds:
        avg, best, km = one(f"select avg(cast(json_extract(meta, '$.steps') as real)), max(cast(json_extract(meta, '$.steps') as real)), "
                            f"sum(cast(json_extract(meta, '$.distance_km') as real)) from records where source in ({q}) and kind = 'health_day'")
        if avg:
            out.append({"label": "Steps a day", "value": f"{avg:,.0f}", "detail": "on average"})
            row = one(f"select ts, meta from records where source in ({q}) and kind = 'health_day' order by cast(json_extract(meta, '$.steps') as real) desc limit 1")
            out.append({"label": "Most steps in a day", "value": f"{best:,.0f}", "detail": _day(_whole_day(*row))})
        if km:
            out.append({"label": "Walked and ran", "value": f"{km:,.0f} km"})
    if "commit" in kinds:
        repos = one(f"select count(distinct json_extract(meta, '$.repo')) from records where source in ({q}) and kind = 'commit'")[0]
        if repos:
            out.append({"label": "Repositories", "value": f"{repos:,}"})
    if "note" in kinds:
        words = sum(len((t or "").split()) for (t,) in con.execute(f"select text from records where source in ({q}) and kind = 'note'", sources))
        if words:
            out.append({"label": "Words written", "value": f"{words:,}", "detail": f"in {_n(kinds['note'], 'note')}"})
    if "ai_turn" in kinds:
        mine, sessions = one(f"select sum(is_me = '1'), count(distinct thread) from records where source in ({q}) and kind = 'ai_turn'")
        if sessions:
            out.append({"label": "Conversations", "value": f"{sessions:,}", "detail": f"{_n(mine or 0, 'prompt')} of yours"})
    if "event" in kinds:
        hours, allday = one(f"select sum(case when json_extract(meta, '$.all_day') in (1, 'true', '1') then 0 else (julianday(ts_end) - julianday(ts)) * 24 end), "
                            f"sum(json_extract(meta, '$.all_day') in (1, 'true', '1')) from records where source in ({q}) and kind = 'event' and ts_end is not null")
        if hours and hours > 0:
            out.append({"label": "Time in events", "value": _hours(hours * 3600), "detail": f"not counting {allday or 0:,} all-day ones"})
    if "document" in kinds:
        size = one(f"select sum(cast(json_extract(meta, '$.bytes') as real)) from records where source in ({q}) and kind = 'document'")[0]
        if size:
            out.append({"label": "Size", "value": f"{size / 1e6:,.0f} MB" if size >= 1e6 else f"{max(1, size / 1e3):,.0f} KB", "detail": f"in {_n(kinds['document'], 'document')}"})
    return out


if __name__ == "__main__":
    import sys
    corpus = Path(os.environ.get("CORPUS_DIR") or "corpus")
    print(json.dumps(glance(corpus / "corpus.db", sys.argv[1:]), indent=1))


# What a sample row says about a record, beyond its text: only these, from its meta.
SAMPLE_META = ("seconds", "direction", "type", "steps", "distance_km", "repo", "all_day", "location", "bytes", "ext", "product", "camera", "model", "artist", "album")
# And what a card draws besides (renderer/source_faces.tsx): whether it's done, whose book it is, how far a call or a night went...
CARD_META = SAMPLE_META + ("completed", "group", "status", "mode", "show", "duration", "author", "book_author", "progress", "asleep_min", "in_bed_min",
                           "flights", "active_kcal", "tool", "likes", "service", "engine", "amount", "currency", "merchant", "payer", "receiver", "action", "paid_for", "shared_in", "added_by", "from", "to", "place", "address", "city", "timezone", "tz")
# Kinds whose lines are part of what they say (a list, a page, a reply): their line breaks are kept on a card.
LINES = {"note", "document", "email", "ai_turn", "post", "highlight", "voice_memo", "comment"}


SAMPLE_COLS = "rowid, source, kind, ts, ts_end, author, is_me, thread, thread_name, title, text, url, meta"


def _sample(row, there, card=False):
    """A record as samples and cards show it: its words cut short, its times by the clock where you were, and only the meta
    that says what it is. card: with what a card draws too."""
    rowid, source, kind, ts, ts_end, author, is_me, thread, thread_name, title, text, url, meta = row
    m = _meta(meta)
    keep = {k: m[k] for k in SAMPLE_META if k in m and m[k] not in (None, "")}
    if m.get("lat") is not None:
        keep["place"] = True
    if card:
        fields = m.get("fields") if isinstance(m.get("fields"), dict) else {}
        given = {**fields, **_app_columns(kind, fields), **m}  # an iPhone app's own columns
        keep.update({k: given[k] for k in CARD_META if isinstance(given.get(k), (str, int, float, bool)) and given[k] != ""})
        if kind == "visit" and not url and re.match(r"https?://", str(fields.get("URL") or ""), re.I):
            url = fields["URL"]
        if kind == "app_usage_day" and isinstance(m.get("minutes"), dict):  # the apps used most that day, and all of it
            used = sorted(((a, n) for a, n in m["minutes"].items() if isinstance(n, (int, float)) and n > 0), key=lambda x: -x[1])
            keep.update(total=sum(n for _, n in used), apps=json.dumps(used[:5]))
    # Yours: marked so, or written by "me" (some sources say only that).
    mine = is_me in ("1", "true", "True") or (author or "").lower() == "me"
    words = _lines(text, 700) if card and kind in LINES else _snippet(text, 400)
    ts, ts_end = _times(kind, meta, there, ts, ts_end)
    return {"rowid": rowid, "source": source, "kind": kind, "ts": ts, "ts_end": ts_end, "author": None if mine else author, "is_me": mine,
            "thread": thread, "thread_name": thread_name, "title": _snippet(title, 200) or None, "text": words or None,
            "url": url, "meta": keep}


# iPhone apps' money, as the backup's reader leaves it: each app's own columns, under its own labels, to the names a card
# reads. Only these: another app's "Amount" could be anything.
VENMO = {"Amount": "amount", "Payer": "payer", "Receiver": "receiver", "Action": "action", "Status": "status", "Note": "paid_for"}
SPLITWISE = {"Cost": "amount", "Currency": "currency", "Expense Description": "paid_for", "Group Name": "shared_in", "Created By": "added_by"}


def _app_columns(kind, fields):
    if kind != "transaction":
        return {}
    names = VENMO if {"Payer", "Receiver", "Amount"} <= fields.keys() else SPLITWISE if {"Cost", "Expense Description"} <= fields.keys() else {}
    out = {to: str(fields[k]).strip() for k, to in names.items() if fields.get(k) not in (None, "")}
    if "added_by" in out:  # "Maya Chen (maya@example.com)": the name alone
        out["added_by"] = re.sub(r"\s*[(<]?\S+@\S+", "", out["added_by"]).strip()
    return out


def _meta(meta):
    try:
        m = json.loads(meta) if meta else {}
    except ValueError:
        return {}
    return m if isinstance(m, dict) else {}


def _lines(s, n):
    """A record's words cut short, its line breaks kept (no more than one empty line in a row)."""
    s = re.sub(r"\n{3,}", "\n\n", "\n".join(" ".join(x.split()) for x in (s or "").splitlines())).strip()
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


# Records a card shows as a picture, with no words needed.
PICTURE_KINDS = {"photo", "video"}
# Kinds worth a card when they've something in them; others show only when none of these turned up.
GOOD_KINDS = {"message", "note", "event", "song", "listen", "media", "search", "call", "ai_turn", "commit", "reminder", "health_day", "post",
              "comment", "trip", "saved", "visit", "voice_memo", "transaction", "app_usage", "app_usage_day", "sleep", "highlight", "book", "command",
              "document", "place", "place_visit", "directions"}


# An attachment written into a record's words ("[attachment: IMG_0042.jpeg (image/jpeg)]"): on a card it reads as broken.
ATTACHMENT = re.compile(r"\[attachment:[^\]]*\]", re.I)


def _worth_a_card(kind, title, text, mine):
    """0: nothing to show (no words, or not something you did); 1: shows; 2: shows well (a message with something in
    it, not "ok"; an email you wrote, not a store's). Words with an attachment written into them only show if there's
    nothing better, and not at all when there's little else in them."""
    if kind in NOT_ACTIVITY:
        return 0
    if kind in PICTURE_KINDS:
        return 2
    raw = f"{title or ''} {text or ''}"
    words = " ".join(ATTACHMENT.sub(" ", raw).split())
    if len(words) < 3:
        return 0
    if ATTACHMENT.search(raw):
        return 1 if len(words) >= 24 else 0
    if kind == "message":
        return 2 if 12 <= len(words) <= 240 else 1
    if kind in ("email", "ai_turn"):  # one you wrote, not a store's mail or an AI's reply
        return 2 if mine else 1
    if kind == "note":
        return 2 if len(words) >= 20 else 1
    return 2 if kind in GOOD_KINDS else 1


# What a card shows beside its record, so it looks like the thing it holds: how many to look through on each side, how far
# away in time (days), and how they go together (the same conversation, list or repository; or just the same source).
BESIDE = {"message": (6, 0.5, "thread"), "ai_turn": (3, 2, "thread"), "commit": (8, 60, "thread"), "reminder": (6, 400, "thread"), "command": (4, 1, "source"),
          "search": (8, 14, "source"), "event": (12, 1.5, "source"), "photo": (30, 4, "source"), "video": (30, 4, "source")}


def _when(ts):
    try:
        t = dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)
    except (ValueError, AttributeError):
        return None


def _beside(con, r, picture=None):
    """The records shown with a card's record: the messages round it, the photos from the same days, the commits before and
    after it, that day's other events... A few rows either side of it, by the indexes on conversation and time and on source
    and time (the + keeps SQLite from another index, whose rows it would have to read through), so it takes no longer in a
    library of millions."""
    rowid, source, kind, ts, thread = r[0], r[1], r[2], r[3], r[7]
    if kind == "app_usage":  # a session: its day's, which has every app
        return con.execute(f"select {SAMPLE_COLS} from records where source = ? and ts = ? and +kind = 'app_usage_day' limit 1", (source, f"{ts[:10]}T00:00:00Z")).fetchall()
    t = _when(ts)
    if kind not in BESIDE or not t:
        return []
    n, days, by = BESIDE[kind]
    if by == "thread" and not thread:
        return []
    same, args = ("thread = ? and +source = ?", (thread, source)) if by == "thread" else ("source = ?", (source,))
    kinds = "('photo', 'video')" if kind in PICTURE_KINDS else "(?)"
    of = () if kind in PICTURE_KINDS else (kind,)
    near = lambda x: (t + dt.timedelta(days=x)).strftime("%Y-%m-%dT%H:%M:%S")  # noqa: E731
    side = lambda op, a, b, order: con.execute(  # noqa: E731
        f"select {SAMPLE_COLS} from records where {same} and ts >= ? and ts <= ? and +kind in {kinds} and (ts {op} ? or rowid {op} ?) order by ts {order}, rowid {order} limit ?",
        (*args, a, b, *of, ts, rowid, n)).fetchall()
    before = [x for x in side("<", near(-days), ts, "desc") if (x[3], x[0]) < (ts, rowid)]
    after = [x for x in side(">", ts, near(days), "asc") if (x[3], x[0]) > (ts, rowid)]
    if kind in PICTURE_KINDS:
        return _different(con, r, before, after, picture)
    if kind == "message":  # one stretch of it, up to three each way: a pause of some hours ends it
        def run(rows):
            out, last = [], t
            for x in rows:
                at = _when(x[3])
                if not at or abs((at - last).total_seconds()) > 3 * 3600:
                    break
                last = at
                if (x[10] or x[9] or "").strip():
                    out.append(x)
            return out[:3]
        return run(before) + run(after)
    if kind in ("search", "command", "reminder", "commit"):  # different ones: the same word looked up twice is one
        seen, out = {_said_once(r)}, []
        for x in (before if kind in ("search", "command") else [y for pair in zip_longest(before, after) for y in pair if y]):
            if _said_once(x) and _said_once(x) not in seen:
                seen.add(_said_once(x))
                out.append(x)
        return out[:3 if kind == "commit" else 4]
    return before + after


def _said_once(x):
    return " ".join((x[9] or x[10] or "").lower().split())


def _different(con, r, before, after, picture):
    """Up to three more photos from the same days, each with a picture here, none of them the same moment again (a burst,
    a second try): an hour apart if there are any, else closer. No screenshots. A few are looked at, no more: each look
    is a search of a folder."""
    if not picture:
        return []
    file = lambda m: next((x for x in m.get("files") or [] if isinstance(x, str)), None)  # noqa: E731
    rows = [(x, _when(x[3]), _meta(x[12])) for x in before + after]
    rows = [(x, t, m) for x, t, m in rows if t and not m.get("screenshot")]
    out, times, files, looks = [], [_when(r[3])], {file(_meta(r[12]))}, {}
    for gap in (3600, 600, 60):
        for x, t, m in rows:
            if len(out) == 3:
                return out
            if x in out or (file(m) and file(m) in files) or any(abs((t - y).total_seconds()) < gap for y in times):
                continue
            if x[0] not in looks:
                if len(looks) == 12:
                    return out
                rid = con.execute("select id from records where rowid = ?", (x[0],)).fetchone()[0]
                looks[x[0]] = picture(x[1], rid, m)
            if looks[x[0]]:
                out.append(x)
                times.append(t)
                files.add(file(m))
    return out


def _people(con, keys, rnd, n=7):
    """A few of your contacts, for a source of nothing else: picked at random, each with a name."""
    out, seen = [], set()
    counts = [(k, con.execute("select count(*) from records where kind = 'contact' and source = ?", (k,)).fetchone()[0]) for k in keys]
    k, total = max(counts, key=lambda x: x[1], default=(None, 0))
    for i in rnd.sample(range(total), min(total, n * 3)):
        r = con.execute(f"select {SAMPLE_COLS} from records where kind = 'contact' and source = ? order by rowid limit 1 offset ?", (k, i)).fetchone()
        name = (r[9] or "").strip() if r else ""
        if name and name.lower() not in seen and re.match(r"\w", name) and "@" not in name:
            seen.add(name.lower())
            out.append(r)
    return sorted(out, key=lambda x: " " not in x[9].strip())[:n]  # people, by their full names, before a shop's or a first name


def cards(db_path, groups, tries=12, seed=None, picture=None):
    """A record for each source's card (the Collected tab), picked at random from all of its records: places in time,
    which the source-and-time index finds without reading the rest. Of a few tried, the first that shows well, else
    the best that shows at all. A photo or video counts only when `picture(source, id, meta)` says there's a picture of
    it on this Mac. After it, what its card shows with it (_beside). {source id: manifest keys} in, {source id: [record,
    ...]} out ([] when none shows)."""
    import random
    rnd = random.Random(seed)
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=10)
    there = zones.then(db_path)
    out = {}
    for sid, keys in groups.items():
        counts = [(k, con.execute("select count(*) from records where source = ? and ts is not null", (k,)).fetchone()[0]) for k in keys]
        counts = [(k, n) for k, n in counts if n]
        total = sum(n for _, n in counts)
        found, seen = [], set()
        for _ in range(tries if total else 0):
            i = rnd.randrange(total)
            for k, n in counts:
                if i < n:
                    break
                i -= n
            r = con.execute(f"select {SAMPLE_COLS} from records where source = ? and ts is not null order by ts limit 1 offset ?", (k, i)).fetchone()
            if not r or r[0] in seen:
                continue
            seen.add(r[0])
            mine = r[6] in ("1", "true", "True") or (r[5] or "").lower() == "me"
            worth = _worth_a_card(r[2], r[9], r[10], mine)
            if worth == 2 and r[2] == "transaction" and "Friend Name" in (_meta(r[12]).get("fields") or {}):
                worth = 1  # Splitwise's balance with a friend: an expense, if there is one
            if worth and r[2] in PICTURE_KINDS:
                rid = con.execute("select id from records where rowid = ?", (r[0],)).fetchone()[0]
                m = _meta(r[12])
                worth = (1 if m.get("screenshot") else worth) if picture and picture(r[1], rid, m) else 0
            if worth:
                found.append((worth, r))
                if worth == 2:
                    break
        best = max(found, key=lambda x: x[0], default=None)
        rows = [best[1], *_beside(con, best[1], picture)] if best else _people(con, keys, rnd)
        if rows and rows[0][2] == "app_usage" and len(rows) > 1:  # the day, not one of its sessions
            rows = rows[1:]
        out[sid] = [_card(con, r, there, picture) for r in rows]
    con.close()
    return out


def _card(con, r, there, picture):
    """A record for a card: as a sample, with what its card draws; for mail and calls, who they were with; for a message
    with a picture on this Mac, that it has one."""
    s = _sample(r, there, card=True)
    if r[2] in ("email", "call") or (r[2] == "message" and "files" in (r[12] or "")):
        rid, people = con.execute("select id, participants from records where rowid = ?", (r[0],)).fetchone()
        if r[2] != "message":
            s["meta"].pop("to", None)
            if people:
                s["meta"]["with"] = _snippet(people, 200)
        elif picture and picture(r[1], rid, _meta(r[12])):
            s["meta"]["picture"] = True
    return s


def samples(db_path, sources, mode="years", limit=12, after=None, q="", seed=None):
    """Records to show as they are: spread across the years (a few from each, picked at random), the latest, a
    random handful, or every one, newest first, a page at a time (mode "all", after what the last page says it left off at, and an optional search): there,
    the ones with no time and the ones that aren't something you did (a contact, what an ad network guessed) come too, last."""
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=10)
    qs = ",".join("?" * len(sources))
    where, args = f"source in ({qs})", list(sources)
    if mode != "all":
        where += f" and ts is not null and kind not in ({','.join('?' * len(NOT_ACTIVITY))})"
        args += sorted(NOT_ACTIVITY)
        if not con.execute(f"select 1 from records where {where} limit 1", args).fetchone():  # nothing dated: some of what there is
            mode, where, args = "all", f"source in ({qs})", list(sources)
    cols = SAMPLE_COLS
    if q.strip():
        where += " and (" + " or ".join(f"{c} like ? escape '\\'" for c in ("title", "text", "thread_name", "author")) + ")"
        like = "%" + re.sub(r"([%_\\])", r"\\\1", q.strip()) + "%"  # "100%" and "_" as typed, not wildcards
        args += [like] * 4
    if mode == "recent" or mode == "all":
        # Each source's next few, by its own index, then put together: a page costs the same however far down it is. The ones with no
        # time come last.
        one, rest = where.replace(f"source in ({qs})", "source = ?", 1), args[len(sources):]

        def page(more, at, order, n):
            found = [r for s in sources for r in con.execute(f"select {cols} from records where {one} and {more} order by {order} limit ?", (s, *rest, *at, n))]
            return sorted(found, key=lambda r: (r[3] or "", r[0]), reverse=True)[:n]
        ts, rowid = after or (None, None)
        rows = [] if after and not ts else page("ts <= ? and (ts < ? or rowid < ?)", (ts, ts, rowid), "ts desc, rowid desc", limit) if ts \
            else page("ts is not null", (), "ts desc, rowid desc", limit)
        if len(rows) < limit:
            last = rowid if after and not ts else None
            rows += page("ts is null" + (" and rowid < ?" if last else ""), (last,) if last else (), "rowid desc", limit - len(rows))
    elif mode == "random":
        rows = con.execute(f"select {cols} from records where {where} order by random() limit ?", (*args, limit)).fetchall()
        rows.sort(key=lambda r: r[3], reverse=True)
    else:  # a few from each year, oldest year first, so the sample reads as a life
        import random
        rnd = random.Random(seed)
        years = [(y, n) for y, n in con.execute(f"select substr(ts, 1, 4) y, count(*) from records where {where} group by y order by y", args) if y and y.isdigit()]
        each = max(1, -(-limit // max(1, len(years))))  # rounded up: a short history gets more from each year
        rows = []
        # Random places in each year's records, by time (the index on source and time finds them without a full read).
        for y, n in years[-limit:]:
            for k in sorted(rnd.sample(range(n), min(each, n))):
                rows += con.execute(f"select {cols} from records where {where} and ts >= ? and ts < ? order by ts limit 1 offset ?",
                                    (*args, f"{y}-", f"{int(y) + 1}-", k)).fetchall()
        rows.sort(key=lambda r: r[3])
    total = con.execute(f"select count(*) from records where {where}", args).fetchone()[0] if mode == "all" and not after else None  # counted once, not for each page
    con.close()
    there = zones.then(db_path)
    return {"rows": [_sample(r, there) for r in rows], "total": total, "after": [rows[-1][3], rows[-1][0]] if rows else None}
