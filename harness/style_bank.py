"""A bank of the user's real exchanges across his chats: a style reference for a rewrite that has no one chat to go by.

revise.py rewrites a draft against his real messages with the person he is texting. A question asked in an unnamed chat
(the recall and reflection evals) has no such person, so this samples how he texts across people instead. An exchange is
what the other person sent and what he sent back. The sample is spread over:

- length: quick replies (up to 7 words), ordinary ones (8 to 29) and long ones (30 or more), weighted toward the long
  ones, since the questions it is used for call for a real answer;
- people: one-to-one chats only, with a cap on any one person's share (by first name, since one person can have two
  chats under two contact names);
- answers: within each length, half the places go first to replies to a question.

Two halves are built from disjoint days of each chat: `reviser`, shown to the writer, and `judge`, kept for grading style
against messages the writer never saw. Everything is from before `before` (the eval's clock) and after `since`.
"""
import hashlib, math, random, re
from datetime import datetime, timedelta, timezone

SHARES = (('short', 0.25), ('medium', 0.35), ('long', 0.40))
REPLY_WITHIN = timedelta(hours=12); BURST = timedelta(minutes=10)
TAG_ONLY = re.compile(r'^(\s*\[[^\]]*\]\s*)+$')


def size(words): return 'short' if words <= 7 else 'medium' if words < 30 else 'long'
def half(source, thread, day): return 'reviser' if hashlib.sha256(f'{source}|{thread}|{day}'.encode()).digest()[0] % 2 == 0 else 'judge'


def exchanges(con, zones, person, since, before, name='Ben'):
    """One chat's exchanges between `since` and `before`: the other person's last texts, then his reply (his texts in a row,
    each within ten minutes of the one before), when he answered within twelve hours."""
    import build_sft, index
    rows = con.execute("select ts, is_me, text, meta from records where kind='message' and source=? and thread=? and ts >= ? and ts < ? order by ts", (person['source'], person['thread'], since, before)).fetchall()
    msgs = []
    for ts, is_me, text, meta in rows:
        said = build_sft.mask(build_sft.clean_text(index.as_of(text, meta, index.canon(before)) or ''))[0].replace('\n', ' / ').strip()
        if said: msgs.append((datetime.fromisoformat(index.canon(ts)).replace(tzinfo=timezone.utc), str(is_me) in ('1', 'True', 'true'), said[:600]))
    out, i = [], 0
    while i < len(msgs):
        if msgs[i][1]: i += 1; continue
        j = i
        while j < len(msgs) and not msgs[j][1]: j += 1  # their turn: i..j
        k = j
        while k < len(msgs) and msgs[k][1] and (k == j or msgs[k][0] - msgs[k - 1][0] <= BURST): k += 1  # his reply: j..k
        theirs, mine = msgs[max(i, j - 3):j], msgs[j:k]
        if mine and mine[0][0] - theirs[-1][0] <= REPLY_WITHIN and not all(TAG_ONLY.match(m[2]) for m in mine) and not any('http' in m[2] for m in mine):
            local = lambda t: t.astimezone(zones.zone(t))
            words = sum(len(m[2].split()) for m in mine)
            out.append(dict(at=mine[0][0].isoformat(), day=f'{local(mine[0][0]):%Y-%m-%d}', person=person['name'], source=person['source'], thread=person['thread'], words=words, size=size(words),
                            asked='?' in theirs[-1][2], lines=[f"[{local(t):%Y-%m-%d %H:%M}] {name if me else person['name']}: {said}" for t, me, said in theirs + mine]))
        i = max(k, j)
    return out


def pick(pool, n, seed, cap_share=0.15):
    """`n` exchanges from one half's pool: each length its share (a short length's places go to the next), half of each
    length's places first to replies to a question, and no person over `cap_share` of the whole."""
    rng = random.Random(seed); cap = max(3, math.ceil(cap_share * n)); per, chosen, short = {}, [], 0
    def take(items, want):
        got = 0
        for x in items:
            if got == want: break
            who = x['person'].split()[0].lower()
            if x in chosen or per.get(who, 0) >= cap: continue
            chosen.append(x); per[who] = per.get(who, 0) + 1; got += 1
        return got
    for name, share in reversed(SHARES):  # long first: when there are too few long ones, the ordinary ones take their places
        items = sorted((x for x in pool if x['size'] == name), key=lambda x: x['at']); rng.shuffle(items)
        want = round(share * n) + short
        got = take([x for x in items if x['asked']], want // 2); got += take(items, want - got); short = want - got
    return sorted(chosen, key=lambda x: x['at'])


def build(con, zones, people, before, since, per_half=120, seed=20261118, name='Ben'):
    """The bank: {'made': how, 'halves': {'reviser': [...], 'judge': [...]}}. `people` are one-to-one chats (name, source, thread)."""
    pool = {'reviser': [], 'judge': []}
    for p in people:
        for x in exchanges(con, zones, p, since, before, name): pool[half(x['source'], x['thread'], x['day'])].append(x)
    halves = {h: pick(pool[h], per_half, f'{seed}-{h}') for h in pool}
    return dict(made=dict(before=before, since=since, people=len(people), per_half=per_half, seed=seed, shares=dict(SHARES), pool={h: len(v) for h, v in pool.items()}), halves=halves)


def text(items):
    """A half as the block a prompt gets: each exchange's lines, a blank line between exchanges."""
    return '\n\n'.join('\n'.join(x['lines']) for x in items)
