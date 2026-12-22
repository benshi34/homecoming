"""Your collection (bridge.py collection): every collected source at once, for the Sources page's Collected tab.

For each source, how many records and of what (its main kind, when one is most of them), how many each year (each month,
when it covers a year or two), its first
and last day, and one thing worth saying (its longest run of days in a row, or its busiest day). For the library as a
whole, what its achievements are worked out from (shared/collection.ts): messages, photos and emails, the hours and days you
sent messages, and the first and last day of anything.

One pass over the records the sources hold, read-only, in this Mac's own time zone, as glance.py counts them (Health's
raw samples, contacts, ads and the like aren't something you did and aren't counted).

  python3 bridge.py collection < {"groups": {"imessage": ["imessage"], "google": ["gmail", "google_activity"]}}"""

import collections
import datetime as dt
import sqlite3

from glance import DAY_KINDS, NOT_ACTIVITY, _day, _plural, _streak, _whole_day, _word

# A kind that is this much of a source's records names what it holds ("412,880 messages"); otherwise "records".
MAIN_SHARE = 0.6


def _fact(days, main_kind):
    """One thing worth saying about a source: a long run of days in a row, else its busiest day, else a short run."""
    streak = _streak(sorted(days))
    busiest = max(days.items(), key=lambda x: x[1]) if days and main_kind not in DAY_KINDS else None
    run = {"label": "Longest run", "value": f"{streak[0]:,} days in a row", "detail": f"{_day(streak[1])} to {_day(streak[2])}"} if streak[0] > 1 else None
    if run and streak[0] >= 30:
        return run
    if busiest and busiest[1] > 1:
        return {"label": "Busiest day", "value": _day(busiest[0]), "detail": _plural(busiest[1], main_kind)}
    return run


def collection(db_path, groups):
    keys = sorted({k for ks in groups.values() for k in ks})
    if not keys:
        return {"sources": {}, "records": 0, "messages": 0, "photos": 0, "emails": 0, "mine": {"messages": 0, "hours": [0] * 24, "streak": [0, None, None]}, "first": None, "last": None}
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=10)
    con.create_function("whole_day", 2, _whole_day)
    q = ",".join("?" * len(keys))
    where = f"source in ({q}) and ts is not null and kind not in ({','.join('?' * len(NOT_ACTIVITY))})"
    args = [*keys, *sorted(NOT_ACTIVITY)]
    dated = f"kind in ({','.join(repr(k) for k in sorted(DAY_KINDS))}) or length(ts) = 10 or (kind = 'event' and json_extract(meta, '$.all_day') = 1)"
    day = f"case when {dated} then whole_day(ts, meta) else date(ts, 'localtime') end"

    # Per manifest key: its kinds, and its days.
    kinds = collections.defaultdict(collections.Counter)
    days = collections.defaultdict(collections.Counter)
    for source, kind, d, n in con.execute(f"select source, kind, {day} d, count(*) from records where {where} group by source, kind, d", args):
        kinds[source][kind] += n
        if d:
            days[source][d] += n

    # The messages you sent: the days (for the longest run) and the hours (for when you write).
    hours, sent_days = [0] * 24, collections.Counter()
    mine = f"source in ({q}) and ts is not null and kind = 'message' and is_me = 1"
    for d, h, timed, n in con.execute(f"select {day} d, cast(strftime('%H', ts, 'localtime') as integer) h, not coalesce(({dated}), 0) t, count(*) "
                                      f"from records where {mine} group by d, h, t", keys):
        if d:
            sent_days[d] += n
        if timed and h is not None:
            hours[h] += n
    con.close()

    out, every = {}, collections.Counter()
    first = last = None
    for sid, ks in groups.items():
        k = collections.Counter()
        dd = collections.Counter()
        for key in ks:
            k.update(kinds.get(key, {}))
            dd.update(days.get(key, {}))
        total = sum(k.values())
        if not total:
            continue
        every.update(k)
        main_kind, main_n = k.most_common(1)[0]
        one, many = _word(main_kind) if main_n >= MAIN_SHARE * total else ("record", "records")
        if main_kind == "media" and sid == "spotify":
            one, many = "play", "plays"  # songs and podcasts, played (media is YouTube's videos watched too)
        years, months = collections.Counter(), collections.Counter()
        for d, n in dd.items():
            years[d[:4]] += n
            months[d[:7]] += n
        ordered = sorted(dd)
        if ordered:
            first = min(first or ordered[0], ordered[0])
            last = max(last or ordered[-1], ordered[-1])
        out[sid] = {"total": total, "count": main_n if one != "record" else total, "unit": [one, many], "years": dict(sorted(years.items())),
                    "first": ordered[0] if ordered else None, "last": ordered[-1] if ordered else None, "fact": _fact(dd, main_kind)}
        # A year or two of it: a bar a month says more than one or two bars a year.
        if years and int(max(years)) - int(min(years)) <= 1:
            out[sid]["months"] = dict(sorted(months.items()))
    streak = _streak(sorted(sent_days))
    return {"sources": out, "records": sum(every.values()), "messages": every.get("message", 0), "photos": every.get("photo", 0), "emails": every.get("email", 0),
            "mine": {"messages": sum(sent_days.values()), "hours": hours, "streak": [streak[0], streak[1], streak[2]]}, "first": first, "last": last}


if __name__ == "__main__":
    import json
    import os
    import sys
    from pathlib import Path
    db = Path(os.environ.get("CORPUS_DIR", ".")) / "corpus.db"
    print(json.dumps(collection(db, json.load(sys.stdin)["groups"]), indent=1))
