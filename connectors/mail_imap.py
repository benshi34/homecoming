"""Any mail service that speaks IMAP (iCloud, Yahoo, AOL, Fastmail, school and work servers; Gmail too, by app
password): every message in every folder, read-only, kept up to date folder by folder.

Each run asks each folder which messages it holds (their UIDs, a number each). New ones are brought down whole; a
message that turns up in another folder (moved) is recognized by its Message-ID and not brought down again. Whether
each was read or flagged is read again every run. One no longer in its folder is gone from it. A folder the server
renumbered (its UIDVALIDITY changed) is read as new.

Folders' roles come from the server's own flags (\\Sent, \\Junk, \\Trash, \\Drafts), whatever they're called. Gmail
shows each label as a folder, so there only All Mail, Spam and Trash are read, with each message's labels
(X-GM-LABELS, as Takeout names them) and thread (X-GM-THRID)."""

import email
import email.policy
import json

ROLES = {"\\Sent": "sent", "\\Drafts": "drafts", "\\Junk": "junk", "\\Trash": "trash"}
GMAIL_FOLDERS = {"\\All", "\\Junk", "\\Trash"}
GMAIL_LABELS = {"\\Inbox": "Inbox", "\\Sent": "Sent", "\\Important": "Important", "\\Starred": "Starred", "\\Draft": "Drafts",
                "\\Trash": "Trash", "\\Spam": "Spam"}
BATCH = 50


def text(x):
    return x.decode("utf-8", "replace") if isinstance(x, bytes) else str(x)


def key(folder, validity, uid):
    return json.dumps([folder, validity, uid])


def folders(client, gmail):
    """(name on the server, path with / between levels, role) of each folder there is to read."""
    out = []
    for flags, delim, name in client.list_folders():
        flags = {text(f) for f in flags}
        if flags & {"\\Noselect", "\\NonExistent"} or (gmail and not flags & GMAIL_FOLDERS):
            continue
        path = None if gmail and "\\All" in flags else name.replace(text(delim), "/") if delim else name
        out.append((name, path, next((r for f, r in ROLES.items() if f in flags), None)))
    return out


def part(data, head):
    """A fetched section, whatever the server calls it back (BODY[HEADER.FIELDS ("Message-ID")], BODY[])."""
    return next((v for k, v in data.items() if text(k).upper().replace(".PEEK", "").startswith(head)), None)


def mid_of(header):
    try:
        return str(email.message_from_bytes(header, policy=email.policy.default).get("Message-ID", "") or "").strip() or None
    except Exception:  # noqa: BLE001 - not known: brought down
        return None


def facts_of(data, path, role, gmail):
    flags = {text(f) for f in data.get(b"FLAGS", ())}
    f = {"folder": path, "role": role, "read": "\\Seen" in flags, "flagged": "\\Flagged" in flags}
    if gmail:
        f["labels"] = sorted(GMAIL_LABELS.get(text(x), text(x)) for x in data.get(b"X-GM-LABELS", ()) if text(x) not in ("\\Muted",))
        if data.get(b"X-GM-THRID"):
            f["thread"] = str(data[b"X-GM-THRID"])
    return {k: v for k, v in f.items() if v is not None}


def chunks(xs, n):
    xs = list(xs)
    return [xs[i:i + n] for i in range(0, len(xs), n)]


def sync(store, client, gmail=False, log=print):
    """Bring the store up to date with the server's folders. -> notes."""
    held = {}  # (folder, validity) -> {uid: key}
    for k in store.keys():
        if not k.startswith("export:"):
            try:
                folder, validity, uid = json.loads(k)
            except (ValueError, TypeError):
                continue
            held.setdefault((folder, validity), {})[uid] = k
    want = [b"FLAGS", b"X-GM-LABELS", b"X-GM-THRID"] if gmail else [b"FLAGS"]
    notes, seen = {"came": 0, "moved_in": 0, "gone": 0}, set()
    for name, path, role in folders(client, gmail):
        info = client.select_folder(name, readonly=True)
        validity = int(info.get(b"UIDVALIDITY") or 0)
        seen.add((name, validity))
        had = held.get((name, validity), {})
        uids = set(client.search("ALL"))
        new = sorted(uids - set(had))
        for batch in chunks(sorted(uids & set(had)), 1000):  # read, flagged, relabeled since
            for uid, data in client.fetch(batch, want).items():
                store.set_facts(had[uid], facts_of(data, path, role, gmail))
        bring = []
        for batch in chunks(new, 500):
            heads = client.fetch(batch, [b"BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)]", *want])
            for uid, data in heads.items():
                there = store.key_of(mid_of(part(data, "BODY[HEADER") or b""))
                raw = store.raw(there) if there else None
                if raw is None:
                    bring.append(uid)
                    continue
                store.put(key(name, validity, uid), raw, facts_of(data, path, role, gmail))
                notes["moved_in"] += 1
        for batch in chunks(bring, BATCH):
            for uid, data in client.fetch(batch, [b"BODY.PEEK[]", *want]).items():
                raw = part(data, "BODY[]")
                if raw is not None:
                    store.put(key(name, validity, uid), raw, facts_of(data, path, role, gmail))
                    notes["came"] += 1
            store.commit()
        gone = [k for uid, k in had.items() if uid not in uids]
        store.mark_gone(gone)
        notes["gone"] += len(gone)
        store.commit()
        if new or gone:
            log(f"[mail] {path or name}: {len(bring):,} brought down, {len(new) - len(bring):,} moved in, {len(gone):,} gone")
    # Folders deleted or renumbered since: what was in them is gone from there (found again where it went, if moved).
    for (folder, validity), had in held.items():
        if (folder, validity) not in seen:
            store.mark_gone(had.values())
            notes["gone"] += len(had)
    store.commit()
    notes["folders"] = len(seen)
    return notes
