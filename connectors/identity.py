"""Who "me" is across sources. Loaded from corpus/identity.json (written during onboarding);
falls back to the macOS Contacts "me" card. Used to set is_me on emails, chats and exports."""

import json
import re

from common import CORPUS
from phones import e164

PATH = CORPUS / "identity.json"


def load():
    data = {"names": [], "emails": [], "usernames": [], "phones": []}
    if PATH.exists():
        data.update(json.loads(PATH.read_text()))
    else:
        try:
            from contacts import load_contacts
            for c in load_contacts():
                if c["is_me"]:
                    data["names"].append(c["name"])
                    data["emails"] += [v for _, v in c["emails"]]
                    data["phones"] += [v for _, v in c["phones"]]
        except Exception:
            pass
    data["names_l"] = {n.lower() for n in data["names"] if n}
    data["emails_l"] = {e.lower() for e in data["emails"] if e}
    data["usernames_l"] = {u.lower() for u in data["usernames"] if u}
    return data


ME = load()


def is_me_name(name):
    return bool(name) and name.strip().lower() in ME["names_l"] | ME["usernames_l"]


# A phone number and nothing else, as an app shows one: "+1 (415) 555-0100", with marks around it that keep its order.
PHONE_SHAPED = re.compile(r"\+?[\d\s().\u2010-\u2013-]{7,}")


def is_me_phone(number):
    """Whether something written as a phone number is one of yours, however each is written."""
    s = re.sub(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069]", "", str(number or "")).strip()
    return bool(PHONE_SHAPED.fullmatch(s)) and e164(s) in {e164(p) for p in ME["phones"]} - {None}


def is_me_email(addr):
    return bool(addr) and addr.strip().lower() in ME["emails_l"]
