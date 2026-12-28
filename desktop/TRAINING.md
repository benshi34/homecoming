# Train Your Own

A model of you: Inkling 2 Mini, trained at Thinking Machines (Tinker) with your own key, on examples Codex writes from
your library. AI Settings → Your model → Runs on → Train your own. It's that or Claude Code or Codex
(`own` in the state): on one of those nothing trains, and picking one pauses a run going. Query a Past You runs on yours once it's
trained and picked.

It is the recipe the research settled on (`training/`, `harness/`), fitted to anyone's library: the teacher is Codex with
your library to look things up in and your real messages with the person in front of it (T3), and only answers close to
what you really wrote become examples. What's left out next to the research runs: recall, people, reflection and
best-of-three rows, and any reinforcement learning.

## The pieces

| File | What it does |
|---|---|
| `src/shared/training.ts` | The types, steps, sizes and settings everything shares |
| `py/train.py` | The pipeline: six steps over a run folder, each item saved as it's finished |
| `py/train_run.py` | What it stands on: files that only grow, Codex's answers, progress, working down a list that can be cut off |
| `py/train_grade.py` | The judges, and the words you never use |
| `py/train_tune.py` | The training at Tinker: the plan, saved places, what to do when Tinker doesn't answer |
| `data/training/` | What Codex is asked, in the research's words: picking moments, playing a friend, the judges |
| `py/you_model.py` | What a model is asked. The same words for the examples, the training and the live reply |
| `py/inkling.py` | Inkling's text format and the Tinker client, without torch |
| `src/main/train.ts` | Starts the pipeline, answers its Codex calls, keeps the Mac awake, restarts it after a quit |
| `src/renderer/train.tsx` | The settings, progress and result pages |
| `py/yourself.py` | Query a Past You, on Claude Code, Codex or the trained model |
| `scripts/training_packages.mjs` | The Python packages, pinned, signed with the app (they can't be added later) |

## The run folder

`<user data>/your-model/run/`. Everything the pipeline makes is here, and only the pipeline writes here. The main process
keeps the run's own record (status, pause, settings) in `<user data>/your-model/state.json`.

| File | |
|---|---|
| `job.json` | The job it was started with. A resumed run uses this one, never new settings |
| `library.db` | The library as it was: a clone (`clonefile`), so a sync meanwhile changes nothing. What isn't to be used is taken out of it before anything reads it: every record with the people left out, whole group chats too, and all from before the first year. Deleted at the end |
| `known.db` | The lookup file for it (`sqlview.build`). Deleted at the end |
| `known_train.db` | The same without the held-out weeks: every lookup before the check. Deleted at the end |
| `plan.json` | The held-out days, and who practices when and about what. Written last in Gather |
| `answers.jsonl` | Every answer Codex gave, by a hash of what it was asked, written down as it arrives. A run that starts again asks in the same words, and finds its answers here |
| `candidates.jsonl` | Replies it could learn from, some in held-out weeks (for the check) |
| `verdicts.jsonl` | Codex's picks, a line a candidate |
| `written.jsonl` | An answered moment a line: the exchange, the reply, its grade |
| `practice.jsonl` | A turn of a practice conversation a line |
| `train.jsonl`, `val.jsonl` | The rows it trains on: `{id, messages, train_from}` |
| `train_log.jsonl` | A line a training step and a line a saved state (`train_tune.py` lists them) |
| `check.jsonl` | Both models' answers to the held-out moments, and their grades |
| `result.json` | The trained model (TrainedModel) once all six are done |
| `compare.json` | TrainCompare[] for the result page |

**Stopping it is always safe.** Pause, quit, a crash and a Codex limit are all the same thing to it: the process
ends, and the same command started again reads the folder and goes on. Files only grow, a line is written whole and
flushed, and a half-written last line is ignored. No finished item is asked for twice, and the examples it ends with are the
same whenever it was stopped: always the first good ones, in an order set by the library and the job.

**Training is paid for by the step**, so a pause or a quit in it lets the step under way finish and saves the training's place at
Tinker first. After a quit that goes on without the app for two minutes at most. A process that just dies goes back to the last
place saved (after step 5, then every 10), and pays for the steps since then again. A saved place is given up only when Tinker
says it isn't there. After sleep, a training that still says something is left alone.

**What it's checked on is out of sight until then.** Whole weeks, drawn evenly over the years, are held out. Before the check
the chats, the real messages and the lookups are all read from a library without them (a day more on each side), and an
example with a held-out reply in it word for word is dropped all the same.

## Lines between the pipeline and the app

`python3 -u py/train.py run --dir <run folder>`, the job on the first line of stdin (ignored when `job.json` is there):

```json
{"id": "…", "name": "Ben", "zone": "America/New_York", "settings": {TrainSettings}, "targets": {TrainTargets}}
```

`--most 5`: the dollars at Tinker the person agreed to. When the examples come to more, with what was spent already, it pauses
before the first step (`price`) and says how much; starting it again with that is the yes. `TINKER_API_KEY` is in its environment. `"atOnce"` in the job is how many Codex messages it has waiting at once (4 without it).
Everything it prints is one JSON object a line, in plain ASCII:

```
{"type": "steps", "steps": [TrainStepState × 6]}                       whenever one changes (at most a few a second)
{"type": "ask", "id": 7, "step": "write", "system": "…", "user": "…"}  a Codex message; several may be waiting at once
{"type": "train", "k": 12, "cost": 0.51}                               a training step: which, and dollars at Tinker so far
{"type": "log", "text": "…"}                                           for the app's log: never message text
{"type": "pause", "why": TrainPause, "text": "…"}                      it can't go on now; it exits 0 right after. With "price": it needs a yes to that many dollars
{"type": "done", "model": TrainedModel}                                all six done; exits 0
{"type": "error", "text": "…", "raw": "…"?}                            something is wrong that waiting won't fix; exits 1
```

A `train` line can come again for a `k` that was there before, after training went back to its last saved place. `cost` counts
what was done twice.

An error's `text` is shown as it is, and empty unless there's something the person can do about it: then the page says only that
something went wrong and what it finished is saved. `raw` is what broke, for `errors.log` in the app's folder: the kind of error
and the line it came from, never message text.

The app answers an `ask` on stdin, in any order: `{"id": 7, "text": "…"}` or
`{"id": 7, "error": "…", "why": "limit" | "signin" | "ai-off" | "network" | "other", "until": "<ISO time>"?}`. On `limit`,
`signin` and `ai-off` it stops asking, keeps what's in hand and pauses. `network` and `other` are tried again a few times first.
Closing its stdin ends it at once. `{"stop": true}` ends it too, with a `pause` of `you`, but in training only once its place is
saved.

Other commands, one JSON object printed: `survey` (TrainSurvey; stdin `{"name", "zone"}`), `check-key` (`{"ok": true}` or
`{"ok": false, "text"}`), `delete` (stdin `{"paths": ["tinker://…"]}`, `{"deleted": n, "failed": n, "refused": n}`: refused are those of the failed that Tinker won't let this key delete).

## Using it

`yourself.py reply`'s job gets `"mine": "tinker://…"` when Query a Past You runs on the trained model: the same chat,
instructions and lookups (`you_model.answer`), no Codex and no rewrite. `TINKER_API_KEY` is in the environment then, and only
then. Beside the usual events it says `{"type": "stage", "stage": "writing" | "waiting"}`, and its errors have `why` (the
kinds in `inkling.SAID`: the key, the balance, the model gone from Tinker, the network, a full queue, too long a chat) and
`detail`. A turn keeps `provider: 'mine'` and the model's id.

The AI your model ran on before (Claude Code or Codex) still writes a simulated text of theirs, and every chat between two yous: the model learned from chats with other
people, each with your real messages with that person in front of it, and between two yous there are none. So it has to be
signed in, and its data settings checked, only for those.

`main.ts` has two small functions for it, `mineModel()` (the model in use: id, address, when it was trained) and
`tinkerKey()`. The window gets `snap.mine` from them.

## The packages

`py/inkling.py` needs `tinker` and `tml-renderers` and what they load: `scripts/training_requirements.txt`, each wheel pinned by
hash. `npm run training-packages` builds them for running from source, and `npm run package` into the app. They need Python 3.14
on Apple silicon. No PyTorch, transformers or tinker-cookbook: `native/no_torch.c` stands in for the library tml-renderers looks
for, and `scripts/check_training.py` compares the tokens with the research renderer's after every build.

Tests, none of which reach Tinker: `UMP_MINE_MODEL` (a model's address) and `UMP_TINKER_KEY` stand in for the app's own, and
`UMP_FAKE_TINKER` names a Python file with a `ServiceClient` (`test/fixtures/fake_sampler.py`). `test/fixtures/tinker_server.py`
is Tinker's web service on this Mac, for the real client (`TINKER_BASE_URL`).

The app's own tests of a run use a stand-in for the pipeline (`UMP_TRAIN_SCRIPT`, `test/fixtures/fake_train.py`), but
`test/e2e/train_pipeline.test.ts` runs the real one and cuts it off in every step: Codex answers by rule
(`test/fixtures/train_world.py`), Tinker is `test/fixtures/fake_tinker.py`, and `UMP_TRAIN_TARGETS` (JSON) makes each step
small. `UMP_TRAIN_WAIT_MS` and `UMP_TRAIN_WAIT` shorten the waits. The installed app ignores all of these.

## What leaves the Mac

- **OpenAI, through Codex**: the conversations it writes examples from, up to 300 real messages with each person, and what
  it looks up. Other people's messages are in them.
- **Thinking Machines, through Tinker**: the finished examples; later, each chat with the model, with what it looks up.
- Passwords, card numbers and the like are masked first (`build_sft.mask`). People left out are in none of it.
