"""Inkling 2 Mini's text format and its Tinker client, for Train Your Own: a chat as the tokens it's trained on or asked to
continue, and a reply read back out of the tokens it writes.

It gives the same tokens and loss weights as tinker-cookbook's `tml_v0` renderer with thinking off (the one every research
run used; desktop/test/py/test_inkling.py compares them where the cookbook is installed), without the cookbook, torch and
transformers: 760 MB that only name a type here. The packages it does need (tinker, tml-renderers, numpy and what they ask
for) come inside Homecoming.app, in Resources/tinker-packages: under the hardened runtime the app's own Python can't load a
library installed after the app was signed. From source, TINKER_PACKAGES names a folder with them, or they're installed.
"""
import os
import re
import sys
import threading
import time
import types as _types
from concurrent import futures

PAID = 'thinkingmachines/Inkling-2-Mini'
FREE = 'thinkingmachines/Inkling-2-Mini:peft:65536:free'  # slower, and needs a positive balance
CONTEXT = 65536
# US dollars per million tokens on the paid model (tinker's pricing page, 2026-12-08).
PRICE = {'train': 0.75, 'prefill': 0.15, 'cached': 0.015, 'sample': 0.50}


# What can go wrong at Tinker, each in a line that can be shown as it is.
SAID = {
    'key': "Tinker didn't accept your API key. Check it in AI Settings.",
    'balance': 'Your Tinker account has no balance left. Add to it at Tinker, then try again.',
    'gone': "Your model isn't at Tinker any more. Pick another in AI Settings.",
    'refused': "Tinker doesn't let your API key use this model. Add the key it was trained with in AI Settings.",
    'network': "Couldn't reach Tinker. Check that this Mac is online, then try again.",
    'busy': "Tinker is busy and hasn't answered yet. Try again in a few minutes.",
    'long': 'This chat is too long for your model. Start over, or pick another in AI Settings.',
    'packages': "Your own model can't run in this copy of Homecoming. Pick another in AI Settings.",  # npm run training-packages makes them
    'other': "Tinker couldn't write this reply. Try again.",
}


class Trouble(RuntimeError):
    """One of SAID, in words to show. `kind` is which; `detail` is what Tinker's package said itself."""

    def __init__(self, kind, text=None, detail=None):
        super().__init__(text or SAID[kind])
        self.kind, self.detail = kind, detail


def trouble(e):
    """An error from Tinker's package, or from the network under it, as a Trouble."""
    if isinstance(e, Trouble): return e
    said = re.sub(r"\btml-(?!')[\w-]+", 'tml-…', ' '.join(str(e).split()))[:500]  # never the key
    names = {c.__name__ for c in type(e).__mro__}
    status = getattr(e, 'status_code', None)
    if status is None and (m := re.search(r'\bwith status (\d{3})\b', said)): status = int(m[1])
    if isinstance(e, ImportError): kind = 'packages'
    elif status == 401 or "'tml-' prefix" in said: kind = 'key'
    elif status == 402: kind = 'balance'
    elif status == 403: kind = 'refused'  # it may well be there: another account's, or a key that can't do this to it
    elif status == 404 or re.search(r'(?i)\b(?:model|checkpoint|weights|path)\b.*\b(?:not found|not exist|expired|deleted)', said): kind = 'gone'
    elif status in (408, 409, 429) or (status or 0) >= 500: kind = 'busy'
    elif names & {'APIConnectionError', 'TransportError', 'OSError'}: kind = 'network'
    elif re.search(r'(?i)context (?:length|window)|too many tokens|too long', said): kind = 'long'
    else: kind = 'other'
    return Trouble(kind, detail=f'{type(e).__name__}: {said}')


def _packages():
    """Where the training packages are, first on the path. The folder, or None when they're installed instead."""
    d = os.environ.get('TINKER_PACKAGES') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'tinker-packages')
    d = os.path.abspath(d)
    if not os.path.isdir(d): return None
    if d not in sys.path: sys.path.insert(0, d)
    return d


def tml():
    """tml_renderers' chat, bridge to Tinker, tokenizers and v0 modules. It asks for torch, for images and audio only: beside the
    packages is a small library with the names it looks up (native/no_torch.c), and torch itself is a name here, taken away
    again after, since tinker checks for the real one."""
    d = _packages()
    small = os.path.join(d or '', 'libtorch_cpu.dylib')
    if not d or not os.path.exists(small) or 'tml_renderers' in sys.modules:
        from tml_renderers import chat, tinker as bridge, tokenizers, v0
        return chat, bridge, tokenizers, v0
    import ctypes
    ctypes.CDLL(small, mode=ctypes.RTLD_GLOBAL)
    was, t = sys.modules.get('torch'), _types.ModuleType('torch')
    t.Tensor = type('Tensor', (), {}); sys.modules['torch'] = t
    try: from tml_renderers import chat, tinker as bridge, tokenizers, v0
    finally:
        del sys.modules['torch']
        if was is not None: sys.modules['torch'] = was
    return chat, bridge, tokenizers, v0


_fakes = {}


def _fake():
    """Tests: the Python file UMP_FAKE_TINKER names, in place of the service and, when it has its own Format, of the text format,
    so that everything around them runs without the packages. None in the app."""
    path = os.environ.get('UMP_FAKE_TINKER')
    if path and path not in _fakes:
        import importlib.util
        spec = importlib.util.spec_from_file_location('fake_tinker', path)
        mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
        _fakes.setdefault(path, mod)
    return _fakes.get(path)


def sdk():
    """The tinker module, or the stand-in where it has the types a call needs."""
    if hasattr(_fake(), 'SamplingParams'): return _fake()
    _packages()
    os.environ.setdefault('TINKER_TELEMETRY', '0')  # its usage reports to Thinking Machines: off
    import tinker
    return tinker


class Format:
    """The chat format: `prompt(messages)` to ask for the next turn, `example(messages, train_from)` to train on, `read(tokens)`."""

    def __new__(cls):
        fake = getattr(_fake(), 'Format', None)
        return fake() if fake else super().__new__(cls)

    def __init__(self):
        self.chat, self.bridge, tokenizers, self.v0 = tml()
        self.tokenizer = tokenizers.H200kBaseChatTokenizer()  # Inkling 2's; Inkling 1's turns its output into noise
        self.renderer = self.v0.Renderer(self.tokenizer)
        stop = self.renderer.stop()
        if not isinstance(stop, list): raise TypeError(f'unexpected stop {stop!r}')
        self.stop = [int(x) for x in stop]

    def _parts(self, messages):
        c = self.chat
        kinds = {'user': c.AuthorKind.User, 'assistant': c.AuthorKind.Model, 'system': c.AuthorKind.System}
        for m in messages:
            yield m, c.OpenAIMessage(author=c.Author(kinds[m['role']], None), content=[c.Text(m['content'])], tool_call_id=None, tool_name=None).to_messages()

    def prompt(self, messages):
        """The model input that asks for the next assistant turn, thinking off."""
        parts = self.chat.MessageList([p for _, ps in self._parts(messages) for p in ps])
        spans, _ = self.renderer.render_for_completion_with_effort(parts, 0.0)
        return self.bridge.token_spans_to_tinker_model_input(spans)

    def tokens(self, messages, train_from=0):
        """(token ids, weights): loss 1 on each assistant turn from message `train_from` on, with its end token, 0 elsewhere."""
        c = self.chat
        parts = []
        for _, ps in self._parts(messages): parts += ps
        closed = []
        for i, p in enumerate(parts):  # every model turn ends with its stop token, or it never learns where to stop
            closed.append(p)
            if p.author.kind != c.AuthorKind.Model or isinstance(p.content, c.ModelEndSampling): continue
            nxt = parts[i + 1] if i + 1 < len(parts) else None
            if nxt is None or nxt.author.kind != c.AuthorKind.Model:
                closed.append(c.Message(content=c.ModelEndSampling(), author=c.Author(c.AuthorKind.Model)))
        at = 0
        while at < len(closed) and closed[at].author.kind == c.AuthorKind.System: at += 1
        closed.insert(at, c.Message(content=c.ThinkingEffort(0), author=c.Author(c.AuthorKind.System)))  # as prompt() has it
        examples = self.renderer.render_for_sft(c.MessageList(closed))
        if len(examples) != 1: raise ValueError(f'{len(examples)} examples for one chat')
        model_input, weights = self.bridge.training_example_to_tinker_model_input_and_weights(examples[0])
        ids, weights = model_input.to_ints(), [float(w) for w in weights]
        runs = spans_of(weights)
        said = [i for i, m in enumerate(messages) if m['role'] == 'assistant']
        if len(runs) != len(said): raise ValueError(f'{len(runs)} spans with loss for {len(said)} turns')
        for (a, b), i in zip(runs, said):
            if i < train_from: weights[a:b] = [0.0] * (b - a)
        return ids, weights

    def example(self, messages, train_from=0):
        """(tinker Datum, how many tokens it is)."""
        import tinker
        ids, weights = self.tokens(messages, train_from)
        return tinker.Datum(
            model_input=tinker.ModelInput.from_ints(ids[:-1]),
            loss_fn_inputs={'weights': tinker.TensorData(data=weights[1:], dtype='float32', shape=[len(ids) - 1]),
                            'target_tokens': tinker.TensorData(data=ids[1:], dtype='int64', shape=[len(ids) - 1])}), len(ids)

    def read(self, tokens):
        """The text of a turn it wrote. One cut off at the length limit gives what there is; one that isn't a turn, nothing."""
        ids, weights = self.tokens([dict(role='user', content='hi'), dict(role='assistant', content='hi')])
        end = ids[:spans_of(weights)[0][1]][-2:]  # how a whole turn ends
        for said in (list(tokens), list(tokens) + end):
            _, parser = self.renderer.render_for_completion([])
            try: parsed = parser.parse_tokens(said)
            except self.v0.ParseError: continue
            return ''.join(m.content.text for m in parsed if isinstance(m.content, self.chat.Text))
        return ''


def spans_of(weights):
    """The [a, b) runs of tokens that carry loss."""
    out, a = [], None
    for i, w in enumerate(list(weights) + [0]):
        if w > 0 and a is None: a = i
        elif w <= 0 and a is not None: out.append((a, i)); a = None
    return out


def service():
    """Tinker, signed in with the key the app hands over in TINKER_API_KEY. A run can be pointed at a stand-in server."""
    key = (os.environ.get('TINKER_API_KEY') or '').strip()
    if not key: raise Trouble('key', 'Add your Tinker API key in AI Settings first.')
    return (_fake() or sdk()).ServiceClient(api_key=key)


QUIET = 8  # seconds without an answer before finding out why


def _aside(do):
    """do() on a thread of its own, one the program doesn't wait for when it ends. A Future."""
    f = futures.Future()

    def run():
        try: f.set_result(do())
        except BaseException as e: f.set_exception(e)
    threading.Thread(target=run, daemon=True).start()
    return f


def _look():
    """Raises what keeps Tinker from answering, if it's the network, the key or the balance."""
    if os.environ.get('UMP_FAKE_TINKER'): return getattr(service(), '_check_accessible', lambda: None)()
    import httpx
    from tinker.lib.base_url import resolve_base_url
    httpx.get(resolve_base_url() + '/api/v1/healthz', timeout=QUIET)  # first: with no network, the next one keeps trying for minutes
    import tinker
    tinker.auth.raise_if_tinker_not_accessible()


def answered(work, seconds):
    """What `work` (a Future) comes to within `seconds`. Tinker's package waits out an empty balance, no network and a full
    queue without a word, for up to an hour, so after a quiet while this looks at which it is."""
    end = time.monotonic() + seconds
    futures.wait([work], timeout=min(QUIET, seconds))
    if not work.done():
        look = _aside(_look)
        futures.wait([work, look], timeout=max(0, end - time.monotonic()), return_when=futures.FIRST_COMPLETED)
        if not work.done() and look.done() and look.exception():
            why = trouble(look.exception())
            if why.kind in ('key', 'balance', 'network'): raise why
        futures.wait([work], timeout=max(0, end - time.monotonic()))
    if not work.done(): raise Trouble('busy')
    if work.exception(): raise trouble(work.exception()) from work.exception()
    return work.result()


class Writer:
    """A trained model that answers: write(messages) -> text. `path` is its tinker:// address. It connects at once, beside
    whatever is done before the first message. What goes wrong is raised as a Trouble; `seconds` is for each reply."""

    def __init__(self, path, max_tokens=1200, temperature=0.7, seconds=120):
        self.path, self.max_tokens, self.temperature, self.seconds = path, max_tokens, temperature, seconds
        try: self.format = Format()
        except (ImportError, OSError) as e: raise Trouble('packages', detail=f'{type(e).__name__}: {e}') from e
        self.client = _aside(self._connect)

    def _connect(self):
        made = service().create_sampling_client(model_path=self.path)
        return made.result() if hasattr(made, 'result') else made

    def __call__(self, messages):
        tinker = sdk()  # first: it waits for the import _connect may be in the middle of, which prompt() would deadlock with
        import you_model
        messages = you_model.fit(messages, lambda m: self.format.prompt(m).length, CONTEXT - self.max_tokens)
        if messages is None: raise Trouble('long')
        prompt = self.format.prompt(messages)
        params = tinker.SamplingParams(max_tokens=self.max_tokens, temperature=self.temperature, stop=self.format.stop)
        said = answered(_aside(lambda: self.client.result().sample(prompt=prompt, num_samples=1, sampling_params=params).result()), self.seconds)
        return self.format.read(said.sequences[0].tokens).strip()
