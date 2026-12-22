"""Whether the packages Train Your Own needs work as they are in a folder: scripts/training_packages.mjs runs this on the one
it built, and package_mac.mjs on the finished app, with the app's own Python.

    python3 -I -B check_training.py PACKAGES PY TOKENS    PY: the folder with inkling.py; TOKENS: test/fixtures/inkling_tokens.json

Nothing outside them may be used: not PyTorch, transformers or tinker-cookbook, nor anything installed for this Python. The
tokens and what carries loss must be the ones the research renderer gives (TOKENS), for training and for asking.
"""
import json
import os
import sys

packages, py, golden = (os.path.abspath(p) for p in sys.argv[1:4])
sys.path[:] = [p for p in sys.path if not p.endswith("site-packages")]
sys.path.insert(0, py)
os.environ["TINKER_PACKAGES"] = packages


class NotHere:
    def find_spec(self, name, path=None, target=None):
        if name.split(".")[0] in ("torch", "transformers", "tinker_cookbook"):
            raise ModuleNotFoundError(f"{name} isn't here", name=name)


sys.meta_path.insert(0, NotHere())
import inkling  # noqa: E402

form = inkling.Format()
want = json.load(open(golden))
if form.stop != want["stop"]:
    sys.exit(f"The stop token is {form.stop}, not {want['stop']}")
for i, chat in enumerate(want["chats"], 1):
    ids, weights = form.tokens(chat["messages"], chat["train_from"])
    if ids != chat["tokens"] or [list(s) for s in inkling.spans_of(weights)] != chat["trained"]:
        sys.exit(f"Chat {i} isn't the tokens Inkling is trained on")
    if form.prompt(chat["messages"][:-1]).to_ints() != chat["prompt"]:
        sys.exit(f"Chat {i} isn't asked for as Inkling is trained")

# What a run and a reply ask of Tinker, which its package loads only when it's asked for.
import tinker  # noqa: E402
import tinker.lib.public_interfaces  # noqa: E402,F401
import tinker.proto.tinker_public_pb2  # noqa: E402,F401
form.example(want["chats"][0]["messages"])

# In the finished app: the program that replies and the one that trains, with every file they load.
if os.path.exists(os.path.join(py, "..", "..", "harness")):
    import yourself  # noqa: E402,F401
    if os.path.exists(os.path.join(py, "train.py")):
        import train  # noqa: E402,F401
used = sorted({m.__name__.split(".")[0] for m in list(sys.modules.values()) if (getattr(m, "__file__", None) or "").startswith(packages + os.sep)})
print(f"training packages ok: tinker {tinker.__version__}, {len(used)} packages loaded")
