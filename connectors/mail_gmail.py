"""Gmail, through Gmail's own API (read-only): every message, with Gmail's labels and its category, kept up to date
from Gmail's history of changes.

The first sync lists every message (Spam and Trash too) and brings each down whole (format=raw). After that, Gmail's
history since the last sync says what came, went and was relabeled. When Gmail no longer keeps history that far back
(about a week, sometimes less), the sync lists everything again: messages already here aren't brought down again,
only their labels are read. A first sync cut off partway carries on from where it got to.

Labels are written as Google Takeout writes them (Inbox, Sent, Category Promotions...), so a synced message and an
exported one read the same, and the thread is Takeout's too (X-GM-THRID: the thread id in decimal)."""

import base64

from mail_http import NotFound, together

API = "https://gmail.googleapis.com/gmail/v1/users/me"
# Gmail's own labels by id, as Takeout names them. A CATEGORY_<X> label is "Category <X>" (Takeout's Category
# Promotions); others Gmail keeps for itself (CHAT, YELLOW_STAR...) are left out.
SYSTEM = {"INBOX": "Inbox", "SENT": "Sent", "DRAFT": "Drafts", "SPAM": "Spam", "TRASH": "Trash", "STARRED": "Starred",
          "IMPORTANT": "Important", "UNREAD": "Unread", "CHAT": "Chat"}
BATCH = 200  # messages brought down between saves


def label_names(api):
    """Label id -> name: Gmail's own as Takeout names them, and yours by the name you gave them."""
    names = {}
    for label in api.json(f"{API}/labels").get("labels", []):
        i = label.get("id") or ""
        if i in SYSTEM:
            names[i] = SYSTEM[i]
        elif i.startswith("CATEGORY_"):
            names[i] = "Category " + i[len("CATEGORY_"):].title()
        elif label.get("type") == "user" and label.get("name"):
            names[i] = label["name"]
    return names


def facts_of(m, names):
    """What Gmail says of a message (messages.get, any format): its labels, thread, whether it was read or starred."""
    ids = m.get("labelIds") or []
    labels = [names.get(i) or ("Category " + i[len("CATEGORY_"):].title() if i.startswith("CATEGORY_") else None) for i in ids]
    try:
        thread = str(int(m["threadId"], 16)) if m.get("threadId") else None
    except ValueError:
        thread = m["threadId"]
    return {"labels": sorted(x for x in labels if x), "thread": thread, "read": "UNREAD" not in ids, "flagged": "STARRED" in ids}


def list_ids(api):
    """Every message's id, Spam and Trash too."""
    ids, page = [], None
    while True:
        r = api.json(f"{API}/messages", {"maxResults": 500, "includeSpamTrash": "true", **({"pageToken": page} if page else {})})
        ids += [m["id"] for m in r.get("messages", [])]
        page = r.get("nextPageToken")
        if not page:
            return ids


def history(api, start):
    """What changed since history id `start`: (added, deleted, relabeled, the history id now). NotFound: Gmail no
    longer keeps history that old."""
    added, deleted, relabeled, page, now = set(), set(), set(), None, start
    while True:
        r = api.json(f"{API}/history", {"startHistoryId": start, "maxResults": 500, **({"pageToken": page} if page else {})})
        for h in r.get("history", []):
            added.update(x["message"]["id"] for x in h.get("messagesAdded", []))
            deleted.update(x["message"]["id"] for x in h.get("messagesDeleted", []))
            for k in ("labelsAdded", "labelsRemoved"):
                relabeled.update(x["message"]["id"] for x in h.get(k, []))
        now = r.get("historyId", now)
        page = r.get("nextPageToken")
        if not page:
            return added - deleted, deleted, relabeled - deleted - added, now


def sync(store, api, log=print, workers=4):
    """Bring the store up to date with Gmail. -> notes (how many came, went, were relabeled)."""
    names = label_names(api)
    start, notes = store.get("history"), {}
    mine = {k for k in store.keys() if not k.startswith("export:")}
    if start:
        try:
            added, deleted, relabeled, now = history(api, start)
        except NotFound:
            start = None
            notes["listed_again"] = 1
            log("[mail] Gmail no longer has its history back to the last sync: listing every message again")
    if not start:
        now = api.json(f"{API}/profile")["historyId"]  # before listing: what changes while it lists is in the next history
        listed = list_ids(api)
        added = [i for i in listed if i not in mine]
        deleted = mine - set(listed)
        relabeled = [i for i in listed if i in mine] if notes.get("listed_again") else []
    added = [i for i in added if i not in mine]
    log(f"[mail] Gmail: {len(added):,} to bring down, {len(relabeled):,} to read the labels of, {len(deleted):,} gone")

    def message(i):
        return api.json(f"{API}/messages/{i}", {"format": "raw"})

    n = 0
    for i, m in together(message, added, workers):
        if isinstance(m, NotFound):
            continue  # deleted since it was listed
        if isinstance(m, Exception):
            raise m
        store.put(i, base64.urlsafe_b64decode(m["raw"] + "=" * (-len(m["raw"]) % 4)), facts_of(m, names))
        n += 1
        if n % BATCH == 0:
            store.commit()
            log(f"[mail] Gmail: {n:,} of {len(added):,} brought down")
    for i, m in together(lambda i: api.json(f"{API}/messages/{i}", {"format": "minimal"}), relabeled, workers):
        if isinstance(m, NotFound):
            deleted = set(deleted) | {i}
        elif isinstance(m, Exception):
            raise m
        elif store.has(i):
            store.set_facts(i, facts_of(m, names))
    store.mark_gone(deleted)
    store.set("history", now)
    store.commit()
    notes.update(came=n, relabeled=len(relabeled), gone=len(deleted))
    return notes
