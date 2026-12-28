"""Apple Health from its own export: iPhone > Health > your picture > Export All Health Data, a zip holding
apple_health_export/export.xml (every reading Health has, a <Record> a line), export_cda.xml (the same again, as a clinic's
document), workout-routes/*.gpx and electrocardiograms/*.csv. In other languages the xml has another name, so it's told by
what's in it (its root, <HealthData>). imports.py runs health_export() over corpus/imports/ with its other readers.

Two sources, in the words and fields of health.py, which reads an iPhone backup's Health (its functions write both):
- health_export: a record for each day, night's sleep, height or weight, workout (its route's start, end and length on it)
  and ECG (what it found, not its trace);
- health_export_samples: readings. An export has tens of millions, so they aren't kept one by one: a type's readings from one
  app in one hour are one record (their total, or average, lowest and highest, and how many). One alone in its hour, a stage of
  sleep and a day's Activity rings are as recorded. What that leaves out is counted in corpus/left_out.

A source of its own rather than more of health: health.py writes that file whole from the backup, and an export can come in
before or after one. Both read the same Health database, so when the person has both, build_index.py leaves out of the library
what the backup already has (in_the_backup: its days, nights, measurements and workouts one by one, its readings over all the
time it covers), whichever was read last; and with the backup's data gone, the export's is all there again. Two exports are told
apart the same way: the newest is read first, and an older one adds only what that one lacks.

How it's read:
- expat reads the xml as it's unpacked, a MB at a time. Its DOCTYPE is dropped before the parser sees it, so nothing it declares
  can be expanded or fetched (and iOS 16's, which isn't valid XML, does no harm). A line that can't be parsed is counted and
  the reader goes on from the next one; a file cut short is read up to there.
- Readings go through a temporary SQLite database on the library's disk, to put them in order: an exact copy (Eight Sleep writes
  each twice) is then next to the first, whatever the file's order, without holding them all in memory.
- A day is the reading's own: by the offset its time has ("2024-01-05 08:12:33 -0800"). iOS writes them all by the clock the
  phone was on when it exported, wherever you were, so a day has no meta.tz here (elsewhere that says where you were).
- An iPhone and a Watch both count the same steps (distance, floors, energy too). They're not added up: a day starts from the
  device or app that counted most, and another's readings are added only where that one has none within 10 minutes (the Watch
  was charging, the phone stayed at home). A night is the device's or app's that recorded most sleep.
- Units are converted: miles, feet, pounds, kilojoules, "Cal" (a kilocalorie). A day's figure in a unit not known here isn't
  guessed: it's counted, and its readings are in the samples as they are.

The same files read before by the same code aren't read again when another export is added (stamp()).
"""

import calendar
import csv
import hashlib
import io
import json
import math
import os
import re
import shutil
import sqlite3
import sys
import xml.parsers.expat
from bisect import bisect_right
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath
from zoneinfo import ZoneInfo

import common
import health

DAYS, SAMPLES = "health_export", "health_export_samples"
HOW = "iPhone > Health > your picture > Export All Health Data (a zip, in minutes)."
UTC = timezone.utc

# HealthKit's names for what health.py's days and measurements hold, by the numbers its database has for them.
KNOWN = {"StepCount": 7, "DistanceWalkingRunning": 8, "FlightsClimbed": 12, "ActiveEnergyBurned": 10, "BasalEnergyBurned": 9,
         "HeartRate": 5, "RespiratoryRate": 61, "HeadphoneAudioExposure": 173, "WalkingSpeed": 187, "WalkingStepLength": 188,
         "WalkingDoubleSupportPercentage": 182, "WalkingAsymmetryPercentage": 194, "Height": 2, "BodyMass": 3,
         "SleepAnalysis": health.SLEEP}
# What each is in here (health.SAMPLE_NAMES' units), and what one of each unit is in it. "Cal" is a kilocalorie, "cal" isn't.
LENGTH = {"m": 1, "km": 1000, "cm": 0.01, "mm": 0.001, "mi": 1609.344, "ft": 0.3048, "yd": 0.9144, "in": 0.0254}
MASS = {"kg": 1, "g": 0.001, "lb": 0.45359237, "oz": 0.028349523125, "st": 6.35029318}
ENERGY = {"kcal": 1, "Cal": 1, "kJ": 1 / 4.184, "J": 1 / 4184, "cal": 0.001}
SPEED = {"m/s": 1, "km/hr": 1 / 3.6, "km/h": 1 / 3.6, "mi/hr": 0.44704, "ft/s": 0.3048, "m/min": 1 / 60}
RATE = {"count/min": 1, "count/s": 60, "count/hr": 1 / 60}
TIME = {"min": 1, "s": 1 / 60, "sec": 1 / 60, "hr": 60, "h": 60, "ms": 1 / 60000}
UNITS = {7: {"count": 1}, 12: {"count": 1}, 8: LENGTH, 10: ENERGY, 9: ENERGY, 5: RATE, 61: RATE, 173: {"dBASPL": 1, "dB": 1},
         187: SPEED, 188: LENGTH, 182: {"%": 100}, 194: {"%": 100}, 2: LENGTH, 3: MASS}
# Of the other types, those that add up over an hour; the rest are averaged.
ADDS_UP = re.compile(r"^(Distance|Dietary|NumberOf|Apple(Exercise|Stand|Move)Time$|PushCount|SwimmingStrokeCount|TimeInDaylight|"
                     r"InhalerUsage|InsulinDelivery|NikeFuel)")
STAGES = {"InBed": 0, "Asleep": 1, "AsleepUnspecified": 1, "Awake": 2, "AsleepCore": 3, "AsleepDeep": 4, "AsleepREM": 5,
          **{str(i): i for i in range(6)}}  # (a number in the first exports)

FIRST = 100  # types health.py has no number for are numbered from here, as they're met
ZONED = 100_000  # an offset (minutes) past this is a zone's place in Reading.zones: the reading says its zone's name
APART = 600  # seconds: how far another device's readings have to be from the best one's to be added to them
MOST_ERRORS = 1000  # lines that can't be parsed before the rest of the file is given up on
PREFIX = re.compile(r"^HK(Quantity|Category|Data|Correlation|Clinical|Workout|CategoryValue)?(TypeIdentifier|Type|ActivityType)?")


def words(name, title=False):
    """HealthKit's name for something in words: HKQuantityTypeIdentifierHeartRateVariabilitySDNN is "Heart rate variability
    SDNN", HKWorkoutActivityTypeCrossTraining, as a title, "Cross Training"."""
    name = re.sub(r"^Apple(?=[A-Z])", "", PREFIX.sub("", name or "")) or "Unknown"
    parts = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", name).split()
    if title:
        return " ".join(parts)
    return " ".join([parts[0]] + [x if x.isupper() else x.lower() for x in parts[1:]])


def fmt(v):
    return f"{v:.4g}" if abs(v) < 10000 else f"{v:.0f}"


# ---------------------------------------------------------------- times

CANONICAL = re.compile(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d{4}")
CLOCK = re.compile(r"\s*(\d{4})-(\d\d?)-(\d\d?)[ T]+(\d\d?):(\d\d)(?::(\d\d)(?:\.\d+)?)?\s*(?:([ap])\.?\s?m\.?)?\s*([+-]\d\d:?\d\d|Z)?\s*", re.I)
_days = {}  # "2024-01-05 " + " -0800" -> (that midnight, its offset): worked out once a day


def clock(s):
    """A time as the export writes it, as (seconds since 1970, its offset in minutes). ValueError when it isn't one."""
    known = _days.get(s[:11] + s[19:])
    if known:
        return known[0] + int(s[11:13]) * 3600 + int(s[14:16]) * 60 + int(s[17:19]), known[1]
    m = CLOCK.fullmatch(s)
    if not m or not 1900 <= int(m[1]) <= 2100:
        raise ValueError(s)
    hour = int(m[4])
    if m[7]:  # a 12-hour clock
        hour = hour % 12 + (12 if m[7] in "pP" else 0)
    at = datetime(int(m[1]), int(m[2]), int(m[3]), hour, int(m[5]), min(int(m[6] or 0), 59))
    off = 0
    if m[8] and m[8] not in "zZ":
        off = (1 if m[8][0] == "+" else -1) * (int(m[8][1:3]) * 60 + int(m[8][-2:]))
    t = calendar.timegm(at.timetuple()) - off * 60
    if CANONICAL.fullmatch(s):
        if len(_days) > 100_000:
            _days.clear()
        _days[s[:11] + s[19:]] = (t - hour * 3600 - at.minute * 60 - at.second, off)
    return t, off


def iso(t):
    return datetime.fromtimestamp(t, UTC).isoformat().replace("+00:00", "Z")


def day_name(d):
    """A local day's number (days since 1970) as its date."""
    return (datetime(1970, 1, 1) + timedelta(days=d)).date().isoformat()


_mac = []


def mac_offsets(d):
    """The offsets (minutes) this Mac's zone has on a day, and its name."""
    if not _mac:
        from zones import local_zone  # this Mac's, or UMP_TZ
        _mac.append((local_zone(), {}))
    zone, seen = _mac[0]
    if d not in seen:
        noon = datetime(1970, 1, 1, tzinfo=UTC) + timedelta(days=d)
        seen[d] = {int((noon + timedelta(hours=h)).astimezone(zone).utcoffset().total_seconds() // 60) for h in (-14, 0, 38)}
    return seen[d], str(zone)


# ---------------------------------------------------------------- export.xml

ROOT = re.compile(rb"<HealthData[\s>/]")
ENTRY = re.compile(rb"<(?:Record|Correlation|Workout|ActivitySummary|ClinicalRecord|Audiogram|VisionPrescription)\s")
MOST_HEAD = 4 << 20  # a DOCTYPE is some 10 KB


class Type:
    """A type of reading, in one unit: its number here, its name in words, what its unit is and how to convert to it (0 when a
    day's figure can't be), whether an hour's readings add up, the most of it there can be in a minute, and whether it's kept
    out of its day's figures for its unit."""
    __slots__ = ("code", "id", "name", "unit", "times", "adds", "cap", "quantity", "odd")


class Reading:
    """What one export.xml holds, as it's read: its readings into the table `s` of `db`, the rest here."""

    def __init__(self, db):
        self.db, self.batch = db, []
        self.types, self.by_code = {}, {}  # (HealthKit's name, unit) -> Type; its number -> the one that says its name
        self.numbers = {}  # a type health.py has no number for, and its unit -> the number it's given
        self.said, self.values = {}, []  # a category's value -> its place in values, which has it in words
        self.sources, self.who, self.zones = [], {}, []  # (app, device); (app, device as written) -> its place there
        self.left = Counter()  # (reason, detail) -> how many
        self.workouts, self.rings = [], []
        self.exported, self.about_you, self.records = None, False, 0
        self.details = self.beats = self.grouped = self.errors = 0
        self.workout, self.inside, self.group, self.last = None, False, False, None
        self.cut = None  # why the file was read only in part
        db.execute("drop table if exists s")
        db.execute("create table s (t int, d int, s int, e int, o int, v, c int)")

    # ------------ types, apps and zones

    def type(self, name, unit):
        t, short = Type(), PREFIX.sub("", name or "") or "Unknown"
        code = KNOWN.get(short)
        t.id, t.quantity = short, (name or "").startswith("HKQuantity") or (code is not None and code != health.SLEEP)
        known = code is not None and code != health.SLEEP
        t.times = UNITS[code].get(unit, 0) if known else 100 if unit == "%" else 1
        if known and t.times:
            t.name, t.unit, _ = health.SAMPLE_NAMES[code]
        else:
            t.name, t.unit = words(name), unit or ""
        t.odd = known and not t.times
        if t.odd or code is None:  # a type of its own, or in a unit that keeps it out of its day's figures
            code = self.numbers.setdefault((short, unit), FIRST + len(self.numbers))
            t.times = t.times or 1
            known = False
        t.adds = code in health.SUMMED or bool(ADDS_UP.match(short)) or KNOWN.get(short) in health.SUMMED
        t.code, t.cap = code, health.CAPS.get(code)
        self.types[name, unit] = t
        self.by_code.setdefault(code, t)
        return t

    def source(self, name, device):
        """An app's or a device's number: by its name and its model, so an old iPhone and a new one of the same name are two."""
        m = re.search(r"hardware:([A-Za-z]+\d+,\d+)", device or "")
        key = (name, m[1] if m else None)
        if key not in self.sources:
            self.sources.append(key)
        self.who[name, device] = n = self.sources.index(key)
        return n

    def zone(self, name):
        """A zone's name (HKTimeZone, which some readings say) as an offset past ZONED; None if it isn't one."""
        if name not in self.zones:
            try:
                ZoneInfo(name)
            except Exception:  # noqa: BLE001 - not a zone this Mac knows
                return None
            self.zones.append(name)
        return ZONED + self.zones.index(name)

    def local(self, t, o):
        """A time on its own clock."""
        return datetime.fromtimestamp(t, ZoneInfo(self.zones[o - ZONED]) if o >= ZONED else timezone(timedelta(minutes=o)))

    def zone_name(self, t, o):
        """What a clock is called: the zone the reading says, this Mac's when its offset is the same that day, else GMT-0800."""
        if o >= ZONED:
            return self.zones[o - ZONED]
        offsets, name = mac_offsets((t + o * 60) // 86400)
        return name if o in offsets else f"GMT{'+' if o >= 0 else '-'}{abs(o) // 60:02d}{abs(o) % 60:02d}"

    # ------------ the xml

    def start(self, name, a):
        if name == "Record":
            if self.group:  # part of a Correlation (a blood pressure, a meal): it's there on its own too
                self.grouped += 1
                return
            self.records += 1
            key = (a.get("type"), a.get("unit"))
            t = self.types.get(key) or self.type(*key)
            self.last = None
            try:
                s, o = clock(a["startDate"])
            except (KeyError, ValueError):
                self.left["row_without_time", t.name] += 1
                return
            try:
                e, _ = clock(a["endDate"])
            except (KeyError, ValueError):
                e = -1
            if e < s:
                e = s
                self.left["time_not_kept", t.name] += 1
            if t.quantity:
                try:
                    v = float(a["value"]) * t.times
                except (KeyError, ValueError):
                    v = math.nan
                if not abs(v) < 1e15:  # none, or not a number
                    self.left["sample_without_value", t.name] += 1
                    return
                if t.cap and v > t.cap * max((e - s) / 60, 1):
                    self.left["impossible_reading", t.name] += 1
                    return
            elif t.code == health.SLEEP:
                v = STAGES.get(re.sub(r"^HKCategoryValueSleepAnalysis", "", a.get("value", "")))
                if v is None:
                    self.left["sample_without_value", t.name] += 1
                    return
            else:
                v = self.said.get(a.get("value"))
                if v is None:
                    v = self.said[a.get("value")] = len(self.values)
                    self.values.append(self.value_words(a.get("value"), t.id))
            device = a.get("device")
            if device:
                device = device[device.find(">"):]  # past its address in memory (<<HKDevice: 0x28…>, name:…), new each time
            c = self.who.get((a.get("sourceName"), device))
            if c is None:
                c = self.source(a.get("sourceName"), device)
            if len(self.batch) >= 20_000:
                self.store()
            self.batch.append((t.code, (s + o * 60) // 86400, s, e, o, v, c))
            if t.code == health.SLEEP:
                self.last = self.batch[-1]
        elif name == "MetadataEntry":
            if self.workout is not None and not self.inside:
                self.workout["about"][a.get("key")] = a.get("value")
            elif self.last and a.get("key") == "HKTimeZone" and (z := self.zone(a.get("value"))):
                self.batch[-1] = (*self.last[:4], z, *self.last[5:])
            else:
                self.details += 1
        elif name == "Workout":
            self.workout, self.inside = {"a": a, "about": {}, "stats": {}, "routes": [], "events": 0}, False
            self.p.EndElementHandler = self.end
        elif self.workout is not None:
            if name == "WorkoutActivity" or name == "WorkoutRoute":  # one leg of a triathlon has figures of its own
                self.inside = True
            elif name == "WorkoutStatistics" and not self.inside:
                self.workout["stats"][PREFIX.sub("", a.get("type", ""))] = a
            elif name == "FileReference":
                self.workout["routes"].append(PurePosixPath(a.get("path", "")).name)
            else:
                self.details += 1
        elif name == "Correlation":
            self.group = True
            self.left["health_group_not_kept", words(a.get("type"))] += 1
            self.p.EndElementHandler = self.end
        elif name == "ActivitySummary":
            self.rings.append(a)
        elif name == "InstantaneousBeatsPerMinute":
            self.beats += 1
        elif name == "ExportDate":
            self.exported = a.get("value")
        elif name == "Me":
            self.about_you = any(v and not v.endswith("NotSet") for v in a.values())
        elif name not in ("HealthData", "HeartRateVariabilityMetadataList"):
            if "type" in a or "sourceName" in a:  # a hearing test, a prescription, a record from a doctor
                self.left["health_entry_not_read", words(a.get("type") or name)] += 1
            else:
                self.details += 1

    def end(self, name):
        if name == "Workout":
            self.finish_workout()
        elif name == "Correlation":
            self.group = False
        elif name in ("WorkoutActivity", "WorkoutRoute"):
            self.inside = False
            return
        else:
            return
        self.p.EndElementHandler = None

    def finish_workout(self):
        if self.workout:
            self.workouts.append(self.workout)
        self.workout, self.group, self.inside = None, False, False

    @staticmethod
    def value_words(v, type_id):
        """A category's value in words, without its type's name: HKCategoryValueAppleStandHourStood is "Stood"."""
        v = re.sub(r"^HKCategoryValue(?=.)", "", v or "")
        v = v[len(type_id):] if v.startswith(type_id) and len(v) > len(type_id) else v
        return "" if v in ("", "NotApplicable") else words(v)

    def store(self):
        self.db.executemany("insert into s values (?, ?, ?, ?, ?, ?, ?)", self.batch)
        self.batch.clear()

    def parser(self):
        self.p = xml.parsers.expat.ParserCreate("UTF-8")
        self.p.StartElementHandler = self.start
        return self.p

    def read(self, f):
        """The whole file, from an open one. One that ends early or can't be unpacked to its end is read up to there (self.cut)."""
        head = b""
        while not (m := ROOT.search(head)) and len(head) < MOST_HEAD and (more := self.more(f)):
            head += more
        if not m:
            self.cut = self.cut or "it has no readings"
            return
        p, data, at = self.parser(), head[m.start():], 0  # at: where in the file, as this parser counts, data starts
        before = b""  # what it was given last: an element can start at the end of one piece and break in the next
        while data:
            try:
                p.Parse(data)
                before, at = data, at + len(data)
                data = self.more(f)
                continue
            except xml.parsers.expat.ExpatError:
                self.errors += 1
            self.finish_workout()
            if self.errors > MOST_ERRORS:
                self.cut = f"more than {MOST_ERRORS:,} lines couldn't be read"
                break
            rest = before + data
            nxt = ENTRY.search(rest, max(0, p.ErrorByteIndex - at + len(before)) + 1)
            while not nxt:  # on to the next entry, wherever it is
                rest = rest[-64:] + (more := self.more(f))
                if not more:
                    break
                nxt = ENTRY.search(rest)
            if not nxt:
                break
            p = self.parser()
            p.Parse(b"<HealthData>")
            before, at, data = b"", len(b"<HealthData>"), rest[nxt.start():]
        self.finish_workout()
        if not self.cut:
            try:
                p.Parse(b"", True)
            except xml.parsers.expat.ExpatError:
                self.cut = "the file ends before its end"
        self.store()

    def more(self, f):
        try:
            return f.read(1 << 20)
        except Exception as x:  # noqa: BLE001 - the zip is damaged there (zlib.error, BadZipFile), or the disk is
            self.cut = f"damaged ({type(x).__name__})"
            return b""

    # ------------ in order

    def ordered(self):
        """Every reading once, by type, day and time: (type, day, start, end, offset, value, source)."""
        last, copies = None, Counter()
        for r in self.db.execute("select t, d, s, e, o, v, c from s order by t, case t when ? then 0 else d end, s, e, c, v", (health.SLEEP,)):
            if r == last:
                copies[r[0]] += 1
                continue
            last = r
            yield r
        for t, n in copies.items():
            self.left["same_as_another", self.by_code[t].name] += n


# ---------------------------------------------------------------- a day, a night

def day_total(rows):
    """What a day's readings of one type come to, when several devices and apps counted the same thing (see the top): the one
    that counted most, and of the others only the readings APART from any already counted. And how many of the others had some
    that weren't added."""
    by = defaultdict(list)
    for r in rows:
        by[r[6]].append(r)
    if len(by) == 1:
        return sum(r[5] for r in rows), 0
    best, *others = sorted(by.values(), key=lambda rs: (-sum(r[5] for r in rs), rs[0][6]))
    total, taken, over = sum(r[5] for r in best), best, 0
    for rs in others:
        spans = []
        for s, e in sorted((r[2] - APART, r[3] + APART) for r in taken):
            if spans and s <= spans[-1][1]:
                spans[-1][1] = max(spans[-1][1], e)
            else:
                spans.append([s, e])
        starts = [s for s, _ in spans]

        def apart(r):
            i = bisect_right(starts, r[3]) - 1  # the last stretch that starts by the time it ends
            return i < 0 or spans[i][1] < r[2]
        new = [r for r in rs if apart(r)]
        total += sum(r[5] for r in new)
        taken = taken + new
        over += len(new) < len(rs)
    return total, over


def night(rows):
    """One night from its readings (all within 2 hours of the next), by time: its stages' minutes, as the device or app that
    recorded most sleep has them (time in bed as whichever has most, when that one has none), each minute once; the offset its
    clock is on; and how many others there were."""
    by = {}
    for _, _, s, e, o, v, c in rows:
        x = by.setdefault(c, {"stages": defaultdict(float), "until": {}, "o": o})
        lane = v == 0  # in bed runs alongside the stages
        s = max(s, x["until"].get(lane, s))
        if e > s:
            x["stages"][health.SLEEP_STAGES[v]] += (e - s) / 60
            x["until"][lane] = e
    slept = lambda x: sum(x["stages"].get(k, 0) for k in ("asleep", "core", "deep", "rem"))  # noqa: E731
    best = max(by.values(), key=lambda x: (slept(x), sum(x["stages"].values())))
    in_bed = max(x["stages"].get("in_bed", 0) for x in by.values())
    if in_bed and "in_bed" not in best["stages"]:
        best["stages"]["in_bed"] = in_bed
    return best["stages"], best["o"], len(by) - 1


# ---------------------------------------------------------------- what else is in the zip

POINT = re.compile(rb"<trkpt\b[^>]*>")
LAT, LON = re.compile(rb'\blat="([^"]+)"'), re.compile(rb'\blon="([^"]+)"')
GPX_TIME = re.compile(rb"<time>([^<]+)</time>")


def meters(a, b):
    """The distance between two (lat, lon) points (haversine)."""
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371008.8 * math.asin(min(1.0, math.sqrt(h)))


def route(raw):
    """A workout's route (a .gpx): {from, to, meters, points, start, end}, its times in seconds since 1970; None with no point."""
    points = []
    for m in POINT.finditer(raw):
        la, lo = LAT.search(m[0]), LON.search(m[0])
        try:
            p = float(la[1]), float(lo[1])
        except (TypeError, ValueError):
            continue
        if -90 <= p[0] <= 90 and -180 <= p[1] <= 180 and (abs(p[0]) > 0.01 or abs(p[1]) > 0.01):  # on the map, not 0,0
            points.append(p)
    if not points:
        return None
    times = []
    first = raw.find(b"<trkpt")
    for m in (GPX_TIME.search(raw, first), GPX_TIME.search(raw, raw.rfind(b"<trkpt"))):
        try:
            times.append(datetime.fromisoformat(m[1].decode().strip().replace("Z", "+00:00")).timestamp())
        except (TypeError, ValueError):
            times.append(None)
    return {"from": points[0], "to": points[-1], "meters": sum(map(meters, points, points[1:])), "points": len(points),
            "start": times[0], "end": times[1] or times[0]}


def ecg(raw):
    """An ECG's file: its header's lines (name, birth date, when, what it found, symptoms, version, device, readings a second:
    in this order, in the phone's language), then the trace, a number a line. {t, o, found, symptoms, device, seconds,
    readings}, or None if it isn't one."""
    head, trace = [], 0
    for row in csv.reader(io.StringIO(raw.decode("utf-8-sig", "replace").replace("\x00", ""))):
        if row and re.fullmatch(r"-?\d+([.,]\d+)?", row[0].strip()):
            trace += 1
        elif row and not trace:
            head.append((row[0].strip(), ",".join(row[1:]).strip()))
    at = next((i for i, (_, v) in enumerate(head) if CANONICAL.match(v)), None)
    if at is None or trace < 100:
        return None
    t, o = clock(head[at][1])
    after = [v for _, v in head[at + 1:]] + [""] * 5
    a_second = re.search(r"\d+([.,]\d+)?", after[4])
    return {"t": t, "o": o, "found": after[0], "symptoms": after[1], "device": after[3], "readings": trace,
            "seconds": round(trace / float(a_second[0].replace(",", "."))) if a_second and float(a_second[0].replace(",", ".")) else None}


def spoken(seconds):
    if seconds >= 3600:
        return f"{seconds // 3600:.0f} h {seconds % 3600 // 60:.0f} min"
    return f"{seconds // 60:.0f} min" if seconds >= 60 else f"{seconds:.0f} s"


def number(v):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def workout_record(r, x, routes):
    """A workout: its figures in meta.fields, under the names an iPhone backup's workouts have (iLEAPP's Health - Workouts)."""
    a, about, stats = x["a"], x["about"], x["stats"]
    s, o = clock(a["startDate"])
    try:
        e = max(s, clock(a["endDate"])[0])
    except (KeyError, ValueError):
        e = s
    o = r.zone(about["HKTimeZone"]) or o if about.get("HKTimeZone") else o
    activity = words(a.get("workoutActivityType"), title=True)
    lasted = number(a.get("duration"))
    lasted = lasted * TIME.get(a.get("durationUnit", "min"), 1) * 60 if lasted is not None else e - s

    def figure(stat, how="sum", total=None, units=None):
        got = stats.get(stat) or {}
        v, unit = number(got.get(how)), got.get("unit")
        if v is None and total:
            v, unit = number(a.get(total)), a.get(f"{total}Unit")
        return v * units[unit] if v is not None and unit in units else None
    far = [figure(k, units=LENGTH) for k in stats if k.startswith("Distance")]
    far = max((v for v in far if v), default=None) or figure("", total="totalDistance", units=LENGTH)
    burned, resting = figure("ActiveEnergyBurned", total="totalEnergyBurned", units=ENERGY), figure("BasalEnergyBurned", units=ENERGY)
    beats = {k: figure("HeartRate", how, units=RATE) for k, how in (("avg", "average"), ("min", "minimum"), ("max", "maximum"))}
    bits = [spoken(lasted)] + ([f"{far / 1000:.1f} km" if far >= 100 else f"{far:.0f} m"] if far else []) + \
           ([f"{burned:.0f} active kcal"] if burned else [])
    if beats["avg"]:
        bits.append(f"heart rate {beats['avg']:.0f} bpm avg" + (f" ({beats['min']:.0f}–{beats['max']:.0f})" if beats["min"] and beats["max"] else ""))
    begin, over = r.local(s, o), r.local(e, o)
    text = f"{activity}: {', '.join(bits)}, {begin:%a %b %d %H:%M} to {over:%H:%M} ({r.zone_name(s, o)})"
    indoor = {"1": "Indoor", "0": "Outdoor"}.get(about.get("HKIndoorWorkout"))
    fields = {"Activity Type": activity, "Location Type": indoor, "Duration": spoken(lasted), "Distance (in KM)": far and round(far / 1000, 2),
              "Total Active Energy (kcal)": burned and round(burned), "Total Resting Energy (kcal)": resting and round(resting),
              "Min. Heart Rate (BPM)": beats["min"] and round(beats["min"]), "Max. Heart Rate (BPM)": beats["max"] and round(beats["max"]),
              "Average Heart Rate (BPM)": beats["avg"] and round(beats["avg"]), "Source": a.get("sourceName")}
    meta = {"fields": {k: v for k, v in fields.items() if v is not None}, "tz": r.zone_name(s, o) if o >= ZONED else None}
    if routes:
        routes = sorted(routes, key=lambda p: p["start"] or 0)
        text += f"; {route_words(routes)}"
        meta["route"] = route_meta(routes)
    return {"id": f"workout:{iso(s)}:{activity}", "kind": "workout", "ts": iso(s), "ts_end": iso(e), "author": "me", "is_me": True,
            "title": activity, "text": text, "meta": meta}


def at(p):
    return f"{p[0]:.5f}°, {p[1]:.5f}°"


def route_words(routes):
    far = sum(p["meters"] for p in routes)
    return f"a route of {f'{far / 1000:.1f} km' if far >= 100 else f'{far:.0f} m'} from {at(routes[0]['from'])} to {at(routes[-1]['to'])}"


def route_meta(routes):
    return {"from": at(routes[0]["from"]), "to": at(routes[-1]["to"]), "meters": round(sum(p["meters"] for p in routes)),
            "points": sum(p["points"] for p in routes)}


def same_workout(a, b):
    """Two apps' records of one workout (Strava's copy of the Watch's): over at least 80% of the shorter one's time."""
    both = min(a["end"], b["end"]) - max(a["start"], b["start"])
    return a["app"] != b["app"] and both >= 0.8 * min(a["end"] - a["start"], b["end"] - b["start"]) and both > 0


# ---------------------------------------------------------------- the exports in corpus/imports/

def head(e, n=4096):
    with e.open() as f:
        return f.read(n)


def health_xml(raw):
    """Whether an xml file's first bytes are a Health export's: its root is HealthData, whatever the file is called."""
    return bool(re.search(rb"<!DOCTYPE\s+HealthData\b", raw) or ROOT.search(raw))


def find(es, used):
    """[{xml, copies, routes, ecgs, exported}] of the Health exports among the files in corpus/imports/, the newest first."""
    xmls = [e for e in es if e.path.lower().endswith(".xml") and e.path not in used and e.size and not e.origin.lower().endswith(".olm")]
    out, clinics = [], []
    for e in xmls:
        try:
            raw = head(e)
        except Exception:  # noqa: BLE001 - damaged: not known to be one
            continue
        if health_xml(raw):
            try:
                m = re.search(rb'<ExportDate\s+value="([^"]*)"', head(e, 1 << 17))
                when = clock(m[1].decode("utf-8", "replace"))[0] if m else 0
            except Exception:  # noqa: BLE001
                when = 0
            out.append({"xml": e, "copies": [], "routes": {}, "ecgs": [], "when": when, "root": e.path[:-len(e.name)]})
        elif b"<ClinicalDocument" in raw:
            clinics.append(e)
    out.sort(key=lambda x: -x["when"])
    if not out:
        return out

    def of(e):
        """The export a file is part of: beside its xml, or in a folder beside it."""
        up = e.path[:-len(e.name)]
        return next((x for x in out if x["xml"].origin == e.origin and up.startswith(x["root"]) and up[len(x["root"]):].count("/") <= 1), None)
    for e in clinics:
        if (x := of(e)):
            x["copies"].append(e)
    for e in es:
        low = e.path.lower()
        if low.endswith((".gpx", ".csv")) and e.path not in used and "/" in e.path and (x := of(e)):
            if low.endswith(".gpx"):
                x["routes"][e.name] = e
            elif "electrocardiogram" in low or x["root"]:
                x["ecgs"].append(e)
    return out


def stamp(found):
    """The exports as they are, and the code that reads them: the same as what was read before, they're not read again."""
    from common import CORPUS
    h = hashlib.sha1()
    for n in ("health_export.py", "health.py", "common.py"):
        h.update((Path(__file__).resolve().parent / n).read_bytes())
    for x in found:
        for e in (x["xml"], *x["routes"].values(), *x["ecgs"]):
            p = CORPUS / "imports" / e.origin
            st = (p if p.is_file() else CORPUS / "imports" / e.path).stat()
            h.update(json.dumps([e.origin, e.path, e.size, st.st_size, st.st_mtime_ns]).encode())
    return h.hexdigest()


def as_before(mark):
    """Whether what's in the library was read from these same files: then it stays, and is said to have been read now."""
    manifest = common.read_manifest()
    both = [manifest.get(s) for s in (DAYS, SAMPLES)]
    if os.environ.get("UMP_REREAD_ALL") == "1" or not all(isinstance(m, dict) and (m.get("notes") or {}).get("read") == mark for m in both) or \
            not all((common.NORM / f"{s}.jsonl").exists() for s in (DAYS, SAMPLES)):
        return False
    for m in both:
        m["ran_at"] = datetime.now(UTC).isoformat(timespec="seconds")
    common.write_manifest(manifest)
    return True


def lost(w, reason, what, **how):
    record = getattr(w, "left_out", None)
    if record:
        record(reason, what, **how)


def health_export(es, W, used):
    """imports.py's reader of Apple Health's own exports (see the top)."""
    found = find(es, used)
    if not found:
        return
    for x in found:
        used.update(e.path for e in (x["xml"], *x["copies"]))
    try:
        mark = stamp(found)
    except OSError:  # not files on disk
        mark = None
    if mark and as_before(mark):
        used.update(e.path for x in found for e in (*x["routes"].values(), *x["ecgs"]))
        print("[health_export] the same export as before: what was read stays")
        return
    raw = common.CORPUS / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    need = max(x["xml"].size for x in found) // 3 + (1 << 30)  # what putting its readings in order takes, and a GB to spare
    if shutil.disk_usage(raw).free < need:
        print(f"[health_export] not read: it needs {need / 1e9:,.1f} GB free where your library is")
        for x in found:
            e = x["xml"]
            used.discard(e.path)
            sys.modules[type(e).__module__].aside("no_room_to_unpack", f"{e.origin}: {e.name}", bytes=e.size, detail=f"needs {need / 1e9:,.1f} GB free")
        return
    w, samples = W(DAYS), W(SAMPLES)
    if mark and hasattr(w, "notes"):
        w.notes["read"] = samples.notes["read"] = mark
    before = os.environ.get("SQLITE_TMPDIR")
    os.environ["SQLITE_TMPDIR"] = str(raw)
    try:
        # "": a database in a temporary file, which goes when it's closed (or if this is stopped).
        with closing(sqlite3.connect("", isolation_level=None)) as db:
            db.execute("pragma cache_size = -32768")
            have, seen = defaultdict(set), set()
            for x in found:
                e = x["xml"]
                for c in x["copies"]:
                    lost(w, reason="same_as_another", what=f"{c.origin}: {c.name}", detail="the same readings again, as a clinic's document", bytes=c.size)
                if (e.size, x["when"]) in seen:
                    lost(w, reason="same_as_another", what=f"{e.origin}: {e.name}", detail="the same export twice", bytes=e.size)
                    used.update(f.path for f in (*x["routes"].values(), *x["ecgs"]))
                    continue
                seen.add((e.size, x["when"]))
                read_one(x, db, w, samples, have, used)
    finally:
        if before is None:
            os.environ.pop("SQLITE_TMPDIR", None)
        else:
            os.environ["SQLITE_TMPDIR"] = before


def read_one(x, db, w, samples, have, used):
    """One export into the two sources, without what `have` says a newer one had: {kind: days, nights... already written}."""
    e, r = x["xml"], Reading(db)
    db.execute("begin")
    try:
        with e.open() as f:
            r.read(f)
    except Exception as err:  # noqa: BLE001 - it can't be opened at all
        r.cut = f"damaged ({type(err).__name__})"
    db.execute("commit")
    mine = defaultdict(set)  # what this one writes: an older export's come after it
    days, clocks = defaultdict(dict), {}
    other = Counter()  # a day's figure -> how many devices' and apps' own counts of it weren't used
    in_order(r, w, samples, have, mine, days, clocks, other)
    for d in sorted(days):
        day = day_name(d)
        if day in have["day"]:
            r.left["same_as_another", "a day in two exports"] += 1
            continue
        mine["day"].add(day)
        rec = health.day_record(day, days[d], clocks[d])
        rec["meta"].pop("tz")  # the clock the phone was on when it exported, not where you were
        w.add(**rec)
    rings(r, samples, have, mine)
    workouts(r, x, w, have, mine, used)
    ecgs(r, x, w, have, mine, used)
    for k, v in mine.items():
        have[k] |= v

    if r.cut or r.errors:
        lost(w, reason="could_not_be_read", what=f"{e.origin}: {e.name}", cut=True, bytes=0, rows=r.errors,
             detail=r.cut or "lines in it that couldn't be read")
        print(f"[health_export] {e.origin}: read in part: {r.cut or f'{r.errors:,} lines could not be read'}")
        if hasattr(w, "notes"):
            w.notes["damaged"] = r.cut or r.errors
    if r.about_you:
        lost(w, reason="detail_not_kept", what="your birth date, sex, blood type and skin type", cut=True)
    for what, n in (("details written with a reading", r.details), ("each heartbeat behind a heart rate variability", r.beats)):
        if n:
            lost(w, reason="detail_not_kept", what=what, cut=True, tally=True, rows=n)
    for (reason, detail), n in sorted(r.left.items()):
        lost(w, reason, "readings", detail=detail, tally=True, rows=n, cut=reason in ("time_not_kept", "unit_not_understood"))
    for field, n in sorted(other.items()):
        lost(w, reason="another_devices_count_of_the_same_day", what="daily totals", detail=field, tally=True, rows=n)
    print(f"[health_export] {e.origin}: {r.records:,} readings, {len(r.workouts):,} workouts")


def in_order(r, w, samples, have, mine, days, clocks, other):
    """The readings, a type's day at a time: into its day's figures, its hours, its nights and measurements."""
    group, key, sleep, until = [], None, [], 0
    counted = Counter()  # readings kept as an hour's figures

    def a_day():
        t, d = key
        if t in health.SUMMED:
            field, times = health.SUMMED[t]
            total, over = day_total(group)
            days[d][field] = total * times
            if over:
                other[field] += over
        elif t in health.AVERAGED:
            field, vs = health.AVERAGED[t][0], [x[5] for x in group]
            days[d][field] = sum(vs) / len(vs)
            if field == "heart_rate_bpm":
                days[d]["heart_rate_min"], days[d]["heart_rate_max"] = min(vs), max(vs)
        elif t in health.BODY:
            measurements(r, w, group, have, mine)
        if t in health.SUMMED or t in health.AVERAGED:
            clocks.setdefault(d, r.zone_name(group[0][2], group[0][4]))
        hours(r, samples, r.by_code[t], day_name(d), group, have, mine, counted)
    for x in r.ordered():
        if x[0] == health.SLEEP:
            if sleep and x[2] - until > 7200:
                a_night(r, w, sleep, have, mine, other)
                sleep = []
            until = max(until, x[3]) if sleep else x[3]
            sleep.append(x)
            stage(r, samples, x, have, mine)
            continue
        if x[:2] != key:
            if group:
                a_day()
            if key and x[0] != key[0] and hasattr(samples, "seen"):
                samples.seen.clear()  # an id has its type and hour in it, so no two are alike: a million aren't held on to
            group, key = [], x[:2]
        group.append(x)
    if group:
        a_day()
    if sleep:
        a_night(r, w, sleep, have, mine, other)
    for name, n in counted.items():
        lost(samples, reason="readings_kept_as_an_hours_figures", what="readings", detail=name, tally=True, rows=n, cut=True)


def hours(r, samples, t, day, group, have, mine, counted):
    """A type's readings on a day, as a record for each hour and app: the reading itself when there's one."""
    if day in have["sample"]:
        r.left["same_as_another", "a day in two exports"] += len(group)
        return
    mine["sample"].add(day)
    if t.odd:
        r.left["unit_not_understood", f"{t.name} in {t.unit or 'no unit'}"] += len(group)
    by = {}
    for x in group:
        k = ((x[2] + x[4] * 60) // 3600, x[4], x[6]) if t.quantity else ((x[2] + x[4] * 60) // 3600, x[4], x[6], x[5])
        a = by.get(k)
        if a is None:
            by[k] = [1, x[5], x[5], x[5], x[2], x[3], x[3] - x[2]]
        else:
            v = x[5]
            a[0] += 1
            a[1] += v
            if v < a[2]:
                a[2] = v
            if v > a[3]:
                a[3] = v
            if x[3] > a[5]:
                a[5] = x[3]
            a[6] += x[3] - x[2]
    for k, (n, total, low, high, s, e, lasted) in by.items():
        o, app, device = k[1], *r.sources[k[2]]
        if n > 1:
            counted[t.name] += n
        if t.quantity:
            v = total if t.adds else total / n
            shown = f"{fmt(v)} {t.unit}".strip()
            if n > 1:
                shown += f" ({n:,} readings)" if t.adds else f" ({fmt(low)}–{fmt(high)}, {n:,} readings)"
        else:
            v = r.values[k[3]] or None
            shown = ", ".join([x for x in (v, spoken(lasted) if lasted >= 60 else None, f"{n:,} times" if n > 1 else None) if x]) or "recorded"
        a, b = r.local(s, o), r.local(e, o)
        samples.add(id=f"{t.id}:{day}T{a:%H}{a:%z}:{app}:{device or ''}:{t.unit if t.quantity else r.values[k[3]]}", kind="health_sample", ts=iso(s), ts_end=iso(e),
                    author="me", is_me=True, title=t.name,
                    text=f"{t.name}: {shown}, {a:%Y-%m-%d %H:%M}" + (f"–{b:%H:%M}" if e != s else "")
                         + f" ({r.zone_name(s, o)})" + (f", {app}" if app else ""),
                    meta={k: v for k, v in (("type", t.id), ("value", round(v, 6) if isinstance(v, float) else v), ("unit", t.unit or None),
                                            ("readings", n if n > 1 else None), ("low", low if n > 1 and t.quantity and not t.adds else None),
                                            ("high", high if n > 1 and t.quantity and not t.adds else None), ("app", app), ("device", device))
                          if v is not None})


def stage(r, samples, x, have, mine):
    """One stage of sleep, as recorded."""
    _, d, s, e, o, v, c = x
    a, b, (app, device), day = r.local(s, o), r.local(e, o), r.sources[c], day_name(d)
    if day in have["stage"]:
        r.left["same_as_another", "a night in two exports"] += 1
        return
    mine["stage"].add(day)
    samples.add(id=f"Sleep:{day}T{a:%H:%M:%S}{a:%z}:{e - s}:{v}:{c}:{app}:{device or ''}", kind="health_sample", ts=iso(s), ts_end=iso(e), author="me",
                is_me=True, title="Sleep", text=f"Sleep: {health.SLEEP_STAGES[v]}, {a:%Y-%m-%d %H:%M}" + (f"–{b:%H:%M}" if e != s else "")
                + f" ({r.zone_name(s, o)})" + (f", {app}" if app else ""),
                meta={k: v for k, v in (("type", "SleepAnalysis"), ("value", v), ("app", app), ("device", device)) if v is not None})


def a_night(r, w, rows, have, mine, other):
    stages, o, others = night(rows)
    s, e = rows[0][2], max(x[3] for x in rows)
    if others:
        other["sleep"] += others
    a, b = r.local(s, o), r.local(e, o)
    if b.date().isoformat() in have["sleep"]:
        r.left["same_as_another", "a night in two exports"] += 1
        return
    mine["sleep"].add(b.date().isoformat())
    w.add(**health.night_record(iso(s), a, b, stages, r.zone_name(s, o)))


def measurements(r, w, group, have, mine):
    field = health.BODY[group[0][0]][0]
    last = None
    for x in group:
        when = r.local(x[2], x[4])
        value = round(x[5], 4)
        if (x[2], value) == last or (field, when.date().isoformat()) in have["body"]:  # an app's copy of the scale's; an older export's
            r.left["same_as_another", field] += 1
            continue
        last = (x[2], value)
        mine["body"].add((field, when.date().isoformat()))
        w.add(**health.measurement_record(f"{field}:{iso(x[2])}:{value:g}", field, value, when))


def rings(r, samples, have, mine):
    """A day's Activity rings: <ActivitySummary dateComponents="2024-01-05" activeEnergyBurned= appleExerciseTime= ...>."""
    for a in r.rings:
        day = a.get("dateComponents") or ""
        if not re.fullmatch(r"(19[89]|2\d\d)\d-\d\d-\d\d", day):  # (each export starts with one of 1969)
            r.left["row_without_time", "Activity rings"] += 1
            continue
        if day in have["rings"] or day in mine["rings"]:
            r.left["same_as_another", "Activity rings"] += 1
            continue
        mine["rings"].add(day)
        energy = ENERGY.get(a.get("activeEnergyBurnedUnit") or "Cal", 0)
        burned, goal = number(a.get("activeEnergyBurned")), number(a.get("activeEnergyBurnedGoal"))
        ring = {"energy_burned": burned * energy if burned is not None and energy else None,
                "energy_burned_goal": goal * energy if goal is not None and energy else None,
                "move_minutes": number(a.get("appleMoveTime")) or None, "brisk_minutes": number(a.get("appleExerciseTime")),
                "brisk_minutes_goal": number(a.get("appleExerciseTimeGoal")), "active_hours": number(a.get("appleStandHours")),
                "active_hours_goal": number(a.get("appleStandHoursGoal"))}
        samples.add(id=f"ActivityRings:{day}", kind="health_sample", ts=f"{day}T00:00:00", author="me", is_me=True, title="Activity rings",
                    text=f"Activity rings: {health.rings_shown(ring)}, {day}", meta={"type": "ActivityRings", **{k: v for k, v in ring.items() if v is not None}})


def workouts(r, x, w, have, mine, used):
    routes = {}
    for name, e in x["routes"].items():
        used.add(e.path)
        try:
            got = route(e.read()) if e.size <= 256 << 20 else None
        except Exception as err:  # noqa: BLE001 - damaged in its zip: listed as not read
            lost(w, reason="could_not_be_read", what=f"{e.origin}: {e.path}", detail=f"a workout's route: {type(err).__name__}", bytes=e.size)
            continue
        if got:
            routes[name] = got
        else:
            lost(w, reason="could_not_be_read", what=f"{e.origin}: {e.path}", detail="a workout's route with no point on the map", bytes=e.size)
    if routes:
        lost(w, reason="raw_location_points_not_kept", what="workouts' routes", cut=True, tally=True, rows=sum(p["points"] for p in routes.values()),
             detail="each route's start, end and length are kept")
    done = []
    for k in r.workouts:
        try:
            s, _ = clock(k["a"]["startDate"])
        except (KeyError, ValueError):
            r.left["row_without_time", "Workout"] += 1
            continue
        try:
            e = max(s, clock(k["a"]["endDate"])[0])
        except (KeyError, ValueError):
            e = s
            r.left["time_not_kept", "Workout"] += 1
        done.append({"start": s, "end": e, "app": k["a"].get("sourceName"), "x": k, "routes": [routes.pop(n) for n in k["routes"] if n in routes]})
    for name, p in list(routes.items()):  # an export that doesn't say whose a route is: the workout it was recorded in
        k = next((k for k in done if p["start"] and k["start"] - 300 <= p["start"] <= k["end"] + 300), None)
        if k:
            k["routes"].append(routes.pop(name))
    # The Watch's own before an app's copy of it: the one with a route, then with the most said about it.
    done.sort(key=lambda k: (not k["routes"], -len(k["x"]["stats"]) - len(k["x"]["a"]), k["start"]))
    kept, by_day = [], defaultdict(list)
    for k in done:
        near = [y for d in (-1, 0, 1) for y in by_day[k["start"] // 86400 + d]]
        if k["start"] // 60 in have["workout"] or any(same_workout(k, y) or (k["start"], k["end"], k["app"]) == (y["start"], y["end"], y["app"]) for y in near):
            r.left["same_as_another", "Workout"] += 1
            continue
        kept.append(k)
        by_day[k["start"] // 86400].append(k)
        mine["workout"].add(k["start"] // 60)
    for k in sorted(kept, key=lambda k: k["start"]):
        rec = workout_record(r, k["x"], k["routes"])
        if w.has(rec["id"]) if hasattr(w, "has") else False:
            rec["id"] += f":{k['end']}:{k['app']}"
        w.add(**rec)
    for name, p in routes.items():  # a route with no workout of its own
        if not p["start"] or p["start"] in have["route"]:
            r.left["same_as_another" if p["start"] else "row_without_time", "Route"] += 1
            continue
        mine["route"].add(p["start"])
        w.add(id=f"route:{iso(int(p['start']))}:{name}", kind="trip", ts=iso(int(p["start"])), ts_end=iso(int(p["end"])), author="me", is_me=True, title="Route",
              text=f"Route: {spoken(max(0, p['end'] - p['start']))}, {route_words([p])}", meta={"route": route_meta([p])})


def ecgs(r, x, w, have, mine, used):
    for e in x["ecgs"]:
        try:
            got = ecg(e.read()) if e.size <= 16 << 20 else None
        except Exception as err:  # noqa: BLE001 - damaged in its zip
            used.add(e.path)
            lost(w, reason="could_not_be_read", what=f"{e.origin}: {e.path}", detail=f"an ECG: {type(err).__name__}", bytes=e.size)
            continue
        if not got:  # not an ECG's: left to the readers after this one
            continue
        used.add(e.path)
        if got["t"] in have["ecg"] or got["t"] in mine["ecg"]:
            r.left["same_as_another", "ECG"] += 1
            continue
        mine["ecg"].add(got["t"])
        lost(w, reason="detail_not_kept", what="an ECG's trace", cut=True, tally=True, rows=got["readings"])
        when = r.local(got["t"], got["o"])
        said = [got["found"] or "recorded"] + ([f"symptoms: {got['symptoms']}"] if got["symptoms"] else [])
        w.add(id=f"ecg:{iso(got['t'])}", kind="measurement", ts=iso(got["t"]), author="me", is_me=True, title="ECG",
              text=f"ECG: {', '.join(said)} ({when:%Y-%m-%d %H:%M})",
              meta={k: got[k] for k in ("found", "symptoms", "device", "seconds") if got[k]})


# ---------------------------------------------------------------- with an iPhone backup (build_index.py)

STEPS_ASIDE_FOR = ("health", "health_samples", "phone_health")  # the backup's Health: health.py's, and iLEAPP's workouts


def in_the_backup(con):
    """A test for one of this file's records: whether the library (con, with STEPS_ASIDE_FOR loaded) has it from an iPhone backup.
    None when there's no backup's Health in it."""
    days, nights, body, minutes = set(), set(), set(), set()
    for kind, ts, title, text in con.execute("select kind, ts, title, text from records where source = 'health'"):
        if kind == "health_day":
            days.add(ts[:10])
        elif kind == "sleep":
            nights.add((title or "")[-10:])
        elif kind == "measurement":
            body.add((title, (text or "")[-11:-1]))
    for ts, in con.execute("select ts from records where source = 'phone_health' and kind = 'workout' and ts is not null"):
        try:
            t = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except ValueError:
            continue
        minutes.update((t + timedelta(minutes=m)).strftime("%Y-%m-%dT%H:%M") for m in (-1, 0, 1))
    if not (days or nights or body or minutes):
        return None
    readings = con.execute("select 1 from records where source = 'health_samples' limit 1").fetchone()
    first, last = (min(days | nights, default="~"), max(days | nights, default="")) if readings else ("~", "")

    def has(rec):
        kind = rec.get("kind")
        if kind == "health_day":
            return rec["ts"][:10] in days
        if kind == "sleep":
            return rec["title"][-10:] in nights
        if kind == "measurement":
            return (rec["title"], rec["text"][-11:-1]) in body
        if kind == "workout":
            return rec["ts"][:16] in minutes
        if kind == "health_sample":  # its id is <type>:<its day>…; the backup has every reading of its time
            return first <= rec["id"].split(":", 1)[1][:10] <= last
        return False
    return has
