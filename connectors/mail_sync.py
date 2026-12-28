"""Mail, straight from each service, kept up to date: Gmail through Gmail's API, Outlook.com, Hotmail and Microsoft 365
through Microsoft Graph, and iCloud, Yahoo and any other through IMAP. Every route gives the same record (email_parse.
record), with the service's own category where it has one and Apple Mail's where it doesn't.

    python3 connectors/mail_sync.py install                        # its packages, in a virtualenv of its own (once)
    python3 connectors/mail_sync.py add gmail gmail --client ~/Downloads/client_secret_....json
    python3 connectors/mail_sync.py add microsoft hotmail --client-id <Application (client) ID>
    python3 connectors/mail_sync.py add imap icloud --provider icloud --user you@icloud.com
    python3 connectors/mail_sync.py run [accounts...] [--index]   # bring each up to date, then write its records
    python3 connectors/mail_sync.py list                           # the accounts, and when each last synced
    python3 connectors/mail_sync.py compare hotmail --with ~/q1_user_model/corpus.nosync   # counts only
    python3 connectors/mail_sync.py sign-out hotmail               # forget the sign-in; the mail stays

Each account is a source, named when it's added (gmail, hotmail, work_mail). Its messages are kept as the service
sent them, attachments' contents left out, in corpus/raw/mail_sync/<account>/store.sqlite, so how mail is read can
change without downloading it again; corpus/raw/mail_sync/accounts.json says which accounts there are and how each is
reached, with no secret in it. Sign-ins are kept in the Keychain (mail_auth.py). This goes online, to the mail
services and nowhere else: it isn't run by run_all.py or the app, only by hand.

A mailbox export of a synced account (a Takeout for gmail, a .mbox in corpus/imports/hotmail/) goes into the same
store when imports.py reads it (ExportFeed): its messages the service still has are the service's, and the ones it no
longer has are kept from the export. Mail on this Mac (mail_app.py) stays its own source; build_index.py keeps one
copy of each message."""

import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT_DIR))

from common import NORM, RAW, Writer, write_atomic  # noqa: E402
from email_parse import message_key, parse, record, unrecorded  # noqa: E402
from identity import ME  # noqa: E402

SYNC = RAW / "mail_sync"  # in the corpus folder (CORPUS_DIR): a trial corpus has accounts and stores of its own
ACCOUNTS = SYNC / "accounts.json"
# What a message is read as: a change here (or to your addresses) reads every message again (from the store on this Mac:
# nothing is downloaded). 2: what was cut from each is recorded (left_out), and kept with the record it was read as.
READER = "2"
VENV = Path.home() / "Library/Application Support/q1_user_model/tools/mail-venv"
REQUIREMENTS = ROOT_DIR / "mail-requirements.txt"
PACKAGES = ("requests", "msal", "imapclient", "google_auth_oauthlib")
AVENUE = {
    "gmail_api": "Gmail's API (read-only; connectors/mail_sync.py): every message with Gmail's labels and category, kept up to date from its history.",
    "graph": "Microsoft Graph (read-only; connectors/mail_sync.py): every folder, read, flagged, Focused or Other, kept up to date folder by folder.",
    "imap": "IMAP (connectors/mail_sync.py): every folder, read and flagged, kept up to date folder by folder.",
}
ROUTES = {"gmail": "gmail_api", "microsoft": "graph", "imap": "imap"}


class Stop(Exception):
    """Said plainly, and the command stops."""


# ---------------------------------------------------------------- accounts
def accounts():
    try:
        out = json.loads(ACCOUNTS.read_text())
    except (OSError, ValueError):
        return []
    return [a for a in out if isinstance(a, dict) and a.get("name") and a.get("route") in AVENUE] if isinstance(out, list) else []


def save_accounts(xs):
    write_atomic(ACCOUNTS, json.dumps(xs, indent=2))


def synced_sources():
    """{source: account} of the accounts synced with their service."""
    return {a["name"]: a for a in accounts()}


def check_name(name):
    """An account's name is its source's: lowercase letters, digits and _, not another source's (mail is Mail on this
    Mac, imessage is Messages...). gmail and hotmail, the names a mailbox export of them goes by, are fine."""
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,40}", name or ""):
        raise Stop(f"name the account with lowercase letters, digits and _ (gmail, hotmail, work_mail), not {name!r}")
    import imports
    if imports.taken(name) or name in ("mail",):
        raise Stop(f"{name} is another source's name already; pick another (work_mail, school_mail)")
    if name in synced_sources():
        raise Stop(f"{name} is added already (sign in again: sign-out {name}, then add it)")


def store_of(name):
    from mail_store import Store
    return Store(SYNC / name / "store.sqlite")


# ---------------------------------------------------------------- the routes
def gmail_fetch(acct, store, log):
    import mail_gmail
    from mail_auth import Token
    from mail_http import Http
    return mail_gmail.sync(store, Http(Token(acct["name"])), log)


def graph_fetch(acct, store, log):
    import mail_graph
    from mail_auth import Token
    from mail_http import Http
    return mail_graph.sync(store, Http(Token(acct["name"])), log)


def imap_connect(secret):
    from imapclient import IMAPClient
    client = IMAPClient(secret["host"], port=int(secret.get("port") or 993), ssl=True, timeout=120)
    client.login(secret["user"], secret["password"])
    return client


def imap_fetch(acct, store, log):
    import mail_imap
    from mail_auth import SignInError, keychain_get
    secret = keychain_get(acct["name"])
    if not secret:
        raise SignInError(f"no sign-in kept for {acct['name']}: add it again")
    client = imap_connect(secret)
    try:
        return mail_imap.sync(store, client, gmail=secret["host"].endswith("gmail.com"), log=log)
    finally:
        try:
            client.logout()
        except Exception:  # noqa: BLE001 - signed out by closing, all the same
            pass


FETCHERS = {"gmail_api": gmail_fetch, "graph": graph_fetch, "imap": imap_fetch}


# ---------------------------------------------------------------- records
EXPORT = "a mailbox export"  # what a message an export held, which couldn't be read into the store, is recorded as


def reading_key():
    return hashlib.sha1(json.dumps([READER, sorted(ME["emails_l"])]).encode()).hexdigest()[:12]


def write_records(acct, store, sorted_by_mail=None, notes=None):
    """Every message in the account's store as a record, in normalized/<account>.jsonl: the service's own first, then
    the ones it no longer has, then an export's it never had. A message read before whose facts haven't changed keeps
    the record it was read as, and what was cut from it then (text past the caps, attachments' contents) is recorded
    again. Earlier records of the source that no message here gives now are kept (Writer). What isn't written is
    recorded as left out: a second copy of a message, one that can't be read."""
    if sorted_by_mail is None:
        import mail_app
        sorted_by_mail = mail_app.sorted_by_mail()
    base = reading_key()
    rows = store.rows()
    rows.sort(key=lambda r: (r[0].startswith("export:"), r[3], r[0]))
    counts = {"from_the_service": 0, "gone_from_the_service": 0, "only_in_an_export": 0, "unreadable": 0}
    with Writer(acct["name"], AVENUE[acct["route"]], parser="connectors/mail_sync.py:write_records") as w:
        for key, mid, facts, gone, rec_key in rows:
            where = "/".join(x for x in (acct["name"], facts.get("folder")) if x)  # where a message that isn't written was
            if mid and w.has(mid):
                w.left_out("same_as_another", where, tally=True, detail="a message")
                continue
            want = hashlib.sha1(json.dumps([base, facts, gone, sorted_by_mail.get(message_key(mid))],
                                           sort_keys=True).encode()).hexdigest()[:16]
            rec = store.record(key) if rec_key == want else None
            cuts = rec.pop("_cuts", []) if rec else []  # what reading it cut from it: recorded once the mail is written
            if rec is None:
                try:
                    f = dict(facts)
                    route = f.pop("route", acct["route"])
                    rec = record(store.raw(key), route=route, account=acct.get("address") or acct["name"],
                                 provider=f.pop("provider", None) or acct.get("provider"), gone=gone, sorted_by_mail=sorted_by_mail,
                                 left_out=lambda *a, **k: cuts.append([a, k]),
                                 **{k: f.get(k) for k in ("folder", "role", "labels", "read", "flagged", "focused", "thread")})
                except Exception as e:  # noqa: BLE001 - one message that can't be read: counted, the rest go on
                    counts["unreadable"] += 1
                    w.left_out("could_not_be_read", where, tally=True, detail=f"a message: {type(e).__name__}")
                    continue
                store.set_record(key, want, {**rec, "_cuts": cuts} if cuts else rec)
            if w.has(rec["id"]):
                w.left_out("same_as_another", where, tally=True, detail="a message")
                continue
            w.add(kind="email", **rec)
            for a, k in cuts:
                w.left_out(*a, **k)
            counts["only_in_an_export" if key.startswith("export:") else "gone_from_the_service" if gone else "from_the_service"] += 1
        if "export_unreadable" not in (notes or {}):  # no export read this time: what the last one's reading left out still is
            w.still_left_out(EXPORT)
        for _ in range(int((notes or {}).get("export_unreadable") or 0)):
            w.left_out("could_not_be_read", EXPORT, tally=True, detail="a message")
        w.notes.update({k: v for k, v in {**counts, **(notes or {})}.items() if v})
    store.commit()
    return counts


class ExportFeed:
    """A synced account's mailbox export, as imports.py reads it, into the account's store: each message the store
    doesn't have yet (by Message-ID), under export:<Message-ID>. stamp: what the export's files are (sizes, times, the
    code reading them); one fed as it is now isn't read again (same)."""

    def __init__(self, acct, stamp):
        self.acct, self.stamp = acct, stamp
        self.store = store_of(acct["name"])
        self.same = self.store.get("export_files") == stamp
        self.added = self.unreadable = 0

    def add(self, raw, folder=None, takeout=False):
        try:
            mid = parse(raw, record=unrecorded)["id"]
        except Exception:  # noqa: BLE001 - counted
            self.unreadable += 1
            return
        if self.store.has_message(mid):
            return
        self.store.put(f"export:{mid}", raw, {"route": "export", "folder": folder, "provider": "gmail" if takeout else None}, mid=mid)
        self.added += 1
        if self.added % 500 == 0:
            self.store.commit()

    def close(self):
        """Write the account's records with the export's messages in them, and only then remember it as fed: a read
        stopped before they're written is done again."""
        if not self.same:
            self.store.commit()
            write_records(self.acct, self.store, notes={"export_unreadable": self.unreadable})
            if self.stamp is not None:
                self.store.set("export_files", self.stamp)
        self.store.close()


# ---------------------------------------------------------------- commands
def run(names=(), index=False, log=print):
    accts = [a for a in accounts() if not names or a["name"] in names]
    if not accts:
        raise Stop("no accounts to sync: add one first (mail_sync.py add ...)" if not names else f"no account named {', '.join(names)}")
    from mail_auth import SignInError
    failed = []
    sorted_by_mail = None
    for acct in accts:
        t = time.time()
        store = store_of(acct["name"])
        try:
            log(f"[mail] {acct['name']}: syncing ({acct['route']})")
            notes = FETCHERS[acct["route"]](acct, store, log)
            notes["export_copies_dropped"] = store.drop_export_copies()
            store.set("synced_at", time.strftime("%Y-%m-%dT%H:%M:%S%z"))
            store.commit()
        except (SignInError, Stop) as e:
            failed.append(acct["name"])
            log(f"[mail] {acct['name']}: {e}")
            store.close()
            continue
        except Exception as e:  # noqa: BLE001 - one account that fails doesn't stop the others; what it brought down stays
            failed.append(acct["name"])
            log(f"[mail] {acct['name']}: the sync stopped ({type(e).__name__}: {e}); what came before it is kept, and the next run carries on")
            store.close()
            continue
        if sorted_by_mail is None:
            import mail_app
            sorted_by_mail = mail_app.sorted_by_mail()
        write_records(acct, store, sorted_by_mail, notes)
        store.close()
        log(f"  ({acct['name']}: {time.time() - t:.1f}s)")
    if index:
        import build_index
        build_index.main()
    if failed:
        raise Stop(f"didn't sync: {', '.join(failed)}")


def add(kind, name, client=None, client_id=None, tenant="common", provider=None, host=None, port=993, user=None):
    from mail_auth import IMAP_HOSTS, Token, google_sign_in, keychain_set, microsoft_sign_in, password_sign_in
    check_name(name)
    if kind == "gmail":
        if not client:
            raise Stop("--client: the OAuth client (Desktop app) file from your Google Cloud project (PARSERS.md, Mail sync)")
        secret = google_sign_in(client)
        from mail_http import Http
        address = Http(Token(name, secret)).json("https://gmail.googleapis.com/gmail/v1/users/me/profile").get("emailAddress")
        acct = {"name": name, "route": "gmail_api", "provider": "gmail", "address": address}
    elif kind == "microsoft":
        if not client_id:
            raise Stop("--client-id: the Application (client) ID of the app you registered in Microsoft Entra (PARSERS.md, Mail sync)")
        secret, address = microsoft_sign_in(client_id, tenant)
        acct = {"name": name, "route": "graph", "provider": "outlook", "address": address}
    elif kind == "imap":
        if provider and provider in IMAP_HOSTS:
            host = host or IMAP_HOSTS[provider][0]
            print(f"Make an app password at {IMAP_HOSTS[provider][1]}, then type it here.")
        if not (host and user):
            raise Stop("--user, and --provider (icloud, yahoo, aol, fastmail, gmail_imap) or --host")
        secret = password_sign_in(host, user, port)
        imap_connect(secret).logout()  # signs in once, so a wrong password is said now
        acct = {"name": name, "route": "imap", "provider": provider or "imap", "address": user}
    else:
        raise Stop(f"add gmail, microsoft or imap, not {kind}")
    keychain_set(name, secret)
    save_accounts([*accounts(), acct])
    print(f"Added {name} ({acct.get('address') or 'signed in'}). Run: python3 connectors/mail_sync.py run {name}")


def sign_out(name):
    from mail_auth import keychain_delete
    if name not in synced_sources():
        raise Stop(f"no account named {name}")
    keychain_delete(name)
    save_accounts([a for a in accounts() if a["name"] != name])
    print(f"Signed out of {name}: its sign-in is gone from the Keychain. Its mail stays (corpus/raw/mail_sync/{name}, normalized/{name}.jsonl).")


def listing():
    if not accounts():
        print("No accounts synced yet. Add one: python3 connectors/mail_sync.py add gmail|microsoft|imap <name> ...")
    for a in accounts():
        s = store_of(a["name"])
        try:
            n, gone = s.con.execute("select count(*), coalesce(sum(gone), 0) from messages").fetchone()
            print(f"{a['name']:14} {a['route']:9} {a.get('address') or '':32} {n:>8,} messages ({gone:,} gone from the service)  "
                  f"synced {s.get('synced_at') or 'never'}")
        finally:
            s.close()


def compare(name, other, source=None):
    """This corpus's records of an account against another corpus's (its export's, say), by Message-ID: counts only."""
    def load(path):
        out = {}
        try:
            with open(path, encoding="utf-8") as f:
                for line in f:
                    try:
                        r = json.loads(line)
                    except ValueError:
                        continue
                    if r.get("kind") == "email":
                        m = r.get("meta") or {}
                        out[str(r["id"]).strip().strip("<>")] = (m.get("category"), bool(r.get("is_me")), m.get("tier"))
        except OSError:
            raise Stop(f"no records at {path}") from None
        return out
    here, there = load(NORM / f"{name}.jsonl"), load(Path(other).expanduser() / "normalized" / f"{source or name}.jsonl")
    both = here.keys() & there.keys()
    print(f"here {len(here):,}, there {len(there):,}: in both {len(both):,}, only here {len(here.keys() - there.keys()):,}, only there {len(there.keys() - here.keys()):,}")
    for i, what in enumerate(("category", "is_me", "tier")):
        same = sum(here[k][i] == there[k][i] for k in both)
        only_here = sum(here[k][i] is not None and there[k][i] is None for k in both) if what != "is_me" else 0
        print(f"  {what}: the same in {same:,} of {len(both):,}" + (f"; here and not there in {only_here:,}" if what != "is_me" else ""))


def install():
    import subprocess
    py = VENV / "bin/python"
    if not py.exists():
        subprocess.run([sys.executable, "-m", "venv", str(VENV)], check=True)
    subprocess.run([str(py), "-m", "pip", "install", "-q", "--disable-pip-version-check", "--require-hashes", "--only-binary=:all:",
                    "-r", str(REQUIREMENTS)], check=True)
    print(f"Installed in {VENV}.")


def in_venv():
    """Run in the mail virtualenv when this Python lacks its packages (and it's there)."""
    missing = [p for p in PACKAGES if not _importable(p)]
    py = VENV / "bin/python"
    if missing and py.exists() and Path(sys.executable).resolve() != py.resolve():
        os.execv(str(py), [str(py), str(Path(__file__).resolve()), *sys.argv[1:]])
    return missing


def _importable(name):
    import importlib.util
    return importlib.util.find_spec(name) is not None


def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("install")
    p = sub.add_parser("add")
    p.add_argument("kind", choices=("gmail", "microsoft", "imap"))
    p.add_argument("name")
    p.add_argument("--client")
    p.add_argument("--client-id")
    p.add_argument("--tenant", default="common")
    p.add_argument("--provider")
    p.add_argument("--host")
    p.add_argument("--port", type=int, default=993)
    p.add_argument("--user")
    p = sub.add_parser("run")
    p.add_argument("names", nargs="*")
    p.add_argument("--index", action="store_true", help="rebuild the search index afterwards (corpus.db)")
    sub.add_parser("list")
    p = sub.add_parser("compare")
    p.add_argument("name")
    p.add_argument("--with", dest="other", required=True, help="another corpus folder")
    p.add_argument("--source", help="the source there (default: the same name)")
    p = sub.add_parser("sign-out")
    p.add_argument("name")
    a = ap.parse_args(argv)
    try:
        if a.cmd == "install":
            return install()
        if a.cmd in ("add", "run"):
            missing = in_venv()
            if missing:
                raise Stop(f"missing {', '.join(missing)}: run python3 connectors/mail_sync.py install first")
        if a.cmd == "add":
            add(a.kind, a.name, a.client, a.client_id, a.tenant, a.provider, a.host, a.port, a.user)
        elif a.cmd == "run":
            run(a.names, a.index)
        elif a.cmd == "list":
            listing()
        elif a.cmd == "compare":
            compare(a.name, a.other, a.source)
        elif a.cmd == "sign-out":
            sign_out(a.name)
    except Stop as e:
        sys.exit(f"[mail] {e}")
    except Exception as e:  # noqa: BLE001 - mail_auth.SignInError and the like: said plainly
        if type(e).__name__ in ("SignInError", "ServiceError"):
            sys.exit(f"[mail] {e}")
        raise


if __name__ == "__main__":
    main()
