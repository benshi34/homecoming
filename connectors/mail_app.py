"""Apple Mail: every account added to Mail on this Mac (Gmail, Exchange and Outlook.com, iCloud, school and work IMAP),
read where Mail keeps it, so no mailbox has to be exported by hand."""

import hashlib
import json
import re
import sqlite3

import common
from common import ID_AT_START, LIB, NORM, RAW, Writer, connect, from_unix, snapshot_sqlite, write_atomic
from email_parse import SENT_FOLDERS, SKIP_FOLDERS, message_key, record
from identity import ME

AVENUE = ("Local: ~/Library/Mail/V*/<account>/<mailbox>.mbox/**/Messages/*.emlx (first line = byte count, then the "
          "RFC 822 message, then a plist; .partial.emlx when Mail hasn't downloaded the attachments). Needs Full Disk "
          "Access, plus the account added in System Settings > Internet Accounts with Mail on and Mail left open to "
          "download messages. Accounts are named from ~/Library/Accounts. Sent mailboxes are read first, so a message "
          "in Sent and in All Mail counts as sent. The same message in a mailbox export is kept once in the index "
          "(build_index.py). A message file unchanged since the last run, which Mail hasn't marked read, flagged or sorted "
          "since, isn't read again (corpus/raw/mail/read.json): its record is carried over, in its place among the rest.")

# What a message file held when it was last read: its size and time, the email's id, and what Mail said of it (read,
# flagged, its category). Kept until the reader or the user's addresses (which decide what's theirs) change.
READ = RAW / "mail" / "read.json"
# 5: one record shape with every route (email_parse.record): category "personal", category_by, route. 6: what was cut is
# recorded (left_out)
READER = "6"


def mail_roots():
    """Mail's data folders, the newest last (V10 on macOS 14 and later)."""
    root = LIB / "Mail"
    return sorted(root.glob("V[0-9]*"), key=lambda p: int(re.sub(r"\D", "", p.name) or 0)) if root.exists() else []


def mail_root():
    """Mail's newest data folder: the one that's read."""
    found = mail_roots()
    return found[-1] if found else None


def how_many():
    """How many messages Mail has here, from its index as it is, without looking for each one's file (0: not known)."""
    db = (mail_root() or LIB / "Mail") / "MailData/Envelope Index"
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)
        try:
            return con.execute("select count(*) from messages").fetchone()[0]
        finally:
            con.close()
    except sqlite3.Error:
        return 0


def account_names():
    """Mail's account folder (a UUID) -> the account's address or name, from Internet Accounts (a Mail account's own
    row can be a child of the one holding the address)."""
    db = LIB / "Accounts/Accounts4.sqlite"
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)
        try:
            rows = con.execute("select Z_PK, ZIDENTIFIER, coalesce(ZUSERNAME, ZACCOUNTDESCRIPTION), ZPARENTACCOUNT from ZACCOUNT").fetchall()
        finally:
            con.close()
    except sqlite3.Error:
        return {}
    by_pk = {pk: name for pk, _, name, _ in rows}
    return {ident: name or by_pk.get(parent) for _, ident, name, parent in rows if ident and (name or by_pk.get(parent))}


def mailbox_of(path, account_dir):
    """"Inbox", "[Gmail]/Sent Mail": the .mbox folders between the account and the message."""
    parts = path.relative_to(account_dir).parts
    return "/".join(p[:-5] for p in parts if p.endswith(".mbox")) or None


def order(item):
    """Sent first (a message there is the user's own), then everything else, junk and trash last."""
    base = (item[2] or "").rsplit("/", 1)[-1].lower()
    return (0 if base in SENT_FOLDERS else 2 if base in SKIP_FOLDERS else 1, str(item[0]))


# Mail's own sorting of a message (message_global_data.model_category): Primary (called personal, as Gmail calls it),
# then the ones it sorts as automatic. 0 is Primary for certain (on one Mac: 81% read, no no-reply senders); the order
# of the other three is Mail's tabs' (unconfirmed which is which, but all three are mail sent by machines).
CATEGORIES = {0: "personal", 1: "transactions", 2: "updates", 3: "promotions"}
_SORTED = {}


def sorted_by_mail():
    """Message-ID -> Mail's category, for every message Mail on this Mac holds, whatever account it's in: what mail
    synced or exported from a service that doesn't sort it (Outlook.com, iCloud) is given. Empty without Mail (or
    without Full Disk Access). Read once a run, from Mail's database as it is (read-only; Mail can stay open)."""
    if "map" not in _SORTED:
        _SORTED["map"] = {}
        root = mail_root()
        db = root / "MailData/Envelope Index" if root else None
        if db and db.exists():
            try:
                con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=5)
                try:
                    cols = {r[1] for r in con.execute("pragma table_info(message_global_data)")}
                    if {"model_category", "message_id_header"} <= cols:
                        _SORTED["map"] = {message_key(h): CATEGORIES[c] for h, c in con.execute(
                            "select message_id_header, model_category from message_global_data where message_id_header is not null")
                            if c in CATEGORIES and message_key(h)}
                finally:
                    con.close()
            except sqlite3.Error:
                pass
    return _SORTED["map"]


def envelope(root, unread=None):
    """Message row id (an .emlx file's name) -> whether it was read, flagged, when last viewed, and Mail's category.
    unread: a list that gets why, when Mail's index is there and can't be read."""
    db = root / "MailData/Envelope Index"
    if not db.exists():
        return {}
    try:
        con = connect(snapshot_sqlite(db, "mail/envelope.sqlite"))
        cols = {r[1] for r in con.execute("pragma table_info(message_global_data)")}
        cat = "g.model_category" if "model_category" in cols else "null"
        rows = con.execute(f"""select m.ROWID id, m.read, m.flagged, m.date_last_viewed viewed, {cat} category
                               from messages m left join message_global_data g on g.ROWID = m.global_message_id""").fetchall()
    except sqlite3.Error as e:
        if unread is not None:
            unread.append(type(e).__name__)
        return {}
    return {r["id"]: {"read": bool(r["read"]), "flagged": bool(r["flagged"]) or None, "viewed": from_unix(r["viewed"]),
                      "category": CATEGORIES.get(r["category"])} for r in rows}


class LastRun:
    """The last run's records in mail.jsonl, found by id where each line starts: only the ones carried over are read."""

    def __init__(self, path):
        self.at = {}
        try:
            self.f = open(path, "rb")
        except OSError:
            self.f = None
            return
        pos = 0
        for line in self.f:
            m = ID_AT_START.match(line)
            if m:
                self.at[json.loads(m.group(1))] = pos
            pos += len(line)

    def get(self, rid):
        if self.f is None or rid not in self.at:
            return None
        self.f.seek(self.at[rid])
        try:
            rec = json.loads(self.f.readline())
        except ValueError:
            return None
        return rec if isinstance(rec, dict) and rec.get("id") == rid else None

    def close(self):
        if self.f:
            self.f.close()


def read_from(rec, account, mailbox, names):
    """Whether a record was read from the copy of its message in this account's folder and mailbox, not from another copy
    (by the mailbox alone when no account's name could be read)."""
    meta = rec.get("meta") or {}
    return meta.get("folder") == mailbox and (not names or meta.get("account") == (names.get(account) or account))


def main():
    root = mail_root()
    unread = []
    state = envelope(root, unread) if root else {}
    names = account_names()
    found = []
    if root:
        for account in sorted(p for p in root.iterdir() if p.is_dir() and p.name != "MailData"):
            for path in account.glob("**/Messages/*.emlx"):
                found.append((path, account.name, mailbox_of(path, account)))
    found.sort(key=order)
    key = hashlib.sha1(json.dumps([READER, sorted(ME["emails_l"])]).encode()).hexdigest()[:12]
    try:
        cache = json.loads(READ.read_text())
        before = cache["files"] if cache.get("key") == key and (NORM / "mail.jsonl").exists() else {}
    except (OSError, ValueError, KeyError, TypeError):
        before = {}
    last = LastRun(NORM / "mail.jsonl")
    files = {}
    try:
        with Writer("mail", AVENUE) as w:
            for older in mail_roots()[:-1]:  # an earlier macOS's copy of Mail's folder, left behind: only the newest is read
                w.left_out("older_mail_folder_not_read", older)
            for why in unread:  # every message is kept, without whether it was read or flagged, or Mail's category
                w.left_out("could_not_be_read", root / "MailData/Envelope Index", cut=True, detail=f"read, flagged and category: {why}")
            for i, (path, account, mailbox) in enumerate(found):
                if i % 500 == 0:
                    common.progress(i, len(found))
                rel = str(path.relative_to(root))
                try:
                    st = path.stat()
                except OSError as e:
                    w.left_out("could_not_be_read", rel, detail=type(e).__name__)
                    continue
                # As Mail has it: read or not, flagged, last viewed, and its own category (123.emlx is message row 123).
                # Part of what the file is: a message read since is read again, though its file didn't change.
                row = path.name.split(".", 1)[0]
                seen = state.get(int(row)) if row.isdigit() else None
                now = [st.st_size, st.st_mtime_ns, None, hashlib.sha1(json.dumps(seen, sort_keys=True).encode()).hexdigest()[:8]]
                was = before.get(rel)
                copy_in = f"{names.get(account) or account}/{mailbox or ''}"  # where a copy that isn't kept was: the account and mailbox
                old = last.get(was[2]) if isinstance(was, list) and len(was) == 4 and [*was[:2], was[3]] == [*now[:2], now[3]] else None
                # The last run kept another copy of it, since deleted or moved: this one is read, for its own account and folder.
                if old is not None and not w.has(old["id"]) and not read_from(old, account, mailbox, names):
                    old = None
                if old is not None:
                    # Unchanged: its record carries over, here, in the same order as one read again (Sent first), so
                    # the copy in Sent stays the one kept.
                    files[rel] = was
                    if not w.has(old["id"]):
                        w.add(**old)
                        w.still_left_out(old["id"])  # whatever was cut from it when it was read still is
                    else:
                        w.left_out("same_as_another", copy_in, tally=True, bytes=st.st_size)
                    continue
                cuts = []  # what reading it cuts from it: recorded once it's known the mail is kept
                seen = seen or {}
                try:
                    data = path.read_bytes()
                    n, _, rest = data.partition(b"\n")
                    rec = record(rest[:int(n)] if n.strip().isdigit() else rest, route="mail_app", account=names.get(account) or account,
                                 folder=mailbox, read=seen.get("read"), flagged=seen.get("flagged"), category=seen.get("category"),
                                 extra={"viewed": seen.get("viewed")}, left_out=lambda *a, **k: cuts.append((a, k)))
                except (OSError, ValueError) as e:
                    w.left_out("could_not_be_read", rel, detail=type(e).__name__, bytes=st.st_size)
                    continue
                now[2] = rec["id"]
                files[rel] = now
                if w.has(rec["id"]):  # a copy of one already kept (in Sent and in All Mail; in two accounts)
                    w.left_out("same_as_another", copy_in, tally=True, bytes=st.st_size)
                    continue
                for a, k in cuts:
                    w.left_out(*a, **k)
                w.add(kind="email", **rec)
            w.notes["read_again"] = len(files) - sum(1 for r, v in files.items() if before.get(r) == v)
    finally:
        last.close()
    write_atomic(READ, json.dumps({"key": key, "files": files}))


if __name__ == "__main__":
    main()
