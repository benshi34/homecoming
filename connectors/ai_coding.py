"""Coding-assistant transcripts: Claude Code (CLI + desktop), OpenAI Codex, Cursor and VS Code chat.

Keeps the user's prompts, the assistant's visible replies, and tool calls the user rejected
(with their stated reason), which are direct preference signals. Thinking blocks and tool
I/O are dropped."""

import json
import os
import sqlite3
from pathlib import Path

from common import HOME, LIB, Writer, from_unix, snapshot_sqlite

AVENUE = ("Local JSONL. Claude Code: ~/.claude/projects/<cwd-slug>/<session>.jsonl (CLI and the desktop "
          "app's Code tab share this). Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl, thread names in "
          "~/.codex/session_index.jsonl; a forked session's file (forked_from_id) begins with a copy of its parent's "
          "conversation, kept once, from the parent's own file. Cursor: ~/Library/Application Support/Cursor/User/globalStorage/state.vscdb, "
          "table cursorDiskKV: composerData:<id> (conversation order in fullConversationHeadersOnly, or the whole "
          "conversation in older versions) and bubbleId:<composer>:<bubble> (type 1 = you, 2 = the assistant). "
          "VS Code chat (Copilot and others): User/workspaceStorage/*/chatSessions/*.json, or *.jsonl change logs "
          "(kind 0 = the session, 1 = set, 2 = append, 3 = delete at path k). Cursor and VS Code follow the formats "
          "documented by cursor-history and cursor-chat-bulk-export; neither had a conversation on this Mac to verify.")

REJECTED = "The user doesn't want to proceed with this tool use"
AGENT_FOLDER = "homecoming-agent-"  # export_agent.ts's working folders; Claude Code names a project after its folder
NOISE_PREFIXES = ("<command-", "<local-command", "<task-notification", "<system-reminder", "Caveat: The messages",
                  "[Request interrupted", "<environment_context", "<user_instructions", "# AGENTS.md",
                  "<permissions instructions", "<turn_aborted")


def _lines(f):
    """The records of a JSONL transcript: a line not (yet) whole, as the last one of a session being written, or one that
    isn't a record, is passed over."""
    try:
        text = f.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    out = []
    for line in text.splitlines():
        if line.strip():
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if isinstance(r, dict):
                out.append(r)
    return out


def _text(content):
    if isinstance(content, str):
        return content
    return "\n".join(b.get("text", "") for b in content or [] if b.get("type") in ("text", "input_text", "output_text"))


def _slim(r):
    """A Claude Code message with only what claude_code() reads: its text, tool calls' names, and rejected calls."""
    msg = r.get("message") or {}
    content = msg.get("content")
    if isinstance(content, list):
        keep = []
        for b in content:
            if not isinstance(b, dict):
                continue
            t = b.get("type")
            if t in ("text", "input_text", "output_text"):
                keep.append({"type": t, "text": b.get("text", "")})
            elif t == "tool_use":
                keep.append({"type": t, "id": b.get("id"), "name": b.get("name")})
            elif t == "tool_result" and REJECTED in json.dumps(b.get("content")):
                keep.append(b)
        content = keep
    return {**{k: r.get(k) for k in ("type", "uuid", "sessionId", "timestamp", "cwd", "gitBranch")},
            "message": {"model": msg.get("model"), "content": content}}


def claude_code(w):
    for f in sorted((HOME / ".claude/projects").glob("*/*.jsonl")):
        # Do It for Me's own sessions (Homecoming's agent, run in a homecoming-agent-* folder): the app's prompts, not yours.
        if AGENT_FOLDER in f.parent.name:
            w.notes["homecoming_agent_sessions"] = w.notes.get("homecoming_agent_sessions", 0) + 1
            continue
        # Read a line at a time and keep only what's used: a transcript can be several GB, nearly all of it tool
        # output, and holding one whole took tens of GB.
        lines, title = [], None
        for r in _records(f):
            if r.get("type") == "custom-title":
                title = r.get("customTitle") or r.get("title") or title
            elif r.get("type") in ("user", "assistant") and not r.get("isMeta") and not r.get("isSidechain"):
                lines.append(_slim(r))
        tool_names = {}
        for r in lines:
            if r.get("type") not in ("user", "assistant") or r.get("isMeta") or r.get("isSidechain"):
                continue
            if not r.get("uuid") or w.has(r.get("uuid")):
                continue  # resumed sessions repeat earlier messages
            msg = r.get("message") or {}
            content = msg.get("content")
            base = dict(ts=r.get("timestamp"), thread=r.get("sessionId") or f.stem, thread_name=title,
                        meta={"cwd": r.get("cwd"), "tool": "claude-code", "branch": r.get("gitBranch")})
            if r["type"] == "assistant":
                for b in content if isinstance(content, list) else []:
                    if b.get("type") == "tool_use":
                        tool_names[b.get("id")] = b.get("name")
                text = _text(content)
                if text.strip():
                    w.add(id=r["uuid"], kind="ai_turn", author="claude-code", is_me=False, text=text,
                          **{**base, "meta": {**base["meta"], "model": msg.get("model")}})
                continue
            if isinstance(content, list):
                for b in content:
                    if b.get("type") == "tool_result" and REJECTED in json.dumps(b.get("content")):
                        detail = _text(b["content"]) if isinstance(b["content"], list) else str(b["content"])
                        reason = detail.split("the user said:", 1)[1].strip() if "the user said:" in detail else ""
                        tool = tool_names.get(b.get("tool_use_id"), "tool")
                        rid = f"{r['uuid']}:{b.get('tool_use_id')}"
                        if w.has(rid):
                            continue  # a forked or resumed session repeats the turn in another transcript
                        w.add(id=rid, kind="ai_turn", author="me", is_me=True,
                              text=f"[rejected {tool} call] {reason}".strip(),
                              **{**base, "meta": {**base["meta"], "decision": "rejected_tool", "tool_name": tool}})
            text = _text(content)
            if text.strip() and not text.lstrip().startswith(NOISE_PREFIXES):
                w.add(id=r["uuid"], kind="ai_turn", author="me", is_me=True, text=text, **base)


def _codex_head(f):
    """A rollout file's session (the first session_meta: a fork's file has its parent's after it), the session it was
    forked from, when it started, and where it ran. Read only as far as that line, not the whole file."""
    try:
        with open(f, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if isinstance(r, dict) and r.get("type") == "session_meta":
                    p = r.get("payload") if isinstance(r.get("payload"), dict) else {}
                    return p.get("id") or f.stem, p.get("cwd"), p.get("forked_from_id"), r.get("timestamp")
    except OSError:
        pass
    return f.stem, None, None, None


def _records(f):
    """A JSONL file's records one line at a time, never the whole file in memory (a rollout can be most of a GB, nearly
    all of it tool output). A line not (yet) whole, or not a record, is passed over."""
    try:
        with open(f, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if line.strip():
                    try:
                        r = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(r, dict):
                        yield r
    except OSError:
        return


def _codex_msgs(f):
    """A rollout file's messages in order, as (role, text, timestamp)."""
    msgs = []
    for r in _records(f):
        p = r.get("payload") if isinstance(r.get("payload"), dict) else {}
        if r.get("type") != "response_item" or p.get("type") != "message" or p.get("role") not in ("user", "assistant"):
            continue
        text = _text(p.get("content"))
        if text.strip() and not text.lstrip().startswith(NOISE_PREFIXES):
            msgs.append((p["role"], text, r.get("timestamp")))
    return msgs


def _copied(msgs, earlier, until=None):
    """How many of msgs' first messages are a copy of earlier ones (a fork's of its parent's conversation, a resumed
    session's of its own): each turns up next in earlier, by role and text. The copy can leave some out. Only what
    was said before until counts, so the session's own first message isn't taken for one its parent said later."""
    earlier = [m for m in earlier if not (until and m[2] and m[2] > until)]
    j = k = 0
    while k < len(msgs):
        j = next((i for i in range(j, len(earlier)) if earlier[i][:2] == msgs[k][:2]), None)
        if j is None:
            break
        j, k = j + 1, k + 1
    return k


def codex(w):
    names = {}
    root = Path(os.environ["CODEX_HOME"]) if os.environ.get("CODEX_HOME") else HOME / ".codex"
    idx = root / "session_index.jsonl"
    for d in _lines(idx):
        if d.get("id"):
            names[d["id"]] = d.get("thread_name")
    # Archived threads move to archived_sessions (flat, same files): read with the rest. CODEX_HOME moves it all.
    found = [*(root / "sessions").rglob("rollout-*.jsonl"), *(root / "archived_sessions").glob("rollout-*.jsonl")]
    files = [(f, *_codex_head(f)) for f in sorted(found, key=lambda f: f.name)]
    # A forked session's file starts with a copy of its parent's conversation, read already from the parent's own
    # file: those are skipped, and its own messages are numbered from 1. Parents are read first. A session in more
    # than one file (resumed) goes on from what's been read. The n-th message of a session is codex:<session>:<n>.
    # A file's messages are read when its turn comes, and a session's are kept only while a file still to come needs
    # them (its own next file, or a fork of it), so a big Codex history is never all in memory at once.
    sessions = {sid for _, sid, *_ in files}
    needed = {}  # session -> files still to come that need what it said: its own, and forks of it
    for _, sid, _, forked, _ in files:
        needed[sid] = needed.get(sid, 0) + 1
        if forked and forked != sid:
            needed[forked] = needed.get(forked, 0) + 1
    said = {}  # session -> its messages read so far, (role, text, timestamp)
    started = set()  # sessions with a file read already (said may have let go of them)
    done = set()

    def used(s):
        needed[s] -= 1
        if needed[s] <= 0:
            said.pop(s, None)

    while len(done) < len(files):
        ready = [x for x in files if x[0] not in done and (not x[3] or x[3] not in sessions or x[3] in started or x[3] == x[1])]
        for f, sid, cwd, forked, start in ready or [x for x in files if x[0] not in done]:
            done.add(f)
            started.add(sid)
            msgs = _codex_msgs(f)
            skip = _copied(msgs, said.get(forked, []), start) if forked and forked != sid else 0
            mine = said.setdefault(sid, [])
            rest = msgs[skip:]
            for role, text, ts in rest[_copied(rest, mine, start):]:
                mine.append((role, text, ts))
                me = role == "user"
                w.add(id=f"codex:{sid}:{len(mine)}", kind="ai_turn", ts=ts, author="me" if me else "codex",
                      is_me=me, thread=sid, thread_name=names.get(sid), text=text, meta={"cwd": cwd, "tool": "codex"})
            used(sid)
            if forked and forked != sid and forked in needed:
                used(forked)


CURSOR_DB = LIB / "Application Support/Cursor/User/globalStorage/state.vscdb"
VSCODE_FAMILY = {"vscode": "Code", "vscode-insiders": "Code - Insiders", "vscodium": "VSCodium", "cursor": "Cursor",
                 "windsurf": "Windsurf"}


def _ms(v):
    if isinstance(v, (int, float)):
        return from_unix(v, "ms" if v > 1e11 else "s")
    return v if isinstance(v, str) else None


def cursor(w):
    if not CURSOR_DB.exists():
        return
    try:
        con = sqlite3.connect(snapshot_sqlite(CURSOR_DB, "ai_coding/cursor-state.vscdb"))
        rows = dict(con.execute("select key, value from cursorDiskKV where key like 'composerData:%' or key like 'bubbleId:%'"))
    except sqlite3.Error:
        return
    for key, raw in rows.items():
        if not key.startswith("composerData:") or not raw:
            continue
        try:
            c = json.loads(raw)
        except ValueError:
            continue
        cid = c.get("composerId") or key.split(":", 1)[1]
        name, created = c.get("name"), _ms(c.get("createdAt"))
        bubbles = c.get("conversation") or []  # older versions keep the whole conversation here
        if not bubbles:
            for h in c.get("fullConversationHeadersOnly") or []:
                raw_b = rows.get(f"bubbleId:{cid}:{h.get('bubbleId')}")
                try:
                    bubbles.append(json.loads(raw_b) if raw_b else None)
                except ValueError:
                    bubbles.append(None)
        for n, b in enumerate(bubbles):
            if not isinstance(b, dict) or b.get("type") not in (1, 2) or not (b.get("text") or "").strip():
                continue
            me = b["type"] == 1
            w.add(id=f"cursor:{cid}:{b.get('bubbleId') or n}", kind="ai_turn", ts=_ms(b.get("createdAt")) or created,
                  author="me" if me else "cursor", is_me=me, thread=f"cursor:{cid}", thread_name=name, text=b["text"],
                  meta={"tool": "cursor", "model": (c.get("modelConfig") or {}).get("modelName")})


def _replay(lines):
    """A VS Code chat .jsonl change log -> the session it describes."""
    state = None
    for op in lines:
        kind, path, v = op.get("kind"), op.get("k") or [], op.get("v")
        if kind == 0:
            state = v
            continue
        if state is None or not path:
            continue
        parent = state
        for k in path[:-1]:
            parent = parent[k] if isinstance(parent, list) else parent.setdefault(k, {})
        last = path[-1]
        if kind == 1:
            parent[last] = v
        elif kind == 2:
            arr = parent[last] if isinstance(parent, list) else parent.setdefault(last, [])
            if isinstance(op.get("i"), int):
                del arr[op["i"]:]
            arr.extend(v or [])
        elif kind == 3:
            if isinstance(parent, list):
                del parent[last]
            else:
                parent.pop(last, None)
    return state or {}


def _response_text(parts):
    out = []
    for p in parts or []:
        if isinstance(p, dict):
            v = p.get("value")
            if isinstance(v, str):
                out.append(v)
            elif isinstance(p.get("content"), dict) and isinstance(p["content"].get("value"), str):
                out.append(p["content"]["value"])
    return "".join(out)


def vscode_chat(w):
    for tool, folder in VSCODE_FAMILY.items():
        user = LIB / "Application Support" / folder / "User"
        for f in sorted([*user.glob("workspaceStorage/*/chatSessions/*.json*"), *user.glob("globalStorage/emptyWindowChatSessions/*.json*")]):
            try:
                text = f.read_text(errors="replace")
                s = _replay([json.loads(l) for l in text.splitlines() if l.strip()]) if f.suffix == ".jsonl" else json.loads(text)
            except (ValueError, OSError, KeyError, IndexError, TypeError):
                continue
            sid = s.get("sessionId") or f.stem
            title = s.get("customTitle")
            for n, r in enumerate(s.get("requests") or []):
                ts = _ms(r.get("timestamp")) or _ms(s.get("creationDate"))
                rid = r.get("requestId") or str(n)
                ask = ((r.get("message") or {}).get("text") or "").strip()
                if ask:
                    w.add(id=f"{tool}:{sid}:{rid}:q", kind="ai_turn", ts=ts, author="me", is_me=True, thread=f"{tool}:{sid}",
                          thread_name=title, text=ask, meta={"tool": tool, "responder": s.get("responderUsername")})
                answer = _response_text(r.get("response")).strip()
                if answer:
                    w.add(id=f"{tool}:{sid}:{rid}:a", kind="ai_turn", ts=ts, author=s.get("responderUsername") or tool,
                          is_me=False, thread=f"{tool}:{sid}", thread_name=title, text=answer,
                          meta={"tool": tool, "responder": s.get("responderUsername")})


def agent_session(rec):
    """A record from one of Do It for Me's own sessions (an earlier run kept it before they were left out)."""
    meta = rec.get("meta") or {}
    return meta.get("tool") == "claude-code" and AGENT_FOLDER in str(meta.get("cwd") or "")


def main():
    with Writer("ai_coding", AVENUE, forget=agent_session) as w:
        claude_code(w)
        codex(w)
        cursor(w)
        vscode_chat(w)


if __name__ == "__main__":
    main()
