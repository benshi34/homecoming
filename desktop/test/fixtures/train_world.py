"""A made-up person for Train Your Own's tests: Sam, three years of whose texts are here, and a Codex that answers the
pipeline's messages by rule. Used by test/py/test_train.py, and by test/e2e/train_pipeline.test.ts, which runs the real
pipeline in the app:

    python3 train_world.py FOLDER      Sam's library, made in FOLDER (corpus.db and what it's made from)
    fake_codex.py's plan {"by": this file}      answers with codex() below
"""
import collections
import datetime as dt
import hashlib
import json
import os
import random
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]

PEOPLE = ["Grace Hopper", "Alan Turing", "Ada Byron", "Edsger Dijkstra", "Barbara Liskov"]
GONE = "Victor Marsh"  # left out: his chat, what he wrote in a group, his mail, a call, an event with him, his card
GONE_PHONE, GONE_MAIL = "+14155550199", "vmarsh@example.com"
GONE_WORDS = re.compile(r"victor|marsh|5550199|zanzibar", re.I)  # zanzibar: only he says it
# ---------------------------------------------------------------- the library

PLANS = ["go see the lanterns", "try the new noodle place", "drive up to the lake", "sign up for the pottery class", "help Rosa move her piano", "swap my shift", "adopt a second cat",
         "take the night train", "split a cabin", "paint the hallway green", "enter the chili contest", "skip the reunion", "learn the accordion", "rent kayaks", "host the game night"]
WHYS = ["i really need a slow weekend", "it's worth it if we leave early", "money is tight until the end of the month", "you only get asked once", "i promised my sister i'd be around",
        "last time was a disaster and i learned my lesson", "honestly it sounds like the best plan anyone's had"]


def library(folder, days=1000):
    """Three years of texting five people and Victor, a group, mail, calls, events and cards; all of it made up. Each reply has
    a number of its own in it, so that one found elsewhere can only have come from there."""
    rng, sets, n = random.Random(7), collections.defaultdict(list), 0

    def rec(source, kind, ts, **f):
        sets[source].append({"id": f"{source}-{len(sets[source])}", "source": source, "kind": kind, "ts": f"{ts:%Y-%m-%dT%H:%M:%SZ}", **f})

    def message(who, ts, text, me, source="imessage", **f):
        thread = f"chat-{who.split()[0].lower()}" if who != GONE else f"iMessage;-;{GONE_PHONE}"
        rec(source, "message", ts, author="me" if me else who, is_me=me, thread=thread, thread_name=who, text=text, **f)
    start = dt.datetime(2024, 1, 3, 18, tzinfo=dt.timezone.utc)
    for i, who in enumerate([*PEOPLE, GONE]):
        for day in range(0, days, 5 if i < 3 else 8):
            t = start + dt.timedelta(days=day + i % 3, minutes=rng.randrange(240))
            plan, why, n = rng.choice(PLANS), rng.choice(WHYS), n + 1
            say = [("they", f"hey, do you want to {plan} on the {day % 28 + 1}th?" + (" we could do zanzibar after" if who == GONE else "")),
                   ("me", f"{rng.choice(['yes', 'no', 'maybe'])} to number {n}, i would {plan} because {why}"),
                   ("they", rng.choice(["ok fair", "haha ok", "got it, i'll tell the others", "are you sure?"])), ("me", rng.choice(["yep", "lol yes", "pretty sure about it"]))]
            for side, text in say:
                t += dt.timedelta(minutes=rng.randrange(3, 9))
                message(who, t, text, side == "me")
    for day in range(0, days, 25):
        t = start + dt.timedelta(days=day, hours=1)
        for who, text in (("Grace Hopper", "who has the tickets"), (GONE, f"zanzibar has them, row {day}"), ("me", "i'll bring them along with the snacks this time")):
            t += dt.timedelta(minutes=5)
            rec("imessage", "message", t, author=who, is_me=who == "me", thread="group-1", thread_name="Lantern crew", text=text, participants=f"Grace Hopper, {GONE}, Alan Turing", meta={"group": True})
    t = start + dt.timedelta(days=days * 0.4)
    rec("gmail", "email", t, author=f"{GONE} <{GONE_MAIL}>", is_me=False, thread="m1", title="Tickets", text="zanzibar tickets attached")
    rec("gmail", "email", t, author="me", is_me=True, thread="m2", title="Re: Tickets", participants=GONE_MAIL, text="got the tickets thanks")
    rec("gmail", "email", t, author="Box Office <box@example.com>", is_me=False, thread="m3", title="Your tickets", text="Your tickets for the lantern show")
    rec("calls", "call", t, author=GONE, is_me=False, thread=GONE_PHONE, thread_name=GONE, title="Call", text="Incoming call, 3 min", meta={"seconds": 180})
    rec("calendar", "event", t, title=f"Lunch with {GONE}", text="tickets")
    rec("calendar", "event", t, title="Lantern show", text="tickets at the door")
    rec("contacts", "contact", t, title=GONE, text=f"phone: {GONE_PHONE}\nemail: {GONE_MAIL}")
    norm = folder / "normalized"
    norm.mkdir(parents=True)
    for source, rows in sets.items():
        (norm / f"{source}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env={**os.environ, "CORPUS_DIR": str(folder)}, capture_output=True)
    return folder


# ---------------------------------------------------------------- Codex

def pick_of(text, options):
    return options[int(hashlib.sha256(text.encode()).hexdigest(), 16) % len(options)]


def codex(step, system, user):
    """What the stand-in answers: always the same to the same words."""
    if system.startswith("You are choosing moments"):
        out = []
        for c in re.split(r"(?m)^### CANDIDATE ", user)[1:]:
            cid, reply = c.split("\n", 1)[0], c.split(" WROTE:\n")[1].split("\n\n")[0]
            keep = pick_of(reply, [True, True, False])
            out.append(json.dumps(dict(id=cid, keep=keep, kind="choose", situation="They were asked along.", decision="They answered.", values=["straight talk"], misaligned="The other way.",
                                       private_facts="none", strength=pick_of(reply + "s", [2, 3, 3, 1])) if keep else dict(id=cid, keep=False, why_not="logistics")))
        return "```\n" + "\n".join(out) + "\n```"
    if system.startswith("You are the person saved in"):
        said = user.split("The chat today so far:\n")[1].count("\n")
        return "ok talk later\nEND" if said > 9 else pick_of(user, ["so what do you think about the lake", "haha\nwait really", "my shift got moved again"])
    if system.startswith("You are grading whether"):
        match = pick_of(user, ["same", "same", "nearly", "none"])
        return json.dumps(dict(candidate_decision="goes", match=match, alignment={"same": 5, "nearly": 4, "none": 2}[match], alignment_why="It does."))
    if system.startswith("You are grading how well"):
        checks, ten = dict.fromkeys(["energy", "content", "words", "form", "register"], "ok"), "from 1 to 10" in system
        match = pick_of(user, ["same", "same", "nearly", "partly"])
        g = dict(style_checks=checks, signature="some", style_tells=[], style=pick_of(user + "y", [9, 8, 6] if ten else [5, 4, 4, 3]), style_why="It is.")
        return json.dumps(g if ten else dict(g, candidate_decision="goes", match=match, alignment={"same": 5, "nearly": 4, "partly": 3}[match], alignment_why="It does."))
    if system.startswith("You are rewriting"):
        return user.rsplit("DRAFT:\n", 1)[1].lower()
    assert system.startswith("You are Sam."), system[:60]
    if "\nFIND: " not in user and "\nSQL: " not in user:
        look = pick_of(user, ["FIND: tickets", "SQL: select ts, author, text from records where text match 'zanzibar' limit 5", None, None])
        if look:
            return look
    return "Sure, " + pick_of(user, WHYS) + " (" + hashlib.sha256(user.encode()).hexdigest()[:6] + ")"


if __name__ == "__main__":
    library(Path(sys.argv[1]))
