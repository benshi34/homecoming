"""Train Your Own's pipeline: from someone's library to a model of them, in six steps over a run folder.

    python3 -u py/train.py run --dir FOLDER    the job on the first line of stdin, unless FOLDER has job.json; then answers to
                                               `ask` lines. Prints steps, ask, train, log, and at last pause, done or error
    python3 py/train.py survey                 what there is to learn from: stdin {"name", "zone"}, prints a TrainSurvey
    python3 py/train.py check-key              whether Tinker takes TINKER_API_KEY: {"ok": true} or {"ok": false, "text"}
    python3 py/train.py delete                 stdin {"paths": ["tinker://…"]}, prints {"deleted", "failed"}

  1 gather    a copy of the library, without the people left out and what's from before the first year, and its lookup file;
              whole weeks held out for the check; the replies it could learn from
  2 pick      Codex reads them and keeps the ones where you decided something
  3 write     Codex answers each as you, from your library and your real messages; the ones that make your call in your
              voice become examples
  4 practice  Codex plays people you text and texts with you, played by itself the same way
  5 train     Inkling 2 Mini learns the examples at Tinker (train_tune.py)
  6 check     your model and Codex answer the held-out moments, and are graded against what you wrote

Kill it at any instant and start it again: train_run.py says how that's safe. What it makes doesn't depend on when it was
stopped, or on which of several messages came back first: the examples are always the first good ones in a fixed order.

With the app it speaks JSON, one object a line (the types are in src/shared/training.ts):

  out  {"type": "steps", "steps": [...]}                       whenever one changes
       {"type": "ask", "id", "step", "system", "user"}         a Codex message; several may be waiting at once
       {"type": "train", "k", "cost"}                          a training step, and dollars at Tinker so far
       {"type": "log", "text"}                                 for the app's log: never message text
       {"type": "pause", "why", "text"}, {"type": "done", "model"} or {"type": "error", "text", "raw"}, the last line
  in   {"id", "text"} or {"id", "error", "why", "until"}       the answer to an ask, in any order
       {"stop": true}                                          stop; in training, once its place is saved

Everything before the check works from a library with the held-out weeks taken out: the chats, the real messages and the
lookups alike. So nothing the model is checked on can be in what it learned.

It is the research's recipe (training/, harness/) on anyone's library. The chat, the lookups and the replies are Query a Past
You's own code (yourself.py), so the model is asked for what it learned to do.
"""
import argparse
import bisect
import collections
import ctypes
import datetime as dt
import fcntl
import functools
import hashlib
import json
import math
import os
import random
import re
import shutil
import sqlite3
import sys
import threading
import time
import warnings
from contextlib import closing
from pathlib import Path
from zoneinfo import ZoneInfo

import yourself  # first: it puts harness/ and training/ on the path
import build_sft
import revise
import sqlview

import inkling  # it and train_tune load Tinker's package only when it's asked for something
import train_grade
import train_tune
import you_model
from train_run import LEAVING, SAVING, Codex, Fail, Lines, Pause, Progress, each, emit, full, leave, load, log, no_space, save, where

STEPS = ("gather", "pick", "write", "practice", "train", "check")
SETTINGS = {"from": None, "leaveOut": [], "size": "standard", "speed": "paid", "rank": 32, "rate": 0.0003, "passes": 1}
SEED = "train-1"

BATCH = 6  # candidates a message
POOL = 6  # candidates for each moment wanted: Codex keeps about one in three
HELD_POOL = 8
OVERPICK = 1.5  # held-out moments picked for each one checked: some can't be graded
SHORT = 10  # one candidate in this many is a short reply (3 to 7 words); the rest have 8 or more
SHARE = 0.15  # no one person has more than this share of the candidates (more, when there are few people)
HELD_SHARE = 0.12  # and no more than this share of the weeks is held out
KNOWN = 20  # messages there must be in a chat before a reply: with fewer there's no telling how you text them
BEFORE = 6  # a reply just after a held-out week is left out: this many messages before it must show

TURNS = 8  # a practice conversation is this long at most
SHAPES = ("topic", "first", "share")  # they bring something up; you text first; they have news
A_CLOCK = 6  # practice conversations at each clock
HISTORY = ((300, 100, 50), (150, 50, 20), (60, 20, 8), (20, 6, 0))  # messages, yours, and in the four months before, for a person to be played; the first that finds four people
ASKS = re.compile(r"(?i)(\?|^\s*(wait\s+|so\s+|and\s+|but\s+|ok\s+|also\s+|oh\s+)*(what|whats|when|whens|where|wheres|who|whos|why|how|hows|which|do u|do you|did u|did you|are u|are you|r u|is it|is that|"
                  r"have u|have you|was it|were you|can u|can you|would you|wdym|u still|you still)\b)")  # a rough rule for a text that asks something

DAY = dt.timedelta(days=1)
_kept_zones = {}


def zones_by_day(con, scan=build_sft.zones_by_day):
    """The device's zone each day: a scan of every photo, so made once a run (yourself.history asks for it for each reply)."""
    if yourself.DB not in _kept_zones: _kept_zones[yourself.DB] = scan(con)
    return _kept_zones[yourself.DB]


def week(day):
    """A day's week, Monday to Sunday, as a number."""
    return (day.toordinal() - 1) // 7


def iso(t):
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def short_id(*parts):
    return hashlib.sha256("\x1f".join(map(str, parts)).encode("utf-8", "surrogatepass")).hexdigest()[:16]


def clone(src, dst):
    """dst as a copy of src that takes no space until one of them changes (APFS). False where the disk can't do that."""
    Path(dst).unlink(missing_ok=True)
    try: return ctypes.CDLL(None).clonefile(os.fsencode(src), os.fsencode(dst), 0) == 0
    except (OSError, AttributeError): return False


def quick(path):
    """A database that's written to before it's put in its place: nothing in it has to survive a kill."""
    db = sqlite3.connect(path)
    for p in ("journal_mode = off", "synchronous = off", "cache_size = -200000"): db.execute(f"pragma {p}")
    return db


def spread(pool, limit, share):
    """Up to `limit` of the pool in an order whose every beginning is spread out too: next is always the year with the fewest
    so far, and in it the person asked least for how much they text you, none over `share` of them."""
    by = collections.defaultdict(lambda: collections.defaultdict(list))
    for x in pool: by[x["day"][:4]][x["person"]["id"]].append(x)
    size = collections.Counter(x["person"]["id"] for x in pool)
    for people in by.values():
        for p, xs in people.items():
            rng = random.Random(f"{SEED}:{p}")
            xs.sort(key=lambda x: x["id"])
            rng.shuffle(xs)
            long_, short = [x for x in xs if x["words"] >= 8], [x for x in xs if x["words"] < 8]
            mixed = []
            while long_ or short: mixed.append((short if short and (len(mixed) % SHORT == SHORT - 1 or not long_) else long_).pop())
            people[p] = mixed[::-1]  # taken from the end
    out, years, taken = [], collections.Counter(), collections.Counter()
    while len(out) < limit:
        most = max(2, share * (len(out) + 1))
        for y in sorted(by, key=lambda y: (years[y], y)):
            free = [p for p in by[y] if taken[p] < most]
            if free: break
        else: break
        p = min(free, key=lambda p: (taken[p] / math.sqrt(size[p]), p))
        out.append(by[y][p].pop())
        years[y] += 1
        taken[p] += 1
        if not by[y][p]: del by[y][p]
        if not by[y]: del by[y]
    return out


def held_weeks(pool, want, share=HELD_SHARE):
    """The weeks held out: drawn at random, a year at a time in turn, until their replies are enough for `want`, or they're
    `share` of all the weeks. Weeks with next to nothing in them are passed over."""
    n, year = collections.Counter(), {}
    for x in pool:
        w = week(dt.date.fromisoformat(x["day"]))
        n[w] += 1
        year.setdefault(w, x["day"][:4])
    by = collections.defaultdict(list)
    for w in sorted(n): by[year[w]].append(w)
    for y, ws in by.items():
        middle = sorted(n[w] for w in ws)[len(ws) // 2]
        by[y] = [w for w in ws if n[w] >= middle]
        random.Random(f"{SEED}:{y}").shuffle(by[y])
    out, have, most = [], 0, max(1, round(share * len(n)))
    while len(out) < most and have < want and any(by.values()):
        for y in sorted(by):
            if by[y] and len(out) < most and have < want:
                w = by[y].pop()
                out.append(w)
                have += min(n[w], 12)
    return sorted(out)


# ---------------------------------------------------------------- the run

class Run:
    def __init__(self, folder, job, most=math.inf):
        self.dir, self.job, self.most = folder, job, most  # most: dollars at Tinker the person agreed to
        self.name, self.zone = job["name"], job["zone"]
        self.settings, self.targets = {**SETTINGS, **job["settings"]}, job["targets"]
        self.at_once = int(job.get("atOnce") or 4)
        self.library, self.known, self.known_train = folder / "library.db", folder / "known.db", folder / "known_train.db"
        self.codex = Codex(folder / "answers.jsonl")
        self.progress = Progress(STEPS)
        self.step = "gather"
        yourself.DB, yourself.CORPUS = self.library, folder
        yourself.status = lambda known: "ready"  # both are the run's own, and stay as they are, whatever a newer Homecoming would make of them
        build_sft.zones_by_day = zones_by_day

    def go(self):
        made = load(self.dir / "result.json")
        if not made:
            candidates, self.plan = self.stage(self.gather)
            self.held, self.near = set(self.plan["held"]), set(self.plan["near"])
            moments, self.checks = self.stage(self.pick, candidates)
            decisions = self.stage(self.write, moments)
            talks = self.stage(self.practice)
            path, steps, cost, counts = self.stage(self.train, decisions, talks)
            made = self.stage(self.check, path, steps, cost, counts)
        for s in STEPS: self.progress.set(s, status="done")
        for f in ("library.db", "known.db", "known.db.json", "known_train.db"):
            for end in ("", "-journal", "-wal", "-shm", ".tmp"): (self.dir / (f + end)).unlink(missing_ok=True)
        return made

    def stage(self, step, *with_):
        self.step = step.__name__
        self.progress.set(self.step, status="running")
        out = step(*with_)
        row = self.progress.rows[self.step]
        self.progress.set(self.step, status="done", total=row["done"])
        return out

    def counted(self, finished_of, worth_of=None, likely=1.0):
        """tell() for each(): how far along a step is. Toward what it's meant to make when there's plenty to make it from
        (`likely` items for each one wanted), else through the items there are; so the count only grows, and ends full."""
        by_worth = worth_of is not None and finished_of >= worth_of * likely
        total = max(1, worth_of if by_worth else finished_of)

        def tell(finished, worth):
            self.progress.set(self.step, done=min(total, worth if by_worth else finished), total=total)
        return tell

    def each(self, items, do, found, failed, **more):
        return each(self.codex, items, do, found, failed, at_once=self.at_once, **more)

    # ---- the library as a step sees it

    def open(self, train):
        """The copied library. For everything before the check, without a message from the held-out weeks: `records` is then a
        view of it, so yourself.py's and the harness's own queries read past them."""
        con = yourself.ro(self.library)
        if train:
            con.execute("create temp table near(day text primary key) without rowid")
            con.executemany("insert into temp.near values (?)", [(d,) for d in self.near])
            con.execute("create temp view records as select rowid as rowid, * from main.records where not (kind = 'message' and substr(ts, 1, 10) in (select day from temp.near))")
        return con

    def lookups(self, at, train):
        k = yourself.SETUP
        return sqlview.View(self.library, self.known_train if train else self.known, at, rows=k["rows"], chars=k["chars"], seconds=k["seconds"], name=self.name, budget=k["budget"])

    @property
    def present(self):
        """The sources there's something to look up in."""
        if not hasattr(self, "_present"):
            with closing(yourself.ro(self.known)) as con: self._present = {s for (s,) in con.execute("select distinct source from known")}
        return self._present

    @property
    def vocabulary(self):
        if not hasattr(self, "_vocabulary"): self._vocabulary = train_grade.Vocabulary(self.library, self.known, self.name)
        return self._vocabulary

    def chat(self, con, person, since, at, zone, turns=()):
        """What a model is asked for one reply, as Query a Past You builds it, with your real messages with them (T1).
        Returns (the messages, how many real ones there are, the ones shown)."""
        job = dict(name=self.name, zone=zone, person=person, since=since, at=at, turns=list(turns))
        hist, group, zones = yourself.history(con, person, since, zone, self.name)
        n, real = revise.reference(con, zones, person["source"], person["thread"], since, name=self.name)
        msgs = yourself.messages(job, hist, group, lambda z: you_model.system(self.name, at, z, person, yourself.SETUP, self.present, n, real))
        return msgs, n, real

    def answer(self, step, item, msgs, person, at, n, real):
        """Codex as you: a draft with lookups, then in your words. Returns (the exchange, the draft, the reply, whether its
        lookups ran to the limit; one that did isn't an example of knowing when to stop)."""
        def call(system, user): return self.codex.ask(step, item, system, user), 0
        lib = self.lookups(at, True)
        try: text, said = you_model.draft(self.name, msgs, lib, call, yourself.SETUP, observe=lambda *_, **__: None)
        finally: lib.con.close()
        reply = you_model.rewrite(self.name, person["name"], msgs, text, call, n, real).strip()
        rounds = (len(said) - len(msgs)) // 2  # said: the chat's turns, a lookup and what it found for each round, the draft
        return said, text, reply, rounds >= yourself.SETUP["steps"]

    def graded(self, which, step, item, moment, text, msgs, con):
        """One judge's grade of a reply to a moment, or None."""
        person = moment["person"]
        context = train_grade.said(msgs, self.name, None if which == "judge" else 30)
        return train_grade.grade(lambda system, user, n: self.codex.ask(step, item, system, user, n), which, self.name, moment, text, context=context,
                                 his_messages=train_grade.own_messages(con, person["source"], person["thread"], moment["at"], context, self.name),
                                 vocab="" if which == "judge_call" else self.vocabulary.report(text, context, moment["day"]))

    # ---------------------------------------------------------------- 1 gather

    def gather(self):
        plan = load(self.dir / "plan.json")  # written last: with it, everything here is done
        if not plan:
            self.copy_library()
            self.find_known()
            plan = self.choose()
        candidates = Lines(self.dir / "candidates.jsonl").read()
        self.progress.set("gather", done=len(candidates), total=len(candidates))
        return candidates, plan

    def room(self, need):
        if shutil.disk_usage(self.dir).free < need: raise Pause("space", f"It needs about {max(1, round(need / 1e9))} GB of free space to work in.")

    def copy_library(self):
        """The library as it is now, so that reading sources meanwhile changes nothing here; and without what this run isn't to use."""
        src = Path(os.environ.get("CORPUS_DIR") or yourself.REPO / "corpus") / "corpus.db"
        if self.library.exists(): return
        if not src.is_file(): raise Fail("There's no library yet: read some sources first.")
        self.progress.set("gather", note="Copying your library")
        size, tmp = src.stat().st_size, self.dir / "library.db.tmp"
        cloned = clone(src, tmp)
        self.room(size * (0.3 if cloned and not (self.settings["from"] or self.settings["leaveOut"]) else 1.3) + 5e8)  # the two lookup files, and what the steps write
        if not cloned: shutil.copyfile(src, tmp)
        os.chmod(tmp, 0o600)
        self.take_out(tmp)
        os.replace(tmp, self.library)

    def take_out(self, library):
        """Takes out of the run's copy of the library what's not to be used, so that no step can come to it: everything with the
        people left out, and everything from before the first year."""
        with closing(quick(library)) as db:
            theirs = self.forget(db)
            old = 0
            if self.settings["from"]:
                db.create_function("canon", 1, yourself.index.canon, deterministic=True)
                old = db.execute("delete from records where coalesce(canon(ts), '') < ?", (f"{self.settings['from']}-01-01T12",)).rowcount  # noon in UTC: by then it's the new year everywhere
            db.commit()
        if theirs or old: log(f"Left out {theirs:,} records with the people left out, and {old:,} from before the first year.")

    def find_known(self):
        """The lookup file (sqlview.build)."""
        if self.known.exists(): return
        new = self.dir / "known_new.db"
        yourself.build(new)
        os.replace(f"{new}.json", f"{self.known}.json")  # which library it's for: yourself.reply checks
        os.replace(new, self.known)

    def forget(self, db):
        """Deletes every record with the people left out: each chat they're in, whole, a group's too; and whatever else they
        wrote or are in: their mail, calls, events, photos, contact cards. They're known by the names and addresses their chats
        with you have, and by what's on their cards, so on another app they're most likely found as well. Returns how many."""
        left = set(self.settings["leaveOut"])
        if not left: return 0
        plain = lambda s: " ".join(build_sft.BIDI.sub("", s or "").casefold().split())
        digits = lambda s: re.sub(r"\D", "", s)[-10:]
        names, handles, chats = set(), set(), set()
        for source, thread, author, title in db.execute("select source, thread, max(case when lower(is_me) in ('0', 'false') then author end), max(thread_name) from records "
                                                        "where kind = 'message' and thread != '' group by source, thread"):
            if yourself.person_id(source, thread) in left:
                chats.add((source, thread))
                names |= {plain(y) for x in (author, title) if build_sft.is_name(x) for y in (x, build_sft.label(x))} - {"", plain(self.name)}
                handles |= {h for h in (author, title, yourself.handle_of(source, thread)) if h}
        for title, text in db.execute("select title, text from records where kind = 'contact'"):
            if plain(title) in names: handles |= set(re.findall(r"[^\s@:]+@[^\s@]+\.\w+|\+?\d[\d ().-]{6,}\d", text or ""))
        phones = {digits(h) for h in handles if "@" not in h and len(digits(h)) >= 7}
        written = {n for n in names if " " in n} | {plain(h) for h in handles if "@" in h}  # found inside other words too
        about = re.compile("|".join(rf"(?<!\w){re.escape(x)}(?!\w)" for x in sorted(written))) if written else None

        @functools.cache
        def has(s):
            s = plain(s)
            return any(x.strip() in names or digits(x) in phones for x in s.split(",")) or bool(about and about.search(s))
        rows = []
        for i, source, kind, thread, sent, *said in db.execute("select rowid, source, kind, thread, case when kind in ('email', 'event') then meta end, author, participants, title, thread_name from records"):
            if any(map(has, filter(None, (*said, thread)))) or sent and about and about.search(plain(sent)):
                rows.append((i,))
                if thread and kind in ("message", "reaction", "email"): chats.add((source, thread))
        db.executemany("delete from records where rowid = ?", rows)
        db.executemany("delete from records where source = ? and thread = ? and kind in ('message', 'reaction', 'email')", chats)
        return db.total_changes

    def replies(self, con, person):
        """Your typed replies in one chat, by the research's rules for what's typed and what's a reply (build_sft.decide):
        not a link, a paste, a photo's caption, a tapback, a code. Each with its time as the library has it, and its day there."""
        rows = con.execute("select id, source, thread, thread_name, participants, author, case lower(is_me) when 'true' then '1' when 'false' then '0' else is_me end, ts, text, meta from records "
                           "where kind = 'message' and source = ? and thread = ? order by ts", (person["source"], person["thread"])).fetchall()
        times = {r[0]: r[7] for r in rows}
        days, starts = zones_by_day(con)
        zones = build_sft.Zones(days, self.zone, starts)
        out = []
        for c in build_sft.decide(build_sft.load(con, self.name, rows=rows)[0], self.name, zones, None, SEED)[0].values():
            msgs = c["msgs"]
            if not msgs or msgs[0]["group"]: continue
            local = lambda t: t.astimezone(zones.zone(t)).date().isoformat()
            for b in c["bursts"]:
                if b["target"] is None or b["k"] < KNOWN: continue
                words = len([w for w in re.sub(r"https?://\S+|\[[^\]]*\]", " ", b["target"]).split() if re.search(r"\w", w)])
                day = local(b["start"])
                if words < 3: continue
                first = b["burst"][len(b["lead"])]["id"]
                out.append(dict(id=short_id(person["source"], person["thread"], first), at=times[first], day=day, zone=zones.zone(b["start"]).key, words=words, reply=b["target"],
                                before=sorted({local(m["at"]) for m in msgs[max(0, b["k"] - BEFORE):b["k"]]}), person={k: person[k] for k in ("id", "name", "source", "thread", "chat")}))
        return out

    def choose(self):
        """The held-out weeks, the replies to pick from, the lookups without those weeks, and who practices with you when."""
        people = [p for p in yourself.people(iso(dt.datetime.now(dt.timezone.utc))) if p["count"]]
        pool = []
        with closing(yourself.ro(self.library)) as con:
            for i, p in enumerate(people):
                self.progress.set("gather", done=i, total=len(people), note="Reading your chats")
                pool += self.replies(con, p)
        t, share = self.targets, max(SHARE, 1.5 / max(1, len({x["person"]["id"] for x in pool})))
        weeks = held_weeks(pool, t["check"] * HELD_POOL)
        days = [dt.date.fromordinal(w * 7 + 1 + i) for w in weeks for i in range(7)]
        held, near = {d.isoformat() for d in days}, {(d + i * DAY).isoformat() for d in days for i in (-1, 0, 1)}  # a day more each side: times are in several zones
        self.near = near
        inside = spread([x for x in pool if x["day"] in held], t["check"] * HELD_POOL, share)
        outside = spread([x for x in pool if x["day"] not in near and not near.intersection(x["before"])], t["moments"] * POOL, share)
        tmp = self.dir / "known_train.db.tmp"
        if not clone(self.known, tmp): shutil.copyfile(self.known, tmp)
        with closing(quick(tmp)) as db:
            db.execute("create temp table near(day text primary key) without rowid")
            db.executemany("insert into temp.near values (?)", [(d,) for d in near])
            db.execute("delete from known where substr(at, 1, 10) in (select day from temp.near) or substr(known_from, 1, 10) in (select day from temp.near)")
            db.commit()
        os.replace(tmp, self.known_train)
        answered = {x["person"]["id"] for x in pool}  # not a business, a bot, or a chat with yourself: those have no replies to learn from
        practice = self.plan_practice([p for p in people if p["id"] in answered], pool)
        rows = [dict({k: v for k, v in x.items() if k != "before"}, held=h) for h, xs in ((True, inside), (False, outside)) for x in xs]
        save(self.dir / "candidates.jsonl", b"".join(json.dumps(r, ensure_ascii=False).encode("utf-8", "surrogatepass") + b"\n" for r in rows))
        plan = dict(held=sorted(held), near=sorted(near), practice=practice, replies=len(pool), people=len(people))
        log(f"{len(pool):,} replies in {len(people):,} chats. {len(outside):,} to pick from, and {len(inside):,} in {len(weeks)} weeks held out for the check. "
            f"{len(practice['chats'])} practice conversations with {len({c['person']['id'] for c in practice['chats']})} people"
            + (f" (few have much history, so {practice['needs'][0]} messages were enough)." if practice["relaxed"] else "."))
        save(self.dir / "plan.json", plan)
        return plan

    def plan_practice(self, people, pool):
        """Who practices with you, when, and about what. The clocks are evenings at seven, spread over the years there's someone
        with enough history at, none near a held-out week; the people at each are those played least so far."""
        want, here = self.targets["chats"], ZoneInfo(self.zone)
        first = min((x["day"] for x in pool), default=None)
        people = [p for p in people if p["count"] >= HISTORY[-1][0]]
        times = {(p["source"], p["thread"]): ([], []) for p in people}  # when each message was, and each of yours, in order
        with closing(yourself.ro(self.known_train)) as con:
            for source, thread, at, me in con.execute("select source, thread, at, is_me from known where kind = 'message' and is_me is not null"):
                if (source, thread) in times:
                    times[source, thread][0].append(at)
                    if me: times[source, thread][1].append(at)
        for every, mine in times.values():
            every.sort()
            mine.sort()
        people = [p for p in people if times[p["source"], p["thread"]][0]]

        def ready(clock, needs):
            at, four_months = yourself.index.canon(iso(clock)), yourself.index.canon(iso(clock - 122 * DAY))
            out = {}
            for p in people:
                every, mine = times[p["source"], p["thread"]]
                n = bisect.bisect_left(every, at)
                if n >= needs[0] and bisect.bisect_left(mine, at) >= needs[1] and (recent := n - bisect.bisect_left(every, four_months)) >= needs[2]:
                    if p["name"] not in out or recent > out[p["name"]][0]: out[p["name"]] = recent, p  # one chat a name: the one on now
            return [p for _, p in out.values()]
        days = []
        if people:
            last = min(max(every[-1] for every, _ in times.values() if every)[:10], dt.date.today().isoformat())
            day, end = dt.date.fromisoformat(first), dt.date.fromisoformat(last)
            step = max(1, (end - day).days // 700)
            while day < end:
                if not any((day - i * DAY).isoformat() in self.near for i in range(4)): days.append(dt.datetime(day.year, day.month, day.day, 19, tzinfo=here))
                day += step * DAY
        needs, there = HISTORY[0], {}
        for needs in HISTORY:
            there = {d: ps for d in days if (ps := ready(d, needs))}
            if len({p["id"] for ps in there.values() for p in ps}) >= min(4, len(people)): break
        chats, used = [], collections.Counter()
        if there:
            busiest = max(map(len, there.values()))
            good = [d for d in there if len(there[d]) >= min(4, busiest)]
            clocks = max(1, min(len(good), math.ceil(want / A_CLOCK)))
            good = [good[int((i + random.Random(f"{SEED}:{i}").random()) * len(good) / clocks)] for i in range(clocks)]
            random.Random(SEED).shuffle(good)  # whichever part of them gets done is spread over the years
            topics = train_grade.words("topics").split("\n")
            random.Random(SEED).shuffle(topics)
            at = {d: collections.Counter() for d in good}
            for i in range(want):
                clock = good[i % clocks]
                free = [p for p in there[clock] if at[clock][p["id"]] < len(SHAPES)]
                if not free: continue
                p = min(free, key=lambda p: (at[clock][p["id"]], used[p["id"]], short_id(SEED, i, p["id"])))
                shape = SHAPES[(used[p["id"]] + i // clocks) % len(SHAPES)]
                while any(c["clock"] == iso(clock) and c["person"]["id"] == p["id"] and c["shape"] == shape for c in chats): shape = SHAPES[(SHAPES.index(shape) + 1) % len(SHAPES)]
                chats.append(dict(id=f"p{i + 1}", clock=iso(clock), person={k: p[k] for k in ("id", "name", "source", "thread", "chat")}, shape=shape,
                                  **(dict(topic=topics[i % len(topics)]) if shape == "topic" else {})))
                at[clock][p["id"]] += 1
                used[p["id"]] += 1
        return dict(needs=needs, relaxed=needs != HISTORY[0], chats=chats)

    # ---------------------------------------------------------------- 2 pick

    def pick(self, candidates):
        """The moments to learn from, and the ones to check it on: replies where you decided something, or said what you think."""
        lines = Lines(self.dir / "verdicts.jsonl")
        judged = {v["id"]: v for v in lines.read()}
        held, rest = [c for c in candidates if c["held"]], [c for c in candidates if not c["held"]]
        batches = lambda xs: [xs[i:i + BATCH] for i in range(0, len(xs), BATCH)]
        good = lambda v: v.get("keep") is True and v.get("strength") in (2, 3)

        def found(batch): return [judged[c["id"]] for c in batch] if all(c["id"] in judged for c in batch) else None

        def do(batch):
            shown = []
            with closing(self.open(not batch[0]["held"])) as con:
                for i, c in enumerate(batch, 1):
                    job = dict(name=self.name, zone=c["zone"], person=c["person"], at=c["at"], turns=[])
                    hist, group, _ = yourself.history(con, c["person"], c["at"], c["zone"], self.name)
                    chat = train_grade.said(yourself.messages(job, hist, group, lambda z: ""), self.name, 30)
                    shown.append(f"### CANDIDATE c{i}\nTHE CHAT (its last 30 lines before {self.name} replied):\n{chat}\n\nWHAT {self.name.upper()} WROTE:\n{c['reply']}")
            user = "\n\n".join(shown) + "\n\nWrite one JSON object per line, one for each candidate, in order."
            said = {}
            for n in range(2):  # one that came back without all of them is asked for once more
                said |= {str(v.get("id")): v for v in train_grade.objects(self.codex.ask("pick", batch[0]["id"], train_grade.fill(train_grade.words("pick"), name=self.name), user, n)) if isinstance(v.get("keep"), bool)}
                if len(said) >= len(batch): break
            out = [dict(said.get(f"c{i}") or dict(keep=False, why_not="no answer"), id=c["id"]) for i, c in enumerate(batch, 1)]
            lines.add(*(v for v in out if v["id"] not in judged))
            return out

        def failed(batch, why):
            out = [dict(id=c["id"], keep=False, why_not=why) for c in batch]
            lines.add(*(v for v in out if v["id"] not in judged))
            return out
        worth = lambda vs: sum(map(good, vs))
        want_held, want = math.ceil(self.targets["check"] * OVERPICK), self.targets["moments"]
        a, b = batches(held), batches(rest)
        whole = self.counted(len(held) + len(rest), want_held + want, likely=3)
        so_far = [0, 0]

        def tell(size):
            def told(finished, worth):
                whole(so_far[0] + finished * BATCH, so_far[1] + min(worth, size))
            return told
        first = self.each(a, do, found, failed, worth=worth, need=want_held, tell=tell(want_held))
        so_far = [len(held), min(want_held, sum(map(worth, first)))]
        second = self.each(b, do, found, failed, worth=worth, need=want, tell=tell(want))
        by_id = {c["id"]: c for c in candidates}
        moments = lambda got, most: [dict(by_id[v["id"]], **{k: v.get(k) for k in ("kind", "situation", "decision", "values", "misaligned", "private_facts", "strength")}) for vs in got for v in vs if good(v)][:most]
        kept, checks = moments(second, want), moments(first, want_held)
        log(f"{len(kept):,} moments to learn from and {len(checks)} to check it on, out of {sum(map(len, first + second)):,} read.")
        return kept, checks

    # ---------------------------------------------------------------- 3 write

    def write(self, moments):
        """Codex's reply to each moment, as you; kept as an example when it makes your call, in your voice."""
        lines = Lines(self.dir / "written.jsonl")
        done = {r["id"]: r for r in lines.read()}

        def do(m):
            with closing(self.open(True)) as con:
                msgs, n, real = self.chat(con, m["person"], m["at"], m["at"], m["zone"])
                said, draft, reply, to_the_limit = self.answer("write", m["id"], msgs, m["person"], m["at"], n, real)
                g = self.graded("judge", "write", m["id"], m, reply, msgs, con) if reply else None
            kept = bool(g) and g["match"] in train_grade.SAME_CALL and g["style"] >= train_grade.YOUR_VOICE["judge"] and not to_the_limit
            row = dict(id=m["id"], at=m["at"], person=m["person"]["id"], kept=kept, grade=g, draft=draft, reply=reply)
            if kept: row["messages"], row["train_from"] = you_model.example(msgs, said, reply)
            lines.add(row)
            return row

        def failed(m, why):
            lines.add(row := dict(id=m["id"], kept=False, failed=why))
            return row
        want = self.targets["decisions"]
        out = self.each(moments, do, lambda m: done.get(m["id"]), failed, worth=lambda r: r["kept"], need=want, tell=self.counted(len(moments), want, likely=3))
        kept = [r for r in out if r["kept"]]
        log(f"{len(kept):,} of {len(out):,} moments became examples.")
        return kept

    # ---------------------------------------------------------------- 4 practice

    def practice(self):
        """Conversations between you and people you text, both sides Codex; each of your replies is an example."""
        lines = Lines(self.dir / "practice.jsonl")
        done = collections.defaultdict(dict)
        for r in lines.read(): done[r["chat"]].setdefault(r["k"], r)
        in_order = lambda turns: [turns[k] for k in sorted(turns)]

        def found(c):
            turns = in_order(done[c["id"]])
            return turns if turns and "end" in turns[-1] else None

        def failed(c, why):
            turns = done[c["id"]]
            turns[len(turns)] = row = dict(chat=c["id"], k=len(turns), kept=False, end=why)
            lines.add(row)
            return in_order(turns)
        want, chats = self.targets["practice"], self.plan["practice"]["chats"]
        told, at = self.counted(len(chats), want, likely=1 / 5), [0, 0]

        def tell(*finished):
            """A conversation takes minutes, so its replies count as they come, not only once it's over."""
            if finished: at[:] = finished
            told(at[0], max(at[1], min(want - 1, sum(t["kept"] for turns in list(done.values()) for t in list(turns.values())))))
        for c in chats: done[c["id"]]  # there before several look at once
        out = self.each(chats, lambda c: in_order(self.converse(c, lines, done[c["id"]], tell)), found, failed, worth=lambda turns: sum(t["kept"] for t in turns), need=want, tell=tell)
        kept = [t for turns in out for t in turns if t["kept"]][:want]
        log(f"{len(kept):,} replies from {len(out)} practice conversations.")
        return kept

    def converse(self, c, lines, turns, tell):
        """One practice conversation, a line a turn, going on after the turns there are. Fills in `turns`, telling after each."""
        person, clock = c["person"], build_sft.instant(c["clock"])
        with closing(self.open(True)) as con:
            _, _, zones = yourself.history(con, person, c["clock"], self.zone, self.name)
            n, real = revise.reference(con, zones, person["source"], person["thread"], c["clock"], recent=150, older=100, name=self.name)
            system = train_grade.fill(train_grade.words(f"friend_{c['shape']}"), name=self.name, person=person["name"], older=min(100, max(0, n - 150)), recent=min(150, n), prompt=c.get("topic", ""),
                                      asks=self.asks(con, person, c["clock"]), now=f"{(t := clock.astimezone(ZoneInfo(self.zone))):%A, %B} {t.day}, {t.year}, {t.hour % 12 or 12}:{t:%M %p}")
            head = f"Your real messages with {self.name}" + (f" ({len(real):,} of {n:,} messages, {real[0][1:11]} to {real[-1][1:11]}):\n" + "\n".join(real) if real else ":\n(none)")
            so_far = [dict(at=turns[k]["at"], texts=[dict(text=x, at=turns[k]["at"]) for x in turns[k]["texts"]], reply=turns[k]["reply"]) for k in sorted(turns)]
            for k in range(len(turns), TURNS):
                texts, over = [], False
                if k or c["shape"] != "first":
                    said = [line for t in so_far for line in [f"{person['name']}: {x['text']}" for x in t["texts"]] + [f"{self.name}: {x}" for x in t["reply"].split("\n") if x.strip()]]
                    texts, over = self.friend(self.codex.ask("practice", f"{c['id']}:{k}", system, f"{head}\n\nThe chat today so far:\n" + ("\n".join(said) or "(nothing yet: you text first)") + "\n\nYour next text:"), person["name"])
                    if not texts:
                        turns[k] = dict(chat=c["id"], k=k, kept=False, end="nothing more to say")
                        lines.add(turns[k])
                        break
                at = iso(clock + dt.timedelta(minutes=2 * k + 1))
                so_far.append(dict(at=at, texts=[dict(text=x, at=at) for x in texts]))
                msgs, m, shown = self.chat(con, person, c["clock"], at, self.zone, so_far)
                exchange, draft, reply, to_the_limit = self.answer("practice", f"{c['id']}:{k}", msgs, person, at, m, shown)
                row = dict(chat=c["id"], k=k, at=at, texts=texts, draft=draft, reply=reply, kept=bool(reply) and not to_the_limit)
                if row["kept"]: row["messages"], row["train_from"] = you_model.example(msgs, exchange, reply)
                if over or not reply or k == TURNS - 1: row["end"] = "over" if over else "no reply" if not reply else "long enough"
                lines.add(row)
                turns[k], so_far[-1]["reply"] = row, reply
                tell()
                if "end" in row: break
        return turns

    @staticmethod
    def friend(text, name):
        """What they text, one a line, without a label of their own; and whether that ends it."""
        texts = [re.sub(r"^" + re.escape(name) + r":\s*", "", x.strip()) for x in text.strip().split("\n") if x.strip()]
        return [build_sft.mask(x)[0] for x in texts if x and x != "END"], "END" in texts

    def asks(self, con, person, before):
        """In how many of 10 turns they ask you something, going by the chat's last 400 messages. A turn is what one side
        sends before the other does, or before six quiet hours."""
        rows = con.execute("select ts, lower(is_me) in ('1', 'true'), text from records where kind = 'message' and source = ? and thread = ? and text != '' and ts < ? order by ts desc limit 400",
                           (person["source"], person["thread"], before)).fetchall()[::-1]
        turns, was = [], None
        for ts, me, text in rows:
            t = build_sft.instant(ts)
            if turns and turns[-1][0] == me and (t - was).total_seconds() <= 6 * 3600: turns[-1][1].append(text)
            else: turns.append((me, [text]))
            was = t
        theirs = [any(ASKS.search(x) for x in xs) for me, xs in turns if not me]
        return min(9, max(1, round(10 * sum(theirs) / len(theirs)))) if theirs else 3

    # ---------------------------------------------------------------- 5 train

    def train(self, decisions, talks):
        try:
            if not (self.dir / "train.jsonl").exists(): self.build(decisions, talks, inkling.Format())
            rows = Lines(self.dir / "train.jsonl").read()
            if not rows: raise Fail("There weren't enough good examples to learn from. A longer span of years, or fewer people left out, gives it more.")
            told = lambda k, of, cost: (emit(type="train", k=k, cost=round(cost, 4)), self.progress.set("train", done=k, total=of))
            self.codex.training = True
            path, steps, cost = train_tune.Tune(self.job["id"], {r["id"]: (r["messages"], r["train_from"]) for r in rows}, self.settings, Lines(self.dir / "train_log.jsonl"),
                                                told, lambda note: self.progress.set("train", note=note), self.most).go()
            self.codex.training = False
            if LEAVING.is_set(): raise Pause("you", "")
        except inkling.Trouble as t:
            raise Fail({"gone": "Your Tinker key can't train this model.", "refused": "Your Tinker key can't train this model.", "packages": "This copy of Homecoming can't train."}.get(t.kind, "Tinker refused the training."), raw=t.detail) from t
        self.progress.set("train", done=steps, total=steps)
        return path, steps, cost, {kind: sum(r["id"].startswith(kind) for r in rows) for kind in ("decision", "practice")}

    def build(self, decisions, talks, form):
        """train.jsonl and val.jsonl. The held-out weeks were never in sight, but an example is dropped all the same if a reply
        it will be checked on is in it, word for word, and so is any line of your real messages from those weeks. Not for what
        you also said at other times, though."""
        secret = self.said_only_then({x.strip() for m in self.checks for x in m["reply"].split("\n") if len(x.strip()) >= 20})
        rows, why = [], collections.Counter()
        for i, r in [(f"decision:{r['id']}", r) for r in decisions] + [(f"practice:{r['chat']}:{r['k']}", r) for r in talks]:
            messages = [dict(m, content=build_sft.mask(m["content"])[0]) for m in r["messages"]]
            messages[0] = dict(messages[0], content=self.without_held(messages[0]["content"]))
            if any(x in m["content"] for m in messages for x in secret): why["with a held-out reply in them"] += 1
            elif len(form.tokens(messages, r["train_from"])[0]) > inkling.CONTEXT: why["too long"] += 1
            else: rows.append(dict(id=i, messages=messages, train_from=r["train_from"]))
        aside = [int(short_id(r["id"]), 16) % 20 == 0 for r in rows]
        if all(aside): aside = [False] * len(rows)
        whole = lambda flag: b"".join(json.dumps(r, ensure_ascii=False).encode("utf-8", "surrogatepass") + b"\n" for r, a in zip(rows, aside) if a == flag)
        save(self.dir / "val.jsonl", whole(True))
        save(self.dir / "train.jsonl", whole(False))
        log(f"{len(rows) - sum(aside):,} examples to train on, {sum(aside)} set aside." + "".join(f" Dropped {n} {w}." for w, n in why.items()))

    def said_only_then(self, lines):
        """The lines nobody wrote outside the held-out weeks. What you say all the time ("don't send it tonight") is in many
        examples, and gives nothing away."""
        lines = set(lines)
        with closing(self.open(True)) as con:
            for (text,) in con.execute("select text from records where kind = 'message' and length(text) >= 20"):
                lines -= {x for x in lines if x in text}
        return lines

    def without_held(self, system):
        """The instructions without your real messages' lines from the held-out weeks, and the count over them put right."""
        lines = system.split("\n")
        keep = [x for x in lines if not (you_model.REAL_LINE.match(x) and x[1:11] in self.held)]
        if len(keep) == len(lines): return system
        shown = [x for x in keep if you_model.REAL_LINE.match(x)]
        head = lambda m: f"REAL ({len(shown):,} of {m.group(1)} messages, {shown[0][1:11]} to {shown[-1][1:11]}):" if shown else "REAL:"
        return re.sub(r"(?m)^REAL \([\d,]+ of ([\d,]+) messages, \S+ to \S+\):$", head, "\n".join(keep), count=1)

    # ---------------------------------------------------------------- 6 check

    def check(self, path, steps, cost, counts):
        """Your model and Codex on moments from the held-out weeks. Codex's reply is the one Query a Past You gives today, from
        the same code; each is graded on the call and on the voice, one message each."""
        lines = Lines(self.dir / "check.jsonl")
        done = {r["id"]: r for r in lines.read()}
        price = {k: 0 if self.settings["speed"] == "free" else v for k, v in inkling.PRICE.items()}
        spent = Lines(self.dir / "train_log.jsonl")  # each reply's cost, as it's made: it's paid for, whatever comes of the moment
        writer = Trained(path, price, lambda cost: spent.add(dict(sampled=cost)))
        here = threading.local()
        yourself.asker = lambda: (here.call, ["reply"])
        yourself.emit = lambda **_: None

        def do(m):
            job = dict(name=self.name, zone=m["zone"], person=m["person"], since=m["at"], at=m["at"], turns=[], revise=True)
            with closing(self.open(False)) as con:
                msgs, _, _ = self.chat(con, m["person"], m["at"], m["at"], m["zone"])
                key = Codex.key("check", m["id"], "yours", path)
                yours = self.codex.kept.get(key)
                if yours is None:
                    lib = self.lookups(m["at"], False)
                    try: yours = you_model.answer(self.name, msgs, lib, writer, yourself.SETUP, observe=lambda *_, **__: None)
                    finally: lib.con.close()
                    self.codex.keep(key, yours)
                here.call = lambda system, user: (self.codex.ask("check", m["id"], system, user), 0)
                codex = yourself.reply(job, self.known)
                grades = {}
                for who, text in (("yours", yours), ("codex", codex)):
                    if not text.strip(): grades[who] = dict(match="none", style=1)  # nothing sent: not your call, nor your voice
                    else: grades[who] = {k: v for which in ("judge_call", "judge_style") for k, v in (self.graded(which, "check", f"{m['id']}:{who}", m, text, msgs, con) or {}).items()}
                hist, _, _ = yourself.history(con, m["person"], m["at"], m["zone"], self.name)
            row = dict(id=m["id"], at=m["at"], good=all({"match", "style"} <= set(g) for g in grades.values()), grades=grades,
                       chat=[dict(who=h["who"], text=h["text"]) for h in hist[-6:]], real=m["reply"], yours=yours, codex=codex)
            lines.add(row)
            return row

        def failed(m, why):
            lines.add(row := dict(id=m["id"], good=False, failed=why))
            return row
        want = self.targets["check"]
        out = self.each(self.checks, do, lambda m: done.get(m["id"]), failed, worth=lambda r: r["good"], need=want, tell=self.counted(len(self.checks), want))
        rows = [r for r in out if r["good"]]
        return self.finish(rows, path, steps, cost + sum(r.get("sampled", 0) for r in spent.read()), counts)

    def finish(self, rows, path, steps, cost, counts):
        def marks(g): return g["match"] in train_grade.SAME_CALL, g["style"] >= train_grade.YOUR_VOICE["judge_style"]
        def score(who):
            got = [marks(r["grades"][who]) for r in rows]
            share = lambda xs: round(sum(xs) / len(got), 4)
            return dict(both=share([c and v for c, v in got]), call=share([c for c, _ in got]), voice=share([v for _, v in got]))
        people = {m["id"]: m["person"] for m in self.checks}
        compare = []
        for r in rows:
            plain = them(people[r["id"]])
            compare.append(dict(id=r["id"], at=r["at"], chat=[dict(x, text=plain(x["text"])) for x in r["chat"]], real=plain(r["real"]), yours=plain(r["yours"]), codex=plain(r["codex"])))
        save(self.dir / "compare.json", compare)
        model = dict(id=self.job["id"], trainedAt=iso(dt.datetime.now(dt.timezone.utc)), path=path, settings=self.settings, examples=dict(decisions=counts["decision"], practice=counts["practice"]),
                     steps=steps, cost=round(cost, 2), checked=len(rows), **(dict(scores=dict(yours=score("yours"), codex=score("codex"))) if rows else {}))
        save(self.dir / "result.json", model)  # last: with it, the run is done
        return model


class Trained:
    """The trained model, for the check: write(messages) -> text, telling paid() what it cost. Trouble at Tinker is waited out,
    or pauses the run, as in training."""

    def __init__(self, path, price, paid):
        self.path, self.price, self.paid, self.made, self.lock = path, price, paid, None, threading.Lock()

    def __call__(self, messages):
        messages = [dict(m, content=build_sft.mask(m["content"])[0]) for m in messages]  # as yourself.py sends them
        def do():
            with self.lock: self.made = self.made or inkling.Writer(self.path, seconds=600)
            return self.made(messages)
        try: text = train_tune.steady("a reply from your model", do)
        except inkling.Trouble as t:
            if t.kind == "refused": raise Pause(*train_tune.PAUSES["key"]) from t
            if t.kind != "gone": raise
            raise Fail("The model it trained isn't at Tinker any more. Delete this training and start again.") from t
        self.paid((self.made.format.prompt(messages).length * self.price["prefill"] + (len(text) / 3 + 5) * self.price["sample"]) / 1e6)
        return text


COMMON = set("will may mark art hope joy faith rose dawn june april august summer sky star penny bill drew chase grant chance rich max miles guy buddy angel "
             "mom dad mama papa sis bro the and for you not but are was his her him she new old big best from work home gym".split())  # names that are also words: only as a name


def them(person):
    """text -> the text without this person's name: "Them" in its place. A part of the name that's also a word goes only where
    it's written as a name."""
    whole = sorted({x for x in (person["name"], person["chat"]) if x and len(x) > 1}, key=len, reverse=True)
    parts = {p for x in whole for p in re.findall(r"[^\W\d_]{2,}", x)}
    say = [rf"(?i:{re.escape(x)})" for x in whole] + [re.escape(p) if p.casefold() in COMMON else rf"(?i:{re.escape(p)})" for p in sorted(parts, key=len, reverse=True)]
    names = re.compile(r"(?<!\w)(?:" + "|".join(say) + r")(?!\w)") if say else None
    return lambda text: names.sub("Them", text) if names else text


# ---------------------------------------------------------------- the commands

def failed(e, step):
    """Says why it can't go on: in words to show when it's something to act on, and what broke, for the app's errors.log."""
    text, raw = (str(e), e.raw) if isinstance(e, Fail) else ("", where(e))
    emit(type="error", text=text, **(dict(raw=f"{step}: {raw}") if raw else {}))


def run(folder, most=math.inf):
    folder = Path(folder).resolve()
    os.umask(0o077)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(folder, 0o700)
    only = os.open(folder / "lock", os.O_RDWR | os.O_CREAT, 0o600)
    for i in range((SAVING + 10) * 5):  # the one before may still be on its way out, saving its place
        try: fcntl.flock(only, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError: time.sleep(0.2)
        else: break
    else: raise Fail("This training is already running.")
    job = load(folder / "job.json")
    if not job:
        line = sys.stdin.buffer.readline()
        if not line: leave(0)
        job = json.loads(line)
        if not (job.get("name") or "").strip(): raise Fail("It doesn't know your name yet, and everything it learns starts with who you are. Add your name in General first.")
        save(folder / "job.json", job)
    r = Run(folder, job, most)
    r.codex.listen()
    code = 1
    try:
        made = r.go()
        r.progress.flush()
        emit(type="done", model=made)
        code = 0
    except Exception as e:  # noqa: BLE001  (sorted here)
        pause = e if isinstance(e, Pause) else no_space() if full(e) else None
        if pause:
            r.codex.stop(pause)
            r.codex.settle()  # what was already asked may still come back
            code = 0
        r.progress.flush()
        if pause: emit(type="pause", why=pause.why, text=pause.text, **pause.more)
        else: failed(e, r.step)
    leave(code)


def survey():
    """How much there is to learn from: the replies you typed a year, and the people you text, most first. One pass over the
    messages, with nothing read of them but how they begin: a reply is a run of your messages no more than two minutes apart
    and with none of theirs between, with something typed in it."""
    out = dict(years=[], people=[], updatedAt=iso(dt.datetime.now(dt.timezone.utc)))
    if not yourself.DB.is_file(): return out
    src = yourself.chat_sources()
    chats = {}  # (source, thread) → [someone else in it, whether there are more, title, messages, each one's second times four (two more when it's yours, one more when it was typed)]
    with closing(yourself.ro(yourself.DB)) as con:
        for source, thread, author, at, title in con.execute(
                "select source, thread, case when lower(is_me) in ('1', 'true') then null else coalesce(author, '') end, "
                "unixepoch(ts) * 4 + case when lower(is_me) in ('1', 'true') then 2 + (text != '' and substr(text, 1, 1) != '[' and substr(text, 1, 4) != 'http') else 0 end, thread_name from records "
                f"where kind = 'message' and source in ({','.join('?' * len(src))}) and thread != ''", src):
            c = chats.get((source, thread))
            if c is None: c = chats[source, thread] = [None, False, "", 0, []]
            c[3] += 1
            if title and title > c[2]: c[2] = title
            c[4].append(at or (2 if author is None else 0))
            if author is None: continue
            if c[0] is None: c[0] = author
            elif author != c[0]: c[1] = True
    starts = [int(dt.datetime(y, 1, 1, tzinfo=dt.timezone.utc).timestamp()) for y in range(1971, dt.date.today().year + 2)]
    years, people = collections.Counter(), []
    for (source, thread), (author, more, title, n, said) in chats.items():
        if author is None or more or thread.endswith(("@g.us", "@chatroom")) or author in build_sft.BOTS: continue
        name = author if build_sft.is_name(author) else title
        if not build_sft.is_name(name): continue  # as yourself.people has it
        last, counted, theirs, mine = -build_sft.BURST_GAP * 9, False, collections.Counter(), 0
        for at in sorted(said, key=lambda x: x // 4):
            if not at & 2:
                counted = False
                continue
            mine += 1
            if at // 4 - last > build_sft.BURST_GAP: counted = False
            last = at // 4
            if at & 1 and not counted: counted, theirs[1970 + bisect.bisect_right(starts, last)] = True, theirs[1970 + bisect.bisect_right(starts, last)] + 1
        years += theirs
        people.append(dict(id=yourself.person_id(source, thread), name=build_sft.label(name), messages=n, yours=mine, replies=dict(sorted(theirs.items())),
                           practice=n >= HISTORY[0][0] and mine >= HISTORY[0][1]))
    out["years"] = [dict(year=y, replies=years[y]) for y in sorted(years)]
    out["people"] = sorted(people, key=lambda p: (-p["messages"], p["name"].casefold()))
    return out


def check_key():
    try: train_tune.settled(lambda: train_tune.result(inkling.service().create_rest_client().get_server_capabilities()), 30)
    except inkling.Trouble as t:
        texts = {"key": "Tinker didn't accept this key. Copy it again from Tinker's page.", "balance": "This key works, but the account has no balance. Add some at Tinker first.",
                 "packages": "This copy of Homecoming can't train.", "busy": "Tinker isn't answering. Try again in a few minutes.", "network": str(t)}
        return dict(ok=False, text=texts.get(t.kind, "The key couldn't be checked. Try again in a few minutes."))
    return dict(ok=True)


def delete(paths):
    out = dict(deleted=0, failed=0, refused=0)  # refused: of the failed, those this key may not delete
    for path in paths:
        try: train_tune.settled(lambda: train_tune.result(inkling.service().create_rest_client().delete_checkpoint_from_tinker_path(path)), 60)
        except inkling.Trouble as t:
            if t.kind != "gone":  # gone already is what was wanted
                out["failed"] += 1
                out["refused"] += t.kind == "refused"
                continue
        out["deleted"] += 1
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("command", choices=("run", "survey", "check-key", "delete"))
    p.add_argument("--dir")
    p.add_argument("--most", type=float, default=math.inf, help="dollars at Tinker agreed to: it asks before training for more")
    a = p.parse_args()
    warnings.simplefilter("ignore")
    sys.excepthook = lambda kind, e, tb: print(where(e), file=sys.stderr)  # never the words of an error: they could quote a message
    threading.excepthook = lambda x: print(where(x.exc_value), file=sys.stderr)
    if a.command == "run":
        if not a.dir: p.error("run needs --dir")
        try: return run(a.dir, a.most)
        except Exception as e:  # noqa: BLE001
            if full(e):
                emit(type="pause", why="space", text=no_space().text)
                leave(0)
            failed(e, "start")
        leave(1)
    print(json.dumps(survey() if a.command == "survey" else check_key() if a.command == "check-key" else delete(json.loads(sys.stdin.read()).get("paths") or [])), flush=True)
    leave(0)


if __name__ == "__main__":
    main()
