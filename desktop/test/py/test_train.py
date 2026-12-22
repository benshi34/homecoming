"""Tests for desktop/py/train.py (Train Your Own's pipeline), run as the app runs it: a process on a made-up library, with this
test standing in for the app's Codex and test/fixtures/fake_tinker.py for Tinker. No training package is needed.

Every run is a process of its own over its own folder, so they all go at once, started before the first test (setUpModule);
the tests then look at what came of them. A run is cut off by a kill (SIGKILL) at a place a test picks, and started again."""

import collections
import concurrent.futures
import contextlib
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

    def start(self, kill=None, program=(str(SCRIPT),)):
        """One process, to its end, or to where kill(event, asked) says so. Answers go back in no particular order."""
        asked, events, lock = [], [], threading.Lock()
        with subprocess.Popen([sys.executable, "-u", *program, "run", "--dir", str(self.dir)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=self.env) as p:
            p.stdin.write(json.dumps(self.job) + "\n")
            p.stdin.flush()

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


def trained(k):
    return lambda e, _: e["type"] == "train" and e["k"] == k


def killed(root, corpus):
    """Cut off in every step, some more than once, and each time in the middle of something."""
    r = Run(root, corpus, "job")
    (r.tinker / "seconds").write_text("0.03")
    r.journaled = []
    r.dir.mkdir()
    for f in ("library.db.tmp", "known_new.db", "known_train.db.tmp", "candidates.jsonl"):  # as a kill in the middle of writing one leaves it
        (r.dir / f).write_bytes(b"half a fi")
    for kill in (noted("Copying"), noted("Making it quick"), noted("Reading"), noted("Setting some weeks"), nth("pick", 3), nth("pick", 7), nth("write", 5), nth("write", 40), nth("practice", 9), nth("practice", 31), trained(3), trained(8), trained(13), nth("check", 11)):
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


RUNS = dict(whole=lambda root, corpus: Run(root, corpus, "job").start(), killed=killed, limited=limited, flaky=flaky, expired=expired, refused=refused,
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
                if s["last"]["type"] == "done":
                    self.assertEqual(last, dict.fromkeys(STEPS, 1))
        s = ran("whole").starts[0]
        curve = [e for e in s["events"] if e["type"] == "train"]
        self.assertEqual([e["k"] for e in curve], list(range(1, curve[-1]["of"] + 1)))
        self.assertGreater(curve[0]["loss"], curve[-1]["loss"])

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
            self.assertIn(c["better"], ("yours", "codex", "same"))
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
        self.assertEqual([(s["last"]["type"], s["last"].get("why")) for s in r.starts], [("pause", "tinker-balance"), ("pause", "tinker-key"), ("pause", "network"), ("done", None)])
        self.assertEqual((whole.dir / "train.jsonl").read_bytes(), (r.dir / "train.jsonl").read_bytes())
        self.assertEqual(whole.fingerprint(), r.fingerprint())

    def test_what_tinker_wont_do_ends_it(self):
        r = ran("refused")  # and doesn't train again and again, which is paid for each time
        s = r.starts[0]
        self.assertEqual((s["code"], s["last"]), (1, {"type": "error", "text": "Tinker refused the training."}))
        self.assertLessEqual(len(r.calls("save_weights_for_sampler")), 4)

    def test_an_expired_state_starts_the_training_over(self):
        r = ran("expired")
        self.done(r)
        self.assertEqual([e["k"] for e in r.starts[1]["events"] if e["type"] == "train"][0], 1)
        self.assertTrue(any("starting over" in e["steps"][4].get("note", "") for e in r.starts[1]["events"] if e["type"] == "steps"))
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
            (Path(d) / "trouble.json").write_text(json.dumps({"capabilities": [402], "delete": [0, 500]}))
            self.assertIn("no balance", self.command("check-key", **here)["text"])
            for i in (1, 2):
                (Path(d) / f"tinker_run_sampler_weights_{i}").write_text("{}")
            paths = [f"tinker://run/sampler_weights/{i}" for i in (1, 2, 3)]
            self.assertEqual(self.command("delete", stdin=json.dumps({"paths": paths}), **here), {"deleted": 2, "failed": 1})  # one refused; one was gone already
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
    asked = [p.removeprefix("/api/v1/") for _, p, _ in t.asked]
loss = {r["id"]: [form.tokenizer.decode(ids[a:b]) for ids, w in [form.tokens(r["messages"], r["train_from"])] for a, b in inkling.spans_of(w)] for r in rows}
print(json.dumps(dict(out=out, told=told, asked=asked, loss=loss)))
"""


def packages():
    """Whether Tinker's package and Inkling's text format are here (npm run training-packages)."""
    look = "import sys; sys.path.insert(0, sys.argv[1]); import inkling; inkling.Format(); inkling.sdk()"
    return subprocess.run([sys.executable, "-c", look, str(DESKTOP / "py")], capture_output=True).returncode == 0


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
        self.assertTrue(all(0 < loss <= 2.001 for _, _, loss, _ in got["told"]), got["told"])
        self.assertGreater(cost, 0)
        self.assertEqual([got["asked"].count(x) for x in ("forward_backward", "optim_step", "save_weights_for_sampler")], [steps, steps, 1])


if __name__ == "__main__":
    unittest.main()
