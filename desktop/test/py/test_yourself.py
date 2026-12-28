"""Tests for desktop/py/yourself.py (Query a Past You), run as the app runs it: a subprocess per step over a small made-up
library (make_fixtures.ask_corpus), with this test standing in for the app's model calls."""

import json
import os
import re
import shutil
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
import zlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parents[2]
REPO = DESKTOP.parent
SCRIPT = DESKTOP / "py" / "yourself.py"
sys.path.insert(0, str(DESKTOP / "test" / "fixtures"))
import make_fixtures  # noqa: E402

GRACE = {"name": "Grace Hopper", "source": "imessage", "thread": "c1", "chat": "Grace Hopper"}
YOU_2025 = {"id": "self-2025", "name": "You on December 15, 2025", "source": "self", "app": "Another you", "thread": "", "chat": "", "self": "2025"}


class Yourself(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.ask_corpus(root / "corpus"))
        cls.known = str(root / "state" / "known.db")
        cls.env = {**os.environ, "CORPUS_DIR": str(cls.corpus), "UMP_REPO": str(REPO), "PYTHONDONTWRITEBYTECODE": "1"}
        assert cls.step("build", "--known", cls.known) == {"records": 7}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    @classmethod
    def step(cls, *args, stdin=None, env=None):
        p = subprocess.run([sys.executable, str(SCRIPT), *args], input=stdin, capture_output=True, text=True, env=env or cls.env)
        assert p.returncode == 0, p.stderr
        return json.loads(p.stdout)

    def reply(self, script, at="2026-11-18T20:01:00Z", since="2026-11-18T20:00:00Z", revise=True, known=None):
        """One reply with the model's answers scripted: (the events, the model calls as (stage, system, user))."""
        job = {"name": "Ada", "zone": "America/Los_Angeles", "person": GRACE, "since": since, "at": at, "revise": revise,
               "turns": [{"texts": [{"text": "what time was that dinner again", "at": since}], "at": at}]}
        return self.job_reply(job, script, known)

    def job_reply(self, job, script, known=None):
        events, calls, script = [], [], list(script)
        with subprocess.Popen([sys.executable, str(SCRIPT), "reply", "--known", known or self.known], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=self.env) as p:
            p.stdin.write(json.dumps(job) + "\n")
            p.stdin.flush()
            for line in p.stdout:
                e = json.loads(line)
                if e["type"] != "model":
                    events.append(e)
                    continue
                calls.append((e["stage"], e["system"], e["user"], e["parts"]))
                said = script.pop(0)
                p.stdin.write(json.dumps({"id": e["id"], **({"error": said[1]} if isinstance(said, tuple) else {"text": said})}) + "\n")
                p.stdin.flush()
        return events, calls

    def test_what_python_says_when_a_reply_breaks_is_for_the_log(self):
        events, _ = self.job_reply({"name": "Ada"}, [])
        self.assertEqual([(e["type"], e["text"]) for e in events], [("error", "The reply couldn't be made. Try Again.")])
        self.assertIn("KeyError: 'person'", events[0]["raw"])

    def test_the_lookup_file_follows_the_library(self):
        self.assertEqual(self.step("status", "--known", self.known), {"state": "ready"})
        self.assertEqual(self.step("status", "--known", self.known + ".none"), {"state": "missing"})
        db = self.corpus / "corpus.db"
        before = db.stat()
        os.utime(db, ns=(before.st_atime_ns, before.st_mtime_ns + 10**9))  # the library was rebuilt
        try:
            self.assertEqual(self.step("status", "--known", self.known), {"state": "stale"})
            self.assertEqual(self.reply(["hi"])[0], [{"type": "error", "text": "Your library just changed. Try again."}])
        finally:
            os.utime(db, ns=(before.st_atime_ns, before.st_mtime_ns))
        # One made by an earlier Homecoming, whose lookups covered fewer of the library's sources: made again.
        made = Path(self.known + ".json")
        was = made.read_text()
        try:
            made.write_text(json.dumps({k: v for k, v in json.loads(was).items() if k != "sources"}))
            self.assertEqual(self.step("status", "--known", self.known), {"state": "stale"})
            made.write_text(json.dumps({**json.loads(was), "sources": "0000000000000000"}))
            self.assertEqual(self.step("status", "--known", self.known), {"state": "stale"})
        finally:
            made.write_text(was)
        self.assertEqual(self.step("status", "--known", self.known), {"state": "ready"})
        empty = {**self.env, "CORPUS_DIR": str(self.corpus / "nothing")}
        self.assertEqual(self.step("status", "--known", self.known, env=empty), {"state": "no-library"})
        self.assertEqual(self.step("years", env=empty), {"years": []})
        self.assertEqual(self.step("people", "--at", "2026-11-18T20:00:00Z", env=empty), {"people": []})

    def test_people_and_years_as_of_a_time(self):
        self.assertEqual(self.step("years"), {"years": [2026]})
        now = self.step("people", "--at", "2026-11-18T20:00:00Z")["people"]
        self.assertEqual([(p["name"], p["app"], p["count"]) for p in now], [("Grace Hopper", "iMessage", 2), ("Alan Turing", "iMessage", 1)])
        # Before Alan had written, he is still listed, last, with nothing yet.
        then = self.step("people", "--at", "2026-03-05T00:00:00Z")["people"]
        self.assertEqual([(p["name"], p["count"], p["last"]) for p in then], [("Grace Hopper", 2, "2026-03-02T18:06:00Z"), ("Alan Turing", 0, None)])

    def test_the_thread_stops_at_the_time(self):
        job = {"person": GRACE, "zone": "America/Los_Angeles", "name": "Ada"}
        whole = self.step("thread", stdin=json.dumps({**job, "at": "2026-11-18T20:00:00Z"}))
        self.assertEqual([(m["who"], m["text"]) for m in whole["messages"]],
                         [("them", "Are we still on for dinner at Tasca on Friday?"), ("me", "Yes! 7:30, I booked a table.")])
        half = self.step("thread", stdin=json.dumps({**job, "at": "2026-03-02T18:05:00Z"}))
        self.assertEqual([m["who"] for m in half["messages"]], ["them"])

    def test_a_message_edited_since_is_as_it_was_then(self):
        with tempfile.TemporaryDirectory() as tmp:
            shutil.copy(self.corpus / "corpus.db", tmp)
            with closing(sqlite3.connect(f"{tmp}/corpus.db")) as con, con:
                con.execute("update records set text = 'Yes! 8:15, I moved the table.', meta = ? where text like 'Yes! 7:30%'",
                            (json.dumps({"edited": "2026-03-03T09:00:00Z", "edits": [{"at": "2026-03-02T18:06:00Z", "text": "Yes! 7:30, I booked a table."}]}),))
            last = lambda at: self.step("thread", stdin=json.dumps({"person": GRACE, "zone": "America/Los_Angeles", "name": "Ada", "at": at}), env={**self.env, "CORPUS_DIR": tmp})["messages"][-1]["text"]
            self.assertEqual(last("2026-03-03T08:59:00Z"), "Yes! 7:30, I booked a table.")
            self.assertEqual(last("2026-03-03T09:01:00Z"), "Yes! 8:15, I moved the table.")

    def test_a_reply_looks_things_up_and_is_rewritten(self):
        events, calls = self.reply(["FIND: Tasca\nSQL: select title from records where kind = 'event' order by ts", "7:30 on Friday, I booked it", "7:30 friday!\nbooked a table"])
        self.assertEqual([e["type"] for e in events], ["lookup", "lookup", "draft", "reply"])
        self.assertEqual([(e["tool"], e["rows"], e["error"]) for e in events[:2]], [("FIND", 1, None), ("SQL", 2, None)])
        self.assertIn("Dinner with Grace", events[1]["result"])
        self.assertEqual(events[2]["text"], "7:30 on Friday, I booked it")
        self.assertEqual(events[3]["text"], "7:30 friday!\nbooked a table")
        self.assertEqual([c[0] for c in calls], ["reply", "reply", "revise"])
        system, user = calls[0][1], calls[0][2]
        self.assertTrue(system.startswith("You are Ada."))
        self.assertIn("Sources: imessage (chats); documents; calendar (events); photos (photos: yours, and shared albums).", system)  # only what this library has
        self.assertIn("This chat is source 'imessage', thread 'c1'.", system)
        self.assertIn("Grace Hopper: what time was that dinner again\nNow: 2026-11-18 12:01\n\nADA:", user)
        self.assertIn("ADA:\nYes! 7:30, I booked a table.", user)  # the real thread comes first
        self.assertIn("~ title=Dinner with Grace", calls[1][2])  # what it found is in front of it on the next call
        self.assertIn("REAL (2 of 2 messages", calls[2][2])
        self.assertIn("DRAFT:\n7:30 on Friday, I booked it", calls[2][2])
        self.assertNotRegex(calls[2][1], r"\b(he|his|him)\b")
        # Each call's text in parts that join to it: the call before's, then what the lookups added (for the prompt cache).
        self.assertEqual([len(c[3]) for c in calls], [1, 2, 1])  # the rewording has instructions of its own: one part
        self.assertTrue(all("".join(c[3]) == c[2] for c in calls))
        self.assertEqual(calls[1][3][0], calls[0][2])
        self.assertTrue(calls[1][3][1].startswith("\nFIND: Tasca\nSQL: select title"))

    def test_a_past_you_knows_nothing_later(self):
        # 15 December 2025: the dinner texts (March 2026) haven't happened. No thread, no rows, no real messages to rewrite against.
        events, calls = self.reply(["FIND: Tasca\nSQL: select count(*) as n from records", "no idea what dinner you mean"], at="2025-12-15T20:01:00Z", since="2025-12-15T20:00:00Z")
        self.assertEqual([e["type"] for e in events], ["lookup", "lookup", "reply"])
        self.assertEqual(events[0]["rows"], 0)
        self.assertEqual(events[1]["result"], "~ n=0")
        self.assertNotIn("Tasca", calls[0][2])
        self.assertIn("It is now 2025-12-15 20:01 UTC", calls[0][1])
        self.assertEqual([c[0] for c in calls], ["reply", "reply"])  # nothing real with her yet: the draft is the reply

    def test_a_reply_without_the_second_pass_and_a_failed_call(self):
        events, calls = self.reply(["see you friday"], revise=False)
        self.assertEqual(events, [{"type": "reply", "text": "see you friday"}])
        self.assertEqual(len(calls), 1)
        events, _ = self.reply([("error", "Codex isn't signed in.")])
        self.assertEqual(events, [{"type": "error", "text": "Codex isn't signed in."}])

    def test_the_model_reads_only_the_view(self):
        events, _ = self.reply(["SQL: select text from main.records\nSQL: delete from records\nSQL: select text from records where text MATCH 'password'", "ok"], revise=False)
        self.assertEqual([e.get("error") for e in events[:2]], ["names another table", "not one SELECT"])
        self.assertIn("[credential]", events[2]["result"])  # a password in a text is masked before a model sees it
        self.assertNotIn("hunter2swordfish", events[2]["result"])


    # ------------------------------------------------------------ two yous (selves.py)

    def selves(self, script, turns, partner=None, revise=False, at="2026-11-18T20:01:00Z"):
        """A reply in a chat between you now and you on 15 December 2025, the slider you (now) answering."""
        job = {"name": "Ada", "zone": "America/Los_Angeles", "person": YOU_2025, "version": "now", "since": "2026-11-18T20:00:00Z",
               "other": {"version": "2025", "since": "2025-12-15T20:00:00Z"}, "at": at, "revise": revise, "turns": turns,
               **({"partner": partner} if partner is not None else {})}
        return self.job_reply(job, script)

    def test_two_yous_each_look_things_up_in_their_own_library_on_their_own_clock(self):
        events, calls = self.selves(["FIND: Tasca", "did we ever do that dinner at Tasca?\nasking for me", "FIND: Tasca", "we did! friday at 7:30"],
                                    [{"texts": [], "at": "2026-11-18T20:01:00Z"}], partner={"topic": "the dinner"}, revise=True)
        self.assertEqual([(e["type"], e.get("side")) for e in events], [("lookup", "theirs"), ("partner", None), ("lookup", None), ("reply", None)])
        self.assertEqual((events[0]["rows"], events[2]["rows"]), (0, 1))  # the dinner texts are from March 2026: after the other you's day
        self.assertEqual(events[1]["text"], "did we ever do that dinner at Tasca?\nasking for me")
        self.assertEqual(events[3]["text"], "we did! friday at 7:30")  # too few texts in this library for a sample of your style: no rewrite
        self.assertEqual([c[0] for c in calls], ["partner", "partner", "reply", "reply"])
        theirs, mine = calls[0][1], calls[2][1]
        self.assertTrue(theirs.startswith("You are Ada, on Monday, December 15, 2025. Below is a text conversation with yourself from Wednesday, "
                                          "November 18, 2026: you, almost a year from now. They have lived everything you have up to today, and "
                                          "everything since: almost a year you haven't lived yet. Of that time you know only what they tell you.\n"
                                          "- It can't really happen, but write as if it does"))
        self.assertIn("- You're texting them first. What you wanted to talk to them about: the dinner\nYour library is everything", theirs)
        self.assertIn("It is now 2025-12-15 20:01 UTC", theirs)
        self.assertTrue(mine.startswith("You are Ada, on Wednesday, November 18, 2026. Below is a text conversation with yourself from Monday, "
                                        "December 15, 2025: you, almost a year ago. They know your life up to that day and nothing after it."))
        self.assertNotIn("talk to them about", mine)
        self.assertNotIn("texting them first", mine)
        self.assertIn("It is now 2026-11-18 20:01 UTC", mine)
        self.assertFalse(any("This chat is source" in c[1] for c in calls))
        self.assertIn("Sources: imessage (chats); documents; calendar (events); photos (photos: yours, and shared albums).", theirs)
        self.assertIn("Chat: Ada in 2026 (Text Yourself, Los Angeles time)\nNow: 2025-12-15 12:01\n\nADA:", calls[0][2])
        self.assertIn("Chat: Ada in 2025 (Text Yourself, Los Angeles time)\n[2026-11-18 12:01] Ada in 2025: did we ever do that dinner at Tasca?\n"
                      "[2026-11-18 12:01] Ada in 2025: asking for me\nNow: 2026-11-18 12:01\n\nADA:", calls[2][2])

    def test_the_other_you_reads_the_chat_from_its_side_and_takes_a_new_topic(self):
        turns = [{"texts": [{"text": "hey it's you", "at": "2026-11-18T20:01:00Z"}], "at": "2026-11-18T20:01:00Z", "reply": "wait what\nwho is this"},
                 {"texts": [], "at": "2026-11-18T20:03:00Z"}]
        events, calls = self.selves(["remember tasca?", "obviously"], turns, partner={"topic": "plans for the holidays"}, at="2026-11-18T20:03:00Z")
        self.assertEqual([e["type"] for e in events], ["partner", "reply"])
        system, user = calls[0][1], calls[0][2]
        self.assertIn("- What you want to talk to them about now: plans for the holidays\nYour library", system)
        self.assertNotIn("texting them first", system)
        # Its own text (typed as it) is its turn; the reply comes back as two texts, on its clock.
        self.assertIn("Chat: Ada in 2026 (Text Yourself, Los Angeles time)\nNow: 2025-12-15 12:01\n\nADA:\nhey it's you\n\n"
                      "THEM:\n[2025-12-15 12:01] Ada in 2026: wait what\n[2025-12-15 12:01] Ada in 2026: who is this\nNow: 2025-12-15 12:03\n\nADA:", user)
        self.assertIn("[2026-11-18 12:01] Ada in 2025: hey it's you\nNow: 2026-11-18 12:01\n\nADA:\nwait what\nwho is this\n\n"
                      "THEM:\n[2026-11-18 12:03] Ada in 2025: remember tasca?\nNow: 2026-11-18 12:03\n\nADA:", calls[1][2])
        # Typed as the other you, with no AI on its side: only the reply, which reads it the same way.
        events, calls = self.selves(["haha"], [{"texts": [{"text": "it's me again", "at": "2026-11-18T20:01:00Z"}], "at": "2026-11-18T20:01:00Z"}])
        self.assertEqual(events, [{"type": "reply", "text": "haha"}])
        self.assertIn("[2026-11-18 12:01] Ada in 2025: it's me again\nNow: 2026-11-18 12:01", calls[0][2])
        self.assertTrue(calls[0][1].startswith("You are Ada, on Wednesday, November 18, 2026."))

    def test_what_a_you_looked_up_is_still_in_front_of_it_when_its_asked_again(self):
        turns = [{"texts": [{"text": "did we do that dinner", "at": "2026-11-18T20:01:00Z"}], "at": "2026-11-18T20:01:00Z", "reply": "yep friday",
                  "lookups": [{"tool": "FIND", "arg": "Tasca", "result": "~ booked a table"}, {"tool": "SQL", "arg": "select 1", "result": "~ 1=1"}],
                  "theirs": {"lookups": [{"tool": "FIND", "arg": "dinner", "result": "~ no rows"}]}},
                 {"texts": [], "at": "2026-11-18T20:03:00Z"}]
        _, calls = self.selves(["are you sure?", "yes"], turns, partner={"topic": ""}, at="2026-11-18T20:03:00Z")
        # Each side has its own searches, before the text it wrote from them, and not the other's.
        self.assertIn("ADA:\nFIND: Tasca\nSQL: select 1\n\nTHEM:\n~ booked a table\n~ 1=1\nNow: 2026-11-18 12:01\n\nADA:\nyep friday\n\nTHEM:\n", calls[1][2])
        self.assertNotIn("FIND: dinner", calls[1][2])
        self.assertIn("ADA:\nFIND: dinner\n\nTHEM:\n~ no rows\nNow: 2025-12-15 12:01\n\nADA:\ndid we do that dinner", calls[0][2])
        self.assertNotIn("Tasca", calls[0][2])

    def test_days_later_the_other_you_is_still_on_its_own_day(self):
        # Picked up ten days on: you now are on the 28th, and the app kept the other you's clock to its December 15.
        turns = [{"texts": [{"text": "hey", "at": "2026-11-18T20:01:00Z"}], "at": "2026-11-18T20:01:00Z", "otherAt": "2025-12-15T20:01:00Z", "reply": "hi"},
                 {"texts": [], "at": "2026-11-28T20:03:00Z", "otherAt": "2025-12-15T20:02:00Z"}]
        job = {"name": "Ada", "zone": "America/Los_Angeles", "person": YOU_2025, "version": "now", "since": "2026-11-18T20:00:00Z",
               "other": {"version": "2025", "since": "2025-12-15T20:00:00Z"}, "at": "2026-11-28T20:03:00Z", "otherAt": "2025-12-15T20:02:00Z",
               "revise": False, "turns": turns, "partner": {"topic": ""}}
        events, calls = self.job_reply(job, ["still there?", "yep"])
        self.assertEqual([e["type"] for e in events], ["partner", "reply"])
        theirs, mine = calls
        self.assertIn("It is now 2025-12-15 20:02 UTC", theirs[1])
        self.assertTrue(theirs[1].startswith("You are Ada, on Monday, December 15, 2025. Below is a text conversation with yourself from Saturday, November 28, 2026"))
        self.assertIn("THEM:\n[2025-12-15 12:01] Ada in 2026: hi\nNow: 2025-12-15 12:02\n\nADA:", theirs[2])
        self.assertIn("It is now 2026-11-28 20:03 UTC", mine[1])
        self.assertIn("[2026-11-28 12:03] Ada in 2025: still there?\nNow: 2026-11-28 12:03", mine[2])

    def loaded(self):
        """yourself.py itself, over this library."""
        import importlib.util
        os.environ.update(CORPUS_DIR=str(self.corpus), UMP_REPO=str(REPO))
        sys.path.insert(0, str(DESKTOP / "py"))  # as when it runs: selves.py beside it
        spec = importlib.util.spec_from_file_location("yourself_for_test", SCRIPT)
        Y = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(Y)
        return Y

    def test_two_chats_can_make_the_same_sample_at_once(self):
        Y, both, chmod = self.loaded(), threading.Barrier(2, timeout=20), os.chmod

        def written(*a, **k):  # each has written its own before either puts it in its place
            chmod(*a, **k)
            both.wait()
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(Y.selves, "sample", lambda *_: ["a sample"]), mock.patch.object(Y.os, "chmod", written):
            with ThreadPoolExecutor(2) as two:
                made = [two.submit(Y.style, f"{tmp}/known.db", "now", "2026-11-18T20:00:00Z", "America/Los_Angeles", "Ada") for _ in range(2)]
                self.assertEqual([m.result() for m in made], [["a sample"]] * 2)
            self.assertEqual([f.name for f in (Path(tmp) / "style").iterdir()], ["now.json"])
            self.assertEqual(json.loads((Path(tmp) / "style" / "now.json").read_text())["items"], ["a sample"])

    def test_each_you_is_put_in_its_words_by_how_it_texted_by_its_own_day(self):
        # Samples made beforehand, as the app keeps them (style()): one for you now, one for you on 15 December 2025.
        Y = self.loaded()
        folder = Path(self.known).parent / "style"
        folder.mkdir(exist_ok=True)

        def kept(version, before, said):
            items = [dict(at=f"{before[:10]}T00:00:00+00:00", day=before[:10], person=f"Friend {i % 5}", source="imessage", thread=f"t{i % 5}", words=2,
                          size="short", asked=False, lines=[f"[{before[:10]} 10:00] Friend {i % 5}: hi {i}", f"[{before[:10]} 10:01] Ada: {said} {i}"]) for i in range(40)]
            key = dict(library=Y.stamp_of(Y.DB), before=before, name="Ada", rules=Y.selves.STYLE_RULES)
            (folder / f"{version}.json").write_text(json.dumps(dict(key=key, items=items)))
        # The day each you's sample stops at: the start of its day where you are (midnight in Los Angeles).
        kept("now", "2026-11-18T08:00:00Z", "lately")
        kept("2025", "2025-12-15T08:00:00Z", "back then")
        try:
            events, calls = self.selves(["hey you", "heyyy", "hi there", "hii"], [{"texts": [], "at": "2026-11-18T20:01:00Z"}], partner={"topic": ""}, revise=True)
        finally:
            for f in folder.iterdir():
                f.unlink()
        self.assertEqual([(e["type"], e.get("side"), e["text"]) for e in events if e["type"] != "lookup"],
                         [("draft", "theirs", "hey you"), ("partner", None, "heyyy"), ("draft", None, "hi there"), ("reply", None, "hii")])
        self.assertEqual([c[0] for c in calls], ["partner", "partner", "reply", "revise"])
        self.assertTrue(calls[0][1].endswith("You can look things up 8 times at most.\nYour next turn that has no SQL or FIND line is the text you send in this chat: only the message, as you'd type it.\n"
                                             "Before you say anything about your life (what you did, felt or are, who you were with), look it up, unless this chat already shows it. "
                                             "Look past the newest results. If someone asks whether you're sure, check again. If your library doesn't settle it, say so the way you'd "
                                             "text it. Don't make something up.\n"))
        self.assertNotIn("look it up, unless", calls[1][1])  # the rewrite is of the text alone
        self.assertIn("- You're texting them first.\nYour library", calls[0][1])  # no topic: still the one who starts
        theirs, mine = calls[1], calls[3]
        self.assertIn("all from before Monday, December 15, 2025: how Ada texted then", theirs[1])
        self.assertIn("NOW: the conversation as Ada on Monday, December 15, 2025 sees it: an imagined chat with Ada from Wednesday, November 18, 2026.", theirs[1])
        self.assertIn("Ada: back then 0", theirs[2])
        self.assertNotIn("lately", theirs[2])
        self.assertIn("DRAFT:\nhey you", theirs[2])
        self.assertIn("all from before Wednesday, November 18, 2026: how Ada texted then", mine[1])
        self.assertIn("Ada: lately 0", mine[2])
        self.assertNotIn("back then", mine[2])
        self.assertIn("Ada in 2025: heyyy", mine[2])  # the reply's rewrite reads their text as it was sent


class Gaps(unittest.TestCase):
    def test_how_far_apart_two_yous_are_as_the_window_says_it(self):
        # The same cases as the window's gapWords (test/unit/yourself.test.ts): the model and the page say it alike.
        sys.path[:0] = [str(DESKTOP / "py"), str(REPO / "harness"), str(REPO / "training")]
        import datetime as dt
        import selves
        d = lambda y, m, day: dt.datetime(y, m, day, 14)
        self.assertEqual([selves.gap(d(2021, 12, 15), d(2025, 12, 15)), selves.gap(d(2021, 12, 15), d(2022, 12, 15)), selves.gap(d(2021, 12, 15), d(2026, 12, 10)),
                          selves.gap(d(2025, 12, 15), d(2026, 12, 10)), selves.gap(d(2025, 12, 15), d(2026, 6, 1)), selves.gap(d(2021, 12, 15), d(2023, 3, 1)),
                          selves.gap(d(2026, 12, 10), d(2021, 12, 15))],
                         ["four years", "a year", "almost five years", "almost a year", "five months", "over a year", "almost five years"])


class Looked(unittest.TestCase):
    def test_earlier_lookups_are_kept_newest_first_up_to_a_size_and_never_reach_the_rewrite(self):
        sys.path[:0] = [str(DESKTOP / "py"), str(REPO / "harness"), str(REPO / "training")]
        import selves
        big = [dict(tool="FIND", arg="x", result="~ " + "y" * (selves.LOOKED // 2))]
        chat = [dict(role="system", content="s")]
        for n in range(3):
            chat += [dict(role="user", content=f"head\nNow: {n}"), dict(role="assistant", content=f"reply {n}", looked=big if n else None)]
        chat.append(dict(role="user", content="Now: 3"))
        plain, full = selves.with_lookups(chat)
        self.assertEqual(plain, [{k: m[k] for k in ("role", "content")} for m in chat])
        # Two of that size don't fit: the later one is kept, and the chat itself is whole.
        self.assertEqual([m["content"][:7] for m in full], ["s", "head\nNo", "reply 0", "head\nNo", "reply 1", "head\nNo", "FIND: x", "~ yyyyy", "reply 2", "Now: 3"])
        self.assertEqual([m["role"] for m in full[1:]], ["user", "assistant"] * 4 + ["user"])
        self.assertTrue(full[7]["content"].endswith("\nNow: 2"))


class Portraits(unittest.TestCase):
    """A picture of each you: photos your named face is in, none from after that you's time."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.ask_corpus(root / "corpus"))
        (cls.corpus / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"], "emails": [], "usernames": [], "phones": []}))

        def photo(i, ts, who, kind="photo", **meta):
            return json.dumps({"id": f"p{i}", "source": "photos", "kind": kind, "ts": ts, "participants": who, "title": f"IMG_{i}.HEIC", "meta": meta})

        with (cls.corpus / "normalized" / "photos.jsonl").open("a") as f:
            f.write("\n".join([
                photo(1, "2024-11-20T10:00:00Z", ["Ada Lovelace", "Grace Hopper"]),  # in the three months, with someone
                photo(2, "2024-10-01T10:00:00Z", ["Ada Lovelace"]),  # in them, alone
                photo(3, "2024-12-10T10:00:00Z", ["ada lovelace"]),  # alone, and the newest
                photo(4, "2024-12-20T10:00:00Z", ["Ada Lovelace"]),  # after 15 December
                photo(5, "2024-03-01T10:00:00Z", ["Ada Lovelace"]),  # earlier that year
                photo(6, "2024-12-01T10:00:00Z", ["Ada Lovelace"], screenshot=True),
                photo(7, "2024-12-05T10:00:00Z", ["Grace Hopper"]),  # not of you
                photo(8, "2023-06-01T10:00:00Z", ["Ada Lovelace"]),
                photo(9, "2024-12-12T10:00:00Z", ["Ada Lovelace"], kind="video"),
                photo(10, "2024-12-10T11:00:00Z", ["Ada Lovelace"]),  # another from the day of p3, an hour on
                photo(30, "2026-05-01T10:00:00Z", ["Ada Lovelace", "Grace Hopper"]),  # this last year, with someone
                # 2021, read since faces were kept: where yours is, and how many faces there are.
                photo(20, "2021-12-01T10:00:00Z", ["Ada Lovelace"], face_count=1, faces=[{"name": "Ada Lovelace", "x": 0.5, "y": 0.5, "size": 0.04}]),  # alone, far off
                photo(21, "2021-11-01T10:00:00Z", ["Ada Lovelace"], face_count=3, faces=[{"name": "Ada Lovelace", "x": 0.25, "y": 0.5, "size": 0.3}]),  # close, with two nobody named
                photo(22, "2021-10-01T10:00:00Z", ["Ada Lovelace", "Grace Hopper"], face_count=1, files=[str(cls.corpus / "files" / "two-halves.png")],
                      faces=[{"name": "Grace Hopper", "x": 0.5, "y": 0.5, "size": 0.5}, {"name": "Ada Lovelace", "x": 0.75, "y": 0.5, "size": 0.2},
                             {"name": "ada lovelace", "x": 0.1, "y": 0.1, "size": 0.05}]),  # close and alone; twice in it (a mirror)
                photo(23, "2021-12-10T10:00:00Z", ["Ada Lovelace"], face_count=1, faces=[{"name": "Ada Lovelace", "x": 0.5, "y": 0.5, "size": 0.4, "roll": -178}]),  # upside down
                photo(24, "2021-09-20T10:00:00Z", ["Ada Lovelace"], face_count=1, faces=[{"name": "Ada Lovelace", "x": 0.5, "y": 0.5, "size": 0.12, "roll": 20}]),  # close, not a portrait
                photo(25, "2021-12-12T10:00:00Z", ["Ada Lovelace"], face_count=1, faces=[{"name": "Ada Lovelace", "x": 0.5, "y": 0.5, "size": 0.3, "quality": 0.2}]),  # large, and blurred
                photo(26, "2021-12-14T10:00:00Z", ["Ada Lovelace"], face_count=1, faces=[{"name": "Ada Lovelace", "x": 0.1, "y": 0.5, "size": 0.3}]),  # large, at the edge
            ]) + "\n")
        # A picture 200 wide and 100 high: its left half red, its right half blue.
        row = b"\x00" + bytes([220, 30, 30]) * 100 + bytes([30, 30, 220]) * 100
        chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        (cls.corpus / "files" / "two-halves.png").write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 200, 100, 8, 2, 0, 0, 0))
                                                              + chunk(b"IDAT", zlib.compress(row * 100)) + chunk(b"IEND", b""))
        cls.env = {**os.environ, "CORPUS_DIR": str(cls.corpus), "UMP_REPO": str(REPO), "PYTHONDONTWRITEBYTECODE": "1"}
        subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=cls.env, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def step(self, name, job):
        p = subprocess.run([sys.executable, str(SCRIPT), name], input=json.dumps(job), capture_output=True, text=True, env=self.env)
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout)[name]

    def test_a_photo_your_face_is_large_in_leads_and_says_where_your_face_is(self):
        found = self.step("portraits", {"cuts": {"2021": "2021-12-15T20:00:00.000Z"}})["2021"]
        # A portrait alone, a portrait among others; ones you're close in, or large in but at an edge (no square with your
        # face in its middle fits) or blurred, newest first; then the ones that show you less well: upside down, though
        # your face fills it, and the one you're small in.
        self.assertEqual([x["id"] for x in found], ["p22", "p21", "p26", "p25", "p24", "p23", "p20"])
        self.assertEqual(found[0]["face"], {"x": 0.75, "y": 0.5, "size": 0.2})  # yours, the larger of the two; not Grace's
        self.assertEqual(self.ids()["2024"][0], "p10")  # read before faces were kept: no face, and as before
        self.assertNotIn("face", self.step("portraits", {"cuts": {"2023": self.CUTS["2023"]}})["2023"][0])

    def test_a_picture_is_a_square_cut_round_your_face(self):
        def colour(photo):
            """The picture's size, and the red and blue of its middle (read as a BMP: rows of blue, green, red)."""
            cache = Path(self.tmp.name) / "pictures"
            said = self.step("pictures", {"photos": [photo], "cache": str(cache)})
            data = __import__("base64").b64decode(said[str(photo["rowid"])].split(",", 1)[1])
            jpg, bmp = Path(self.tmp.name) / "p.jpg", Path(self.tmp.name) / "p.bmp"
            jpg.write_bytes(data)
            subprocess.run(["/usr/bin/sips", "-s", "format", "bmp", str(jpg), "--out", str(bmp)], check=True, capture_output=True)
            raw = bmp.read_bytes()
            start, w, h, bits = struct.unpack_from("<I", raw, 10)[0], *struct.unpack_from("<ii", raw, 18), struct.unpack_from("<H", raw, 28)[0]
            stride = (w * bits // 8 + 3) // 4 * 4
            b, _, r = raw[start + (abs(h) // 2) * stride + (w // 2) * (bits // 8):][:3]
            return (w, abs(h)), r > 150 > b, b > 150 > r

        photo = next(x for x in self.step("portraits", {"cuts": {"2021": "2021-12-15T20:00:00.000Z"}})["2021"] if x["id"] == "p22")
        # A small photo's cut is kept the size it is (2.4 face widths of a 200-pixel photo), never blown up.
        self.assertEqual(colour(photo), ((96, 96), False, True))  # your face is in the blue half: the picture is of it
        # Of the red, were it there: near the left edge, so narrower (80 pixels, twice its distance from the edge) to keep
        # it in the middle.
        self.assertEqual(colour({**photo, "face": {"x": 0.2, "y": 0.5, "size": 0.2}}), ((80, 80), True, False))
        # In the top left corner: the corner itself, as narrow as it may be (1.3 face widths), not the middle of the
        # photo (sips, told to start at 0 0, cuts from the middle).
        self.assertEqual(colour({**photo, "face": {"x": 0.1, "y": 0.2, "size": 0.2}}), ((52, 52), True, False))
        whole = colour({"rowid": photo["rowid"]})  # no face known: the middle of the photo, where the halves meet
        self.assertEqual(whole[0], (100, 100))
        self.assertEqual(self.step("pictures", {"photos": [{"rowid": 999999}], "cache": str(Path(self.tmp.name) / "pictures")}), {})

    def test_a_large_photos_picture_is_made_as_large_as_it_is_drawn_and_no_larger(self):
        # A photo 1600 by 1200, its face a quarter of it across: the cut (2.4 face widths, 960 pixels) comes down to
        # PICTURE, the size the large picture under the pointer is drawn on a Retina screen.
        big, out = Path(self.tmp.name) / "big.png", Path(self.tmp.name) / "big.jpg"
        row = b"\x00" + bytes([90, 140, 200]) * 1600
        chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        big.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1600, 1200, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(row * 1200)) + chunk(b"IEND", b""))
        code = ("import json, sys; sys.path.insert(0, sys.argv[1]); import yourself; "
                "print(json.dumps([yourself.PICTURE, yourself.square(sys.argv[2], {'x': 0.5, 'y': 0.4, 'size': 0.25}, sys.argv[3])]))")
        p = subprocess.run([sys.executable, "-c", code, str(SCRIPT.parent), str(big), str(out)], capture_output=True, text=True, env=self.env)
        self.assertEqual(p.returncode, 0, p.stderr)
        side, made = json.loads(p.stdout)
        self.assertTrue(made)
        self.assertEqual(side, 392)
        said = subprocess.run(["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight", str(out)], capture_output=True, text=True, check=True).stdout
        self.assertEqual(re.findall(r"pixel(?:Width|Height): (\d+)", said), ["392", "392"])

    CUTS = {"now": "2026-11-18T20:00:00.000Z", "2024": "2024-12-15T20:00:00.000Z", "2023": "2023-12-15T20:00:00.000Z", "2022": "2022-12-15T20:00:00.000Z"}

    def ids(self, picks=None, env=None):
        p = subprocess.run([sys.executable, str(SCRIPT), "portraits"], input=json.dumps({"cuts": self.CUTS, "picks": picks or {}}), capture_output=True, text=True, env=env or self.env)
        self.assertEqual(p.returncode, 0, p.stderr)
        return {v: [x["id"] for x in found] for v, found in json.loads(p.stdout)["portraits"].items()}

    def test_the_months_up_to_the_day_first_alone_before_with_others_and_nothing_later(self):
        got = self.ids()
        # No screenshot, no video, nobody else's, nothing after the day; and a day's second photo waits for the others.
        self.assertEqual(got["2024"], ["p10", "p2", "p1", "p5", "p3"])
        self.assertEqual(got["2023"], ["p8"])  # none in its three months: one from earlier that year
        self.assertEqual(got["2022"], [])  # no photo of you yet: the year stands in
        # You now: none in its three months, so the one from this last year, then older ones: ones your face is large in,
        # then alone and newest first.
        # (Twelve at most: the last, the one you're small in, isn't offered.)
        self.assertEqual(got["now"], ["p30", "p22", "p21", "p26", "p25", "p24", "p4", "p10", "p2", "p5", "p8", "p23"])

    def test_a_photo_you_picked_leads_while_it_still_qualifies(self):
        self.assertEqual(self.ids({"2024": "p1"})["2024"], ["p1", "p10", "p2", "p5", "p3"])
        self.assertEqual(self.ids({"2024": "p3"})["2024"], ["p3", "p2", "p1", "p5", "p10"])  # its day's other one waits instead
        self.assertEqual(self.ids({"2024": "p4", "2023": "gone"}), self.ids())  # one from after the day, one no longer there

    def test_rows_are_the_librarys_and_nothing_without_your_name_or_a_library(self):
        p = subprocess.run([sys.executable, str(SCRIPT), "portraits"], input=json.dumps({"cuts": {"2023": self.CUTS["2023"]}}), capture_output=True, text=True, env=self.env)
        row = json.loads(p.stdout)["portraits"]["2023"][0]["rowid"]
        with sqlite3.connect(self.corpus / "corpus.db") as con:
            self.assertEqual(con.execute("select id from records where rowid = ?", (row,)).fetchone()[0], "p8")
        (self.corpus / "identity.json").rename(self.corpus / "identity.aside")
        try:
            self.assertEqual(self.ids(), {v: [] for v in self.CUTS})
        finally:
            (self.corpus / "identity.aside").rename(self.corpus / "identity.json")
        self.assertEqual(self.ids(env={**self.env, "CORPUS_DIR": str(self.corpus / "nothing")}), {v: [] for v in self.CUTS})

    def faceless(self, names=("Ada Lovelace",), sql=None, also=None):
        """Why there's no photo of you, in a copy of the library with these names in General (and `sql` run on it)."""
        with tempfile.TemporaryDirectory() as d:
            copy = Path(d)
            (copy / "corpus.db").write_bytes((self.corpus / "corpus.db").read_bytes())
            (copy / "identity.json").write_text(json.dumps({"names": list(names)}))
            if sql:
                with closing(sqlite3.connect(copy / "corpus.db")) as con:
                    con.execute(sql)
                    con.commit()
            env = {**self.env, "CORPUS_DIR": str(copy)}
            p = subprocess.run([sys.executable, str(SCRIPT), "faceless"], input=json.dumps({"also": also} if also else {}), capture_output=True, text=True, env=env)
            self.assertEqual(p.returncode, 0, p.stderr)
            q = subprocess.run([sys.executable, str(SCRIPT), "portraits"], input=json.dumps({"cuts": {"2024": self.CUTS["2024"]}, "also": also}),
                               capture_output=True, text=True, env=env)
            return json.loads(p.stdout)["faceless"], [x["id"] for x in json.loads(q.stdout)["portraits"]["2024"]]

    def test_with_no_photo_of_you_why_and_how_to_get_one(self):
        self.assertEqual(self.faceless(), ({"why": None}, ["p10", "p2", "p1", "p5", "p3"]))  # there are: nothing to say
        # Your face named otherwise in Photos: the names Photos has most, to pick yours from, most photos first.
        why, found = self.faceless(["Charles Babbage"])
        self.assertEqual((why["why"], why["name"], found), ("other-names", "Charles Babbage", []))
        self.assertEqual([n["name"] for n in why["names"]][:2], ["Ada Lovelace", "Grace Hopper"])
        self.assertGreater(why["names"][0]["photos"], why["names"][1]["photos"])
        # Picked: your photos by that name, kept apart from the names in General (which stay as they were).
        self.assertEqual(self.faceless(["Charles Babbage"], also=["ada lovelace"]), ({"why": None}, ["p10", "p2", "p1", "p5", "p3"]))
        self.assertEqual(self.faceless(["Charles Babbage"], sql="update records set participants = null where source = 'photos'"),
                         ({"why": "none-named", "name": "Charles Babbage"}, []))  # nobody named in Photos' People
        self.assertEqual(self.faceless([]), ({"why": "no-names"}, []))  # no name in General
        self.assertEqual(self.faceless(sql="delete from records where source = 'photos'"), ({"why": "no-photos"}, []))  # Photos not read



class Faces(unittest.TestCase):
    """A small square picture of each person there is one of, matched by the number or email their chat is with."""

    def test_each_person_by_their_chat_and_none_for_the_rest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            grace, kay, lin = make_fixtures.png(300, 200, (214, 120, 60)), make_fixtures.png(40, 40, (90, 90, 90)), make_fixtures.png(50, 50, (10, 200, 10))
            alan = make_fixtures.png(80, 80, (60, 140, 210))
            make_fixtures.contact_photos(root / "home", cards=[
                ("Grace Hopper", ["Grace@Example.com"], grace),
                ("Kay Smith", ["020 7946 0958"], kay),  # saved without its country code: found by its last digits
                ("Lin Bo", ["(312) 555-0144"], lin), ("Lin Bo Two", ["+44 312 555 0144"], lin),  # two end the same way
            ], shared=[("+14155550123", alan)])
            env = {**os.environ, "HOME": str(root / "home"), "CORPUS_DIR": str(root / "corpus"), "UMP_REPO": str(REPO), "UMP_PHONE_REGION": "US", "PYTHONDONTWRITEBYTECODE": "1"}
            people = [
                {"id": "g", "source": "imessage", "thread": "iMessage;-;grace@example.com"},
                {"id": "a", "source": "imessage", "thread": "SMS;-;+14155550123"},
                {"id": "k", "source": "phone_whatsapp", "thread": "442079460958@s.whatsapp.net"},
                {"id": "l", "source": "imessage", "thread": "iMessage;-;+13125550144"},  # its own card: the full number
                {"id": "l2", "source": "imessage", "thread": "iMessage;-;+863125550144"},  # only the last digits, two cards: none
                {"id": "group", "source": "imessage", "thread": "iMessage;+;chat123"},
                {"id": "ig", "source": "instagram", "thread": "t1"},
            ]
            job = json.dumps({"people": people, "cache": str(root / "faces")})
            faces = Yourself.step("faces", stdin=job, env=env)["faces"]
            self.assertEqual(sorted(faces), ["a", "g", "k", "l"])
            for pid, url in faces.items():
                self.assertTrue(url.startswith("data:image/jpeg;base64,"), pid)
            # Cut to a square from the middle, and never larger than 96 pixels a side (nor blown up past the photo's own).
            sizes = {}
            for f in (root / "faces").glob("*.jpg"):
                said = subprocess.run(["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight", str(f)], capture_output=True, text=True).stdout
                sizes[f.name] = tuple(int(x) for x in re.findall(r"pixel(?:Width|Height): (\d+)", said))
            self.assertEqual(sorted(sizes.values()), [(40, 40), (50, 50), (80, 80), (96, 96)])
            # Made once: asked again, the same pictures, from what's kept.
            made = {f.name: f.stat().st_mtime_ns for f in (root / "faces").glob("*.jpg")}
            self.assertEqual(Yourself.step("faces", stdin=job, env=env)["faces"], faces)
            self.assertEqual({f.name: f.stat().st_mtime_ns for f in (root / "faces").glob("*.jpg")}, made)

    def test_with_no_contacts_none(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = {**os.environ, "HOME": str(Path(tmp) / "home"), "CORPUS_DIR": str(Path(tmp) / "corpus"), "UMP_REPO": str(REPO)}
            job = json.dumps({"people": [{"id": "g", "source": "imessage", "thread": "iMessage;-;grace@example.com"}], "cache": str(Path(tmp) / "faces")})
            self.assertEqual(Yourself.step("faces", stdin=job, env=env), {"faces": {}})

if __name__ == "__main__":
    unittest.main()
