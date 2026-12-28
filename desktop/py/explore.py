"""Explore: artifacts assembled from the corpus on this Mac, for the app's Explore page. Read-only, no network, no
model: every number comes from corpus.db, and every item carries the rowid of a record it rests on, so the app can
open it.

    python3 explore.py summary              one line per artifact, for the Explore page's cards
    python3 explore.py on-this-day [MM-DD]  every past year's same day: photos, people, searches, what you made
    python3 explore.py people               everyone you've talked to one on one, with their history, and your
                                            closest people each year
    python3 explore.py person KEY           one person over the years: messages by month and app, calls, photos
    python3 explore.py places               where your photos were taken, and trips: stretches of days away from home
    python3 explore.py rhythms              when in the day and week you message, browse, search, watch and code
    python3 explore.py firsts               firsts: each person, country, city, project and app
    python3 explore.py made                 what you made, day by day: code, writing, posts, photos; projects, every piece of writing, AI by app
    python3 explore.py groups               every group chat, from any app: who talks, when, its own words and emoji
    python3 explore.py listening            the music you played: artists and songs by year, your eras, songs on repeat
    python3 explore.py movement             your steps and sleep over the years: best days, streaks, bedtimes, trips
    python3 explore.py curiosity            what you searched for: each year's own topics, questions, rabbit holes, searches before trips
    python3 explore.py watching             what you watched: channels and shows, rewatches, late nights
    python3 explore.py journeys             every time you went somewhere far, worked out from where your photos (or
                                            anything else with a location) were made; which of them were flights
    python3 explore.py core                 core memories: the moments that stand out in your life (trips, big days,
                                            news several people wrote about, firsts, conversations that ran deep), each
                                            with its feeling, by rules
    python3 explore.py year [YYYY]          a year as a story: people, trips, distance, photos, what you made, steps;
                                            the latest year by default
    python3 explore.py stream [YYYY-MM]     a month as a stream of events, in order (connectors/stream.py): the latest
                                            month by default
    python3 explore.py stream-find YYYY-MM WORDS   which of the month's records say each word, for the page's search
    python3 explore.py records ROWID,...    records in brief, for an event's list of them
    python3 explore.py thumbs ROWID,...     small JPEGs of photos, base64; and which are videos, how long
    python3 explore.py media ROWID          a photo or video's file to play on this Mac, if it's here, and its id in Photos
    python3 explore.py faces KEY|NAME ...   a picture of each person (faces.py): their card's photo, else their face in
                                            Photos, else none
    python3 explore.py thread ROWID [before|after TS EDGE]   the conversation a message is in: its day, and a little
                                            either side; or the next messages before or after a time
    python3 explore.py embed KIND SPEC      what an Ask answer shows in place: a conversation, photos, a map, a day,
                                            a chart over time, a person, an email, songs, a trip, a calendar, or what a
                                            company decided about you

Times are in the zone you were in then (connectors/zones.py), or a record's own (photos and Health keep theirs), whatever
zone this Mac is in now; only what day it is today is this Mac's (UMP_TZ to change it).
Results are cached (UMP_EXPLORE_CACHE, else the temp folder) until corpus.db changes. While an artifact is built,
lines on stderr starting "@progress " say how far it is (JSON: part, 0 to 1), for the app's loading screen.
"""
import base64
import bisect
import collections
import hashlib
import json
import math
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

REPO = Path(os.environ.get("UMP_REPO") or Path(__file__).resolve().parents[2])
CORPUS = Path(os.environ.get("CORPUS_DIR") or REPO / "corpus")
sys.path.insert(0, str(REPO / "connectors"))
import zones  # noqa: E402
from library_paths import photos_libraries, record_path  # noqa: E402
from zones import local_zone, zone_of  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parent))
from faces import handle_of  # noqa: E402  (desktop/py/faces.py, beside this file)
DB = CORPUS / "corpus.db"
CACHE = Path(os.environ.get("UMP_EXPLORE_CACHE") or Path(tempfile.gettempdir()) / "ump-explore")
VERSION = 16  # bump when an artifact's shape changes, so old cached results aren't served

CHATS = ("imessage", "instagram", "messenger", "discord", "phone_whatsapp", "whatsapp", "whatsapp_export")
ONE_SIDED = {"discord"}  # exports that keep only your own messages
SEARCHES = (("google_activity", "search"), ("browser_history", "search"), ("chrome_synced", "search"))
VISITS = (("browser_history", "visit"), ("chrome_synced", "visit"), ("google_activity", "visit"))
APP_NAMES = {"imessage": "Messages", "instagram": "Instagram", "messenger": "Messenger", "discord": "Discord",
             "phone_whatsapp": "WhatsApp", "whatsapp": "WhatsApp", "whatsapp_export": "WhatsApp", "calls": "Calls", "gmail": "Gmail", "hotmail": "Outlook",
             "mail": "Mail", "x": "X", "reddit": "Reddit", "linkedin": "LinkedIn", "tiktok": "TikTok", "spotify": "Spotify", "chatgpt": "ChatGPT",
             "claude_ai": "Claude", "google_chat": "Google Chat", "notion": "Notion", "photos": "Photos",
             "git_commits": "Git", "phone_venmo": "Venmo", "phone_splitwise": "Splitwise", "phone_uberclient": "Uber",
             "phone_airbnb": "Airbnb", "phone_united_airlines": "United", "apple_notes": "Notes", "calendar": "Calendar",
             "facebook_activity": "Facebook", "instagram_activity": "Instagram"}


# ---------------------------------------------------------------- basics

TZ = local_zone()  # this Mac's, now: what day it is
_then = None


def then():
    """The zones you were in, as the library says (connect() looks again)."""
    global _then
    if _then is None:
        _then = zones.then(DB, TZ, CACHE)
    return _then


def today():
    return datetime.now(TZ).date()


# A time before 1900 or after tomorrow, or a clock's first second (a missing time read as 0: Unix's 1970, Apple's 2001,
# and 1900, a spreadsheet's), is a clock or a conversion gone wrong, not when something happened: it counts as no time
# at all, as it does for the years Your Year offers and the days On This Day looks at. Before 1990 is real (a scanned
# photo from 1985).
FIRST_YEAR = 1900
LATEST = datetime.now(timezone.utc) + timedelta(days=1)
APPLE_ZERO = datetime(2001, 1, 1, tzinfo=timezone.utc)
ZEROS = (datetime(1900, 1, 1, tzinfo=timezone.utc), datetime(1970, 1, 1, tzinfo=timezone.utc), APPLE_ZERO)
# The same, in SQL: a record's ts that can be right (as an ISO string: a first second's starts with it, or is that day).
SANE_TS = "ts >= '1900' and ts not like '1900-01-01T00:00:00%' and ts not like '1970-01-01T00:00:00%' and ts not like '2001-01-01T00:00:00%' and ts not in ('1900-01-01', '1970-01-01', '2001-01-01')"


def parse(ts, tz=None):
    """An ISO time from the corpus as a local datetime (UTC when it has no zone), in the record's own zone when it
    has one, else in the one you were in then; or None (no time, or one that can't be right)."""
    if not ts:
        return None
    if len(str(ts)) == 10:  # a day with no time is that day anywhere
        d = day_of(ts)
        return midnight(d) if d else None
    try:
        t = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    if t.year < FIRST_YEAR or t > LATEST or t in ZEROS:
        return None
    try:
        return t.astimezone(zone_of(tz) or then().zone(t))
    except (OverflowError, ValueError):
        return None


def midnight(d):
    """When a day began, where you were."""
    return datetime(d.year, d.month, d.day, tzinfo=then().on(d))


def utc_around(a, b):
    """The UTC times to look between for days a to b, whatever zone each record is in: a day either side. (What's found
    is then counted by its own local day.)"""
    return tuple(datetime(d.year, d.month, d.day).strftime("%Y-%m-%dT%H:%M:%S") for d in (a - timedelta(days=1), b + timedelta(days=2)))


def num(v):
    """A number from what a record holds (12, 12.5, "12.5"); 0 when it isn't one."""
    if isinstance(v, bool):
        return 0.0
    try:
        f = float(v)
    except (TypeError, ValueError):
        return 0.0
    return f if math.isfinite(f) else 0.0


def steps_of(meta):
    """A Health day's steps (0 when it says none, or something that isn't a count)."""
    return max(0.0, num(meta_of(meta).get("steps")))


def when(x):
    """An item's time, to put items in order: as text, two zones' times aren't."""
    return datetime.fromisoformat(x["ts"])


def local_date(ts):
    """The day a record's time was, where you were, or None."""
    if isinstance(ts, str) and len(ts) == 10:
        return day_of(ts)
    t = parse(ts)
    return t.date() if t else None


def day_of(ts):
    """A whole day's record (Health's, at midnight without a zone) as its date; None when it has none that can be
    right."""
    try:
        d = date.fromisoformat(str(ts)[:10])
    except (TypeError, ValueError):
        return None
    return d if FIRST_YEAR <= d.year and d <= LATEST.date() and d not in {z.date() for z in ZEROS} else None


def whole_day(ts, m):
    """An event that's all day, by its calendar or by a date with no time. m: its meta."""
    fields = m.get("fields") if isinstance(m.get("fields"), dict) else {}
    return len(str(ts)) == 10 or m.get("all_day") is True or str(fields.get("All Day") or "").casefold() in ("1", "true", "yes")


# Tests: a pause before each step, so an artifact takes long enough to watch it being built and the rest wait.
STEP_PAUSE = float(os.environ.get("UMP_EXPLORE_STEP_MS") or 0) / 1000


class Progress:
    """How far an artifact has got, all its steps together (0 to 1), as "@progress {json}" lines on stderr. An artifact
    built inside another one (people, for firsts) counts as that much of the outer one's current step."""
    stack = []

    def __init__(self, steps):
        self.steps, self.at, self.total, self.last = steps, 0, None, 0.0
        self.outer = Progress.stack[-1] if Progress.stack else None
        Progress.stack.append(self)

    def step(self, i, total=None):
        self.at, self.total = i, total
        if STEP_PAUSE and not self.outer:
            time.sleep(STEP_PAUSE)  # tests: long enough to see it going
        self.say(0, now=True)

    def tick(self, done):
        """Called often (every row); writes at most ten times a second."""
        if self.total and (done % 500 == 0 or self.total < 5000):
            self.say(min(1, done / self.total))

    def say(self, within, now=False):
        """How far through the current step it is (0 to 1)."""
        part = (self.at + within) / self.steps
        if self.outer:
            self.outer.say(part, now)
        elif now or time.monotonic() - self.last > 0.1:
            self.last = time.monotonic()
            try:
                sys.stderr.write("@progress " + json.dumps({"part": round(part, 4)}) + "\n")
                sys.stderr.flush()
            except (OSError, ValueError):
                pass

    def __enter__(self):
        return self

    def __exit__(self, *_):
        Progress.stack.remove(self)


def count_where(con, where, args=()):
    return con.execute(f"select count(*) from records where {where}", args).fetchone()[0]


class NothingYet(FileNotFoundError):
    """No library: nothing has been read."""


def connect():
    global _then
    _then = None
    if not DB.exists():
        raise NothingYet("Nothing is in your library yet.")  # shared/explore.ts NOTHING_YET
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=10)
    con.execute("PRAGMA query_only = ON")
    con.set_authorizer(lambda action, *_: sqlite3.SQLITE_DENY if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH) else sqlite3.SQLITE_OK)
    return con


def me_names():
    """You, by every name you go by (loosely, as key() compares them); and "me" and "you", which is how some exports
    write you."""
    try:
        d = json.loads((CORPUS / "identity.json").read_text())
    except (OSError, ValueError):
        d = {}
    d = d if isinstance(d, dict) else {}
    return {key(n) for n in (d.get("names") or []) + (d.get("usernames") or []) if n and key(n)} | {"me", "you"}


def key(name):
    """A person's name, compared loosely: "Grace Hopper", "grace hopper" and "Grace  Hopper!" are one person. One written
    in emoji alone is those; "?" is no name. Vowel signs are letters (किरण and करण are two people), though not the points
    Arabic and Hebrew can go without."""
    s = str(name or "").casefold()
    if not s.isascii():
        s = unicodedata.normalize("NFC", s)
        letters = "".join(c for c in s if c.isalnum() or (unicodedata.category(c) in ("Mn", "Mc")
                                                          and not 10 <= unicodedata.combining(c) <= 35 and not "\ufe00" <= c <= "\ufe0f"))  # those: an emoji's color
        if letters:
            return letters
    return re.sub(r"[\W_]+", "", s) or re.sub(r"[\s!-~]+", "", s)


def meta_of(m):
    """A record's meta as a dict: {} when it has none, or it isn't one (a list, a string, something cut off)."""
    try:
        d = json.loads(m) if m else {}
    except (ValueError, TypeError):
        return {}
    return d if isinstance(d, dict) else {}


# Country names as Apple's Photos writes them (English), to tell a country from a region, sea or landmark in a
# place line: "San Francisco, California, United States, San Francisco Bay".
COUNTRIES = set("""Afghanistan|Albania|Algeria|Andorra|Angola|Antigua and Barbuda|Argentina|Armenia|Aruba|Australia|Austria|
Azerbaijan|Bahamas|Bahrain|Bangladesh|Barbados|Belarus|Belgium|Belize|Benin|Bermuda|Bhutan|Bolivia|Bosnia and Herzegovina|
Botswana|Brazil|British Virgin Islands|Brunei|Bulgaria|Burkina Faso|Burundi|Cambodia|Cameroon|Canada|Cape Verde|Cayman Islands|
Central African Republic|Chad|Chile|China|Colombia|Comoros|Congo|Costa Rica|Côte d'Ivoire|Croatia|Cuba|Curaçao|Cyprus|Czechia|
Czech Republic|Democratic Republic of the Congo|Denmark|Djibouti|Dominica|Dominican Republic|Ecuador|Egypt|El Salvador|Equatorial Guinea|
Eritrea|Estonia|Eswatini|Ethiopia|Fiji|Finland|France|French Polynesia|Gabon|Gambia|Georgia|Germany|Ghana|Gibraltar|Greece|
Greenland|Grenada|Guadeloupe|Guam|Guatemala|Guinea|Guinea-Bissau|Guyana|Haiti|Honduras|Hong Kong|Hungary|Iceland|India|Indonesia|
Iran|Iraq|Ireland|Isle of Man|Israel|Italy|Jamaica|Japan|Jersey|Jordan|Kazakhstan|Kenya|Kiribati|Kosovo|Kuwait|Kyrgyzstan|Laos|
Latvia|Lebanon|Lesotho|Liberia|Libya|Liechtenstein|Lithuania|Luxembourg|Macao|Macau|Madagascar|Malawi|Malaysia|Maldives|Mali|Malta|
Marshall Islands|Martinique|Mauritania|Mauritius|Mexico|Micronesia|Moldova|Monaco|Mongolia|Montenegro|Morocco|Mozambique|Myanmar|
Namibia|Nauru|Nepal|Netherlands|New Caledonia|New Zealand|Nicaragua|Niger|Nigeria|North Korea|North Macedonia|Norway|Oman|Pakistan|
Palau|Palestinian Territories|Panama|Papua New Guinea|Paraguay|Peru|Philippines|Poland|Portugal|Puerto Rico|Qatar|Réunion|Romania|
Russia|Rwanda|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Samoa|San Marino|São Tomé and Príncipe|Saudi Arabia|
Senegal|Serbia|Seychelles|Sierra Leone|Singapore|Sint Maarten|Slovakia|Slovenia|Solomon Islands|Somalia|South Africa|South Korea|
South Sudan|Spain|Sri Lanka|Sudan|Suriname|Sweden|Switzerland|Syria|Taiwan|Tajikistan|Tanzania|Thailand|Timor-Leste|Togo|Tonga|
Trinidad and Tobago|Tunisia|Turkey|Türkiye|Turkmenistan|Turks and Caicos Islands|Tuvalu|Uganda|Ukraine|United Arab Emirates|
United Kingdom|United States|U.S. Virgin Islands|Uruguay|Uzbekistan|Vanuatu|Vatican City|Venezuela|Vietnam|Yemen|Zambia|Zimbabwe""".replace("\n", "").split("|"))


# Parts of a place line that are a county or the like, between a city and its state.
SUBREGION = re.compile(r"\b(County|Parish|Borough|Prefecture|Province|Oblast|Municipality)$", re.I)


def place_parts(text):
    """'Photo\\nPlace: Golden Gate Park, San Francisco, California, United States\\n...' -> ('San Francisco',
    'United States'): the city, and the country (the last part that is one; None when no part is). Photos lists a
    place from the most particular (a park, a neighborhood) out to the country, a state or region just before it; the
    city is the part before the region. A city that is its own region is named twice ("Tokyo, Tokyo, Japan"). With
    only two parts there's no telling a neighborhood and its city from a city and its state: the first, then."""
    m = re.search(r"^Place: (.+)$", text or "", re.M)
    if not m:
        return None, None
    parts = [p.strip() for p in m.group(1).split(",") if p.strip()]
    country = next((p for p in reversed(parts) if p in COUNTRIES), None)
    if country:
        parts = parts[:parts.index(country)]
    twice = next((a for a, b in zip(parts, parts[1:]) if a.casefold() == b.casefold()), None)
    if twice:
        return twice, country
    parts = [p for p in parts if not SUBREGION.search(p)] or parts
    if not parts:
        return None, country
    return (parts[-2] if len(parts) >= 3 else parts[0]), country


def spot_of(text):
    """A place line's first part, the most particular ("the West Loop"): for a day's photos, where in town."""
    m = re.search(r"^Place: ([^,\n]+)", text or "", re.M)
    p = m.group(1).strip() if m else None
    return None if not p or p in COUNTRIES else p


def people_in_photo(text):
    m = re.search(r"^People: (.+)$", text or "", re.M)
    return [p.strip() for p in m.group(1).split(",")] if m else []


def km(a, b):
    """Great-circle distance between (lat, lon) points."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(min(1, math.sqrt(h)))


def db_stamp():
    try:
        return f"{DB.stat().st_mtime_ns}:{DB.stat().st_size}"
    except OSError:
        return "none"


def cached(name, fn, *args, now=None):
    """fn(*args), kept until corpus.db changes. now: for one that's about today, what it takes today to be."""
    stamp = db_stamp()
    h = hashlib.sha1(json.dumps([VERSION, name, args, stamp, then().stamp(), str(now)]).encode()).hexdigest()[:16]
    f = CACHE / f"{name}-{h}.json"
    if f.exists():
        try:
            return json.loads(f.read_text())
        except (OSError, ValueError):
            pass
    out = fn(*args)
    if db_stamp() != stamp:
        return out  # the library changed meanwhile: this may hold what was just taken out of it
    try:
        CACHE.mkdir(parents=True, exist_ok=True)
        for old in CACHE.glob(f"{name}-*.json"):
            old.unlink(missing_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(out, ensure_ascii=False))
        tmp.replace(f)
    except OSError:
        pass
    return out


def sources_present(con):
    return {s for (s,) in con.execute("select distinct source from records")}


# ---------------------------------------------------------------- people

def chat_partner(source, thread_name, participants, meta, mine):
    """The one other person in a one-on-one conversation, or None for a group or a server channel."""
    if source == "imessage":
        return None if meta.get("group") else thread_name
    if source == "discord":
        name = thread_name or ""
        channel_type = meta.get("channel_type")
        if channel_type in ("GROUP_DM", 3, "3"):
            return None
        if channel_type not in ("DM", 1, "1") and not name.startswith(("Direct Message with", "DM with ")):
            return None
        return participants or name.removeprefix("Direct Message with").removeprefix("DM with ").strip(" .")
    others = [p.strip() for p in (participants or "").split(",") if p.strip() and key(p) not in mine]
    if participants:
        return others[0] if len(others) == 1 else None
    return thread_name


MESSAGES = f"kind = 'message' and source in ({','.join(repr(s) for s in CHATS)}) and ts is not null"

# Who's one person. Messages, calls and WhatsApp name people as your Contacts do, so a name there is one card, its
# numbers and addresses together, and the same person in any of them. The other apps (Instagram, Messenger, Discord)
# name people as they named themselves: there, two conversations with one name are two people. Otherwise a full name
# joins the same name elsewhere, and a first name alone ("Alex") joins only the one in your Contacts by exactly that
# name, or stays with its own app (Instagram's Alex and Messenger's needn't be one). A connector that knows
# (meta.person_id) joins whatever it says.
CONTACT_NAMED = ("imessage", "phone_whatsapp", "whatsapp", "whatsapp_export", "calls")
HANDLES = 6  # numbers and emails kept for each person, for their picture: a card has a few at most


def person_meta(meta):
    """A record's person_id and person_name, if it has them: its meta read only when it might (most messages don't)."""
    return meta_of(meta) if meta and '"person_id"' in str(meta) else {}


def identities(con, mine):
    """ident(source, thread, name, meta) -> the person's key (None for no one): from one look at every one-on-one
    conversation outside the Contacts-named apps, to know which names more than one of them has."""
    threads = collections.defaultdict(set)
    q = (f"select source, thread, thread_name, participants, meta from records where {MESSAGES} "
         f"and source not in ({','.join(repr(s) for s in CONTACT_NAMED)}) group by source, thread")
    for source, thread, thread_name, participants, meta in con.execute(q):
        who = chat_partner(source, thread_name, participants, meta_of(meta) if source == "discord" else {}, mine)
        if who and key(who) not in mine:
            threads[(source, key(who))].add(thread)
    # The names your Contacts give: a first name alone from another app can be one of these.
    contacts = {key(n) for (n,) in con.execute(f"select distinct thread_name from records where source = 'calls' or ({MESSAGES} "
                                               f"and source in ({','.join(repr(s) for s in CONTACT_NAMED)}))")}

    def ident(source, thread, name, meta=None):
        if meta and meta.get("person_id"):
            return f"id:{meta['person_id']}"
        k = key(name)
        if not k or source in CONTACT_NAMED:
            return k or None
        if len(threads.get((source, k), ())) > 1:
            return f"{source}:{thread}"  # one of several with this name in this app: this conversation's person
        if len(str(name).split()) < 2 and k not in contacts:
            return f"{source}:{k}"  # a first name or a handle alone, no one's in your Contacts: this app's
        return k
    return ident


def message_rows(con, mine, pg=None, ident=None):
    """(person key, display name, source, local time, is_me, rowid, thread) for every one-on-one message, oldest
    first (in the database's order: a library's times are UTC, so it's the order they happened, and nothing has to
    hold every message to sort them)."""
    ident = ident or identities(con, mine)
    q = f"select rowid, source, ts, is_me, thread, thread_name, participants, meta from records where {MESSAGES} order by ts"
    for i, (rowid, source, ts, is_me, thread, thread_name, participants, meta) in enumerate(con.execute(q)):
        if pg:
            pg.tick(i)
        m = meta_of(meta) if source in ("imessage", "discord") else {}
        who = chat_partner(source, thread_name, participants, m, mine)
        if not key(who) or key(who) in mine:
            continue
        pm = person_meta(meta)
        k = ident(source, thread, who, pm)
        t = parse(ts)
        if k and t:
            yield k, pm.get("person_name") or who, source, t, str(is_me) == "1", rowid, thread


def people(con=None):
    con = con or connect()
    mine = me_names()
    with Progress(4) as pg:  # messages, calls, who's in your photos, your closest each year
        return _people(con, mine, pg)


def _people(con, mine, pg):
    P = {}

    def person(k, name):
        p = P.get(k)
        if not p:
            p = P[k] = {"key": k, "names": collections.Counter(), "messages": 0, "sent": 0, "apps": collections.Counter(),
                        "years": collections.Counter(), "first": None, "last": None, "calls": 0, "call_minutes": 0.0,
                        "photos": 0, "starts_me": 0, "starts_them": 0, "_last": {}, "handles": set()}
        p["names"][name] += 1
        return p

    ident = identities(con, mine)
    pg.step(0, count_where(con, MESSAGES))
    for k, name, source, t, is_me, rowid, thread in message_rows(con, mine, pg, ident):
        p = person(k, name)
        p["messages"] += 1
        p["sent"] += is_me
        if len(p["handles"]) < HANDLES and (h := handle_of(source, thread)):
            p["handles"].add(h)
        p["apps"][source] += 1
        p["years"][t.year] += 1
        if not p["first"]:
            p["first"] = {"ts": t.isoformat(), "rowid": rowid, "app": source}
        p["last"] = {"ts": t.isoformat(), "rowid": rowid, "app": source}
        # A conversation starts after eight quiet hours: who broke the silence? (Not countable where the export
        # keeps only your side.)
        if source not in ONE_SIDED:
            prev = p["_last"].get(thread)
            if prev is None or (t - prev).total_seconds() > 8 * 3600:
                p["starts_me" if is_me else "starts_them"] += 1
            p["_last"][thread] = t
    pg.step(1, count_where(con, "source = 'calls'"))
    for i, (rowid, ts, thread, thread_name, meta) in enumerate(con.execute("select rowid, ts, thread, thread_name, meta from records where source = 'calls' and ts is not null")):
        pg.tick(i)
        pm = person_meta(meta)
        k = ident("calls", thread, thread_name, pm)
        if not k or key(thread_name) in mine:
            continue
        p = person(k, pm.get("person_name") or thread_name)
        p["calls"] += 1
        if len(p["handles"]) < HANDLES and (h := handle_of("calls", thread)):
            p["handles"].add(h)
        p["call_minutes"] += num(meta_of(meta).get("seconds")) / 60
    alias = merge_initials(P)
    # Photos often names people by first name alone ("Ada"): that's the one person you talk to with that first
    # name, when there's only one (of the people you've exchanged ten or more messages with): two Graces, no match.
    by_first = collections.defaultdict(list)
    for k, p in P.items():
        if p["messages"] >= 10:
            by_first[key(p["names"].most_common(1)[0][0].split()[0])].append(k)
    pg.step(2, count_where(con, "source = 'photos' and text like '%People:%'"))
    for i, (text,) in enumerate(con.execute("select text from records where source = 'photos' and text like '%People:%'")):
        pg.tick(i)
        for name in people_in_photo(text):
            k = alias.get(key(name), key(name))
            if k not in P and len(name.split()) == 1 and len(by_first.get(k, [])) == 1:
                P[by_first[k][0]].setdefault("photo_keys", set()).add(k)
                k = by_first[k][0]
            if k and k not in mine and k in P:
                P[k]["photos"] += 1
    pg.step(3)
    out = []
    for p in P.values():
        if p["messages"] + p["calls"] == 0:
            continue
        p.pop("_last")
        p["handles"] = sorted(p["handles"])  # for their picture (faces): never sent to the window
        p["photo_keys"] = sorted(p.get("photo_keys", ()))
        p["name"] = p.pop("names").most_common(1)[0][0]
        p["apps"] = dict(p["apps"].most_common())
        p["years"] = {str(y): n for y, n in sorted(p["years"].items())}
        p["call_minutes"] = round(p["call_minutes"])
        out.append(p)
    out.sort(key=lambda p: (-p["messages"], -p["calls"], p["name"].casefold()))  # most messages first, as the page says
    years = sorted({int(y) for p in out for y in p["years"]})
    circle = {}
    for y in years:
        ranked = sorted((p for p in out if p["years"].get(str(y))), key=lambda p: -p["years"][str(y)])
        circle[str(y)] = [{"key": p["key"], "name": p["name"], "messages": p["years"][str(y)]} for p in ranked[:10]]
    return {"people": out, "circle": circle, "total_messages": sum(p["messages"] for p in out)}


def merge_initials(P):
    """"Ada L" in Messages and "Ada Lovelace" in Instagram are one person: a name that ends in a lone initial
    joins the only other name with the same first name and that initial. Returns {merged key: kept key}."""
    alias = {}
    names = {k: p["names"].most_common(1)[0][0].split() for k, p in P.items()}
    for k, toks in names.items():
        if len(toks) != 2 or len(toks[1].rstrip(".")) != 1:
            continue
        first, initial = toks[0].casefold(), toks[1][0].casefold()
        match = [kk for kk, tt in names.items() if kk != k and len(tt) >= 2 and tt[0].casefold() == first
                 and len(tt[-1]) > 1 and tt[-1][0].casefold() == initial]
        if len(match) == 1:
            alias[k] = match[0]
    for k, into in alias.items():
        a, b = P.pop(k), P[into]
        full = b["names"].most_common(1)[0][0]
        for f in ("messages", "sent", "calls", "call_minutes", "photos", "starts_me", "starts_them"):
            b[f] += a[f]
        for f in ("names", "apps", "years", "handles"):
            b[f].update(a[f])
        b["names"][full] += 10 ** 9  # shown by the full name, not the initial
        b["first"] = min(filter(None, (a["first"], b["first"])), key=when, default=None)
        b["last"] = max(filter(None, (a["last"], b["last"])), key=when, default=None)
        b.setdefault("aliases", []).append(k)
    return alias


def person(k):
    con = connect()
    mine = me_names()
    # By the key Your People has them under ("instagram:alex"), or any of their names: "Grace H" in Messages is Grace
    # Hopper's page, when Your People made them one.
    entry = next((p for p in cached("people", people)["people"] if k == p["key"] or key(k) in (p["key"], *p.get("aliases", []))), None)
    k = entry["key"] if entry else key(k)
    keys = {k, *(entry.get("aliases", []) if entry else [])}
    photo_keys = keys | set(entry.get("photo_keys", []) if entry else [])
    with Progress(2) as pg:  # messages, then calls and photos together
        return _person(con, mine, k, entry, keys, photo_keys, pg)


def _person(con, mine, k, entry, keys, photo_keys, pg):
    months = collections.defaultdict(collections.Counter)
    hours = [0] * 24
    sample = []
    name = entry["name"] if entry else None
    ident = identities(con, mine)
    pg.step(0, count_where(con, MESSAGES))
    for pk, who, source, t, is_me, rowid, _ in message_rows(con, mine, pg, ident):
        if pk not in keys:
            continue
        name = name or who
        months[t.strftime("%Y-%m")][source] += 1
        hours[t.hour] += 1
        sample.append((t, rowid, is_me))
    calls = []
    pg.step(1)
    for rowid, ts, thread, thread_name, meta in con.execute("select rowid, ts, thread, thread_name, meta from records where source = 'calls'"):
        if ident("calls", thread, thread_name, person_meta(meta)) in keys:
            name = name or thread_name
            m = meta_of(meta)
            t = parse(ts)
            if t:
                calls.append({"ts": t.isoformat(), "rowid": rowid, "minutes": round(num(m.get("seconds")) / 60, 1),
                              "type": m.get("type"), "direction": m.get("direction")})
    photos, photo_months = [], collections.Counter()
    for rowid, ts, text, meta in con.execute("select rowid, ts, text, meta from records where source = 'photos' and text like '%People:%' order by ts"):
        if any(key(n) in photo_keys for n in people_in_photo(text)):
            photos.append(rowid)
            if t := parse(ts, meta_of(meta).get("timezone")):
                photo_months[t.strftime("%Y-%m")] += 1
    sample.sort()
    # Busiest days: the days you talked most, each with its first message.
    days = collections.Counter(t.date().isoformat() for t, _, _ in sample)
    first_of = {}
    for t, rowid, _ in sample:
        first_of.setdefault(t.date().isoformat(), rowid)
    busiest = [{"date": d, "messages": n, "rowid": first_of[d]} for d, n in days.most_common(8)]
    # The story of you two, month by month: yours, theirs, and the month's first message, to read it from there.
    story = {}
    for t, rowid, me in sample:
        m = story.setdefault(t.strftime("%Y-%m"), [0, 0, rowid])
        m[0 if me else 1] += 1
    longest = max(calls, key=lambda c: c["minutes"], default=None)
    words, emoji = both_words(con, sample, name, entry, mine)
    return {"key": k, "name": name, "months": {m: dict(c) for m, c in sorted(months.items())}, "hours": hours,
            "calls": calls[-200:], "call_count": len(calls), "photos": photos, "photo_count": len(photos),
            "busiest_days": busiest, "first": sample[0][1] if sample else None, "last": sample[-1][1] if sample else None,
            "story": story, "photo_months": dict(sorted(photo_months.items())), "words": words, "emoji": emoji,
            "longest_call": longest if longest and longest["minutes"] > 0 else None}


def both_words(con, sample, name, entry, mine):
    """The words and emoji you both use with someone: each of you two or more times, and (for words) far more with
    them than in your other one-on-one chats, with the first message either of you used each in. Reactions ("Loved
    ...") and links aren't anyone's words; nor are your names."""
    if not sample:
        return [], []
    order = {rowid: (t, me) for t, rowid, me in sample}
    ids = list(order)
    per = {}  # word -> [yours, theirs, first rowid, first time]
    emo = {}
    for c in range(0, len(ids), 900):
        chunk = ids[c:c + 900]
        for rowid, text in con.execute(f"select rowid, text from records where rowid in ({','.join('?' * len(chunk))})", chunk):
            body = re.sub(r"\[attachment: [^\]]*\]", " ", text or "")
            if not body.strip() or REACTED.match(body):
                continue
            t, me = order[rowid]
            for e in set(EMOJI.findall(body)):
                x = emo.setdefault(e, [0, 0])
                x[0 if me else 1] += 1
            for w in set(WORD.findall(URLS.sub(" ", body).casefold().replace("’", "'"))):
                w = w.replace("'", "")
                if 3 <= len(w) <= 24 and w not in STOPWORDS and not UNSPACED.search(w):
                    x = per.setdefault(w, [0, 0, rowid, t])
                    x[0 if me else 1] += 1
                    if t < x[3]:
                        x[2], x[3] = rowid, t
    # What's usual in your other one-on-one chats: a spread-out sample of them.
    total = count_where(con, MESSAGES)
    step = max(1, total // 40000)
    base, n_base = collections.Counter(), 0
    for (text,) in con.execute(f"select text from records where {MESSAGES} and rowid % ? = 0 limit 50000", (step,)):
        n_base += 1
        base.update({w.replace("'", "") for w in WORD.findall(URLS.sub(" ", text or "").casefold().replace("’", "'"))})
    try:
        own = [str(n) for n in json.loads((CORPUS / "identity.json").read_text()).get("names") or [] if n]
    except (OSError, ValueError, AttributeError, TypeError):
        own = []
    names = {tok for n in [name or "", *(entry or {}).get("aliases", []), *own, *mine] for tok in WORD.findall(str(n).casefold())}
    n_here = len(sample)
    scored = []
    for w, (a, b, rowid, _) in per.items():
        if a < 2 or b < 2 or w in names:
            continue
        ratio = ((a + b) / n_here) / ((base[w] + 1) / (n_base + 1))
        if ratio >= 3:
            scored.append((min(a, b) * math.log(ratio), w, a, b, rowid))
    scored.sort(reverse=True)
    words = [{"word": w, "mine": a, "theirs": b, "rowid": r} for _, w, a, b, r in scored[:12]]
    emoji = [{"emoji": e, "mine": a, "theirs": b} for e, (a, b) in sorted(emo.items(), key=lambda kv: -min(kv[1])) if a >= 2 and b >= 2][:8]
    return words, emoji


# ---------------------------------------------------------------- on this day

def on_this_day(md=None):
    con = connect()
    now = today()
    try:
        month, day = (int(x) for x in (md or now.strftime("%m-%d")).split("-"))
        date(2000, month, day)
    except ValueError:
        return {"error": f"There's no day {md} in the year."}
    mine = me_names()
    merged = merged_names()
    ident = identities(con, mine)
    first = con.execute(f"select min(ts) from records where {SANE_TS}").fetchone()[0]
    start_year = int(first[:4]) if first and first[:4].isdigit() else now.year
    years = []
    for y in range(now.year, start_year - 1, -1):
        try:
            d = date(y, month, day)
        except ValueError:  # 29 February
            continue
        if d > now:
            continue
        rows = [r for r in con.execute("select rowid, source, kind, ts, is_me, author, thread, thread_name, participants, title, text, meta "
                                       "from records where ts >= ? and ts < ? order by ts", utc_around(d, d))
                if r[1] not in ("health", "health_export") and (t := when_done(r[2], r[3], r[11] if r[2] in DATED_KINDS else None)) and t.date() == d]  # Health's days: by date, below
        if not rows:
            continue
        photos, places, threads, searches, watched, made, events, calls, steps = [], collections.Counter(), {}, [], [], [], [], [], None
        watch_count = videos = 0
        for rowid, source, kind, ts, is_me, author, thread, thread_name, participants, title, text, meta in rows:
            if source == "photos":
                photos.append(rowid)
                videos += meta_of(meta).get("type") == "video"
                p = spot_of(text)
                if p:
                    places[p] += 1
            elif kind == "message" and source in CHATS:
                # One person once, whichever apps you talked in (the busiest conversation opens); a group as a group.
                m = meta_of(meta) if source in ("imessage", "discord") else {}
                who = chat_partner(source, thread_name, participants, m, mine)
                pk = ident(source, thread, who, person_meta(meta)) if who else None
                if pk:
                    pk, name = merged.get(pk, (pk, person_meta(meta).get("person_name") or who))
                    t = threads.setdefault(("person", pk), {"name": name, "key": pk, "group": False, "members": [], "apps": collections.Counter(),
                                                            "messages": 0, "by_thread": collections.Counter(), "first": {}})
                else:
                    t = threads.setdefault(("group", source, thread), {"name": thread_name or "A group", "key": None, "group": True, "members": [],
                                                                       "apps": collections.Counter(), "messages": 0, "by_thread": collections.Counter(), "first": {}})
                    if str(is_me) != "1" and author and author not in t["members"] and len(t["members"]) < 3:
                        t["members"].append(author)
                t["messages"] += 1
                t["apps"][APP_NAMES.get(source, source)] += 1
                t["by_thread"][(source, thread)] += 1
                t["first"].setdefault((source, thread), rowid)
            elif kind == "search" and (source, kind) in SEARCHES:
                q = (title or text or "").removeprefix("Searched for ").strip()
                if q and q not in [s["text"] for s in searches]:
                    searches.append({"text": q[:120], "rowid": rowid})
            elif source == "google_activity" and kind == "media" and "youtube.com/watch" in (text or ""):
                watch_count += 1
                if title and not title.startswith("http"):  # the video's title, when Google kept it
                    watched.append({"title": title[:120], "rowid": rowid})
            elif source == "calls":
                calls.append({"name": merged.get(ident("calls", thread, thread_name, person_meta(meta)), (None, thread_name))[1], "rowid": rowid,
                              "minutes": round(num(meta_of(meta).get("seconds")) / 60, 1)})
            elif source.endswith("calendar") and kind == "event":
                events.append({"title": (title or "")[:100], "rowid": rowid})
            elif source in ("health", "health_export"):
                continue  # Health days are dated, not timed: looked up by date below
            elif (source == "git_commits" and str(is_me) == "1") or source in ("apple_notes", "notion") or \
                    (source == "documents" and str(is_me) == "1") or kind == "post" and not meta_of(meta).get("retweet_of"):
                made.append({"kind": made_kind(source, kind), "title": (title or (text or "").split("\n")[0])[:100], "rowid": rowid})
        # Health days are stored at local midnight without a zone: look them up by date.
        r = con.execute("select meta from records where source in ('health', 'health_export') and kind = 'health_day' and ts like ?", (f"{d.isoformat()}%",)).fetchone()
        if r:
            steps = int(steps_of(r[0])) or None
        top = []
        for t in sorted(threads.values(), key=lambda t: -t["messages"]):
            busiest = t.pop("by_thread").most_common(1)[0][0]
            apps = [a for a, _ in t.pop("apps").most_common()]
            t["rowid"], t["apps"], t["app"] = t.pop("first")[busiest], apps, " and ".join(apps)
            top.append(t)
        entry = {"year": y, "date": d.isoformat(), "ago": now.year - y,
                 "photos": {"count": len(photos), "videos": videos, "sample": spread(photos, 12), "ids": photos,
                            "places": [p for p, _ in places.most_common(4)]},
                 "messages": {"count": sum(t["messages"] for t in top), "threads": top, "conversations": len(top)},
                 "calls": calls, "searches": searches, "search_count": len(searches), "watched": watched,
                 "watch_count": watch_count, "made": made, "made_count": len(made), "events": events, "steps": steps}
        if entry["photos"]["count"] or entry["messages"]["count"] or searches or made or events or calls or watch_count:
            years.append(entry)
    out = {"date": f"{month:02d}-{day:02d}", "label": date(2000, month, day).strftime("%B %-d"), "years": years}
    if not years:
        out["nearest"] = nearest_days(con, date(2000, month, day))
    return out


def nearest_days(con, d):
    """For a day with nothing on it: how many days before and after it the nearest days with something are (in any
    year), or None."""
    have = set()
    shown = (f"source = 'photos' or (kind = 'message' and source in ({','.join(repr(c) for c in CHATS)})) or source = 'calls' "
             f"or (kind = 'search' and source in ({','.join(repr(a) for a, _ in SEARCHES)})) or (source = 'google_activity' and kind = 'media') "
             "or (source like '%calendar' and kind = 'event') or (source in ('git_commits', 'documents') and is_me = '1') "
             "or source in ('apple_notes', 'notion') or kind = 'post'")  # what a day here shows
    dated = "length(ts) = 10 or (kind = 'event' and json_extract(meta, '$.all_day') = 1)"
    for (h,) in con.execute(f"select distinct case when {dated} then substr(ts, 1, 10) else substr(ts, 1, 13) end from records where {SANE_TS} and ({shown})"):
        t = day_of(h) if len(h) == 10 else parse(f"{h}:00:00")
        if t:
            have.add((t.month, t.day))
    out = {"before": None, "after": None}
    for n in range(1, 367):
        for side, k in (("before", -n), ("after", n)):
            dd = d + timedelta(days=k)
            if out[side] is None and (dd.month, dd.day) in have:
                out[side] = n
    return out


def spread(items, n):
    """Up to n items spread evenly through the list (a day's photos from morning to night, not the first burst)."""
    if len(items) <= n:
        return list(items)
    step = len(items) / n
    return [items[int(i * step)] for i in range(n)]


def made_kind(source, kind):
    if source == "git_commits":
        return "code"
    if source in ("apple_notes", "notion", "notion_export", "documents"):
        return "writing"
    if source == "ai_coding":
        return "ai"
    if source == "photos":
        return "photos"
    return "posts"


# ---------------------------------------------------------------- places and trips

def places():
    with Progress(3) as pg:  # where you were, your trips, who you talked to on each
        return _places(connect(), pg)


def _places(con, pg):
    pts = located(con, pg)  # (local datetime, lat, lon, place, country, rowid)
    # The map: photos pooled into cells about 10 km across.
    cells = {}
    for t, lat, lon, place, country, rowid in pts:
        c = cells.setdefault((round(lat, 1), round(lon, 1)), {"lat": 0.0, "lon": 0.0, "photos": 0, "places": collections.Counter(),
                                                               "first": t, "last": t, "rowid": rowid, "days": set(),
                                                               "years": collections.Counter(), "ids": []})
        c["ids"].append(rowid)
        c["lat"] += lat
        c["lon"] += lon
        c["photos"] += 1
        c["last"] = t
        c["days"].add(t.date())
        c["years"][str(t.year)] += 1
        if place:
            c["places"][place] += 1
    points = [{"lat": round(c["lat"] / c["photos"], 4), "lon": round(c["lon"] / c["photos"], 4), "photos": c["photos"],
               "days": len(c["days"]), "place": c["places"].most_common(1)[0][0] if c["places"] else None,
               "first": c["first"].date().isoformat(), "last": c["last"].date().isoformat(), "rowid": c["rowid"],
               "sample": spread(c["ids"], 4),  # a few photos from there, first to last, shown on hover
               "years": dict(sorted(c["years"].items()))}  # photos there each year, for the map's year by year
              for c in cells.values()]
    points.sort(key=lambda p: -p["photos"])
    pg.step(1)
    homes = []
    trips = find_trips(con, pts, pg=pg, homes=homes)
    countries = collections.Counter()
    cities = collections.Counter()
    passport = {}  # each country, from the first day you were there
    for t, lat, lon, place, country, rowid in pts:
        if country:
            countries[country] += 1
            e = passport.setdefault(country, {"country": country, "first": t.date().isoformat(), "rowid": rowid, "photos": 0,
                                              "days": set(), "places": collections.Counter(), "ids": []})
            e["ids"].append(rowid)
            e["last"] = t.date().isoformat()
            e["photos"] += 1
            e["days"].add(t.date())
            if place:
                e["places"][place] += 1
        if place:
            cities[place] += 1
    return {"points": points, "trips": trips, "photos_with_place": len(pts), "countries": dict(countries.most_common()),
            "places": len(cities), "first": pts[0][0].date().isoformat() if pts else None,
            "last": pts[-1][0].date().isoformat() if pts else None,
            "passport": [{**{k: v for k, v in e.items() if k not in ("days", "places", "ids")}, "days": len(e["days"]), "sample": spread(e["ids"], 4),
                          "places": [p for p, _ in e["places"].most_common(3)], "years": sorted({str(d.year) for d in e["days"]}),
                          "trips": sum(e["country"] in tr["countries"] for tr in trips)} for e in passport.values()],
            "homes": homes}


def homes_by_day(pts):
    """Where home was on each day with photos, to half a degree: where you took photos on the most days in the 90 days
    around (it moves when you move). With each day's photos."""
    by_day = collections.defaultdict(list)
    for p in pts:
        by_day[p[0].date()].append(p)
    days = sorted(by_day)
    top = {d: collections.Counter((round(p[1] * 2) / 2, round(p[2] * 2) / 2) for p in by_day[d]).most_common(1)[0][0] for d in days}

    def home(d):
        votes = collections.Counter(top[dd] for dd in days_between(d - timedelta(days=45), d + timedelta(days=45)) if dd in top)
        return votes.most_common(1)[0][0] if votes else None

    return by_day, {d: home(d) for d in days}


def home_bases(by_day, home, min_days=30):
    """Where you lived, in order: runs of days with the same home, a run shorter than a month folded into the one
    before (a few weeks somewhere else isn't a move). Each named by the place most of its photos at home say."""
    runs = []
    for d in sorted(home):
        if home[d] is None:
            continue
        if runs and runs[-1]["h"] == home[d]:
            runs[-1]["to"] = d
        else:
            runs.append({"h": home[d], "from": d, "to": d})
    kept = []
    for r in runs:
        if kept and ((r["to"] - r["from"]).days < min_days or kept[-1]["h"] == r["h"]):
            kept[-1]["to"] = r["to"]
        else:
            kept.append(r)
    if len(kept) > 1 and (kept[0]["to"] - kept[0]["from"]).days < min_days:  # a short first run: part of the next
        kept[1]["from"] = kept[0]["from"]
        kept.pop(0)
    out = []
    for r in kept:
        at = [p for d in days_between(r["from"], r["to"]) for p in by_day.get(d, ()) if km(r["h"], (p[1], p[2])) <= 50]
        if not at:
            continue
        places = collections.Counter(p[3] for p in at if p[3])
        countries = collections.Counter(p[4] for p in at if p[4])
        out.append({"place": places.most_common(1)[0][0] if places else None, "country": countries.most_common(1)[0][0] if countries else None,
                    "lat": round(sum(p[1] for p in at) / len(at), 3), "lon": round(sum(p[2] for p in at) / len(at), 3),
                    "from": r["from"].isoformat(), "to": r["to"].isoformat(), "photos": len(at),
                    "days": len({p[0].date() for p in at}), "rowid": at[0][5], "sample": spread([p[5] for p in at], 4)})
    return out


def trip_route(photos, near=15):
    """A trip's stops in order: its photos one after another, a new stop on a new day or more than `near` km on."""
    stops = []
    for p in photos:
        s = stops[-1] if stops else None
        day = p[0].date().isoformat()
        if s and s["date"] == day and km((s["lat"], s["lon"]), (p[1], p[2])) <= near:
            s["photos"] += 1
            s["lat"] += (p[1] - s["lat"]) / s["photos"]
            s["lon"] += (p[2] - s["lon"]) / s["photos"]
        else:
            s = {"date": day, "lat": p[1], "lon": p[2], "photos": 1, "rowid": p[5], "places": collections.Counter()}
            stops.append(s)
        if p[3]:
            s["places"][p[3]] += 1
    return [{"date": s["date"], "lat": round(s["lat"], 4), "lon": round(s["lon"], 4),
             "place": s["places"].most_common(1)[0][0] if s["places"] else None, "photos": s["photos"], "rowid": s["rowid"]} for s in stops]


def find_trips(con, pts, away_km=100, gap_days=2, pg=None, homes=None):
    """Stretches of days whose photos are far from home (homes_by_day); a trip is consecutive days away, allowing a
    couple of days without photos in between. `homes`, a list, gets where you lived (home_bases)."""
    if not pts:
        return []
    by_day, home_of = homes_by_day(pts)
    days = sorted(by_day)
    if homes is not None:
        homes.extend(home_bases(by_day, home_of))
    names = collections.defaultdict(collections.Counter)  # a home's name: the place its photos say most
    for p in pts:
        if p[3]:
            names[(round(p[1] * 2) / 2, round(p[2] * 2) / 2)][p[3]] += 1

    away = {}
    for d in days:
        h = home_of[d]
        far = [p for p in by_day[d] if h and km(h, (p[1], p[2])) > away_km]
        if far and len(far) * 2 >= len(by_day[d]):  # most of that day's photos
            away[d] = (far, h)
    trips, cur = [], []
    for d in sorted(away):
        if cur and (d - cur[-1]).days > gap_days + 1:
            trips.append(cur)
            cur = []
        cur.append(d)
    if cur:
        trips.append(cur)
    out = []
    merged = merged_names()
    ident = identities(con, me_names())
    if pg:
        pg.step(2, len(trips))
    for i, ds in enumerate(trips):
        if pg:
            pg.tick(i)
        photos = [p for d in ds for p in away[d][0]]
        h = away[ds[0]][1]
        places, countries = collections.Counter(), collections.Counter()
        for p in photos:
            if p[3]:
                places[p[3]] += 1
            if p[4]:
                countries[p[4]] += 1
        far = max(photos, key=lambda p: km(h, (p[1], p[2])))
        start, end = ds[0], ds[-1]
        out.append({"id": f"{start.isoformat()}-{i}", "start": start.isoformat(), "end": end.isoformat(),
                    "days": (end - start).days + 1, "photos": len(photos), "places": [p for p, _ in places.most_common(6)],
                    "countries": [c for c, _ in countries.most_common()], "farthest_km": round(km(h, (far[1], far[2]))),
                    "lat": round(sum(p[1] for p in photos) / len(photos), 3), "lon": round(sum(p[2] for p in photos) / len(photos), 3),
                    "sample": spread([p[5] for p in photos], 12), "photo_ids": [p[5] for p in photos],  # every one, in order
                    # Where it went, stop by stop (each stop's photos are the next ones in photo_ids), from home.
                    "route": trip_route(photos), "home": {"lat": h[0], "lon": h[1], "place": names[h].most_common(1)[0][0] if names[h] else None},
                    "people": trip_people(con, start, end, merged, ident),
                    "money": sum(start <= (local_date(ts) or date.min) <= end for (ts,) in con.execute(
                        "select ts from records where source in ('phone_splitwise', 'phone_venmo') and ts >= ? and ts < ?", utc_around(start, end)))})
    out.sort(key=lambda t: t["start"], reverse=True)
    return out


def days_between(a, b):
    d = a
    while d <= b:
        yield d
        d += timedelta(days=1)


def merged_names():
    """{key: (kept key, display name)} for everyone in the people artifact, including the names merged into others."""
    out = {}
    for p in cached("people", people)["people"]:
        for k in [p["key"], *p.get("aliases", [])]:
            out[k] = (p["key"], p["name"])
    return out


def trip_people(con, start, end, merged=None, ident=None):
    """Who you messaged most during a trip (from one day to another), by the names the people artifact uses."""
    mine = me_names()
    merged = merged if merged is not None else merged_names()
    ident = ident or identities(con, mine)
    c = collections.Counter()
    names = {}
    for ts, source, thread, thread_name, participants, meta in con.execute(
            f"select ts, source, thread, thread_name, participants, meta from records where kind = 'message' and source in ({','.join('?' * len(CHATS))}) "
            "and ts >= ? and ts < ?", (*CHATS, *utc_around(start, end))):
        if not start <= (local_date(ts) or date.min) <= end:
            continue
        who = chat_partner(source, thread_name, participants, meta_of(meta) if source in ("imessage", "discord") else {}, mine)
        k = ident(source, thread, who, person_meta(meta)) if who and key(who) not in mine else None
        if k:
            k, name = merged.get(k, (k, person_meta(meta).get("person_name") or who))
            c[k] += 1
            names[k] = name
    return [{"key": k, "name": names[k], "messages": n} for k, n in c.most_common()]


# ---------------------------------------------------------------- rhythms

def rhythms():
    con = connect()
    # Each kind's records, by a query; searches and videos are the ones Curiosity and Watching count (each search
    # once, every video service), so the pages agree.
    kinds = {
        "messages": ("Messages you sent", f"kind = 'message' and is_me = '1' and source in ({','.join(repr(s) for s in CHATS)})"),
        "browsing": ("Pages you visited", " or ".join(f"(source = '{s}' and kind = '{k}')" for s, k in VISITS)),
        "searches": ("Searches", lambda: (t for t, _, _ in searches(con))),
        "watching": ("Videos you watched", lambda: (v[0] for v in videos(con))),
        "coding": ("Code you wrote", "(source = 'git_commits' and is_me = '1') or (source = 'ai_coding' and is_me = '1')"),
        "photos": ("Photos you took", "source = 'photos'"),
    }
    with Progress(len(kinds) + 1) as pg:  # each kind, then your steps
        return _rhythms(con, kinds, pg)


def _rhythms(con, kinds, pg):
    out = {}
    for si, (k, (label, where)) in enumerate(kinds.items()):
        pg.step(si)
        grid = [[0] * 24 for _ in range(7)]  # Monday first
        by_year = collections.defaultdict(lambda: [0] * 24)
        grid_of_year = collections.defaultdict(lambda: [[0] * 24 for _ in range(7)])  # each year's own day by hour
        last_of_day, per_day = {}, collections.Counter()
        n = 0
        times = where() if callable(where) else (parse(ts, meta_of(meta).get("timezone") if meta else None) for ts, meta in con.execute(
            f"select ts, case when source = 'photos' then meta end from records where ({where}) and ts is not null"))
        for t in times:
            if not t:
                continue
            n += 1
            pg.tick(n)
            grid[t.weekday()][t.hour] += 1
            by_year[t.year][t.hour] += 1
            grid_of_year[t.year][t.weekday()][t.hour] += 1
            # Late nights count toward the day before: a day runs from 5 am to 5 am.
            d = (t - timedelta(hours=5)).date()
            hrs = (t - datetime(d.year, d.month, d.day, tzinfo=t.tzinfo)).total_seconds() / 3600
            per_day[d] += 1
            if hrs > last_of_day.get(d, -1):
                last_of_day[d] = hrs
        if not n:
            continue
        # Only busy days say when a day ends: on a day with two messages, the last one isn't a bedtime.
        late = collections.defaultdict(list)
        for d, hrs in last_of_day.items():
            if per_day[d] >= 5:
                late[d.year].append(hrs)
        total_by_hour = [sum(grid[w][h] for w in range(7)) for h in range(24)]
        out[k] = {"label": label, "count": n, "grid": grid,
                  "peak_hour": max(range(24), key=lambda h: total_by_hour[h]),
                  "peak_day": max(range(7), key=lambda w: sum(grid[w])),
                  "after_midnight": round(sum(total_by_hour[h] for h in range(0, 5)) / n, 3),
                  "weekend": round(sum(sum(grid[w]) for w in (5, 6)) / n, 3),
                  "years": {str(y): v for y, v in sorted(by_year.items())},
                  "grids": {str(y): g for y, g in sorted(grid_of_year.items())},
                  # Median time of the day's last activity, as hours after midnight (25.5 = 1:30 am).
                  "bedtime": {str(y): round(sorted(v)[len(v) // 2], 2) for y, v in sorted(late.items()) if len(v) >= 30}}
    pg.step(len(kinds))
    steps_by_day = [[] for _ in range(7)]
    steps_by_month = collections.defaultdict(list)
    for ts, meta in con.execute("select ts, meta from records where source in ('health', 'health_export') and kind = 'health_day'"):
        d = day_of(ts)
        if not d:
            continue
        s = steps_of(meta)
        if s:
            steps_by_day[d.weekday()].append(s)
            steps_by_month[d.strftime("%Y-%m")].append(s)
    steps = None
    if any(steps_by_day):
        steps = {"weekday": [round(sum(v) / len(v)) if v else 0 for v in steps_by_day],
                 "months": {m: round(sum(v) / len(v)) for m, v in sorted(steps_by_month.items())},
                 "days": sum(len(v) for v in steps_by_day), "goal": STEP_GOAL}
    return {"kinds": out, "steps": steps, "timezone": then().only()}  # None: more than one


# ---------------------------------------------------------------- firsts

def firsts():
    with Progress(4) as pg:  # your people, their first messages, places and countries, projects and apps
        return _firsts(connect(), me_names(), pg)


def _firsts(con, mine, pg):
    items = []
    seen = set()
    pg.step(0)
    merged = merged_names()
    talked = {p["key"] for p in cached("people", people)["people"] if p["messages"] >= 20}
    pg.step(1, count_where(con, MESSAGES))
    for k, who, source, t, is_me, rowid, _ in message_rows(con, mine, pg):
        k = merged.get(k, (k,))[0]  # a name merged into another (an initial) is that person
        if k not in seen:
            seen.add(k)
            items.append({"kind": "person", "what": who, "ts": t.isoformat(), "rowid": rowid, "detail": APP_NAMES.get(source, source), "key": k})
    # Only people you went on to talk to: a first message nobody answered isn't much of a first.
    items = [i for i in items if i.pop("key") in talked]
    countries, first_at, place_days = set(), {}, collections.defaultdict(set)
    for t, _, _, place, country, rowid in located(con, pg, step=2):  # where you were, not where a saved picture was
        if country and country not in countries:
            countries.add(country)
            items.append({"kind": "country", "what": country, "ts": t.isoformat(), "rowid": rowid, "detail": place})
        if place:
            place_days[place].add(t.date())
            first_at.setdefault(place, {"kind": "place", "what": place, "ts": t.isoformat(), "rowid": rowid, "detail": country})
    # A place you were on three different days, not every café a photo happened to name.
    items += [first_at[p] for p, ds in place_days.items() if len(ds) >= 3]
    pg.step(3)
    repos = set()
    for rowid, ts, thread_name, title in con.execute("select rowid, ts, thread_name, title from records where source = 'git_commits' "
                                                     "and is_me = '1' and ts is not null order by ts"):
        t = parse(ts)
        if t and thread_name and thread_name not in repos:
            repos.add(thread_name)
            items.append({"kind": "project", "what": thread_name, "ts": t.isoformat(), "rowid": rowid, "detail": (title or "")[:80]})
    def first_of(source):
        """A source's first record with a time that can be right: (rowid, local time), or None."""
        for rowid, ts, meta in con.execute(f"select rowid, ts, case when kind in ('photo', 'video') then meta end from records where source = ? and {SANE_TS} order by ts limit 200", (source,)):
            t = parse(ts, meta_of(meta).get("timezone"))
            if t:
                return rowid, t
        return None

    apps = {}
    for source, label in APP_NAMES.items():
        if source in ("photos", "calendar", "apple_notes", "git_commits"):
            continue  # milestones below
        r = first_of(source)
        if r and (label not in apps or r[1] < when(apps[label])):
            apps[label] = {"kind": "app", "what": label, "ts": r[1].isoformat(), "rowid": r[0], "detail": None}
    items += apps.values()
    for kind_, src in (("photo", "photos"), ("note", "apple_notes"), ("commit", "git_commits")):
        r = first_of(src)
        if r:
            items.append({"kind": "milestone", "what": {"photo": "Your first photo", "note": "Your first note", "commit": "Your first commit"}[kind_],
                          "ts": r[1].isoformat(), "rowid": r[0], "detail": None})
    items.sort(key=when)
    return {"items": items, "counts": dict(collections.Counter(i["kind"] for i in items))}


# ---------------------------------------------------------------- what you made

NOT_RETWEET = "json_extract(meta, '$.retweet_of') is null"  # someone else's post you passed on (X), not yours

def made():
    con = connect()
    kinds = {
        "code": ("Code", "source = 'git_commits' and is_me = '1'"),
        "ai": ("AI conversations", "(source in ('ai_coding', 'chatgpt', 'claude_ai') or (source = 'x' and kind = 'ai_turn')) and is_me = '1'"),  # x: Grok
        "writing": ("Writing", "source in ('apple_notes', 'notion', 'notion_export') or (source = 'documents' and is_me = '1')"),
        "posts": ("Posts", f"kind = 'post' and {NOT_RETWEET}"),
        "photos": ("Photos", "source = 'photos'"),
    }
    with Progress(len(kinds)) as pg:
        return _made(con, kinds, pg)


def _made(con, kinds, pg):
    days = collections.defaultdict(collections.Counter)
    totals = collections.defaultdict(collections.Counter)
    biggest = {}
    for si, (k, (label, where)) in enumerate(kinds.items()):
        pg.step(si)
        seen_threads = set()
        n = 0
        for rowid, ts, thread, meta in con.execute(f"select rowid, ts, thread, case when source = 'photos' then meta end from records "
                                                   f"where ({where}) and ts is not null"):
            t = parse(ts, meta_of(meta).get("timezone") if meta else None)
            if not t:
                continue
            n += 1
            pg.tick(n)
            if k == "ai":  # one per conversation per day, not one per prompt
                tag = (thread, t.date())
                if tag in seen_threads:
                    continue
                seen_threads.add(tag)
            d = t.date().isoformat()
            days[d][k] += 1
            totals[str(t.year)][k] += 1
            if days[d][k] > biggest.get(k, (0, None, None))[0]:
                biggest[k] = (days[d][k], d, rowid)
    active = sorted(d for d, c in days.items() if any(n for kk, n in c.items() if kk != "photos"))
    best, run, prev = (0, None, None), 0, None
    for d in active:
        cur = date.fromisoformat(d)
        run = run + 1 if prev and (cur - prev).days == 1 else 1
        if run > best[0]:
            best = (run, (cur - timedelta(days=run - 1)).isoformat(), d)
        prev = cur
    return {"labels": {k: v[0] for k, v in kinds.items()}, "days": {d: dict(c) for d, c in sorted(days.items())},
            "totals": {y: dict(c) for y, c in sorted(totals.items())},
            "busiest": {k: {"count": v[0], "date": v[1], "rowid": v[2]} for k, v in biggest.items()},
            "streak": {"days": best[0], "start": best[1], "end": best[2]},
            "projects": made_projects(con, kinds["code"][1]), "writing": made_writing(con, kinds["writing"][1]), "ai": made_ai(con, kinds["ai"][1])}


def made_projects(con, where):
    """Each project you committed to, first to last: one per repository (its copies in other folders are the same
    one, by where it's pushed), each commit once (a copy has the same commits), month by month."""
    groups = {}
    for rowid, ts, thread, name, title, meta in con.execute(f"select rowid, ts, thread, thread_name, title, meta from records where ({where}) and ts is not null order by ts"):
        t = parse(ts)
        if not t:
            continue
        m = meta_of(meta)
        k = str(m.get("remote") or thread or name or "")
        g = groups.setdefault(k, {"names": collections.Counter(), "seen": set(), "months": collections.Counter(), "first": None, "last": None, "rowid": rowid})
        tag = (t.isoformat(), title)
        if tag in g["seen"]:
            continue
        g["seen"].add(tag)
        g["names"][name or Path(str(thread or "")).name or "A project"] += 1
        g["months"][t.strftime("%Y-%m")] += 1
        g["first"] = g["first"] or t.isoformat()
        g["last"], g["rowid"] = t.isoformat(), rowid
    out = [{"name": g["names"].most_common(1)[0][0], "commits": len(g["seen"]), "first": g["first"], "last": g["last"], "rowid": g["rowid"],
            "months": dict(sorted(g["months"].items()))} for g in groups.values() if g["seen"]]
    return sorted(out, key=lambda p: (p["last"], p["commits"]), reverse=True)


WRITING_FROM = {"apple_notes": "Notes", "notion": "Notion", "notion_export": "Notion", "documents": "Documents"}


def made_writing(con, where):
    """Every note and document, oldest first: its title (or first line), how many words, and where it was written."""
    out = []
    for rowid, source, ts, title, text in con.execute(f"select rowid, source, ts, title, text from records where ({where}) and ts is not null order by ts"):
        t = parse(ts)
        if not t:
            continue
        text = str(text or "")
        name = str(title or "").strip() or next((ln.strip() for ln in text.splitlines() if ln.strip()), "") or "Untitled"
        out.append({"title": name[:90], "words": len(text.split()), "ts": t.isoformat(), "rowid": rowid, "from": WRITING_FROM.get(source, "Writing")})
    return out


AI_APPS = {"chatgpt": "ChatGPT", "claude_ai": "Claude", "x": "Grok", "codex": "Codex", "claude-code": "Claude Code"}


def made_ai(con, where):
    """AI conversations each year, by the app they were in: one per conversation (counted the year it started)."""
    seen, out = set(), collections.defaultdict(collections.Counter)
    for source, ts, thread, meta in con.execute(f"select source, ts, thread, meta from records where ({where}) and ts is not null order by ts"):
        if (source, thread) in seen:
            continue
        t = parse(ts)
        if not t:
            continue
        seen.add((source, thread))
        app = AI_APPS.get(str(meta_of(meta).get("tool") or "").lower()) if source == "ai_coding" else AI_APPS.get(source)
        out[str(t.year)][app or "Other"] += 1
    return {y: dict(c.most_common()) for y, c in sorted(out.items())}


# ---------------------------------------------------------------- listening

# What the Mac said was playing (Now Playing): music apps only; the rest (Netflix, a video in a browser) is watching.
NO_ARTIST = "Unknown artist"  # a song that doesn't say who it's by (a file of your own): counted, but in no list of artists
MUSIC_APPS = ("spotify", "music", "tidal", "deezer", "soundcloud", "pandora", "youtube music", "amazon music", "qobuz", "bandcamp")
QUARTER = lambda t: f"{t.year}-Q{(t.month - 1) // 3 + 1}"  # noqa: E731


def plays(con, pg=None):
    """(local time, track, artist, seconds or None, rowid, from) for every song played: Spotify's streaming history,
    what the Mac was playing in a music app, and YouTube's artist channels ("Artist - Topic" is YouTube Music's)."""
    where = ("ts is not null and ((source = 'spotify' and kind = 'media') or (source = 'app_usage' and kind = 'media') "
             "or (source = 'google_activity' and kind = 'media' and text like '%- Topic%'))")
    if pg:
        pg.step(0, count_where(con, where))
    out = []
    for i, (rowid, source, ts, title, text, meta) in enumerate(con.execute(f"select rowid, source, ts, title, text, meta from records where {where}")):
        if pg:
            pg.tick(i)
        m = meta_of(meta)
        if source == "spotify":
            artist, secs, via = m.get("artist") or (NO_ARTIST if m.get("what") == "song" else None), m.get("seconds"), "Spotify"
            if isinstance(secs, (int, float)) and secs < 30:  # Spotify counts a play from 30 seconds; less is a skip
                continue
        elif source == "app_usage":
            if not any(a in str(m.get("app") or "").casefold() for a in MUSIC_APPS):
                continue
            artist, secs, via = m.get("artist"), m.get("duration"), str(m.get("app"))
        else:
            lines = (text or "").split("\n")
            channel = lines[1].strip() if len(lines) > 1 else ""
            if not channel.endswith(" - Topic"):
                continue
            artist, secs, via = channel[: -len(" - Topic")], None, "YouTube"
        t = parse(ts)
        if t and title and artist:
            out.append((t, str(title).strip(), str(artist).strip(), num(secs) if isinstance(secs, (int, float)) else None, rowid, via))
    out.sort(key=lambda p: p[0])
    return out


def listening():
    with Progress(2) as pg:  # songs, then artists over the years
        return _listening(connect(), pg)


def span_unit(first, last):
    """The step a stretch of time is drawn in: weeks for a few months, months for a few years, else quarters."""
    days = (last.date() - first.date()).days
    return "week" if days <= 210 else "month" if days <= 1100 else "quarter"


def bucket_of(t, unit):
    if unit == "week":
        return (t.date() - timedelta(days=t.weekday())).isoformat()  # the Monday it starts on
    return t.strftime("%Y-%m") if unit == "month" else QUARTER(t)


def bucket_keys(a, b, unit):
    """Every step from a to b, so quiet ones show as gaps."""
    out = []
    if unit == "week":
        d, end = date.fromisoformat(a), date.fromisoformat(b)
        while d <= end:
            out.append(d.isoformat())
            d += timedelta(days=7)
        return out
    if unit == "month":
        y, m = map(int, a.split("-"))
        while f"{y}-{m:02d}" <= b:
            out.append(f"{y}-{m:02d}")
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
        return out
    y, q = map(int, a.split("-Q"))
    while (y, q) <= tuple(map(int, b.split("-Q"))):
        out.append(f"{y}-Q{q}")
        y, q = (y + 1, 1) if q == 4 else (y, q + 1)
    return out


def song_timeline(ps, n_artists=8):
    """Plays step by step (weeks, months or quarters, by how long they run): each step's count and its most-played
    song (opening its latest play in that step), and the top artists' plays in each step (each opening their latest)."""
    if not ps:
        return None
    unit = span_unit(ps[0][0], ps[-1][0])
    keys = bucket_keys(bucket_of(ps[0][0], unit), bucket_of(ps[-1][0], unit), unit)
    at = {k: i for i, k in enumerate(keys)}
    counts, songs, latest = [0] * len(keys), [collections.Counter() for _ in keys], [{} for _ in keys]
    by_artist, artist_steps, artist_latest = collections.Counter(), collections.defaultdict(lambda: [0] * len(keys)), {}
    for t, track, artist, _, rowid, _ in ps:
        i = at[bucket_of(t, unit)]
        counts[i] += 1
        songs[i][(track, artist)] += 1
        latest[i][(track, artist)] = rowid
        if artist != NO_ARTIST:
            by_artist[artist] += 1
            artist_steps[artist][i] += 1
            artist_latest[artist] = rowid
    top = []
    for i in range(len(keys)):
        if songs[i]:
            (tr, ar), n = songs[i].most_common(1)[0]
            top.append({"title": tr, "artist": ar, "plays": n, "rowid": latest[i][(tr, ar)]})
        else:
            top.append(None)
    return {"unit": unit, "keys": keys, "plays": counts, "top": top,
            "artists": [{"name": a, "values": artist_steps[a], "rowid": artist_latest[a]} for a, _ in by_artist.most_common(n_artists)]}


def _listening(con, pg):
    ps = plays(con, pg)
    pg.step(1)
    # Every play opens the latest of its kind: an artist's or song's latest play (in the year, for a year's), a day's
    # song on repeat that day, an era's in that era.
    artists, tracks, day_track, day_rowid = {}, {}, collections.Counter(), {}
    years = collections.defaultdict(lambda: {"plays": 0, "seconds": 0, "artists": collections.Counter(), "tracks": collections.Counter(), "hours": [0] * 24,
                                             "weekday": [0] * 7, "latest": {}})
    quarters = collections.defaultdict(collections.Counter)
    quarter_rowid = {}
    months, by_hour, weekday, via = collections.Counter(), [0] * 24, [0] * 7, collections.Counter()
    first_heard = {}
    for t, track, artist, secs, rowid, src in ps:
        tk = (track, artist)
        tr = tracks.setdefault(tk, {"title": track, "artist": artist, "plays": 0, "rowid": rowid, "first": t.isoformat()})
        tr["plays"] += 1
        tr["rowid"] = rowid
        day_track[(track, artist, t.date().isoformat())] += 1
        day_rowid[(track, artist, t.date().isoformat())] = rowid
        y = years[str(t.year)]
        y["plays"] += 1
        y["seconds"] += secs or 0
        y["tracks"][tk] += 1
        y["hours"][t.hour] += 1
        y["weekday"][t.weekday()] += 1
        y["latest"][tk] = rowid
        months[t.strftime("%Y-%m")] += 1
        by_hour[t.hour] += 1
        weekday[t.weekday()] += 1
        via[src] += 1
        if artist == NO_ARTIST:
            continue
        a = artists.setdefault(artist, {"name": artist, "plays": 0, "seconds": 0, "first": t.isoformat(), "last": t.isoformat(), "rowid": rowid, "years": collections.Counter()})
        a["plays"] += 1
        a["seconds"] += secs or 0
        a["last"], a["rowid"] = t.isoformat(), rowid
        a["years"][str(t.year)] += 1
        y["artists"][artist] += 1
        y["latest"][artist] = rowid
        first_heard.setdefault(artist, str(t.year))
        quarters[QUARTER(t)][artist] += 1
        quarter_rowid[(QUARTER(t), artist)] = rowid
    new_by_year = collections.Counter(first_heard.values())
    # Your eras: each quarter's most-played artist, when they had a real share of it; the same artist quarter after
    # quarter is one era.
    eras = []
    for q in sorted(quarters):
        c = quarters[q]
        top, n = c.most_common(1)[0]
        if n < 10 or n < 0.08 * sum(c.values()):
            continue
        if eras and eras[-1]["artist"] == top:
            eras[-1]["end"], eras[-1]["plays"], eras[-1]["rowid"] = q, eras[-1]["plays"] + n, quarter_rowid[(q, top)]
        else:
            eras.append({"artist": top, "start": q, "end": q, "plays": n, "rowid": quarter_rowid[(q, top)]})

    def on_repeat(year=None, n=10):
        """One song three or more times in a day, most first."""
        return [{"title": tr, "artist": ar, "date": d, "plays": c, "rowid": day_rowid[(tr, ar, d)]}
                for (tr, ar, d), c in day_track.most_common() if c >= 3 and (year is None or d[:4] == year)][:n]
    repeat = on_repeat()
    rank = lambda xs, k: sorted(xs, key=lambda x: -x[k])  # noqa: E731
    top_artists = [{**a, "minutes": round(a["seconds"] / 60), "years": dict(sorted(a["years"].items()))} for a in rank(artists.values(), "plays")[:60]]
    for a in top_artists:
        del a["seconds"]
    return {
        "plays": len(ps), "minutes": round(sum(p[3] or 0 for p in ps) / 60), "artists": len(artists), "songs": len(tracks),
        "first": {"title": ps[0][1], "artist": ps[0][2], "ts": ps[0][0].isoformat(), "rowid": ps[0][4]} if ps else None,
        "last": ps[-1][0].isoformat() if ps else None, "from": dict(via.most_common()),
        "top_artists": top_artists, "top_tracks": rank(tracks.values(), "plays")[:50],
        "years": {yy: {"plays": v["plays"], "minutes": round(v["seconds"] / 60), "artists": len(v["artists"]), "new_artists": new_by_year.get(yy, 0),
                       "top_artists": [{"name": a, "plays": n, "rowid": v["latest"][a]} for a, n in v["artists"].most_common(40)],
                       "top_tracks": [{"title": tr, "artist": ar, "plays": n, "rowid": v["latest"][(tr, ar)]} for (tr, ar), n in v["tracks"].most_common(30)],
                       "by_hour": v["hours"], "weekday": v["weekday"], "on_repeat": on_repeat(yy),
                       "timeline": song_timeline([p for p in ps if str(p[0].year) == yy])}
                  for yy, v in sorted(years.items())},
        "eras": eras, "on_repeat": repeat, "months": dict(sorted(months.items())), "by_hour": by_hour, "weekday": weekday,
        "timeline": song_timeline(ps),
    }


# ---------------------------------------------------------------- moving and sleep

STEP_GOAL = 10000


def nights(con):
    """Every night of two hours or more (less is a nap, or a night the watch was off), in order: the day it ended, its
    minutes, bedtime (hours after midnight of the day it began: 1 am is 25), waking, rowid, the day it began, and
    whether the minutes are asleep, or only in bed (the iPhone alone knows no more). Before noon, it began the evening
    before."""
    out = []
    for rowid, ts, end, meta in con.execute("select rowid, ts, ts_end, meta from records where source in ('health', 'health_export') and kind = 'sleep' and ts is not null"):
        m = meta_of(meta)
        a, b = parse(ts, m.get("tz")), parse(end, m.get("tz")) if end else None
        asleep = num(m.get("asleep_min"))
        mins = asleep or num(m.get("in_bed_min"))
        if a and b and mins >= 120:
            early = a.hour < 12
            out.append((b.date(), mins, a.hour + a.minute / 60 + 24 * early, b.hour + b.minute / 60, rowid, a.date() - timedelta(days=early), asleep > 0))
    return sorted(out)


def slept(ns):
    """The nights to say how long you sleep from: time in bed only when no night has better."""
    return [n for n in ns if n[6]] or ns


def movement():
    with Progress(3) as pg:  # days, nights, where you walked most
        return _movement(connect(), pg)


def _movement(con, pg):
    pg.step(0)
    days = {}
    for rowid, ts, meta in con.execute("select rowid, ts, meta from records where source in ('health', 'health_export') and kind = 'health_day'"):
        m = meta_of(meta)
        d, steps = day_of(ts), steps_of(meta)
        if d and steps > 0:
            days[d] = (steps, num(m.get("distance_km")) or None, num(m.get("flights")), rowid)  # no distance: it wasn't measured
    ordered = sorted(days)
    years = collections.defaultdict(list)
    months = collections.defaultdict(list)
    weekday = [[] for _ in range(7)]
    for d in ordered:
        years[str(d.year)].append(d)
        months[d.strftime("%Y-%m")].append(days[d][0])
        weekday[d.weekday()].append(days[d][0])
    def streak(ds):
        """The longest run of days in a row over the goal."""
        best, run, prev, start = (0, None, None), 0, None, None
        for d in ds:
            if days[d][0] >= STEP_GOAL:
                if not (prev and (d - prev).days == 1 and run):
                    run, start = 0, d
                run += 1
                if run > best[0]:
                    best = (run, start.isoformat(), d.isoformat())
                prev = d
            else:
                run = 0
        return {"days": best[0], "start": best[1], "end": best[2]}
    avg = lambda xs: round(sum(xs) / len(xs)) if xs else 0  # noqa: E731
    walked = lambda d: days[d][1] and round(days[d][1], 1)  # noqa: E731
    walked_in = lambda ds: round(sum(days[d][1] or 0 for d in ds)) if any(days[d][1] for d in ds) else None  # noqa: E731
    dayrec = lambda d: {"date": d.isoformat(), "steps": round(days[d][0]), "km": walked(d), "rowid": days[d][3]}  # noqa: E731
    pg.step(1)
    ns = nights(con)
    sleep = None
    if ns:
        by_year = collections.defaultdict(list)
        for n in ns:
            by_year[str(n[0].year)].append(n)
        med = lambda xs: round(sorted(xs)[len(xs) // 2], 2)  # noqa: E731
        bed_months = collections.defaultdict(list)
        for n in ns:
            bed_months[n[0].strftime("%Y-%m")].append(n[2])
        weekdays = lambda xs: [avg([n[1] for n in slept(xs) if n[5].weekday() == w]) for w in range(7)]  # noqa: E731 - by the day it began
        night = lambda n: {"date": n[0].isoformat(), "minutes": round(n[1]), "rowid": n[4]}  # noqa: E731
        longest = lambda xs: night(max(slept(xs), key=lambda n: n[1]))  # noqa: E731
        usual = lambda xs: {"nights": len(xs), "avg_min": avg([n[1] for n in slept(xs)]), "in_bed": not any(n[6] for n in xs)}  # noqa: E731
        sleep = {**usual(ns),
                 "years": {y: {**usual(v), "bedtime": med([n[2] for n in v]), "wake": med([n[3] for n in v]), "weekday": weekdays(v), "longest": longest(v)}
                           for y, v in sorted(by_year.items())},
                 "bedtime_months": {m: med(v) for m, v in sorted(bed_months.items()) if len(v) >= 5},
                 "weekday": weekdays(ns),
                 "longest": longest(ns), "shortest": night(min(slept(ns), key=lambda n: n[1])),
                 # Every night, in order: the day it began, bedtime (hours after midnight; 25 = 1 am), waking, minutes
                 # asleep, and whether that's only time in bed.
                 "each": [[n[5].isoformat(), round(n[2], 2), round(n[3], 2), round(n[1]), n[4], not n[6]] for n in ns]}
    pg.step(2)
    # Your biggest days (of all, and each year's), and where you were (the place your photos that day name most), and
    # steps on trips.
    biggest = lambda ds: sorted(ds, key=lambda d: -days[d][0])[:10]  # noqa: E731
    top = biggest(ordered)
    where_on = collections.defaultdict(collections.Counter)
    if top:
        wanted = set(top).union(*(biggest(v) for v in years.values()))
        for t, _, _, place, _, _ in located(con):
            if t.date() in wanted and place:
                where_on[t.date()][place] += 1
    trip_days = set()
    if ordered:
        try:
            for tr in cached("places", places)["trips"]:
                trip_days |= {date.fromisoformat(tr["start"]) + timedelta(days=i) for i in range(tr["days"])}
        except FileNotFoundError:
            pass
    on_trips = [days[d][0] for d in ordered if d in trip_days]
    top_day = lambda d: {**dayrec(d), "place": where_on[d].most_common(1)[0][0] if where_on[d] else None, "trip": d in trip_days}  # noqa: E731
    return {
        "days": len(ordered), "first": ordered[0].isoformat() if ordered else None, "last": ordered[-1].isoformat() if ordered else None,
        "steps": round(sum(days[d][0] for d in ordered)), "km": walked_in(ordered), "avg": avg([days[d][0] for d in ordered]),
        "best": dayrec(top[0]) if top else None, "goal": STEP_GOAL, "goal_days": sum(1 for d in ordered if days[d][0] >= STEP_GOAL),
        "streak": streak(ordered),
        "years": {y: {"days": len(v), "avg": avg([days[d][0] for d in v]), "steps": round(sum(days[d][0] for d in v)), "km": walked_in(v),
                      "flights": round(sum(days[d][2] for d in v)), "best": dayrec(max(v, key=lambda d: days[d][0])),
                      "goal_days": sum(1 for d in v if days[d][0] >= STEP_GOAL), "streak": streak(v),
                      "weekday": [avg([days[d][0] for d in v if d.weekday() == w]) for w in range(7)], "top_days": [top_day(d) for d in biggest(v)]}
                  for y, v in sorted(years.items())},
        "months": {m: avg(v) for m, v in sorted(months.items())}, "weekday": [avg(v) for v in weekday],
        # Every day: its steps, km and record, for the calendar.
        "daily": {d.isoformat(): [round(days[d][0]), walked(d), days[d][3]] for d in ordered},
        "top_days": [top_day(d) for d in top],
        "trips": {"avg": avg(on_trips), "days": len(on_trips), "home_avg": avg([days[d][0] for d in ordered if d not in trip_days])} if on_trips else None,
        "sleep": sleep,
    }


# ---------------------------------------------------------------- curiosity

SEARCH_FROM = SEARCHES + (("phone_safariwebsearch", "search"), ("phone_safarirecentwebsearches", "search"))
QUESTION = re.compile(r"^(who|what|when|where|why|how|is|are|can|does|do|did|should|will|which)\b", re.I)
# Words that say how you searched, not what about.
SEARCH_WORDS = set("""best near nearby free online com www http https org net google search youtube reddit wiki wikipedia
amazon review reviews vs versus meaning definition define example examples tutorial guide list open hours time today tomorrow
week year 2015 2016 2017 2018 2019 2020 2021 2022 2023 2024 2025 2026 2027 price cost cheap login sign download app apps pdf
recipe recipes ticket tickets reservation reservations hours tips ideas plan plans map schedule restaurant restaurants things
neighborhoods airport worth is to of my in on at an do it be by or as if me we us so up no vs""".split())
# The first word of a place's name: "new" in New York isn't a word to drop.
PLACE_START = {"new", "san", "santa", "los", "las", "saint", "st", "el", "la", "le", "rio", "west", "east", "north", "south"}


def searches(con, pg=None):
    """(local time, query, rowid) for every search, once: the same words searched in two places (Chrome's history and
    Google's, within the minute) count once. Searches inside Gmail and the Play Store aren't curiosity."""
    where = "ts is not null and (" + " or ".join(f"(source = '{s}' and kind = '{k}')" for s, k in SEARCH_FROM) + ")"
    if pg:
        pg.step(0, count_where(con, where))
    out, seen = [], set()
    for i, (rowid, source, ts, title, text, meta) in enumerate(con.execute(f"select rowid, source, ts, title, text, meta from records where {where}")):
        if pg:
            pg.tick(i)
        if source == "google_activity" and meta_of(meta).get("product") in ("Gmail", "Google Play Store"):
            continue
        q = re.sub(r"^Searched for\s+", "", str(title or (text or "").split("\n")[0]).strip())
        q = re.sub(r"\s+-\s+Google Search$", "", q)  # a browser tab's title for the search
        if re.match(r"^[^\s/]+/@-?\d", q):  # a place looked up in Maps, by its address: "Corner+Bakery/@40.35,-74.66,17z"
            q = q.split("/@")[0].replace("+", " ")
        q = re.sub(r"\s+", " ", q).strip()
        t = parse(ts)
        if not q or not t or len(q) > 200:
            continue
        k = (q.casefold(), t.strftime("%Y-%m-%d %H:%M"))
        if k in seen:
            continue
        seen.add(k)
        out.append((t, q, rowid))
    out.sort(key=lambda s: s[0])
    return out


def search_terms(q):
    """A search's words, and its phrases of two to four words ("mexico city", "day of the dead"), without the words
    that only say how you searched; a phrase doesn't start or end with one of those."""
    words = re.findall(r"[^\W_]+(?:'[^\W_]+)?", q.casefold())  # a number stays, so a phrase doesn't run across it
    how = lambda w: w in SEARCH_WORDS or (w in STOPWORDS and w not in PLACE_START) or len(w) < 2 or any(c.isdigit() for c in w)  # noqa: E731
    out = {w for w in words if (len(w) > 2 or UNSPACED.search(w)) and not how(w) and w not in PLACE_START}
    for n in (2, 3, 4, 5):
        for i in range(len(words) - n + 1):
            g = words[i:i + n]
            if not how(g[0]) and not how(g[-1]) and g[-1] not in PLACE_START and not any(w in SEARCH_WORDS or any(c.isdigit() for c in w) for w in g):
                out.add(" ".join(g))
    return out


def first_asked(ss):
    """Each question once, the first time it was asked."""
    seen, out = set(), []
    for t, q, rowid in ss:
        if QUESTION.match(q) and q.casefold() not in seen:
            seen.add(q.casefold())
            out.append((t, q, rowid))
    return out


def curiosity():
    with Progress(3) as pg:  # searches, topics, what came before a trip
        return _curiosity(connect(), pg)


def _curiosity(con, pg):
    ss = searches(con, pg)
    pg.step(1)
    queries, months, by_hour = {}, collections.Counter(), [0] * 24
    years = collections.defaultdict(list)
    term_years = collections.defaultdict(collections.Counter)
    term_example = {}
    term_queries = collections.defaultdict(set)  # a few of the searches each word came in, a year at a time
    year_queries = collections.defaultdict(dict)  # a year's searches, each with how often and its latest
    year_hours = collections.defaultdict(lambda: [0] * 24)
    for t, q, rowid in ss:
        k = q.casefold()
        e = queries.setdefault(k, {"q": q, "count": 0, "first": t.isoformat(), "last": t.isoformat(), "rowid": rowid})
        e["count"] += 1
        e["last"], e["rowid"] = t.isoformat(), rowid
        ye = year_queries[str(t.year)].setdefault(k, {"q": q, "count": 0, "first": t.isoformat(), "last": t.isoformat(), "rowid": rowid})
        ye["count"] += 1
        ye["last"], ye["rowid"] = t.isoformat(), rowid
        months[t.strftime("%Y-%m")] += 1
        by_hour[t.hour] += 1
        year_hours[str(t.year)][t.hour] += 1
        years[str(t.year)].append((t, q, rowid))
        for term in search_terms(q):
            term_years[term][str(t.year)] += 1
            term_example.setdefault((term, str(t.year)), rowid)
            if " " not in term and len(term_queries[(term, str(t.year))]) < 2:
                term_queries[(term, str(t.year))].add(k)
    n_years = max(1, len(years))

    weight = {1: 1.0, 2: 1.7, 3: 2.1, 4: 2.3, 5: 2.4}  # a phrase says more than a word

    def topics(y, n=12):
        """The year's own words: much more searched that year than in the others. Nothing that shares a word with
        one already picked (no "place market" after "pike place market")."""
        scored = []
        for term, c in term_years.items():
            here = c.get(y, 0)
            if here < 3:
                continue
            others = (sum(c.values()) - here) / max(1, n_years - 1)
            scored.append((here / (1 + others) * weight[len(term.split(" "))], term, here))
        scored.sort(reverse=True)
        out, used = [], set()
        for score, term, here in scored:
            ws = set(term.split(" ")) - PLACE_START
            if ws & used:
                continue
            if score < 0.2 * scored[0][0] or (" " not in term and (here < 5 or len(term) < 4 or len(term_queries[(term, y)]) < 2)):
                continue  # the tail: a word searched a few times, or in only one search, isn't what a year was about
            used |= ws
            out.append({"word": term, "count": here, "rowid": term_example[(term, y)]})
            if len(out) >= n:
                break
        return out

    def detail(y, picked):
        """Each of a year's words, month by month, and a few of its searches (the latest, each once)."""
        pats = [(t, re.compile(r"(?<![^\W_])" + r"[\W_]+".join(map(re.escape, t["word"].split(" "))) + r"(?![^\W_])")) for t in picked]
        for t, _ in pats:
            t["months"], t["examples"] = [0] * 12, {}
        for tm, q, rowid in years[y]:
            k = q.casefold()
            for t, pat in pats:
                if pat.search(k) and t["word"] in search_terms(q):
                    t["months"][tm.month - 1] += 1
                    t["examples"].pop(k, None)
                    t["examples"][k] = {"q": q, "rowid": rowid}
        for t, _ in pats:
            t["examples"] = list(t["examples"].values())[-6:][::-1]
        return picked

    def holes(y, gap=20 * 60, least=4, most=24):
        """Rabbit holes: a run of searches close together (each within 20 minutes of the last), four or more of them
        different and sharing a word, in order. The deepest of the year first."""
        out, run = [], []
        for s in years[y] + [None]:
            if s and run and (s[0] - run[-1][0]).total_seconds() <= gap:
                run.append(s)
                continue
            if len(run) >= least:
                seen, qs = set(), []
                for tm, q, rowid in run:
                    k = " ".join(re.findall(r"[^\W\d_]+", q.casefold()))  # once each, however it was spelled out
                    if k not in seen:
                        seen.add(k)
                        qs.append((tm, q, rowid, search_terms(q)))
                # What they share: in the most of them, a phrase over a word as often ("sourdough starter", not "starter").
                common = max(collections.Counter(w for *_, ws in qs for w in ws).items(), key=lambda c: (c[1], len(c[0].split(" ")), c[0]), default=None)
                if common and common[1] >= least:
                    w = common[0]
                    chain = [(tm, q, rowid) for tm, q, rowid, ws in qs if w in ws]
                    out.append({"word": w, "start": chain[0][0].isoformat(), "end": chain[-1][0].isoformat(), "count": len(chain),
                                "searches": [{"q": q, "ts": tm.isoformat(), "rowid": rowid} for tm, q, rowid in chain[:16]]})
            run = [s] if s else []
        return sorted(out, key=lambda h: (-h["count"], h["start"]))[:most]

    # Each question once, in the year you first asked it: every year's add up to the number asked.
    asked = first_asked(ss)
    asked_in = collections.defaultdict(list)
    for t, q, rowid in asked:
        asked_in[str(t.year)].append({"q": q, "ts": t.isoformat(), "rowid": rowid})
    again = lambda qs: sorted((x for x in qs if x["count"] > 1), key=lambda x: -x["count"])[:25]  # noqa: E731
    pg.step(2)
    before, on = [], [t.date() for t, _, _ in ss]
    try:
        for tr in cached("places", places)["trips"]:
            start = date.fromisoformat(tr["start"])
            # Where it was, by every name the trip's own photos give it (not the ones from home either side of it): a
            # trip is named for its city (Tokyo), and searched for by a neighborhood (Shinjuku) or its country.
            names = {p.casefold() for p in tr["places"] + tr["countries"] if p}
            ids = tr.get("photo_ids") or tr["sample"]
            for i in range(0, len(ids), 500):
                part = ids[i:i + 500]
                for (text,) in con.execute(f"select text from records where rowid in ({','.join('?' * len(part))})", part):
                    m = re.search(r"^Place: (.+)$", text or "", re.M)
                    names |= {p.strip().casefold() for p in (m.group(1).split(",") if m else []) if len(p.strip()) > 2}
            said = re.compile(r"\b(" + "|".join(re.escape(n) for n in sorted(names, key=len, reverse=True)) + r")\b") if names else None
            hits = {}
            for t, q, rowid in ss[bisect.bisect_left(on, start - timedelta(days=60)):bisect.bisect_right(on, start)] if said else []:
                if said.search(q.casefold()):
                    hits.pop(q.casefold(), None)
                    hits[q.casefold()] = {"q": q, "ts": t.isoformat(), "rowid": rowid}  # each search once, at its latest
            hits = list(hits.values())
            if hits:
                before.append({"trip": tr["id"], "places": tr["places"], "start": tr["start"], "days": tr["days"], "searches": hits[-8:], "count": len(hits)})
    except FileNotFoundError:
        pass
    return {
        "searches": len(ss), "queries": len(queries), "questions": len(asked),
        "first": {"q": ss[0][1], "ts": ss[0][0].isoformat(), "rowid": ss[0][2]} if ss else None, "last": ss[-1][0].isoformat() if ss else None,
        "top": again(queries.values()),
        "years": {y: {"count": len(v), "topics": detail(y, topics(y)), "questions": asked_in.get(y, []), "top": again(year_queries[y].values()),
                      "by_hour": year_hours[y], "holes": holes(y)}
                  for y, v in sorted(years.items())},
        "months": dict(sorted(months.items())), "by_hour": by_hour, "before_trips": sorted(before, key=lambda b: b["start"], reverse=True),
    }


# ---------------------------------------------------------------- watching

VIDEO_APPS = ("netflix", "youtube", "disney", "hulu", "max", "prime video", "apple tv", "tv", "twitch", "plex", "vlc", "iina", "infuse")
YOUTUBE_HOSTS = ("youtube.com", "www.youtube.com", "m.youtube.com")
WATCH_AGAIN = timedelta(minutes=30)  # a video's browser visits closer than this are one watch: a reload, going back to it
SAME_WATCH = timedelta(minutes=10)  # a browser visit this near Google's record of the same video is that watch


def youtube_id(url):
    """The video a YouTube watch page plays (youtube.com/watch?v=, /shorts/, /live/, youtu.be/), else None: not the home
    page, a channel or a search, and not YouTube Music's (songs, which Listening counts from Google's history)."""
    try:
        u = urlparse(str(url or "").strip())
        host, parts = (u.hostname or "").lower(), [p for p in u.path.split("/") if p]
    except ValueError:
        return None
    if host in YOUTUBE_HOSTS:
        v = (parse_qs(u.query).get("v") or [None])[0] if parts == ["watch"] else parts[1] if len(parts) == 2 and parts[0] in ("shorts", "live") else None
    else:
        v = parts[0] if host in ("youtu.be", "www.youtu.be") and len(parts) == 1 else None
    return v if v and re.fullmatch(r"[\w-]{1,64}", v) else None


def youtube_title(title):
    """A watch page's title as the video's: without " - YouTube" and the "(3) " count of notifications before it; None
    for a page saved before it had one (just "YouTube", or its address)."""
    t = re.sub(r"\s*-\s*YouTube$", "", re.sub(r"^\(\d+\+?\)\s*", "", str(title or "").strip())).strip()
    return t if t and t.casefold() not in ("youtube", "youtube.com") and not re.match(r"(https?://|www\.|m\.)?(youtube\.com|youtu\.be)/", t) else None


def videos(con, pg=None):
    """(local time, title, channel or show, service, rowid) for every video: YouTube (Google's history of it; artist
    channels are songs, and count in Listening; and watch pages in your browsing history), Netflix, TikTok, and video
    apps the Mac said were playing."""
    where = ("ts is not null and ((source = 'google_activity' and kind = 'media') or (source = 'phone_netflix' and kind = 'media') "
             "or (source = 'tiktok' and kind = 'watch') or (source = 'app_usage' and kind = 'media') "
             "or (source in ('browser_history', 'chrome_synced') and kind = 'visit' and url like '%youtu%') "
             "or (source = 'phone_safarihistory' and kind = 'visit' and meta like '%youtu%'))")  # the iPhone's keeps its address in meta
    if pg:
        pg.step(0, count_where(con, where))
    out, seen = [], set()
    web = []  # (time, video id, its title, rowid, channel) for each browser visit to a watch page
    google = collections.defaultdict(list)  # ("id", video id) or ("title", title) -> times Google's history has it
    known, songs = {}, set()  # video id -> (title, channel) from Google's history; video ids that are an artist channel's songs
    for i, (rowid, source, ts, title, text, meta, url, author) in enumerate(con.execute(f"select rowid, source, ts, title, text, meta, url, author from records where {where}")):
        if pg:
            pg.tick(i)
        m = meta_of(meta)
        if source in ("browser_history", "chrome_synced", "phone_safarihistory"):
            vid, t = youtube_id(url or (m.get("fields") or {}).get("URL")), parse(ts)
            if vid and t:
                web.append((t, vid, youtube_title(title), rowid, m.get("channel") or None))
            continue
        if source == "google_activity":
            if m.get("product") != "YouTube" and "youtube.com/watch" not in (url or ""):
                continue
            lines = (text or "").split("\n")
            channel = lines[1].strip() if len(lines) > 1 else None
            name, vid, t = re.sub(r"^Watched\s+", "", str(title or lines[0])), youtube_id(url), parse(ts)
            for k in (("id", vid), ("title", name.strip().casefold())):
                if k[1] and t:
                    google[k].append(t)
            if channel and channel.endswith(" - Topic"):
                songs.add(vid or "")
                continue
            if vid and not name.startswith("http"):
                known[vid] = (name.strip(), channel or None)
            service = "YouTube"
        elif source == "phone_netflix":
            f = m.get("fields") or {}
            name, service = str(f.get("Displayed Title") or f.get("Cached Title") or f.get("Title") or title or ""), "Netflix"
            # The show, before ": Season 1: Episode"; an episode the phone kept without its show has none.
            channel = name.split(":")[0].strip() if ":" in name else None if f.get("Entity Type (as stored)") == "Episode" else name
        elif source == "tiktok":
            name, channel, service = str(title or text or "A TikTok")[:120], author if author and author != "me" else None, "TikTok"
        else:
            app = str(m.get("app") or "")
            if not any(a == app.casefold() or app.casefold().startswith(a + " ") for a in VIDEO_APPS):
                continue
            name, channel, service = str(title or ""), m.get("artist") or None, app
        t = parse(ts)
        if t and name.strip() and (service, name.strip().casefold(), t) not in seen:  # the phone keeps a bookmark in each app version's cache
            seen.add((service, name.strip().casefold(), t))
            out.append((t, name.strip(), channel or None, service, rowid))
    out.extend(browser_watches(web, google, known, songs))
    out.sort(key=lambda v: v[0])
    return out


def browser_watches(web, google, known, songs):
    """Watches of YouTube videos from browser visits to their pages, in videos()' shape. A video's visits that follow
    each other closely (a reload, going back to it, the same visit synced from another device) are one watch, from its
    first; one that Google's history has at about the same time (the same video or title) is Google's, and counts once.
    The title is the page's, or the video's from another visit or Google's when a page was saved without one; a video no
    visit named is left out. No channel: browsers don't keep it (Google's history does, for a video it has)."""
    titles = {vid: name for _, vid, name, _, _ in sorted(web, key=lambda w: w[0]) if name}  # its latest title
    for ts in google.values():
        ts.sort()
    # [first, last, video id, rowid (it opens its first visit with a title), channel, named]; video id -> its latest
    stretches, open_ = [], {}
    for t, vid, name, rowid, channel in sorted(web, key=lambda w: w[0]):
        s = open_.get(vid)
        if s and t - s[1] <= WATCH_AGAIN:
            s[1], s[4] = t, s[4] or channel
            if name and not s[5]:
                s[3], s[5] = rowid, True
        else:
            open_[vid] = [t, t, vid, rowid, channel, bool(name)]
            stretches.append(open_[vid])

    def in_google(key, a, b):
        ts = google.get(key) or []
        i = bisect.bisect_left(ts, a - SAME_WATCH)
        return i < len(ts) and ts[i] <= b + SAME_WATCH
    for a, b, vid, rowid, channel, _ in stretches:
        name = titles.get(vid) or known.get(vid, (None,))[0]
        if not name or vid in songs or in_google(("id", vid), a, b) or in_google(("title", name.casefold()), a, b):
            continue
        yield a, name, channel or known.get(vid, (None, None))[1], "YouTube", rowid


def watching():
    with Progress(2) as pg:  # videos, then channels and shows
        return _watching(connect(), pg)


def _watching(con, pg):
    vs = videos(con, pg)
    pg.step(1)
    # Each opens its latest: a channel's latest video (in the year, for a year's), a video's latest watch.
    channels, titles, nights = {}, {}, collections.Counter()
    years = collections.defaultdict(lambda: {"count": 0, "channels": collections.Counter(), "latest": {}, "hours": [0] * 24, "titles": collections.Counter()})
    months, by_hour, weekday, services = collections.Counter(), [0] * 24, [0] * 7, collections.Counter()
    night_rowid, night_channels = {}, collections.defaultdict(collections.Counter)
    night_videos, service_months, channel_titles = collections.defaultdict(list), collections.defaultdict(collections.Counter), collections.defaultdict(set)
    for t, name, channel, service, rowid in vs:
        y = years[str(t.year)]
        if channel:
            c = channels.setdefault(channel, {"name": channel, "count": 0, "first": t.isoformat(), "last": t.isoformat(), "rowid": rowid, "service": service, "years": collections.Counter()})
            c["count"] += 1
            c["last"], c["rowid"] = t.isoformat(), rowid
            c["years"][str(t.year)] += 1
            channel_titles[channel].add(name.casefold())
            y["channels"][channel] += 1
            y["latest"][channel] = rowid
        # The same title again is a rewatch, but not for an episode the phone kept without its show: "Episode 5" of
        # one show isn't "Episode 5" of another.
        if channel or service != "Netflix":
            tk = name.casefold()
            tt = titles.setdefault(tk, {"title": name, "channel": channel, "count": 0, "rowid": rowid, "service": service})
            tt["count"] += 1
            tt["rowid"] = rowid
            y["titles"][tk] += 1
            y["latest"][("title", tk)] = rowid
        y["count"] += 1
        y["hours"][t.hour] += 1
        months[t.strftime("%Y-%m")] += 1
        by_hour[t.hour] += 1
        weekday[t.weekday()] += 1
        services[service] += 1
        service_months[service][t.strftime("%Y-%m")] += 1
        night = (t - timedelta(hours=5)).date().isoformat()  # an evening that runs past midnight is one evening
        nights[night] += 1
        night_rowid.setdefault(night, rowid)
        night_videos[night].append({"ts": t.isoformat(), "title": name, "channel": channel, "rowid": rowid})
        if channel:
            night_channels[night][channel] += 1
    for c in channels.values():
        c["titles"] = len(channel_titles[c["name"]])
    top_ch = sorted(channels.values(), key=lambda c: -c["count"])[:60]
    top_of = lambda d: night_channels[d].most_common(1)[0][0] if night_channels[d] else None  # noqa: E731

    def binges(year=None):
        """The evenings you watched most (four videos or more), most first, each with its videos in order."""
        return [{"date": d, "count": n, "rowid": night_rowid[d], "channel": top_of(d), "videos": night_videos[d][:40]}
                for d, n in nights.most_common() if n >= 4 and (year is None or d[:4] == year)][:8]

    def late(hours):
        return round(sum(hours[h] for h in range(0, 5)) / sum(hours), 3) if sum(hours) else 0
    # Whether Google's own YouTube history is in the library: without it, YouTube is what the browser still keeps.
    youtube_history = con.execute("select 1 from records where source = 'google_activity' and kind = 'media' and "
                                  "(json_extract(meta, '$.product') = 'YouTube' or url like '%youtube.com/watch%') limit 1").fetchone() is not None
    return {
        "videos": len(vs), "channels": len(channels), "from": dict(services.most_common()), "youtube_history": youtube_history,
        "first": {"title": vs[0][1], "channel": vs[0][2], "ts": vs[0][0].isoformat(), "rowid": vs[0][4]} if vs else None,
        "last": vs[-1][0].isoformat() if vs else None,
        "top_channels": [{**c, "years": dict(sorted(c["years"].items()))} for c in top_ch],
        "rewatched": sorted((x for x in titles.values() if x["count"] >= 2), key=lambda x: -x["count"])[:15],
        "years": {y: {"count": v["count"], "channels": len(v["channels"]),
                      "top_channels": [{"name": c, "count": n, "rowid": v["latest"][c], "service": channels[c]["service"], "titles": channels[c]["titles"]}
                                       for c, n in v["channels"].most_common(40)],
                      "rewatched": [{**titles[k], "count": n, "rowid": v["latest"][("title", k)]} for k, n in v["titles"].most_common() if n >= 2][:15],
                      "binges": binges(y), "after_midnight": late(v["hours"]), "by_hour": v["hours"]}
                  for y, v in sorted(years.items())},
        "binges": binges(),
        "after_midnight": late(by_hour),
        "months": dict(sorted(months.items())), "by_hour": by_hour, "weekday": weekday,
        # Every evening you watched: how many, the first video (it opens), and what you watched most that evening.
        "nights": {d: [n, night_rowid[d], top_of(d)] for d, n in sorted(nights.items())},
        "service_months": {sv: dict(sorted(ms.items())) for sv, ms in service_months.items()},
    }


# ---------------------------------------------------------------- what they know

# What advertisers and the services keep about you, from your exports (connectors/imports.py: kind advertiser,
# inference, off_platform and ad). An older import kept some of it under the file it came from: that's read too.
SERVICE_OF = {"facebook_activity": "Facebook", "instagram_activity": "Instagram", "x": "X", "linkedin": "LinkedIn",
              "tiktok": "TikTok", "google_activity": "Google", "spotify": "Spotify"}
WHAT_OF_FILE = {"interest_categories": "interest", "see_less_topics": "see less", "inferences_about_you.csv": "Inferences",
                "other_categories_used_to_reach_you": "category"}
# Guesses at who you are (as against what you're into), and what you're into.
GUESSES = {"gender", "age", "language", "location", "audiences", "category", "Member Age", "Member Gender", "Member Traits",
           "High Value Audience Segments", "Standard Audience Segments", "Buyer Groups", "Job Seniorities", "Years of Experience",
           "Inferred personal characteristics", "Career inferences", "Profile Locations", "Job Functions", "Inferences", "segment"}
INTERESTS = {"interest", "Member Interests", "Inferred interests", "partner interest", "show", "see less"}
WHAT_LABEL = {"interest": "Interests", "show": "Shows you watch", "category": "Categories you're reached under", "gender": "Your gender",
              "age": "Your age", "language": "Languages", "location": "Where you are", "audiences": "Audiences you're in",
              "see less": "Topics you asked to see less of", "partner interest": "Interests from its partners",
              "segment": "Ad segments you're in", "artist listener": "The kind of listener you are, artist by artist"}
AD_FILES = ("ads_viewed",)


def they_know():
    with Progress(3) as pg:  # advertisers, what they decided, who told them
        return _they_know(connect(), pg)


def _alnum(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").casefold())


def _they_know(con, pg):
    def svc(source, m):
        return m.get("service") or SERVICE_OF.get(source, source)

    # Advertisers: one entry a name, with each service it has you on and how it got you there.
    adv, hows = {}, collections.defaultdict(collections.Counter)
    dated = collections.defaultdict(collections.Counter)  # service -> month -> its records with a time (when it was watching)
    first_seen = {}  # service -> its earliest record with a time
    at = lambda ts: zones.shown(ts, then())  # by the clock where you were  # noqa: E731
    def saw(s, ts):
        if ts and re.match(r"(199\d|20\d\d)-\d\d", str(ts)) and not str(ts).startswith(("1970-01-01", "2001-01-01")):
            dated[s][at(str(ts))[:7]] += 1
            first_seen[s] = min(first_seen.get(s, str(ts)), str(ts))
    for rowid, source, title, meta in con.execute("select rowid, source, title, meta from records where kind = 'advertiser'"):
        m, name = meta_of(meta), (title or "").strip()
        if not name:
            continue
        s, how = svc(source, m), m.get("how") or "list"
        # One entry for a company however it's written: X's "@airbnb" is Meta's "Airbnb". Its name, not its handle.
        a = adv.setdefault(_alnum(name.lstrip("@")) or name, {"name": name, "services": {}, "rowid": rowid})
        if a["name"].startswith("@") and not name.startswith("@"):
            a["name"], a["rowid"] = name, rowid
        if how not in a["services"].setdefault(s, []):
            a["services"][s].append(how)
            hows[s][how] += 1
    # Which of them you've heard from: an advertiser named like an email's sender, or like its domain.
    senders = set()
    for (frm,) in con.execute("select json_extract(meta, '$.from') from records where kind = 'email' and json_extract(meta, '$.from') is not null"):
        mm = re.match(r'\s*"?([^"<]*?)"?\s*<([^>]*)>', str(frm))
        name_, addr = (mm.group(1), mm.group(2)) if mm else ("", str(frm))
        if name_.strip():
            senders.add(_alnum(name_))
        parts = [p for p in addr.split("@")[-1].lower().split(".") if p not in ("com", "net", "org", "co", "io", "us", "uk", "mail", "email", "e", "em", "news", "info", "www")]
        if "@" in addr and parts:
            senders.add(_alnum(parts[-1]))
    for a in adv.values():
        k = _alnum(a["name"].lstrip("@"))
        a["emailed"] = len(k) >= 3 and k in senders
    pg.step(1)

    # What each service decided about you, by what it is (an interest, your age, a segment, a LinkedIn targeting
    # column...). X lets you turn an interest off: those say so.
    decided = {}
    for rowid, source, title, ts, meta in con.execute("select rowid, source, title, ts, meta from records where kind = 'inference'"):
        m, value = meta_of(meta), (title or "").strip()
        what = m.get("what") or WHAT_OF_FILE.get(str(m.get("file")), str(m.get("file") or "inference"))
        if not value or what == "ad_targeting.csv":  # an older import's whole LinkedIn targeting file, as one record
            continue
        s = svc(source, m)
        saw(s, ts)
        g = decided.setdefault((s, what), {"service": s, "what": what, "label": WHAT_LABEL.get(what, what), "items": [],
                                           "group": "guess" if what in GUESSES else "interest" if what in INTERESTS else "other"})
        g["items"].append({"value": value, "rowid": rowid, **({"off": True} if m.get("turned_off") else {})})
    pg.step(2)

    # Who told them what you did elsewhere: companies (an app, a shop's website) that sent a service your activity.
    told, told_months = [], collections.Counter()
    for rowid, source, kind, title, ts, text, meta in con.execute(
            "select rowid, source, kind, title, ts, text, meta from records where kind = 'off_platform' "
            "or (kind = 'record' and json_extract(meta, '$.file') = 'your_activity_off_meta_technologies')"):
        m = meta_of(meta)
        ev = m.get("events") or ([{"type": t, "ts": None} for t in re.findall(r"^Event: (.+)$", text or "", re.M)] if kind == "record" else [])
        types = collections.Counter(e.get("type") for e in ev if e.get("type"))
        times = sorted(e["ts"] for e in ev if e.get("ts"))
        for t in times:
            told_months[at(t)[:7]] += 1
            saw(svc(source, m), t)
        told.append({"name": (title or "").strip() or "A company", "service": svc(source, m), "events": len(ev), "types": dict(types.most_common()),
                     "first": at(times[0] if times else ts), "last": at(times[-1] if times else ts), "rowid": rowid,
                     # each one, for the timeline (the most recent 400)
                     "timeline": [{"type": e.get("type"), "ts": at(e["ts"])} for e in sorted((e for e in ev if e.get("ts")), key=lambda e: e["ts"])[-400:]]})
    told.sort(key=lambda x: (-x["events"], x["name"].casefold()))

    # Ads you were shown: Instagram's and X's, and your Google ad activity.
    ads, ad_by, ad_months, ad_rowid, ad_svc = collections.Counter(), collections.Counter(), collections.Counter(), {}, collections.defaultdict(set)
    for rowid, source, title, ts, meta in con.execute(
            "select rowid, source, title, ts, meta from records where kind = 'ad' or (source = 'google_activity' and json_extract(meta, '$.product') = 'Ads') "
            "or (kind = 'record' and json_extract(meta, '$.file') = 'ads_viewed')"):
        m = meta_of(meta)
        s = svc(source, m)
        ads[s] += 1
        if ts:
            ad_months[at(ts)[:7]] += 1
            saw(s, ts)
        if s != "Google" and title and title not in ("An ad", "ads viewed"):
            ad_by[title] += 1
            ad_rowid.setdefault(title, rowid)
            ad_svc[title].add(s)

    # Meta keeps one ad profile for Facebook and Instagram: the same list from both is said once, as both's.
    merged = {}
    for g in decided.values():
        k = (g["what"], tuple(sorted(i["value"] for i in g["items"])))
        if k in merged:
            merged[k]["services"].append(g["service"])
        else:
            merged[k] = {**g, "services": [g["service"]]}
    for g in merged.values():
        g["service"] = " and ".join(g["services"])

    services = sorted({s for a in adv.values() for s in a["services"]} | {g["service"] for g in decided.values()} | {t["service"] for t in told} | set(ads),
                      key=lambda s: -(sum(1 for a in adv.values() if s in a["services"]) + sum(len(g["items"]) for g in decided.values() if g["service"] == s)))
    order = {"guess": 0, "interest": 1, "other": 2}
    return {
        "advertisers": len(adv),
        "on_lists": sum(1 for a in adv.values() if any("list" in h for h in a["services"].values())),
        "from_activity": sum(1 for a in adv.values() if any(set(h) & {"activity", "store"} for h in a["services"].values())),
        "emailed": sum(1 for a in adv.values() if a["emailed"]),
        "decided_count": sum(len(g["items"]) for g in merged.values()), "told_count": len(told), "ads_count": sum(ads.values()),
        "services": [{"service": s, "advertisers": sum(1 for a in adv.values() if s in a["services"]), "how": dict(hows[s]),
                      "decided": sum(len(g["items"]) for g in decided.values() if g["service"] == s),
                      "told": sum(1 for t in told if t["service"] == s), "ads": ads.get(s, 0),
                      "since": at(first_seen.get(s)), "months": dict(sorted(dated[s].items()))} for s in services],
        "advertiser_list": sorted(adv.values(), key=lambda a: (-len(a["services"]), not any("list" in h for h in a["services"].values()), a["name"].casefold())),
        "decided": sorted(merged.values(), key=lambda g: (services.index(g["services"][0]) if g["services"][0] in services else 99, order[g["group"]], -len(g["items"]))),
        "told": told, "told_months": dict(sorted(told_months.items())),
        "ads": {"by_service": dict(ads.most_common()), "top": [{"name": n, "count": c, "rowid": ad_rowid[n]} for n, c in ad_by.most_common(30)],
                # every company whose ads you saw, most first, and where
                "brands": [{"name": n, "count": c, "rowid": ad_rowid[n], "services": sorted(ad_svc[n])} for n, c in ad_by.most_common()],
                "months": dict(sorted(ad_months.items()))},
    }


# ---------------------------------------------------------------- group chats

_LABELS = {}


def app_label(source, con=None):
    """A source's name in plain words: "imessage" -> "Messages". For one this file doesn't know by name, the app its
    records say they came from (an iPhone backup's "X - Direct Messages" -> "X"), else its own name tidied
    ("phone_wechat" -> "Wechat")."""
    if source in APP_NAMES:
        return APP_NAMES[source]
    if source not in _LABELS:
        art = None
        if con is not None:
            r = con.execute("select json_extract(meta, '$.artifact') from records where source = ? and json_valid(meta) "
                            "and json_extract(meta, '$.artifact') like '% - %' limit 1", (source,)).fetchone()
            art = r[0].split(" - ")[0].strip() if r and r[0] else None
        s = re.sub(r"^(phone|takeout)_", "", source or "").replace("_", " ").strip()
        _LABELS[source] = art or (s[:1].upper() + s[1:] if s else "An app")
    return _LABELS[source]


# Words that say nothing about one chat in particular. English only: in other languages a chat's own words still
# stand out by how rare they are in your other chats.
STOPWORDS = set("""about above after again against also always another anyone anything around because been before being
below between both cannot could couldn did didn does doesn doing done don down during each else even ever every from
further going gonna gotta had hadn has hasn have haven having here hers herself him himself his how into isn its itself
just know last least less let like lol lmao made make many might more most much must myself need never next nope not now
off okay once one only other our ours out over own really said same say says see shall she should shouldn some something
still such sure than thank thanks that the their theirs them then there these they thing things think this those though
through time too under until upon very want wanna was wasn way well were weren what when where whether which while who
whom whose why will with won would wouldn yeah yea yes yep you your yours yourself are and but for can get got all any
him her its our out was who why how did has had may now new way use too two say she his day see top let ill ive youre
theyre thats dont cant wont didnt doesnt isnt wasnt arent haha hahaha hahahaha omg idk tbh rn ngl its im ive id youve
youd youll hes shes whats lets theres wheres heres aint gonna yall thing gotta lmk""".split())
REACTED = re.compile(r"^(Loved|Liked|Disliked|Laughed at|Emphasized|Questioned|Reacted|Removed)\b[^“\"]*[“\"]")
URLS = re.compile(r"https?://\S+|www\.\S+")
WORD = re.compile(r"[^\W\d_]+(?:'[^\W\d_]+)?")
EMOJI = re.compile("[\U0001F300-\U0001F3FA\U0001F400-\U0001FAFF☀-➿⭐❤]")
UNSPACED = re.compile(r"[฀-๿぀-ヿ㐀-鿿가-힯]")  # scripts written without spaces between words


# Messages with a business (an Airbnb host and its support), not chats of yours.
NOT_CHATS = ("phone_airbnb",)


def groups():
    with Progress(3) as pg:  # the chats, what was said, each one's own words
        return _groups(connect(), me_names(), pg)


def _groups(con, mine, pg):
    """Every conversation with two or more other people in it, from any app: one an app marks as a group, one
    whose participants list two or more others, or one where two or more others wrote. A conversation an export
    keeps only your side of isn't one you can see the others in, so it's left out."""
    is_me = lambda a: key(a) in mine or key(a) in ("me", "you")
    pg.step(0, count_where(con, GROUP_ROWS))
    T = {}
    for i, (source, th, name, author, me, parts, meta) in enumerate(con.execute(
            f"select source, thread, thread_name, author, is_me, participants, meta from records where {GROUP_ROWS}")):
        pg.tick(i)
        t = T.get((source, th))
        if t is None:
            t = T[(source, th)] = {"n": 0, "mine": 0, "others": set(), "parts": None, "flag": False, "name": name}
        tally(t, name, author, me, parts, meta, is_me)
    chosen = {k: t for k, t in T.items() if is_group(t)}
    del T
    pg.step(1, sum(t["n"] for t in chosen.values()))
    G = {k: {"by": collections.Counter(), "night": collections.Counter(), "emoji_msgs": collections.Counter(), "chars": collections.Counter(),
             "months": collections.Counter(), "hours": [0] * 24, "days": collections.Counter(), "day_rowid": {}, "first": None, "last": None,
             "shapes": {}, "emoji": collections.Counter(), "n": 0} for k in chosen}
    shapes_seen = {}  # shape -> [times, up to three of the people who wrote it]
    try:
        mine_words = [str(n).casefold() for n in json.loads((CORPUS / "identity.json").read_text()).get("names") or [] if n]
    except (OSError, ValueError, AttributeError, TypeError):
        mine_words = []
    threads = sorted({th for _, th in chosen})
    done = 0
    for c in range(0, len(threads), 400):
        ths = threads[c:c + 400]
        for rowid, source, th, ts, author, me, text in con.execute(
                f"select rowid, source, thread, ts, author, is_me, text from records where kind = 'message' and ts is not null "
                f"and thread in ({','.join('?' * len(ths))})", ths):
            g = G.get((source, th))
            if g is None:
                continue
            done += 1
            pg.tick(done)
            t = parse(ts)
            if not t:
                continue
            # Some exports leave out who wrote a message: it counts toward the chat, not toward anyone in it.
            who = "You" if str(me) == "1" or (author and is_me(author)) else (" ".join((author or "").split()) or None)
            g["n"] += 1
            if who:
                g["by"][who] += 1
            g["months"][t.strftime("%Y-%m")] += 1
            g["hours"][t.hour] += 1
            d = t.date().isoformat()
            g["days"][d] += 1
            g["day_rowid"].setdefault(d, (ts, rowid))
            if ts < g["day_rowid"][d][0]:
                g["day_rowid"][d] = (ts, rowid)
            if g["first"] is None or ts < g["first"][0]:
                g["first"] = (ts, rowid)
            if g["last"] is None or ts > g["last"][0]:
                g["last"] = (ts, rowid)
            if t.hour < 5 and who:
                g["night"][who] += 1
            body = re.sub(r"\[attachment: [^\]]*\]", " ", text or "")
            if REACTED.match(body):
                continue
            if who:
                g["chars"][who] += len(body)
            em = [e for e in EMOJI.findall(body)]
            if em:
                if who:
                    g["emoji_msgs"][who] += 1
                g["emoji"].update(em)
            who = who or "?"  # for telling one writer from another below
            # Words are kept by the message's shape (its text without its author's name or numbers), so lines an app
            # writes itself ("Grace sent an attachment.", "Membership updated") can be told apart afterwards.
            low = URLS.sub(" ", body).casefold().replace("’", "'")
            names = ["you", "me", *mine_words] if who == "You" else [author.casefold(), *author.casefold().split()[:1]] if author else []
            names = [n for n in names if n.strip()]
            shape = re.sub(r"\d+", "#", re.sub("|".join(rf"\b{re.escape(n)}\b" for n in names), " ", low) if names else low)
            shape = " ".join(shape.split())
            e = g["shapes"].get(shape)
            if e is None:
                g["shapes"][shape] = [1, {who}]
            else:
                e[0] += 1
                if len(e[1]) < 2:
                    e[1].add(who)
            seen = shapes_seen.get(shape)
            if seen is None:
                shapes_seen[shape] = [1, {who}]
            else:
                seen[0] += 1
                if len(seen[1]) < 3:
                    seen[1].add(who)
    # A line an app writes itself: short, and word for word the same from three or more people once their own names
    # are taken out, many times over. People rarely type the same line as each other; "X sent an attachment." does.
    template = {sh for sh, (c, who) in shapes_seen.items() if c >= 20 and len(who) >= 3 and len(sh.split()) <= 8}
    pg.step(2, len(G))
    for g in G.values():
        words = {}
        for sh, (c, who) in g["shapes"].items():
            if sh in template:
                continue
            for w in WORD.findall(sh):
                w = w.replace("'", "")
                if 3 <= len(w) <= 24 and w not in STOPWORDS and not UNSPACED.search(w):
                    e = words.setdefault(w, [0, set()])
                    e[0] += c
                    if len(e[1]) < 2:
                        e[1] |= who
        g["words"] = words
        del g["shapes"]
    # A chat's own words: ones two or more of you use often, and far more there than in your other chats.
    total = collections.Counter()
    for g in G.values():
        for w, (c, _) in g["words"].items():
            total[w] += c
    n_all = sum(total.values())
    out = []
    for i, ((source, th), g) in enumerate(G.items()):
        pg.tick(i)
        t = chosen[(source, th)]
        n = g["n"]
        if not n or not g["first"]:
            continue
        for short_, long_ in same_people(set(g["by"]) - {"You"} | (t["parts"] or set())):
            g["by"][long_] += g["by"].pop(short_, 0)
            g["night"][long_] += g["night"].pop(short_, 0)
            g["emoji_msgs"][long_] += g["emoji_msgs"].pop(short_, 0)
            g["chars"][long_] += g["chars"].pop(short_, 0)
            if t["parts"]:
                t["parts"].discard(short_)
        spoke = {key(m) for m in g["by"]}
        members = sorted((set(g["by"]) - {"You"}) | {m for m in (t["parts"] or ()) if key(m) not in spoke}, key=lambda m: -g["by"].get(m, 0))
        names = {tok for m in members + [t["name"] or ""] for tok in WORD.findall(m.casefold())}
        n_g = sum(c for c, _ in g["words"].values()) or 1
        scored = []
        for w, (c, who) in g["words"].items():
            if c < 4 or len(who) < 2 or w in names:
                continue
            ratio = (c / n_g) / ((total[w] - c + 1) / (n_all - n_g + 1))
            if len(G) < 3 or ratio >= 3:  # with only a chat or two, there's nothing to compare against
                scored.append((c * math.log(max(ratio, 1.01)) if len(G) >= 3 else c, w, c))
        scored.sort(reverse=True)
        busiest = max(g["days"].items(), key=lambda kv: (kv[1], kv[0]))
        out.append({"key": group_key(source, th), "source": source, "app": app_label(source, con),
                    "name": group_title(t["name"], members), "named": not unnamed(t["name"], members),
                    "messages": n, "mine": g["by"].get("You", 0), "member_count": len(members),
                    "members": [{"name": m, "messages": c} for m, c in g["by"].most_common(12)],
                    "first": {"ts": parse(g["first"][0]).isoformat(), "rowid": g["first"][1]},
                    "last": {"ts": parse(g["last"][0]).isoformat(), "rowid": g["last"][1]},
                    "months": dict(sorted(g["months"].items())), "hours": g["hours"],
                    "busiest": {"date": busiest[0], "messages": busiest[1], "rowid": g["day_rowid"][busiest[0]][1]},
                    "liveliest": [{"date": d, "messages": c, "rowid": g["day_rowid"][d][1]}
                                  for d, c in sorted(g["days"].items(), key=lambda kv: (kv[1], kv[0]), reverse=True)[:8]],
                    "words": [{"word": w, "count": c} for _, w, c in scored[:12]],
                    "emoji": [{"emoji": e, "count": c} for e, c in g["emoji"].most_common(8)],
                    "superlatives": superlatives(g, n)})
    out.sort(key=lambda x: -x["messages"])
    return {"groups": out, "messages": sum(x["messages"] for x in out), "apps": sorted({x["app"] for x in out})}


GROUP_ROWS = f"kind = 'message' and thread is not null and ts is not null and source not in ({','.join(repr(x) for x in NOT_CHATS)})"


def tally(t, name, author, me, parts, meta, is_me):
    """One more of a conversation's messages, toward telling whether it's a group chat (is_group)."""
    t["n"] += 1
    if str(me) == "1" or (author and is_me(author)):
        t["mine"] += 1
    elif author and len(t["others"]) < 50:
        t["others"].add(author)
    if t["parts"] is None and parts:
        t["parts"] = {p.strip() for p in parts.split(",") if p.strip() and not is_me(p.strip())}
    if not t["flag"] and meta and '"group": true' in meta:
        t["flag"] = True
    if name and not t["name"]:
        t["name"] = name


def is_group(t):
    """A conversation Group Chats has a page for: twenty messages or more, not all yours, and one an app marks as a
    group, or with two or more others in it."""
    return t["n"] >= 20 and t["n"] > t["mine"] and (t["flag"] or len(t["parts"] or ()) >= 2 or len(t["others"]) >= 2)


def group_key(source, th):
    return hashlib.sha1(f"{source}\0{th}".encode()).hexdigest()[:12]


def same_people(names):
    """(shorter, longer) for names in one chat that are one person: a first name alone, or with an initial, next to
    the only full name it fits ("Grace" and "Grace Hopper", "Ada L" and "Ada Lovelace")."""
    out = []
    for a in names:
        wa = a.casefold().split()
        if not wa or len(wa) > 2 or (len(wa) == 2 and len(wa[1].rstrip(".")) != 1):
            continue
        fits = [b for b in names if b != a and len(b.split()) >= 2 and b.casefold().split()[0] == wa[0]
                and (len(wa) == 1 or b.casefold().split()[1].startswith(wa[1].rstrip(".")))]
        if len(fits) == 1:
            out.append((a, fits[0]))
    return out


def unnamed(name, members):
    """A chat nobody named: no name, or its name is just its members' names ("Grace H, Alan Turing")."""
    parts = [p.strip() for p in (name or "").split(",") if p.strip()]
    known = {key(m) for m in members}
    return not parts or (len(parts) >= 2 and all(key(p) in known for p in parts))


def group_title(name, members):
    """A chat's name; for one nobody named, its members' first names, in the order the app lists them."""
    if not unnamed(name, members):
        return name
    listed = [p.strip() for p in (name or "").split(",") if p.strip()] or members
    first = [m if re.match(r"^[+\d(]", m) else m.split()[0] for m in listed[:3]]
    rest = len(listed) - len(first)
    return ", ".join(first) + (f" and {rest} more" if rest > 0 else "") if first else (name or "A group")


def superlatives(g, n):
    """Who stands out in a chat: talks most, writes late, uses the most emoji, writes the longest. Only people with a
    fair share of the messages count."""
    floor = max(15, n * 0.03)
    who = [w for w, c in g["by"].items() if c >= floor]
    if len(who) < 2:
        return []
    out = []
    top = max(who, key=lambda w: g["by"][w])
    out.append({"title": "Talks most", "glyph": "bubbles", "name": top, "value": f"{round(100 * g['by'][top] / n)}% of the messages"})
    night = max(who, key=lambda w: g["night"][w] / g["by"][w])
    if g["night"][night] / g["by"][night] >= 0.05:
        out.append({"title": "Night owl", "glyph": "clock", "name": night, "value": f"{round(100 * g['night'][night] / g['by'][night])}% after midnight"})
    emo = max(who, key=lambda w: g["emoji_msgs"][w] / g["by"][w])
    if g["emoji_msgs"][emo] / g["by"][emo] >= 0.05:
        out.append({"title": "Uses the most emoji", "glyph": "sparkle", "name": emo,
                    "value": f"in {round(100 * g['emoji_msgs'][emo] / g['by'][emo])}% of {'your' if emo == 'You' else 'their'} messages"})
    long_ = max(who, key=lambda w: g["chars"][w] / g["by"][w])
    out.append({"title": "Writes the longest", "glyph": "note", "name": long_, "value": f"{round(g['chars'][long_] / g['by'][long_])} characters a message"})
    return out


# ---------------------------------------------------------------- journeys

def journeys():
    with Progress(3) as pg:  # where you were, when you moved, adding it up
        return _journeys(connect(), pg)


def _journeys(con, pg):
    """Every time you went somewhere far: consecutive places you were, from any record that says where (photos,
    videos, check-ins), more than 150 km apart. A move counts as a flight when nothing on the ground is that fast
    (250 km/h over the whole gap, faster than a high-speed train averages), when it crosses 2,500 km within three days,
    or when it's farther than anyone goes by land (4,500 km, over an ocean most often), however long after."""
    pts = located(con, pg)
    pg.step(1, len(pts))
    stays = []  # runs of places within 60 km of each other
    for i, (t, lat, lon, place, country, rowid) in enumerate(pts):
        pg.tick(i)
        s = stays[-1] if stays else None
        if s and km((s["lat"], s["lon"]), (lat, lon)) <= 60:
            s["n"] += 1
            s["lat"] += (lat - s["lat"]) / s["n"]
            s["lon"] += (lon - s["lon"]) / s["n"]
            s["end"], s["last"] = t, rowid
        else:
            s = {"lat": lat, "lon": lon, "n": 1, "start": t, "end": t, "first": rowid, "last": rowid,
                 "places": collections.Counter(), "countries": collections.Counter()}
            stays.append(s)
        if place:
            s["places"][place] += 1
        if country:
            s["countries"][country] += 1

    # A place you'd have had to reach and leave faster than a jet flies is pictures from somewhere else.
    changed = True
    while changed:
        changed = False
        for i in range(1, len(stays) - 1):
            a, s, b = stays[i - 1], stays[i], stays[i + 1]
            out_, back = km((a["lat"], a["lon"]), (s["lat"], s["lon"])), km((s["lat"], s["lon"]), (b["lat"], b["lon"]))
            hours = max(0.05, (b["start"] - a["end"]).total_seconds() / 3600)
            if out_ > 300 and back > 300 and (out_ + back) / hours > 900:
                del stays[i]
                changed = True
                break

    def where(s):
        return {"lat": round(s["lat"], 3), "lon": round(s["lon"], 3), "place": s["places"].most_common(1)[0][0] if s["places"] else None,
                "country": s["countries"].most_common(1)[0][0] if s["countries"] else None}

    pg.step(2)
    legs = []
    for a, b in zip(stays, stays[1:]):
        d = km((a["lat"], a["lon"]), (b["lat"], b["lon"]))
        if d <= 150:
            continue
        hours = max(0.5, (b["start"] - a["end"]).total_seconds() / 3600)
        flew = d >= 300 and (d / hours >= 250 or (d >= 2500 and hours <= 72) or d >= 4500)
        legs.append({"from": where(a), "to": where(b), "left": a["end"].date().isoformat(), "arrived": b["start"].date().isoformat(),
                     "km": round(d), "flew": flew, "from_rowid": a["last"], "to_rowid": b["first"]})
    by_year = collections.defaultdict(lambda: {"km": 0, "flights": 0, "legs": 0, "countries": set(), "order": {}, "cities": collections.defaultdict(lambda: {"days": set(), "rowid": None, "country": None, "ids": []})})
    for leg in legs:
        y = by_year[leg["arrived"][:4]]
        y["km"] += leg["km"]
        y["legs"] += 1
        y["flights"] += leg["flew"]
    countries, cities = {}, collections.defaultdict(lambda: {"days": set(), "rowid": None, "country": None, "ids": []})
    for t, lat, lon, place, country, rowid in pts:
        y = by_year[str(t.year)]
        if country:
            y["countries"].add(country)
            for c in (countries.setdefault(country, {"country": country, "date": t.date().isoformat(), "rowid": rowid, "ids": []}),
                      y["order"].setdefault(country, {"country": country, "date": t.date().isoformat(), "rowid": rowid, "ids": []})):
                c["ids"].append(rowid)
        if place:
            for c in (cities[(place, country)], y["cities"][(place, country)]):
                c["days"].add(t.date())
                c["rowid"] = c["rowid"] or rowid
                c["country"] = country
                c["ids"].append(rowid)

    def sampled(c):  # a few photos from a country, first to last, for its hover card
        return {**{k: v for k, v in c.items() if k != "ids"}, "sample": spread(c["ids"], 4)}

    def most_days(cs):
        return [{"place": p, "country": c["country"], "days": len(c["days"]), "rowid": c["rowid"], "sample": spread(c["ids"], 4)}
                for (p, _), c in sorted(cs.items(), key=lambda kv: -len(kv[1]["days"]))[:16]]
    total = sum(leg["km"] for leg in legs)
    return {"legs": legs[::-1], "km": total, "flights": sum(leg["flew"] for leg in legs),
            "km_flown": sum(leg["km"] for leg in legs if leg["flew"]),
            "longest": max(legs, key=lambda leg: leg["km"]) if legs else None,
            # A year's countries in the order you went that year, and where its days were.
            "by_year": {y: {**v, "countries": sorted(v["countries"]), "order": [sampled(c) for c in v["order"].values()], "cities": most_days(v["cities"])}
                        for y, v in sorted(by_year.items())},
            "countries": [sampled(c) for c in countries.values()],
            "cities": most_days(cities),
            "points": len(pts), "first": pts[0][0].date().isoformat() if pts else None}


# Records that say where you were when they were made (not, say, an address in a contact).
WHERE_YOU_WERE = ("photo", "video", "checkin", "location")
# A picture saved from one of these was taken by someone else, somewhere else: its location isn't yours. (Ones from
# a camera, including camera apps and glasses, are.) Compared without case, spaces or marks.
SAVED_FROM = {re.sub(r"\W", "", a).casefold() for a in (
    "Messages", "WhatsApp", "Messenger", "Instagram", "WeChat", "Telegram", "Signal", "Snapchat", "Discord", "Slack", "LINE",
    "Viber", "QQ", "KakaoTalk", "X", "Twitter", "Facebook", "TikTok", "Threads", "Reddit", "Pinterest", "Safari", "Chrome",
    "Firefox", "Mail", "Gmail", "Outlook", "Files", "Drive", "Dropbox", "AirDrop", "Teams", "Zoom", "Skype")}


def located_row(rowid, ts, text, meta):
    """(local time, lat, lon, place, country, rowid) for a record that says where you were; None when it doesn't (no
    place on Earth, or "none" written as 0,0; a picture saved from a chat, with its sender's)."""
    m = meta_of(meta)
    try:
        lat, lon = float(m["lat"]), float(m["lon"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):  # not a place on Earth (nor NaN)
        return None
    if abs(lat) < 0.01 and abs(lon) < 0.01:  # "no location" written as 0,0
        return None
    if re.sub(r"\W", "", str(m.get("imported_by") or "")).casefold() in SAVED_FROM:
        return None
    t = parse(ts, m.get("timezone"))
    if not t:
        return None
    place, country = place_parts(text)
    return (t, lat, lon, place or m.get("place") or m.get("city"), country or m.get("country"), rowid)


def located(con, pg=None, step=0, between=None):
    """(local time, lat, lon, place, country, rowid) for every record that says where you were, by time (between two
    UTC times, when given). A point far from the ones either side of it that nothing could have reached in time (a
    picture saved with someone else's location, a wrong clock) is left out."""
    # Not photos others shared with you (photos.py's shared_photos): where they were, not you.
    where = (f"kind in ({','.join(repr(k) for k in WHERE_YOU_WERE)}) and source != 'shared_photos' and ts is not null "
             "and json_extract(meta, '$.lat') is not null") + (" and ts >= ? and ts < ?" if between else "")
    args = tuple(between or ())
    if pg:
        pg.step(step, count_where(con, where, args))
    pts = []
    for i, row in enumerate(con.execute(f"select rowid, ts, text, meta from records where {where}", args)):
        if pg:
            pg.tick(i)
        pt = located_row(*row)
        if pt:
            pts.append(pt)
    pts.sort(key=lambda p: p[0])

    def impossible(a, b):
        d = km((a[1], a[2]), (b[1], b[2]))
        return d > 300 and d / max(0.05, abs((b[0] - a[0]).total_seconds()) / 3600) > 1100

    return [p for i, p in enumerate(pts) if not (0 < i < len(pts) - 1 and impossible(pts[i - 1], p) and impossible(p, pts[i + 1]))]


# ---------------------------------------------------------------- core memories

# The moments that stand out in a life, each a glowing orb on the page: trips, days far above your own usual (photos,
# favorites, Photos' own Memories, a burst of texts), days when several people wrote the same thing (congratulations,
# good luck, sympathy), and the first text with the people you've talked to most. And conversations, one on one, that
# photos rarely show: an argument, a heavy or worried talk, a long talk in paragraphs, a night up talking, and the first
# "I love you" with someone you talk to most. Each is colored by the feeling it most likely held, by rules: what Photos
# sees in the pictures and what people wrote. (The window can have the AI picked in AI Settings read them instead: main
# core_feelings.ts, from what each moment carries here.)

CORE_PER_YEAR = 6  # moments kept from one year
CORE_TRIPS = 4  # of them, trips at most (so a year of travel still has room for its other days)
CORE_MOST = 60  # and from all of them
CORE_BRIGHTEST = 5  # the brightest, floating at the top of the page
CORE_CLOSEST = 3  # the people you've talked to most, whose first text is a moment
CORE_TEXTS = 10  # texts a moment carries: the page shows the first few, the AI reads them all
FEELINGS = ("joy", "love", "calm", "nerves", "sadness", "anger")  # in this order when two tie
# Conversations: a one-on-one chat on one day (a night's texts, until 4 am, count with the evening before).
CORE_TALKS_PER_YEAR = 3  # kept from one year, besides the moments above
CORE_TALKS_MOST = 20  # and from all of them
CORE_TALKS_PERSON = 2  # with one person in a year (the one you text most would fill every year)
CORE_TALKS_FEELING = 2  # of one feeling in a year
NIGHT_ENDS = 4  # a night's texts count with the evening before, until this hour
TALK_HITS = 4  # lines with one feeling's words, within TALK_WINDOW, for a talk of that feeling
TALK_WINDOW = timedelta(hours=2)
TALK_LONG = 200  # characters: a long text, a paragraph
TALK_LONGS = 6  # long texts in a day, both of you writing two or more, three times your usual: a serious talk
TALK_NIGHT = 100  # texts between midnight and NIGHT_ENDS, both of you writing a third of them or so: up all night
TALK_LOVE_AFTER = (300, 60)  # the first "I love you" after this many texts and days of them
TALK_LINES = 20  # the texts a talk carries, one unbroken stretch of the chat: the sheet shows them all, the AI reads them all
TALK_AROUND = timedelta(hours=2)  # how far around what a talk is about to look for where its stretch starts and ends
TALK_PAUSE = timedelta(minutes=20)  # a pause a reader can start after
TALK_TRIM = timedelta(minutes=45)  # a pause that ends a talk: texts beyond one, about something else, are left off

# Several people writing one of these the same day (each person once, three or more): what kind of day it was.
WISHES = {
    "congrats": (re.compile(r"\b(congrat\w*|so proud of you|mazel tov)\b", re.I), "joy", "sent congratulations", "Good news"),
    "birthday": (re.compile(r"\b(happy (?:birthday|bday|b-day)|hbd)\b", re.I), "joy", "wished you a happy birthday", "Your birthday"),
    "luck": (re.compile(r"\b(good luck|best of luck|you(?:'ve| have)? got this|break a leg|rooting for you|fingers crossed)\b", re.I),
             "nerves", "wished you luck", "A big day"),
    "worry": (re.compile(r"\b(get well|feel better soon|are you (?:ok|okay|alright)\b|hope you(?:'re| are) (?:ok|okay)|praying for you)", re.I),
              "nerves", "checked on you", "A worrying day"),
    "sympathy": (re.compile(r"\b(condolences|sorry for your loss|so sorry to hear|thinking of you|rest in peace)\b", re.I),
                 "sadness", "sent their sympathy", "A hard day"),
    "goodbye": (re.compile(r"\b(going to miss you|gonna miss you|will miss you|miss you already|good ?bye)\b", re.I),
                "sadness", "said goodbye", "Goodbye"),
    "anniversary": (re.compile(r"\bhappy anniversary\b", re.I), "love", "wished you a happy anniversary", "Your anniversary"),
}
WISHED = 3  # people writing the same kind of thing, for it to be that kind of day
# News in your own words: the line a moment is remembered by. (passed away: sad news, the rest good.)
NEWS = re.compile(r"\b(i got (?:the job|the offer|an offer|in\b|into|accepted|engaged|married|promoted)|we got (?:engaged|married|the (?:house|apartment|place))|"
                  r"signed the lease|(?:i'm|i am|we're|we are) engaged|i passed (?:my|the)\b|i graduated|it'?s official|(?:i|we) won(?![\w'’])|passed away|"
                  r"(?:she|he) said yes)", re.I)
# A feeling's words in that day's texts, yours and theirs (each text counts once for each feeling it has).
FEEL_WORDS = {
    "joy": re.compile(r"\b(so happy|best day|so excited|amazing news|great news|yay+|let'?s go+)\b|🎉|🥳", re.I),
    "love": re.compile(r"\b(love you|i love|anniversary|engaged|wedding|vows)\b|❤️|😍|🥰|💕", re.I),
    "calm": re.compile(r"\b(peaceful|so calm|relaxing|so quiet|unwind\w*)\b", re.I),
    "nerves": re.compile(r"\b(nervous|anxious|scared|terrified|freaking out|so stressed|panick\w*|hospital|surgery|emergency room)\b|😰|😬|😨", re.I),
    "sadness": re.compile(r"\b(passed away|funeral|heartbroken|devastated|broke up|so sad|going to miss|gonna miss)\b|😢|😭|💔", re.I),
    "anger": re.compile(r"\b(furious|pissed|so mad|so angry|unacceptable|ridiculous|fed up|livid)\b|😡|🤬|😤", re.I),
}
# A conversation's own words: said to each other, not about a game or a show. ("wtf", "what the hell" and crying-laughing
# emoji are mostly banter: they count only in a serious talk, and only toward anger.)
TALK_WORDS = {
    "anger": re.compile(r"\b(i'?m (?:so |really |actually )?(?:mad|angry|upset|annoyed|hurt|pissed|furious)|(?:mad|angry|upset|pissed) (?:at|with) (?:you|me)|"
                        r"you always|you never|why would you|how could you|why did you|i can'?t believe you|leave me alone|i'?m done with|stop texting me|"
                        r"not okay with|disrespect\w*|that'?s not fair|you don'?t (?:care|listen|get it)|you made me|fed up|livid|furious)\b|😡|🤬", re.I),
    "sadness": re.compile(r"\b(passed away|funeral|heartbroken|devastated|broke up|breaking up|break up|so sad|diagnosed|cancer|i'?m not (?:ok|okay)|"
                          r"depressed|i'?m crying|i cried|lonely|miss you so much|hospice|lost my)\b|😢|💔", re.I),
    "nerves": re.compile(r"\b(nervous|anxious|anxiety|scared|terrified|freaking out|so stressed|panick\w*|hospital|surgery|emergency room|"
                         r"waiting to hear|wish me luck)\b|😰|😨", re.I),
}
WEAK_ANGER = re.compile(r"\b(pissed|wtf|what the (?:hell|fuck)|ridiculous|so mad|so angry|unacceptable|i'?m done|stop it|whatever)\b|😤", re.I)
SORRY = re.compile(r"\b(i'?m (?:so |really |very )?sorry|i apologi[sz]e|my bad|forgive me|i was wrong|i shouldn'?t have|i didn'?t mean|we'?re good|"
                   r"no hard feelings)\b", re.I)
I_LOVE = re.compile(r"\b(i love (?:you|u)|ily)\b", re.I)
# What Photos sees in the pictures (its scene labels), and the feeling each kind brings.
NATURE = {"Landscape", "Beach", "Sunset", "Sunrise", "Mountain", "Mountain Range", "Lake", "Forest", "Hiking", "Waterfall", "Ocean", "Sea",
          "Natural Environment", "Wilderness", "Shore", "Coast", "Snow", "Grassland", "Meadow", "Woodland", "Badlands", "Cliff", "Canyon",
          "Desert", "Aurora", "Rainbow", "Valley", "Horizon", "Fog"}
CELEBRATE = {"Birthday", "Birthday Cake", "Fireworks", "Graduation", "Ceremony", "Square Academic Cap", "Confetti", "Party",
             "Concert", "Rock Concert", "Block Party", "Trophy", "Celebration", "Festival", "Parade", "Medal"}
LOVE_SCENES = {"Wedding", "Wedding Dress", "Bride", "Groom", "Kiss"}
WORRY_SCENES = {"Hospital"}
SAD_SCENES = {"Grave", "Funeral", "Cemetery"}
# Photos' titles that say only when it was or what kind of day (not which): a moment is named by its place instead.
PLAIN_TITLE = re.compile(r"^(on this day|exploring|summer|winter|spring|fall|autumn|best of .*|.* over the years|together|home|weekend|"
                         r"(recent )?highlights|(\d{4} )?trip|day trip|"
                         r"(january|february|march|april|may|june|july|august|september|october|november|december)( \d{1,2})?(,? \d{4})?|\d{4})$", re.I)


def plain_text(s):
    """Photos' title with its line breaks and no-break spaces as plain spaces."""
    return re.sub(r"\s+", " ", str(s or "").replace("\xa0", " ")).strip()


def and_list(xs):
    xs = [x for x in xs if x]
    return xs[0] if len(xs) == 1 else f"{', '.join(xs[:-1])} and {xs[-1]}" if xs else ""


def trip_title(places, countries):
    """As the window names a trip (explore.tsx tripTitle): "Tokyo and Kyoto, Japan"."""
    if not places:
        return and_list(countries[:3]) or "A trip"
    where = and_list(places[:2])
    return f"{where}, {countries[0]}" if len(countries) == 1 else where


def short_name(name):
    """A name as a line shows it: a very long one (a contact named as a joke) cut short."""
    return clip_text(name, 28)


def clip_text(s, n=160):
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[:n - 1].rstrip() + "…"


def core():
    with Progress(5) as pg:  # your people, photos, trips, what people wrote, picking the moments
        return _core(connect(), me_names(), pg)


def _core_day():
    return {"photos": [], "fav": 0, "views": 0, "faces": collections.Counter(), "scenes": collections.Counter(), "nature": 0,
            "celebrate": collections.Counter(), "love": collections.Counter(), "worry": collections.Counter(), "sad": collections.Counter(),
            "spots": collections.Counter(), "places": collections.Counter(), "countries": collections.Counter(), "memories": [],
            "msgs": 0, "texted": collections.Counter(), "wishes": collections.defaultdict(dict), "news": [], "feel": collections.Counter(),
            "said": [], "plain": [], "about": {}}


def _core_talk():
    return {"n": 0, "me": 0, "name": None, "threads": set(), "first": None, "last": None, "late": 0, "late_me": 0, "long_me": 0,
            "long_them": 0, "longs": [], "hits": collections.defaultdict(list), "weak": 0, "sorry": []}


def night_of(t):
    """The day a text counts with: a night's, until NIGHT_ENDS, with the evening before."""
    return (t - timedelta(hours=NIGHT_ENDS)).date()


def _core(con, mine, pg):
    pg.step(0)
    P = cached("people", people)
    closest = {p["key"] for p in sorted(P["people"], key=lambda p: -p["messages"])[:CORE_CLOSEST]}
    merged = merged_names()
    # A name in Photos or a chat, as Your People has them (their key, for their picture): by key, alias or the first
    # name Photos uses.
    known = {}
    for p in P["people"]:
        for k in (p["key"], *p.get("aliases", []), *p.get("photo_keys", [])):
            known.setdefault(k, (p["key"], p["name"]))
    days = collections.defaultdict(_core_day)
    talks = collections.defaultdict(_core_talk)  # (person, day): their one-on-one chat that day
    loves = {}  # person: their first "I love you" (time, rowid, yours), for the people you text most

    # Photos, day by day, in each photo's own time zone.
    where = "source = 'photos' and kind in ('photo', 'video') and ts is not null"
    pg.step(1, count_where(con, where))
    for i, (rowid, ts, text, meta) in enumerate(con.execute(f"select rowid, ts, text, meta from records where {where}")):
        pg.tick(i)
        m = meta_of(meta)
        t = parse(ts, m.get("timezone"))
        if not t:
            continue
        d = days[t.date()]
        fav = m.get("favorite") is True
        views = int(num(m.get("views")))
        d["photos"].append((rowid, fav, views))
        d["fav"] += fav
        d["views"] += views
        for name in people_in_photo(text):
            if key(name) and key(name) not in mine:
                d["faces"][name] += 1
        s = re.search(r"^Scenes: (.+)$", text or "", re.M)
        # In the order Photos lists them (a set's order changes from run to run, and a tie would too).
        labels = list(dict.fromkeys(x.strip() for x in s.group(1).split(",") if x.strip())) if s else []
        d["scenes"].update(labels)
        d["nature"] += any(x in NATURE for x in labels)
        for kind, names in (("celebrate", CELEBRATE), ("love", LOVE_SCENES), ("worry", WORRY_SCENES), ("sad", SAD_SCENES)):
            d[kind].update(x for x in labels if x in names)
        place, country = place_parts(text)
        spot = spot_of(text)
        if spot:
            d["spots"][spot] += 1
        if place:
            d["places"][place] += 1
        if country:
            d["countries"][country] += 1
    # Photos' own Memories of a day or a trip (not a season's or a year's): each day it covers.
    for rowid, ts, ts_end, title in con.execute("select rowid, ts, ts_end, title from records where source = 'photos_memories' and kind = 'memory'"):
        a, b = parse(ts), parse(ts_end or ts)
        if not a or not b or (b - a).days > 14:
            continue
        for day in days_between(a.date(), max(a.date(), b.date())):
            if day in days:  # a day with photos
                days[day]["memories"].append(plain_text(title))

    pg.step(2)
    trips = cached("places", places)["trips"]
    # Each trip day's places, in words, so a text about where you were comes first among that trip's.
    trip_words = {}
    for tr in trips:
        words = {w for x in tr["places"] + tr["countries"] for w in re.findall(r"[^\W\d_]{4,}", x.casefold())}
        for day in days_between(date.fromisoformat(tr["start"]), date.fromisoformat(tr["end"])):
            trip_words[day] = words

    # What people wrote, day by day: how much, who, what several of them said, your news, and each feeling's words.
    ident = identities(con, mine)
    pg.step(3, count_where(con, MESSAGES))
    q = f"select rowid, source, ts, is_me, author, thread, thread_name, participants, text, meta from records where {MESSAGES}"
    for i, (rowid, source, ts, is_me, author, thread, thread_name, participants, text, meta) in enumerate(con.execute(q)):
        pg.tick(i)
        t = parse(ts)
        if not t:
            continue
        d = days[t.date()]
        d["msgs"] += 1
        me = str(is_me) == "1" or author == "me"
        who = chat_partner(source, thread_name, participants, meta_of(meta) if source in ("imessage", "discord") else {}, mine)
        k, name = None, None
        if who and key(who) not in mine:
            pk = ident(source, thread, who, person_meta(meta))
            if pk:
                k, name = merged.get(pk, (pk, person_meta(meta).get("person_name") or who))
                d["texted"][(k, name)] += 1
        if k:
            core_talk_text(talks[(k, night_of(t))], loves if k in closest else None, k, name, source, thread, t, me, rowid, text)
        if not text or len(text) > 400:
            continue
        # Wishes count from one-on-one chats only: in a group, a "congrats" is as likely for someone else.
        sender = None if me else k
        sender_name = None if me else name
        tags = set()  # what it says: a wish's kind, news, a feeling
        kept = False  # in one of the day's lists, so the page may show it
        if sender:
            for cls, (rx, *_) in WISHES.items():
                if rx.search(text):
                    kept |= sender not in d["wishes"][cls]
                    d["wishes"][cls].setdefault(sender, (rowid, sender_name, text))
                    tags.add(cls)
        if me and NEWS.search(text):
            d["news"].append((rowid, text))
            tags.add("news")
            kept = True
        for f, rx in FEEL_WORDS.items():
            if rx.search(text):
                d["feel"][f] += 1
                tags.add(f)
        if trip_words.get(t.date()) and trip_words[t.date()] & set(re.findall(r"[^\W\d_]{4,}", text.casefold())):
            tags.add("place")
        line = (rowid, "You" if me else short_name(name or author or "Someone"), clip_text(text), tags)
        if tags and len(d["said"]) < 30:
            d["said"].append(line)
            kept = True
        elif not tags and len(d["plain"]) < 12 and len(text) >= 8:
            d["plain"].append(line)
            kept = True
        if kept:  # yours, whose (their key in Your People, for their picture), when, and which conversation
            d["about"][rowid] = (me, None if me else k, t.strftime("%Y-%m-%dT%H:%M"), hashlib.sha1(f"{source}\x1f{thread}".encode()).hexdigest()[:8])

    pg.step(4)
    began = min((day for day, d in days.items() if d["msgs"]), default=None)
    return core_moments(con, days, trips, P, known, mine, core_talks(con, talks, loves, P, began))


def core_talk_text(c, loves, k, name, source, thread, t, me, rowid, text):
    """One text of a one-on-one chat, into its day's: how much, how long, how late, and the words that say how it went."""
    c["n"] += 1
    c["me"] += me
    c["name"] = c["name"] or name
    c["threads"].add((source, thread))
    c["first"] = t if c["first"] is None or t < c["first"] else c["first"]
    c["last"] = t if c["last"] is None or t > c["last"] else c["last"]
    if t.hour < NIGHT_ENDS:
        c["late"] += 1
        c["late_me"] += me
    if not text:
        return
    if len(text) >= TALK_LONG:
        c["long_me" if me else "long_them"] += 1
        if len(c["longs"]) < 200:
            c["longs"].append(t)
    s = text[:1500].replace("’", "'")
    for f, rx in TALK_WORDS.items():
        if rx.search(s):
            c["hits"][f].append(t)
    c["weak"] += bool(WEAK_ANGER.search(s))
    if SORRY.search(s):
        c["sorry"].append(t)
    if loves is not None and I_LOVE.search(s) and (k not in loves or t < loves[k][0]):
        loves[k] = (t, rowid, me)


def densest(hits):
    """The most of these times within TALK_WINDOW: (how many, the first, the last)."""
    hits = sorted(hits)
    best, j = (0, None, None), 0
    for i in range(len(hits)):
        while hits[i] - hits[j] > TALK_WINDOW:
            j += 1
        if i - j + 1 > best[0]:
            best = (i - j + 1, hits[j], hits[i])
    return best


def clock(t):
    return f"{t:%I:%M %p}".lstrip("0").lower()


def core_talks(con, talks, loves, P, began):
    """The conversations that stand out, as moments without their texts yet (core_moments picks them, then talk_texts):
    a day's chat with lines of one feeling close together, a serious talk in paragraphs, a night up talking, and the first
    "I love you" with one of the people you text most."""
    per = collections.defaultdict(list)
    for (k, day), c in talks.items():
        per[k].append(c)
    usual, usual_long = {}, {}
    for k, cs in per.items():
        ns = sorted(c["n"] for c in cs)
        ls = sorted(c["long_me"] + c["long_them"] for c in cs)
        usual[k] = max(5, ns[len(ns) // 2])
        usual_long[k] = ls[int(len(ls) * 0.9)]
    out = []
    for (k, day), c in talks.items():
        best = {f: densest(h) for f, h in c["hits"].items()}
        longs = c["long_me"] + c["long_them"]
        serious = c["long_me"] >= 2 and c["long_them"] >= 2 and longs >= max(TALK_LONGS, 3 * usual_long[k])
        night = c["late"] >= TALK_NIGHT and min(c["late_me"], c["late"] - c["late_me"]) >= 0.3 * c["late"]
        worded = any(b[0] >= TALK_HITS for b in best.values())
        if not (worded or serious or night):
            continue
        sc = {f: best[f][0] if f in best else 0 for f in TALK_WORDS}
        if serious:
            sc["anger"] += 0.5 * min(c["weak"], 8)
        top = max(TALK_WORDS, key=lambda f: (sc[f], -FEELINGS.index(f)))
        sub = "words" if worded else "serious" if serious else "night"
        feeling = top if worded or sc[top] >= 2 else "nerves" if sub == "serious" else "love"
        x = c["n"] / usual[k]
        b = best.get(feeling)
        if sub == "words":
            score = {"anger": 3, "sadness": 3, "nerves": 2}[feeling] + 1.5 * min(b[0], 10) + math.log2(1 + x) + 0.3 * min(longs, 10)
        elif sub == "serious":
            score = 2 + 0.5 * min(longs, 20) + math.log2(1 + x) + 1.5 * min(sc[feeling] if feeling in sc else 0, 10)
        else:
            score = 2 + 2 * math.log2(c["late"] / 50) + 0.3 * min(longs, 10)
        # The stretch it's about: the feeling's words close together (an argument, and the apologies after it, that day);
        # the paragraphs; the night's texts.
        if b and b[0] >= 2:
            a, z = b[1], b[2]
            sorry = [t for t in c["sorry"] if t >= a] if feeling == "anger" else []
            if sorry:
                z = max(z, sorry[min(len(sorry), 3) - 1])
        elif sub == "serious":
            a, z = min(c["longs"]), max(c["longs"])
        else:
            a = midnight(day + timedelta(days=1))
            z = a + timedelta(hours=NIGHT_ENDS)
        out.append({"k": k, "day": day, "c": c, "sub": sub, "feeling": feeling, "score": round(score, 2), "best": b if b and b[0] >= 2 else None,
                    "serious": serious, "a": a, "z": z, "love": None})
    # The first "I love you", with one of the people you text most: after a while of texting (not where your records begin).
    firsts = {p["key"]: p for p in P["people"]}
    for k, (t, rowid, me) in loves.items():
        p = firsts.get(k)
        first = local_date(p["first"]["ts"]) if p and p.get("first") else None
        day = night_of(t)
        before = sum(c["n"] for (kk, d), c in talks.items() if kk == k and d < day)
        if not first or not began or before < TALK_LOVE_AFTER[0] or (t.date() - first).days < TALK_LOVE_AFTER[1] or (t.date() - began).days <= 60:
            continue
        c = talks[(k, day)]
        out.append({"k": k, "day": day, "c": c, "sub": "love", "feeling": "love", "score": 14.0, "best": None, "serious": False,
                    "a": t - timedelta(minutes=40), "z": t + timedelta(minutes=40), "love": (rowid, me, before)})
    return out


def talk_texts(con, c, a, z, key, lead=(0, 5, 2)):
    """What a talk from a to z (times here) shows: one unbroken stretch of one chat, about TALK_LINES texts in a row with
    none left out, so it reads as it went. From the chat with the most of the texts key() picks (a person's iMessage and
    Instagram aren't mixed), the stretch with the most of them; of those, one that starts where a reader can follow (after
    a pause or at the start of someone's turn, not mid-reply), with lead (fewest, most, best) texts before the first
    picked one, after a pause; then the most between a and z, the best lead, the earliest. Texts at either end past a
    long pause, none of them picked, are left off. Each: (time, yours, text, rowid, picked)."""
    lo = (a - TALK_AROUND).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    hi = (z + TALK_AROUND).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    chats = []
    for source, thread in sorted(c["threads"], key=lambda x: (str(x[0]), str(x[1]))):
        q = "select rowid, ts, is_me, author, text from records where kind = 'message' and source = ? and thread = ? and ts >= ? and ts <= ?"
        rows = []
        for rowid, ts, is_me, author, text in con.execute(q, (source, thread, lo, hi)):
            t = parse(ts)
            if t and text and text.strip():
                me = str(is_me) == "1" or author == "me"
                rows.append((t, me, text, rowid, bool(key(rowid, me, text))))
        if rows:
            chats.append(sorted(rows, key=lambda r: (r[0], r[3])))
    if not chats:
        return []
    rows = max(chats, key=lambda rs: (sum(r[4] for r in rs), sum(a <= r[0] <= z for r in rs), len(rs)))
    n, size = len(rows), min(TALK_LINES, len(rows))
    picked, inside = [0], [0]
    for r in rows:
        picked.append(picked[-1] + r[4])
        inside.append(inside[-1] + (a <= r[0] <= z))
    held = {s: picked[s + size] - picked[s] for s in range(n - size + 1)}
    best = max(held.values())
    fewest, most, aim = lead

    def where(s):
        first = next((i for i in range(s, s + size) if rows[i][4]), s)
        before = first - s
        pause = s == 0 or rows[s][0] - rows[s - 1][0] >= TALK_PAUSE
        turn = s == 0 or rows[s][1] != rows[s - 1][1]
        return (not (pause or turn), not fewest <= before <= most, not pause, -(inside[s + size] - inside[s]), abs(before - aim), s)
    start = min((s for s in held if held[s] == best), key=where)
    out = rows[start:start + size]
    while len(out) > 1 and not out[0][4] and not a <= out[0][0] <= z and out[1][0] - out[0][0] >= TALK_TRIM:
        out = out[1:]
    while len(out) > 1 and not out[-1][4] and not a <= out[-1][0] <= z and out[-1][0] - out[-2][0] >= TALK_TRIM:
        out = out[:-1]
    return out


def talk_moment(con, cand):
    """A conversation as a moment: its texts, its title and line, why it stands out, and its feeling by rules."""
    c, k, day, f, sub = cand["c"], cand["k"], cand["day"], cand["feeling"], cand["sub"]
    name = short_name(c["name"] or "Someone")
    first = short_name((c["name"] or "Someone").split()[0])
    b = cand["best"]
    words = TALK_WORDS.get(f)

    def says(text):  # a line with the feeling's own words (an argument's: its apologies, and a serious talk's sharper words)
        s = text[:1500].replace("’", "'")
        return bool(words and words.search(s)) or (f == "anger" and bool(SORRY.search(s) or (sub == "serious" and WEAK_ANGER.search(s))))
    if sub == "love":
        love_rowid = cand["love"][0]
        lines = talk_texts(con, c, cand["a"], cand["z"], lambda rowid, me, text: rowid == love_rowid, lead=(6, 12, 8))
    elif b:
        lines = talk_texts(con, c, cand["a"], cand["z"], lambda rowid, me, text: says(text))
    elif sub == "serious":
        lines = talk_texts(con, c, cand["a"], cand["z"], lambda rowid, me, text: len(text) >= TALK_LONG)
    else:
        lines = talk_texts(con, c, cand["a"], cand["z"], lambda rowid, me, text: len(text) >= 100)
    if not lines:
        return None
    # A serious talk whose stretch has none of the feeling's words in it is a long talk, not a fight or a sorrow.
    if sub == "serious" and f != "nerves" and not any(says(text) for _, _, text, _, _ in lines):
        f, b = "nerves", None
    picked = next((r for r in lines if r[4]), lines[0])  # the first line it's about: where it opens, and a worry's time of day
    worried_night = picked[0].hour >= 18 or picked[0].hour < NIGHT_ENDS
    if sub == "love":
        title = "The first “I love you”"
        line = f"With {first}, after {cand['love'][2]:,} texts"
    else:
        title = f"Up all night with {first}" if sub == "night" and f == "love" else (
            f"A long talk with {first}" if sub == "serious" and not b and f == "nerves" else {
                "anger": f"Talking it out with {first}", "sadness": f"A heavy talk with {first}",
                "nerves": f"A worried {'night' if worried_night else 'day'} with {first}"}[f])
        # The day's talk, from its first text to its last, not only what's shown.
        line = f"{c['n']:,} texts with {first}, {clock(c['first'] or lines[0][0])} to {clock(c['last'] or lines[-1][0])}"
    reasons = [f"{'You' if cand['love'][1] else first} said it first", f"After {cand['love'][2]:,} texts"] if sub == "love" else []
    if cand["serious"]:
        reasons.append("Long texts from you both")
    if c["late"] >= 30:
        reasons.append(f"{c['late']:,} texts after midnight")
    h = hashlib.sha1(str(k).encode()).hexdigest()[:6]
    return {
        "id": f"{day.isoformat()}~{h}", "kind": "talk", "start": day.isoformat(), "end": day.isoformat(), "days": 1, "title": title,
        "line": line, "feeling": f, "score": cand["score"], "cover": None, "sample": [], "photos": 0, "favorites": 0,
        "messages": c["n"], "place": None, "country": None, "people": [{"name": name, "key": k, "photos": 0, "messages": c["n"]}],
        "why": reasons[:5], "texts": [], "scenes": [], "photos_title": None, "trip": None,
        "talk": {"sub": sub, "with": name, "key": k, "from": (c["first"] or lines[0][0]).strftime("%Y-%m-%dT%H:%M"),
                 "to": (c["last"] or lines[-1][0]).strftime("%Y-%m-%dT%H:%M"), "texts": c["n"], "more": max(0, c["n"] - len(lines)),
                 "rowid": picked[3],
                 "lines": [{"from": "You" if me else first, "me": me, "text": clip_text(text, 300), "rowid": rowid, "at": t.strftime("%Y-%m-%dT%H:%M")}
                           for t, me, text, rowid, _ in lines]},
    }


def core_moments(con, days, trips, P, known, mine, talks=()):
    """The moments, from each day's photos, messages and Memories, and your trips, and the conversations that stand out
    (core_talks); colored by rules."""
    def median(xs):
        xs = sorted(xs)
        return xs[len(xs) // 2] if xs else 0
    usual_photos = max(1, median([len(d["photos"]) for d in days.values() if d["photos"]]))
    usual_msgs = max(1, median([d["msgs"] for d in days.values() if d["msgs"]]))

    def wished(d):
        return {cls: who for cls, who in d["wishes"].items() if len(who) >= WISHED}

    def day_score(d):
        n = len(d["photos"])
        s = 2.0 * math.log2(1 + n / usual_photos) if n else 0.0
        s += 1.5 * min(d["fav"], 8) + 0.5 * math.log2(1 + d["views"])
        if d["memories"]:
            s += 2 if all(PLAIN_TITLE.match(x) for x in d["memories"]) else 4
        if d["msgs"] > 2 * usual_msgs:
            s += math.log2(d["msgs"] / usual_msgs)
        for cls, who in wished(d).items():
            s += (2 if cls == "birthday" else 5) + 1.5 * min(len(who) - WISHED, 8)
        s += 2 * bool(d["news"])
        s += 2 * (sum(d["celebrate"].values()) >= 3 or sum(d["love"].values()) >= 2)
        return s

    scored = {day: day_score(d) for day, d in days.items()}
    # A day stands out when it's above nearly all your others (or, in a small library, above a floor of its own).
    ranked = sorted(scored.values())
    floor = max(6.0, ranked[int(len(ranked) * 0.97)] if ranked else 0)

    # The first text with each of the people you've talked to most: where it started.
    # (Not in the first two months of your messages: that's only where your records begin, not where you met.)
    firsts = {}
    began = min((day for day, d in days.items() if d["msgs"]), default=None)
    for p in sorted(P["people"], key=lambda p: -p["messages"])[:CORE_CLOSEST]:
        f = p.get("first")
        d = local_date(f["ts"]) if f else None
        if d and p["messages"] >= 50 and began and (d - began).days > 60:
            firsts.setdefault(d, (p, f["rowid"]))

    # Moments: each trip, then each run of days that stand out (a day apart at most, four days at most), each first.
    groups = []  # (kind, [days], trip or None)
    taken = set()
    for t in trips:
        ds = list(days_between(date.fromisoformat(t["start"]), date.fromisoformat(t["end"])))
        groups.append(("trip", ds, t))
        taken.update(ds)
    loose = sorted(day for day, s in scored.items() if day not in taken and (s >= floor or day in firsts or wished(days[day])))
    run = []
    for day in loose:
        if run and ((day - run[-1]).days > 1 or len(run) >= 4 or day in firsts or run[-1] in firsts):
            groups.append(("day", run, None))
            run = []
        run.append(day)
    if run:
        groups.append(("day", run, None))

    moments = []
    for kind, ds, trip in groups:
        mo = core_moment(con, kind, ds, trip, days, scored, firsts, known, mine, usual_photos, usual_msgs)
        if mo:
            moments.append(mo)
    # A birthday comes every year: the one the most people wrote on, and no other (unless something else made it stand out).
    bdays = [m for m in moments if m["kind"] == "birthday"]
    if len(bdays) > 1:
        keep = max(bdays, key=lambda m: (m["wished"], m["score"]))
        moments = [m for m in moments if m["kind"] != "birthday" or m is keep]
    # The strongest of each year, then of all of them.
    picked, per_year, trips_in = [], collections.Counter(), collections.Counter()
    for m in sorted(moments, key=lambda m: -m["score"]):
        yr = m["start"][:4]
        if (m["score"] < floor and m["kind"] not in ("news", "birthday", "first")) or per_year[yr] >= CORE_PER_YEAR or len(picked) >= CORE_MOST:
            continue
        if m["kind"] == "trip" and trips_in[yr] >= CORE_TRIPS:
            continue
        per_year[yr] += 1
        trips_in[yr] += m["kind"] == "trip"
        picked.append(m)
    # A feeling a year has no orb of yet gets one more place there (two at most): a hard day isn't crowded out by trips.
    extra = collections.Counter()
    for m in sorted(moments, key=lambda m: -m["score"]):
        yr = m["start"][:4]
        if m in picked or extra[yr] >= 2 or (m["score"] < floor and m["kind"] not in ("news", "first")) or m["kind"] == "birthday":
            continue
        if m["feeling"] not in {x["feeling"] for x in picked if x["start"][:4] == yr}:
            extra[yr] += 1
            picked.append(m)
    picked += core_talks_picked(con, talks)
    if picked:
        lo, hi = min(m["score"] for m in picked), max(m["score"] for m in picked)
        for m in picked:
            m["glow"] = round((m["score"] - lo) / (hi - lo), 3) if hi > lo else 1.0
    # The brightest: the strongest, two of a kind at most (two trips, two big days...), so they aren't all trips.
    # One conversation at most: photos are the ones to see from across the room.
    brightest, kinds = [], collections.Counter()
    for m in sorted(picked, key=lambda m: -m["score"]):
        if len(brightest) < CORE_BRIGHTEST and kinds[m["kind"]] < (1 if m["kind"] == "talk" else 2):
            brightest.append(m["id"])
            kinds[m["kind"]] += 1
    for m in sorted(picked, key=lambda m: -m["score"]):  # too few kinds to fill it: the next strongest
        if len(brightest) < CORE_BRIGHTEST and m["id"] not in brightest and (m["kind"] != "talk" or not kinds["talk"]):
            brightest.append(m["id"])
            kinds[m["kind"]] += 1
    picked.sort(key=lambda m: m["start"], reverse=True)
    for m in picked:
        m.pop("wished", None)
    return {"moments": picked, "brightest": brightest, "counts": dict(collections.Counter(m["feeling"] for m in picked)),
            "years": sorted({m["start"][:4] for m in picked}, reverse=True),
            "first": min(days).isoformat() if days else None, "last": max(days).isoformat() if days else None}


def core_talks_picked(con, cands):
    """The strongest conversations of each year, then of all of them: a few a year, two at most with one person or of one
    feeling, one night up talking. The same person and feeling the next day (an argument that went on) is the same one."""
    picked, per_year, per_person, per_feeling, nights = [], collections.Counter(), collections.Counter(), collections.Counter(), collections.Counter()
    for cand in sorted(cands, key=lambda x: (x["sub"] != "love", -x["score"], x["day"])):  # a first "I love you" before all
        yr = str(cand["day"].year)
        near = next((p for p in picked if p["_k"] == cand["k"] and abs((date.fromisoformat(p["id"][:10]) - cand["day"]).days) <= 1), None)
        if near:
            if near["feeling"] == cand["feeling"] and cand["sub"] != "love":  # its other day
                near["start"], near["end"] = min(near["start"], cand["day"].isoformat()), max(near["end"], cand["day"].isoformat())
                near["days"] = (date.fromisoformat(near["end"]) - date.fromisoformat(near["start"])).days + 1
                near["messages"] += cand["c"]["n"]
            continue
        if (per_year[yr] >= CORE_TALKS_PER_YEAR or per_person[(yr, cand["k"])] >= CORE_TALKS_PERSON or per_feeling[(yr, cand["feeling"])] >= CORE_TALKS_FEELING
                or len(picked) >= CORE_TALKS_MOST or (cand["sub"] == "night" and nights[yr])):
            continue
        m = talk_moment(con, cand)
        if not m or (m["feeling"] != cand["feeling"] and per_feeling[(yr, m["feeling"])] >= CORE_TALKS_FEELING):  # a long talk after all
            continue
        m["_k"] = cand["k"]
        per_year[yr] += 1
        per_person[(yr, cand["k"])] += 1
        per_feeling[(yr, m["feeling"])] += 1
        nights[yr] += cand["sub"] == "night"
        picked.append(m)
    for m in picked:
        m.pop("_k")
        if m["days"] > 1:
            m["why"] = [*m["why"][:4], f"Over {m['days']} days"]
    return picked


def core_moment(con, kind, ds, trip, days, scored, firsts, known, mine, usual_photos, usual_msgs):
    """One moment: what made it stand out, who was there, its photos and texts, and its feeling by rules."""
    ds = [d for d in ds if d in days] or ds
    have = [days[d] for d in ds if d in days]
    if not have:
        return None
    photos = [p for d in have for p in d["photos"]]
    own = set((trip or {}).get("photo_ids") or ())  # a trip's own photos, as its page counts them: not one from home on its first day
    photos = [p for p in photos if p[0] in own] or photos
    fav = sum(p[1] for p in photos)
    msgs = sum(d["msgs"] for d in have)
    sum_of = lambda field: sum((d[field] for d in have), collections.Counter())  # noqa: E731
    faces, scenes, spots, places_, countries = (sum_of(f) for f in ("faces", "scenes", "spots", "places", "countries"))
    celebrate, love, worry, sad = (sum_of(f) for f in ("celebrate", "love", "worry", "sad"))
    texted = sum_of("texted")
    feel = sum_of("feel")
    nature = sum(d["nature"] for d in have)
    memories = collections.Counter(x for d in have for x in d["memories"])
    best = max(ds, key=lambda d: scored.get(d, 0))
    named = [x for x in dict.fromkeys([*days.get(best, {}).get("memories", []), *(x for x, _ in memories.most_common())]) if not PLAIN_TITLE.match(x)]
    wishes = {}
    for d in have:
        for cls, who in d["wishes"].items():
            wishes.setdefault(cls, {}).update(who)
    wishes = {cls: who for cls, who in wishes.items() if len(who) >= WISHED}
    news = [n for d in have for n in d["news"]]
    first = next((firsts[d] for d in ds if d in firsts), None)
    score = max(scored.get(d, 0) for d in ds)
    if kind == "trip":
        score += 1.5 * math.log2(1 + trip["days"]) + min(4.0, 0.3 * fav)
    elif len(ds) > 1:
        score += 0.5 * sum(sorted((scored.get(d, 0) for d in ds), reverse=True)[1:]) / len(ds)
    if first:
        score += 5
    if not photos and not wishes and not news and not first and msgs <= 2 * usual_msgs * len(ds):
        return None
    if kind == "day":
        top_wish = max(wishes, key=lambda c: len(wishes[c]), default=None)
        kind = "first" if first and not top_wish and len(photos) < 3 * usual_photos else (
            "birthday" if top_wish == "birthday" and not news and len(wishes) == 1 else "news" if (top_wish or news) else "day")
        if kind == "day" and not photos:  # only a burst of texts: its conversation is the moment, if one stands out
            return None

    # The feeling, by rules: each sign adds to one, the strongest wins (FEELINGS' order breaks a tie). strongest: each
    # feeling's biggest sign, and whether that was the words in the day's texts.
    f, strongest = collections.Counter(), {}

    def add(feeling, n, words=False):
        f[feeling] += n
        if n >= strongest.get(feeling, (0, False))[0]:
            strongest[feeling] = (n, words)

    days_n = trip["days"] if trip else len(ds)
    long = f"{days_n} day{'' if days_n == 1 else 's'}"
    if trip:
        add("joy", 2)
    for cls, who in wishes.items():
        add(WISHES[cls][1], 3 + 0.5 * min(len(who) - WISHED, 8))
    if len(photos) >= 5 and nature / len(photos) >= 0.45 and msgs <= 1.5 * usual_msgs * len(ds):
        add("calm", 3 + 4 * (nature / len(photos) - 0.45))
    for counter, feeling, need, n in ((celebrate, "joy", 3, 2.5), (love, "love", 2, 4), (worry, "nerves", 2, 3), (sad, "sadness", 2, 3)):
        if sum(counter.values()) >= max(need, 0.03 * len(photos)):  # a few of the photos, not three in a thousand
            add(feeling, n)
    if first:
        add("love", 4)
    for _, text in news:
        add("sadness" if "passed away" in NEWS.search(text).group(0).lower() else "joy", 3)
    for k, n in feel.items():
        if n >= 3 and n / max(1, msgs) >= 0.03:  # a few texts, and enough of the day's, not a word in passing
            add(k, min(3.0, 0.5 * n), words=True)
    if not f:
        add("joy", 1)
    feeling = max(FEELINGS, key=lambda k: (f[k], -FEELINGS.index(k)))

    # Who was there: the people in its photos, then those you texted most.
    people_ = {}
    for name, n in faces.most_common():
        k, nm = known.get(key(name), (None, name))
        e = people_.setdefault(k or key(name), {"name": short_name(nm), "key": k, "photos": 0, "messages": 0})
        e["photos"] += n
    for (k, name), n in texted.most_common(8):
        if key(name) in mine:
            continue
        e = people_.setdefault(k, {"name": short_name(name), "key": k, "photos": 0, "messages": 0})
        e["messages"] += n
    who = sorted(people_.values(), key=lambda e: (-e["photos"], -e["messages"]))[:8]
    firsts_of = lambda es: [e["name"].split()[0] for e in es]  # noqa: E731

    place = trip["places"][0] if trip and trip["places"] else (places_.most_common(1)[0][0] if places_ else None)
    country = trip["countries"][0] if trip and trip["countries"] else (countries.most_common(1)[0][0] if countries else None)
    spot = spots.most_common(1)[0][0] if spots else None

    # Its title and line, by rules (a line in your own words when you wrote your news).
    with_ = [e for e in who if e["photos"]][:2]
    with_text = f" with {and_list(firsts_of(with_))}" if with_ else ""
    top_wish = max(wishes, key=lambda c: len(wishes[c]), default=None)
    if kind == "trip":
        title = trip_title(trip["places"], trip["countries"])
        line = f"{long} in {and_list(trip['places'][:2]) or title}{with_text}"
    elif kind == "first":
        title = f"First text with {short_name(first[0]['name'])}"
        line = f"The first of {first[0]['messages']:,} texts with {short_name(first[0]['name'].split()[0])}"
    elif kind in ("news", "birthday"):
        title = named[0] if named else (WISHES[top_wish][3] if top_wish else "Big news")
        line = f"“{clip_text(news[0][1], 90)}”" if news else f"{len(wishes[top_wish])} people {WISHES[top_wish][2]}"
    else:
        title = named[0] if named else (spot or place or datetime(best.year, best.month, best.day).strftime("A day in %B"))
        line = f"{len(photos):,} photos" + (f" at {spot}" if spot and spot != title else f" in {place}" if place and place != title else "") + with_text

    # Why it stands out, in plain words.
    reasons = []
    if trip:
        reasons.append(f"{long} away" + (f", {trip['farthest_km']:,} km from home" if trip.get("farthest_km", 0) >= 300 else ""))
    if photos:
        reasons.append(f"{len(photos):,} {'photo' if len(photos) == 1 else 'photos'}" + (f", {fav} of them favorites" if fav > 1 else ", one a favorite" if fav else ""))
    if memories:
        reasons.append("A Memory in Photos")
    for cls, w in sorted(wishes.items(), key=lambda kv: -len(kv[1])):
        reasons.append(f"{len(w)} people {WISHES[cls][2]}")
    if msgs >= 3 * usual_msgs * len(ds):
        reasons.append(f"{msgs:,} texts")
    if first:
        reasons.append(f"The first of {first[0]['messages']:,} texts with {short_name(first[0]['name'])}")

    # Its texts: your news, then what several people wrote, then anything with a feeling in it, yours first; then the
    # day's others. Each with whether it's yours, the sender's key in Your People (for their picture), its time there
    # and which conversation (a short id), so the page can draw them as Messages does. The AI reads them all.
    texts, seen = [], set()
    about = {r: a for d in have for r, a in d["about"].items()}

    def say(rowid, frm, text):
        if rowid not in seen and text.casefold() not in seen and len(texts) < CORE_TEXTS:  # each text once, said once
            seen.update((rowid, text.casefold()))
            me, k, at, chat = about.get(rowid, (frm == "You", None, None, None))
            texts.append({"from": frm, "text": clip_text(text), "rowid": rowid, "me": me, "key": k, "at": at, "chat": chat})
    for rowid, text in news:
        say(rowid, "You", text)
    for cls in sorted(wishes, key=lambda c: -len(wishes[c])):
        for rowid, name, text in list(wishes[cls].values())[:3]:
            say(rowid, short_name(name or "Someone"), text)
    said = [x for d in have for x in d["said"]]
    # The feeling's own words when words (or a feeling a trip doesn't bring) made it; then texts about where you were.
    own = feeling not in ("joy", "love") or strongest[feeling][1]
    for rowid, frm, text, tags in sorted(said, key=lambda x: (not (own and feeling in x[3]), "place" not in x[3], len(x[2]) < 8, x[1] != "You")):
        say(rowid, frm, text)
    for rowid, frm, text, _ in [x for d in have for x in d["plain"]]:
        say(rowid, frm, text)

    # Its photos: the cover is the favorite looked at most (one this Mac has a picture of), then a spread of the rest.
    ids = [r for r, _, _ in photos]
    order = [r for r, _, _ in sorted(photos, key=lambda p: (-p[1], -p[2]))] if fav or any(p[2] for p in photos) else middle_out(ids)
    cover = viewable(con, order[:12]) if ids else None
    sample = [cover] + [r for r in spread(ids, 13) if r != cover] if cover else spread(ids, 12)
    start, end = (trip["start"], trip["end"]) if trip else (ds[0].isoformat(), ds[-1].isoformat())
    return {
        "id": start, "kind": kind, "start": start, "end": end, "days": days_n, "title": title, "line": line, "feeling": feeling,
        "score": round(score, 2), "cover": cover, "sample": sample[:12], "photos": len(photos),
        "favorites": fav, "messages": msgs, "place": place, "country": country, "people": who, "why": reasons[:5], "texts": texts,
        "scenes": [s for s, _ in scenes.most_common(8) if s not in ("People", "Clothing", "Outdoor", "Sky")][:6],
        "photos_title": named[0] if named else None, "trip": trip["id"] if trip else None, "wished": len(wishes.get(top_wish, {})) if top_wish else 0,
    }


# ---------------------------------------------------------------- your year

# What you did, by kind, for your busiest day; kinds this file doesn't know still count toward it.
YEAR_KINDS = {"message": "messages", "photo": "photos", "video": "videos", "email": "emails", "search": "searches",
              "visit": "pages visited", "commit": "commits", "note": "notes", "document": "documents", "post": "posts",
              "call": "calls", "voice_memo": "voice memos", "ai_turn": "AI prompts", "event": "events", "transaction": "payments",
              "media": "videos watched", "song": "songs played"}
# For the year in numbers: the kinds counted from the year's records. The rest come from the page that shows them,
# counted the way it counts (each search once, every video service, songs past a skip), so the numbers agree.
YEAR_OWN = ("message", "photo", "video", "email", "call", "voice_memo", "event", "transaction")
BUSY_SKIP = ("visit", "media", "song", "event", "transaction", "activity")
# What you made (made's kinds) and its numbers' names: their months come from made's days, as the numbers do.
MADE_LABELS = {"code": "commits", "writing": "notes and documents", "posts": "posts", "ai": "AI conversations"}
MADE_KINDS = ("commit", "note", "document", "post", "ai_turn")
YEAR_FACES = 24  # the people Your Year draws, those you talked to most that year
NOT_YOURS = ("health_sample", "health_day", "sleep", "app_usage", "app_usage_day", "interaction", "contact", "record", "app",
             "profile", "inference", "follow", "invitation", "ad", "advertiser", "off_platform")  # the last: what They Know has


def middle_out(ids):
    """A list from its middle outwards: the photo nearest the middle of a day first."""
    mid = len(ids) // 2
    return [ids[i] for i in sorted(range(len(ids)), key=lambda i: abs(i - mid))]


def viewable(con, rowids):
    """The first of these records this Mac has a picture of, for a thumbnail; or None."""
    for rowid in rowids:
        r = con.execute("select source, id, meta from records where rowid = ?", (rowid,)).fetchone()
        if r and preview_file(r[0], r[1], meta_of(r[2]).get("files")):
            return rowid
    return None


# A year's best photos, for Your Year's tile: real ones, not papers and screens, those you kept closest first.
SHOTS = 24  # in all, spread over the year's months
SHOTS_A_MONTH = 6  # at most (a year just begun)
NOT_A_SHOT = {"Screenshot", "Screenshots", "Receipts", "Illustrations", "Documents", "Handwriting", "Animated", "QR Codes",  # Photos' kinds
              "Document", "Printed Page", "Receipt", "Chart", "Diagram", "Screen", "Computer Monitor", "Computer Program", "Whiteboard", "Ticket",  # its scenes
              "Menu", "Barcode", "Qr Code", "Newspaper", "Paper", "Nutrition Facts Label", "Map", "Cartoon", "Video Game", "Id Card", "Credit Card"}
PLAIN_SHOT = {"Appliance", "Bathroom", "Toilet", "Cord", "Container", "Carton", "Cardboard Box", "Consumer Electronics", "Computer", "Gadget", "Machine",
              "Luggage", "Television", "Trash Can", "Interior Shop", "Tire", "Parking Lot", "Advertising", "Door", "Hospital", "Ceiling", "Interior Room", "Bedroom",
              "Bed", "Bedding", "Pillow", "Lamp", "Furniture", "Mirror", "Nightclub", "Bathtub", "Bath", "Swimsuit", "Bodybuilding", "Sunbathing"}
FINE_SHOT = {"Sunset", "Sunrise", "Beach", "Ocean", "Sea", "Coast", "Shore", "Lake", "River", "Waterfall", "Mountain", "Mountain Range", "Canyon", "Cliff",
             "Desert", "Forest", "Snow", "Skyline", "Cityscape", "Skyscraper", "Bridge", "Flower", "Blossom", "Cherry Blossom", "Garden", "Fireworks",
             "Concert", "Performance", "Celebration", "Birthday Cake", "Wedding", "Graduation", "Temple", "Shrine", "Boat", "Dog", "Cat", "Aurora", "Night Sky"}


def shot_of(rowid, at, text, m):
    """A photo as one of a year's best: how much it was kept close (a favorite, people you know, looked at, sent on) and
    what it shows; None for a video, or a picture of a paper or a screen."""
    if m.get("type") == "video" or m.get("screenshot"):
        return None
    lines = str(text or "").splitlines()
    named = lambda head: [x.strip() for ln in lines if ln.startswith(head) for x in ln[len(head):].split(",") if x.strip()]  # noqa: E731
    kinds = re.search(r"\((.+)\)", lines[0]) if lines else None
    scenes = named("Scenes: ")
    if NOT_A_SHOT & {*scenes, *(x.strip() for x in (kinds.group(1).split(",") if kinds else ()))}:
        return None
    who, place = named("People: "), named("Place: ")
    score = (4 * (m.get("favorite") is True) + (1.5 + 0.5 * min(len(who), 3) if who else 0) + min(2.0, 0.5 * math.log2(1 + num(m.get("views"))))
             + min(1.5, num(m.get("shares"))) + bool(m.get("edited"))
             + 3 * ("Outdoor" in scenes) + 2 * bool(FINE_SHOT & set(scenes)) - 3 * bool(PLAIN_SHOT & set(scenes))
             - 2 * any(ln.startswith("Text in image: ") for ln in lines)
             - 4 * (not m.get("camera") and m.get("lat") is None))  # saved from somewhere, most likely: not one you took
    return {"rowid": rowid, "at": at, "score": score, "like": [*who[:2], *place[:1], *scenes[:1]],
            "file": next(iter(m.get("files") or []), None)}


def year_shots(con, shots):
    """{month: rowids} of a year's best photos: a few a month, on different days, and not all of one place or person;
    each one this Mac has a picture of."""
    months = collections.defaultdict(list)
    for s in shots:
        months[s["at"].month].append(s)
    each = min(SHOTS_A_MONTH, max(2, -(-SHOTS // len(months)))) if months else 0
    seen, files, out = collections.Counter(), set(), {}
    for mo, left in sorted(months.items()):
        busy = collections.Counter(s["at"].date() for s in left)
        for s in left:
            s["score"] += 0.4 * math.log2(busy[s["at"].date()])  # a day of many photos: a day out
        got = []
        while len(got) < each:
            left.sort(key=lambda s: (s["score"] - 0.8 * sum(min(3, seen[x]) for x in s["like"]) - 8 * (s["file"] in files), -s["rowid"]), reverse=True)
            i = next((i for i, s in enumerate(left) if viewable(con, [s["rowid"]])), None)
            if i is None:
                break
            s = left[i]
            got.append(s)
            seen.update(s["like"])
            files.update([s["file"]] if s["file"] else [])
            left = [x for x in left[i + 1:] if x["at"].date() != s["at"].date()]  # the ones before it have no picture here
        if got:
            out[mo] = got
    return out


DID = f"kind not in ({','.join(repr(k) for k in NOT_YOURS)}) and source != 'shared_photos'"
DATED_KINDS = ("photo", "video", "event")
DATED = f"case when kind in {DATED_KINDS} then meta end"  # the meta when_done needs


def when_done(kind, ts, meta):
    """When something was, by where it was: a photo in its own zone, a whole day on its date. meta: DATED's."""
    m = meta_of(meta) if meta else {}
    return parse(str(ts)[:10]) if kind == "event" and whole_day(ts, m) else parse(ts, m.get("timezone"))


def years_present(con):
    """Years with something of what you did in them (twenty records or more), newest first."""
    n = collections.Counter({int(y): c for y, c in con.execute(f"select substr(ts, 1, 4), count(*) from records where {SANE_TS} and {DID} group by 1") if y.isdigit()})
    for y in {x for y in n for x in (y - 1, y)}:  # around midnight on New Year's Eve, the year it was where you were
        for kind, ts, meta in con.execute(f"select kind, ts, {DATED} from records where {SANE_TS} and {DID} and ts >= ? and ts < ?",
                                          (f"{y:04d}-12-31", f"{y + 1:04d}-01-02")).fetchall():
            t = when_done(kind, ts, meta)
            if t:
                n[int(ts[:4])] -= 1
                n[t.year] += 1
    return [str(y) for y in sorted(n, reverse=True) if n[y] >= 20 and y <= today().year]


def year(y):
    con = connect()
    with Progress(8) as pg:
        pg.step(0)
        P = cached("people", people)
        pg.step(1)
        PL = cached("places", places)
        pg.step(2)
        J = cached("journeys", journeys)
        pg.step(3)
        R = cached("rhythms", rhythms)
        pg.step(4)
        F = cached("firsts", firsts)
        pg.step(5)
        M = cached("made", made)
        pg.step(6)
        media = {k: cached(k, fn) for k, fn in (("listening", listening), ("watching", watching), ("curiosity", curiosity))}
        pg.step(7)
        return _year(con, y, P, PL, J, R, F, M, media, pg)


def _year(con, y, P, PL, J, R, F, M, media, pg):
    now = today()
    pg.tick(0)
    counts, apps, day_counts, day_kinds = collections.Counter(), collections.Counter(), collections.Counter(), collections.defaultdict(collections.Counter)
    sent = received = 0
    photos_by_day = collections.defaultdict(list)
    shots = []
    # For Your Year's widgets: each number's months (a shape to draw; the totals come from where each is counted), your
    # messages and theirs by month, and messages by day.
    by_month = collections.defaultdict(lambda: [0] * 12)
    msg_months = [[0, 0] for _ in range(12)]
    msg_days = collections.Counter()
    for i, (rowid, source, kind, ts, is_me, meta, text) in enumerate(con.execute(
            f"select rowid, source, kind, ts, is_me, {DATED}, case when kind = 'photo' then text end from records where ts >= ? and ts < ? and {DID}", utc_around(date(int(y), 1, 1), date(int(y), 12, 31)))):
        pg.tick(i)
        t = when_done(kind, ts, meta)
        if not t or t.year != int(y):
            continue
        if kind == "media" and source in ("spotify", "app_usage"):
            kind = "song"  # a song played, not a video watched
        counts[kind] += 1
        mine = str(is_me) == "1"
        if kind in YEAR_KINDS and kind not in MADE_KINDS:
            by_month[YEAR_KINDS[kind]][t.month - 1] += 1
        if kind == "message":
            apps[app_label(source, con)] += 1
            sent += mine
            received += not mine
            msg_months[t.month - 1][0 if mine else 1] += 1
            msg_days[t.date().isoformat()] += 1
        if (kind == "email" and not mine) or kind in BUSY_SKIP:
            continue  # mail that came to you, pages loading and calendar entries aren't things you did that day
        d = t.date().isoformat()
        day_counts[d] += 1
        day_kinds[d][kind] += 1
        if kind in ("photo", "video"):
            photos_by_day[d].append(rowid)
            shot = shot_of(rowid, t, text, meta_of(meta)) if kind == "photo" else None
            if shot:
                shots.append(shot)
    # The year's best photos, and twelve, one a month: its best; with none, from the month's most photographed day, the
    # photo nearest the middle of it that this Mac has a picture of (a video's, or one only in iCloud, may not have one).
    best_shots = year_shots(con, shots)
    months = []
    for mo in range(1, 13):
        ds = sorted((d for d in photos_by_day if d[5:7] == f"{mo:02d}"), key=lambda x: -len(photos_by_day[x]))
        if ds:
            pick = best_shots[mo][0]["rowid"] if mo in best_shots else viewable(con, [r for d in ds[:3] for r in middle_out(photos_by_day[d])][:10])
            if pick:
                months.append({"month": f"{y}-{mo:02d}", "rowid": pick, "count": sum(len(photos_by_day[x]) for x in ds)})
    busiest = max(day_counts.items(), key=lambda kv: kv[1]) if day_counts else None
    # People: your closest this year, how many you talked to, and who was new.
    in_year = [p for p in P["people"] if p["years"].get(y)]
    new = sorted((p for p in in_year if p.get("first") and p["first"]["ts"][:4] == y), key=lambda p: -p["years"][y])
    trips = [t for t in PL["trips"] if t["start"][:4] == y]
    jy = J["by_year"].get(y, {"km": 0, "flights": 0, "legs": 0, "countries": []})
    new_countries = [i for i in F["items"] if i["kind"] == "country" and i["ts"][:4] == y]
    firsts_y = [i for i in F["items"] if i["ts"][:4] == y]
    order = {"country": 0, "project": 1, "place": 2, "person": 3, "app": 4, "milestone": 5}
    highlights = sorted(firsts_y, key=lambda i: (order.get(i["kind"], 9), i["ts"]))[:8]
    made_days = sorted(d for d, c in M["days"].items() if d[:4] == y and any(n for k, n in c.items() if k != "photos"))
    best, run, prev = (0, None, None), 0, None
    for d in made_days:
        cur = date.fromisoformat(d)
        run = run + 1 if prev and (cur - prev).days == 1 else 1
        if run > best[0]:
            best = (run, (cur - timedelta(days=run - 1)).isoformat(), d)
        prev = cur
    msgs = R["kinds"].get("messages")
    hours = msgs["years"].get(y) if msgs else None
    steps = [(ts[:10], steps_of(m)) for ts, m in con.execute(
        "select ts, meta from records where kind = 'health_day' and ts like ?", (f"{y}-%",)) if day_of(ts)]
    steps = [(d, s) for d, s in steps if s]
    best_steps = max(steps, key=lambda x: x[1]) if steps else None
    made_y = M["totals"].get(y, {})
    made_by_day = {}
    for d, c in M["days"].items():
        if d[:4] != y:
            continue
        for k, n in c.items():
            if k in MADE_LABELS and n:
                by_month[MADE_LABELS[k]][int(d[5:7]) - 1] += n
        made_by_day[d] = sum(n for k, n in c.items() if k != "photos")
    circle = sorted(in_year, key=lambda p: -p["years"][y])[:YEAR_FACES]
    new_months = [0] * 12
    for p in new:
        new_months[int(p["first"]["ts"][5:7]) - 1] += 1
    heard = media["listening"]["years"].get(y) or {}
    browsing = R["kinds"].get("browsing")
    numbers = collections.Counter({YEAR_KINDS[k]: n for k, n in counts.items() if k in YEAR_OWN})
    numbers.update({"searches": media["curiosity"]["years"].get(y, {}).get("count", 0),
                    "videos watched": media["watching"]["years"].get(y, {}).get("count", 0),
                    "songs played": media["listening"]["years"].get(y, {}).get("plays", 0),
                    "pages visited": sum(browsing["years"].get(y, [])) if browsing else 0,
                    "commits": made_y.get("code", 0), "notes and documents": made_y.get("writing", 0), "posts": made_y.get("posts", 0),
                    "AI conversations": made_y.get("ai", 0)})
    return {
        "year": y, "years": years_present(con), "so_far": int(y) == now.year, "through": now.isoformat() if int(y) == now.year else None,
        "counts": {k: n for k, n in numbers.most_common() if n},
        "months": {k: v for k, v in by_month.items() if any(v)},
        "days": {"made": {d: n for d, n in sorted(made_by_day.items()) if n}, "steps": {d: round(s) for d, s in sorted(steps)},
                 "messages": dict(sorted(msg_days.items()))},
        "messages": {"sent": sent, "received": received, "apps": [{"app": a, "messages": n} for a, n in apps.most_common(6)], "months": msg_months},
        "people": {"count": len(in_year), "top": [{"key": p["key"], "name": p["name"], "messages": p["messages"]} for p in P["circle"].get(y, [])[:5]],
                   "new": len(new), "new_top": [{"key": p["key"], "name": p["name"], "messages": p["years"][y]} for p in new[:6]],
                   "circle": [{"key": p["key"], "name": p["name"], "messages": p["years"][y], "new": p in new} for p in circle], "new_months": new_months},
        "timeline": [{"id": t["id"], "start": t["start"], "end": t["end"], "days": t["days"], "places": t["places"][:1], "countries": t["countries"]}
                     for t in sorted(trips, key=lambda t: t["start"])],
        "listening": {"minutes": heard.get("minutes", 0), "artists": heard.get("artists", 0),
                      "artist": (heard.get("top_artists") or [None])[0], "track": (heard.get("top_tracks") or [None])[0]} if heard.get("plays") else None,
        "trips": [{"id": t["id"], "start": t["start"], "end": t["end"], "days": t["days"], "places": t["places"][:2], "countries": t["countries"],
                   "sample": t["sample"][:1]} for t in sorted(trips, key=lambda t: -t["days"])[:6]],
        "trip_count": len(trips),
        "travel": {"km": jy["km"], "flights": jy["flights"], "countries": jy["countries"], "new_countries": [i["what"] for i in new_countries],
                   "legs": [leg for leg in J["legs"] if leg["arrived"][:4] == y][:80]},
        "photos": {"count": counts["photo"] + counts["video"], "months": months,
                   "best": [s["rowid"] for mo in sorted(best_shots) for s in sorted(best_shots[mo], key=lambda s: s["at"])]},
        "made": {"days": len(made_days), "totals": {k: n for k, n in M["totals"].get(y, {}).items() if k != "photos"},
                 "streak": {"days": best[0], "start": best[1], "end": best[2]}},
        "rhythm": {"peak_hour": max(range(24), key=lambda h: hours[h]) if hours and any(hours) else None,
                   "bedtime": msgs["bedtime"].get(y) if msgs else None, "hours": list(hours) if hours and any(hours) else None},
        "steps": {"total": round(sum(s for _, s in steps)), "days": len(steps), "average": round(sum(s for _, s in steps) / len(steps)),
                  "best": {"date": best_steps[0], "steps": round(best_steps[1])}} if steps else None,
        "firsts": {"count": len(firsts_y), "highlights": highlights},
        "busiest": {"date": busiest[0], "count": busiest[1], "kinds": {YEAR_KINDS[k]: n for k, n in day_kinds[busiest[0]].most_common() if k in YEAR_KINDS},
                    "photo": viewable(con, middle_out(photos_by_day.get(busiest[0], []))[:10])} if busiest else None,
    }


# ---------------------------------------------------------------- a conversation

def thread(rowid, direction=None, at=None, edge=None, limit=60):
    """The conversation around a message, both sides, as a chat app shows it: every message and reaction in its
    thread that local day (or the 300 nearest, on a very long day), plus a dozen before and after so it doesn't
    start mid-sentence. With direction "before"/"after" and the edge message's time and rowid, the next `limit` that
    way (many messages can have one time: some apps keep only the minute)."""
    con = connect()
    if not re.fullmatch(r"\d+", str(rowid)) or (direction and not re.fullmatch(r"\d+", str(edge))):
        return {"error": "not a message in a conversation"}
    r = con.execute("select rowid, source, kind, thread, thread_name, participants, ts, meta from records where rowid = ?",
                    (int(rowid),)).fetchone()
    if not r or r[2] not in ("message", "reaction") or not r[3]:
        return {"error": "not a message in a conversation"}
    _, source, _, th, thread_name, participants, ts, meta = r
    cols = "rowid, ts, is_me, author, kind, text, meta"
    base = f"select {cols} from records where source = ? and thread = ? and kind in ('message', 'reaction') and ts is not null"

    def take(where, args, order, n):
        rows = con.execute(f"{base} and {where} order by ts {order}, rowid {order} limit {int(n)}", (source, th, *args)).fetchall()
        return rows if order == "asc" else rows[::-1]

    here = (ts, int(rowid))
    if direction:
        edge = (at, int(edge))
        rows = take("(ts, rowid) < (?, ?)", edge, "desc", limit) if direction == "before" else take("(ts, rowid) > (?, ?)", edge, "asc", limit)
    elif not parse(ts):
        # A message with no time that can be right: the ones kept either side of it, and it.
        rows = take("(ts, rowid) < (?, ?)", here, "desc", 30) + take("(ts, rowid) >= (?, ?)", here, "asc", 30)
        if not any(x[0] == int(rowid) for x in rows):
            rows += con.execute(f"select {cols} from records where rowid = ?", (int(rowid),)).fetchall()
    else:
        d = local_date(ts)
        day = [x[:2] for x in con.execute(f"select ts, rowid from ({base} and ts >= ? and ts < ?)", (source, th, *utc_around(d, d))) if local_date(x[0]) == d] or [here]
        lo, hi = min(day), max(day)
        if len(day) > 300:  # a very long day: the 300 around this message
            rows = take("(ts, rowid) < (?, ?)", here, "desc", 150) + take("(ts, rowid) >= (?, ?)", here, "asc", 150)
        else:
            rows = take("(ts, rowid) < (?, ?)", lo, "desc", 12) + take("(ts, rowid) between (?, ?) and (?, ?)", (*lo, *hi), "asc", 300) + take("(ts, rowid) > (?, ?)", hi, "asc", 12)
    out = _messages(rows)
    first, last = ((r[1], r[0]) for r in (rows[0], rows[-1])) if rows else (here, here)
    more = lambda op, x: con.execute(f"select 1 from records where source = ? and thread = ? and kind in ('message', 'reaction') "
                                     f"and (ts, rowid) {op} (?, ?) limit 1", (source, th, *x)).fetchone() is not None
    page = {} if direction else {"explore": explore_page(con, source, th, thread_name, participants, meta, rows)}
    return {"rowid": int(rowid), **_who(con, source, th, thread_name, participants, meta), "messages": out,
            "more_before": more("<", first), "more_after": more(">", last), **page}


def explore_page(con, source, th, thread_name, participants, meta, rows):
    """The page Explore has for a conversation, by the rules those pages are built with: the person's in Your People,
    for a one-on-one; the chat's in Group Chats, for a group. {"page", "key", "name"}, or None when it has neither.
    rows: the conversation's messages around the one opened (thread's), to tell it has one with a time that can be right."""
    mine = me_names()
    if not any(r[4] == "message" and parse(r[1]) for r in rows):
        return None  # neither page counts a message with no time that can be right
    who = chat_partner(source, thread_name, participants, meta_of(meta) if source in ("imessage", "discord") else {}, mine)
    if who:
        if source not in CHATS or not key(who) or key(who) in mine:
            return None
        # The person as Your People has them: who this conversation's name is (identities), under the key they're kept by.
        k = identities(con, mine)(source, th, who, person_meta(meta))
        return {"page": "person", "key": k, "name": person_meta(meta).get("person_name") or who} if k else None
    is_me = lambda a: key(a) in mine or key(a) in ("me", "you")
    t = {"n": 0, "mine": 0, "others": set(), "parts": None, "flag": False, "name": None}
    by = collections.Counter()
    for name, author, me, parts, m in con.execute(f"select thread_name, author, is_me, participants, meta from records "
                                                  f"where {GROUP_ROWS} and source = ? and thread = ?", (source, th)):
        tally(t, name, author, me, parts, m, is_me)
        if author and str(me) != "1" and not is_me(author):
            by[" ".join(author.split())] += 1
    if not is_group(t):
        return None
    members = [m for m, _ in by.most_common()] + sorted((t["parts"] or set()) - set(by))
    return {"page": "group", "key": group_key(source, th), "name": group_title(t["name"], members)}


ATTACHED = re.compile(r"\s*\[attachment: ([^\]]*)\]")


def _messages(rows):
    """Rows of (rowid, ts, is_me, author, kind, text, meta) as a chat app shows them: what came with it (a picture on
    this Mac is drawn, anything else named), whether it was edited (and what it said before, where that's kept) or
    unsent, and the reactions an app keeps on the message itself (Instagram's and Messenger's; Messages keeps each
    as a message of its own, kind "reaction")."""
    mine = me_names()
    out = []
    for rid, ts_, is_me, author, kind, text, m in rows:
        mt = meta_of(m)
        files = [f for f in (mt.get("files") or []) if isinstance(f, str)]
        body = ATTACHED.sub("", text or "").strip()
        drawn = next((Path(f).name for f in files if Path(f).suffix.lower() in IMAGE_EXT), None)
        # Named in the text (Messages: "[attachment: IMG_1.heic (image/heic)]"), or a file kept with it.
        named = [re.sub(r"\s+\([\w.+-]+/[\w.+-]+\)$", "", n).strip() for n in ATTACHED.findall(text or "")] + [Path(f).name for f in files]
        attachments = list(dict.fromkeys(n for n in named if n and n != drawn and n not in body))
        edits = mt.get("edits") if isinstance(mt.get("edits"), list) else []
        reactions = [{"who": "You" if key(x.get("who")) in mine else x.get("who"), "reaction": x["reaction"]}
                     for x in (mt.get("reactions") if isinstance(mt.get("reactions"), list) else [])
                     if isinstance(x, dict) and isinstance(x.get("reaction"), str)]
        lt = parse(ts_)
        out.append({"rowid": rid, "ts": lt.isoformat() if lt else None, "at": ts_, "me": str(is_me) == "1", "author": author,
                    "kind": kind, "text": body, "files": len(files), "image": drawn is not None, "attachments": attachments,
                    "edited": bool(mt.get("edited") or edits), "before": [e["text"] for e in edits if isinstance(e, dict) and isinstance(e.get("text"), str)],
                    "unsent": bool(mt.get("unsent")), "reactions": reactions})
    return out


def _who(con, source, th, thread_name, participants, meta):
    """Which app a conversation is in, who it's with (no one name for a group), and whether only your side is kept."""
    m = meta_of(meta) if source in ("imessage", "discord") else {}
    who = chat_partner(source, thread_name, participants, m, me_names())
    others = con.execute("select 1 from records where source = ? and thread = ? and kind = 'message' and is_me != '1' limit 1",
                         (source, th)).fetchone()
    return {"app": app_label(source, con), "name": who or thread_name or "A conversation", "group": who is None,
            "one_sided": source in ONE_SIDED or others is None}


SNIPPET = 16  # most messages one snippet shows


def embed(kind, spec):
    """What an Ask answer shows rather than cites. "chat" with "ROWID": that message with two before it and three
    after, in its conversation; with "FROM-TO": those two messages and every one between them (the first SNIPPET).
    "photos" with "ROWID,ROWID": each photo (or message with an image) and where and when it was taken, with its
    thumbnail. And the rest (map, day, trend, person, email, songs, trip, agenda, they-know): below, embed_*. Read
    from corpus.db on this Mac; nothing here goes to the model."""
    con = connect()
    if kind == "chat":
        ids = [int(x) for x in re.findall(r"\d+", spec)][:2]
        if not ids:
            return {"error": "no message"}
        q = "select rowid, source, kind, thread, thread_name, participants, ts, meta from records where rowid = ?"
        ends = [con.execute(q, (i,)).fetchone() for i in ids]
        if any(not r or r[2] not in ("message", "reaction") or not r[3] or not r[6] for r in ends):
            return {"error": "not a message in a conversation"}
        if len(ends) == 2 and (ends[0][1], ends[0][3]) != (ends[1][1], ends[1][3]):
            return {"error": "those messages are in different conversations"}
        _, source, _, th, thread_name, participants, ts, meta = ends[0]
        base = ("select rowid, ts, is_me, author, kind, text, meta from records where source = ? and thread = ? "
                "and kind in ('message', 'reaction') and ts is not null")
        if len(ends) == 2:
            lo, hi = sorted([ends[0][6], ends[1][6]])
            rows = con.execute(f"{base} and ts >= ? and ts <= ? order by ts, rowid limit {SNIPPET}", (source, th, lo, hi)).fetchall()
            anchors = ids
        else:
            before = con.execute(f"{base} and (ts < ? or (ts = ? and rowid < ?)) order by ts desc, rowid desc limit 2",
                                 (source, th, ts, ts, ids[0])).fetchall()[::-1]
            after = con.execute(f"{base} and (ts > ? or (ts = ? and rowid >= ?)) order by ts, rowid limit 4",
                                (source, th, ts, ts, ids[0])).fetchall()
            rows, anchors = before + after, ids
        out = _messages(rows)
        pics = thumbs([m["rowid"] for m in out if m["image"]], 360)
        for m in out:
            if str(m["rowid"]) in pics:
                m["thumb"] = pics[str(m["rowid"])]
        return {"kind": "chat", "rowid": ids[0], **_who(con, source, th, thread_name, participants, meta), "messages": out, "anchors": anchors}
    if kind in ("photos", "photo"):
        ids = list(dict.fromkeys(int(x) for x in re.findall(r"\d+", spec)))[:6]
        pics = thumbs(ids, 480)
        out = []
        for rowid in ids:
            r = con.execute("select ts, text, meta from records where rowid = ?", (rowid,)).fetchone()
            if not r or str(rowid) not in pics:
                continue
            mt = meta_of(r[2])
            t = parse(r[0], mt.get("timezone") or mt.get("tz"))
            place = next((ln.split(":", 1)[1].strip() for ln in (r[1] or "").splitlines() if ln.startswith("Place:")), None)
            out.append({"rowid": rowid, "ts": t.isoformat(timespec="seconds") if t else None, "place": place, "thumb": pics[str(rowid)]})
        return {"kind": "photos", "photos": out} if out else {"error": "no photos to show"}
    kind = EMBED_ALIAS.get(kind, kind)
    if kind in EMBEDS:
        return EMBEDS[kind](con, spec)
    return {"error": f"can't show {kind}"}


# ---------------------------------------------------------------- what else an Ask answer shows
# Each one named by rowids, a date or a name the answer writes (shared/markdown.ts parses it), and read here: a map, a
# day, a chart over time, a person, an email, songs, a trip, a calendar, what a company decided about you.

DATE = r"\d{4}-\d\d-\d\d"
MAX_MAP = 200  # records one map shows
MAX_SONGS = 10
MAX_EVENTS = 12  # events named one by one
AGENDA_DAYS, AGENDA_MOST = 14, 40  # a calendar's days, and the events it lists
DAY_EVENTS = 80  # events one day lists


def _ids(spec, most):
    return list(dict.fromkeys(int(x) for x in re.findall(r"\d+", spec or "")))[:most]


def _dates(spec, most=366, ahead=False):
    """'2024-03-01', or '2024-03-01..2024-03-05' -> (first, last), at most `most` days; None when it isn't one (or is
    after today, unless it may be: a calendar's plans)."""
    m = re.fullmatch(rf"\s*({DATE})\s*(?:(?:\.\.|to)\s*({DATE})\s*)?", spec or "")
    if not m:
        return None
    try:
        a = date.fromisoformat(m.group(1))
        b = date.fromisoformat(m.group(2) or m.group(1))
    except ValueError:
        return None
    a, b = min(a, b), max(a, b)
    if a.year < FIRST_YEAR or (a > LATEST.date() and not ahead) or a.year > LATEST.year + 10:
        return None
    return a, min(b, a + timedelta(days=most - 1))


def _iso(t):
    return t.isoformat(timespec="seconds") if t else None


def _map_points(pts, a=None, b=None):
    """Where you were (located() points) as the map's: pooled into spots about a kilometer across, each with how many
    records and days, its place, and its first record. Between local days a and b, when given."""
    cells = {}
    pts = [p for p in pts if not a or a <= p[0].date() <= b]
    places, countries = collections.Counter(), collections.Counter()
    for t, lat, lon, place, country, rowid in pts:
        c = cells.setdefault((round(lat, 2), round(lon, 2)), {"lat": 0.0, "lon": 0.0, "photos": 0, "places": collections.Counter(),
                                                             "first": t, "last": t, "rowid": rowid, "days": set(), "ids": []})
        c["ids"].append(rowid)
        c["lat"] += lat
        c["lon"] += lon
        c["photos"] += 1
        c["first"], c["last"] = min(c["first"], t), max(c["last"], t)
        c["days"].add(t.date())
        if place:
            c["places"][place] += 1
            places[place] += 1
        if country:
            countries[country] += 1
    points = [{"lat": round(c["lat"] / c["photos"], 4), "lon": round(c["lon"] / c["photos"], 4), "photos": c["photos"],
               "days": len(c["days"]), "place": c["places"].most_common(1)[0][0] if c["places"] else None,
               "first": c["first"].date().isoformat(), "last": c["last"].date().isoformat(), "rowid": c["rowid"],
               "sample": spread(c["ids"], 4)} for c in cells.values()]
    points.sort(key=lambda p: -p["photos"])
    return {"points": points, "records": len(pts), "places": [p for p, _ in places.most_common(4)], "countries": [c for c, _ in countries.most_common(4)],
            "from": min(p[0] for p in pts).date().isoformat() if pts else None, "to": max(p[0] for p in pts).date().isoformat() if pts else None}


def _located_between(con, a, b):
    return located(con, between=utc_around(a, b))


def embed_map(con, spec):
    """"ROWID,ROWID": where those were; "DATE" or "DATE..DATE": everywhere you were those days (a year at most)."""
    span = _dates(spec)
    if span:
        out = _map_points(_located_between(con, *span), *span)
    else:
        ids = _ids(spec, MAX_MAP)
        if not ids:
            return {"error": "no places"}
        rows = con.execute(f"select rowid, ts, text, meta from records where rowid in ({','.join('?' * len(ids))})", ids).fetchall()
        out = _map_points(sorted(filter(None, (located_row(*r) for r in rows)), key=lambda p: p[0]))
    return {"kind": "map", **out} if out["points"] else {"error": "nothing there has a place"}


def embed_day(con, spec):
    """A day as Your Stream has it: what happened, in order, and a few of its photos."""
    span = _dates(spec, 1)
    if not span:
        return {"error": "not a day"}
    d = span[0]
    st = _stream()
    lo = datetime(d.year, d.month, d.day)
    r = st.between(lo, lo + timedelta(days=1), con)
    events = [{k: v for k, v in e.items() if k != "refs"} for e in r["events"]]
    if not events:
        return {"error": "nothing that day"}
    photos = [p for e in events for p in (e.get("photos") or [])]
    pics = pictures(middle_out(photos)[:12], 240)
    cover = list(pics)[:4]
    return {"kind": "day", "date": d.isoformat(), "events": events[:DAY_EVENTS], "more": max(0, len(events) - DAY_EVENTS),
            "records": r["records"], "photos": len(photos), "cover": [{"rowid": k, "thumb": pics[k]} for k in cover]}


# What a chart over time can show, in plain words: [one, many], and whether it's an average a day (or night).
TREND = {"messages": ("message", "messages"), "calls": ("call", "calls"), "photos": ("photo", "photos"), "emails": ("email", "emails"),
         "searches": ("search", "searches"), "songs": ("song played", "songs played"), "videos": ("video", "videos"),
         "visits": ("page visited", "pages visited"), "commits": ("commit", "commits"), "ai": ("message to an AI", "messages to an AI"),
         "steps": ("step a day, on average", "steps a day, on average"), "sleep": ("hour a night, on average", "hours a night, on average")}
TREND_ALIAS = {"texts": "messages", "message": "messages", "chats": "messages", "call": "calls", "photo": "photos", "pictures": "photos",
               "email": "emails", "mail": "emails", "search": "searches", "song": "songs", "music": "songs", "plays": "songs",
               "listening": "songs", "video": "videos", "watching": "videos", "visit": "visits", "browsing": "visits", "pages": "visits",
               "commit": "commits", "code": "commits", "prompts": "ai", "step": "steps", "walking": "steps", "nights": "sleep"}
TREND_LABEL = {"messages": "Messages", "calls": "Calls", "photos": "Photos", "emails": "Emails", "searches": "Searches", "songs": "Songs you played",
               "videos": "Videos you watched", "visits": "Pages you visited", "commits": "Commits", "ai": "Your messages to AIs",
               "steps": "Steps", "sleep": "Sleep"}


def _by_month(con, where, args=()):
    """How many records a local month, counted by the hour in SQL (fast: no row read one by one), then each hour put
    in its month here."""
    out = collections.Counter()
    for hour, n in con.execute(f"select substr(ts, 1, 13), count(*) from records where ({where}) and ts is not null and {SANE_TS} group by 1", args):
        t = parse(f"{hour}:00:00Z") if len(hour or "") == 13 else (parse(hour) if re.fullmatch(DATE, hour or "") else None)
        if t:
            out[t.strftime("%Y-%m")] += n
    return out


def _like(s):
    return "%" + re.sub(r"([%_\\])", r"\\\1", s) + "%"


def find_person(name):
    """Someone in Your People by any name of theirs: exactly, or by a first name only one of them has (or that the
    one you talk to most has, by twice anyone else's messages)."""
    P = cached("people", people)["people"]
    k = key(name)
    if not k:
        return None
    exact = [p for p in P if name == p["key"] or k == key(p["name"]) or k == p["key"] or k in p.get("aliases", [])]
    if exact:
        return max(exact, key=lambda p: p["messages"])
    firsts = sorted((p for p in P if key((p["name"].split() or [""])[0]) == k), key=lambda p: -p["messages"])
    if len(firsts) == 1 or (len(firsts) > 1 and firsts[0]["messages"] > 2 * firsts[1]["messages"]):
        return firsts[0]
    return None


def embed_trend(con, spec):
    """"WHAT", "WHAT:FILTER", either with ":YYYY" or ":YYYY-YYYY" after: a month by month count of something, from
    the whole library (only the chart's numbers are read: no record's text leaves this Mac). FILTER is a person for
    messages and calls, an artist or song for songs, a channel or title for videos, a site for visits, a repository for
    commits, and words to look for in the rest."""
    parts = [p.strip() for p in (spec or "").split(":")]
    what = TREND_ALIAS.get(parts[0].casefold(), parts[0].casefold())
    if what not in TREND:
        return {"error": f"can't chart {parts[0] or 'that'}"}
    rest, years = parts[1:], None
    if rest and (y := re.fullmatch(r"(\d{4})(?:\s*(?:-|–|\.\.|to)\s*(\d{4}))?", rest[-1])):
        years, rest = (min(y.group(1), y.group(2) or y.group(1)), max(y.group(1), y.group(2) or y.group(1))), rest[:-1]
    filt = ":".join(rest).strip() or None
    label = TREND_LABEL[what]
    months, average = collections.Counter(), what in ("steps", "sleep")
    f = (filt or "").casefold()
    if what in ("messages", "calls") and filt:
        p = find_person(filt)
        if not p:
            return {"error": f"no one called {filt}"}
        label = f"{label} with {p['name']}"
        if what == "messages":
            d = cached(f"person-{p['key']}", person, p["key"])
            for m, by_app in d["months"].items():
                months[m] += sum(by_app.values())
        else:
            ident, keys = identities(con, me_names()), {p["key"], *p.get("aliases", [])}
            for ts, thread, thread_name, meta in con.execute("select ts, thread, thread_name, meta from records where source = 'calls'"):
                t = parse(ts)
                if t and ident("calls", thread, thread_name, person_meta(meta)) in keys:
                    months[t.strftime("%Y-%m")] += 1
    elif what == "messages":
        months = _by_month(con, MESSAGES)
    elif what == "calls":
        months = _by_month(con, "source = 'calls' and kind = 'call'")
    elif what == "photos":
        where, args = "kind = 'photo' and source != 'shared_photos'", ()
        if filt:
            where, args, label = where + " and text like ? escape '\\'", (_like(filt),), f"Photos with “{filt}”"
        months = _by_month(con, where, args)
    elif what == "emails":
        where, args = "kind = 'email'", ()
        if filt:
            where += " and (author like ? escape '\\' or title like ? escape '\\' or json_extract(meta, '$.from') like ? escape '\\')"
            args, label = (_like(filt),) * 3, f"Emails from or about “{filt}”"
        months = _by_month(con, where, args)
    elif what in ("commits", "ai"):
        where = "kind = 'commit' and is_me = '1'" if what == "commits" else "kind = 'ai_turn' and is_me = '1'"
        args = ()
        if filt:
            where += " and (thread_name like ? escape '\\' or thread like ? escape '\\' or title like ? escape '\\' or text like ? escape '\\')"
            args, label = (_like(filt),) * 4, f"{label}: “{filt}”"
        months = _by_month(con, where, args)
    elif what == "visits":
        where, args = " or ".join(f"(source = '{s}' and kind = '{k}')" for s, k in VISITS), ()
        if filt:
            where, args, label = f"({where}) and (url like ? escape '\\' or title like ? escape '\\')", (_like(filt),) * 2, f"Visits to “{filt}”"
        months = _by_month(con, where, args)
    elif what == "searches":
        for t, q, _ in searches(con):
            if not f or f in q.casefold():
                months[t.strftime("%Y-%m")] += 1
        label = f"Searches for “{filt}”" if filt else label
    elif what == "songs":
        ps = plays(con)
        by_artist = [p for p in ps if f and p[2].casefold() == f]
        for t, track, artist, *_ in by_artist or ps:
            if by_artist or not f or f in track.casefold() or f in artist.casefold():
                months[t.strftime("%Y-%m")] += 1
        label = f"Songs you played by {by_artist[0][2]}" if by_artist else f"Songs you played: “{filt}”" if filt else label
    elif what == "videos":
        for t, title, channel, service, _ in videos(con):
            if not f or f in title.casefold() or f in (channel or "").casefold() or f == service.casefold():
                months[t.strftime("%Y-%m")] += 1
        label = f"Videos you watched: “{filt}”" if filt else label
    elif what == "steps":
        days = collections.defaultdict(list)
        for ts, meta in con.execute("select ts, meta from records where source in ('health', 'health_export') and kind = 'health_day'"):
            d, n = day_of(ts), steps_of(meta)
            if d and n > 0:
                days[d.strftime("%Y-%m")].append(n)
        months = {m: round(sum(v) / len(v)) for m, v in days.items()}
    else:  # sleep: as Moving and Sleep counts it
        ns = slept([n for n in nights(con) if not years or years[0] <= n[0].strftime("%Y") <= years[1]])
        by_month = collections.defaultdict(list)
        for n in ns:
            by_month[n[0].strftime("%Y-%m")].append(n[1] / 60)
        months = {m: round(sum(v) / len(v), 1) for m, v in by_month.items()}
        label = label if ns and ns[0][6] else "Time in bed"
    months = {m: v for m, v in sorted(months.items()) if v and (not years or years[0] <= m[:4] <= years[1])}
    if not months:
        return {"error": "nothing to chart"}
    peak = max(months, key=lambda m: months[m])
    return {"kind": "trend", "what": what, "label": label, "unit": list(TREND[what]), "average": average, "months": months,
            "total": None if average else sum(months.values()), "peak": {"month": peak, "value": months[peak]},
            "years": list(years) if years else None}


def embed_person(con, spec):
    p = find_person(spec)
    if not p:
        return {"error": f"no one called {spec}"}
    keep = ("key", "name", "messages", "sent", "apps", "years", "first", "last", "calls", "call_minutes", "photos")
    return {"kind": "person", **{k: p.get(k) for k in keep}, "app_names": {a: app_label(a, con) for a in p.get("apps", {})}}


QUOTED = re.compile(r"^(On .{8,200} wrote:|-{2,}\s*Original Message\s*-{2,}|From: .+|_{10,})$", re.I)


def embed_email(con, spec):
    """An email as Mail shows one: subject, who it's from and to, when, and what it says (without the reply it quotes)."""
    ids = _ids(spec, 1)
    r = con.execute("select source, kind, ts, author, is_me, participants, title, text, meta, thread from records where rowid = ?", ids[:1]).fetchone() if ids else None
    if not r or r[1] != "email":
        return {"error": "not an email"}
    source, _, ts, author, is_me, participants, title, text, meta, thread = r
    m = meta_of(meta)
    lines = (text or "").replace("\r\n", "\n").split("\n")
    if lines and title and lines[0].strip() == title.strip():
        lines = lines[1:]
    body = []
    for ln in lines:
        if QUOTED.match(ln.strip()) and any(x.strip() for x in body):
            break
        if ln.startswith(">"):
            continue
        body.append(ln.rstrip())
    body = re.sub(r"\n{3,}", "\n\n", "\n".join(body)).strip()
    to = [p.strip() for p in (participants or "").split(",") if p.strip()] or [a for a in (m.get("to") or []) if a]
    mine = me_names()
    to = ["You" if key(x) in mine or x in (m.get("account"),) else x for x in to]
    count = con.execute("select count(*) from records where thread = ? and +source = ? and +kind = 'email'", (thread, source)).fetchone()[0] if thread else 1
    me = str(is_me) == "1" or author == "me"
    return {"kind": "email", "rowid": ids[0], "app": app_label(source, con), "subject": (title or "").strip() or "No subject",
            "from": "You" if me else (author or m.get("from") or "Someone"), "address": None if me else m.get("from"),
            "to": list(dict.fromkeys(to))[:6], "to_more": max(0, len(set(to)) - 6), "ts": _iso(parse(ts)),
            "body": body[:2400], "more": len(body) > 2400, "attachments": [a for a in (m.get("attachments") or []) if isinstance(a, str)][:8],
            "folder": m.get("folder"), "thread_count": count}


def embed_songs(con, spec):
    """Songs (or podcast episodes) you played: each with its artist or show, when, and how often you've played it."""
    out = []
    for rowid in _ids(spec, MAX_SONGS):
        r = con.execute("select source, kind, ts, title, text, meta, thread_name from records where rowid = ?", (rowid,)).fetchone()
        if not r or r[1] not in ("media", "song", "listen") or not r[3]:
            continue
        source, kind, ts, title, text, meta, show = r
        m = meta_of(meta)
        podcast = kind == "listen" or source == "podcasts"
        artist = m.get("artist") or m.get("show") or show
        app = m.get("app") or ("Podcasts" if source == "podcasts" else app_label(source, con))
        if source == "google_activity":
            lines = (text or "").split("\n")
            artist, app = (lines[1].strip().removesuffix(" - Topic") if len(lines) > 1 else None), "YouTube"
        same = con.execute("select meta, text from records where source = ? and kind = ? and title = ?", (source, kind, title)).fetchall()
        times = sum(1 for sm, st in same if not artist or artist in (meta_of(sm).get("artist"), meta_of(sm).get("show"))
                    or (source != "spotify" and artist in (st or "")))
        secs = m.get("seconds") or m.get("duration")
        out.append({"rowid": rowid, "title": str(title).strip(), "artist": artist, "album": m.get("album"), "app": app, "ts": _iso(parse(ts)),
                    "plays": max(1, times), "seconds": num(secs) if isinstance(secs, (int, float)) else None, "podcast": podcast})
    return {"kind": "songs", "songs": out} if out else {"error": "no songs there"}


def embed_trip(con, spec):
    """A trip from Places and Trips: the one a day was in (or by its id), with its map and a few of its photos."""
    trips = cached("places", places)["trips"]
    span = _dates(spec, 1)
    t = next((x for x in trips if span and x["start"] <= span[0].isoformat() <= x["end"]), None) if span \
        else next((x for x in trips if x["id"] == spec.strip()), None)
    if not t:
        return {"error": "no trip then"}
    a, b = date.fromisoformat(t["start"]), date.fromisoformat(t["end"])
    pics = pictures(t["sample"][:6], 360)
    return {"kind": "trip", "trip": t, "map": _map_points(_located_between(con, a, b), a, b),
            "thumbs": [{"rowid": k, "thumb": v} for k, v in pics.items()]}


def _planned(ts, tz=None):
    """A calendar's time: as parse() reads one, but a plan for later is a time too (ten years ahead at most)."""
    try:
        t = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    t = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    if t.year < FIRST_YEAR or t.year > LATEST.year + 10 or t in ZEROS:
        return None
    try:
        return t.astimezone(zone_of(tz) or then().zone(t))
    except (OverflowError, ValueError):
        return None


def _event_of(rowid, source, ts, ts_end, title, text, thread, meta):
    m = meta_of(meta)
    fields = m.get("fields") if isinstance(m.get("fields"), dict) else {}
    tz = m.get("timezone") or fields.get("Timezone")
    all_day = whole_day(ts, m)
    if all_day:  # its dates as written, not moved to another zone
        whole = lambda x: (lambda t: t.date() if t else None)(_planned(str(x)[:10], "UTC")) if x else None  # noqa: E731
        start, end = whole(ts), whole(ts_end)
        if start and end and end > start:
            end -= timedelta(days=1)  # a calendar keeps the start of the day after
        start, end = (start.isoformat() if start else None), (end.isoformat() if end and end != start else None)
    else:
        a, b = _planned(ts, tz), _planned(ts_end, tz) if ts_end else None
        start, end = _iso(a), _iso(b) if b and a and b > a else None
    place = m.get("location") or fields.get("Location")
    return {"rowid": rowid, "title": (title or "").strip() or "An event", "start": start, "end": end, "all_day": all_day,
            "place": place if isinstance(place, str) and place.strip() else None,
            "calendar": fields.get("Calendar Name") or thread or None, "app": APP_NAMES.get(source) or _stream().app_name(source)}


def embed_agenda(con, spec):
    """Calendar events, as Calendar lists them: "ROWID,ROWID" those; "DATE" or "DATE..DATE" every one those days
    (two weeks at most)."""
    cols = "rowid, source, ts, ts_end, title, text, thread, meta"
    cal = "kind = 'event' and source like '%calendar%'"
    span = _dates(spec, AGENDA_DAYS, ahead=True)
    if span:
        lo, hi = utc_around(*span)
        rows = con.execute(f"select {cols} from records where {cal} and ts >= ? and ts < ? order by ts", (lo, hi)).fetchall()
    else:
        ids = _ids(spec, MAX_EVENTS)
        rows = con.execute(f"select {cols} from records where {cal} and rowid in ({','.join('?' * len(ids))})", ids).fetchall() if ids else []
    out, seen = [], set()
    for r in rows:
        e = _event_of(*r)
        if not e["start"] or (span and not span[0].isoformat() <= e["start"][:10] <= span[1].isoformat()):
            continue
        k = (e["title"].casefold(), e["start"][:16])  # one event in two calendars that both sync it
        if k in seen:
            continue
        seen.add(k)
        out.append(e)
    out.sort(key=lambda e: (e["start"][:10], not e["all_day"], e["start"]))
    if not out:
        return {"error": "no events then"}
    return {"kind": "agenda", "events": out[:AGENDA_MOST], "more": max(0, len(out) - AGENDA_MOST),
            "from": span[0].isoformat() if span else None, "to": span[1].isoformat() if span else None}


SERVICE_ALIAS = {"meta": ("facebook", "instagram"), "twitter": ("x",), "youtube": ("google",), "gmail": ("google",)}


def embed_they_know(con, spec):
    """What a service decided about you, as What They Know has it: its guesses and interests, and how many
    advertisers have you. No service: every one's."""
    tk = cached("they-know-v3", they_know)
    want = (spec or "").strip().casefold()
    names = [s["service"] for s in tk["services"]]
    pick = [s for s in names if not want or s.casefold() == want or s.casefold() in SERVICE_ALIAS.get(want, ())]
    if not pick:
        return {"error": f"nothing from {spec}"}
    groups = [g for g in tk["decided"] if set(g.get("services") or [g["service"]]) & set(pick)]
    adv = [a for a in tk["advertiser_list"] if set(a["services"]) & set(pick)]
    row = {s["service"]: s for s in tk["services"]}
    if not groups and not adv:
        return {"error": f"nothing from {spec}"}
    return {"kind": "they-know", "services": pick, "decided": groups, "advertisers": len(adv), "advertiser_names": [a["name"] for a in adv[:6]],
            "told": sum(row[s]["told"] for s in pick), "ads": sum(row[s]["ads"] for s in pick)}


EMBEDS = {"map": embed_map, "day": embed_day, "trend": embed_trend, "person": embed_person, "email": embed_email,
          "songs": embed_songs, "trip": embed_trip, "agenda": embed_agenda, "they-know": embed_they_know}
EMBED_ALIAS = {"places": "map", "events": "agenda", "calendar": "agenda", "music": "songs", "podcasts": "songs", "chart": "trend",
               "they_know": "they-know", "profile": "they-know"}


# ---------------------------------------------------------------- summary and thumbnails

# ---------------------------------------------------------------- the stream

def _stream():
    sys.path.insert(0, str(REPO / "connectors"))
    import stream
    return stream


def stream_month(m=None):
    """A month's events (the same ones corpus/stream/ keeps), with each record's rowid so the page can open it."""
    st = _stream()
    con = connect()
    have = st.months(con)
    if not m or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", m) or not FIRST_YEAR <= int(m[:4]) <= LATEST.year:
        m = have[0]["month"] if have else f"{today():%Y-%m}"
    with Progress(2) as pg:  # reading the month, putting it in order
        pg.step(0)
        r = st.month(m, con, progress=lambda done, total: (pg.step(0, total) if done == 0 else pg.tick(done)))
        pg.step(1)
    y, mm = map(int, m.split("-"))
    anything = bool(have) or con.execute("select 1 from records limit 1").fetchone() is not None  # with no month to show: only things with no date, or later ones
    return {"month": m, "label": datetime(y, mm, 1).strftime("%B %Y"), "months": have, "anything": anything,
            "events": [{k: v for k, v in e.items() if k != "refs"} for e in r["events"]]}


def stream_find(m, q):
    """{"said": {word: rowids}}: the records in and around a month that say each word of a search, for the page's search (an event
    comes with its first few lines only)."""
    st = _stream()
    out = {w: [] for w in q.lower().split()}
    for rowid, *said in connect().execute("select rowid, title, text, author, thread_name from records where ts >= ? and ts < ?",
                                          st.utc_around(*st.month_range(m))):
        hay = "\n".join(x for x in said if x).lower()
        for w, found in out.items():
            if w in hay:
                found.append(rowid)
    return {"said": out}


def records_brief(rowids):
    """Each record in a line or two, in the order asked for: when, which app, who, what."""
    st = _stream()
    con = connect()
    marks = ",".join("?" * len(rowids))
    out = {}
    for rowid, source, kind, ts, author, is_me, thread_name, title, text, url, meta in con.execute(
            f"select rowid, source, kind, ts, author, is_me, thread_name, title, text, url, meta from records where rowid in ({marks})", rowids):
        mt = meta_of(meta)
        t = parse(ts, mt.get("timezone") or mt.get("tz"))
        out[rowid] = {"rowid": rowid, "ts": t.isoformat(timespec="seconds") if t else None, "app": st.app_name(source), "kind": kind,
                    "who": "You" if str(is_me) == "1" or author == "me" else (author or thread_name), "title": st.clip(title, 120) or None,
                    "text": st.clip(text, 280) or None, "url": url, "message": kind == "message"}
    return [out[r] for r in rowids if r in out]


def summary():
    """A line or two per artifact, for the cards: cheap queries only (the full artifacts load when opened)."""
    con = connect()
    have = sources_present(con)
    otd = on_this_day()
    p = cached("people", people)
    pl = cached("places", places)
    r = cached("rhythms", rhythms)
    f = cached("firsts", firsts)
    m = cached("made", made)
    msgs = r["kinds"].get("messages")
    return {
        "on_this_day": {"label": otd["label"], "years": len(otd["years"]),
                        "photos": sum(y["photos"]["count"] for y in otd["years"]),
                        "videos": sum(y["photos"].get("videos", 0) for y in otd["years"]),
                        "cover": next((y["photos"]["sample"][0] for y in otd["years"] if y["photos"]["sample"]), None)},
        "people": {"count": len(p["people"]), "messages": p["total_messages"], "top": [x["name"] for x in p["people"][:3]]},
        "places": {"trips": len(pl["trips"]), "countries": len(pl["countries"]), "places": pl["places"], "photos": pl["photos_with_place"]},
        "rhythms": {"peak_hour": msgs["peak_hour"] if msgs else None, "kinds": len(r["kinds"])},
        "firsts": {"count": len(f["items"]), "first": f["items"][0] if f["items"] else None},
        "made": {"streak": m["streak"], "days": sum(1 for c in m["days"].values() if any(n for k, n in c.items() if k != "photos"))},
        "sources": sorted(have & set(APP_NAMES)),
    }


IMAGE_EXT = (".jpg", ".jpeg", ".png", ".heic", ".heif", ".tif", ".tiff", ".webp")


def preview_file(source, rid, files):
    """The picture to make a thumbnail from: a file the record points to, else Photos' own preview of it. Photos keeps
    small previews on this Mac (resources/derivatives/<first letter>/<id>_*.jpeg) even when the original, or a
    video, is only in iCloud; a photo record's id is its Photos id."""
    files = [x for x in (files or []) if isinstance(x, str)]
    path = next((p for p in (record_path(x, CORPUS) for x in files if Path(x).suffix.lower() in IMAGE_EXT) if p.exists()), None)
    if path or source != "photos":
        return path
    lib = next((Path(x.split(".photoslibrary")[0] + ".photoslibrary") for x in files if ".photoslibrary" in x),
               photos_libraries()[0])
    u = str(rid or "")
    if not re.fullmatch(r"[0-9A-F-]{36}", u):
        u = next((Path(x).name.split("_")[0] for x in files if re.match(r"[0-9A-F-]{36}_", Path(x).name)), "")
    if not u:
        return None
    for p in (lib / "resources/derivatives" / u[0] / f"{u}_1_105_c.jpeg", lib / "resources/derivatives/masters" / u[0] / f"{u}_4_5005_c.jpeg"):
        if p.exists():
            return p
    return next((p for p in sorted((lib / "resources/derivatives" / u[0]).glob(f"{u}_*.jpeg"))), None)


def thumbs(rowids, size=360):
    """{rowid: data URL} for photos (and image attachments), made with sips from the record's file or Photos' own
    preview; cached by the record's identity, image version and requested size."""
    con = connect()
    out = {}
    videos = {}
    tdir = CACHE / "thumbs"
    tdir.mkdir(parents=True, exist_ok=True)
    for rowid in rowids:
        r = con.execute("select source, id, meta from records where rowid = ?", (int(rowid),)).fetchone()
        m = meta_of(r[2]) if r else {}
        if m.get("type") == "video":
            videos[str(rowid)] = round(num(m.get("seconds")))
        path = preview_file(r[0], r[1], m.get("files")) if r else None
        if not path:
            continue
        try:
            st = path.stat()
        except OSError:  # the original was removed while the thumbnail was requested
            continue
        # A row number alone could reuse another record's image after an older index was rebuilt. The same
        # record can also acquire a new original or edited picture without changing its number.
        version = [r[0], r[1], str(path.resolve()), st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns, size]
        name = hashlib.sha256(json.dumps(version).encode()).hexdigest()
        f = tdir / f"{name}.jpg"
        if not f.exists():
            # Concurrent requests may make the same thumbnail; readers only see a complete image.
            with tempfile.TemporaryDirectory(dir=tdir) as tmp:
                image = Path(tmp) / "thumb.jpg"
                p = subprocess.run(["/usr/bin/sips", "-s", "format", "jpeg", "-s", "formatOptions", "70", "-Z", str(size), str(path), "--out", str(image)],
                                   capture_output=True, timeout=60)
                if p.returncode or not image.exists():
                    continue
                image.replace(f)
        out[str(rowid)] = "data:image/jpeg;base64," + base64.b64encode(f.read_bytes()).decode()
    con.close()
    if videos:
        out["videos"] = videos  # {rowid: seconds}, beside the pictures (whose keys are all numbers)
    return out


def pictures(rowids, size):
    """thumbs' pictures alone, by row number: without what it says of the videos among them."""
    return {int(k): v for k, v in thumbs(rowids, size).items() if k != "videos"}


VIDEO_EXT = (".mov", ".mp4", ".m4v")
PHOTOS_SOURCES = ("photos", "shared_photos")
PHOTOS_ID = re.compile(r"[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}")


def video_file(source, rid, files):
    """The video itself, when it's on this Mac: a file the record points to, else, for a video in Photos, its original
    in the library (originals/<first letter>/<id>.mov). None when Photos keeps only its preview here, the original being
    in iCloud ("Optimize Mac Storage"). A Live Photo's moving part (<id>_3.mov) isn't a video of its own."""
    files = [x for x in (files or []) if isinstance(x, str)]
    for x in files:
        if Path(x).suffix.lower() in VIDEO_EXT and (p := record_path(x, CORPUS)).is_file():
            return p
    u = str(rid or "")
    if source not in PHOTOS_SOURCES or not PHOTOS_ID.fullmatch(u):
        return None
    libs = [Path(x.split(".photoslibrary")[0] + ".photoslibrary") for x in files if ".photoslibrary" in x] or photos_libraries()
    for lib in dict.fromkeys(libs):
        for p in sorted((lib / "originals" / u[0]).glob(f"{u}.*")):
            if p.suffix.lower() in VIDEO_EXT and p.is_file():
                return p
    return None


def media(rowid):
    """What a photo or video can show beyond its picture: whether it's a video, and how long; whether it's a Live Photo
    (a photo whose moving part, <id>_3.mov, is on this Mac); the file to play, if it's here (video_file, or that moving
    part); and its id in Photos (id/L0/001, as Photos' scripting names it), to show it there, Photos fetching it from
    iCloud when it has to."""
    con = connect()
    r = con.execute("select source, id, kind, meta from records where rowid = ?", (int(rowid),)).fetchone()
    con.close()
    if not r:
        return {"error": "That isn't in your library any more."}
    m = meta_of(r[3])
    files = m.get("files") if isinstance(m.get("files"), list) else []
    moving = [x for x in files if isinstance(x, str) and Path(x).suffix.lower() in VIDEO_EXT]
    video = m.get("type") == "video" or r[2] == "video" or (bool(moving) and m.get("type") != "photo")
    f = video_file(r[0], r[1], files) if video else None
    live = None if video else next((p for p in (record_path(x, CORPUS) for x in moving) if p.is_file()), None)
    return {"video": video, "live": bool(live), "seconds": round(num(m.get("seconds"))) if video and m.get("seconds") else None,
            "file": str(f or live) if f or live else None,
            "photos_id": f"{r[1]}/L0/001" if r[0] in PHOTOS_SOURCES and PHOTOS_ID.fullmatch(str(r[1] or "")) else None}


FACE_SIZE = 192  # a person's picture in pixels: twice the largest Explore draws one (96 points, a year's closest person)


def faces_of(asked):
    """{asked: data URL} for people asked for by their key (Your People's) or their name (a group's members): the photo
    on their card, by the numbers and emails you talk to them at; else their face in the photo Photos shows them best
    in, by the names Your People knows them by there (a first name alone only when it's theirs alone); else nothing,
    and the window draws their initials (faces.py)."""
    import faces  # desktop/py/faces.py, beside this file
    by = {}
    for p in cached("people", people)["people"]:
        for k in (p["key"], *p.get("aliases", [])):
            by.setdefault(k, p)
    want = []
    for a in dict.fromkeys(str(x) for x in asked if str(x).strip()):
        p = by.get(a) or by.get(key(a))
        if p:
            want.append({"id": a, "handles": p.get("handles", []), "names": [p["key"], *p.get("aliases", []), *p.get("photo_keys", [])]})
        elif len(a.split()) >= 2:  # someone with no page here (in a group): by their full name in Photos, if it's there
            want.append({"id": a, "handles": [], "names": [key(a)]})
    if not want:
        return {}
    con = connect()
    try:
        named = cached("named-faces", lambda: faces.named_faces(con, key))
        return faces.person_pictures(want, CACHE / "faces", con, preview_file, norm=key, size=FACE_SIZE, named=named)
    finally:
        con.close()


def main(argv):
    cmd, rest = (argv[0], argv[1:]) if argv else ("summary", [])
    if cmd == "summary":
        out = summary()
    elif cmd == "on-this-day":
        out = on_this_day(rest[0] if rest else None)
    elif cmd == "people":
        out = cached("people", people)
        out = {**out, "people": [{k: v for k, v in p.items() if k != "handles"} for p in out["people"]]}
    elif cmd == "person":
        k = rest[0] if rest else ""
        out = cached(f"person-{hashlib.sha1(k.encode()).hexdigest()[:12]}", person, k) if key(k) else {"error": "Which person?"}
    elif cmd == "places":
        out = cached("places", places)
    elif cmd == "rhythms":
        out = cached("rhythms", rhythms)
    elif cmd == "firsts":
        out = cached("firsts", firsts)
    elif cmd == "made":
        out = cached("made", made)
    elif cmd == "groups":
        out = cached("groups", groups)
    elif cmd == "they-know":
        out = cached("they-know-v3", they_know)  # v2: who told on you has each time it told; v3: since when, and every ad
    elif cmd in ("listening", "movement", "curiosity", "watching"):
        out = cached(cmd, {"listening": listening, "movement": movement, "curiosity": curiosity, "watching": watching}[cmd])
    elif cmd == "journeys":
        out = cached("journeys", journeys)
    elif cmd == "core":
        out = cached("core-v2", core)  # v2: what stands out in plain words, without how it was found
    elif cmd == "year":
        y = rest[0] if rest and rest[0].isdigit() else None
        if not y:
            ys = years_present(connect())
            y = ys[0] if ys else str(today().year)
        now = today() if int(y) == today().year else today().year  # this year goes on; another changes only in the years beside it
        out = cached(f"year-{int(y)}", year, str(int(y)), now=now) if FIRST_YEAR <= int(y) <= LATEST.year else {"error": f"Nothing could be from {y}."}
    elif cmd == "stream":
        m = rest[0] if rest else None
        out = cached(f"stream-{m or 'latest'}-v{_stream().VERSION}", stream_month, m, now=f"{today():%Y-%m}")  # new rules, new events
    elif cmd == "stream-find":
        out = stream_find(*rest[:2]) if len(rest) > 1 and re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", rest[0]) else {"error": "Which month?"}
    elif cmd == "records":
        out = records_brief([int(x) for x in (rest[0] if rest else "").split(",") if x.strip().isdigit()][:2000])
    elif cmd == "thread":
        out = thread(rest[0] if rest else "", *(rest[1:4] if len(rest) >= 4 else ()))
    elif cmd == "embed":
        out = embed(rest[0] if rest else "", rest[1] if len(rest) > 1 else "")
    elif cmd == "thumbs":
        size = int(rest[1]) if len(rest) > 1 and rest[1].isdigit() else 360
        out = thumbs([int(x) for x in (rest[0] if rest else "").split(",") if x.strip().isdigit()][:60], max(32, min(size, 2048)))
    elif cmd == "media":
        out = media(int(rest[0])) if rest and rest[0].isdigit() else {"error": "Which record?"}
    elif cmd == "faces":
        out = faces_of(rest[:200])
    else:
        sys.exit(f"unknown command {cmd}")
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except NothingYet as e:
        sys.stdout.write(json.dumps({"error": str(e)}))
