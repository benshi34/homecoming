"""Outlook.com, Hotmail and Microsoft 365, through Microsoft Graph (read-only): every message in every folder, with
its folder, whether it was read or flagged, and Focused or Other, kept up to date folder by folder.

Graph tracks changes one folder at a time (a delta link each). The first sync of a folder lists all its messages;
later ones only what came, changed or left since. Each message is brought down whole, as the service has it
(/messages/<id>/$value). Ids are Graph's immutable ones, so a message moved to another folder keeps its id and isn't
brought down again; one that left a folder and turned up in no other is gone (deleted there). A delta link Graph no
longer knows means listing that folder again."""

from mail_http import Expired, NotFound, together

API = "https://graph.microsoft.com/v1.0/me"
HEADERS = {"Prefer": 'IdType="ImmutableId", odata.maxpagesize=200'}
SELECT = "internetMessageId,isRead,flag,inferenceClassification,parentFolderId,conversationId,categories"
# Graph's names for the folders every mailbox has, whatever they're called in its language.
ROLES = {"sentitems": "sent", "drafts": "drafts", "outbox": "outbox", "junkemail": "junk", "deleteditems": "trash"}
BATCH = 200


def folders(api):
    """Folder id -> (its path, "Archive/2019", and its role: sent, junk...)."""
    roles = {}
    for name, role in ROLES.items():
        try:
            roles[api.json(f"{API}/mailFolders/{name}", {"$select": "id"}, HEADERS)["id"]] = role
        except NotFound:
            pass
    out = {}

    def walk(url, prefix):
        while url:
            r = api.json(url, None, HEADERS)
            for f in r.get("value", []):
                path = prefix + (f.get("displayName") or f["id"])
                out[f["id"]] = (path, roles.get(f["id"]))
                if f.get("childFolderCount"):
                    walk(f"{API}/mailFolders/{f['id']}/childFolders?$top=100", path + "/")
            url = r.get("@odata.nextLink")
    walk(f"{API}/mailFolders?$top=100", "")
    return out


def delta(api, folder, link):
    """A folder's changes since its delta link (all of it, without one): ({id: message}, {ids that left}, next link)."""
    url, changed, left, nxt = link or f"{API}/mailFolders/{folder}/messages/delta?$select={SELECT}", {}, set(), None
    while url:
        r = api.json(url, None, HEADERS)
        for m in r.get("value", []):
            if "@removed" in m:
                left.add(m["id"])
            else:
                changed[m["id"]] = m
        url = r.get("@odata.nextLink")
        nxt = r.get("@odata.deltaLink", nxt)
    return changed, left, nxt


def facts_of(m, where):
    path, role = where.get(m.get("parentFolderId"), (None, None))
    return {k: v for k, v in (("folder", path), ("role", role), ("read", m.get("isRead")),
                              ("flagged", (m.get("flag") or {}).get("flagStatus") == "flagged"),
                              ("focused", {"focused": True, "other": False}.get(m.get("inferenceClassification"))),
                              ("thread", m.get("conversationId")), ("labels", sorted(m.get("categories") or []) or None)) if v is not None}


def sync(store, api, log=print, workers=4):
    """Bring the store up to date with the mailbox. -> notes."""
    where = folders(api)
    links = store.get("delta", {})
    changed, left, notes = {}, set(), {"folders": len(where)}
    for fid, (path, _) in where.items():
        try:
            c, gone, nxt = delta(api, fid, links.get(fid))
        except Expired:
            notes["listed_again"] = notes.get("listed_again", 0) + 1
            c, gone, nxt = delta(api, fid, None)
        changed.update(c)
        left |= gone
        if nxt:
            links[fid] = nxt
    left -= set(changed)  # moved: left one folder, turned up in another
    new = [i for i in changed if not store.has(i)]
    log(f"[mail] Microsoft: {len(new):,} to bring down, {len(changed) - len(new):,} changed, {len(left):,} gone")
    for i in changed:
        if store.has(i):
            store.set_facts(i, facts_of(changed[i], where))
    n = 0
    for i, raw in together(lambda i: api.bytes(f"{API}/messages/{i}/$value", None, HEADERS), new, workers):
        if isinstance(raw, NotFound):
            continue
        if isinstance(raw, Exception):
            raise raw
        store.put(i, raw, facts_of(changed[i], where))
        n += 1
        if n % BATCH == 0:
            store.commit()
            log(f"[mail] Microsoft: {n:,} of {len(new):,} brought down")
    store.mark_gone(left)
    # Folders gone since: their links go (their messages moved to Deleted Items, or are gone, as delta says).
    store.set("delta", {f: v for f, v in links.items() if f in where})
    store.commit()
    notes.update(came=n, changed=len(changed) - len(new), gone=len(left))
    return notes
