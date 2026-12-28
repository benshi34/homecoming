"""iMessage / SMS / RCS from the Messages app database: the Mac's chat.db, plus the iPhone's sms.db when
connectors/iphone_backup.py has extracted it from a local backup (same schema). The phone usually holds far
more history than the Mac ever downloaded from iCloud; a message present in both is kept once (by guid), saying what the
copy edited or unsent last says (a backup has it as it was the day it was made). A database
without who is in each chat, or without chats at all, is read all the same (the joins are LEFT, as iLEAPP's sms
module makes them); one that can't be read is noted (notes.unreadable), and the other copy is read. The Mac's copy of
each message both have is set aside (Writer.set_aside), for when the iPhone turns out not to be yours.

A message the database has lost the chat of (no chat_message_join row: 3,016 of 452k on the phone read in 2026-10, most of
them real conversation) is given the one chat it can have been in (adopt_orphans; meta.chat_recovered says how), or the
Mac's copy of it is kept when that one knows its chat; the rest stay without a chat."""

import plistlib
import re
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path

from common import (CORPUS, LIB, RAW, Writer, columns, connect, from_apple, has_phones, left_out, mac_copies, phone,
                    select, snapshot_sqlite, tables)
from contacts import Resolver

AVENUE = ("Local SQLite: ~/Library/Messages/chat.db (synced from iPhone via iCloud Messages), plus "
          "HomeDomain/Library/SMS/sms.db from an iPhone backup (connectors/iphone_backup.py). Needs Full Disk Access. Newer macOS stores many bodies only in message.attributedBody "
          "(NSAttributedString typedstream); decoded by reading the NSString payload.")

TAPBACKS = {2000: "loved", 2001: "liked", 2002: "disliked", 2003: "laughed at",
            2004: "emphasized", 2005: "questioned", 2006: "reacted to", 2007: "stickered",
            1000: "stickered"}  # 1000: a sticker placed on a message (iOS 10-16); 3000-3007 take a tapback back
# Send with effect, by the end of its id (com.apple.MobileSMS.expressivesend.impact, com.apple.messages.effect.CKLasersEffect).
EFFECTS = {"impact": "slam", "loud": "loud", "gentle": "gentle", "invisibleink": "invisible ink", "CKConfettiEffect": "confetti",
           "CKEchoEffect": "echo", "CKFireworksEffect": "fireworks", "CKLasersEffect": "lasers", "CKHappyBirthdayEffect": "balloons",
           "CKHeartEffect": "love", "CKSpotlightEffect": "spotlight", "CKShootingStarEffect": "celebration", "CKSparklesEffect": "celebration"}
# Messages' filtering of a conversation (chat.is_filtered): from someone not in your contacts, or junk.
FILTERED = {1: "unknown sender", 2: "junk"}
# U+FFFC stands where an attachment goes in a body. iOS has also written its mangled form, U+FFFD, beside it (2,300 bodies
# on the phone read in 2026-10) or alone as an iMessage app's bubble (2,000 more): none of them is a word of the message.
PLACEHOLDER = re.compile("\ufffd?\ufffc\ufffd?")
# iMessage apps whose bubbles carry no text (message.balloon_bundle_id ends in the app's bundle id).
APPS = {"com.gamerdelights.gamepigeon.ext": "GamePigeon", "com.apple.findmy.FindMyMessagesApp": "Find My",
        "com.apple.PassbookUIService.PeerPaymentMessagesExtension": "Apple Cash", "com.apple.Handwriting.HandwritingProvider": "handwritten",
        "com.apple.DigitalTouchBalloonProvider": "Digital Touch", "com.apple.mobileslideshow.PhotosMessagesApp": "Photos",
        "com.apple.messages.URLBalloonProvider": "link", "com.apple.Stickers.UserGenerated.MessagesExtension": "sticker",
        "com.apple.family.InviteMessageBubbleExtension": "Family Sharing invite"}
# An attachment's place in a body carries this attribute; left with no attachment row, the attachment is gone, not the marker wrong.
TRANSFER = b"__kIMFileTransferGUIDAttributeName"
# Orphans (adopt_orphans): this close together they are one session; my own message goes with its session only when
# another orphan is this close to it; a sender's number this short is a carrier's or a service's (notifications).
GAP, NEAR = 3 * 3600, 30 * 60
SHORT_CODE = re.compile(r"^\+?\d{1,6}$")


def decode_attributed_body(blob):
    """Extract the plain string from an NSAttributedString typedstream blob."""
    if not blob:
        return None
    i = blob.find(b"NSString")
    if i < 0:
        return None
    j = blob.find(b"+", i, i + 20)
    if j < 0:
        return None
    p = j + 1
    if p >= len(blob):  # cut off where its length would be
        return None
    n = blob[p]
    if n == 0x81:
        n, p = int.from_bytes(blob[p + 1:p + 3], "little"), p + 3
    elif n == 0x82:
        n, p = int.from_bytes(blob[p + 1:p + 5], "little"), p + 5
    else:
        p += 1
    return blob[p:p + n].decode("utf-8", "replace")


def body(text):
    """A message's words: its attachment markers (U+FFFC, and the U+FFFD iOS has written beside or instead of one) taken out,
    and nothing when nothing else is left."""
    text = PLACEHOLDER.sub("", text or "")
    return "" if set(text.strip()) <= {"\ufffd"} else text.strip()


def app_name(bundle):
    """The iMessage app a bubble is from, by its balloon_bundle_id (com.apple.messages.MSMessageExtensionBalloonPlugin:<team>:<bundle>,
    or one of Apple's own): a known one's name, else the end of its bundle id."""
    if not bundle:
        return None
    b = bundle.rsplit(":", 1)[-1]
    if b in APPS:
        return APPS[b]
    b = re.sub(r"(\.ext|MessagesExtension|MessagesApp|Extension|Provider)$", "", b).rstrip(".")
    return b.rsplit(".", 1)[-1] or None


def summary_info(blob):
    """message.message_summary_info (macOS 13 on): a binary plist of what became of each part of a message. "ec": part ->
    its versions as it was edited, oldest first ({"d": Apple seconds, "t": that version's attributedBody}); "rp": the
    parts unsent. An unsend leaves text and attributedBody empty; macOS 15 on, date_retracted stays 0 and date_edited
    has its time (as imessage-exporter and imessage-unsent read it)."""
    if not blob:
        return {}
    try:
        info = plistlib.loads(blob)
    except Exception:  # a plist this reader doesn't know
        return {}
    return info if isinstance(info, dict) else {}


def versions(info):
    """Each edited part's versions, oldest first, as (Apple time, text): the last is what it says now. A part since
    unsent isn't one."""
    ec, rp = info.get("ec"), info.get("rp")
    gone = {str(x) for x in rp} if isinstance(rp, list) else set()
    out = []
    for part in sorted(ec, key=lambda k: int(k) if str(k).isdigit() else 0) if isinstance(ec, dict) else []:
        events = ec[part] if isinstance(ec[part], list) and str(part) not in gone else []
        said = [(e.get("d"), decode_attributed_body(e["t"]) if isinstance(e.get("t"), bytes) else None) for e in events if isinstance(e, dict)]
        said = [(d if isinstance(d, (int, float)) else None, body(t)) for d, t in said if t]
        out.append([(d, t) for d, t in said if t])
    return [v for v in out if v]


def reacted_to(guid):
    """The message a tapback is on, by its guid (which is its record's id): associated_message_guid is "p:<part>/<guid>"
    for a part of it, "bp:<guid>" for the whole bubble."""
    if not guid:
        return None
    if guid.startswith("p:") and "/" in guid:
        return guid.split("/", 1)[1]
    return guid[3:] if guid.startswith("bp:") else guid


def attachment_file(path, copy):
    """Where an attachment's bytes are (relative to the repo, like imports.save_media), if this copy of the database has them: the phone's
    are in the backup mirror (only ~1k of 30k; the rest were offloaded to iCloud), the Mac's in ~/Library/Messages."""
    if not path:
        return None
    if copy == "iphone" and "Library/SMS/" in path:  # ~/Library/SMS/..., or /var/mobile/Library/SMS/... in older ones
        f = phone("MediaDomain", path[path.index("Library/SMS/"):])
        return str(f.relative_to(CORPUS)) if f.exists() else None
    if copy == "mac":
        f = Path(path).expanduser()
        return str(f) if f.exists() else None


def system_event(r, handles, names):
    """Text for a message row that is a chat event rather than a message (item_type != 0). Codes as observed in
    sms.db; the ones not pinned down keep their raw numbers in the text."""
    who = "I" if r["is_from_me"] else names.label(handles.get(r["handle_id"], "someone"))
    other = names.label(handles.get(r["other_handle"], "someone")) if r["other_handle"] else "someone"
    t, g = r["item_type"], r["group_action_type"] or 0
    if t == 1:
        return f"{who} {'removed' if g == 1 else 'added'} {other} {'from' if g == 1 else 'to'} the group"
    if t == 2:
        return f"{who} renamed the group to \"{r['group_title']}\"" if r["group_title"] else f"{who} removed the group name"
    if t == 3:
        return f"{who} left the conversation" if g == 0 else f"{who} changed the group photo (event 3/{g})"
    if t == 4:
        return f"{who} shared or stopped sharing location"
    if t == 5:
        return f"{who} kept an audio message"
    if t == 6:
        return f"FaceTime or SharePlay event by {who}"
    return f"chat event {t}/{g} by {who}"


def effect(style):
    if not style:
        return None
    end = style.rsplit(".", 1)[-1]
    return EFFECTS.get(end, end)


def messages(con, names, copy):
    """Yield one record (as Writer.add kwargs) per message in an open Messages database."""
    have = tables(con)
    none = "select 1 where 0"
    handles = {r["ROWID"]: r["id"] for r in con.execute("select ROWID, id from handle" if "handle" in have else none)}
    members = {}
    for r in con.execute("select chat_id, handle_id from chat_handle_join" if "chat_handle_join" in have else none):
        members.setdefault(r["chat_id"], set()).add(r["handle_id"])
    chats = {}
    want = ("ROWID", "guid", "style", "display_name", "chat_identifier", "is_filtered", "service_name")
    for r in con.execute(select(con, "chat", want) if "chat" in have else none):
        hs = members.get(r["ROWID"], set())
        people = sorted(names.label(handles.get(h, "?")) for h in hs)
        chats[r["ROWID"]] = {
            "guid": r["guid"], "group": r["style"] == 43, "people": people,
            "name": r["display_name"] or ", ".join(people) or (names.label(r["chat_identifier"]) if r["chat_identifier"] else None),
            "filtered": FILTERED.get(r["is_filtered"]),
            "handles": hs, "ids": {handles[h] for h in hs if handles.get(h)}, "service": r["service_name"],
        }
    msg_chat = {}
    for r in con.execute("select message_id, min(chat_id) chat_id from chat_message_join group by message_id"
                         if "chat_message_join" in have else none):
        msg_chat[r["message_id"]] = r["chat_id"]
    adopted = adopt_orphans(con, chats, msg_chat, handles) if chats and "chat_message_join" in have else {}
    attachments = {}
    for r in con.execute("""select j.message_id, a.transfer_name, a.mime_type, a.filename, a.total_bytes
                            from message_attachment_join j join attachment a on a.ROWID = j.attachment_id"""
                         if {"message_attachment_join", "attachment"} <= have else "select 1 where 0"):
        attachments.setdefault(r["message_id"], []).append(
            {"name": r["transfer_name"], "mime": r["mime_type"], "path": r["filename"], "bytes": r["total_bytes"],
             "file": attachment_file(r["filename"], copy)})
    # Every column but these few only if this database has it: older ones (macOS 10.12 and before, an old iPhone's sms.db)
    # lack the body blob, tapbacks, replies and the rest; when it was delivered and read (yours: when they read it, with
    # read receipts on), a custom emoji reaction's emoji, the effect it was sent with, its subject line, its edits.
    cols = columns(con, "message")
    more = ", ".join(c if c in cols else f"null {c}" for c in (
        "attributedBody", "service", "item_type", "associated_message_type", "associated_message_guid", "thread_originator_guid",
        "is_audio_message", "balloon_bundle_id", "date_edited", "date_retracted", "message_summary_info", "group_action_type",
        "group_title", "other_handle", "date_read", "date_delivered", "associated_message_emoji", "expressive_send_style_id", "subject",
        "cache_has_attachments"))

    for r in con.execute(f"select ROWID, guid, text, handle_id, is_from_me, date, {more} from message order by date"):
        info = summary_info(r["message_summary_info"])
        said = r["text"] or decode_attributed_body(r["attributedBody"])
        if said is None and r["attributedBody"]:  # a body only in the blob, and the blob isn't one this reads
            left_out("could_not_be_read", r["guid"], cut=True, detail="the message's words (attributedBody)", bytes=len(r["attributedBody"]))
        text = body(said)
        atts = attachments.get(r["ROWID"], [])
        home, recovered = msg_chat.get(r["ROWID"]), None
        if home is None and r["ROWID"] in adopted:
            home, recovered = adopted[r["ROWID"]]
        unsent_parts = info.get("rp") if isinstance(info.get("rp"), list) else []
        # Unsent: nothing of it left. What it said, before an edit too, is gone as its sender meant.
        unsent = (from_apple(r["date_retracted"]) or from_apple(r["date_edited"]) or True
                  if not text and not atts and (unsent_parts or r["date_retracted"]) else None)
        edits = [] if unsent else versions(info)
        ec = info.get("ec") if isinstance(info.get("ec"), dict) else {}
        if any(str(p) in {str(x) for x in unsent_parts} for p in ec):  # what an unsent part said before, still in the database
            left_out("unsent_words_not_kept", r["guid"], cut=True, tally=True, detail=f"{copy} copy")
        text = "[unsent message]" if unsent else text or "\n".join(v[-1][1] for v in edits)  # edited: its last version
        if atts:
            text = (text + "\n" if text else "") + "\n".join(
                f"[attachment: {a['name'] or 'file'} ({a['mime'] or '?'})]" for a in atts)
        elif not text and not unsent and not r["item_type"]:  # an app's bubble, or an attachment whose row is gone: never a stray marker
            app = app_name(r["balloon_bundle_id"])
            gone = r["cache_has_attachments"] or TRANSFER in (r["attributedBody"] or b"")
            text = f"[{app} message]" if app else "[attachment]" if gone else ""
        if not text and (r["item_type"] or 0) != 0:
            event = system_event(r, handles, names)
            if not event:
                left_out("chat_event_without_words", r["guid"], detail=f"{copy} copy")
                continue
            chat = chats.get(home, {})
            me = bool(r["is_from_me"])
            yield dict(id=r["guid"], kind="event", ts=from_apple(r["date"]), is_me=me,
                       author="me" if me else names.label(handles.get(r["handle_id"], "?")),
                       thread=chat.get("guid"), thread_name=chat.get("name"), participants=chat.get("people"),
                       text=event, meta={k: v for k, v in {"system": r["item_type"], "group_action": r["group_action_type"],
                                                           "chat_recovered": recovered, "copy": copy}.items() if v is not None})
            continue
        chat = chats.get(home, {})
        me = bool(r["is_from_me"])
        amt = r["associated_message_type"] or 0
        kind = "reaction" if 2000 <= amt < 4000 or amt == 1000 else "message"
        meta = {"service": r["service"], "group": chat.get("group"),
                "reply_to": r["thread_originator_guid"],
                "reaction": TAPBACKS.get(amt) or (f"removed {TAPBACKS.get(amt - 1000, '')}".strip()
                                                  if 3000 <= amt < 4000 else None),
                "reacts_to": reacted_to(r["associated_message_guid"]) if kind == "reaction" else None,
                "audio": bool(r["is_audio_message"]) or None, "app": r["balloon_bundle_id"],
                "edited": None if unsent else from_apple(r["date_edited"]), "unsent": unsent,
                "edits": [{"at": from_apple(d), "text": t} for part in edits for d, t in part[:-1]] or None,
                "unsent_parts": len(unsent_parts) if unsent_parts and not unsent else None,
                "read": from_apple(r["date_read"]), "delivered": from_apple(r["date_delivered"]),
                "emoji": r["associated_message_emoji"] if kind == "reaction" else None,
                "effect": effect(r["expressive_send_style_id"]), "subject": r["subject"] or None,
                "filtered": chat.get("filtered"),
                "attachments": [{k: a[k] for k in ("name", "mime", "path", "bytes")} for a in atts] or None,
                "files": [a["file"] for a in atts if a["file"]] or None,
                "system": r["item_type"] or None, "chat_recovered": recovered, "copy": copy}
        yield dict(id=r["guid"], kind=kind, ts=from_apple(r["date"]),
                   author="me" if me else names.label(handles.get(r["handle_id"], "?")), is_me=me,
                   thread=chat.get("guid"), thread_name=chat.get("name"), participants=chat.get("people"),
                   text=text, meta={k: v for k, v in meta.items() if v is not None})


def adopt_orphans(con, chats, msg_chat, handles):
    """A chat for each message that has none (no chat_message_join row), when one chat is the only one it can have been
    in, as {message ROWID: (chat ROWID, how)}. A short code's messages (SHORT_CODE: notifications, not conversation) stay
    out. A tapback goes where the message it is on is ("reaction"). The rest are read as sessions, orphans less than GAP
    apart. A session with one sender goes to the one 1:1 chat with them when they are in no group, or to their one
    group when there is no 1:1 chat with them ("handle"); a session with several, or that one when neither holds, to
    the smallest chat with all its senders, the session's own service first, then the one with most messages within a
    week of it ("session"); one no chat has all the senders of stays out, however well one sender alone would fit a chat
    of theirs (a group since deleted leaves its members' 1:1 chats behind). My own messages go with their session when
    another orphan is within NEAR of them; alone, nothing says which chat."""
    cols = columns(con, "message")
    more = ", ".join(c if c in cols else f"null {c}" for c in ("associated_message_type", "associated_message_guid", "service"))
    orphans = [dict(r) for r in con.execute(f"""select ROWID, handle_id, is_from_me, date, {more} from message m
                                               where not exists (select 1 from chat_message_join j where j.message_id = m.ROWID)""")]
    orphans = [r for r in orphans if r["is_from_me"] or not SHORT_CODE.match(handles.get(r["handle_id"]) or "")]
    if not orphans:
        return {}
    unit = 1e9 if any(abs(r["date"] or 0) > 1e11 for r in orphans) else 1  # dates in nanoseconds (iOS 11 on) or seconds
    at = lambda r: (r["date"] or 0) / unit
    handle_chats = {}
    for cid, c in chats.items():
        for h in c["handles"]:
            handle_chats.setdefault(h, set()).add(cid)
    # Tapbacks: the chat of the message each is on, looked up by that message's guid.
    on = {}
    for r in orphans:
        amt = r["associated_message_type"] or 0
        if 2000 <= amt < 4000 or amt == 1000:
            target = reacted_to(r["associated_message_guid"])
            if target:
                on.setdefault(target, []).append(r["ROWID"])
    placed = {}
    guids = sorted(on)
    for i in range(0, len(guids), 500):
        chunk = guids[i:i + 500]
        for guid, rowid in con.execute(f"select guid, ROWID from message where guid in ({','.join('?' * len(chunk))})", chunk):
            if rowid in msg_chat:
                for o in on[guid]:
                    placed[o] = (msg_chat[rowid], "reaction")

    def only_chat(handle_id):
        """The one chat a handle's messages can be in on their own: their only 1:1 chat when they are in no group, or
        their only group when there is no 1:1 chat with them."""
        cands = handle_chats.get(handle_id, set())
        one, groups = [c for c in cands if not chats[c]["group"]], [c for c in cands if chats[c]["group"]]
        if len(one) == 1 and not groups:
            return one[0]
        return groups[0] if not one and len(groups) == 1 else None

    def busiest(cands, lo, hi):
        """Of chats alike so far, the one with most messages between lo and hi (a week around the session), then the first made."""
        n = {c: con.execute("select count(*) from chat_message_join j join message m on m.ROWID = j.message_id "
                            "where j.chat_id = ? and m.date between ? and ?", (c, lo * unit, hi * unit)).fetchone()[0] for c in cands}
        return min(cands, key=lambda c: (-n[c], c))

    orphans.sort(key=lambda r: (at(r), r["ROWID"]))
    sessions, session = [], []
    for r in orphans:
        if session and at(r) - at(session[-1]) > GAP:
            sessions.append(session)
            session = []
        session.append(r)
    sessions.append(session)
    for session in sessions:
        others = [r for r in session if not r["is_from_me"]]
        senders = {handles[r["handle_id"]] for r in others if handles.get(r["handle_id"])}
        if not senders:
            continue
        if len(senders) == 1:
            for r in others:
                if r["ROWID"] not in placed and only_chat(r["handle_id"]) is not None:
                    placed[r["ROWID"]] = (only_chat(r["handle_id"]), "handle")
        decided = {placed[r["ROWID"]][0] for r in others if r["ROWID"] in placed}
        if len(decided) == 1 and senders <= chats[next(iter(decided))]["ids"]:
            chat = next(iter(decided))
        else:
            service = Counter(r["service"] for r in others).most_common(1)[0][0]
            cover = sorted((c for c in chats if senders <= chats[c]["ids"]),
                           key=lambda c: (chats[c]["service"] != service, len(chats[c]["ids"]), c))
            if not cover:
                continue
            alike = [c for c in cover if (chats[c]["service"] != service, len(chats[c]["ids"])) ==
                     (chats[cover[0]]["service"] != service, len(chats[cover[0]]["ids"]))]
            chat = alike[0] if len(alike) == 1 else busiest(alike, at(session[0]) - 7 * 86400, at(session[-1]) + 7 * 86400)
        times = [at(r) for r in session]
        for i, r in enumerate(session):
            if r["ROWID"] in placed:
                continue
            if r["is_from_me"] and not any(abs(times[j] - times[i]) <= NEAR for j in (i - 1, i + 1) if 0 <= j < len(times)):
                continue
            placed[r["ROWID"]] = (chat, "session")
    return placed


def mac_records():
    """The Mac's own messages, from its copy as it was last read (raw/)."""
    db = RAW / "imessage/chat.db"
    if not db.exists():
        return
    con = connect(db)
    try:
        if "message" in tables(con):
            yield from messages(con, Resolver(), "mac")
    except sqlite3.DatabaseError as e:
        print(f"[imessage] the Mac's last copy can't be read ({e})")
    finally:
        con.close()


def changed_in(db):
    """The guids of the messages a Messages database has as edited or unsent; none in one that can't be read."""
    if not db.exists():
        return set()
    try:
        with closing(connect(db)) as con:
            when = [c for c in ("date_edited", "date_retracted") if c in columns(con, "message")]
            return {r[0] for r in con.execute(f"select guid from message where {' or '.join(f'{c} > 0' for c in when)}")} if when else set()
    except sqlite3.DatabaseError:
        return set()


def say_as(rec, other):
    """Give a message's record the words of the other copy of it, when that one was edited since or unsent."""
    changed = lambda r: (bool(r["meta"].get("unsent")), r["meta"].get("edited") or "")  # noqa: E731
    if changed(other) <= changed(rec):
        return
    rec["text"] = other["text"]
    for k in ("edited", "edits", "unsent", "unsent_parts"):
        rec["meta"].pop(k, None)
        if k in other["meta"]:
            rec["meta"][k] = other["meta"][k]
    if other["meta"].get("unsent"):  # what was attached is gone with it
        rec["meta"].pop("attachments", None)
        rec["meta"].pop("files", None)


def main():
    names = Resolver()
    with Writer("imessage", AVENUE) as w:
        # Read with the iPhone's before the Mac's were set aside: the Mac's last copy has them, until it's copied again.
        if has_phones(w.path) and not mac_copies("imessage").exists():
            for rec in mac_records():
                w.set_aside(**rec)
        sources = [("iphone", phone("HomeDomain", "Library/SMS/sms.db")), ("mac", snapshot_sqlite(LIB / "Messages/chat.db", "imessage/chat.db"))]
        changed = changed_in(sources[1][1])
        # The phone's messages that had lost their chat (given one by adopt_orphans or not), written last: the Mac's
        # copy of one may know its chat, and a copy that knows beats one that worked it out. And the ones the Mac has as
        # edited or unsent, maybe since the backup.
        held = {}
        chats = Counter()  # how the chat of a message that had lost it was found, and how many never were

        def put(rec, how=None):
            w.add(**rec)
            for a in rec["meta"].get("attachments") or ():  # named in the message; the file itself isn't read
                w.left_out("attachment_named_not_read", "attachment", cut=True, tally=True, bytes=a.get("bytes") or 0,
                           detail=(a.get("mime") or "unknown type").split("/")[0])
            how = how or rec["meta"].get("chat_recovered")
            if how:
                chats[how] += 1
            elif not rec.get("thread"):
                chats["none"] += 1

        for copy, db in sources:  # phone first: it has the most history; the Mac adds anything newer
            if not db.exists():
                continue
            added = 0
            con = connect(db)
            try:
                if "message" not in tables(con):  # made, never written to
                    w.notes.setdefault("empty", []).append(copy)
                    continue
                for rec in messages(con, names, copy):
                    lost = not rec.get("thread") or rec["meta"].get("chat_recovered")
                    if rec["id"] in held:
                        old = held[rec["id"]]
                        if not lost and (not old.get("thread") or old["meta"].get("chat_recovered")):  # the Mac's copy knows the chat the phone's has lost
                            held.pop(rec["id"])
                            say_as(rec, old)
                            put(rec, "mac")
                            w.left_out("same_as_another", "message, iphone copy", tally=True, detail="the Mac's copy knows its chat: that one is kept")
                        else:
                            if copy == "mac":
                                w.set_aside(**rec)
                            say_as(old, rec)
                            w.left_out("same_as_another", f"message, {copy} copy", tally=True, detail="the iPhone's copy is kept")
                        continue
                    if w.has(rec["id"]):
                        if copy == "mac":
                            w.set_aside(**rec)
                        w.left_out("same_as_another", f"message, {copy} copy", tally=True,
                                   detail="the iPhone's copy is kept" if copy == "mac" else "same id twice")
                        continue
                    if copy == "iphone" and (lost or rec["id"] in changed):
                        held[rec["id"]] = rec
                        continue
                    put(rec)
                    added += 1
            except sqlite3.DatabaseError as e:
                print(f"[imessage] the {copy} copy can't be read ({e}); the other is read all the same")
                w.notes.setdefault("unreadable", []).append(copy)
                w.left_out("could_not_be_read", db, detail=f"{copy} copy, from where it broke: {type(e).__name__}")
            finally:
                con.close()
            print(f"[imessage] {added:,} messages from the {copy} copy")
        for rec in held.values():
            put(rec)
        if chats:
            w.notes["without_chat"] = chats.pop("none", 0)
            if chats:
                w.notes["chat_recovered"] = dict(sorted(chats.items()))


if __name__ == "__main__":
    main()
