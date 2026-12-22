"""A second pass over an agent's draft text: rewrite it against the person's real messages with this contact, so it reads as theirs.

The style judge can tell a model's texts from the real ones when it is shown a few hundred real messages with the person; the
agent writes from a window of about twenty turns and falls back on its own register. This gives a writer the judge's view:
the same real messages (the latest 200 and 100 spread over the earlier ones, before the reply's time), the conversation as
the agent saw it, and the draft, to be rewritten without changing what it decides or states.

A chat with no one person behind it (the unnamed chat a recall or reflection question is asked in) has no such messages.
There the rewrite goes by the style bank instead (style_bank.py): a fixed sample of the person's real exchanges across
their chats. Only exchanges from before the reply's time are shown, and with too few of them the draft is sent as it is.

unseen() gives the real messages of a chat that reference() does not show, for grading style against messages a rewrite
never saw.

messages_app.py runs it after the agent's reply for a configuration with "revise": true; the draft is kept in the reply's
record, so "What it did" shows both.
"""
import json
from pathlib import Path

import profiles

BANK_MIN = 40  # with fewer exchanges than this from before the reply's time, the bank is not used

PROMPT = """You are rewriting a draft text message so that it reads as {name}'s own.

You get three things:
1. REAL: real messages between {name} and {person}, oldest first, each with its date and time: {older} spread over their earlier history, then the latest {recent}. This is how {name} really texts this person.
2. NOW: the conversation {name} is in, as {name} sees it. {name}'s next text goes after the last line.
3. DRAFT: what {name} is about to send. It says the right things, but it may not sound like {name}.

Rewrite DRAFT so that it would pass as one of {name}'s own texts to {person} at this point in NOW. Match REAL in everything about how {name} texts this person: how long the texts are and how a thought is split over several texts, capitalization and punctuation, the words, slang and fillers, emoji, how much energy and warmth shows, and how much gets said and volunteered.

- Keep what DRAFT decides, and its answer to anything {person} asked: every fact, name, date, place and plan that the answer needs stays as DRAFT has it.
- Add nothing that DRAFT does not say: no new fact, plan, question or promise.
- You may drop the parts {name} would not bother to type.
- If DRAFT already reads as {name}'s own, return it unchanged.

Write only the text {name} sends, as {name} would type it. Several texts in a row go on separate lines."""


BANK_PROMPT = """You are rewriting a draft text message so that it reads as {name}'s own.

You get three things:
1. REAL: {n} real exchanges from {name}'s chats with {people} different people, oldest first. Each exchange is what the other person sent and then what {name} sent back, each line with its date and time; a blank line separates exchanges. They are a sample of how {name} texts: quick replies, ordinary ones, and the longer ones that explain something or talk about {name}'s life.
2. NOW: the conversation {name} is in, as {name} sees it. {name}'s next text goes after the last line.
3. DRAFT: what {name} is about to send. It says the right things, but it may not sound like {name}.

Rewrite DRAFT so that it would pass as {name}'s own texts at this point in NOW. Match REAL in how {name} writes: how a thought is split over several texts, capitalization and punctuation, the words, slang and fillers, emoji, how {name} hedges, and how an answer starts. For how much to say, go by REAL's longer replies, the ones that answer a real question about {name}, not by the quick ones: the question in NOW asks for a real answer.

- Keep everything DRAFT says about {name}'s life: every fact, name, date, place, person and reason stays, said the way {name} would say it.
- Add nothing that DRAFT does not say: no new fact, reason, plan, question or promise.
- You may drop wording {name} would not type (a tidy closing line that sums up, a polite question back that REAL shows {name} would not ask), but not a fact or a reason.
- If DRAFT already reads as {name}'s own, return it unchanged.

Write only the text {name} sends, as {name} would type it. Several texts in a row go on separate lines."""


def bank_path(known):
    """Where the style bank is kept: beside the known-times file the lookups use."""
    return Path(known).parent / 'style_bank_v1.json'


def bank_items(path, at=None):
    """The bank's half for the writer, only what is from before `at`; [] when there is no bank or too little of it by then."""
    if not Path(path).is_file(): return []
    items = json.loads(Path(path).read_text())['halves']['reviser']
    if at: items = [x for x in items if x['at'] < at]
    return items if len(items) >= BANK_MIN else []


def bank_prompt(items, transcript, draft, name='Ben'):
    """(system, user) for the rewriting call when there is no one chat to go by: `items` from bank_items."""
    import style_bank  # here, so the rewrite against one chat loads nothing more than it did
    system = BANK_PROMPT.format(name=name, n=len(items), people=len({x['person'] for x in items}))
    return system, f"REAL ({len(items)} exchanges, {items[0]['day']} to {items[-1]['day']}):\n{style_bank.text(items)}\n\nNOW:\n{transcript}\n\nDRAFT:\n{draft}"


def reference(con, zones, source, thread, at, recent=200, older=100, name='Ben'):
    """(how many messages the chat has before `at`, the ones shown as dated lines): profiles.lines, the judge's own sample."""
    n, shown, _ = profiles.lines(con, zones, source, thread, at, recent, older, name)
    return n, shown


def unseen(con, zones, source, thread, at, recent=200, older=100, take=300, name='Ben'):
    """The chat's real messages before `at` that reference() does not show, so a rewrite never saw them: the latest `take`
    of them as dated lines, for grading style on other evidence. (how many unseen messages there are, the lines)"""
    from datetime import datetime, timezone
    import build_sft, index
    rows = con.execute("select ts, author, is_me, text from records where kind='message' and source=? and thread=? and ts < ? order by ts", (source, thread, at)).fetchall()
    rows = [r for r in rows if (r[3] or '').strip()]
    old = rows[:-recent] if len(rows) > recent else []
    picked = {round(i * (len(old) - 1) / (older - 1)) for i in range(older)} if len(old) > older else set(range(len(old)))  # the ones profiles.lines spreads over the earlier history
    left = [r for j, r in enumerate(old) if j not in picked]; out = []
    for ts, author, is_me, text in left[-take:]:
        t = datetime.fromisoformat(index.canon(ts)).replace(tzinfo=timezone.utc); t = t.astimezone(zones.zone(t))
        said = build_sft.mask(build_sft.clean_text(text))[0].replace('\n', ' / ')
        out.append(f"[{t:%Y-%m-%d %H:%M}] {name if str(is_me) in ('1', 'True') else (author or 'Someone')}: {said[:400]}")
    return len(left), out


def prompt(person, n, shown, transcript, draft, recent=200, older=100, name='Ben'):
    """(system, user) for the rewriting call. `transcript` is the labelled conversation the agent was given."""
    system = PROMPT.format(name=name, person=person, older=min(older, max(0, n - recent)), recent=min(recent, n))
    user = (f"REAL ({len(shown):,} of {n:,} messages, {shown[0][1:11]} to {shown[-1][1:11]}):\n" + '\n'.join(shown)
            + f"\n\nNOW:\n{transcript}\n\nDRAFT:\n{draft}")
    return system, user
