"""The time zone a moment was in: where you were then, whatever zone this Mac is in today.

Most records keep only a UTC moment. Your iPhone says where you were each day (Health's daily records, and the photos
and screenshots it took), and from now on the zones this Mac has been in say so too (UMP_ZONES, the app's own list).
zones_by_day reads the first; Zones is how the training sets and Query a Past You use it, carrying the last known day on
for ever. Then is how everything else does (Explore, the stream, a source's cards, Ask): a day's zone lasts a week with
nothing newer to say otherwise, then it's the zone you usually were in around that time of your life.

    zones.then(corpus.db)        the library's Then
        .zone(t)                 the zone an aware datetime was in
        .on(day)                 the one a day was in
    zones.shown(ts, then)        a record's time by the clock it had, with its offset
"""

import hashlib
import json
import os
import re
import sqlite3
import tempfile
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

VERSION = 1  # bump when the rules change, so a kept table isn't used
OFFSET_ZONES = {'GMT-0300': 'America/Halifax', 'GMT-0400': 'America/New_York', 'GMT-0500': 'America/New_York',
                'GMT-0600': 'America/Chicago', 'GMT-0700': 'America/Los_Angeles', 'GMT-0800': 'America/Los_Angeles',
                'GMT+0000': 'Europe/London', 'GMT+0100': 'Europe/London', 'GMT+0200': 'Europe/Madrid',
                'GMT+0530': 'Asia/Kolkata', 'GMT+0700': 'Asia/Bangkok', 'GMT+0800': 'Asia/Shanghai', 'GMT+0900': 'Asia/Seoul'}


def local_zone():
    """The zone this Mac is in now (UMP_TZ to change it)."""
    name = os.environ.get("UMP_TZ")
    if not name:
        try:  # /etc/localtime -> /var/db/timezone/zoneinfo/America/Los_Angeles
            name = str(Path("/etc/localtime").resolve()).split("zoneinfo/", 1)[1]
        except (IndexError, OSError):
            name = "UTC"
    return named_zone(name) or ZoneInfo("UTC")


def named_zone(name):
    """'Asia/Tokyo' as a ZoneInfo; None when it's no zone."""
    try:
        return ZoneInfo(str(name)) if name else None
    except Exception:  # noqa: BLE001 - not a name, a folder's, one with a null in it: each fails its own way
        return None


def zone_of(tz):
    """A record's own time zone: 'Asia/Tokyo', or Photos' 'GMT-0500'; None if it has none we can read."""
    m = re.fullmatch(r"GMT([+-])(\d\d):?(\d\d)", str(tz)) if tz else None
    if m:
        return timezone((1 if m.group(1) == "+" else -1) * timedelta(hours=int(m.group(2)), minutes=int(m.group(3))))
    return named_zone(tz)


# ---------------------------------------------------------------- what the iPhone says

def _meta(meta):
    try:
        m = json.loads(meta) if meta else {}
    except ValueError:
        return {}
    return m if isinstance(m, dict) else {}


def _day(ts):
    """A record's day as written, or None when it isn't one."""
    try:
        return date.fromisoformat(ts[:10]).isoformat()
    except (TypeError, ValueError):
        return None


def zones_by_day(con, zone_for=lambda offset, noon, yours: OFFSET_ZONES.get(offset)):
    """The device's time zone for each day it recorded one: Health's daily records, then photos. zone_for: the zone a
    photo's offset (GMT-0500) stands for, when no day near it says (yours: the zones you've been in, commonest first)."""
    named = {}
    for ts, meta in con.execute("select ts, meta from records where kind='health_day'"):
        tz = _meta(meta).get('tz')
        if named_zone(tz) and _day(ts):
            named[_day(ts)] = tz
    photos = defaultdict(Counter)
    first_in = {}  # (day, zone) → the first moment a photo was taken there that day
    for ts, meta in con.execute("select ts, meta from records where kind='photo' and source='photos'"):
        m = _meta(meta)
        day, tz = _day(ts), m.get('timezone')
        tz = 'GMT+0000' if tz == 'GMT' else tz
        # The phone's own photos and screenshots say where it was; one saved out of Messages says where the sender was.
        if day and zone_of(tz) and (m.get('imported_by') or 'Camera') in ('Camera', 'SpringBoard'):
            photos[day][tz] += 1
            try:
                at = datetime.fromisoformat(ts.replace('Z', '+00:00'))
                if at.tzinfo is None:
                    continue
                at = at.astimezone(timezone.utc)
            except (ValueError, OverflowError):
                continue
            first_in[day, tz] = min(first_in.get((day, tz), at), at)
    for day, counts in photos.items():
        names = [z for z in counts if not z.startswith('GMT')]
        if day not in named and names:
            named[day] = max(names, key=counts.get)
    known, yours = sorted(named), [z for z, _ in Counter(named.values()).most_common()]
    for day, counts in photos.items():
        if day in named:
            continue
        offset = max(counts, key=counts.get)
        want = zone_of(offset).utcoffset(None)
        noon = datetime.fromisoformat(day) + timedelta(hours=12)
        i = bisect_left(known, day)
        near = [known[j] for j in (i - 1, i) if 0 <= j < len(known) and abs((datetime.fromisoformat(known[j]) - noon).days) <= 10]
        zone = next((named[d] for d in near if ZoneInfo(named[d]).utcoffset(noon) == want), None) or zone_for(offset, noon, yours)
        if zone:
            named[day] = zone
    days = sorted(named)
    for a, b, c in zip(days, days[1:], days[2:]):  # a one-day blip between two days of one zone is a stray photo
        if named[a] == named[c] != named[b] and (datetime.fromisoformat(c) - datetime.fromisoformat(a)).days <= 3:
            named[b] = named[a]
    # A travel day has two zones. The first photo taken in the new one, that day or the day before, says when it began.
    starts = {}
    for a, b in zip(days, days[1:]):
        if named[a] != named[b]:
            eve = (datetime.fromisoformat(b) - timedelta(days=1)).date().isoformat()
            moments = [first_in[k] for k in ((eve, named[b]), (b, named[b])) if k in first_in]
            if moments:
                starts[b] = min(moments)
    return named, starts


class Zones:
    """The zone a moment is shown in: the device's zone for that day, carried from the last known day, else the default.
    On a day the zone changed, `starts` says when (the first photo taken in the new zone); before it, the old zone holds."""

    def __init__(self, days, default, starts=None):
        self.days = dict(sorted(days.items()))
        self.keys = list(self.days)
        self.default = default
        self.starts = starts or {}
        self.cache = {}

    def zone(self, at):
        key = self.default
        if self.keys:
            j = max(bisect_right(self.keys, at.date().isoformat()) - 1, 0)
            key = self.days[self.keys[j]]
            if self.keys[j] in self.starts and at < self.starts[self.keys[j]] and j > 0:  # the new zone hasn't begun yet
                key = self.days[self.keys[j - 1]]
            elif j + 1 < len(self.keys) and self.keys[j + 1] in self.starts and at >= self.starts[self.keys[j + 1]]:  # or it already has
                key = self.days[self.keys[j + 1]]
        if key not in self.cache:
            self.cache[key] = ZoneInfo(key)
        return self.cache[key]

    def runs(self):
        out = []
        for day, zone in self.days.items():
            if not out or out[-1][1] != zone:
                out.append([day, zone])
        return out


# ---------------------------------------------------------------- where you were, moment by moment

HOLD = 7  # days a day's zone lasts when nothing newer says otherwise
BRIDGE = 30  # two days in one zone no further apart than this: so was the time between them
MACS_WORD = 30  # days of the iPhone's word it takes to say where you live over the Mac's zone (a trip's photos alone don't)


def zone_at_offset(offset, noon, yours):
    """The zone a photo's offset stood for that day: one of yours that had it then, else a common one (New York's is
    GMT-0500 in winter only), else the offset itself."""
    want = zone_of(offset).utcoffset(None)
    for name in (*yours, *OFFSET_ZONES.values(), "America/Denver"):
        if ZoneInfo(name).utcoffset(noon) == want:
            return name
    hours = want.total_seconds() / 3600
    name = f"Etc/GMT{-int(hours):+d}"  # its sign is the other way round
    return name if hours == int(hours) and named_zone(name) else None


def macs_zones(text=None):
    """The zones this Mac has been in, as the app has noted them since it was first opened: [(from when, zone)]."""
    out = []
    try:
        for at, zone in json.loads(text if text is not None else os.environ.get("UMP_ZONES") or "[]"):
            t = datetime.fromisoformat(str(at).replace("Z", "+00:00"))
            if named_zone(zone) and t.tzinfo:
                out.append((t.timestamp(), str(zone)))
    except (TypeError, ValueError):
        return []
    return sorted(out)


def _midnight(day, a, b):
    """When a day began, between the old zone's midnight and the new one's."""
    at = datetime(day.year, day.month, day.day)
    return sum(at.replace(tzinfo=ZoneInfo(z)).timestamp() for z in (a, b)) / 2


def _usual(days, home):
    """usual(day) -> the zone you were in most around then: by days, each counting for less the further off it is (people
    move; a year away counts a quarter, so a trip's days don't outweigh the months around it). With few days to go by,
    home, the Mac's."""
    months = Counter((int(d[:4]) * 12 + int(d[5:7]), z) for d, z in days.items())
    kept = {}

    def usual(day):
        m = day.year * 12 + day.month
        if m not in kept:
            score = Counter()
            for (at, zone), n in months.items():
                score[zone] += n / (12 + abs(at - m)) ** 2
            score[home] += MACS_WORD * sum(score.values()) / max(1, len(days))
            kept[m] = max(sorted(score), key=score.get)
        return kept[m]
    return usual


def runs(days, starts, macs, home):
    """[(from when, zone)], the first since ever: each day the iPhone knows, a week after it, and the usual zone between.
    The Mac moving is news too: it holds until the iPhone's next day; and once its zones are known, they're what's
    usual."""
    usual = _usual(days, home)
    known = sorted((date.fromisoformat(d), z) for d, z in days.items())
    begins = []
    for i, (d, z) in enumerate(known):
        at = starts[d.isoformat()].timestamp() if d.isoformat() in starts else _midnight(d, known[i - 1][1] if i else z, z)
        begins.append(max([at, *begins[-1:]]))
    marks = []

    def between(lo, hi, day, last):
        """From when nothing's known (a day, at lo) to hi: the Mac's zone if it's been noted, else the usual one, by the month."""
        noted = [z for t, z in macs if t <= lo]
        if noted:
            marks.append((lo, noted[-1]))
            return
        while True:
            marks.append((lo, usual(day)))
            day = date(day.year + day.month // 12, day.month % 12 + 1, 1)
            if not last or day >= last:
                return
            lo = max(lo, _midnight(day, marks[-1][1], usual(day)))
            if lo >= hi or any(t <= lo for t, _ in macs):
                return

    marks.append((float("-inf"), usual(known[0][0]) if known else home))
    marks += [(t, z) for t, z in macs if not begins or t < begins[0]]
    for i, (d, z) in enumerate(known):
        start = begins[i]
        after, end = known[i + 1] if i + 1 < len(known) else (None, None), begins[i + 1] if i + 1 < len(known) else float("inf")
        marks.append((start, z))
        gap = (after[0] - d).days if after[0] else None
        if gap is None or gap > (BRIDGE if after[1] == z else HOLD):
            quiet = d + timedelta(days=HOLD + 1)
            at = _midnight(quiet, z, z)
            if at < end:
                between(at, end, quiet, after[0])
        # The Mac's first noted zone isn't a move: it counts from the day after.
        marks += [(t, m) for j, (t, m) in enumerate(macs) if (start if j else _midnight(d + timedelta(days=1), z, z)) <= t < end]
    out = []
    for at, zone in sorted(marks, key=lambda x: x[0]):
        at = at if at == float("-inf") else at // 900 * 900  # a whole quarter of an hour, as records are counted by (glance.py)
        if out and out[-1][0] == at:
            out.pop()
        if not out or out[-1][1] != zone:
            out.append((at, zone))
    return out


class Then:
    """The zone each moment was in, from runs()."""

    def __init__(self, runs):
        self.runs = [(at, str(z)) for at, z in runs]
        self.starts = [at for at, _ in self.runs[1:]]
        self.zones = [ZoneInfo(z) for _, z in self.runs]

    def zone(self, t):
        return self.zones[bisect_right(self.starts, t.timestamp())]

    def on(self, day):
        """The zone a day was in (at its noon)."""
        return self.zone(datetime(day.year, day.month, day.day, 12, tzinfo=self.zone(datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc))))

    def only(self):
        """The one zone everything here was in, or None."""
        names = {z for _, z in self.runs}
        return names.pop() if len(names) == 1 else None

    def stamp(self, lo=None, hi=None):
        """What a cache keeps to know it's still these zones: between two moments, when it's about only those."""
        i = bisect_right(self.starts, lo.timestamp()) if lo else 0
        j = bisect_left(self.starts, hi.timestamp()) if hi else len(self.starts)
        return hashlib.sha1(json.dumps([self.runs[i][1], self.runs[i + 1:j + 1]]).encode()).hexdigest()[:16]


_made = {}  # this run's, by what each was made from


def then(db, here=None, cache=None):
    """The Then of a library as it is now, on a Mac that's here. Its photos are read once for each state of it: what was
    made is kept in cache (Explore's: UMP_EXPLORE_CACHE, else the temp folder) with the database's own stamp."""
    macs = macs_zones()
    home = macs[0][1] if macs else str(here or local_zone())
    try:
        st = Path(db).stat()
    except OSError:
        return Then(runs({}, {}, macs, home))
    key = hashlib.sha1(json.dumps([VERSION, str(db), st.st_mtime_ns, st.st_size, macs, home]).encode()).hexdigest()[:16]
    if key in _made:
        return _made[key]
    folder = Path(cache or os.environ.get("UMP_EXPLORE_CACHE") or Path(tempfile.gettempdir()) / "ump-explore")
    file = folder / f"zones-{key}.json"
    try:
        _made[key] = Then([(float("-inf") if at is None else at, z) for at, z in json.loads(file.read_text())])
        return _made[key]
    except (OSError, ValueError, TypeError, KeyError):
        pass
    try:
        with closing(sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=10)) as con:
            days, starts = zones_by_day(con, zone_at_offset)
    except sqlite3.Error:  # no library there to read yet
        return Then(runs({}, {}, macs, home))
    soon = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()
    days = {d: z for d, z in days.items() if "1990" <= d <= soon and d != "2001-01-01"}  # not a clock never set
    made = _made[key] = Then(runs(days, starts, macs, home))
    try:
        folder.mkdir(parents=True, exist_ok=True)
        for old in folder.glob("zones-*.json"):
            old.unlink(missing_ok=True)
        tmp = folder / f"zones-{key}.{os.getpid()}.tmp"
        tmp.write_text(json.dumps([[None if at == float("-inf") else at, z] for at, z in made.runs]))
        tmp.replace(file)
    except OSError:
        pass
    return made


def shown(ts, there, tz=None):
    """A record's time as the window is given it: by the clock it had, with its offset ("2024-02-14T22:05:00-06:00"), in
    the record's own zone (tz) if it has one, else the one you were in. A day with no time is only that day."""
    if not isinstance(ts, str) or re.fullmatch(r"\d{4}-\d\d-\d\d(T00:00:00)?", ts):
        return ts
    try:
        t = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        t = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
        return t.astimezone(zone_of(tz) or there.zone(t)).isoformat()
    except (ValueError, OverflowError):
        return ts
