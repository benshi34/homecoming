"""Train Your Own's fifth step (train.py): Inkling 2 Mini learns the examples at Tinker, as training/train_tinker.py trained the
research's models: whole examples packed into steps of 65,536 tokens, AdamW (0.9, 0.95, 1e-8, no weight decay), the learning
rate climbing over the first twentieth of the steps and then falling to zero, loss on the replies alone.

What to do at step k is worked out from the examples and the settings only, so a run that starts again does the same. Its place
is a saved state at Tinker (after step 5, then every 10), which a line in train_log.jsonl names. Only the newest is kept, and
Tinker lets it go by itself after two weeks, in case nobody comes back for it.

train_log.jsonl, a line each:
  {"k", "of", "loss", "tokens", "cost"}   a step: its number, the loss a trained token, the tokens it read, dollars so far
  {"state", "k"}, {"gone"}                a state saved after step k; one deleted, or that Tinker no longer had
  {"on"}                                  the model being trained, from here on. Another than before (the paid one instead of the
                                          free): what the free one learned isn't the paid one's, so nothing before this counts
  {"over": true}                          training starts over: nothing before this line counts but its cost
  {"weights"}, {"kept": true}             the trained model's address; and that it no longer expires
  {"sampled"}                             dollars for something the trained model wrote in the check (train.py)
"""
import inspect
import math
import random
import time

import inkling
from train_run import LEAVING, WAIT, Pause, log

STEP_TOKENS = 65536
FIRST, EVERY = 5, 10
TTL = 14 * 86400
TRIES = (5, 15, 30, 60, 120, 240)  # seconds before each further try at something Tinker didn't do
LONGEST = 3600  # seconds something at Tinker may take
IN_LINE = 6 * 3600  # and a step on the free model, which waits its turn there (70 minutes for one, 2026-12-22): asking again goes to the back of the line


def packed(sizes, passes, seed=0):
    """The steps, each a list of example ids. sizes: {id: tokens}. Each pass is shuffled its own way; an example is never split."""
    steps = []
    for p in range(passes):
        ids = sorted(sizes)
        random.Random(seed + p).shuffle(ids)
        step, size = [], 0
        for i in ids:
            if step and size + sizes[i] > STEP_TOKENS:
                steps.append(step)
                step, size = [], 0
            step.append(i)
            size += sizes[i]
        if step: steps.append(step)
    return steps


def rate_at(k, total, peak):
    """The learning rate of step k (from 0)."""
    warm = max(1, int(total * 0.05))
    return peak * (k + 1) / warm if k < warm else peak * max(0.0, (total - k) / max(1, total - warm))


# ---------------------------------------------------------------- asking Tinker

PAUSES = {"key": ("tinker-key", "Tinker didn't accept your API key."), "balance": ("tinker-balance", "Your Tinker balance is used up."),
          "network": ("network", "Tinker can’t be reached."), "busy": ("network", "Tinker is too busy to answer.")}


def settled(do, seconds=LONGEST):
    """do()'s result, or the inkling.Trouble that kept it from one. Tinker's package waits out an empty balance or a dropped
    connection without a word, so every two minutes without a result inkling.answered looks at whether that's it."""
    work, end = inkling._aside(do), time.monotonic() + seconds
    while True:
        try: return inkling.answered(work, 120)
        except inkling.Trouble as t:
            if t.kind != "busy" or work.done() or time.monotonic() > end: raise


def steady(what, do, seconds=LONGEST, tries=TRIES):
    """settled(do), tried again through a dropped connection or a busy service; then the run waits, as it does at once for a
    refused key or an empty balance. Anything else is raised as it is."""
    for wait in (*tries, None):
        try: return settled(do, seconds)
        except inkling.Trouble as t:
            if t.kind in ("key", "balance") or t.kind in PAUSES and wait is None: raise Pause(*PAUSES[t.kind]) from t
            if t.kind not in PAUSES: raise
            log(f"Tinker: {what} didn't go through ({why(t)}). Trying again in {wait} s.")
            time.sleep(wait * WAIT)


def why(t):
    """A Trouble in a word or two for the log: its kind and the kind of error, not what the error said."""
    return f"{t.kind}, {t.detail.split(':')[0]}" if t.detail else t.kind


def result(made):
    """What a call to Tinker's package comes to: it answers with a future, or with the thing itself."""
    return made.result() if hasattr(made, "result") else made


# ---------------------------------------------------------------- the training

class Tune:
    """go() -> (the trained model's address, steps, dollars). `examples`: {id: (messages, train_from)}; `lines`: train_log.jsonl;
    told(k, of, cost) after each step; note(text) while it does something else; `most`: the dollars that were agreed to."""

    def __init__(self, name, examples, settings, lines, told, note, most=math.inf):
        self.name, self.examples, self.lines, self.told, self.note, self.most = name, examples, lines, told, note, most
        self.rank, self.rate, self.passes = settings["rank"], settings["rate"], settings["passes"]
        self.model = inkling.FREE if settings["speed"] == "free" else inkling.PAID
        self.price = 0 if settings["speed"] == "free" else inkling.PRICE["train"]
        self.longest, self.waiting = (IN_LINE, "Waiting its turn at Tinker") if settings["speed"] == "free" else (LONGEST, "Waiting for Tinker")
        self.k, self.states, self.weights, self.kept, self.tokens, self.lost, self.on = 0, [], None, False, 0, False, None  # states: [(k, address)] still at Tinker
        for r in lines.read(): self._read(r)

    def _read(self, r):
        if "on" in r:
            if self.on not in (None, r["on"]): self.k, self.states, self.weights, self.kept, self.tokens = 0, [], None, False, 0
            self.on = r["on"]
        elif r.get("over"): self.k, self.weights, self.kept = 0, None, False
        elif "state" in r: self.states = [s for s in self.states if s[1] != r["state"]] + [(r["k"], r["state"])]
        elif "gone" in r: self.states = [s for s in self.states if s[1] != r["gone"]]
        elif "weights" in r: self.weights, self.kept = r["weights"], bool(r.get("kept"))
        elif "kept" in r: self.kept = True
        elif "k" in r: self.k, self.tokens = r["k"], self.tokens + r["tokens"]

    def _write(self, **row):
        self.lines.add(row)
        self._read(row)

    @property
    def cost(self):
        return round(self.tokens / 1e6 * self.price, 4)

    def _client(self, state=None):
        """A training client at a saved state, or at the untrained model."""
        def make():
            client = result(self.service.create_lora_training_client(base_model=self.model, rank=self.rank))
            if state: result(client.load_state_with_optimizer(state))
            return client
        return make

    def _save(self, client, k):
        more = dict(ttl_seconds=TTL) if "ttl_seconds" in inspect.signature(client.save_state).parameters else {}
        self._write(state=steady("saving its place", lambda: result(client.save_state(f"{self.name}-step{k}", overwrite=True, **more))).path, k=k)
        self._forget(self.states[:-1])

    def _forget(self, states):
        """Deletes saved states at Tinker. One it can't delete now is tried again with the next, and goes by itself in the end."""
        for _, path in list(states):
            try: settled(lambda: result(self.service.create_rest_client().delete_checkpoint_from_tinker_path(path)), 60)
            except inkling.Trouble as t:
                if t.kind != "gone": continue
            self._write(gone=path)

    def _open(self):
        """A client to go on with, and where: the newest saved state, else the beginning. A state is given up only when Tinker
        says it isn't there: starting over is paid for again."""
        while self.states:
            k, path = self.states[-1]
            try: return steady("picking up where it was", self._client(path)), k
            except inkling.Trouble as t:
                if t.kind == "refused": raise Pause(*PAUSES["key"]) from t
                if t.kind != "gone": raise Pause("other", "Tinker couldn't open the training's saved place.") from t
                self._write(gone=path)
                self.lost = True
        if self.lost:
            log("Tinker no longer has the training's saved place. It starts over from the examples.")
            self.note("Starting over")
        if self.k: self._write(over=True)
        return steady("starting", self._client()), 0

    def _agreed(self, tokens):
        """Before the first step is paid for: what all of them come to, with what was spent already, is asked about when it's more
        than was agreed to."""
        price = math.ceil((self.tokens + tokens) / 1e4 * self.price) / 100
        if price > self.most: raise Pause("price", "", price=price)

    def go(self):
        form = inkling.Format()
        self.note("Getting the examples ready")
        sizes = {i: len(form.tokens(*e)[0]) for i, e in self.examples.items()}
        steps = packed(sizes, self.passes)
        self.service = steady("signing in", inkling.service)
        if self.on != self.model:
            if self.on: self._forget(self.states)
            self._write(on=self.model)
        if self.weights and not self.kept and not self._keep(): self._write(over=True)
        tries, furthest = 0, 0  # a new count of tries only for getting further than ever: what it does again after each is paid for again
        while not self.kept:
            self.note(self.waiting)  # its first answer can take minutes
            client, start = self._open()
            if not start: self._agreed(sum(sizes[i] for step in steps for i in step))
            try:
                for k in range(start, len(steps)):
                    if LEAVING.is_set(): raise Pause("you", "")
                    self._step(form, client, steps[k], k, len(steps))
                    if k >= furthest: tries, furthest = 0, k + 1
                    if LEAVING.is_set(): self.note("Saving its place")
                    if (LEAVING.is_set() or k + 1 == FIRST or (k + 1) % EVERY == 0) and k + 1 < len(steps): self._save(client, k + 1)
                self.note("Saving your model")
                self._write(weights=self._weights(client, dict(ttl_seconds=TTL)))
                if not self._keep(): self._write(weights=self._weights(client, {}), kept=True)
            except inkling.Trouble as t:  # whether that step landed can't be known: back to the last saved place, and on from there
                if t.kind in ("key", "balance"): raise Pause(*PAUSES[t.kind]) from t
                if tries >= (len(TRIES) if t.kind in PAUSES else 3):
                    if t.kind in PAUSES: raise Pause(*PAUSES[t.kind]) from t
                    raise
                log(f"Tinker: a step didn't go through ({why(t)}). Trying again in {TRIES[tries]} s.")
                time.sleep(TRIES[tries] * WAIT)
                tries += 1
        self._forget(self.states)
        return self.weights, len(steps), self.cost

    def _step(self, form, client, ids, k, of):
        data = [form.example(*self.examples[i])[0] for i in ids]
        adam = inkling.sdk().AdamParams(learning_rate=rate_at(k, of, self.rate), beta1=0.9, beta2=0.95, eps=1e-8, weight_decay=0.0)

        def do():  # both sent before either is waited for, so the step isn't slowed by the way there and back
            sent = client.forward_backward(data, loss_fn="cross_entropy"), client.optim_step(adam)
            return [result(x) for x in sent][0]
        out = settled(do, self.longest)
        weights = [d.loss_fn_inputs["weights"].data for d in data]
        said = [o["logprobs"].data for o in out.loss_fn_outputs if "logprobs" in o]
        lost = -sum(float(p) * w for ps, ws in zip(said, weights) for p, w in zip(ps, ws)) if len(said) == len(data) else float((getattr(out, "metrics", None) or {}).get("loss:sum", 0))
        loss = round(lost / max(1.0, sum(map(sum, weights))), 4)
        tokens = sum(len(ws) + 1 for ws in weights)
        self._write(k=k + 1, of=of, loss=loss, tokens=tokens, cost=round((self.tokens + tokens) / 1e6 * self.price, 4))
        self.told(k + 1, of, self.cost)

    def _weights(self, client, more):
        return steady("saving the model", lambda: result(client.save_weights_for_sampler(self.name, **more))).path

    def _keep(self):
        """The model's weights are saved with an end date first, so that a run cut off between the saving and the writing down
        leaves nothing at Tinker that's paid for and forgotten. This takes the date off. False when it can't."""
        try: steady("keeping the model", lambda: result(self.service.create_rest_client().set_checkpoint_ttl_from_tinker_path(self.weights, None)))
        except inkling.Trouble: return False
        self._write(kept=True)
        return True
