"""What your model is asked, the same words whether it's Codex writing the examples, the model being trained on them, or the
trained model answering in Query a Past You (yourself.py). Train Your Own (train.py) and yourself.py both build a chat with
yourself.messages() and its instructions with system() here, so a trained model is never asked in words it wasn't trained on.

  system()   the lookup instructions (harness/sqlview.py) with REAL in them: your real messages with this person before the
             reply, the latest 200 and 100 spread over the earlier ones (harness/t3.py's T1, the best teacher in the evals)
  draft()    Codex: the chat as one transcript, up to eight rounds of lookups, a draft; then rewrite(), the draft in your words
  answer()   a trained model: the same chat and lookups, turn by turn, and its reply as it is (it learned from the rewritten ones)

Every one takes `lib`, a sqlview.View cut at the reply's time.
"""
import re
from types import SimpleNamespace

import codex_loop
import revise
import sqlview
import t3

REAL_LINE = re.compile(r"^\[\d{4}-\d\d-\d\d \d\d:\d\d\] ")


def system(name, at, zones, person, setup, present, n, real):
    """`present`: the sources this library has. (n, real): revise.reference()'s."""
    asked = sqlview.system(name, at, zones, person["source"], person["thread"], setup["rows"], setup["chars"], setup["steps"], setup["budget"], present=present)
    return t3.with_real(asked, person["name"], n, real)


def _loop(name, msgs, lib, call, setup, observe=None, by_turn=False):
    reply, trace, said = codex_loop.run(SimpleNamespace(name=name, steps=setup["steps"]), msgs, lib, call, observe, by_turn=by_turn)
    return reply.strip(), said


def draft(name, msgs, lib, call, setup, observe=None):
    """(the draft, the exchange after the system message: the chat, each round of lookups and its results, the draft).
    call(system, transcript) -> (text, tokens). With `observe` a failed call is raised, not kept as an empty reply."""
    return _loop(name, msgs, lib, call, setup, observe)


def rewrite(name, person, msgs, text, call, n, real):
    """The draft in your words, against REAL. The draft itself when there's nothing to go by, or nothing came back."""
    if not real or not text.strip(): return text
    keep = revise.PROMPT.replace(t3.KEEP_OLD, t3.KEEP_T2_ANYONE)
    asked = keep.format(name=name, person=person, older=min(100, max(0, n - 200)), recent=min(200, n))
    _, user = revise.prompt(person, n, real, codex_loop.transcript(msgs, name), text, name=name)
    again = re.sub(r"^\s*" + re.escape(name) + r":\s*", "", (call(asked, user)[0] or "").strip(), flags=re.I)
    return again or text


def example(msgs, said, reply):
    """A training row's messages and where its loss starts: the chat, the lookups and results, and the final reply."""
    return [msgs[0]] + said[:-1] + [dict(role="assistant", content=reply)], len(msgs)


def answer(name, msgs, lib, write, setup, observe=None):
    """A trained model's reply. write(messages) -> text (inkling.Writer)."""
    return _loop(name, msgs, lib, lambda asked, turns: (write([dict(role="system", content=asked)] + turns), 0), setup, observe, by_turn=True)[0]


def fit(messages, count, limit):
    """The messages within `limit` tokens: REAL's oldest lines go first, a few at a time. None when that isn't enough."""
    while count(messages) > limit:
        lines = messages[0]["content"].split("\n")
        at = [i for i, line in enumerate(lines) if REAL_LINE.match(line)]
        if not at: return None
        drop = set(at[:max(10, len(at) // 8)])
        messages = [dict(messages[0], content="\n".join(line for i, line in enumerate(lines) if i not in drop))] + messages[1:]
    return messages
