"""Train Your Own's judges (train.py): Codex reads a reply next to what you really wrote and says whether it makes the same
call, and whether it sounds like you. The prompts are the research's (evals/decisions/judge_prompt_v12, v13_decision and
v14_style), in words that fit anyone, in desktop/data/training:

  judge        both at once, style 1 to 5: which of Codex's replies become examples (same or nearly the same call, and style 4 or 5)
  judge_call   the call alone         | the check at the end, one message each, so neither colours the other
  judge_style  the voice alone, 1 to 10 |
"""
import collections
import difflib
import functools
import json
import re
import sqlite3
import threading
from contextlib import closing
from pathlib import Path

import build_sft

DATA = Path(__file__).resolve().parents[1] / "data" / "training"
MATCH = {"same": 1.0, "nearly": 0.8, "partly": 0.5, "none": 0.0, "opposite": -0.5}  # what a call is worth, to compare two replies
FITS = {"same": (4, 5), "nearly": (4,), "partly": (3,), "none": (1, 2), "opposite": (1,)}  # the alignment scores each match can have
CHECKS = ("energy", "content", "words", "form", "register")
SAME_CALL = ("same", "nearly")
YOUR_VOICE = {"judge": 4, "judge_style": 8}  # "one or two slight, nothing clear": the same words in both prompts, where it sounds like you


@functools.cache
def words(name):
    """A prompt from desktop/data/training."""
    return (DATA / f"{name}.txt").read_text().strip()


def fill(text, **slots):
    """{slot}s filled in one pass, so that braces in what goes in, or in the prompt's own JSON, stay as they are."""
    return re.sub(r"\{(\w+)\}", lambda m: str(slots.get(m.group(1), m.group(0))), text)


def objects(text):
    """The JSON objects in a reply, one a line; anything else (a fence, prose, a broken line) is skipped."""
    out = []
    for line in (text or "").split("\n"):
        line = line.strip().strip("`").rstrip(",")
        if not line.startswith("{"): continue
        try: out.append(json.loads(line))
        except ValueError: pass
    return out


def first_object(text):
    """The first JSON object in a reply, whatever is around it."""
    dec = json.JSONDecoder()
    for m in re.finditer(r"\{", text or ""):
        try: found = dec.raw_decode(text, m.start())[0]
        except ValueError: continue
        if isinstance(found, dict): return found
    return None


def sound(which, g):
    """Whether a grade is whole and agrees with itself. One that isn't is asked for again."""
    if not isinstance(g, dict): return False
    if which != "judge_style" and not (g.get("match") in FITS and type(g.get("alignment")) is int and g["alignment"] in FITS[g["match"]]): return False
    if which == "judge_call": return True
    checks = g.get("style_checks")
    return (isinstance(checks, dict) and all(checks.get(c) in ("ok", "slight", "clear") for c in CHECKS)
            and type(g.get("style")) is int and 1 <= g["style"] <= (10 if which == "judge_style" else 5))


def grade(ask, which, name, moment, candidate, **shown):
    """One judge's grade of one reply, or None when three tries gave nothing whole. ask(system, user, n) -> text.
    `moment`: the pick's notes and the real reply. `shown`: context, his_messages, vocab."""
    head, tail = words(which).split("\nTHE CHAT (", 1)
    slots = dict(name=name, NAME=name.upper(), reply=moment["reply"], candidate=candidate, situation=moment.get("situation") or "", decision=moment.get("decision") or "",
                 values="; ".join(map(str, moment.get("values") or [])), misaligned=moment.get("misaligned") or "", private_facts=moment.get("private_facts") or "none", **shown)
    system, user = fill(head.strip(), name=name, NAME=name.upper()), fill("THE CHAT (" + tail, **slots) + "\n\nWrite the JSON object now."
    for n in range(3):
        g = first_object(ask(system, user, n))
        if sound(which, g): return {k: g[k] for k in ("match", "alignment", "candidate_decision", "style", "style_checks", "signature") if k in g}
    return None


# ---------------------------------------------------------------- the words you use

WORD = re.compile(r"[a-z][a-z']*|[\U0001F300-\U0001FAFF\u2600-\u27BF]")
MONTHS = 24
FEWEST = 500  # with fewer messages than this in those months, counts say nothing


class Vocabulary:
    """How often you use each word and emoji in your own messages, so the judge can be told which words of a reply you never
    use: counted over the 24 months before the moment, from the lookup file (no one left out is in it). harness/vocab.py's report."""

    def __init__(self, library, known, name):
        self.library, self.known, self.name = library, known, name
        self.lock, self.months, self.spans = threading.Lock(), None, {}

    def _span(self, month):
        """(messages, word counts, the most used words) for the months before this one, 'YYYY-MM'."""
        with self.lock:
            if self.months is None:
                self.months = {}
                with closing(sqlite3.connect(f"file:{self.library}?mode=ro", uri=True)) as con:
                    con.execute("attach ? as k", (f"file:{self.known}?mode=ro",))
                    for m, text in con.execute("select substr(k.at, 1, 7), r.text from k.known k cross join main.records r on r.rowid = k.rowid where k.kind = 'message' and k.is_me = 1"):
                        n, used = self.months.setdefault(m, ([0], collections.Counter()))
                        n[0] += 1
                        used.update(WORD.findall((text or "").lower()))
            if month not in self.spans:
                y, m = map(int, month.split("-"))
                first = f"{y - MONTHS // 12:04d}-{m:02d}"
                n, used = 0, collections.Counter()
                for k, (count, words_) in self.months.items():
                    if first <= k < month:
                        n += count[0]
                        used.update(words_)
                if len(self.spans) > 40: self.spans.clear()
                self.spans[month] = n, used, [w for w, _ in used.most_common(6000)]
            return self.spans[month]

    @staticmethod
    def _variant(a, b):
        """b is another way to spell a ("ah" and "ahh", "yea" and "yeah"), not another word."""
        squash = lambda x: re.sub(r"(.)\1+", r"\1", x)
        if a == b: return False
        if squash(a) == squash(b): return True
        short, long_ = sorted((a, b), key=len)
        return len(short) >= 3 and long_ == short + "h"

    def report(self, candidate, context, at):
        """Lines for the judge about the reply's words that aren't in the chat. `at`: the moment, as text."""
        n, used, common = self._span(at[:7])
        if n < FEWEST: return f"(too few of {self.name}'s messages from before this moment to count words in)"
        chat = set(WORD.findall(context.lower()))
        often = lambda w: used[w] / n * 10000
        never, spelled, uncommon = [], [], []
        for w in dict.fromkeys(WORD.findall(candidate.lower())):
            if w in chat or often(w) >= 2: continue
            other = [a for a in difflib.get_close_matches(w, common, n=5, cutoff=0.6) if self._variant(w, a) and often(a) >= 10 * max(often(w), 0.5)]
            if other: spelled.append(f'"{w}": {self.name} writes "{other[0]}" ({used[other[0]]} times) and "{w}" only {used[w]} times')
            elif not used[w]: never.append(f'"{w}": never, in {n:,} messages from the two years before')
            else: uncommon.append(f'"{w}" ({used[w]} times)')
        out = (never + spelled)[:8 - bool(uncommon)]
        if uncommon: out.append("uncommon, a weak hint only: " + ", ".join(uncommon))
        return "\n".join(out) or f"(nothing rare: every word and emoji is one {self.name} uses)"


# ---------------------------------------------------------------- what a judge is shown

def said(msgs, name, last=None):
    """The chat a model was given, as a judge or the picker reads it: each line, your texts under your name, "Now:" lines left out.
    `last`: only so many lines, without the header."""
    out = []
    for m in msgs:
        if m["role"] == "user": out += [x for x in m["content"].split("\n") if x.strip() and not x.startswith("Now:") and not (last and x.startswith("Chat:"))]
        elif m["role"] == "assistant": out += [f"{name}: {x}" for x in m["content"].split("\n") if x.strip()]
    return "\n".join(out[-last:] if last else out)


def own_messages(con, source, thread, at, context, name, n=25):
    """Your last messages in this chat before the moment that the context doesn't already show, oldest first."""
    rows = con.execute("select text from records where kind = 'message' and source = ? and thread = ? and lower(is_me) in ('1', 'true') and ts < ? "
                       "order by ts desc limit ?", (source, thread, at, n + 60)).fetchall()
    texts = [build_sft.mask(build_sft.clean_text(t))[0].strip() for (t,) in rows if t and t.strip()]
    out = [t for t in texts if t and t[:60] not in context][:n]
    return "\n".join(f"{name}: {t[:300]}" for t in reversed(out)) or "(none found)"
