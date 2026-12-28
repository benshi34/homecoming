"""Tests for desktop/py/train.py (Train Your Own's pipeline), run as the app runs it: a process on a made-up library, with this
test standing in for the app's Codex and test/fixtures/fake_tinker.py for Tinker. No training package is needed.

Every run is a process of its own over its own folder, so they all go at once, started before the first test (setUpModule);
the tests then look at what came of them. A run is cut off by a kill (SIGKILL) at a place a test picks, and started again."""

import collections
import concurrent.futures
import contextlib
import datetime as dt
import json
import os
import re
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import closing
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[2]
REPO = DESKTOP.parent
SCRIPT = DESKTOP / "py" / "train.py"
FAKE = DESKTOP / "test" / "fixtures" / "fake_tinker.py"
sys.path.insert(0, str(DESKTOP / "test" / "fixtures"))
from train_world import GONE, GONE_WORDS, PEOPLE, PLANS, WHYS, codex, library  # noqa: E402

STEPS = ["gather", "pick", "write", "practice", "train", "check"]

SETTINGS = {"from": None, "leaveOut": [], "size": "standard", "speed": "paid", "rank": 32, "rate": 0.0003, "passes": 2}
TARGETS = {"decisions": 14, "moments": 60, "chats": 6, "practice": 12, "check": 4}


HALF = b"half a fi"  # what a file cut off in the middle can be left as


# ---------------------------------------------------------------- a run

class Run:
    """A run folder, and every process that has worked on it."""

    def __init__(self, root, corpus, name, settings=None, targets=None, answer=codex):
        self.dir, self.tinker, self.answer = root / name / "run", root / name / "tinker", answer
        self.tinker.mkdir(parents=True)
        self.job = dict(id=name, name="Sam", zone="America/Los_Angeles", settings={**SETTINGS, **(settings or {})}, targets={**TARGETS, **(targets or {})})
        self.env = {**os.environ, "CORPUS_DIR": str(corpus), "UMP_REPO": str(REPO), "HOME": str(root), "PYTHONDONTWRITEBYTECODE": "1", "UMP_TRAIN_WAIT": "0.01", "TINKER_API_KEY": "tml-made-up",
                    "UMP_FAKE_TINKER": str(FAKE), "UMP_FAKE_TINKER_DIR": str(self.tinker)}
        self.starts = []  # for each process: what it asked, the lines it printed, how it ended

    def start(self, kill=None, program=(str(SCRIPT),), stop=None, gone=False, most=None):
        """One process, to its end, or to where kill(event, asked) says so. Answers go back in no particular order. stop: where
        it's told to stop, as the app does; gone: and the app goes right then. most: the dollars agreed to."""
        asked, events, lock = [], [], threading.Lock()
        with subprocess.Popen([sys.executable, "-u", *program, "run", "--dir", str(self.dir), *(["--most", str(most)] if most is not None else [])], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=self.env) as p:
            p.stdin.write(json.dumps(self.job) + "\n")
            p.stdin.flush()
            if isinstance(kill, tuple):
                threading.Thread(target=self.watch, args=(p, *kill), daemon=True).start()
                kill = None

            def give(e):
                a = self.answer(e["step"], e["system"], e["user"])
                time.sleep(len(e["user"]) % 7 / 1000)
                with contextlib.suppress(BrokenPipeError, ValueError), lock:
                    p.stdin.write(json.dumps(dict(id=e["id"], **(a if isinstance(a, dict) else dict(text=a)))) + "\n")
                    p.stdin.flush()
            with concurrent.futures.ThreadPoolExecutor(4) as hands:
                for line in p.stdout:
                    e = json.loads(line)
                    events.append(e)
                    if e["type"] == "ask":
                        asked.append((e["step"], e["system"], e["user"]))
                    if stop and stop(e, asked):
                        with lock:
                            p.stdin.write('{"stop": true}\n')
                            p.stdin.flush()
                            if gone:
                                p.stdin.close()
                                p.stdout.close()
                                break
                        stop = None
                    if kill and kill(e, asked):
                        p.send_signal(signal.SIGKILL)
                        break
                    if e["type"] == "ask":
                        hands.submit(give, e)
            code = p.wait(30)
            err = p.stderr.read()
            with contextlib.suppress(BrokenPipeError):
                p.stdin.close()
        self.starts.append(dict(asked=asked, events=events, code=code, err=err, last=events[-1] if events else None))
        return self

    def watch(self, p, *files):
        """Kills it once one of these files is being written, or has been."""
        while p.poll() is None:
            for f in files:
                with contextlib.suppress(FileNotFoundError):
                    if (self.dir / f).stat().st_size > len(HALF):
                        return p.send_signal(signal.SIGKILL)
            time.sleep(0.0005)

    def rows(self, name):
        try:
            lines = (self.dir / name).read_text().split("\n")
        except FileNotFoundError:
            return []
        out = []
        for line in lines:
            try:
                out.append(json.loads(line))
            except ValueError:
                pass
        return out

    def calls(self, name=None):
        return [c for c in map(json.loads, (self.tinker / "calls.jsonl").read_text().splitlines()) if not name or c["call"] == name]

    def fingerprint(self):
        """What the trained model learned, and in what order."""
        path = json.loads((self.dir / "result.json").read_text())["path"]
        return json.loads((self.tinker / re.sub(r"[^\w.-]+", "_", path)).read_text())["print"]

    def said(self):
        return "\n".join(json.dumps(e) for s in self.starts for e in s["events"] if e["type"] in ("log", "error", "pause")) + "".join(s["err"] for s in self.starts)


def nth(step, n):
    """Kills at the nth message of a step."""
    return lambda e, asked: e["type"] == "ask" and e["step"] == step and sum(a[0] == step for a in asked) == n


def noted(words):
    """Kills when gathering says it's at this."""
    return lambda e, _: e["type"] == "steps" and words in e["steps"][0].get("note", "")


def making(*files):
    """Kills once one of these files is being made: nothing it prints says it's at that."""
    return files


def trained(k):
    return lambda e, _: e["type"] == "train" and e["k"] == k


def killed(root, corpus):
    """Cut off in every step, some more than once, and each time in the middle of something."""
    r = Run(root, corpus, "job")
    (r.tinker / "seconds").write_text("0.03")
    r.journaled = []
    r.dir.mkdir()
    for f in ("library.db.tmp", "known_new.db", "known_train.db.tmp", "candidates.jsonl"):  # as a kill in the middle of writing one leaves it
        (r.dir / f).write_bytes(HALF)
    for kill in (noted("Copying"), making("known_new.db", "known.db"), noted("Reading"), making("known_train.db.tmp", "known_train.db"), nth("pick", 3), nth("pick", 7), nth("write", 5), nth("write", 40), nth("practice", 9), nth("practice", 31), trained(3), trained(8), trained(13), nth("check", 11)):
        r.start(kill)
        assert r.starts[-1]["code"] == -signal.SIGKILL, (r.starts[-1]["last"], r.starts[-1]["err"])
        if (r.dir / "answers.jsonl").exists() and len(r.starts) % 2:  # and a line cut short, as a crash of the whole Mac can leave one
            for f in ("answers.jsonl", "written.jsonl", "train_log.jsonl"):
                if (r.dir / f).exists():
                    with open(r.dir / f, "ab") as fh:
                        fh.write(b'{"key": "half a li')
        r.journaled.append(len({x["key"] for x in r.rows("answers.jsonl") if "key" in x}))
    return r.start()


def limited(root, corpus):
    """Codex says its limit is reached, then that it can't be reached, that it isn't signed in; in between it answers."""
    left = {"pick": ("limit", 4), "write": ("signin", 12), "practice": ("network", 8), "check": ("ai-off", 6)}
    seen, lock = collections.Counter(), threading.Lock()

    def answer(step, system, user):
        with lock:
            seen[step] += 1
        if step in left and seen[step] > left[step][1]:
            return dict(error="Not now.", why=left[step][0], until="2027-01-01T00:00:00Z")
        return codex(step, system, user)
    r = Run(root, corpus, "job", answer=answer)
    for step in list(left):
        r.start()
        left.pop(step)
    return r.start()


def flaky(root, corpus):
    """A dropped line now and then, answers that are no use, and trouble at Tinker of each kind."""
    count, lock = iter(range(1, 10**9)), threading.Lock()

    def answer(step, system, user):
        with lock:
            n = next(count)
        if n % 11 == 0:
            return dict(error="Dropped.", why="network")
        if n % 17 == 0:
            return dict(error="Hm.", why="other")
        if system.startswith("You are grading") and n % 5 == 0:
            return "I'd say it's quite close."
        return codex(step, system, user)
    r = Run(root, corpus, "job", answer=answer)
    trouble = lambda **t: (r.tinker / "trouble.json").write_text(json.dumps(t))
    trouble(forward_backward=[0, 0, 500, *[0] * 6, 429, 0, 402])
    r.start()  # a server error, a busy one, then no balance
    trouble(load_state_with_optimizer=[401])
    r.start()  # the key is refused
    trouble(load_state_with_optimizer=[400])
    r.start()  # it can't open the saved place, and doesn't say why
    trouble(load_state_with_optimizer=[403])
    r.start()  # it's another account's
    trouble(forward_backward=[0] * 3 + [500] * 9)
    r.start()  # and Tinker is down for longer than it waits
    trouble(save_state=[500], ttl=[500], delete=[500, 0, 500])
    return r.start()


def expired(root, corpus):
    """The saved state is gone when the run comes back to it."""
    r = Run(root, corpus, "job")
    (r.tinker / "seconds").write_text("0.03")
    r.start(trained(7))
    for f in r.tinker.glob("tinker_*_weights_*"):
        f.unlink()
    return r.start()


def refused(root, corpus):
    """Tinker won't save the model, whatever is tried."""
    r = Run(root, corpus, "job", targets=dict(decisions=6, practice=4))
    (r.tinker / "trouble.json").write_text(json.dumps(dict(save_weights_for_sampler=[400] * 99)))
    return r.start()


def stopped(root, corpus):
    """Told to stop in the middle of a training step: paused, then with the app gone at once, then between two steps' files."""
    r = Run(root, corpus, "job")
    (r.tinker / "seconds").write_text("0.05")
    r.start(stop=nth("write", 5))
    r.start(stop=trained(3))
    r.start(stop=trained(7), gone=True)
    return r.start()


def lost(root, corpus):
    """The trained model is gone from Tinker at the check, with fewer moments than would stop it by themselves."""
    r = Run(root, corpus, "job", targets=dict(decisions=6, practice=4, check=2))
    (r.tinker / "trouble.json").write_text(json.dumps(dict(sample=[404] * 99)))
    return r.start().start()


def dear(root, corpus):
    """It comes to more at Tinker than was agreed to: when it's to begin, and when its saved place is gone and it's to start over."""
    r = Run(root, corpus, "job")
    (r.tinker / "seconds").write_text("0.03")
    r.start(most=0.01)
    price = r.starts[0]["last"].get("price", 0)
    r.start(trained(7), most=price)
    for f in r.tinker.glob("tinker_*_weights_*"):
        f.unlink()
    r.start(most=price)
    return r.start(most=r.starts[2]["last"].get("price", 0))


RUNS = dict(stopped=stopped, lost=lost, dear=dear, whole=lambda root, corpus: Run(root, corpus, "job").start(), killed=killed, limited=limited, flaky=flaky, expired=expired, refused=refused,
            left_out=lambda root, corpus: Run(root, corpus, "job", settings={"leaveOut": [ids(corpus)[GONE]], "speed": "free", "from": 2025}).start(),
            small=lambda root, corpus: Run(root, library(root / "corpus", days=330), "job", targets=dict(decisions=400, moments=900, chats=20, practice=300, check=3)).start())


def ids(corpus):
    env = {**os.environ, "CORPUS_DIR": str(corpus), "UMP_REPO": str(REPO), "PYTHONDONTWRITEBYTECODE": "1"}
    p = subprocess.run([sys.executable, str(SCRIPT), "survey"], input='{"name": "Sam", "zone": "America/Los_Angeles"}', capture_output=True, text=True, env=env)
    assert p.returncode == 0, p.stderr
    survey = json.loads(p.stdout)
    ids.survey = survey
    return {x["name"]: x["id"] for x in survey["people"]}


def setUpModule():
    global TMP, CORPUS, STARTED, POOL
    TMP = tempfile.TemporaryDirectory()
    root = Path(TMP.name).resolve()
    CORPUS = library(root / "corpus")
    POOL = concurrent.futures.ThreadPoolExecutor(max_workers=4)
    STARTED = {name: POOL.submit(run, root / name, CORPUS) for name, run in RUNS.items()}


def tearDownModule():
    POOL.shutdown(cancel_futures=True)
    TMP.cleanup()


def ran(name):
    return STARTED[name].result(120)


class Train(unittest.TestCase):
    maxDiff = 2000

    def done(self, r):
        s = r.starts[-1]
        self.assertEqual((s["code"], s["last"]["type"]), (0, "done"), (s["last"], s["err"]))
        return s["last"]["model"]

    # ---- a whole run

    def test_a_whole_run(self):
        r = ran("whole")
        model = self.done(r)
        self.assertEqual(model, json.loads((r.dir / "result.json").read_text()))
        train, val = r.rows("train.jsonl"), r.rows("val.jsonl")
        self.assertEqual(len(train) + len(val), TARGETS["decisions"] + TARGETS["practice"])
        self.assertEqual(model["examples"], {"decisions": sum(x["id"].startswith("decision:") for x in train), "practice": sum(x["id"].startswith("practice:") for x in train)})
        self.assertEqual(model["checked"], TARGETS["check"])
        for who in ("yours", "codex"):
            s = model["scores"][who]
            self.assertTrue(0 <= s["both"] <= min(s["call"], s["voice"]) <= 1, s)
        self.assertTrue(model["path"].startswith("tinker://"))
        self.assertGreater(model["cost"], 0)
        # The rows: the instructions with the real messages, the chat, the lookups, the reply; loss from the reply's own turns on.
        for x in train:
            self.assertEqual(set(x), {"id", "messages", "train_from"})
            roles = [m["role"] for m in x["messages"]]
            self.assertEqual(roles, ["system", *(["user", "assistant"] * (len(roles) // 2))])
            self.assertIn("Below, REAL: your real messages with", x["messages"][0]["content"])
            self.assertRegex(x["messages"][x["train_from"] - 1]["content"], r"(?m)^Now: ")
        self.assertTrue(any(x["messages"][x["train_from"]]["content"].startswith(("FIND:", "SQL:")) for x in train))
        self.assertTrue(any(x["train_from"] == len(x["messages"]) - 1 for x in train))
        # What the model was trained on is the examples, in order, on the paid model.
        self.assertEqual(r.calls("create"), [{"call": "create", "model": "thinkingmachines/Inkling-2-Mini", "rank": 32}])
        self.assertEqual(len(r.calls("optim_step")), model["steps"])
        rates = [c["rate"] for c in r.calls("optim_step")]
        self.assertAlmostEqual(max(rates), 0.0003)
        self.assertLess(rates[-1], 0.0001)
        # Only the model is left at Tinker, and it doesn't expire. Nothing big is left here.
        kept = [json.loads(f.read_text()) for f in r.tinker.glob("tinker_*")]
        self.assertEqual([(k["path"], k["ttl"]) for k in kept], [(model["path"], None)])
        self.assertEqual(sorted(f.name for f in r.dir.iterdir()),
                         ["answers.jsonl", "candidates.jsonl", "check.jsonl", "compare.json", "job.json", "lock", "plan.json", "practice.jsonl", "result.json", "train.jsonl", "train_log.jsonl", "val.jsonl", "verdicts.jsonl", "written.jsonl"])
        self.assertEqual({oct(f.stat().st_mode & 0o777) for f in r.dir.iterdir()}, {"0o600"})
        self.assertEqual(oct(r.dir.stat().st_mode & 0o777), "0o700")

    def test_progress_only_moves_forward_and_ends_full(self):
        for name in ("whole", "small", "killed"):
            for s in ran(name).starts:
                last = {}
                for e in s["events"]:
                    if e["type"] != "steps":
                        continue
                    self.assertEqual([x["id"] for x in e["steps"]], STEPS)
                    for x in e["steps"]:
                        share = 1 if x["status"] == "done" else x["done"] / x["total"] if x["total"] else 0
                        self.assertGreaterEqual(share + 1e-9, last.get(x["id"], 0), (name, x))
                        self.assertLessEqual(share, 1)
                        last[x["id"]] = share
                if (s["last"] or {}).get("type") == "done":  # one killed says nothing last
                    self.assertEqual(last, dict.fromkeys(STEPS, 1))
        s = ran("whole").starts[0]
        told, steps = [e for e in s["events"] if e["type"] == "train"], [x for x in ran("whole").rows("train_log.jsonl") if "loss" in x]
        self.assertEqual([e["k"] for e in told], list(range(1, steps[-1]["of"] + 1)))
        self.assertEqual([e["cost"] for e in told], sorted(e["cost"] for e in told))
        self.assertGreater(steps[0]["loss"], steps[-1]["loss"])

    def test_codex_is_asked_several_at_once_and_only_what_it_should_be(self):
        s = ran("whole").starts[0]
        by = collections.defaultdict(list)
        for step, system, user in s["asked"]:
            by[step].append(system)
        self.assertEqual(set(by), {"pick", "write", "practice", "check"})
        self.assertGreater(len(by["check"]), 6 * TARGETS["check"] - 1)  # Codex's reply and rewrite, and two grades for each of the two
        for system in by["check"]:
            if system.startswith("You are Sam."):
                self.assertNotIn("Below, REAL:", system)  # Codex as Query a Past You asks it today
        for step in ("write", "practice"):
            for system in by[step]:
                if system.startswith("You are Sam."):
                    self.assertIn("Below, REAL:", system)

    def test_no_names_in_what_the_page_compares(self):
        r = ran("whole")
        compare = json.loads((r.dir / "compare.json").read_text())
        self.assertEqual(len(compare), TARGETS["check"])
        for c in compare:
            self.assertEqual(set(c), {"id", "at", "chat", "real", "yours", "codex"})
            self.assertTrue(c["chat"] and all(x["who"] in ("me", "them") for x in c["chat"]))
        self.assertNotRegex(json.dumps(compare), "|".join(w for p in PEOPLE for w in p.split()))

    # ---- stopping

    def test_killed_in_every_step_it_ends_the_same(self):
        whole, r = ran("whole"), ran("killed")
        a, b = self.done(whole), self.done(r)
        for f in ("job.json", "candidates.jsonl", "train.jsonl", "val.jsonl", "compare.json"):
            self.assertEqual((whole.dir / f).read_bytes(), (r.dir / f).read_bytes(), f)
        self.assertEqual({k: a[k] for k in ("steps", "scores", "examples", "checked")}, {k: b[k] for k in ("steps", "scores", "examples", "checked")})
        self.assertEqual(whole.fingerprint(), r.fingerprint())  # the same examples, in the same order, at the same rates
        self.assertGreater(b["cost"], a["cost"])  # what was done twice was paid for twice, and is counted
        self.assertEqual(len(list(r.tinker.glob("tinker_*"))), 1)

    def test_nothing_answered_is_asked_again(self):
        r = ran("killed")
        keys = [x["key"] for x in r.rows("answers.jsonl") if "key" in x and "text" in x]
        self.assertEqual(len(keys), len(set(keys)))  # each answer is written down as it comes: one asked for twice would be here twice
        before = 0
        for s, journaled in zip(r.starts, r.journaled):  # and what had no answer yet at a kill was only what was in the air
            self.assertLessEqual(len(s["asked"]) - (journaled - before), 5)
            before = journaled
        for f, key in (("verdicts.jsonl", "id"), ("written.jsonl", "id"), ("check.jsonl", "id")):
            rows = [x[key] for x in r.rows(f)]
            self.assertEqual(len(rows), len(set(rows)), f)

    def test_training_goes_on_from_the_newest_state(self):
        r = ran("killed")
        points = [[e["k"] for e in s["events"] if e["type"] == "train"] for s in r.starts]
        first = [p[0] for p in points if p]
        self.assertEqual(first, [1, 1, 6, 11])  # killed at 3 (nothing saved yet), 8 (saved at 5) and 13 (at 10)
        self.assertEqual({c["path"].rsplit("/", 1)[1] for c in r.calls("load_state_with_optimizer")}, {"job-step5", "job-step10"})

    def test_it_wont_start_without_a_name(self):
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "CORPUS_DIR": d, "UMP_REPO": str(REPO), "PYTHONDONTWRITEBYTECODE": "1"}
            p = subprocess.run([sys.executable, str(SCRIPT), "run", "--dir", f"{d}/run"], input=json.dumps(dict(id="job", name="", zone="UTC", settings=SETTINGS, targets=TARGETS)) + "\n", capture_output=True, text=True, env=env)
            self.assertEqual((p.returncode, json.loads(p.stdout)["type"]), (1, "error"), p.stderr)
            self.assertIn("your name", p.stdout)
            self.assertFalse(Path(d, "run", "job.json").exists())  # so the next start can bring one

    def test_a_limit_pauses_it_and_it_goes_on(self):
        whole, r = ran("whole"), ran("limited")
        self.assertEqual([(s["code"], s["last"]["type"], s["last"].get("why")) for s in r.starts],
                         [(0, "pause", "limit"), (0, "pause", "signin"), (0, "pause", "network"), (0, "pause", "ai-off"), (0, "done", None)])
        self.assertEqual((whole.dir / "train.jsonl").read_bytes(), (r.dir / "train.jsonl").read_bytes())
        for s in r.starts[:1]:  # it stopped asking: past the first refusal only what was on its way, however slow the Mac
            self.assertLess(len(s["asked"]), 20)

    def test_trouble_is_waited_out_or_pauses_it(self):
        whole, r = ran("whole"), ran("flaky")
        self.assertEqual([(s["last"]["type"], s["last"].get("why")) for s in r.starts],
                         [("pause", "tinker-balance"), ("pause", "tinker-key"), ("pause", "other"), ("pause", "tinker-key"), ("pause", "network"), ("done", None)])
        self.assertGreater([e["k"] for e in r.starts[4]["events"] if e["type"] == "train"][0], 5)  # not over from the start, which would be paid for again
        self.assertEqual((whole.dir / "train.jsonl").read_bytes(), (r.dir / "train.jsonl").read_bytes())
        self.assertEqual(whole.fingerprint(), r.fingerprint())

    def test_told_to_stop_it_saves_its_place_first(self):
        r = ran("stopped")
        self.done(r)
        self.assertEqual([(s["code"], s["last"]["type"], s["last"].get("why")) for s in r.starts[:2]], [(0, "pause", "you")] * 2)
        self.assertEqual(r.starts[2]["code"], 0, r.starts[2]["err"])
        self.assertTrue(any(e["steps"][4].get("note") == "Saving its place" for e in r.starts[1]["events"] if e["type"] == "steps"))
        steps = [x["k"] for x in r.rows("train_log.jsonl") if "loss" in x]
        self.assertEqual(steps, list(range(1, len(steps) + 1)))  # no step is paid for twice
        self.assertEqual(len(r.calls("forward_backward")), len(steps))
        self.assertEqual(ran("whole").fingerprint(), r.fingerprint())

    def test_a_model_gone_from_tinker_ends_the_check(self):
        r = ran("lost")
        for s in r.starts:
            self.assertEqual((s["code"], s["last"]["type"], s["last"]["text"]), (1, "error", "The model it trained isn't at Tinker any more. Delete this training and start again."))
        self.assertFalse((r.dir / "result.json").exists())

    def test_it_asks_before_training_for_more_than_was_agreed(self):
        r = ran("dear")
        self.done(r)
        first, _, again, _ = r.starts
        self.assertEqual([(s["last"]["type"], s["last"].get("why")) for s in (first, again)], [("pause", "price")] * 2)
        self.assertFalse([e for e in first["events"] if e["type"] == "train"])  # nothing was paid for yet
        whole = [x for x in ran("whole").rows("train_log.jsonl") if "loss" in x][-1]["cost"]
        self.assertAlmostEqual(first["last"]["price"], whole, delta=0.011)
        self.assertGreater(again["last"]["price"], first["last"]["price"])  # with what was spent before its place was lost
        self.assertLessEqual([x for x in r.rows("train_log.jsonl") if "loss" in x][-1]["cost"], again["last"]["price"])

    def test_what_the_check_spends_is_counted_as_it_goes(self):
        r = ran("killed")  # in the check too, with replies made that weren't graded yet
        sampled = [x["sampled"] for x in r.rows("train_log.jsonl") if "sampled" in x]
        self.assertTrue(all(x > 0 for x in sampled))
        self.assertLessEqual(len(r.calls("sample")) - len(sampled), 4)  # but what was in the air at the kill
        self.assertGreaterEqual(len(sampled), len(ran("whole").calls("sample")))
        trained_ = [x for x in r.rows("train_log.jsonl") if "loss" in x][-1]["cost"]
        self.assertEqual(json.loads((r.dir / "result.json").read_text())["cost"], round(trained_ + sum(sampled), 2))

    def test_what_tinker_wont_do_ends_it(self):
        r = ran("refused")  # and doesn't train again and again, which is paid for each time
        s = r.starts[0]
        self.assertEqual((s["code"], s["last"]["type"], s["last"]["text"]), (1, "error", "Tinker refused the training."))
        self.assertTrue(s["last"]["raw"].startswith("train: "), s["last"])  # Tinker's own words, for errors.log
        self.assertLessEqual(len(r.calls("save_weights_for_sampler")), 4)

    def test_an_expired_state_starts_the_training_over(self):
        r = ran("expired")
        self.done(r)
        self.assertEqual([e["k"] for e in r.starts[1]["events"] if e["type"] == "train"][0], 1)
        self.assertTrue(any("Starting over" in e["steps"][4].get("note", "") for e in r.starts[1]["events"] if e["type"] == "steps"))
        self.assertEqual({a[0] for a in r.starts[1]["asked"]}, {"check"})
        self.assertEqual(ran("whole").fingerprint(), r.fingerprint())

    # ---- what must not get out, or in

    def test_people_left_out_are_nowhere(self):
        r = ran("left_out")
        self.done(r)
        for step, system, user in r.starts[0]["asked"]:
            asked = re.sub(r"(?m)^SQL: .*$", "", system + "\n" + user)  # the stand-in looks him up by his word: what comes back must be nothing
            self.assertIsNone(GONE_WORDS.search(asked), step)
        for f in ("train.jsonl", "val.jsonl", "candidates.jsonl", "written.jsonl", "practice.jsonl", "check.jsonl", "plan.json", "compare.json"):
            text = re.sub(r"SQL: select[^\"\\]*", "", (r.dir / f).read_text())
            self.assertIsNone(GONE_WORDS.search(text), f)
        self.assertTrue(any(GONE_WORDS.search(re.sub(r"(?m)^SQL: .*$", "", u)) for _, _, u in ran("whole").starts[0]["asked"]))  # as he would be
        self.assertTrue(any("lantern show" in u.lower() for _, _, u in r.starts[0]["asked"]))  # what isn't his is still found
        group = re.compile("who has the tickets|snacks this time|lantern crew", re.I)  # nor what others wrote in the group he's in
        used = lambda r: [system + user for _, system, user in r.starts[0]["asked"]] + [(r.dir / "train.jsonl").read_text()]
        self.assertFalse(any(map(group.search, used(r))))
        self.assertTrue(any(map(group.search, used(ran("whole")))))
        self.assertEqual({c["model"] for c in r.calls("create")}, {"thinkingmachines/Inkling-2-Mini:peft:65536:free"})
        self.assertEqual(r.starts[0]["last"]["model"]["cost"], 0)

    def test_held_out_weeks_are_nowhere_before_the_check(self):
        for name in ("whole", "left_out"):
            r = ran(name)
            plan = json.loads((r.dir / "plan.json").read_text())
            held = {c["id"]: c for c in r.rows("candidates.jsonl") if c["held"]}
            self.assertTrue(held and {c["day"] for c in held.values()} <= set(plan["held"]))
            self.assertLess(len(plan["held"]), 1000 * 0.3)
            numbers = {int(re.search(r"number (\d+)", c["reply"])[1]) for c in held.values() if "number" in c["reply"]}
            self.assertGreater(len(numbers), 3)
            there = lambda text: numbers & {int(x) for x in re.findall(r"number (\d+)", text)}
            for f in ("train.jsonl", "val.jsonl"):
                self.assertEqual(there((r.dir / f).read_text()), set(), f)
            for step, system, user in r.starts[0]["asked"]:
                if step in ("write", "practice"):
                    self.assertEqual(there(system + user), set(), step)
            self.assertEqual({c["id"] for c in r.rows("check.jsonl")} - set(held), set())
            for day in plan["held"]:
                for x in r.rows("train.jsonl"):
                    self.assertNotIn(f"\n[{day} ", x["messages"][0]["content"])

    def test_what_you_also_say_at_other_times_gives_nothing_away(self):
        """A held-out reply that's a stock phrase of yours isn't one: an example with it in stays."""
        with closing(sqlite3.connect(f"file:{CORPUS / 'corpus.db'}?mode=ro", uri=True)) as con:
            day, once = con.execute("select substr(ts, 1, 10), text from records where text like '%number %' order by ts limit 1 offset 40").fetchone()
            self.assertGreater(con.execute("select count(*) from records where text = 'pretty sure about it' and substr(ts, 1, 10) != ?", (day,)).fetchone()[0], 5)
        p = subprocess.run([sys.executable, "-c", SAID, str(DESKTOP / "py"), str(CORPUS / "corpus.db"), day, once, "pretty sure about it"], capture_output=True, text=True, env={**os.environ, "UMP_REPO": str(REPO)}, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr[-2000:])
        self.assertEqual(json.loads(p.stdout), [once])

    def test_practice_counts_as_it_goes(self):
        """A conversation takes minutes: its replies are counted before it's over."""
        told = [x["done"] for e in ran("killed").starts[-1]["events"] + ran("whole").starts[0]["events"] if e["type"] == "steps" for x in e["steps"] if x["id"] == "practice" and x["status"] == "running"]
        self.assertTrue(any(0 < n < TARGETS["practice"] for n in told), told)

    def test_no_message_in_what_it_logs(self):
        for name in RUNS:
            said = ran(name).said()
            self.assertNotRegex(said, "|".join(map(re.escape, [*PLANS, *WHYS, "number ", "tickets", *(w for p in PEOPLE for w in p.split())])), name)

    # ---- a small library, the settings

    def test_a_small_library_makes_what_it_can(self):
        r = ran("small")
        model = self.done(r)
        self.assertLess(model["examples"]["decisions"], 200)
        self.assertGreater(model["examples"]["decisions"], 20)
        practice = json.loads((r.dir / "plan.json").read_text())["practice"]
        self.assertEqual((practice["relaxed"], practice["needs"]), (True, [150, 50, 20]))  # nobody has 300 messages
        self.assertEqual({"topic", "first", "share"}, {c["shape"] for c in practice["chats"]})
        self.assertTrue(any("few have much history" in e["text"] for e in r.starts[0]["events"] if e["type"] == "log"))

    def test_it_learns_from_the_first_year_on(self):
        r = ran("left_out")
        self.assertGreaterEqual(min(c["day"] for c in r.rows("candidates.jsonl")), "2025-01-01")
        self.assertGreaterEqual(min(c["clock"] for c in json.loads((r.dir / "plan.json").read_text())["practice"]["chats"]), "2025")
        self.assertLess(min(c["day"] for c in ran("whole").rows("candidates.jsonl")), "2024-03-01")
        # And nothing from before it is read for the ones after: not in the chat, your real messages, or what a lookup finds.
        with closing(sqlite3.connect(CORPUS / "corpus.db")) as con:
            before = {n[1] for (x,) in con.execute("select text from records where is_me = '1' and ts < '2025-01-01'") if (n := re.search(r"number (\d+)", x))}
        self.assertGreater(len(before), 200)
        old = lambda text: before & set(re.findall(r"number (\d+)", text)) or re.findall(r"\n\[2024-|\bts=2024-", text)
        for step, system, user in r.starts[0]["asked"]:
            self.assertFalse(old(system + user), step)
        for f in ("train.jsonl", "val.jsonl", "practice.jsonl", "check.jsonl", "compare.json"):
            self.assertFalse(old((r.dir / f).read_text().replace("\\n", "\n")), f)
        self.assertTrue(any(old(system + user) for _, system, user in ran("whole").starts[0]["asked"]))

    def test_a_finished_run_says_so_again(self):
        r = ran("expired")
        r.start()
        self.assertEqual(r.starts[-1]["last"], {"type": "done", "model": json.loads((r.dir / "result.json").read_text())})
        self.assertEqual(r.starts[-1]["asked"], [])

    def test_it_stops_when_the_app_is_gone(self):
        r = Run(Path(TMP.name).resolve() / "gone", CORPUS, "job")
        with subprocess.Popen([sys.executable, "-u", str(SCRIPT), "run", "--dir", str(r.dir)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=r.env) as p:
            p.stdin.write(json.dumps(r.job) + "\n")
            p.stdin.flush()
            next(line for line in p.stdout if '"ask"' in line)
            p.stdin.close()
            at = time.monotonic()
            self.assertEqual(p.wait(10), 0)
            self.assertLess(time.monotonic() - at, 3)

    def test_no_room_and_no_library(self):
        r = Run(Path(TMP.name).resolve() / "nothing", Path(TMP.name) / "no-corpus", "job")
        r.start()
        self.assertEqual((r.starts[0]["code"], r.starts[0]["last"]), (1, {"type": "error", "text": "There's no library yet: read some sources first."}))
        r = Run(Path(TMP.name).resolve() / "full", CORPUS, "job")
        r.start(program=["-c", f"import sys, shutil, types; sys.path.insert(0, {str(DESKTOP / 'py')!r}); shutil.disk_usage = lambda _: types.SimpleNamespace(free=1000); import train; train.main()"])
        self.assertEqual((r.starts[0]["code"], r.starts[0]["last"]["type"], r.starts[0]["last"]["why"]), (0, "pause", "space"))
        r.start(nth("pick", 1))  # and once there is some, it goes on
        self.assertEqual(r.starts[1]["code"], -signal.SIGKILL)

    # ---- the other commands

    def test_survey(self):
        by = ids(CORPUS)
        survey = ids.survey
        self.assertEqual(set(by), {*PEOPLE, GONE})
        with closing(sqlite3.connect(CORPUS / "corpus.db")) as con:
            for p in survey["people"]:
                n, yours = con.execute("select count(*), sum(lower(is_me) in ('1', 'true')) from records where kind = 'message' and thread_name = ?", (p["name"],)).fetchone()
                self.assertEqual((p["messages"], p["yours"], p["practice"]), (n, yours, n >= 300 and yours >= 100), p["name"])
        self.assertEqual([y["year"] for y in survey["years"]], [2024, 2025, 2026])
        self.assertEqual(sum(y["replies"] for y in survey["years"]), sum(p["yours"] for p in survey["people"]))  # every one is a reply of its own here
        self.assertEqual([p["messages"] for p in survey["people"]], sorted((p["messages"] for p in survey["people"]), reverse=True))

    def test_a_quick_back_and_forth_is_as_many_replies(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "normalized").mkdir()
            at = lambda i: (dt.datetime(2025, 3, 1, tzinfo=dt.timezone.utc) + dt.timedelta(seconds=30 * i)).strftime("%Y-%m-%dT%H:%M:%SZ")
            rows = [dict(id=f"m{i}", source="imessage", kind="message", ts=at(i), author="me" if i % 3 else PEOPLE[0], is_me=bool(i % 3), thread="t", thread_name=PEOPLE[0], text="sounds good to me") for i in range(60)]
            (Path(d) / "normalized" / "imessage.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
            subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env={**os.environ, "CORPUS_DIR": d}, capture_output=True)
            survey = self.command("survey", stdin='{"name": "Sam", "zone": "UTC"}', CORPUS_DIR=d)
        self.assertEqual((survey["years"], survey["people"][0]["yours"]), ([{"year": 2025, "replies": 20}], 40))  # two of yours together are one, up to theirs

    def command(self, *args, stdin="", **env):
        r = ran("whole")
        p = subprocess.run([sys.executable, str(SCRIPT), *args], input=stdin, capture_output=True, text=True, env={**r.env, **env})
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout)

    def test_check_key_and_delete(self):
        with tempfile.TemporaryDirectory() as d:
            here = dict(UMP_FAKE_TINKER_DIR=d)
            self.assertEqual(self.command("check-key", **here), {"ok": True})
            self.assertEqual(self.command("check-key", TINKER_API_KEY="nope", **here), {"ok": False, "text": "Tinker didn't accept this key. Copy it again from Tinker's page."})
            (Path(d) / "trouble.json").write_text(json.dumps({"capabilities": [402], "delete": [0, 500, 0, 403]}))
            self.assertIn("no balance", self.command("check-key", **here)["text"])
            for i in (1, 2, 4):
                (Path(d) / f"tinker_run_sampler_weights_{i}").write_text("{}")
            paths = [f"tinker://run/sampler_weights/{i}" for i in (1, 2, 3, 4)]
            self.assertEqual(self.command("delete", stdin=json.dumps({"paths": paths}), **here), {"deleted": 2, "failed": 2, "refused": 1})  # one failed; one was gone already; one isn't this key's to delete
            self.assertTrue((Path(d) / "tinker_run_sampler_weights_4").exists())
            self.assertFalse((Path(d) / "tinker_run_sampler_weights_1").exists())


# The training step alone, on Tinker's own package, against a server on this Mac (tinker_server.py) that also gives losses.
TUNE = """
import array, json, os, sys
sys.path[:0] = sys.argv[1].split(os.pathsep)
import inkling, tinker_server
from pathlib import Path
import train_tune
from train_run import Lines

inkling.sdk()  # it puts Tinker's package on the path
from tinker.proto import tinker_public_pb2 as pb
rows = [json.loads(x) for x in open(sys.argv[2])]
form = inkling.Format()
class Server(tinker_server.Tinker):
    def answer(self, method, path, body):
        if path.endswith("/forward_backward"):  # a loss of 2 on every token, for as many examples as a step can have
            r = pb.ArrayRecord(type_tag="ArrayRecord", num_datums=len(now))
            data, offsets = array.array("f"), array.array("q", [0])
            for n in now: data.extend([-2.0] * n); offsets.append(len(data) * 4)
            r.fields["logprobs"].CopyFrom(pb.BatchedTensor(data=data.tobytes(), offsets=offsets.tobytes(), dtype=pb.DTYPE_FLOAT32))
            return (self.later(pb.ForwardBackwardOutput(loss_fn_output_type="ArrayRecord", loss_fn_outputs=[r]).SerializeToString()),)
        return super().answer(method, path, body)
now, plain = [], train_tune.Tune._step
def step(self, form, client, ids, k, of):
    now[:] = [len(form.tokens(*self.examples[i])[0]) - 1 for i in ids]
    return plain(self, form, client, ids, k, of)
train_tune.Tune._step, train_tune.STEP_TOKENS = step, 12000
with Server() as t:
    os.environ["TINKER_BASE_URL"] = t.url
    told = []
    out = train_tune.Tune("job", {r["id"]: (r["messages"], r["train_from"]) for r in rows}, dict(rank=8, rate=1e-3, passes=1, speed="paid"), Lines(Path(sys.argv[2]).parent / "log"), lambda *a: told.append(a), lambda _: None).go()
    lost = [r["loss"] for r in Lines(Path(sys.argv[2]).parent / "log").read() if "loss" in r]
    asked = [p.removeprefix("/api/v1/") for _, p, _ in t.asked]
loss = {r["id"]: [form.tokenizer.decode(ids[a:b]) for ids, w in [form.tokens(r["messages"], r["train_from"])] for a, b in inkling.spans_of(w)] for r in rows}
print(json.dumps(dict(out=out, told=told, lost=lost, asked=asked, loss=loss)))
"""


SAID = """
import json, sys
sys.path.insert(0, sys.argv[1])
import train
r = train.Run.__new__(train.Run)
r.library, r.near = sys.argv[2], {sys.argv[3]}
print(json.dumps(sorted(r.said_only_then(sys.argv[4:]))))
"""


# A training of one step on the stand-in, and how long each thing asked of Tinker was given.
GIVEN = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import train_tune
from train_run import Lines
given, notes = {}, []
def settled(do, seconds=train_tune.LONGEST):
    given[sys._getframe(1).f_code.co_name] = seconds
    return do()
train_tune.settled = settled
said = [dict(role="system", content="You are Ada."), dict(role="user", content="Tea?"), dict(role="assistant", content="yes")]
for speed in ("free", "paid"):
    train_tune.Tune(speed, {"a": (said, 2)}, dict(rank=8, rate=1e-3, passes=1, speed=speed), Lines(Path(sys.argv[2]) / speed), lambda *a: None, notes.append).go()
    given[speed] = given.pop("_step")
print(json.dumps([given["free"], given["paid"], notes]))
"""


def packages():
    """Whether Tinker's package and Inkling's text format are here (npm run training-packages)."""
    look = "import sys; sys.path.insert(0, sys.argv[1]); import inkling; inkling.Format(); inkling.sdk()"
    return subprocess.run([sys.executable, "-c", look, str(DESKTOP / "py")], capture_output=True).returncode == 0


class InLine(unittest.TestCase):
    def test_a_step_on_the_free_model_waits_its_turn_for_hours(self):
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "TINKER_API_KEY": "tml-made-up", "UMP_FAKE_TINKER": str(DESKTOP / "test/fixtures/fake_tinker.py"), "UMP_FAKE_TINKER_DIR": str(Path(d) / "tinker")}
            p = subprocess.run([sys.executable, "-c", GIVEN, str(DESKTOP / "py"), d], capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr[-2000:])
        free, paid, notes = json.loads(p.stdout.strip().split("\n")[-1])
        self.assertEqual((free, paid), (6 * 3600, 3600))
        self.assertIn("Waiting its turn at Tinker", notes)
        self.assertIn("Waiting for Tinker", notes)


ON = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import train_tune
from train_run import Lines
said = [dict(role="system", content="You are Ada."), dict(role="user", content="Tea?"), dict(role="assistant", content="yes")]
lines = Lines(Path(sys.argv[2]) / "log")
tune = lambda speed: train_tune.Tune("ada", {"a": (said, 2)}, dict(rank=8, rate=1e-3, passes=1, speed=speed), lines, lambda *a: None, lambda t: None)
free = tune("free")
free._write(on=free.model)
free._write(k=1, of=2, loss=1.0, tokens=5000000, cost=0)
free._write(state="tinker://free/state", k=1)
again, paid = tune("free"), tune("paid")
seen = [again.k, len(again.states)]
paid.go()
rows = lines.read()
after = rows[[i for i, r in enumerate(rows) if r.get("on") == paid.model][0]:]
print(json.dumps([seen, [r["k"] for r in after if "loss" in r], paid.cost, tune("paid").k, len({r["on"] for r in rows if "on" in r})]))
"""


class FreeThenPaid(unittest.TestCase):
    def test_the_paid_model_starts_from_the_examples_and_isnt_charged_for_the_free_ones_steps(self):
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "TINKER_API_KEY": "tml-made-up", "UMP_FAKE_TINKER": str(DESKTOP / "test/fixtures/fake_tinker.py"), "UMP_FAKE_TINKER_DIR": str(Path(d) / "tinker")}
            p = subprocess.run([sys.executable, "-c", ON, str(DESKTOP / "py"), d], capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr[-2000:])
        seen, steps, cost, k, models = json.loads(p.stdout.strip().split("\n")[-1])
        self.assertEqual((seen, steps, k, models), ([1, 1], [1], 1, 2))
        self.assertLess(cost, 0.01, "5 million of the free one's tokens aren't in it")


class OnTinkersPackage(unittest.TestCase):
    def test_the_examples_and_the_training_step(self):
        if not packages():
            self.skipTest("the training packages aren't here (npm run training-packages)")
        rows = ran("whole").rows("train.jsonl")
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "rows").write_text("".join(json.dumps(r) + "\n" for r in rows))
            paths = [DESKTOP / "py", DESKTOP / "test" / "fixtures", REPO / "harness", REPO / "training"]
            p = subprocess.run([sys.executable, "-c", TUNE, os.pathsep.join(map(str, paths)), str(Path(d) / "rows")], capture_output=True, text=True, env={**os.environ, "TINKER_API_KEY": "tml-made-up"}, timeout=90)
        self.assertEqual(p.returncode, 0, p.stderr[-3000:])
        got = json.loads(p.stdout.strip().split("\n")[-1])
        for r in rows:  # loss on the lookups and the reply, and on nothing before them
            want = [m["content"] for m in r["messages"][r["train_from"]:] if m["role"] == "assistant"]
            self.assertEqual(len(got["loss"][r["id"]]), len(want), r["id"])
            for text, learned in zip(want, got["loss"][r["id"]]):
                self.assertIn(text, learned)
                self.assertLess(len(learned), len(text) + 80)
        path, steps, cost = got["out"]
        self.assertEqual((path, steps), ("tinker://run-1/sampler_weights/job", len(got["told"])))
        self.assertGreater(steps, 5)
        self.assertTrue(all(0 < loss <= 2.001 for loss in got["lost"]), got["lost"])
        self.assertGreater(cost, 0)
        self.assertEqual([got["asked"].count(x) for x in ("forward_backward", "optim_step", "save_weights_for_sampler")], [steps, steps, 1])


if __name__ == "__main__":
    unittest.main()
