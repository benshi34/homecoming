#!/usr/bin/env python3
"""A stand-in for py/train.py (UMP_TRAIN_SCRIPT, the tests only): the same commands and lines (TRAINING.md), with made-up
people and moments, and no Tinker. It keeps its own run folder a line an item, as the real one does, so stopping it at any
moment and starting it again is the real thing: finished items aren't asked for twice.

$FAKE_TRAIN_PLAN, a JSON file read at each start, says how it goes: "slow" (seconds an item), "slowAt" ({step: seconds}),
"crash" ({"step", "times"}: it dies at that step's second item, that many starts), "pause" ({"step", "why", "text"}, once),
"error" ({"step", "text", "raw"}), "price" (what its training comes to: it asks when that's over --most), "stuck" (told to stop, it doesn't), "items" ({step: how many}), "survey", "delete_fails", "delete_refused", "scores". $FAKE_TRAIN_LOG gets a line a
command: what, and whether it was given a key (never the key)."""

import contextlib
import json
import os
import queue
import sys
import threading
import time

plan = {}
if os.environ.get("FAKE_TRAIN_PLAN") and os.path.exists(os.environ["FAKE_TRAIN_PLAN"]):
    plan = json.load(open(os.environ["FAKE_TRAIN_PLAN"]))
key = os.environ.get("TINKER_API_KEY", "")
command = sys.argv[1]

PEOPLE = ["Priya Shah", "Marcus Webb", "Mum", "Lena Fischer", "Tom Okafor", "Ines Duarte", "Kai Nakamura", "Grandpa Joe", "Rosa Lindqvist", "Sam Whitlock", "Noor Haddad",
          "Theo Marchetti", "Ada Bell", "Jonas Vik", "Mei Tanaka", "Omar Reyes", "Clara Hoffmann", "Felix Baker", "Zara Quinn", "Luca Moretti", "Hana Kim", "Ezra Stone",
          "Bianca Costa", "Will Prentice", "Yusuf Demir", "Greta Olsen", "Diego Vargas", "Nina Petrova", "Hugo Laurent", "Ivy Chen"]
SURVEY = {"years": [{"year": y, "replies": n} for y, n in ((2017, 410), (2018, 1320), (2019, 2904), (2020, 5120), (2021, 4811), (2022, 6033), (2023, 7240), (2024, 6812), (2025, 7015), (2026, 5530))],
          "people": [{"id": f"person-{i}", "name": n, "messages": 9200 // (i + 1) + 40, "yours": 4300 // (i + 1) + 20, "practice": i < 22} for i, n in enumerate(PEOPLE)],
          "updatedAt": "2026-12-20T09:00:00Z"}

CHATS = [
    (["are you still up for saturday", "we could do the lake or just stay in"], "lake!! ill drive if you bring snacks", "lake for sure, i can drive", "I would love to go to the lake on Saturday. I can drive."),
    (["the 6:40 is sold out", "7:15 or tomorrow?"], "7:15 works", "tomorrow is better for me", "7:15 works"),
    (["did you ever finish that book"], "no lol i keep falling asleep", "nope fell asleep like 3 times", "Not yet, I keep putting it off."),
    (["can you look over my essay tonight", "only the intro"], "yeah send it, after dinner tho", "yes send it over", "sure, send it and I'll read it after dinner"),
    (["landed!", "where are you parked"], "level 2 by the blue door", "level 2", "I'm on the second level"),
    (["should i get the green one or the grey one"], "green, no question", "green", "the green one"),
]
SCORES = {"yours": {"both": 0.4, "call": 0.625, "voice": 0.575}, "codex": {"both": 0.275, "call": 0.65, "voice": 0.35}}
ITEMS = {"gather": 3, "pick": 4, "write": 10, "practice": 4, "train": 24, "check": 4}
STEPS = list(ITEMS)
ITEMS = {**ITEMS, **plan.get("items", {})}
DONE_WORDS = {"gather": ["Copying your library", "Indexing", "Looking through it"]}


def say(o):
    sys.stdout.write(json.dumps(o) + "\n")
    sys.stdout.flush()


def note(what):
    if os.environ.get("FAKE_TRAIN_LOG"):
        with open(os.environ["FAKE_TRAIN_LOG"], "a") as f:
            f.write(json.dumps({"what": what, "key": bool(key), "pid": os.getpid()}) + "\n")


if command == "survey":
    json.load(sys.stdin)
    say(plan.get("survey") or SURVEY)
    sys.exit()
if command == "check-key":
    note("check-key")
    time.sleep(plan.get("check_key", 0))
    say({"ok": True} if key == "tml-test-key" else {"ok": False, "text": "Tinker didn't take that key. Copy it again from the console."})
    sys.exit()
if command == "delete":
    paths = json.load(sys.stdin)["paths"]
    note(f"delete {' '.join(sorted(paths))}")
    say({"deleted": 0, "failed": len(paths), "refused": len(paths) if plan.get("delete_refused") else 0} if plan.get("delete_fails") or plan.get("delete_refused") else {"deleted": len(paths), "failed": 0, "refused": 0})
    sys.exit()

folder = sys.argv[sys.argv.index("--dir") + 1]
job = json.loads(sys.stdin.readline())
if os.path.exists(f"{folder}/job.json"):
    job = json.load(open(f"{folder}/job.json"))
else:
    json.dump(job, open(f"{folder}/job.json", "w"))
note(f"run {job['id']}")
starts = len(open(f"{folder}/starts").read()) if os.path.exists(f"{folder}/starts") else 0
open(f"{folder}/starts", "a").write(".")

answers = {}
came = queue.Queue()
stop = threading.Event()  # told to: in training it saves its place first, elsewhere it's over at once
at = [""]


def listen():
    for line in sys.stdin:
        a = json.loads(line)
        if a.get("stop"):
            note("stop")
            stop.set()
            if at[0] != "train":
                say({"type": "pause", "why": "you", "text": ""})
                os._exit(0)
        came.put(a)


threading.Thread(target=listen, daemon=True).start()


def have(step):
    path = f"{folder}/{step}.jsonl"
    if not os.path.exists(path):
        return []
    got = []
    for line in open(path):
        try:
            got.append(json.loads(line))
        except ValueError:
            pass  # half-written when it was stopped
    return got


def keep(step, o):
    with open(f"{folder}/{step}.jsonl", "a") as f:
        f.write(json.dumps(o) + "\n")
        f.flush()


state = [{"id": s, "status": "waiting", "done": 0, "total": None} for s in STEPS]


def show(step, status, done, total, words=None):
    state[STEPS.index(step)] = {"id": step, "status": status, "done": done, "total": total, **({"note": words} if words else {})}
    say({"type": "steps", "steps": state})


def pause(why, text=""):
    say({"type": "pause", "why": why, "text": text})
    sys.exit(0)


def trouble(step, done):
    crash, stop, wrong = plan.get("crash"), plan.get("pause"), plan.get("error")
    if crash and crash["step"] == step and done >= 1 and starts < crash["times"]:
        print("RuntimeError: made up", file=sys.stderr, flush=True)
        os._exit(3)
    if stop and stop["step"] == step and done >= 1 and not os.path.exists(f"{folder}/paused"):
        open(f"{folder}/paused", "w").write("x")
        pause(stop["why"], stop.get("text", ""))
    if wrong and wrong["step"] == step:
        say({"type": "error", "text": wrong["text"], **({"raw": wrong["raw"]} if "raw" in wrong else {})})
        sys.exit(1)


number = 0


def ask_many(step, left):
    """The step's items not done yet, three asked at once; each kept as its answer comes."""
    global number
    waiting, tries, left = {}, {}, list(left)
    total = ITEMS[step]
    done = total - len(left)
    while left or waiting:
        while left and len(waiting) < 3:
            number += 1
            waiting[number] = left.pop(0)
            say({"type": "ask", "id": number, "step": step, "system": f"You are the stand-in's {step} step.", "user": f"{step} item {waiting[number]}"})
        a = came.get()
        i = waiting.pop(a["id"])
        if "error" in a:
            if a["why"] in ("limit", "signin", "ai-off"):
                pause(a["why"], a["error"])
            tries[i] = tries.get(i, 0) + 1
            if tries[i] > 2:
                pause(a["why"], a["error"])
            left.append(i)
            continue
        keep(step, {"i": i, "text": a["text"]})
        done += 1
        show(step, "running", done, total)
        trouble(step, done)
        time.sleep(plan.get("slowAt", {}).get(step, plan.get("slow", 0.02)))


say({"type": "log", "text": f"started, {starts} times before"})
say({"type": "steps", "steps": state})
for step in STEPS:
    at[0] = step
    total = ITEMS[step]
    finished = {x["i"] for x in have(step)}
    show(step, "running" if len(finished) < total else "done", len(finished), total)
    wait = plan.get("slowAt", {}).get(step, plan.get("slow", 0.02))
    if step == "train" and not finished and plan.get("price", 0) > (float(sys.argv[sys.argv.index("--most") + 1]) if "--most" in sys.argv else 1e9):
        say({"type": "pause", "why": "price", "text": "", "price": plan["price"]})
        sys.exit(0)
    if step in ("gather", "train"):
        for i in range(total):
            if i in finished:
                continue
            time.sleep(wait)
            if step == "train":
                k = i + 1
                say({"type": "train", "k": k, "cost": 0 if job["settings"]["speed"] == "free" else round(4.6 * k / total, 2)})
                with open(f"{folder}/train_log.jsonl", "a") as f:
                    f.write(json.dumps({"k": k}) + "\n" + (json.dumps({"state": f"tinker://made-up/state-{k}"}) + "\n" if k % 8 == 0 or stop.is_set() else ""))
            keep(step, {"i": i})
            if step == "train" and stop.is_set() and not plan.get("stuck"):
                note(f"saved {k}")
                with contextlib.suppress(BrokenPipeError):
                    pause("you")
            show(step, "running", i + 1, total, DONE_WORDS[step][i % 3] if step in DONE_WORDS else None)
            trouble(step, i + 1)
    else:
        trouble(step, 0) if plan.get("error") else None
        ask_many(step, [i for i in range(total) if i not in finished])
    show(step, "done", total, total)

targets = job["targets"]
model = {"id": f"model-{job['id'][:8]}", "trainedAt": plan.get("trainedAt", "2026-12-21T18:00:00Z"), "path": f"tinker://made-up/{job['id'][:8]}/weights", "settings": job["settings"],
         "examples": {"decisions": targets["decisions"], "practice": targets["practice"]}, "steps": ITEMS["train"], "cost": 0 if job["settings"]["speed"] == "free" else 4.87,
         "checked": targets["check"], "scores": plan.get("scores", SCORES)}
if plan.get("scores", 1) is None:
    del model["scores"]
json.dump(model, open(f"{folder}/result.json", "w"))
json.dump([{"id": f"m{i}", "at": f"20{19 + i}-0{i + 3}-14T19:20:00Z", "chat": [{"who": "me" if t.startswith(">") else "them", "text": t.lstrip("> ")} for t in chat], "real": real, "yours": yours, "codex": codex}
           for i, (chat, real, yours, codex) in enumerate(CHATS)], open(f"{folder}/compare.json", "w"))
say({"type": "done", "model": model})
