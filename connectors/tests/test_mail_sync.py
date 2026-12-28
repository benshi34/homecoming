"""Mail synced from each service (mail_sync.py), on invented mailboxes only: one record shape for every route, the
store, the Keychain (a stand-in for macOS's `security`, never the real one), Gmail's API, Microsoft Graph and IMAP
against fakes of each, and a synced account's export going into its store.

Nothing here goes online or signs in: the fakes answer as the services' documentation says they do. What only a real
sign-in can check is listed in PARSERS.md ("Mail sync").

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import base64
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest.mock import patch

CONNECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CONNECTORS))
import common  # noqa: E402

# identity.py loads at import time; point it at invented data before importing the readers.
with tempfile.TemporaryDirectory() as _tmp, patch.object(common, "CORPUS", Path(_tmp)):
    (Path(_tmp) / "identity.json").write_text('{"names":["Ada"],"emails":["ada@example.test"],"usernames":[],"phones":[]}')
    import identity  # noqa: E402
    import email_parse  # noqa: E402
    import mail_auth  # noqa: E402
    import mail_gmail  # noqa: E402
    import mail_graph  # noqa: E402
    import mail_http  # noqa: E402
    import mail_imap  # noqa: E402
    import mail_store  # noqa: E402

ME = {"names_l": {"ada"}, "emails_l": {"ada@example.test"}, "usernames_l": set()}


def message(mid, frm="Grace <grace@example.test>", to="Ada <ada@example.test>", subject="Hello", headers="", body="Hi there.",
            attach=False):
    head = (f"From: {frm}\nTo: {to}\nMessage-ID: <{mid}@example.test>\nSubject: {subject}\n"
            f"Date: Mon, 01 Jan 2024 00:00:00 +0000\n{headers}MIME-Version: 1.0\n")
    if not attach:
        return (head + f"Content-Type: text/plain; charset=utf-8\n\n{body}\n").encode()
    blob = base64.encodebytes(bytes(range(256)) * 40).decode()  # 10 KB of made-up bytes
    return (head + 'Content-Type: multipart/mixed; boundary="b"\n\n--b\nContent-Type: text/plain; charset=utf-8\n\n'
            f'{body}\n--b\nContent-Type: application/pdf\nContent-Disposition: attachment; filename="plan.pdf"\n'
            f"Content-Transfer-Encoding: base64\n\n{blob}--b--\n").encode()


class Isolated(unittest.TestCase):
    def setUp(self):
        p = patch.object(identity, "ME", ME)
        p.start()
        self.addCleanup(p.stop)
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.tmp = Path(t.name)

    def store(self):
        s = mail_store.Store(self.tmp / "store.sqlite")
        self.addCleanup(s.close)
        return s


# ---------------------------------------------------------------- one record shape
class RecordShape(Isolated):
    def test_gmail_labels_give_its_category_tier_and_sent(self):
        raw = message("trip", frm="Air <noreply@air.test>")
        r = email_parse.record(raw, route="gmail_api", account="ada@example.test", provider="gmail",
                               labels=["Inbox", "Category Updates", "Category Travel", "Receipts, old"], read=False, thread="123")
        m = r["meta"]
        self.assertEqual((m["category"], m["category_by"], m["route"], m["provider"], m["read"]), ("travel", "gmail", "gmail_api", "gmail", False))
        self.assertEqual(m["labels"], 'Inbox,Category Updates,Category Travel,"Receipts, old"')
        self.assertEqual(r["thread"], "123")
        self.assertNotIn("tier", m)
        spam = email_parse.record(raw, route="gmail_api", labels=["Spam", "Category Promotions"])
        self.assertEqual((spam["meta"]["tier"], spam["meta"]["category"]), ("spam", "promotions"))
        sent = email_parse.record(message("mine", frm="Someone <old@example.test>"), route="gmail_api", labels=["Sent"])
        self.assertEqual((sent["is_me"], sent["author"]), (True, "me"))

    def test_an_exports_own_labels_are_read_when_its_route_gives_none(self):
        raw = message("old", headers="X-Gmail-Labels: Archived,Category Promotions\nX-GM-THRID: 1788\n")
        r = email_parse.record(raw, route="export", provider="gmail")
        self.assertEqual((r["meta"]["category"], r["meta"]["category_by"], r["thread"]), ("promotions", "gmail", "1788"))

    def test_folder_roles_and_apple_mails_category_where_the_service_has_none(self):
        sorted_by_mail = {"deal@example.test": "promotions"}
        r = email_parse.record(message("deal"), route="graph", folder="Inbox", focused=False, flagged=False, sorted_by_mail=sorted_by_mail)
        m = r["meta"]
        self.assertEqual((m["category"], m["category_by"], m["focused"], m["folder"]), ("promotions", "apple_mail", False, "Inbox"))
        self.assertNotIn("flagged", m, "not flagged is left out, as every route leaves it")
        # The folder's role, whatever it's called in the account's language.
        self.assertTrue(email_parse.record(message("a", frm="X <x@example.test>"), route="graph", folder="Gesendet", role="sent")["is_me"])
        self.assertEqual(email_parse.record(message("b"), route="imap", folder="Bulk", role="junk")["meta"]["tier"], "spam")
        self.assertEqual(email_parse.record(message("c"), route="imap", folder="Papierkorb", role="trash")["meta"]["tier"], "deleted")
        self.assertEqual(email_parse.record(message("d"), route="graph", folder="Junk Email")["meta"]["tier"], "spam")
        # Gone from the service since: kept, as deleted mail is.
        self.assertEqual(email_parse.record(message("e"), route="imap", folder="Inbox", gone=True)["meta"]["tier"], "deleted")

    def test_every_route_gives_the_same_fields(self):
        raw = message("same", attach=True)
        routes = [email_parse.record(raw, route=r, account="ada@example.test", folder="Inbox", read=True)
                  for r in ("gmail_api", "graph", "imap", "mail_app", "export")]
        for r in routes:
            self.assertEqual({k: v for k, v in r.items() if k != "meta"}, {k: v for k, v in routes[0].items() if k != "meta"})
            self.assertEqual(set(r["meta"]) - {"route"}, set(routes[0]["meta"]) - {"route"})
            self.assertEqual(r["meta"]["attachments"], ["plan.pdf"])


# ---------------------------------------------------------------- the store
class StoreTests(Isolated):
    def test_attachments_contents_are_left_out_and_the_message_reads_the_same(self):
        raw = message("big", attach=True)
        slim = mail_store.slim(raw)
        self.assertLess(len(slim), len(raw) / 2)
        self.assertIn(b"X-Homecoming-Left-Out", slim)
        self.assertEqual(email_parse.parse(slim), email_parse.parse(raw))
        plain = message("small")
        self.assertIs(mail_store.slim(plain), plain)

    def test_keys_ids_export_copies_and_records(self):
        s = self.store()
        s.put("export:<a@example.test>", message("a"), {"route": "export"})
        s.put("g1", message("a"), {"labels": ["Inbox"]})
        s.put("g2", message("b"), {})
        self.assertEqual(s.key_of("<a@example.test>"), "g1", "the service's copy first")
        self.assertEqual(s.drop_export_copies(), 1)
        self.assertEqual(s.keys(), {"g1", "g2"})
        s.mark_gone(["g2"])
        self.assertEqual({k: g for k, _, _, g, _ in s.rows()}, {"g1": False, "g2": True})
        s.set_record("g1", "k1", {"id": "<a@example.test>"})
        self.assertEqual(s.record("g1"), {"id": "<a@example.test>"})
        s.set_facts("g2", {"read": True})
        self.assertEqual(({k: g for k, _, _, g, _ in s.rows()}["g2"], s.facts("g2")), (False, {"read": True}), "back again")


# ---------------------------------------------------------------- the Keychain, through a stand-in for `security`
FAKE_SECURITY = r'''#!/usr/bin/env python3
"""A stand-in for macOS's security tool: generic passwords in a JSON file. Like the real one in -i mode, a line
longer than 4096 bytes is refused."""
import json, os, shlex, sys
path = os.environ["FAKE_KEYCHAIN"]
items = json.load(open(path)) if os.path.exists(path) else {}
def opts(args):
    out, i = {}, 0
    while i < len(args):
        if args[i] in ("-s", "-a", "-w") and i + 1 < len(args):
            out[args[i]] = args[i + 1]; i += 2
        else:
            i += 1
    return out
def one(args):
    o = opts(args[1:])
    k = o.get("-s", "") + "\x1f" + o.get("-a", "")
    if args[0] == "find-generic-password":
        if k not in items:
            return 44
        print(items[k]); return 0
    if args[0] == "add-generic-password":
        if k in items and "-U" not in args:
            return 45
        items[k] = o["-w"]; return 0
    if args[0] == "delete-generic-password":
        return 0 if items.pop(k, None) is not None else 44
    return 1
if sys.argv[1:2] == ["-i"]:
    code = 0
    for line in sys.stdin:
        if len(line.encode()) > 4096:
            print("security: line too long", file=sys.stderr); code = 1; continue
        code = one(shlex.split(line)) or code
else:
    code = one(sys.argv[1:])
json.dump(items, open(path, "w"))
sys.exit(code)
'''


class KeychainTests(Isolated):
    def setUp(self):
        super().setUp()
        b = self.tmp / "bin"
        b.mkdir()
        (b / "security").write_text(FAKE_SECURITY)
        (b / "security").chmod(0o755)
        self.items = self.tmp / "keychain.json"
        p = patch.dict(os.environ, {"PATH": f"{b}:{os.environ.get('PATH', '/usr/bin:/bin')}", "FAKE_KEYCHAIN": str(self.items)})
        p.start()
        self.addCleanup(p.stop)

    def kept(self):
        return {k.split("\x1f")[1] for k in json.loads(self.items.read_text())}

    def test_a_long_sign_in_is_kept_in_pieces_and_read_back_whole(self):
        secret = {"kind": "microsoft", "client_id": "made-up", "cache": "x" * 9000}
        mail_auth.keychain_set("hotmail", secret)
        self.assertEqual(mail_auth.keychain_get("hotmail"), secret)
        self.assertGreater(len(self.kept()), 2, "in pieces, each line under security's limit")
        mail_auth.keychain_set("hotmail", {"kind": "password", "password": "made-up"})
        self.assertEqual(self.kept(), {"hotmail"}, "the pieces it no longer needs are deleted")
        mail_auth.keychain_delete("hotmail")
        self.assertIsNone(mail_auth.keychain_get("hotmail"))
        self.assertEqual(self.kept(), set())

    def test_nothing_kept_and_a_bad_name(self):
        self.assertIsNone(mail_auth.keychain_get("nobody"))
        with self.assertRaises(mail_auth.SignInError):
            mail_auth.keychain_set('bad" name', {})


# ---------------------------------------------------------------- Gmail's API
class FakeGmail:
    """Gmail's API as documented: labels, profile, messages (listed a page at a time, Spam and Trash with
    includeSpamTrash), messages.get raw or minimal, and history since a history id (404 once too old)."""
    LABELS = [{"id": "INBOX", "type": "system"}, {"id": "SENT", "type": "system"}, {"id": "UNREAD", "type": "system"},
              {"id": "STARRED", "type": "system"}, {"id": "SPAM", "type": "system"}, {"id": "CATEGORY_PROMOTIONS", "type": "system"},
              {"id": "CATEGORY_UPDATES", "type": "system"}, {"id": "Label_7", "type": "user", "name": "Receipts"}]

    def __init__(self):
        self.msgs, self.log, self.hid, self.too_old, self.raw_gets, self.fail_after = {}, [], 100, False, 0, None

    def add(self, i, raw, labels, thread="1a"):
        self.hid += 1
        self.msgs[i] = {"raw": raw, "labels": labels, "thread": thread}
        self.log.append((self.hid, "messagesAdded", i))

    def delete(self, i):
        self.hid += 1
        del self.msgs[i]
        self.log.append((self.hid, "messagesDeleted", i))

    def relabel(self, i, labels):
        self.hid += 1
        self.msgs[i]["labels"] = labels
        self.log.append((self.hid, "labelsAdded", i))

    def json(self, url, params=None, headers=None):
        params = params or {}
        path = url.split("/users/me", 1)[1]
        if path == "/labels":
            return {"labels": self.LABELS}
        if path == "/profile":
            return {"historyId": str(self.hid), "emailAddress": "ada@example.test"}
        if path == "/messages":
            assert params.get("includeSpamTrash") == "true"
            ids, at = sorted(self.msgs), int(params.get("pageToken") or 0)
            page = {"messages": [{"id": i} for i in ids[at:at + 2]]}
            if at + 2 < len(ids):
                page["nextPageToken"] = str(at + 2)
            return page
        if path.startswith("/messages/"):
            i = path.split("/")[2]
            if i not in self.msgs:
                raise mail_http.NotFound(url)
            m = self.msgs[i]
            out = {"id": i, "threadId": m["thread"], "labelIds": m["labels"]}
            if params.get("format") == "raw":
                self.raw_gets += 1
                if self.fail_after is not None and self.raw_gets > self.fail_after:
                    raise mail_http.ServiceError("gmail.googleapis.com kept answering 503")
                out["raw"] = base64.urlsafe_b64encode(m["raw"]).decode().rstrip("=")
            return out
        if path == "/history":
            if self.too_old:
                raise mail_http.NotFound(url)
            since = int(params["startHistoryId"])
            return {"history": [{"id": str(h), kind: [{"message": {"id": i}}]} for h, kind, i in self.log if h > since],
                    "historyId": str(self.hid)}
        raise AssertionError(path)


class GmailTests(Isolated):
    def test_first_sync_then_history_then_listed_again(self):
        g, s = FakeGmail(), self.store()
        g.add("m1", message("one"), ["INBOX", "UNREAD", "CATEGORY_PROMOTIONS", "Label_7"], thread="1a")
        g.add("m2", message("two"), ["INBOX"])
        g.add("m3", message("three", frm="Ada <ada@example.test>"), ["SENT"])
        notes = mail_gmail.sync(s, g, log=lambda *_: None)
        self.assertEqual((s.keys(), notes["came"], g.raw_gets), ({"m1", "m2", "m3"}, 3, 3))
        self.assertEqual(s.facts("m1"), {"labels": ["Category Promotions", "Inbox", "Receipts", "Unread"], "thread": "26",
                                         "read": False, "flagged": False})
        self.assertEqual(s.get("history"), str(g.hid))
        # Since then: one came, one was deleted, one was starred and read.
        g.add("m4", message("four"), ["INBOX", "CATEGORY_UPDATES"])
        g.delete("m2")
        g.relabel("m1", ["INBOX", "STARRED", "CATEGORY_PROMOTIONS"])
        notes = mail_gmail.sync(s, g, log=lambda *_: None)
        self.assertEqual((notes["came"], notes["gone"], g.raw_gets), (1, 1, 4), "only the new one brought down")
        self.assertEqual({k: gone for k, _, _, gone, _ in s.rows()}, {"m1": False, "m2": True, "m3": False, "m4": False})
        self.assertEqual((s.facts("m1")["read"], s.facts("m1")["flagged"]), (True, True))
        # Gmail no longer has history that far back: everything is listed again, nothing already here brought down again.
        g.too_old = True
        g.add("m5", message("five"), ["INBOX"])
        g.relabel("m3", ["SENT", "STARRED"])
        notes = mail_gmail.sync(s, g, log=lambda *_: None)
        self.assertEqual((notes["listed_again"], notes["came"], g.raw_gets), (1, 1, 5))
        self.assertTrue(s.facts("m3")["flagged"], "labels read again for every message")

    def test_a_first_sync_cut_off_carries_on(self):
        g, s = FakeGmail(), self.store()
        for n in range(5):
            g.add(f"m{n}", message(f"n{n}"), ["INBOX"])
        g.fail_after = 3
        with self.assertRaises(mail_http.ServiceError):
            mail_gmail.sync(s, g, log=lambda *_: None, workers=1)
        s.commit()  # what mail_sync.run does when a sync stops: what came is kept
        self.assertIsNone(s.get("history"), "not marked synced")
        g.fail_after, before, asked = None, len(s.keys()), g.raw_gets
        mail_gmail.sync(s, g, log=lambda *_: None, workers=1)
        self.assertEqual((len(s.keys()), g.raw_gets - asked), (5, 5 - before), "only the rest brought down")


# ---------------------------------------------------------------- Microsoft Graph
class FakeGraph:
    """Graph as documented: well-known folder names, folders and child folders, a delta per folder (its deltaLink
    gives what changed since; @removed for a message that left), immutable ids, and each message's MIME at $value."""
    ROOT = "https://graph.microsoft.com/v1.0/me"

    def __init__(self):
        self.folders = {"f-in": ("Inbox", None), "f-ar": ("Archive", None), "f-19": ("2019", "f-ar"), "f-se": ("Sent Items", None),
                        "f-ju": ("Junk Email", None)}
        self.known = {"sentitems": "f-se", "junkemail": "f-ju", "deleteditems": None, "drafts": None, "outbox": None}
        self.msgs, self.log, self.seq, self.expired, self.downloads = {}, [], 0, set(), 0

    def put(self, i, folder, raw=None, **props):
        self.seq += 1
        old = self.msgs.get(i)
        if old and old["folder"] != folder:
            self.log.append((self.seq, old["folder"], i, "removed"))
        self.msgs[i] = {**(old or {}), "folder": folder, **({"raw": raw} if raw else {}), **props}
        self.log.append((self.seq, folder, i, "changed"))

    def delete(self, i):
        self.seq += 1
        self.log.append((self.seq, self.msgs.pop(i)["folder"], i, "removed"))

    def view(self, i):
        m = self.msgs[i]
        return {"id": i, "internetMessageId": f"<{i}@example.test>", "parentFolderId": m["folder"], "isRead": m.get("read", False),
                "flag": {"flagStatus": "flagged" if m.get("flagged") else "notFlagged"},
                "inferenceClassification": m.get("inference", "focused"), "conversationId": "conv-" + i, "categories": m.get("cats", [])}

    def json(self, url, params=None, headers=None):
        assert 'IdType="ImmutableId"' in (headers or {}).get("Prefer", "")
        if url.startswith("https://graph.example.test/delta/"):
            fid, since = url.rsplit("/", 2)[-2:]
            if url in self.expired:
                raise mail_http.Expired(url)
            return self.delta(fid, int(since))
        path = url[len(self.ROOT):]
        if path.endswith("/messages/delta?$select=" + mail_graph.SELECT):
            return self.delta(path.split("/")[2], None)
        if path.startswith("/mailFolders/") and params == {"$select": "id"}:
            fid = self.known.get(path.split("/")[2])
            if not fid:
                raise mail_http.NotFound(url)
            return {"id": fid}
        parent = path.split("/")[2] if "/childFolders" in path else None
        if path.startswith("/mailFolders?") or "/childFolders" in path:
            kids = [f for f, (_, p) in self.folders.items() if p == parent]
            return {"value": [{"id": f, "displayName": self.folders[f][0],
                               "childFolderCount": sum(p == f for _, p in self.folders.values())} for f in kids]}
        raise AssertionError(path)

    def delta(self, fid, since):
        if since is None:
            value = [self.view(i) for i, m in sorted(self.msgs.items()) if m["folder"] == fid]
        else:
            value, done = [], set()
            for seq, f, i, kind in reversed(self.log):
                if seq > since and f == fid and i not in done:
                    done.add(i)
                    value.append({"id": i, "@removed": {"reason": "deleted"}} if kind == "removed" or i not in self.msgs
                                 or self.msgs[i]["folder"] != fid else self.view(i))
        # Two pages: the first with a nextLink, as Graph pages a delta.
        return {"value": value, "@odata.deltaLink": f"https://graph.example.test/delta/{fid}/{self.seq}"}

    def bytes(self, url, params=None, headers=None):
        i = url.split("/messages/")[1].split("/")[0]
        if i not in self.msgs:
            raise mail_http.NotFound(url)
        self.downloads += 1
        return self.msgs[i]["raw"]


class GraphTests(Isolated):
    def test_folders_moves_reads_deletions_and_an_expired_link(self):
        g, s = FakeGraph(), self.store()
        g.put("a", "f-in", message("a"), inference="other", cats=["Blue category"])
        g.put("b", "f-19", message("b"), read=True)
        g.put("c", "f-se", message("c", frm="X <x@example.test>"), read=True)
        g.put("d", "f-ju", message("d"))
        notes = mail_graph.sync(s, g, log=lambda *_: None)
        self.assertEqual((notes["came"], g.downloads, notes["folders"]), (4, 4, 5))
        self.assertEqual(s.facts("a"), {"folder": "Inbox", "read": False, "flagged": False, "focused": False, "thread": "conv-a",
                                        "labels": ["Blue category"]})
        self.assertEqual((s.facts("b")["folder"], s.facts("c")["role"], s.facts("d")["role"]), ("Archive/2019", "sent", "junk"))
        # Since: a is moved to the archive and read, d deleted, e arrives.
        g.put("a", "f-19", read=True)
        g.delete("d")
        g.put("e", "f-in", message("e"), flagged=True)
        notes = mail_graph.sync(s, g, log=lambda *_: None)
        self.assertEqual((notes["came"], g.downloads, notes["gone"]), (1, 5, 1), "a moved, not brought down again")
        self.assertEqual((s.facts("a")["folder"], s.facts("a")["read"]), ("Archive/2019", True))
        self.assertEqual({k: gone for k, _, _, gone, _ in s.rows()}, {"a": False, "b": False, "c": False, "d": True, "e": False})
        # A delta link Graph no longer knows: that folder is listed again; nothing brought down twice.
        g.expired.add(s.get("delta")["f-in"])
        notes = mail_graph.sync(s, g, log=lambda *_: None)
        self.assertEqual((notes["listed_again"], g.downloads), (1, 5))


# ---------------------------------------------------------------- IMAP
class FakeIMAP:
    """An IMAP server as IMAPClient shows it: folders with their flags, UIDs, UIDVALIDITY, and FETCH of flags, a
    header, the whole message (and Gmail's X-GM-LABELS and X-GM-THRID)."""

    def __init__(self, folders):
        self.f, self.bodies, self.readonly = folders, 0, []

    def list_folders(self):
        return [(tuple(f["flags"]), b"/", name) for name, f in self.f.items()]

    def select_folder(self, name, readonly=False):
        self.readonly.append(readonly)
        self.at = name
        return {b"UIDVALIDITY": self.f[name]["validity"], b"EXISTS": len(self.f[name]["msgs"])}

    def search(self, criteria="ALL"):
        return sorted(self.f[self.at]["msgs"])

    def fetch(self, uids, items):
        out = {}
        for u in uids:
            raw, flags, labels, thread = self.f[self.at]["msgs"][u]
            d = {b"SEQ": u, b"FLAGS": tuple(flags)}
            for it in items:
                if it.startswith(b"BODY.PEEK[HEADER"):
                    d[b'BODY[HEADER.FIELDS ("MESSAGE-ID")]'] = raw.split(b"\n\n")[0] + b"\n\n"
                elif it == b"BODY.PEEK[]":
                    d[b"BODY[]"] = raw
                    self.bodies += 1
                elif it == b"X-GM-LABELS":
                    d[it] = tuple(labels)
                elif it == b"X-GM-THRID":
                    d[it] = thread
            out[u] = d
        return out


class ImapTests(Isolated):
    def test_folders_roles_moves_flags_and_renumbering(self):
        server = FakeIMAP({
            "INBOX": {"flags": [b"\\HasNoChildren"], "validity": 7, "msgs": {1: (message("a"), [], [], 0), 2: (message("b"), [b"\\Seen"], [], 0)}},
            "Sent Messages": {"flags": [b"\\Sent"], "validity": 7, "msgs": {1: (message("c", frm="X <x@example.test>"), [b"\\Seen"], [], 0)}},
            "Bulk": {"flags": [b"\\Junk"], "validity": 7, "msgs": {5: (message("d"), [], [], 0)}},
            "Archive": {"flags": [b"\\Noselect", b"\\HasChildren"], "validity": 7, "msgs": {}},
            "Archive/2019": {"flags": [], "validity": 3, "msgs": {}},
        })
        s = self.store()
        notes = mail_imap.sync(s, server, log=lambda *_: None)
        self.assertEqual((notes["came"], server.bodies, notes["folders"]), (4, 4, 4))
        self.assertTrue(all(server.readonly), "every folder opened read-only")
        facts = {json.loads(k)[0]: s.facts(k) for k in s.keys()}
        self.assertEqual(facts["Sent Messages"]["role"], "sent")
        self.assertEqual(facts["Bulk"]["role"], "junk")
        # a moved to Archive/2019 (a new UID there), b flagged; the server renumbers Bulk.
        server.f["Archive/2019"]["msgs"][1] = server.f["INBOX"]["msgs"].pop(1)
        raw, _, _, _ = server.f["INBOX"]["msgs"][2]
        server.f["INBOX"]["msgs"][2] = (raw, [b"\\Seen", b"\\Flagged"], [], 0)
        server.f["Bulk"]["validity"] = 8
        notes = mail_imap.sync(s, server, log=lambda *_: None)
        self.assertEqual((notes["came"], notes["moved_in"], server.bodies), (0, 2, 4), "known by Message-ID: nothing brought down")
        now = {tuple(json.loads(k)[:2]): (s.facts(k), gone) for k, _, _, gone, _ in s.rows()}
        self.assertEqual(now[("Archive/2019", 3)][1], False)
        self.assertEqual((now[("Bulk", 7)][1], now[("Bulk", 8)][1]), (True, False))
        flagged = [f for k, (f, gone) in now.items() if k[0] == "INBOX" and not gone]
        self.assertEqual([f["flagged"] for f in flagged], [True])

    def test_gmail_over_imap_reads_all_mail_with_its_labels(self):
        server = FakeIMAP({
            "INBOX": {"flags": [b"\\HasNoChildren"], "validity": 1, "msgs": {9: (message("x"), [], [b"\\Inbox"], 0)}},
            "[Gmail]/All Mail": {"flags": [b"\\All"], "validity": 1, "msgs": {9: (message("x"), [b"\\Seen"], [b"\\Inbox", b"\\Important", "Receipts"], 1788)}},
            "[Gmail]/Spam": {"flags": [b"\\Junk"], "validity": 1, "msgs": {3: (message("s"), [], [], 1789)}},
        })
        s = self.store()
        mail_imap.sync(s, server, gmail=True, log=lambda *_: None)
        self.assertEqual(server.bodies, 2, "INBOX is a label there: not read twice")
        f = s.facts(json.dumps(["[Gmail]/All Mail", 1, 9]))
        self.assertEqual((f.get("folder"), f["labels"], f["thread"]), (None, ["Important", "Inbox", "Receipts"], "1788"))


# ---------------------------------------------------------------- asking a service (a local stand-in server)
class HttpTests(unittest.TestCase):
    def setUp(self):
        try:
            import requests  # noqa: F401
        except ImportError:
            self.skipTest("requests isn't installed in this Python (mail_sync.py install puts it in the mail virtualenv)")
        import http.server
        import threading
        seen = self.seen = []

        class H(http.server.BaseHTTPRequestHandler):
            calls = {}

            def do_GET(self):
                seen.append(self.headers.get("Authorization"))
                n = H.calls[self.path] = H.calls.get(self.path, 0) + 1
                code, body, extra = {"/slow": (429, "{}", {"Retry-After": "0"}) if n == 1 else (200, '{"ok": 1}', {}),
                                     "/gone": (404, "{}", {}), "/old": (400, '{"error": {"code": "SyncStateNotFound"}}', {}),
                                     "/no": (403, '{"error": "forbidden"}', {})}[self.path]
                self.send_response(code)
                for k, v in extra.items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(body.encode())

            def log_message(self, *a):
                pass
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.http = mail_http.Http(lambda: "made-up-token", tries=3)
        self.addCleanup(lambda: self.http.session().close())

    def test_waits_when_told_and_says_what_went_wrong(self):
        self.assertEqual(self.http.json(self.base + "/slow"), {"ok": 1})
        self.assertEqual(self.seen[0], "Bearer made-up-token")
        with self.assertRaises(mail_http.NotFound):
            self.http.json(self.base + "/gone")
        with self.assertRaises(mail_http.Expired):
            self.http.json(self.base + "/old")
        with self.assertRaises(mail_http.ServiceError) as e:
            self.http.json(self.base + "/no")
        self.assertNotIn("made-up-token", str(e.exception))


# ---------------------------------------------------------------- the whole run, as the command runs it
class RunTests(unittest.TestCase):
    """mail_sync.run and imports.main in a process of their own, on an invented home folder and corpus, with a fake
    fetcher in place of a service."""

    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.home, self.corpus = Path(t.name) / "home", Path(t.name) / "corpus"
        self.corpus.mkdir(parents=True)
        (self.corpus / "identity.json").write_text('{"names":["Ada"],"emails":["ada@example.test"],"usernames":[],"phones":[]}')
        sync = self.corpus / "raw/mail_sync"
        sync.mkdir(parents=True)
        (sync / "accounts.json").write_text(json.dumps([{"name": "hotmail", "route": "graph", "provider": "outlook",
                                                          "address": "ada@outlook.test"}]))
        # Mail on this Mac, which sorted one of the messages.
        env = self.home / "Library/Mail/V10/MailData/Envelope Index"
        env.parent.mkdir(parents=True)
        con = sqlite3.connect(env)
        con.executescript("""create table message_global_data (ROWID integer primary key, model_category int, message_id_header text);
            insert into message_global_data values (1, 3, '<deal@example.test>'), (2, 0, '<old@example.test>');""")
        con.commit()
        con.close()

    def run_py(self, code):
        env = {**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus), "PATH": "/usr/bin:/bin"}
        r = subprocess.run([sys.executable, "-c", textwrap.dedent(code)], cwd=CONNECTORS, env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr[-3000:] + r.stdout[-2000:])
        return r.stdout

    FAKE = textwrap.dedent('''
        import mail_sync
        def msg(mid, frm="Shop <deals@shop.test>"):
            return (f"From: {frm}\\nTo: Ada <ada@outlook.test>\\nMessage-ID: <{mid}@example.test>\\nSubject: {mid}\\n"
                    f"Date: Mon, 01 Jan 2024 00:00:00 +0000\\n\\nWords.\\n").encode()
        def fake(acct, store, log):
            put = lambda key, *a: store.has(key) or store.put(key, *a)  # as a service does: only what the store doesn't have yet
            put("g-deal", msg("deal"), {"folder": "Inbox", "read": False, "focused": False})
            put("g-sent", msg("sent", frm="Someone <x@example.test>"), {"folder": "Gesendete Elemente", "role": "sent", "read": True})
            for mid in EXTRA:
                put("g-" + mid, msg(mid), {"folder": "Inbox"})
            return {"came": 2}
        mail_sync.FETCHERS["graph"] = fake
    ''')

    def records(self, source="hotmail"):
        return {r["id"]: r for r in map(json.loads, (self.corpus / f"normalized/{source}.jsonl").read_text().splitlines())}

    def test_a_synced_account_its_export_and_mails_sorting(self):
        self.run_py(self.FAKE + "\nEXTRA = []\nmail_sync.run()")
        recs = self.records()
        deal, sent = recs["<deal@example.test>"], recs["<sent@example.test>"]
        self.assertEqual({k: deal["meta"].get(k) for k in ("route", "account", "provider", "category", "category_by", "focused", "read")},
                         {"route": "graph", "account": "ada@outlook.test", "provider": "outlook", "category": "promotions",
                          "category_by": "apple_mail", "focused": False, "read": False})
        self.assertEqual((sent["is_me"], sent["author"]), (True, "me"))
        manifest = json.loads((self.corpus / "manifest.json").read_text())["hotmail"]
        self.assertEqual((manifest["parser"], manifest["notes"]["from_the_service"]), ("connectors/mail_sync.py:write_records", 2))
        # An export of the account: what the service has stays the service's; what it no longer has comes from the export.
        box = self.corpus / "imports/hotmail/Inbox.mbox"
        box.parent.mkdir(parents=True)
        box.write_bytes(b"".join(b"From x@example.test Mon Jan  1 00:00:00 2024\n" + m + b"\n" for m in (
            b"From: Grace <grace@example.test>\nTo: Ada <ada@outlook.test>\nMessage-ID: <deal@example.test>\nSubject: deal\n"
            b"Date: Mon, 01 Jan 2024 00:00:00 +0000\n\nWords.\n",
            b"From: Grace <grace@example.test>\nTo: Ada <ada@outlook.test>\nMessage-ID: <old@example.test>\nSubject: old\n"
            b"Date: Mon, 01 Jan 2015 00:00:00 +0000\n\nFrom long ago.\n")))
        self.run_py("import imports; imports.main()")
        recs = self.records()
        self.assertEqual(set(recs), {"<deal@example.test>", "<sent@example.test>", "<old@example.test>"})
        old = recs["<old@example.test>"]["meta"]
        self.assertEqual((old["route"], old["folder"], old["category"], old["provider"]), ("export", "Inbox", "personal", "outlook"))
        self.assertEqual(recs["<deal@example.test>"]["meta"]["route"], "graph")
        self.assertEqual(json.loads((self.corpus / "manifest.json").read_text())["hotmail"]["notes"]["only_in_an_export"], 1)
        # Read again with nothing changed: not fed again. Then the service sends the old one too: its copy replaces the export's.
        out = self.run_py("import imports, mail_sync; imports.main(); s = mail_sync.store_of('hotmail'); print(len(s.keys()))")
        self.assertEqual(out.strip().splitlines()[-1], "3")
        out = self.run_py(self.FAKE + "\nEXTRA = ['old']\nmail_sync.run()\ns = mail_sync.store_of('hotmail'); print(sorted(s.keys()))")
        self.assertEqual(out.strip().splitlines()[-1], "['g-deal', 'g-old', 'g-sent']")
        self.assertEqual(self.records()["<old@example.test>"]["meta"]["route"], "graph")

    def test_an_export_whose_reading_was_cut_off_is_read_again(self):
        self.run_py(self.FAKE + "\nEXTRA = []\nmail_sync.run()")
        box = self.corpus / "imports/hotmail/Inbox.mbox"
        box.parent.mkdir(parents=True)
        box.write_bytes(b"From x@example.test Mon Jan  1 00:00:00 2024\nFrom: Grace <grace@example.test>\nTo: Ada <ada@outlook.test>\n"
                        b"Message-ID: <old@example.test>\nSubject: old\nDate: Mon, 01 Jan 2015 00:00:00 +0000\n\nFrom long ago.\n")
        # Homecoming quit once the mail was saved, before it was written into the library.
        self.run_py("""
            import os, imports, mail_sync
            mail_sync.write_records = lambda *a, **k: os._exit(0)
            imports.main()""")
        self.assertNotIn("<old@example.test>", self.records())
        self.run_py("import imports; imports.main()")
        self.assertIn("<old@example.test>", self.records())

    def test_records_read_before_arent_read_again(self):
        self.run_py(self.FAKE + "\nEXTRA = []\nmail_sync.run()")
        before = (self.corpus / "normalized/hotmail.jsonl").read_text()
        # The same messages, the same facts: every record comes from the store's copy (reading one would fail here).
        self.run_py(self.FAKE + "\nEXTRA = []\ndef no(*a, **k): raise AssertionError('read again')\nmail_sync.record = no\nmail_sync.run()")
        self.assertEqual((self.corpus / "normalized/hotmail.jsonl").read_text(), before)
        self.assertNotIn("unreadable", json.loads((self.corpus / "manifest.json").read_text())["hotmail"]["notes"])

    def test_what_a_sync_cuts_or_doesnt_write_is_recorded_and_again_when_not_read_again(self):
        code = textwrap.dedent('''
            import mail_sync
            HEAD = ("From: Shop <deals@shop.test>\\nTo: Ada <ada@outlook.test>\\nMessage-ID: <{0}@example.test>\\nSubject: {0}\\n"
                    "Date: Mon, 01 Jan 2024 00:00:00 +0000\\n")
            def plain(mid):
                return (HEAD.format(mid) + "\\nWords.\\n").encode()
            def with_file(mid):
                return (HEAD.format(mid) + 'MIME-Version: 1.0\\nContent-Type: multipart/mixed; boundary="b"\\n\\n--b\\n'
                        'Content-Type: text/plain\\n\\nSee attached.\\n--b\\nContent-Type: application/pdf\\n'
                        'Content-Disposition: attachment; filename="plan.pdf"\\nContent-Transfer-Encoding: base64\\n\\n'
                        + "QUJD" * 1000 + "\\n--b--\\n").encode()
            def fake(acct, store, log):  # as a service does: only what the store doesn't have yet
                for key, raw, folder in (("g-plan", with_file("plan"), "Inbox"), ("g-note", plain("note"), "Inbox"),
                                         ("g-note-again", plain("note"), "Archive")):
                    if not store.has(key):
                        store.put(key, raw, {"folder": folder})
                return {"came": 3}
            mail_sync.FETCHERS["graph"] = fake
        ''')

        def left():
            lines = map(json.loads, (self.corpus / "left_out/hotmail.jsonl").read_text().splitlines())
            return sorted((x for x in lines if "reason" in x), key=lambda x: x["reason"])

        self.run_py(code + "\nmail_sync.run()")
        self.assertEqual(set(self.records()), {"<plan@example.test>", "<note@example.test>"})
        cut, copy = left()
        # The attachment's contents: taken out of the store's copy of the mail, and still counted at the size they came.
        self.assertEqual({k: cut.get(k) for k in ("reason", "what", "cut", "files")},
                         {"reason": "attachment_contents_not_kept", "what": "<plan@example.test>", "cut": True, "files": 1})
        self.assertGreaterEqual(cut["bytes"], 4000)
        self.assertEqual(copy, {"reason": "same_as_another", "what": "hotmail/Archive", "detail": "a message", "n": 1})
        # Nothing changed: no message is read again (reading one would fail here), and the record of what was cut is the same.
        self.run_py(code + "\ndef no(*a, **k): raise AssertionError('read again')\nmail_sync.record = no\nmail_sync.run()")
        self.assertEqual(left(), [cut, copy])

    def test_exports_of_accounts_not_synced_get_their_category_too(self):
        (self.corpus / "raw/mail_sync/accounts.json").write_text("[]")
        takeout = self.corpus / "imports/Takeout/Mail/All mail Including Spam and Trash.mbox"
        takeout.parent.mkdir(parents=True)
        takeout.write_bytes(b"From 1788@xxx Mon Jan 01 00:00:00 +0000 2024\nX-GM-THRID: 1788\nX-Gmail-Labels: Inbox,Category Updates,Category Travel\n"
                            b"From: Air <noreply@air.test>\nTo: Ada <ada@example.test>\nMessage-ID: <trip@example.test>\nSubject: Trip\n"
                            b"Date: Mon, 01 Jan 2024 00:00:00 +0000\n\nYour trip.\n")
        work = self.corpus / "imports/work/Inbox.mbox"
        work.parent.mkdir(parents=True)
        work.write_bytes(b"From x@example.test Mon Jan  1 00:00:00 2024\nFrom: Shop <deals@shop.test>\nTo: Ada <ada@example.test>\n"
                         b"Message-ID: <deal@example.test>\nSubject: Sale\nDate: Mon, 01 Jan 2024 00:00:00 +0000\n\nBuy.\n")
        self.run_py("import imports; imports.main()")
        trip = self.records("gmail")["<trip@example.test>"]["meta"]
        self.assertEqual((trip["category"], trip["category_by"], trip["route"], trip["provider"]), ("travel", "gmail", "export", "gmail"))
        deal = self.records("work")["<deal@example.test>"]["meta"]
        self.assertEqual((deal["category"], deal["category_by"], deal["folder"]), ("promotions", "apple_mail", "Inbox"))


    def test_what_an_export_cuts_is_recorded_under_the_source_its_mail_goes_to(self):
        def box(path, *mids):
            path.parent.mkdir(parents=True)
            path.write_bytes(b"".join(
                b"From x@example.test Mon Jan  1 00:00:00 2024\nFrom: Grace <grace@example.test>\nTo: Ada <ada@example.test>\n"
                b"Message-ID: <" + m.encode() + b"@example.test>\nSubject: Plan\nDate: Mon, 01 Jan 2024 00:00:00 +0000\n"
                b"MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=\"b\"\n\n--b\nContent-Type: text/plain\n\nSee attached.\n"
                b"--b\nContent-Type: application/pdf\nContent-Disposition: attachment; filename=\"plan.pdf\"\n"
                b"Content-Transfer-Encoding: base64\n\n" + b"QUJD" * 1000 + b"\n--b--\n\n" for m in mids))

        def left(source):
            lines = map(json.loads, (self.corpus / f"left_out/{source}.jsonl").read_text().splitlines())
            return sorted(((x["reason"], x["what"]) for x in lines if "reason" in x))

        box(self.corpus / "imports/aol/Inbox.mbox", "aol", "aol")  # not synced, and read first: an export, the second a copy
        box(self.corpus / "imports/hotmail/Inbox.mbox", "home")  # the synced account's: into its store, and read from there
        self.run_py("import imports; imports.main()")
        self.assertEqual(left("aol"), [("attachment_contents_not_kept", "<aol@example.test>"), ("same_as_another", "aol/Inbox.mbox")])
        self.assertEqual(left("hotmail"), [("attachment_contents_not_kept", "<home@example.test>")])
        told = [p.stem for p in (self.corpus / "left_out").glob("*.jsonl") if "attachment_contents_not_kept" in p.read_text()]
        self.assertEqual(sorted(told), ["aol", "hotmail"])


if __name__ == "__main__":
    unittest.main()
