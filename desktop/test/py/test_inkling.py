"""Tests for py/inkling.py: a chat as Inkling 2 Mini's tokens, and a reply asked for at Tinker. The tokens are compared with
fixed ones (test/fixtures/inkling_tokens.json: invented chats, as the renderer the research trained with gives them), so the
app needs none of it. Tinker is a server on this Mac (test/fixtures/tinker_server.py) that the real client talks to.

They need the training packages, and are left out without them: npm run training-packages."""

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[2]
PATHS = [str(DESKTOP / "py"), str(DESKTOP / "test" / "fixtures"), str(DESKTOP.parent / "harness"), str(DESKTOP.parent / "training")]
sys.path[:0] = PATHS
import inkling  # noqa: E402

GOLDEN = json.loads((DESKTOP / "test" / "fixtures" / "inkling_tokens.json").read_text())
try:
    FORMAT = inkling.Format()
except ImportError:
    FORMAT = None
HERE = unittest.skipUnless(FORMAT, "the training packages aren't here (npm run training-packages)")

# One message to a model of your own, in a program of its own as a reply is: what it said, or what went wrong.
ASK = """
import json, os, sys, time
sys.path[:0] = sys.argv[1].split(os.pathsep)
import inkling
inkling.QUIET = 1
at = time.monotonic()
try: out = dict(said=inkling.Writer("tinker://run-1/sampler_weights/you", seconds=3)([dict(role="system", content="You are Ada."), dict(role="user", content="hi")]))
except inkling.Trouble as e: out = dict(kind=e.kind, text=str(e), detail=e.detail)
print(json.dumps(dict(out, seconds=time.monotonic() - at)))
"""


@HERE
class Tokens(unittest.TestCase):
    def test_a_chat_is_the_tokens_inkling_is_trained_on(self):
        self.assertEqual(FORMAT.stop, GOLDEN["stop"])
        for chat in GOLDEN["chats"]:
            with self.subTest(chat["what"]):
                ids, weights = FORMAT.tokens(chat["messages"], chat["train_from"])
                self.assertEqual(ids, chat["tokens"])
                self.assertEqual([list(r) for r in inkling.spans_of(weights)], chat["trained"])
                self.assertEqual(set(weights) - {0.0, 1.0}, set())
                # Asked for the last turn, it reads the beginning of what it was trained on.
                prompt = FORMAT.prompt(chat["messages"][:-1]).to_ints()
                self.assertEqual(prompt, chat["prompt"])
                self.assertEqual(ids[:len(prompt)], prompt)

    def test_it_learns_only_what_it_writes_from_where_its_told(self):
        chat = GOLDEN["chats"][0]
        said = [i for i, m in enumerate(chat["messages"]) if m["role"] == "assistant"]
        _, every = FORMAT.tokens(chat["messages"], 0)
        runs = inkling.spans_of(every)
        self.assertEqual(len(runs), len(said))
        for from_, left in ((said[0] + 1, runs[1:]), (said[-1], runs[-1:]), (len(chat["messages"]), [])):
            self.assertEqual(inkling.spans_of(FORMAT.tokens(chat["messages"], from_)[1]), left)
        datum, n = FORMAT.example(chat["messages"], chat["train_from"])
        self.assertEqual(n, len(chat["tokens"]))
        self.assertEqual(datum.model_input.to_ints(), chat["tokens"][:-1])  # each token asks for the one after it
        self.assertEqual(list(datum.loss_fn_inputs["target_tokens"].data), chat["tokens"][1:])
        self.assertEqual(sum(datum.loss_fn_inputs["weights"].data), sum(b - a for a, b in chat["trained"]))

    def test_what_it_writes_is_read_back(self):
        for chat in GOLDEN["chats"]:
            said = [m["content"] for m in chat["messages"] if m["role"] == "assistant"]
            ids, weights = FORMAT.tokens(chat["messages"])
            for (a, b), text in zip(inkling.spans_of(weights), said):
                self.assertEqual(FORMAT.read(ids[a:b]), text)
        ids, weights = FORMAT.tokens([dict(role="user", content="hi"), dict(role="assistant", content="see you at seven then")])
        a, b = inkling.spans_of(weights)[0]
        self.assertEqual(FORMAT.read(ids[a:b - 1]), "see you at seven then")  # with its stop left out
        self.assertEqual(FORMAT.read(ids[a:b - 3]), "see you at seven")  # cut off at the length limit: what there is
        self.assertEqual(FORMAT.read(ids[a:a + 1]), "")


@HERE
class AtTinker(unittest.TestCase):
    def ask(self, trouble=None, key="tml-made-up", url=None):
        import tinker_server
        ids, weights = FORMAT.tokens([dict(role="user", content="hi"), dict(role="assistant", content="hey you")])
        a, b = inkling.spans_of(weights)[0]
        with tinker_server.Tinker(tokens=[ids[a:b]], trouble=trouble) as t:
            p = subprocess.run([sys.executable, "-c", ASK, os.pathsep.join(PATHS)], capture_output=True, text=True, timeout=60,
                               env={**os.environ, "TINKER_BASE_URL": url or t.url, "TINKER_API_KEY": key})
            self.assertEqual(p.returncode, 0, p.stderr)
            return json.loads(p.stdout), t.asked

    def test_a_reply(self):
        said, asked = self.ask()
        self.assertEqual(said["said"], "hey you")
        paths = [path.removeprefix("/api/v1/") for _, path, _ in asked]
        self.assertIn("asample", paths)
        self.assertIn(b"tinker://run-1/sampler_weights/you", next(body for _, path, body in asked if path.endswith("create_sampling_session")))
        self.assertFalse([p for p in paths if "telemetry" in p])

    def test_what_goes_wrong_in_plain_words(self):
        for trouble, kind in (("key", "key"), ("balance", "balance"), ("gone", "gone"), ("queue", "busy")):
            with self.subTest(trouble):
                said, _ = self.ask(trouble)
                self.assertEqual((said["kind"], said["text"]), (kind, inkling.SAID[kind]))
                self.assertLess(said["seconds"], 10)  # its own package would wait for minutes, or an hour
        self.assertEqual(self.ask(key="made-up")[0]["kind"], "key")
        said, asked = self.ask(key="")
        self.assertEqual((said["text"], asked), ("Add your Tinker API key in AI Settings first.", []))
        self.assertEqual(self.ask(url="http://127.0.0.1:9")[0]["kind"], "network")


class Trouble(unittest.TestCase):
    def test_the_key_is_never_in_what_it_says(self):
        t = inkling.trouble(ValueError("no such key tml-abc123_DEF in this project"))
        self.assertEqual((t.kind, str(t)), ("other", inkling.SAID["other"]))
        self.assertNotIn("abc123", t.detail)

    def test_a_refusal_isnt_taken_for_gone(self):
        for status, kind in ((403, "refused"), (404, "gone"), (410, "other")):
            self.assertEqual(inkling.trouble(type("APIStatusError", (Exception,), dict(status_code=status))("no")).kind, kind)

    def test_without_the_packages(self):
        out = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path[:0] = [sys.argv[1]]; sys.modules['tml_renderers'] = None; import inkling\n"
                              "try: inkling.Writer('tinker://x')\nexcept inkling.Trouble as e: print(e.kind)", str(DESKTOP / "py")],
                             capture_output=True, text=True, env={**os.environ, "TINKER_PACKAGES": "/nowhere"})
        self.assertEqual(out.stdout.strip(), "packages", out.stderr)


if __name__ == "__main__":
    unittest.main()
