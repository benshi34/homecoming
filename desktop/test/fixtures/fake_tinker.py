"""A stand-in for Tinker's package, for training a model of your own (UMP_FAKE_TINKER is this file; py/inkling.py uses it in
place of the package and of Inkling's text format, so nothing here needs either). It learns nothing, but keeps what a run
needs kept: a saved state or model is a file in the folder UMP_FAKE_TINKER_DIR, so another process can go on from it, and it
holds a fingerprint of every step taken up to it (the examples, their order, the learning rates). Two runs that did the same
training end with the same fingerprint.

In that folder:
  calls.jsonl     what was asked for, a line each
  trouble.json    {"forward_backward": [0, 0, 500, 402], …}: what the next calls of that name come to; 0 is fine, else a
                  status it's refused with. Used up from the front
  seconds         how long a training step takes
"""
import hashlib
import json
import os
import re
import time
from pathlib import Path
from types import SimpleNamespace

HOME = Path(os.environ["UMP_FAKE_TINKER_DIR"])
SAID = {401: "Invalid API key", 402: "Billing is not set up", 403: "Permission denied", 404: "Path not found", 429: "Too many requests", 500: "Server error"}


class Refused(Exception):
    def __init__(self, status, said=None):
        super().__init__(f"Error code: {status} - {said or SAID.get(status, '')}")
        self.status_code = status


def called(name, /, **more):
    HOME.mkdir(parents=True, exist_ok=True)
    with open(HOME / "calls.jsonl", "a") as f:
        f.write(json.dumps(dict(call=name, **more)) + "\n")
    f = HOME / "trouble.json"
    coming = json.loads(f.read_text()) if f.exists() else {}
    if coming.get(name):
        status = coming[name].pop(0)
        f.write_text(json.dumps(coming))
        if status:
            raise Refused(status)


class Later:
    """A future: what do() gives, or raises, when it's asked for."""

    def __init__(self, do):
        self.do = do

    def result(self, timeout=None):
        return self.do()


AdamParams = SamplingParams = SimpleNamespace
file_of = lambda path: HOME / re.sub(r"[^\w.-]+", "_", path)


# ---------------------------------------------------------------- the text format: a word is four tokens

class Format:
    stop = [0]

    def _spans(self, messages):
        for m in messages:
            yield m, [w for x in [f"<{m['role']}>", *re.findall(r"\S+", m["content"]), "<end>"] for w in (x, "", "", "")]

    def prompt(self, messages):
        n = sum(len(ws) for _, ws in self._spans(messages))
        return SimpleNamespace(length=n, messages=messages)

    def tokens(self, messages, train_from=0):
        ids, weights = [], []
        for i, (m, ws) in enumerate(self._spans(messages)):
            learn = 1.0 if m["role"] == "assistant" and i >= train_from else 0.0
            ids += ws
            weights += [learn] * len(ws)
        return ids, weights

    def example(self, messages, train_from=0):
        ids, weights = self.tokens(messages, train_from)
        return SimpleNamespace(loss_fn_inputs=dict(weights=SimpleNamespace(data=weights[1:]), target_tokens=SimpleNamespace(data=ids[1:]))), len(ids)

    def read(self, tokens):
        return "".join(tokens)


# ---------------------------------------------------------------- the service

class Training:
    def __init__(self, base_model, rank):
        self.run = f"run-{os.getpid()}-{time.monotonic_ns()}"
        self.at = dict(model=base_model, rank=rank, steps=0, print="")
        self.waiting = None

    def forward_backward(self, data, loss_fn):
        assert loss_fn == "cross_entropy"

        def do():
            called("forward_backward", examples=len(data))
            f = HOME / "seconds"
            time.sleep(float(f.read_text()) if f.exists() else 0)
            self.waiting = hashlib.sha256("\n".join("".join(d.loss_fn_inputs["target_tokens"].data) for d in data).encode()).hexdigest()
            loss = 3 / (1 + self.at["steps"])
            return SimpleNamespace(loss_fn_outputs=[dict(logprobs=SimpleNamespace(data=[-loss] * len(d.loss_fn_inputs["weights"].data))) for d in data])
        return Later(do)

    def optim_step(self, adam):
        def do():
            called("optim_step", rate=adam.learning_rate)
            assert self.waiting, "a step without its gradient"
            said = f"{self.at['print']} {self.waiting} {adam.learning_rate:.12f} {adam.beta1} {adam.beta2} {adam.weight_decay}"
            self.at = dict(self.at, steps=self.at["steps"] + 1, print=hashlib.sha256(said.encode()).hexdigest())
            self.waiting = None
        return Later(do)

    def _put(self, kind, name, ttl):
        path = f"tinker://{self.run}/{kind}/{name}"
        file_of(path).write_text(json.dumps(dict(self.at, path=path, ttl=ttl)))
        return SimpleNamespace(path=path)

    def save_state(self, name, ttl_seconds=None, overwrite=False):
        def do():
            called("save_state", name=name)
            return self._put("weights", name, ttl_seconds)
        return Later(do)

    def save_weights_for_sampler(self, name, ttl_seconds=None):
        def do():
            called("save_weights_for_sampler", name=name)
            return self._put("sampler_weights", name, ttl_seconds)
        return Later(do)

    def load_state_with_optimizer(self, path):
        def do():
            called("load_state_with_optimizer", path=path)
            if not file_of(path).exists():
                raise Refused(404, "Checkpoint not found or expired")
            got = json.loads(file_of(path).read_text())
            self.at = {k: got[k] for k in ("model", "rank", "steps", "print")}
        return Later(do)


class Rest:
    def delete_checkpoint_from_tinker_path(self, path):
        def do():
            called("delete", path=path)
            if not file_of(path).exists():
                raise Refused(404)
            file_of(path).unlink()
        return Later(do)

    def set_checkpoint_ttl_from_tinker_path(self, path, ttl_seconds):
        def do():
            called("ttl", path=path, ttl=ttl_seconds)
            if not file_of(path).exists():
                raise Refused(404)
            file_of(path).write_text(json.dumps(dict(json.loads(file_of(path).read_text()), ttl=ttl_seconds)))
        return Later(do)

    def get_server_capabilities(self):
        return Later(lambda: called("capabilities") or SimpleNamespace(supported_models=[]))


class Sampler:
    """The trained model: it looks something up now and then, and otherwise says one of a few things, by what it's asked."""

    def __init__(self, path):
        self.path = path

    def sample(self, prompt, num_samples, sampling_params):
        def do():
            called("sample", path=self.path)
            asked = json.dumps(prompt.messages)
            n = int(hashlib.sha256(asked.encode()).hexdigest(), 16)
            looked = prompt.messages[-2:][0]["content"].startswith("FIND:")
            said = "FIND: tickets" if not looked and n % 3 == 0 else ["yeah i'm in", "nah i'll pass this time", "ok but only if we leave early"][n % 3]
            return SimpleNamespace(sequences=[SimpleNamespace(tokens=list(said))])
        return Later(do)


class ServiceClient:
    def __init__(self, api_key=None):
        if not (api_key or "").startswith("tml-"):
            raise ValueError("The api_key must start with the 'tml-' prefix")
        called("sign_in")

    def create_lora_training_client(self, base_model, rank=32):
        called("create", model=base_model, rank=rank)
        return Later(lambda: Training(base_model, rank))

    def create_sampling_client(self, model_path):
        if not file_of(model_path).exists():
            raise Refused(404, "Model path not found")
        return Sampler(model_path)

    def create_rest_client(self):
        return Rest()

    def _check_accessible(self):
        pass
