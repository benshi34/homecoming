"""Query a Past You between two yous: you on one day texting you on another, each written by the model as that you.

Each side is the same reply as a chat with someone else (yourself.py: the SQL lookups of harness/sqlview.py, then a
rewrite into your words), with four things changed:

- the instructions open on who the other one is instead of "one of your text conversations": a you from a later day,
  who has lived what this one hasn't, or from an earlier one, who knows only what you tell them;
- each side has its own clock and its own library, cut at its own day, so the earlier you can't look up what the later
  one mentions; the other's texts reach each side stamped on its own clock;
- they ask each other about their lives, so the instructions say to look before answering (CHECK), and what a side looked
  up for its earlier texts is in front of it for the later ones (with_lookups);
- with no real chat between them to go by, the rewrite goes by a sample of how you texted everyone (harness/style_bank.py),
  all from before that side's day.

The side on the page's slider answers; the other ("the other you") writes the texts it answers, steered by the topic,
or you type them as that you.
"""
import datetime as dt
from types import SimpleNamespace

import build_sft  # noqa: E402  (training/, on the path yourself.py sets)
import sqlview  # noqa: E402  (harness/)
import style_bank  # noqa: E402

WORDS = "zero one two three four five six seven eight nine ten eleven".split()


def gap(a, b):
    """How far apart two days are, as one would say it: "a year", "four years", "almost five years", "five months"."""
    a, b = sorted((a.date(), b.date()))
    years = b.year - a.year - ((b.month, b.day) < (a.month, a.day))
    try:
        anniversary = a.replace(year=a.year + years)
    except ValueError:  # 29 February, in a year without one
        anniversary = a.replace(year=a.year + years, day=28)
    rest = (b - anniversary).days

    def n(k):
        return "a year" if k == 1 else f"{WORDS[k] if k < len(WORDS) else k} years"
    if rest > 300:
        return "almost " + n(years + 1)
    if years == 0:
        return f"{WORDS[rest // 30]} months" if rest >= 60 else "a month" if rest >= 30 else "a day" if rest == 1 else f"{rest} days"
    return n(years) if rest < 30 else "over " + n(years)


def day(t):
    """Monday, December 15, 2025."""
    return f"{t:%A, %B} {t.day}, {t.year}"


def label(name, t):
    """The other you, as their texts are signed: "Ben in 2021"."""
    return f"{name} in {t.year}"


EARLIER = ("You are {name}, on {day}. Below is a text conversation with yourself from {other_day}: you, {gap} from now. "
           "They have lived everything you have up to today, and everything since: {gap} you haven't lived yet. "
           "Of that time you know only what they tell you.\n")
LATER = ("You are {name}, on {day}. Below is a text conversation with yourself from {other_day}: you, {gap} ago. "
         "They know your life up to that day and nothing after it. "
         "Of what has happened to you since, they know only what you tell them.\n")
RULES = """- It can't really happen, but write as if it does: as yourself, texting, taking it the way you really would.
- Their messages come in turns, each line with the time it reached you and who sent it; extra lines of a message are indented. Your own earlier texts are the turns in between.
- The first turn begins with the chat's name and your time zone. Times are your local time; a place after a time means you were in that place's time zone then.
- The last line of each turn, "Now:", is the current time. A turn with only "Now:" means nothing new happened before you wrote again.
"""
FIRST = "- You're texting them first."
TOPIC_FIRST = FIRST + " What you wanted to talk to them about: {topic}\n"
TOPIC_NOW = "- What you want to talk to them about now: {topic}\n"
# Without it a you often answered a question about its life from nothing, and stood by it when asked if it was sure.
CHECK = ("Before you say anything about your life (what you did, felt or are, who you were with), look it up, unless this chat "
         "already shows it. Look past the newest results. If someone asks whether you're sure, check again. If your library "
         "doesn't settle it, say so the way you'd text it. Don't make something up.\n")


def system(name, me, other, zone, k, topic=None, first=False, present=None):
    """One side's instructions: who the other you is, the rules of the transcript, what it wants to bring up (the side
    that writes to the topic), then the lookups as every reply has them, with its own day as now and without the line
    naming the chat (there is none in the library). `me`, `other`: the two clocks, aware, at this turn."""
    zones = SimpleNamespace(zone=lambda t: zone)
    at = me.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tools = sqlview.system(name, at, zones, "", "", k["rows"], k["chars"], k["steps"], k["budget"], identify_chat=False, present=present)
    chat = sqlview.CHAT.format(name=name)
    assert tools.startswith(chat)
    me, other = me.astimezone(zone), other.astimezone(zone)
    opening = (EARLIER if me < other else LATER).format(name=name, day=day(me), other_day=day(other), gap=gap(me, other))
    aim = (TOPIC_FIRST if first else TOPIC_NOW).format(topic=topic) if topic else FIRST + "\n" if first else ""
    return opening + RULES + aim + tools[len(chat):] + CHECK


def clocks(job, t=None):
    """(the slider you's time, the other you's) at a turn, or at the reply being written: the other's as the app kept it
    ("otherAt", held to its day as the conversation's clock is), else the conversation's plus the gap between the two
    `since`s."""
    instant = build_sft.instant
    t = job if t is None else t
    at = instant(t["at"])
    if t.get("otherAt"):
        return at, instant(t["otherAt"])
    return at, at + (instant(job["other"]["since"]) - instant(job["since"]))


def messages(job, side, system_text, zone, name):
    """The chat as one side reads it, in the transcript's own format (yourself.messages): the other you's texts in its
    turns, signed with their year and stamped on this side's clock, its own as the turns between, then "Now:".

    `side` "me" is the you on the slider, who answers: a turn's texts come to it, the turn's reply is its own. "other"
    is the you it answers: its texts are its own and the replies come to it; the turn being written is its text, so the
    chat stops before it. Each turn is at one time on each side's clock (clocks()). A text of its own that it looked things
    up for has them under "looked" (with_lookups())."""
    mine = 0 if side == "me" else 1
    zones = SimpleNamespace(zone=lambda t: zone)
    sender = label(name, clocks(job)[1 - mine].astimezone(zone))
    # The chat's app as the model reads it: still "Text Yourself" (the tab's old name), so replies don't change with the rename.
    head = f"Chat: {sender} (Text Yourself, {build_sft.place(zone.key)} time)"
    msgs = [dict(role="system", content=system_text)]
    incoming = []

    def user(t):
        parts = [head] if len(msgs) == 1 else []
        parts.extend(build_sft.lines_of(incoming, zones, zone))
        parts.append("Now: " + build_sft.stamp(zones, clocks(job, t)[mine], zone))
        msgs.append(dict(role="user", content="\n".join(parts)))
        incoming.clear()

    def came(text, t):
        incoming.append(dict(at=clocks(job, t)[mine], speaker=sender, shown=text))

    turns = job["turns"]
    for i, t in enumerate(turns):
        last = i == len(turns) - 1
        if side == "me":
            for m in t["texts"]:
                came(m["text"], t)
            if not last and t.get("reply"):
                user(t)
                msgs.append(dict(role="assistant", content=t["reply"], looked=t.get("lookups")))
        else:
            if last:
                break
            if t["texts"]:
                user(t)
                msgs.append(dict(role="assistant", content="\n".join(m["text"] for m in t["texts"]), looked=(t.get("theirs") or {}).get("lookups")))
            for x in (t.get("reply") or "").split("\n"):  # its texts, one a line, as the window shows them
                if x.strip():
                    came(x.strip(), t)
    user(job)
    return msgs


LOOKED = 30_000  # characters of earlier lookups a side is shown again, the latest first


def with_lookups(msgs):
    """(the chat, the chat with what this side looked up for its earlier texts, each before the text it was for). The
    second is what a text is written from, so what it found is still there when it's asked about it; the first is what the
    rewrite reads. As the loop writes them (codex_loop.run): the lookups as this side's turn, then the results and "Now:"."""
    plain = [{k: v for k, v in m.items() if k != "looked"} for m in msgs]
    left, full = LOOKED, []
    for i in range(len(msgs) - 1, -1, -1):
        full.append(plain[i])
        looked = msgs[i].get("looked")
        if not looked or not i:
            continue
        asked = "\n".join(f"{x['tool']}: {x['arg']}" for x in looked)
        found = "\n".join(x["result"] for x in looked)
        left -= len(asked) + len(found)
        if left < 0:
            return plain, plain[:i] + full[::-1]
        full += [dict(role="user", content=found + "\n" + plain[i - 1]["content"].split("\n")[-1]), dict(role="assistant", content=asked)]
    return plain, full[::-1]


# ---------------------------------------------------------------- putting it in your words

BANK = """You are rewriting a draft text message so that it reads as {name}'s own.

You get three things:
1. REAL: {n} real exchanges from {name}'s chats with {people} different people, oldest first, all from before {day}: how {name} texted then. Each exchange is what the other person sent and then what {name} sent back, each line with its date and time; a blank line separates exchanges. They are a sample of how {name} texts: quick replies, ordinary ones, and the longer ones that explain something or talk about {name}'s life.
2. NOW: the conversation as {name} on {day} sees it: an imagined chat with {name} from {other_day}. {name}'s next text goes after the last line.
3. DRAFT: what {name} is about to send. It says the right things, but it may not sound like {name}.

Rewrite DRAFT so that it would pass as {name}'s own texts at this point in NOW. Match REAL in how {name} writes: how a thought is split over several texts, capitalization and punctuation, the words, slang and fillers, emoji, how {name} hedges, and how an answer starts. For how much to say, go by REAL's replies to texts like the last one in NOW: quick ones for a quick text, and the longer ones that explain something or talk about {name}'s life for a real question.

- Keep everything DRAFT says about {name}'s life: every fact, name, date, place, person and reason stays, said the way {name} would say it.
- Add nothing that DRAFT does not say: no new fact, reason, plan, question or promise.
- You may drop wording {name} would not type (a tidy closing line that sums up, a polite question back that REAL shows {name} would not ask), but not a fact or a reason.
- If DRAFT already reads as {name}'s own, return it unchanged.

Write only the text {name} sends, as {name} would type it. Several texts in a row go on separate lines."""

STYLE_YEARS = 2  # the sample is from the two years up to the day: how you texted then
STYLE_EACH = 120  # exchanges in it, as the evaluations' banks have
STYLE_RULES = 1  # raised whenever how the sample is made changes, so one kept from before is made again


def bank_prompt(items, transcript, draft, name, me, other, zone):
    """(system, user) for the rewrite of one side's draft: `items` its sample (sample()), `transcript` the chat as that
    side read it (codex_loop.transcript)."""
    system = BANK.format(name=name, n=len(items), people=len({x["person"] for x in items}), day=day(me.astimezone(zone)), other_day=day(other.astimezone(zone)))
    return system, (f"REAL ({len(items)} exchanges, {items[0]['day']} to {items[-1]['day']}):\n{style_bank.text(items)}"
                    f"\n\nNOW:\n{transcript}\n\nDRAFT:\n{draft}")


def sample(con, zones, chats, before, name):
    """How you texted in the years up to `before` (an ISO time): exchanges from your one-to-one `chats` (yourself.people),
    spread over length and people as style_bank.build spreads them. Only the half the evaluations show their writer: the
    other is the one they grade by, and nothing here is graded."""
    t = dt.datetime.fromisoformat(before.replace("Z", "+00:00"))
    since = (t - dt.timedelta(days=365 * STYLE_YEARS)).isoformat()
    return style_bank.build(con, zones, chats, t.isoformat(), since, STYLE_EACH, name=name)["halves"]["reviser"]
