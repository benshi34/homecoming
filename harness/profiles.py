"""A short written profile of the user's relationship with the person (or group) in one chat, for the agent's system prompt.

The agent looks things up but rarely asks how he and this person are with each other: in readings of Sol's lookups it sought
a fact in 88 of 127 trajectories and how he usually responds in 2, and a search of the chat itself mostly returns the
messages already on screen. A profile puts that in front of it: who they are to him, how they talk, how he usually answers
them, what is going on lately. It is written by a model from the chat's own messages before a cutoff, so a profile made for
moments after the cutoff holds nothing from them.

    python3 harness/profiles.py --items <moments.jsonl> --keep <ids.txt> --cutoff 2026-07-01 --out <profiles.jsonl>
        [--min-messages 50] [--recent 400] [--older 200] [--model gpt-6.1-sol] [--effort medium] [--limit N]

One line a chat that has more than --min-messages messages before the cutoff: {source, thread, name, cutoff, messages,
shown, profile, tokens}. Rerunning skips chats already in the file. --per-year (in place of --cutoff) writes one profile a
chat and year, cut at that chat's first moment of the year, for moments spread over years (RL prompts); load_all and pick
give a moment the latest profile cut on or before its day. sql_agent.py --profiles <file> puts a chat's profile
just before the last line of its system prompt; --profile-of other gives each chat another chat's profile with the names
exchanged, the control for "any more text about him helps".
"""
import argparse, bisect, json, os, re, sqlite3, sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent

PROMPT = """You are given messages from one of {name}'s chats, all from before {cutoff}. Write a short profile of this relationship for {name} to glance at before he replies in this chat. Use only what the messages show; if they don't show something, leave it out. Do not quote more than a few words. Write to {name} as "you". At most 220 words, under exactly these headings:
Who they are to you: (how you know them, how close, how often you talk)
How you two talk: (tone, humor, habits of speech, how long your texts to them are)
How you usually answer them: (when they invite you, ask for something, tease you, are upset, or push back; say what you tend to do)
What is going on between you lately: (plans, open threads, tensions)
Watch out for: (things you don't do with this person, topics you avoid, promises you've made)"""


def load(path):
    """(source, thread) -> the chat's profile row."""
    return {(r['source'], r['thread']): r for r in map(json.loads, open(path)) if r.get('profile')}


def load_all(paths):
    """(source, thread) -> its profiles, oldest cut first, from one or more files (comma-separated)."""
    out = {}
    for path in paths.split(','):
        for r in map(json.loads, open(path)):
            if r.get('profile'): out.setdefault((r['source'], r['thread']), []).append(r)
    return {k: sorted(v, key=lambda r: r['cutoff']) for k, v in out.items()}


def pick(profiles_by_chat, key, day):
    """The chat's latest profile cut on or before `day` (YYYY-MM-DD, the moment's): written only from messages before then."""
    rows = [r for r in profiles_by_chat.get(key, []) if r['cutoff'] <= day[:10]]
    return rows[-1] if rows else None


def block(row, text=None):
    return f"About you and {row['name']} (from your messages up to {row['cutoff']}):\n{(text or row['profile']).strip()}\n"


def insert(system, about):
    """The system prompt with the profile just before its last line (the line that says what the next turn is)."""
    head, _, last = system.rstrip('\n').rpartition('\n')
    return f'{head}\n{about}{last}\n'


def other(profiles, key):
    """Another chat's profile for this chat, under this chat's name: the next chat in order, so no chat gets its own, with
    that chat's name (whole, and its first word) exchanged for this one's. None when there is no other chat."""
    keys = sorted(profiles)
    if key not in profiles or len(keys) < 2: return None
    theirs = profiles[keys[(keys.index(key) + 1) % len(keys)]]; mine = profiles[key]; text = theirs['profile']
    for a, b in ((theirs['name'], mine['name']), (theirs['name'].split()[0], mine['name'].split()[0])):
        if len(a) > 2: text = re.sub(r'\b' + re.escape(a) + r'\b', b, text)
    return text


BLANK = 'char(9, 10, 11, 12, 13, 32, 160, 8232, 8233)'  # what str.strip() takes off, for SQLite's trim()
_chats = {}  # eligible()'s answers, for as long as the library file is the same


def eligible(con, source, thread):
    """A chat's messages with something in them, oldest first: when each was, its row, and the first name the chat goes by, as
    (which message it's on, the name). Kept: a run asks for the same long chat thousands of times, and only its rows' numbers
    stay in memory, never its text."""
    file = next(f for _, name, f in con.execute('pragma database_list') if name == 'main')
    view = con.execute("select sql from sqlite_temp_master where name = 'records'").fetchone()  # train.py's: the same table without some of its rows
    st = os.stat(file) if file else None
    key = (file, st.st_mtime_ns, st.st_size, view, source, thread) if st else None
    if key in _chats: return _chats[key]
    when, rows, titled, wrote = [], [], None, None
    for row, ts, author, is_me, title in con.execute("select rowid, ts, author, is_me, thread_name from records where kind='message' and source=? and thread=? and ts is not null "
                                                     f"and trim(text, {BLANK}) != '' order by ts, rowid", (source, thread)):
        if titled is None and title: titled = len(rows), title
        if wrote is None and author and str(is_me) not in ('1', 'True'): wrote = len(rows), author
        when.append(ts); rows.append(row)
    out = when, rows, [x for x in (titled, wrote) if x]
    if key: _chats[key] = out
    return out


def lines(con, zones, source, thread, cutoff, recent, older, name):
    """The chat's messages before the cutoff as "[local time] who: text": the last `recent`, and `older` spread evenly over
    what came before them. Returns (how many there are, the lines shown, the chat's name)."""
    import build_sft, index
    when, rows, names = eligible(con, source, thread)
    n = bisect.bisect_left(when, cutoff); before = max(0, n - recent)
    old = [round(i * (before - 1) / (older - 1)) for i in range(older)] if before > older else range(before)
    picked = [rows[i] for i in [*old, *range(before, n)]]
    said_in = {r[0]: r[1:] for r in con.execute(f"select rowid, ts, author, is_me, text, meta from records where rowid in ({','.join(map(str, picked))})")}
    out = []
    for ts, author, is_me, text, meta in (said_in[i] for i in picked):
        t = datetime.fromisoformat(index.canon(ts)).replace(tzinfo=timezone.utc); t = t.astimezone(zones.zone(t))
        said = build_sft.mask(build_sft.clean_text(index.as_of(text, meta, index.canon(cutoff))))[0].replace('\n', ' / ')
        if said: out.append(f"[{t:%Y-%m-%d %H:%M}] {name if str(is_me) in ('1', 'True') else (author or 'Someone')}: {said[:400]}")
    return n, out, next((x for i, x in names if i < n), 'this person')


def main():
    sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent / 'training'))
    argv, sys.argv = sys.argv, ['x']
    import agent as A, build_sft, facts  # noqa: E402
    sys.argv = argv
    p = argparse.ArgumentParser()
    p.add_argument('--items', required=True); p.add_argument('--keep', required=True); p.add_argument('--out', required=True); p.add_argument('--cutoff', help='YYYY-MM-DD: only messages before it'); p.add_argument('--per-year', action='store_true', help='one profile a chat and year, cut at its first moment that year')
    p.add_argument('--chats', default=','.join(f'corpus.nosync/training/sft/2026-10-26/{d}/{f}.jsonl' for d in ('chat-context-36k', 'chat') for f in ('train', 'test', 'val')))
    p.add_argument('--corpus', default='corpus.nosync/corpus.db'); p.add_argument('--tz', default='America/Los_Angeles'); p.add_argument('--name', default='Ben')
    p.add_argument('--min-messages', type=int, default=50); p.add_argument('--recent', type=int, default=400); p.add_argument('--older', type=int, default=200)
    p.add_argument('--model', default='gpt-6.1-sol'); p.add_argument('--effort', default='medium'); p.add_argument('--limit', type=int); p.add_argument('--workers', type=int, default=4)
    a = p.parse_args()
    want = {l.strip() for l in open(a.keep) if l.strip()}
    items = [json.loads(l) for l in open(a.items) if l.strip() and json.loads(l)['id'] in want]
    need = {it['stretch'] for it in items}; stretches = {}
    for f in a.chats.split(','):
        for l in open(f):
            r = json.loads(l)
            if r['id'] in need: stretches[r['id']] = r
    con = sqlite3.connect(f'file:{Path(a.corpus).resolve()}?mode=ro', uri=True)
    days, starts = build_sft.zones_by_day(con); zones = build_sft.Zones(days, a.tz, starts)
    threads = A.chat_threads(con, {s: {'source': r['source'], 'chat': r['chat']} for s, r in stretches.items()})
    if not (a.cutoff or a.per_year) or (a.cutoff and a.per_year): sys.exit('give --cutoff or --per-year')
    day = lambda it: (it.get('now') or it['at'])[:10]
    if a.cutoff:
        early = [it['id'] for it in items if day(it) < a.cutoff]
        if early: sys.exit(f'{len(early)} moments are from before the cutoff {a.cutoff} (their own messages would be in the profile): {early[:5]}')
        chats = sorted({(*threads[it['stretch']], a.cutoff) for it in items if it['stretch'] in threads and threads[it['stretch']][1]})
    else:  # each chat's first moment of each year: a profile cut there covers that year's moments in the chat, and none of them is in it
        first = {}
        for it in items:
            if it['stretch'] not in threads or not threads[it['stretch']][1]: continue
            k = (*threads[it['stretch']], day(it)[:4]); first[k] = min(first.get(k, '9999'), day(it))
        chats = sorted({(src, th, cut) for (src, th, _), cut in first.items()})
    out = Path(a.out); out.parent.mkdir(parents=True, exist_ok=True)
    done = {(r['source'], r['thread'], r['cutoff']) for r in map(json.loads, open(out))} if out.exists() else set()

    def one(key):
        source, thread, cutoff = key
        own = sqlite3.connect(f'file:{Path(a.corpus).resolve()}?mode=ro', uri=True)  # a connection a worker: one shared by the threads fails
        try: n, shown, who = lines(own, zones, source, thread, cutoff, a.recent, a.older, a.name)
        finally: own.close()
        if n <= a.min_messages: return {'source': source, 'thread': thread, 'name': who, 'cutoff': cutoff, 'messages': n, 'shown': 0, 'profile': '', 'tokens': 0}
        user = f"Chat: {who} ({source}); {n:,} messages from {shown[0][1:11]} to {shown[-1][1:11]}; {len(shown):,} shown below.\n\n" + '\n'.join(shown)
        try: text, tokens = facts.codex_call(PROMPT.format(name=a.name, cutoff=cutoff), user, model=a.model, effort=a.effort, tries=3)
        except RuntimeError as e: print(f'  {source} {thread} {cutoff}: {str(e)[:120]}', flush=True); return None  # left for a rerun
        return {'source': source, 'thread': thread, 'name': who, 'cutoff': cutoff, 'messages': n, 'shown': len(shown), 'profile': text.strip(), 'tokens': tokens}

    todo = [k for k in chats if k not in done][:a.limit]
    with ThreadPoolExecutor(a.workers) as ex, open(out, 'a') as f:
        for r in ex.map(one, todo):
            if r: f.write(json.dumps(r, ensure_ascii=False) + '\n'); f.flush()
    rows = [json.loads(l) for l in open(out)]; made = [r for r in rows if r['profile']]
    print(f"{len(chats)} chats in these moments; {len(made)} profiles in {out} ({sum(1 for r in rows if not r['profile'])} chats have {a.min_messages} messages or fewer before their cutoff); "
          f"{sum(r['tokens'] for r in made):,} tokens, {sum(len(r['profile'].split()) for r in made) // max(1, len(made))} words a profile")


if __name__ == '__main__':
    main()
