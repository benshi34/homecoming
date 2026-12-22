"""A stand-in for Tinker, for a reply from a model of your own (UMP_FAKE_TINKER is this file: py/inkling.py uses its
ServiceClient in place of tinker's). What it does is in the JSON file UMP_FAKE_SAMPLER names, read again at each message:

    {"say": ["SQL: select 1", "7:30 friday!"],   # what it writes, in turn
     "seconds": 0,                               # before each
     "trouble": "key" | "gone" | "balance"}      # refuses the key, or the model; balance: never answers, as the real one does

Each message it's asked for is a line added to that file's name with .asked: {"path", "key", "tokens", "text"}.
"""
import json
import os
import threading
import time
from types import SimpleNamespace

import inkling

PLAN = os.environ["UMP_FAKE_SAMPLER"]
form = None


class Refused(Exception):
    def __init__(self, status, said):
        super().__init__(f"Error code: {status} - {said}")
        self.status_code = status


def plan():
    with open(PLAN) as f:
        return json.load(f)


def written(text):
    """The tokens of a turn, as the model writes them: its text, then its stop."""
    ids, weights = form.tokens([dict(role="user", content="hi"), dict(role="assistant", content=text)])
    a, b = inkling.spans_of(weights)[-1]
    return ids[a:b]


class Sampler:
    def __init__(self, path, key):
        self.path, self.key = path, key

    def sample(self, prompt, num_samples, sampling_params):
        global form
        form = form or inkling.Format()
        p, tokens = plan(), prompt.to_ints()
        asked = PLAN + ".asked"
        n = sum(1 for _ in open(asked)) if os.path.exists(asked) else 0
        with open(asked, "a") as f:
            f.write(json.dumps(dict(path=self.path, key=self.key, tokens=tokens, text=form.tokenizer.decode(tokens))) + "\n")

        def result(timeout=None):
            if p.get("trouble") == "balance":
                threading.Event().wait()
            time.sleep(p.get("seconds", 0))
            return SimpleNamespace(sequences=[SimpleNamespace(tokens=written(p["say"][min(n, len(p["say"]) - 1)]))])

        return SimpleNamespace(result=result)


class ServiceClient:
    def __init__(self, api_key=None):
        self.key = api_key

    def create_sampling_client(self, model_path):
        trouble = plan().get("trouble")
        if trouble == "key":
            raise Refused(401, "Invalid API key")
        if trouble == "gone":
            raise Refused(404, "Model path not found")
        return Sampler(model_path, self.key)

    def _check_accessible(self):
        if plan().get("trouble") == "balance":
            raise Refused(402, "Billing is not set up")
