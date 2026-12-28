"""Tests for Query a Past You's ideas (desktop/py/ideas.py, through yourself.py ideas, as the app runs it): what to text as
someone, from a small made-up library, at different yous' times. Everyone in it is made up; times are UTC, the Mac in
Los Angeles. 2 March 2026 is a Monday."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[2]
REPO = DESKTOP.parent
SCRIPT = DESKTOP / "py" / "yourself.py"
EVERYDAY = {x["text"]: x for x in json.loads((DESKTOP / "py" / "ideas.json").read_text())["everyday"]}

GRACE = {"id": "g", "name": "Grace Hopper", "source": "imessage", "thread": "c1", "chat": "Grace Hopper"}
ALAN = {"id": "a", "name": "Alan Turing", "source": "imessage", "thread": "c2", "chat": "Alan Turing"}
KATHERINE = {"id": "k", "name": "Katherine Johnson", "source": "imessage", "thread": "c3", "chat": "Katherine Johnson"}
MARGARET = {"id": "m", "name": "Margaret Hamilton", "source": "imessage", "thread": "c4", "chat": "Margaret Hamilton"}
WEDNESDAY = "2026-03-04T20:00:00Z"  # noon in Los Angeles: Grace's Friday dinner and Katherine's Thursday interview ahead
MONDAY = "2026-03-09T19:00:00Z"  # both gone by, and the Saturday in Lisbon


def corpus(root):
    norm = root / "normalized"
    norm.mkdir(parents=True)
    (root / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"]}))

    def msg(i, ts, thread, who, text):
        me = who == "me"
        return {"id": f"m{i}", "source": "imessage", "kind": "message", "ts": ts, "author": "me" if me else who, "is_me": me,
                "thread": thread, "thread_name": who if not me else {"c1": "Grace Hopper", "c3": "Katherine Johnson"}[thread], "text": text}

    messages = [
        msg(1, "2026-03-02T18:04:00Z", "c1", "Grace Hopper", "Are we still on for dinner at Tasca on Friday?"),
        msg(2, "2026-03-02T18:06:00Z", "c1", "me", "Yes! 7:30, I booked a table."),
        msg(3, "2025-11-20T17:00:00Z", "c2", "Alan Turing", "Did you read the paper I sent?"),
        msg(4, "2026-03-03T17:00:00Z", "c3", "me", "My interview is on Thursday, wish me luck"),
        msg(5, "2026-03-03T17:05:00Z", "c3", "Katherine Johnson", "You'll crush it! Talk tomorrow"),  # a goodbye, not a plan
        msg(6, "2026-03-03T19:00:00Z", "c4", "Margaret Hamilton", "what time do you land?"),
    ]
    # A Saturday in Lisbon with Grace; and home, a photo a day for two weeks (somewhere new, but lived in: no trip).
    photos = [{"id": f"p{i}", "source": "photos", "kind": "photo", "ts": f"2026-03-07T20:{10 + i}:00Z", "title": "Lisbon",
               "participants": ["Grace Hopper", "Ada Lovelace"], "text": "Photo\nPlace: Lisbon, Portugal\nPeople: Grace Hopper, Ada Lovelace"} for i in range(6)]
    photos += [{"id": f"h{d}", "source": "photos", "kind": "photo", "ts": f"2026-02-{d:02d}T21:00:00Z" if d <= 28 else f"2026-03-{d - 28:02d}T21:00:00Z",
                "title": "Palo Alto", "text": "Photo\nPlace: Palo Alto, California, United States"} for d in range(20, 34)]
    for name, rows in (("imessage", messages), ("photos", photos)):
        (norm / f"{name}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, capture_output=True, env={**os.environ, "CORPUS_DIR": str(root)})
    return root


class Ideas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.corpus = corpus(Path(cls.tmp.name).resolve() / "corpus")
        cls.env = {**os.environ, "CORPUS_DIR": str(cls.corpus), "UMP_REPO": str(REPO), "PYTHONDONTWRITEBYTECODE": "1"}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def ideas(self, person, at, version="now", env=None):
        job = {"person": person, "at": at, "version": version, "zone": "America/Los_Angeles", "name": "Ada"}
        p = subprocess.run([sys.executable, str(SCRIPT), "ideas"], input=json.dumps(job), capture_output=True, text=True, env=env or self.env)
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout)["ideas"]

    def texts(self, ideas):
        return [x["text"] for x in ideas]

    def test_a_day_in_the_chat_by_who_brought_it_up(self):
        # Their plan: only the day, for you to say what it was as them. Yours: how you feel about it, then how it went.
        grace = self.ideas(GRACE, WEDNESDAY)
        self.assertEqual(grace[0], {"text": "ok so about friday…", "why": "Grace, monday: “Are we still on for dinner at Tasca on Friday?”", "kind": "chat"})
        # Said as that you's day has it: on Wednesday the interview is tomorrow ("talk tomorrow" is a goodbye, not a plan).
        self.assertEqual(self.ideas(KATHERINE, WEDNESDAY)[0]["text"], "how are you feeling about tomorrow?")
        self.assertEqual(self.ideas(KATHERINE, "2026-03-03T22:00:00Z")[0]["text"], "how are you feeling about thursday?")
        self.assertEqual(self.ideas(KATHERINE, MONDAY)[0]["text"], "how'd thursday go?")
        self.assertEqual(self.ideas(GRACE, MONDAY)[0]["text"], "ok so about friday…")

    def test_where_the_chat_left_off(self):
        self.assertEqual(self.ideas(MARGARET, WEDNESDAY)[0], {"text": "you never answered me lol. what time do you land?",
                                                              "why": "Their last text, yesterday, wasn't answered", "kind": "chat"})
        self.assertEqual(self.ideas(ALAN, WEDNESDAY)[0], {"text": "omg hi, it's been forever. what's new?", "why": "You last texted in November 2025", "kind": "chat"})
        # Long after the library's last text, a chat isn't quiet for that: the library hasn't been read since.
        self.assertNotIn("omg hi, it's been forever. what's new?", self.texts(self.ideas(GRACE, "2026-06-01T19:00:00Z")))

    def test_photos_of_you_two_and_a_trip(self):
        grace = self.ideas(GRACE, MONDAY)
        self.assertEqual(grace[1], {"text": "still thinking about saturday in Lisbon", "why": "6 photos of you two in Lisbon, Mar 7", "kind": "photos"})
        # A trip is yours whoever you type as: after their own ideas, beyond the first three.
        trip = [i for i, x in enumerate(grace) if x["kind"] == "trip"]
        self.assertEqual([grace[i]["text"] for i in trip], ["how was Lisbon??"])
        self.assertGreaterEqual(trip[0], 3)
        self.assertEqual(self.ideas(ALAN, MONDAY)[1]["text"], "how was Lisbon??")
        # Before Lisbon, home (photos on every day of the last two weeks) is no trip.
        self.assertNotIn("trip", [x["kind"] for x in self.ideas(GRACE, WEDNESDAY)])

    def test_a_past_you_has_its_own_day_and_nothing_later(self):
        past = self.ideas(GRACE, "2025-12-16T04:00:00Z", version="2025")  # 8 pm on Monday 15 December, in Los Angeles
        said = " ".join(self.texts(past)).lower()
        self.assertNotIn("friday", said)
        self.assertNotIn("lisbon", said)
        self.assertEqual(past[0], {"text": "hey it's Grace! how've you been", "why": "You and Grace hadn't texted yet", "kind": "chat"})
        self.assertEqual(past[1]["kind"], "date")  # the day's on the first page too
        dates = {x["text"] for x in past if x["kind"] == "date"}
        self.assertTrue({"how was 2025 for you overall", "what are you doing for the holidays", "how was your weekend"} <= dates, dates)
        self.assertLessEqual({"It's Monday"}, {x["why"] for x in past if x["kind"] == "date"})  # by that you's day, not today's
        self.assertTrue(all(x["why"].startswith("It's ") for x in past if x["kind"] == "date"))
        # Two of every three everyday prompts are ones whose answer moves over the years.
        common = [x["text"] for x in past if x["kind"] == "everyday"]
        self.assertEqual(len(common), 100)
        self.assertEqual({x["why"] for x in past if x["kind"] == "everyday"}, {""})  # they came from nowhere in the library
        self.assertEqual([bool(EVERYDAY[t].get("changes")) for t in common[:6]], [True, True, False, True, True, False])

    def test_the_order_is_kept_and_each_you_has_its_own(self):
        now = self.ideas(GRACE, MONDAY)
        self.assertEqual(now, self.ideas(GRACE, MONDAY))
        self.assertNotEqual(self.texts(now), self.texts(self.ideas(GRACE, MONDAY, version="2026")))
        self.assertEqual(len(now), len({t.casefold() for t in self.texts(now)}))  # never the same text twice

    def test_no_library_no_ideas(self):
        env = {**self.env, "CORPUS_DIR": str(Path(self.tmp.name) / "none")}
        self.assertEqual(self.ideas(GRACE, MONDAY, env=env), [])


if __name__ == "__main__":
    unittest.main()
