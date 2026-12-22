"""Tests for a reply from your own trained model (py/yourself.py with "mine", py/you_model.py), over the small made-up library:
it's asked the words it was trained on, looks things up as Codex does, and what goes wrong at Tinker is said plainly.

The model is a stand-in. Most of these put one in place of inkling.Writer, so they need none of the training packages; the
last ones run the real one against a stand-in for Tinker (test/fixtures/fake_sampler.py) when the packages are here."""

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[2]
REPO = DESKTOP.parent
SCRIPT = DESKTOP / "py" / "yourself.py"
PATHS = [str(DESKTOP / "test" / "fixtures"), str(DESKTOP / "py"), str(REPO / "harness"), str(REPO / "training")]
sys.path[:0] = PATHS
import make_fixtures  # noqa: E402
import you_model  # noqa: E402

GRACE = {"name": "Grace Hopper", "source": "imessage", "thread": "c1", "chat": "Grace Hopper"}
SINCE, AT = "2026-11-18T20:00:00Z", "2026-11-18T20:01:00Z"
MINE = "tinker://made-up/sampler_weights/you"
DRAWS = "FIND: Tasca\nSQL: select title from records where kind = 'event' order by ts"

# yourself.py with a model that answers from a list in place of inkling.Writer, and what each message to it was, kept.
STAND_IN = """
import json, os, sys, time
sys.path[:0] = sys.argv.pop(1).split(os.pathsep)
import inkling, yourself
plan = json.loads(os.environ["PLAN"])
class Writer:
    def __init__(self, path, seconds):
        assert path == %r and seconds > 60
    def __call__(self, messages):
        with open(os.environ["ASKED"], "a") as f: f.write(json.dumps(messages) + "\\n")
        time.sleep(plan.get("seconds", 0))
        if plan.get("trouble"): raise inkling.Trouble(plan["trouble"], detail="Error code: 402")
        return plan["say"].pop(0)
inkling.Writer, yourself.SLOW = Writer, plan.get("slow", 60)
yourself.main()
""" % MINE


class Mine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.ask_corpus(cls.root / "corpus"))
        # More with Grace, up to the hour after the conversation begins, a text every ten minutes: what's in front of the
        # model stops where it began. One of them has a password in it.
        start = datetime(2026, 11, 18, 11, 0, tzinfo=timezone.utc)
        with open(cls.corpus / "normalized" / "imessage.jsonl", "a") as f:
            for i in range(60):
                t, me = start + timedelta(minutes=10 * i), i % 2 == 1
                text = "the wifi password is hunter2swordfish" if i == 20 else f"note number {i}"
                f.write(json.dumps(dict(id=f"imessage-{100 + i}", source="imessage", kind="message", ts=t.strftime("%Y-%m-%dT%H:%M:%SZ"), author="me" if me else "Grace Hopper",
                                        is_me=me, thread="c1", thread_name="Grace Hopper", text=text)) + "\n")
        cls.env = {**os.environ, "CORPUS_DIR": str(cls.corpus), "UMP_REPO": str(REPO), "PYTHONDONTWRITEBYTECODE": "1", "PYTHONPATH": ""}
        subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=cls.env, capture_output=True)
        cls.known = str(cls.root / "state" / "known.db")
        subprocess.run([sys.executable, str(SCRIPT), "build", "--known", cls.known], check=True, env=cls.env, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def job(self, text="what time was that dinner again", **more):
        return {"name": "Ada", "zone": "America/Los_Angeles", "person": GRACE, "since": SINCE, "at": AT, "revise": True, "mine": MINE,
                "turns": [{"texts": [{"text": text, "at": SINCE}] if text else [], "at": AT}], **more}

    def reply(self, job, plan, codex=(), command=None, env=None):
        """(the events but the stages, the stages, each message to the model, the app's model calls), Codex's answers scripted."""
        asked = self.root / f"asked-{self.id()}.jsonl"
        asked.unlink(missing_ok=True)
        command = command or ["-c", STAND_IN, os.pathsep.join(PATHS)]
        events, stages, calls, codex = [], [], [], list(codex)
        with subprocess.Popen([sys.executable, *command, "reply", "--known", self.known], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                              env={**self.env, "PLAN": json.dumps(plan), "ASKED": str(asked), **(env or {})}) as p:
            p.stdin.write(json.dumps(job) + "\n")
            p.stdin.flush()
            for line in p.stdout:
                e = json.loads(line)
                if e["type"] == "stage":
                    stages.append(e["stage"])
                elif e["type"] == "model":
                    calls.append((e["stage"], e["system"], e["user"]))
                    p.stdin.write(json.dumps({"id": e["id"], "text": codex.pop(0)}) + "\n")
                    p.stdin.flush()
                else:
                    events.append(e)
        return events, stages, [json.loads(x) for x in asked.read_text().splitlines()] if asked.exists() else [], calls

    def trained_on(self, job, codex, reply):
        """The row a run makes of this moment: Codex looks things up in the same library and answers, and `reply` is its answer
        in your words (what TRAINING.md's pipeline does with you_model.py)."""
        out = subprocess.run([sys.executable, "-c", """
import json, os, sys
sys.path[:0] = sys.argv[1].split(os.pathsep)
import revise, sqlview, you_model, yourself
from contextlib import closing
job, codex, reply, known = json.loads(sys.argv[2]), json.loads(sys.argv[3]), sys.argv[4], sys.argv[5]
k, person, name = yourself.SETUP, job["person"], job["name"]
with closing(yourself.ro(yourself.DB)) as con:
    hist, group, recorded = yourself.history(con, person, job["since"], job["zone"], name)
    n, real = revise.reference(con, recorded, person["source"], person["thread"], job["since"], name=name)
lib = sqlview.View(yourself.DB, known, job["at"], rows=k["rows"], chars=k["chars"], seconds=k["seconds"], budget=k["budget"])
lib.guard(False)
present = {s for (s,) in lib.con.execute("select distinct source from k.known")}
lib.guard(True)
msgs = yourself.messages(job, hist, group, lambda zones: you_model.system(name, job["at"], zones, person, k, present, n, real))
_, said = you_model.draft(name, msgs, lib, lambda system, user: (codex.pop(0), 0), k)
row, start = you_model.example(msgs, said, reply)
print(json.dumps([[dict(m, content=yourself.build_sft.mask(m["content"])[0]) for m in row], start, real]))
""", os.pathsep.join(PATHS), json.dumps(job), json.dumps(codex), reply, self.known], capture_output=True, text=True, env=self.env)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_its_asked_the_words_it_was_trained_on(self):
        job = self.job()
        events, stages, asked, calls = self.reply(job, {"say": [DRAWS, "7:30 friday!"]})
        self.assertEqual([e["type"] for e in events], ["lookup", "lookup", "reply"])  # no draft, no rewrite
        self.assertEqual([(e["tool"], e["rows"], e["error"]) for e in events[:2]], [("FIND", 1, None), ("SQL", 2, None)])
        self.assertIn("Dinner with Grace", events[1]["result"])
        self.assertEqual(events[2]["text"], "7:30 friday!")
        self.assertEqual((stages, calls), (["writing", "writing"], []))  # and nothing for Codex
        row, start, _ = self.trained_on(job, [DRAWS, "7:30 on Friday, I booked it"], "7:30 friday!")
        self.assertEqual(asked[1], row[:-1])
        self.assertEqual(asked[0], row[:start])
        self.assertEqual(row[-1], {"role": "assistant", "content": "7:30 friday!"})
        # What it learns to write starts right after the last of the chat: the lookup, then the reply.
        self.assertEqual([m["role"] for m in row[start - 1:]], ["user", "assistant", "user", "assistant"])
        self.assertTrue(row[start - 1]["content"].endswith("Grace Hopper: what time was that dinner again\nNow: 2026-11-18 12:01"), row[start - 1]["content"])
        self.assertEqual(row[start]["content"], DRAWS)

    def test_your_real_messages_are_in_front_of_it_and_none_from_the_conversation_on(self):
        _, _, asked, _ = self.reply(self.job(), {"say": ["7:30"]})
        system = asked[0][0]["content"]
        self.assertIn("REAL (", system)
        real = [m[0] for m in re.finditer(r"^\[\d{4}-\d\d-\d\d \d\d:\d\d\].*$", system, re.M)]
        self.assertTrue(real[0].endswith("Grace Hopper: Are we still on for dinner at Tasca on Friday?"), real[0])
        self.assertTrue(real[-1].endswith("Ada: note number 53"), real[-1])  # ten minutes before it began
        self.assertGreater(len(real), 50)
        self.assertNotIn("note number 54", json.dumps(asked))  # the one sent as it began: not in the chat either

    def test_a_password_goes_nowhere(self):
        _, _, asked, _ = self.reply(self.job("the wifi password is swordfish2hunter ok?"), {"say": [DRAWS, "k"]})
        said = json.dumps(asked)
        self.assertNotIn("hunter2swordfish", said)
        self.assertNotIn("swordfish2hunter", said)
        self.assertIn("the wifi password is [credential]", said)

    def test_codex_writes_only_their_side(self):
        events, stages, asked, calls = self.reply(self.job(None, partner={"topic": "the dinner"}), {"say": ["7:30!"]}, codex=["what time was dinner?"])
        self.assertEqual(events, [{"type": "partner", "text": "what time was dinner?"}, {"type": "reply", "text": "7:30!"}])
        self.assertEqual([c[0] for c in calls], ["partner"])
        self.assertIn("Grace Hopper: what time was dinner?\nNow:", asked[0][-1]["content"])
        # Two yous are Codex's: the model never learned from a chat like that.
        selves = {**self.job("hey"), "person": {"id": "self-2025", "name": "You on December 15, 2025", "source": "self", "thread": "", "chat": "", "self": "2025"},
                  "version": "now", "other": {"version": "2025", "since": "2025-12-15T20:00:00Z"}, "revise": False}
        events, stages, asked, calls = self.reply(selves, {"say": []}, codex=["hi you"])
        self.assertEqual((events, stages, asked), ([{"type": "reply", "text": "hi you"}], [], []))

    def test_what_goes_wrong_is_said_plainly(self):
        events, *_ = self.reply(self.job(), {"trouble": "balance"})
        self.assertEqual(events, [{"type": "error", "text": "Your Tinker account has no balance left. Add to it at Tinker, then try again.", "why": "balance", "detail": "Error code: 402"}])
        _, stages, _, _ = self.reply(self.job(), {"say": ["k"], "seconds": 0.5, "slow": 0.1})
        self.assertEqual(stages, ["writing", "waiting"])

    def test_the_oldest_real_messages_make_room_first(self):
        real = [f"[2026-01-{d:02} 10:00] Ada: text {d}" for d in range(1, 31)]
        msgs = [dict(role="system", content="\n".join(["Instructions.", "REAL (30 of 30 messages):", *real, "", "Your library is everything."])), dict(role="user", content="Now: later")]
        count = lambda m: sum(len(x["content"]) for x in m)
        self.assertIs(you_model.fit(msgs, count, count(msgs)), msgs)
        fitted = you_model.fit(msgs, count, count(msgs) - 200)
        kept = [x for x in fitted[0]["content"].split("\n") if x.startswith("[")]
        self.assertLessEqual(count(fitted), count(msgs) - 200)
        self.assertEqual(kept, real[-len(kept):])
        self.assertTrue(20 <= len(kept) < 30, len(kept))
        self.assertEqual([x for x in fitted[0]["content"].split("\n") if not x.startswith("[")], [x for x in msgs[0]["content"].split("\n") if not x.startswith("[")])
        self.assertEqual(fitted[1:], msgs[1:])
        self.assertIsNone(you_model.fit(msgs, count, 20))


import inkling  # noqa: E402

try:
    FORMAT = inkling.Format()
except ImportError:
    FORMAT = None


@unittest.skipUnless(FORMAT, "the training packages aren't here (npm run training-packages)")
class AtTinker(Mine):
    """The same, through inkling.py: the tokens it's asked with are the beginning of the ones it was trained on."""

    def at_tinker(self, plan, job=None):
        f = self.root / f"plan-{self.id()}.json"
        f.write_text(json.dumps(plan))
        asked = Path(f"{f}.asked")
        asked.unlink(missing_ok=True)
        events, stages, _, _ = self.reply(job or self.job(), {}, command=[str(SCRIPT)],
                                          env={"UMP_FAKE_TINKER": str(DESKTOP / "test" / "fixtures" / "fake_sampler.py"), "UMP_FAKE_SAMPLER": str(f), "TINKER_API_KEY": "tml-made-up"})
        return events, [json.loads(x) for x in asked.read_text().splitlines()] if asked.exists() else []

    def test_its_asked_the_words_it_was_trained_on(self):
        events, asked = self.at_tinker({"say": [DRAWS, "7:30 friday!"]})
        self.assertEqual([e["type"] for e in events], ["lookup", "lookup", "reply"])
        self.assertEqual(events[-1]["text"], "7:30 friday!")
        self.assertEqual([(a["path"], a["key"]) for a in asked], [(MINE, "tml-made-up")] * 2)
        row, start, _ = self.trained_on(self.job(), [DRAWS, "7:30 on Friday, I booked it"], "7:30 friday!")
        ids, weights = FORMAT.tokens(row, start)
        runs = inkling.spans_of(weights)
        self.assertEqual(len(runs), 2)  # it learns the lookup and the reply, and none of what you'd said before
        for (a, _), said in zip(runs, asked):
            self.assertEqual(said["tokens"], ids[:a])

    def test_what_goes_wrong_is_said_plainly(self):
        for trouble, why, says in (("key", "key", "Tinker didn't accept your API key. Check it in AI Settings."), ("gone", "gone", "Your model isn't at Tinker any more. Pick another in AI Settings.")):
            events, _ = self.at_tinker({"trouble": trouble})
            self.assertEqual([(e["type"], e["why"], e["text"]) for e in events], [("error", why, says)])


for name in [n for n in dir(Mine) if n.startswith("test_") and n not in vars(AtTinker)]:
    setattr(AtTinker, name, None)  # once is enough for the ones that don't go through inkling.py


if __name__ == "__main__":
    unittest.main()
