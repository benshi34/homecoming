"""One decision through the labelled-text API used by api_agent.py and sql_agent.py."""
import re

import sqlview


RATIONALE_PROMPT = """Before each action, explain as fully and clearly as you can why you chose it, based on the information available to you.

In every RATIONALE, including before a lookup, name the person you are responding to. Use the first name alone for every reference to that person. This includes subjects, objects, and possessives: repeat the name, use the name's possessive, or rephrase to avoid a pronoun. When the chat displays a given name and surname, drop the surname even if both are lowercase. In group chats, name the relevant people. If no first name is known, use the nickname or role shown in the chat. Apply this rule only to RATIONALE.

Use this format, with ACTION: on a line of its own:
RATIONALE:
<your explanation>
ACTION:
<the lookup lines, or REPLY: followed by the exact text to send>
The recipient sees only the text after REPLY:."""

RATIONALE_PROMPTS = {
    'standard': RATIONALE_PROMPT,
    'long': RATIONALE_PROMPT + """
Write 4–6 sentences in RATIONALE for every action. Use the available details to explain your choice. The length request applies only to the rationale.""",
    'reply-long': RATIONALE_PROMPT + """
For a lookup, briefly say what you need to find and why.
For a reply, write 4–6 sentences in RATIONALE. Explain the concrete choices in the reply and point to the details in the chat or lookup results that support them. Include a tradeoff, uncertainty, or something you leave out only if it matters to this reply. Keep the reply itself as short or long as the conversation calls for.""",
}


# A hinted teacher (2026-12-07, experiments/2026-12-07/lookup_v2/HINT_PILOT.md): on lookup moments the drafter is told that
# the reply rests on something written elsewhere in his records, and with "where", where the curator thinks it is written.
# The hint goes into the drafter's prompt only: the transcript keeps the plain system prompt the student trains on.
HINT_NUDGE = ("About this moment: Ben's reply here rests on something he knew that this chat doesn't show, and it is written "
              "somewhere in his records (another chat, mail, calendar or notes, from before this moment). Look for it before "
              "you reply. In RATIONALE, give only reasons that come from the chat, REAL or your lookup results, and never "
              "mention this note.")
# nudge2 (2026-12-08): the same push to look, but rationales may not state the hint as fact.
# With the nudge, rationales before a lookup said things like "he already mentioned this elsewhere" (the hint, as fact) or
# guessed the hidden reason; here, until a lookup finds something, the rationale asks a question instead.
HINT_NUDGE2 = ("About this moment: Ben's reply here rests on something he knew that this chat doesn't show, and it is written "
               "somewhere in his records (another chat, mail, calendar or notes, from before this moment). Look for it before "
               "you reply. In each RATIONALE, state as fact only what the chat, REAL or your lookup results show. Until a lookup "
               "has found something, write what you want to find out as a question (\"Did he already have plans that "
               "weekend?\"), never as a fact, and never say or suggest that something is there to be found. Never mention "
               "this note.")
HINTS = ('none', 'nudge', 'nudge2', 'where')


def hint_text(mode, item):
    """The drafter's hint for one moment, or None. "where" needs the curator's where list (lookup moments only)."""
    if mode in (None, 'none'): return None
    if mode == 'nudge': return HINT_NUDGE
    if mode == 'nudge2': return HINT_NUDGE2
    if mode == 'where':
        where = [w.strip() for w in item.get('where') or [] if w and w.strip()]
        if not where: raise ValueError(f"{item.get('id')}: --hint where needs the moment's where list (lookup moments)")
        return HINT_NUDGE + '\nWhere it is most likely written: ' + '; '.join(where) + '.'
    raise ValueError(f'unknown hint mode {mode!r}')

def parse_rationale(text, grammar, can_lookup):
    label, _, body = (text or '').strip().partition(':')
    boundary = re.search(r'(?m)^ACTION:[ \t]*\r?$', body)
    if boundary:
        reason, action = body[:boundary.start()], body[boundary.end():]
    else:
        # Earlier teachers put the rationale on the first line and the action on the next.
        reason, _, action = body.partition('\n')
    reason, action = reason.strip(), action.strip()
    if label != 'RATIONALE' or not reason:
        raise ValueError('Expected a RATIONALE section before the action')
    if action.startswith('REPLY:'):
        reply = action[len('REPLY:'):].strip()
        if not reply:
            raise ValueError('Expected the message after REPLY:')
        return reason, reply, []
    calls = [(tool, arg.strip()) for tool, arg in grammar.findall(action)]
    if not can_lookup or not grammar.match(action) or not 1 <= len(calls) <= 3 or any(not arg for _, arg in calls):
        raise ValueError('Expected an available lookup or REPLY: after the rationale')
    return reason, action, calls


def transcript(msgs, name):
    turns = [('THEM' if m['role'] == 'user' else name.upper()) + ':\n' + m['content']
             for m in msgs if m['role'] != 'system']
    return '\n\n'.join(turns) + f'\n\n{name.upper()}:'


def run(a, msgs, lib, call, observe=None, *, action_rationales=None, rationale_mode='standard', hint=None, by_turn=False):
    """call(system, transcript) -> (text, tokens); with by_turn, call(system, turns), the messages themselves (a model trained on them). Return the reply, eval trace and exchange without the system turn."""
    system = msgs[0]['content']
    now_line = msgs[-1]['content'].split('\n')[-1]
    sql = hasattr(lib, 'sql')
    if sql or lib is None: grammar = sqlview.TOOL
    else:  # the search index's tool: loaded only for it, so the SQL tool runs where the training stack is not installed (the desktop app)
        import agent
        from library import Library
        grammar = agent.TOOL_RE
    trace = []
    for step in range((a.steps if lib is not None else 0) + 1):
        user = transcript(msgs, a.name)
        prompt = system
        can_lookup = lib is not None and step < a.steps
        if action_rationales is not None:
            prompt = system.rstrip() + '\n\n' + RATIONALE_PROMPTS[rationale_mode]
        if hint:  # the drafter's alone: never in msgs, so never in the transcript
            prompt = prompt.rstrip() + '\n\n' + hint
        if action_rationales is not None and not can_lookup:
            prompt += '\nUse REPLY: now. No lookups remain.'
        if observe: observe('prompt', messages=[dict(role='system', content=prompt)] + msgs[1:], rendered=user)
        reason = None
        try:
            text, _ = call(prompt, msgs[1:] if by_turn else user)
            if action_rationales is None:
                text = (text or '').strip()
                calls = [(t, x.strip()) for t, x in grammar.findall(text) if x.strip()][:3] if lib is not None else []
            else:
                reason, text, calls = parse_rationale(text, grammar, can_lookup)
        except Exception as e:
            if observe: raise  # the app reports a failed call immediately; eval keeps its error trace
            trace.append({'step': step, 'error': f'{type(e).__name__}: {str(e)[:120]}'})
            text, calls = '', []
        if not calls or step == a.steps:
            reply = grammar.sub('', text).strip() if calls else text
            if reason:
                action_rationales.append({'rationale': reason, 'action': 'reply', 'text': reply})
            else:
                reply = re.sub(r'^\s*' + re.escape(a.name) + r':\s*', '', reply, flags=re.I)
            return reply, trace, msgs[1:] + [{'role': 'assistant', 'content': reply}]
        lookup = '\n'.join(f'{t}: {x}' for t, x in calls)
        if reason:
            action_rationales.append({'rationale': reason, 'action': 'lookup', 'text': lookup})
        results = []
        for tool, arg in calls:
            if sql:
                n = len(lib.calls)
                result = lib.sql(arg) if tool == 'SQL' else lib.find(arg)
                trace.append({'step': step, **lib.calls[n], 'chars': len(result)})
            else:
                if tool == 'SEARCH':
                    hits = lib.search(arg, k=a.k)
                    result = Library.render_hits(hits, arg, lib.calls[-1]['matched'] if lib.calls else 0)
                else:
                    hit = lib.read(arg.lstrip('#')); hits = [hit] if hit else []
                    result = f"~ #{arg.lstrip('#')} [{(hit['ts'] or '')[:10]}] {hit['line']}" if hit else f'~ #{arg.lstrip("#")}: no such record'
                trace.append({'step': step, 'tool': tool, 'arg': arg, 'returned': [h['id'] for h in hits]})
            results.append(result)
            if observe: observe('lookup', tool=tool, arg=arg, result=result)
        msgs = msgs + [{'role': 'assistant', 'content': lookup},
                       {'role': 'user', 'content': '\n'.join(results) + '\n' + now_line}]
