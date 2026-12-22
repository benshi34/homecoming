"""Where synced mail is kept on this Mac: one SQLite file per account (corpus/raw/mail_sync/<account>/store.sqlite),
each message as the service sent it, so a change to how mail is read never means downloading it again.

A message is kept without its attachments' contents (their names and sizes stay; records only ever name them), unless
taking them out would change what the message reads as: then it's kept whole. A message the service no longer has
stays, marked gone."""

import email
import email.policy
import json
import sqlite3
import zlib

from email_parse import EMPTIED, parse, unrecorded

LEFT_OUT = EMPTIED  # on a part whose contents were taken out: how many bytes it held (parse counts them as cut)
SMALL = 2048  # a part this small is kept as it is


def slim(raw):
    """A message without its attachments' contents: every part that isn't the text of the mail (it has a file name, or
    isn't text) and is bigger than SMALL is emptied, its headers kept. Only if the slimmed message reads exactly as the
    whole one does (parse(): its id, text, people, attachment names); otherwise the whole one."""
    try:
        msg = email.message_from_bytes(raw, policy=email.policy.compat32)
        cut = False
        for part in msg.walk():
            if part.is_multipart() or (part.get_content_maintype() == "text" and not part.get_filename()):
                continue
            payload = part.get_payload()
            if not isinstance(payload, str) or len(payload) <= SMALL:
                continue
            part.set_payload("")
            part[LEFT_OUT] = f"{len(payload)} bytes"
            cut = True
        if not cut:
            return raw
        out = msg.as_bytes()
        return out if len(out) < len(raw) and parse(out, record=unrecorded) == parse(raw, record=unrecorded) else raw
    except Exception:  # noqa: BLE001 - a message Python can't take apart is kept whole
        return raw


class Store:
    """An account's messages, each under the key its route knows it by (Gmail's message id, Graph's, an IMAP folder
    and UID), with what the route knows about it (facts: folder, labels, read...), and the account's place in its sync
    (state: Gmail's history id, a folder's last UID). Nothing is saved until commit()."""

    def __init__(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.con = sqlite3.connect(path)
        self.con.executescript("""
            create table if not exists messages (key text primary key, mid text, facts text not null, raw blob not null,
                                                 gone int not null default 0, rec_key text, rec text);
            create table if not exists state (k text primary key, v text not null);
            create index if not exists messages_mid on messages (mid);""")

    # -- messages
    def keys(self):
        return {k for (k,) in self.con.execute("select key from messages")}

    def has(self, key):
        return self.con.execute("select 1 from messages where key = ?", (key,)).fetchone() is not None

    def put(self, key, raw, facts, mid=None):
        """A message as it came, and what its route knows about it. One already here is replaced. mid: its Message-ID
        as parse() reads it, when the caller has read it already."""
        raw = slim(raw)
        if mid is None:
            try:
                mid = parse(raw, record=unrecorded)["id"]
            except Exception:  # noqa: BLE001 - kept all the same; counted unreadable when records are written
                mid = None
        self.con.execute("insert or replace into messages (key, mid, facts, raw, gone) values (?, ?, ?, ?, 0)",
                         (key, mid, json.dumps(facts, sort_keys=True), zlib.compress(raw, 6)))

    def facts(self, key):
        row = self.con.execute("select facts from messages where key = ?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def set_facts(self, key, facts):
        """What's known about a message already here (read since, moved, relabeled); it's here again if it was gone."""
        self.con.execute("update messages set facts = ?, gone = 0 where key = ?", (json.dumps(facts, sort_keys=True), key))

    def mark_gone(self, keys):
        self.con.executemany("update messages set gone = 1 where key = ?", [(k,) for k in keys])

    def has_message(self, mid):
        return bool(mid) and self.con.execute("select 1 from messages where mid = ?", (mid,)).fetchone() is not None

    def key_of(self, mid):
        """A key the message with this Message-ID is kept under (one kept from the service before an export's), or None."""
        row = self.con.execute("select key from messages where mid = ? order by key like 'export:%' limit 1", (mid,)).fetchone() if mid else None
        return row[0] if row else None

    def drop_export_copies(self):
        """An export's copy of a message the service has sent too: only the service's is kept (it knows more)."""
        n = self.con.execute("""delete from messages where key like 'export:%' and mid in
                                (select mid from messages where key not like 'export:%' and mid is not null)""").rowcount
        return n

    def rows(self):
        """(key, mid, facts, gone, rec_key) of every message, without its text."""
        return [(k, m, json.loads(f), bool(g), rk) for k, m, f, g, rk in self.con.execute("select key, mid, facts, gone, rec_key from messages")]

    def raw(self, key):
        row = self.con.execute("select raw from messages where key = ?", (key,)).fetchone()
        return zlib.decompress(row[0]) if row else None

    # -- the record a message was last read as, kept until what it's read from changes (rec_key)
    def record(self, key):
        row = self.con.execute("select rec from messages where key = ?", (key,)).fetchone()
        return json.loads(row[0]) if row and row[0] else None

    def set_record(self, key, rec_key, rec):
        self.con.execute("update messages set rec_key = ?, rec = ? where key = ?", (rec_key, json.dumps(rec, ensure_ascii=False, default=str), key))

    # -- the sync's place
    def get(self, k, default=None):
        row = self.con.execute("select v from state where k = ?", (k,)).fetchone()
        return json.loads(row[0]) if row else default

    def set(self, k, v):
        self.con.execute("insert or replace into state (k, v) values (?, ?)", (k, json.dumps(v)))

    def commit(self):
        self.con.commit()

    def close(self):
        self.con.commit()
        self.con.close()
