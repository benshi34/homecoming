#!/usr/bin/env python3
"""The teacher T3, the one the warm start learns from since v5ar (2026-12-01; screened in
experiments/2026-12-01/style/CONTENT_DESIGN.md, the same text as that experiment's confirm/t3patch.py). T3 is the study
setup (Sol + SQL on Mac-and-iPhone sources, then the rewrite) with two changes:
  T1  the drafter's prompt (sqlview.system) gets REAL: the chat's real messages before the reply's time, as revise.reference
      shows them to the rewrite (latest 200 + 100 spread earlier). The person is the chat's most frequent other author
      before the cut, the name REAL's own lines use. A reply in no one person's chat gets no REAL.
  T2  the rewrite (revise.prompt) may change what a text does (drop a joke, a question back, a laugh tag), and must not
      repeat moves or tags he has used in his last few texts more often than REAL shows he does.
The student trained on T3's rows gets the same REAL at reply time (Text Yourself's yourself.py has T1's wording).

Two ways in:
  sim_eval.py run with a configuration that has "t3": true (harness/teachers.json) applies it itself
  python3 harness/t3.py <script.py> <its arguments…>    runs any harness script with T3 applied (sql_agent.py, revise_drafts.py)
"""
import runpy, sqlite3, sys, threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPLIT = "Your library is everything"  # REAL goes just before this line of sqlview.system
T1 = """Below, REAL: your real messages with {person} from before this conversation, oldest first, each with its date and time. This is how you really text them: what you bring up and what you let pass, how often you joke, ask back, react in a word or two, or use a laugh tag or emoji, and how warm you are. Decide what to say the way you would with them, not the way a friendly assistant would. You can still look things up.
{real}

"""
KEEP_OLD = """- Keep what DRAFT decides, and its answer to anything {person} asked: every fact, name, date, place and plan that the answer needs stays as DRAFT has it.
- Add nothing that DRAFT does not say: no new fact, plan, question or promise.
- You may drop the parts {name} would not bother to type."""
KEEP_T2 = """- Keep what DRAFT decides, and its answer to anything {person} asked: every fact, name, date, place and plan stays.
- You may change what the text does when REAL shows {name} would do something else here: drop or change a joke, a question back, encouragement or well-wishing, a laugh tag or emoji; make it blunter, flatter, shorter, or just a reaction.
- Look at {name}'s own earlier texts in NOW: do not repeat a move, laugh tag or emoji he has used in his last few texts more often than REAL shows he does.
- Add no new fact, plan or promise."""
# T2 for anyone (the app's Train Your Own, desktop/py/you_model.py): the research runs keep KEEP_T2 as they had it.
KEEP_T2_ANYONE = KEEP_T2.replace("do not repeat a move, laugh tag or emoji he has used in his last few texts more often than REAL shows he does.",
                                 "do not repeat a move, laugh tag or emoji from {name}'s last few texts more often than REAL shows {name} does.")
stats = {'t1': 0, 't1_none': 0, 't2': 0}; _lock = threading.Lock()


def corpus_of(home=None):
    """The library: <home>/corpus.nosync/corpus.db, home being the main checkout (a worktree's own corpus.nosync is absent)."""
    if home: return Path(home) / 'corpus.nosync/corpus.db'
    main = ROOT.parents[2] if ROOT.parent.name == 'worktrees' else ROOT
    return main / 'corpus.nosync/corpus.db'


def with_real(system, person, n, shown):
    """T1: a drafter's prompt with REAL in it, `shown` of the chat's `n` messages (revise.reference's); unchanged with none."""
    if not shown: return system
    real = f"REAL ({len(shown):,} of {n:,} messages, {shown[0][1:11]} to {shown[-1][1:11]}):\n" + '\n'.join(shown)
    assert SPLIT in system, 'sqlview.system changed: T1 has nowhere to go'
    return system.replace(SPLIT, T1.format(person=person, real=real) + SPLIT, 1)


def apply(corpus=None):
    """Patch sqlview.system (T1) and revise.prompt (T2) in this process. Applying twice, or after the experiment's t3patch, does nothing."""
    sys.path.insert(0, str(ROOT / 'harness')) if str(ROOT / 'harness') not in sys.path else None
    import revise, sqlview
    if getattr(sqlview, '_t3', False): return
    assert KEEP_OLD in revise.PROMPT, 'revise.PROMPT changed: T2 no longer applies to it'
    corpus = corpus or corpus_of()
    prompt_t2 = revise.PROMPT.replace(KEEP_OLD, KEEP_T2); orig_sys, orig_ref = sqlview.system, revise.reference

    def system(name, at, zones, src, thread, *k, **kw):
        s = orig_sys(name, at, zones, src, thread, *k, **kw)
        if not (src and thread): return s
        con = sqlite3.connect(f'file:{corpus}?mode=ro', uri=True)
        try:
            n, shown = orig_ref(con, zones, src, thread, at, name=name)
            who = con.execute("select author from records where kind='message' and source=? and thread=? and ts < ? and not (is_me = '1' or lower(is_me) = 'true') and coalesce(author,'') != '' "
                              "group by author order by count(*) desc limit 1", (src, thread, at)).fetchone()
        finally: con.close()
        if not shown:
            with _lock: stats['t1_none'] += 1
            return s
        with _lock: stats['t1'] += 1
        return with_real(s, who[0] if who else 'them', n, shown)

    def prompt(person, n, shown, transcript, draft, recent=200, older=100, name='Ben'):
        with _lock: stats['t2'] += 1
        sysm = prompt_t2.format(name=name, person=person, older=min(older, max(0, n - recent)), recent=min(recent, n))
        return sysm, (f"REAL ({len(shown):,} of {n:,} messages, {shown[0][1:11]} to {shown[-1][1:11]}):\n" + '\n'.join(shown) + f"\n\nNOW:\n{transcript}\n\nDRAFT:\n{draft}")

    sqlview.system, revise.prompt, sqlview._t3 = system, prompt, True


def main():
    if len(sys.argv) < 2: raise SystemExit(__doc__)
    import atexit
    script = sys.argv[1]; sys.path.insert(0, str(Path(script).resolve().parent)); sys.argv = sys.argv[1:]
    apply(); atexit.register(lambda: print('T3 used:', stats, flush=True))
    runpy.run_path(script, run_name='__main__')


if __name__ == '__main__':
    main()
