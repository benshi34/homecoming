"""Ideas for what to text in Query a Past You, when you don't know what to say: openers the person you type as might send,
fitted to that you's day. Made by rules, with no model: on this Mac, at once, whichever AI is picked.

From the library, and only from before that you's time (the conversation's clock):
  plans     a day that came up in your chat with them in the week before: "what's the plan for saturday again?", or,
            once it's gone by, "how'd saturday go?"
  photos    photos of the two of you (both named in Photos) in the six weeks before: "send me the pics from saturday!"
  trip      somewhere your photos were taken a lot in the two weeks before and seldom in the year before that
  left off  their last text asked you something you never answered; or you hadn't texted in two months, or at all yet
Then by that day itself (ideas.json): the time of year ("how was 2022 for you overall"), the weekday and the hour.
Then the study's 100 everyday prompts as openers, in an order kept for each person and you; with a past you, more of
the ones whose answer moves over the years, the ones worth asking every you on the slider.

Each idea is {"text", "why", "kind"}: the text to put in the box, and where it came from, in words."""

import datetime as dt
import hashlib
import json
import random
import re
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
OPENERS = json.loads((HERE / "ideas.json").read_text())

FIRST = 3  # ideas shown at once: the first three are what you see before asking for others
FROM_LIBRARY = 2  # of those, at most this many from your library (the rest from the day and the everyday prompts)
PLANS_DAYS = 7  # a day mentioned in the chat this long before
PHOTOS_DAYS = 45  # photos of you two this long before
TRIP_DAYS, TRIP_PHOTOS = 14, 5  # a place with this many photos in the last this many days...
USUAL_DAYS, USUAL_PHOTOS = 365, 5  # ...that had fewer than this many in the year before them...
HOME_DAYS = 8  # ...and photos on fewer of those days than this
QUIET_DAYS = 60  # no texts for this long: "it's been forever"
ASKED_DAYS = 14  # their unanswered question, asked this recently
QUOTE = 60  # characters of a text shown under why

DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
# A day a text points at: tonight, tomorrow, this weekend, or a weekday (not "last friday", which has gone by).
POINTS = re.compile(r"\b(?:(last|this past)\s+)?(tonight|tmrw|tmr|tomorrow|this weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b", re.I)
# "talk tomorrow", "ttyl tomorrow": a goodbye, not a plan.
GOODBYE = re.compile(r"\b(?:talk|text|ttyl|chat|call|speak|see)\w*\s+(?:to\s+)?(?:you\s+|ya\s+|u\s+)?(?:tmrw|tmr|tomorrow)\b", re.I)


def ago(day, today):
    """A day before today, as a friend would say it."""
    n = (today - day).days
    if n <= 0:
        return "today"
    if n == 1:
        return "yesterday"
    if n < 7:
        return DAYS[day.weekday()]
    if n < 14:
        return "last week"
    if n < 31:
        return "the other week"
    return "last month"


def ahead(day, today):
    """A day from today on, as a friend would say it."""
    n = (day - today).days
    return "today" if n <= 0 else "tomorrow" if n == 1 else DAYS[day.weekday()] if n < 7 else "next week"


def town(place):
    """A photo's place as a friend says it: "Lisbon", not "Lisbon, Lisboa, Portugal"."""
    return place.split(",")[0].strip()


SITE = re.compile(r"\b(university|college|school|park|beach|museum|airport|center|centre|stadium|hall|library|lake|station|mall|"
                  r"hospital|campus|zoo|theater|theatre|arena|garden|gardens|market|church|temple|cafe|restaurant|bar|hotel)\b", re.I)


def at(place):
    """In a town, at a place: "in Lisbon", "at Golden Gate Park"."""
    return f"{'at' if SITE.search(place) else 'in'} {place}"


def short(day):
    return f"{day.strftime('%b')} {day.day}"


def quote(text):
    t = " ".join(text.split())
    return f"“{t if len(t) <= QUOTE else t[:QUOTE - 1].rstrip() + '…'}”"


def meant(word, said):
    """The day a word in a text sent on `said` points at."""
    w = word.lower()
    if w == "tonight":
        return said
    if w in ("tmrw", "tmr", "tomorrow"):
        return said + dt.timedelta(days=1)
    if w == "this weekend":
        return said + dt.timedelta(days=max(0, 5 - said.weekday()))  # the Saturday coming (the weekend itself: this one)
    wd = DAYS.index(w)
    return said + dt.timedelta(days=(wd - said.weekday()) % 7)  # "friday" said on a Friday: that day


def plans(thread, today, who):
    """A day that came up in the chat in the week before: still ahead, or gone by in the last week."""
    for m in reversed(thread):
        said = m["day"]
        if (today - said).days > PLANS_DAYS:
            break
        if GOODBYE.search(m["text"]):
            continue
        for past, word in POINTS.findall(m["text"]):
            if past:
                continue
            day = meant(word, said)
            n = (day - today).days
            if not -7 < n < 7:
                continue
            when = "tonight" if n == 0 and word.lower() == "tonight" else ahead(day, today) if n >= 0 else ago(day, today)
            why = f"{who if m['who'] == 'them' else 'You'}, {ago(said, today)}: {quote(m['text'])}"
            # Yours: they ask how it went, or how you feel about it. Theirs (their news, or a plan they made): only the
            # day, for you to say what it was, as them; the day alone never guesses what it was wrong.
            if m["who"] == "them":
                text = f"ok so about {when}…"
            else:
                text = f"how are you feeling about {when}?" if n >= 0 else f"how'd {when} go?"
            return {"text": text, "why": why, "kind": "chat"}
    return None


def left_off(thread, today, person, latest=None):
    """Where the real chat stopped, before this you's time: their question you never answered, a long quiet, or no texts yet.
    latest: the day of the library's last text in any chat: a library not read since then makes every chat look quiet
    up to today, so the quiet is counted up to it."""
    first = person["name"].split()[0]
    if not thread:
        return {"text": f"hey it's {first}! how've you been", "why": f"You and {first} hadn't texted yet", "kind": "chat"}
    last = thread[-1]
    quiet = (min(today, latest or today) - last["day"]).days
    if last["who"] == "them" and last["text"].rstrip().endswith("?") and quiet <= ASKED_DAYS and len(last["text"]) <= 120:
        return {"text": f"you never answered me lol. {' '.join(last['text'].split())}", "why": f"Their last text, {ago(last['day'], today)}, wasn't answered", "kind": "chat"}
    if quiet >= QUIET_DAYS:
        return {"text": "omg hi, it's been forever. what's new?", "why": f"You last texted in {last['day'].strftime('%B %Y')}", "kind": "chat"}
    return None


def same_person(names, person, mine):
    """Whether a photo's people include them: their name in Photos as in the chat, or their first name alone."""
    full = person["name"].casefold()
    first = full.split()[0] if full.split() else ""
    if not first or full in mine:
        return False
    for n in names:
        n = n.strip().casefold()
        if n in mine:
            continue
        if n == full or (" " not in n and n == first) or (" " not in full and n.split()[0] == full):
            return True
    return False


def photo_rows(con, start, end, day_of):
    """Your photos from `start` up to `end`: (day, place, people), in time order."""
    import index  # harness/index.py (yourself.py puts it on the path)
    out = []
    for ts, text, who in con.execute(
            "select ts, text, participants from records where kind = 'photo' and source in ('photos', 'shared_photos') "
            "and julianday(ts) >= julianday(?) and julianday(ts) < julianday(?) order by julianday(ts)", (start, end)):
        day = day_of(ts)
        if day:
            out.append((day, town(index.photo_fields(text).get("Place", "")), [n for n in (who or "").split(",") if n.strip()]))
    return out


def together(rows, today, person, mine):
    """The last day in the six weeks before with photos of you two: where, when, how many."""
    days = {}
    for day, place, people in rows:
        if (today - day).days <= PHOTOS_DAYS and same_person(people, person, mine):
            days.setdefault(day, Counter())[place] += 1
    if not days:
        return None
    day = max(days)
    n = sum(days[day].values())
    place = next((p for p, _ in days[day].most_common() if p), "")
    when, gone = ago(day, today), (today - day).days
    if gone <= 1 or not place:
        text = f"send me the pics from {when}!"
    elif gone < 7:
        text = f"still thinking about {when} {at(place)}"
    else:
        text = f"that day {at(place)} was so fun"
    return {"text": text, "why": f"{n} {'photo' if n == 1 else 'photos'} of you two{f' {at(place)}' if place else ''}, {short(day)}", "kind": "photos"}


def trip(rows, today):
    """A place your photos were taken a lot in the last two weeks and seldom in the year before: you went somewhere."""
    recent, usual, last, days = Counter(), Counter(), {}, {}
    for day, place, _ in rows:
        if not place:
            continue
        n = (today - day).days
        if n < TRIP_DAYS:
            recent[place] += 1
            last[place] = max(last.get(place, day), day)
            days.setdefault(place, set()).add(day)
        elif n <= TRIP_DAYS + USUAL_DAYS:
            usual[place] += 1
    # Photos there on most of the last two weeks: more likely somewhere you live now than somewhere you went.
    away = [(n, p) for p, n in recent.items() if n >= TRIP_PHOTOS and usual[p] < USUAL_PHOTOS and len(days[p]) < HOME_DAYS]
    if not away:
        return None
    n, place = max(away)
    still = (today - last[place]).days <= 1
    return {"text": f"how's {place}??" if still else f"how was {place}??", "why": f"{n} of your photos in {place}, the last {short(last[place])}", "kind": "trip"}


def on_the_day(now, past):
    """By the day itself: the time of year, then the weekday and the hour (ideas.json dates and week)."""
    md = now.strftime("%m-%d")
    out = []
    for d in OPENERS["dates"]:
        inside = d["from"] <= md <= d["to"] if d["from"] <= d["to"] else (md >= d["from"] or md <= d["to"])
        if inside:
            out += [{"text": t.format(year=now.year, next_year=now.year + 1), "why": f"It's {d['why']} for this you" if past else f"It's {d['why']}", "kind": "date"} for t in d["texts"]]
    for w in OPENERS["week"]:
        if now.weekday() in w.get("days", ()) or now.hour in w.get("hours", ()):
            out += [{"text": t, "why": f"{now.strftime('%A')} {now.strftime('%-I %p').lower()} on this you's clock" if past else f"It's {now.strftime('%A')}", "kind": "date"} for t in w["texts"]]
    return out


def everyday(seed, past):
    """The study's everyday prompts, in an order kept for this seed; with a past you, two of every three are ones whose
    answer moves over the years."""
    rng = random.Random(int(hashlib.sha256(seed.encode()).hexdigest()[:12], 16))
    items = list(OPENERS["everyday"])
    rng.shuffle(items)
    if past:
        moving, still = [x for x in items if x.get("changes")], [x for x in items if not x.get("changes")]
        items = []
        while moving or still:
            items += moving[:2] + still[:1]
            moving, still = moving[2:], still[1:]
    return [{"text": x["text"], "why": f"Everyday prompt · {x['theme']}", "kind": "everyday"} for x in items], rng


def ideas(con, person, thread, now, day_of, seed, past=False, mine=()):
    """The ideas in the order to show them: FIRST at a time, the first with up to FROM_LIBRARY from your library.

    thread: the real chat before this you's time, oldest first, as [{"who", "text", "day"}]; now: this you's time on
    its clock, in the zone of that day; day_of(ts): a record's day in the zone of its own day."""
    today = now.date()
    mine = {m.casefold() for m in mine}
    start = (now - dt.timedelta(days=TRIP_DAYS + USUAL_DAYS + 1)).astimezone(dt.timezone.utc).isoformat()
    rows = photo_rows(con, start, now.astimezone(dt.timezone.utc).isoformat(), day_of)
    who = person["name"].split()[0] if person["name"].split() else "They"
    # Theirs first (the chat, photos of you two), then yours alone (a trip: the same whoever you type as).
    # The library's last text of all (not only before this you's time): later than today unless it hasn't been read since.
    latest = con.execute("select max(ts) from records where kind = 'message'").fetchone()[0]
    library = [x for x in (plans(thread, today, who), together(rows, today, person, mine), left_off(thread, today, person, latest and day_of(latest)), trip(rows, today)) if x]
    days = on_the_day(now, past)
    common, rng = everyday(seed, past)
    rng.shuffle(days)
    first = library[:FROM_LIBRARY] + days[:1]
    fill = max(FIRST - len(first), 0)
    first += common[:fill]
    rest = library[FROM_LIBRARY:] + days[1:] + common[fill:]
    seen, out = set(), []
    for x in first + rest:
        if x["text"].casefold() not in seen:
            seen.add(x["text"].casefold())
            out.append(x)
    return out
