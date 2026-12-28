"""What a Train Your Own run (train.py) stands on, whatever step it's in: files that only grow, Codex's answers through the
app, the progress it reports, and working down a list that can be cut off at any instant and picked up again.

A kill is the normal way to stop. So nothing is held in memory that isn't on file first: an answer is written down the
moment it arrives (answers.jsonl), an item's result as soon as it has one, and the same command started again works its way
back to the same place from those, asking only what was never answered.
"""
import collections
import errno
import hashlib
import json
import os
import sqlite3
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

WAIT = float(os.environ.get("UMP_TRAIN_WAIT") or 1)  # tests: every wait is this many times as long
SETTLE = 10  # seconds a run that must stop still listens for the answers to what it already asked
SAVING = 120  # seconds it has to finish a training step and save its place, when it's told to stop
LEAVING = threading.Event()  # it's been told to, and is on its way out: nobody need be listening any more


class Pause(Exception):
    """The run can't go on now, and can later. `why` is one of training.ts's TrainPause; `more` goes to the app with it."""

    def __init__(self, why, text, **more):
        super().__init__(text)
        self.why, self.text, self.more = why, text, more


class Fail(Exception):
    """Waiting won't help. The text can be shown as it is; without one there's nothing to do but try again. raw: what broke, for
    the app's errors.log."""

    def __init__(self, text="", raw=None):
        super().__init__(text)
        self.raw = raw


class Halt(Exception):
    """This item is dropped where it is: the run is stopping, or there's enough without it."""


class Unanswered(Exception):
    """Codex kept failing on this one message."""


# ---------------------------------------------------------------- out

_out = threading.Lock()


def emit(**event):
    """One line to the app, in plain ASCII: some line readers also break at U+2028, which a text message may hold."""
    line = json.dumps(event) + "\n"
    with _out:
        try:
            sys.stdout.write(line)
            sys.stdout.flush()
        except (BrokenPipeError, ValueError):  # the app is gone
            if not LEAVING.is_set(): os._exit(0)


def log(text):
    """A line for the app's log: counts and what it's doing, never a message."""
    emit(type="log", text=text)


def leave(code):
    """Ends the process now: threads waiting on an answer or on Tinker are not waited for."""
    with _out:
        try: sys.stdout.flush()
        except (BrokenPipeError, ValueError): pass
        os._exit(code)


def where(e):
    """What went wrong and in which line of ours, without the words of the error: they could quote a message."""
    at, here = "", str(Path(__file__).resolve().parents[2])
    t = e.__traceback__
    while t:
        f = t.tb_frame.f_code.co_filename
        if f.startswith(here): at = f" at {os.path.basename(f)}:{t.tb_lineno}"
        t = t.tb_next
    return type(e).__name__ + at


def full(e):
    """Whether an error says the disk is full."""
    return isinstance(e, OSError) and e.errno in (errno.ENOSPC, errno.EDQUOT) or isinstance(e, sqlite3.Error) and "is full" in str(e)


def no_space():
    return Pause("space", "This Mac is out of space.")


# ---------------------------------------------------------------- files

class Lines:
    """A file of JSON objects, a line each, that only grows. A line goes out in one write and to the disk; one cut short by a
    kill or a full disk is skipped when it's read, and closed off before the next is added."""

    def __init__(self, path):
        self.path, self.fd, self.lock = Path(path), None, threading.Lock()

    def read(self):
        try: data = self.path.read_bytes()
        except FileNotFoundError: return []
        out = []
        for line in data.split(b"\n"):
            try: row = json.loads(line) if line.strip() else None
            except ValueError: row = None
            if isinstance(row, dict): out.append(row)
        return out

    def add(self, *rows):
        data = b"".join(json.dumps(r, ensure_ascii=False).encode("utf-8", "surrogatepass") + b"\n" for r in rows)
        with self.lock:
            if self.fd is None:
                self.fd = os.open(self.path, os.O_RDWR | os.O_CREAT | os.O_APPEND, 0o600)
                size = os.fstat(self.fd).st_size
                if size and os.pread(self.fd, 1, size - 1) != b"\n": os.write(self.fd, b"\n")
            try:
                while data: data = data[os.write(self.fd, data):]
                os.fsync(self.fd)
            except OSError:
                os.close(self.fd)
                self.fd = None  # looked at again, and closed off, before the next line
                raise


def save(path, data):
    """A whole file, swapped in when it's complete. `data`: bytes, or something for JSON."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
        f.write(data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode("utf-8", "surrogatepass"))
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def load(path):
    """A saved file's JSON, or None when it isn't there."""
    try: return json.loads(Path(path).read_bytes())
    except FileNotFoundError: return None


# ---------------------------------------------------------------- Codex, through the app

STOPS = {  # nothing more is asked after one of these
    "limit": "Codex's limit is used up for now.",
    "signin": "Codex needs you to sign in again.",
    "ai-off": "AI features are turned off.",
}
TRIES = {"network": (2, 5, 15, 30), "other": (2, 10)}  # seconds before each further try


class Codex:
    """The model calls, which the app makes: an `ask` line out, its answer back on stdin, in any order.

    What an answer was to is written down with it as a key: a hash of the step, the item, and every word that was asked. A run
    that starts again asks in the same words, finds the answer, and goes on from there, even halfway through one item."""

    def __init__(self, path):
        self.lines = Lines(path)
        self.kept = {r["key"]: r["text"] for r in self.lines.read() if "key" in r and "text" in r}
        self.now = threading.Condition()
        self.here = threading.local()  # .scope: the list this thread is working down (each)
        self.waiting, self.back, self.n = {}, {}, 0
        self.stopped, self.until = None, 0
        self.training = False  # a step under way at Tinker is paid for: told to stop, it's finished first (Tune)

    def listen(self):
        threading.Thread(target=self._listen, daemon=True).start()

    def _listen(self):
        for line in iter(sys.stdin.buffer.readline, b""):
            try:
                a = json.loads(line)
                key = self.waiting.get(a.get("id"))
            except (ValueError, AttributeError, TypeError): continue
            if a.get("stop") is True: self._leave()
            if key is None: continue  # the job again, or an answer to an earlier start's question
            try:
                if not a.get("error") and isinstance(a.get("text"), str):
                    self.keep(key, a["text"])  # before anything is done with it
            except OSError as e: self.stop(no_space() if full(e) else Pause("other", "Its files couldn't be written."))
            with self.now:
                self.back[a["id"]] = a
                self.waiting.pop(a["id"], None)
                self.now.notify_all()
        if not LEAVING.is_set(): os._exit(0)  # the app closed the line: it's stopping, or gone

    def _leave(self):
        """The app says to stop: at once, or in training when the step under way is done and its place saved, within SAVING seconds."""
        def now():
            emit(type="pause", why="you", text="")
            leave(0)
        if LEAVING.is_set(): return
        LEAVING.set()
        if not self.training: now()
        late = threading.Timer(SAVING, now)
        late.daemon = True
        late.start()

    def keep(self, key, text):
        self.lines.add(dict(key=key, text=text))
        self.kept[key] = text

    @staticmethod
    def key(step, item, *asked):
        return hashlib.sha256("\x1f".join([step, str(item), *map(str, asked)]).encode("utf-8", "surrogatepass")).hexdigest()[:32]

    def stop(self, pause):
        """Nothing more is asked. What's already asked still has a moment to come back and be written down."""
        with self.now:
            if not self.stopped: self.stopped, self.until = pause, time.monotonic() + SETTLE
            self.now.notify_all()
        return self.stopped

    def settle(self):
        with self.now:
            while self.waiting and time.monotonic() < self.until: self.now.wait(0.2)

    def wake(self):
        with self.now: self.now.notify_all()

    def _go_on(self):
        scope = getattr(self.here, "scope", None)
        if self.stopped or scope and (scope.over or scope.error): raise Halt

    def rest(self, seconds):
        end = time.monotonic() + seconds * WAIT
        with self.now:
            while (left := end - time.monotonic()) > 0:
                self._go_on()
                self.now.wait(left)

    def _send(self, step, key, system, user):
        with self.now:
            self._go_on()
            self.n += 1
            n = self.n
            self.waiting[n] = key
        emit(type="ask", id=n, step=step, system=system, user=user)
        with self.now:
            while n not in self.back:
                self._go_on()
                self.now.wait(1)
            return self.back.pop(n)

    def ask(self, step, item, system, user, n=0):
        """The answer's text. `n`: which try at the same words this is, when an answer that came was no use."""
        key = self.key(step, item, n, system, user)
        if key in self.kept: return self.kept[key]
        tried = collections.Counter()
        while True:
            a = self._send(step, key, system, user)
            if not a.get("error") and isinstance(a.get("text"), str): return a["text"]
            why = a.get("why") if a.get("why") in ("network", *STOPS) else "other"
            if why in STOPS: raise self.stop(Pause(why, STOPS[why]))
            tried[why] += 1
            if tried[why] > len(TRIES[why]):
                if why == "network": raise self.stop(Pause("network", "Codex can’t be reached."))
                raise Unanswered
            self.rest(TRIES[why][tried[why] - 1])


# ---------------------------------------------------------------- progress

class Progress:
    """The six steps' lines to the app, a few a second at most."""

    def __init__(self, steps, every=0.3):
        self.rows = {s: dict(id=s, status="waiting", done=0, total=None) for s in steps}
        self.lock, self.new, self.every = threading.Lock(), True, every
        threading.Thread(target=self._tick, daemon=True).start()

    def set(self, step, note=None, **changes):
        """`note` stands until the next change, and is said at once: what it's about may be over in a moment."""
        with self.lock:
            row = self.rows[step]
            was = dict(row)
            row.update(changes)
            row.pop("note", None)
            if note: row["note"] = note
            self.new |= row != was
        if note and note != was.get("note"): self.flush()

    def _tick(self):
        while True:
            time.sleep(self.every)
            self.flush()

    def flush(self):
        with self.lock:
            if not self.new: return
            self.new = False
            emit(type="steps", steps=[dict(r) for r in self.rows.values()])


# ---------------------------------------------------------------- a list, worked down

def each(codex, items, do, found, failed, *, at_once=4, worth=None, need=None, tell=None):
    """What do(item) gives for the items, in order, `at_once` at a time, up to where they're worth `need` together.

    found(item): its result, when an earlier start finished it. do(item) writes its result down before it returns it.
    What comes back is always the first items in a row that are enough, so it's the same whichever finished first and
    however often the run was cut off; the few past that point that were under way are dropped. tell(finished, worth) as
    it goes, counting the finished ones in a row.

    One item that can't be done is written down by failed(item, why) and left behind, but only once another works after it:
    five in a row is not the items' fault, and pauses (Codex) or ends (ours) the run with nothing written down."""
    results = [found(i) for i in items]
    lock = threading.Lock()
    s = SimpleNamespace(at=0, sum=0, next=0, over=need is not None and need <= 0, error=None, bad=[])

    def count():
        while not s.over and s.at < len(items) and results[s.at] is not None:
            s.sum += worth(results[s.at]) if worth else 0
            s.at += 1
            s.over = need is not None and s.sum >= need
        if tell: tell(s.at, s.sum)

    def left_behind():
        for i, why, _ in s.bad: results[i] = failed(items[i], why)
        s.bad = []

    def hand():
        codex.here.scope = s
        while True:
            with lock:
                while s.next < len(items) and results[s.next] is not None: s.next += 1
                if s.over or s.error or s.next >= len(items): return
                i = s.next
                s.next += 1
            try: r, e = do(items[i]), None
            except Halt: return
            except Exception as x: e = x  # noqa: BLE001  (sorted below)
            try:
                with lock:
                    if e is None:
                        left_behind()
                        results[i] = r
                        count()
                    elif isinstance(e, (Pause, Fail)): s.error = s.error or e  # neither is this item's own trouble
                    elif full(e): s.error = s.error or no_space()
                    else:
                        if not isinstance(e, Unanswered): log(f"One item left out: {where(e)}")
                        s.bad.append((i, "no answer" if isinstance(e, Unanswered) else where(e), isinstance(e, Unanswered)))
                        if len(s.bad) >= 5:
                            s.error = s.error or (Pause("other", "Codex keeps failing.") if all(b[2] for b in s.bad) else Fail(raw=s.bad[-1][1]))
            except OSError as x: s.error = s.error or (no_space() if full(x) else Fail(raw=where(x)))
            if s.over or s.error: codex.wake()

    count()
    hands = [threading.Thread(target=hand, daemon=True) for _ in range(max(1, at_once))]
    for t in hands: t.start()
    for t in hands: t.join()
    if s.error or codex.stopped: raise s.error or codex.stopped
    if s.bad:
        left_behind()
        count()
    return results[:s.at]
