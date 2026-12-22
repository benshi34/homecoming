"""Asking a mail service's API for something (Gmail's, Microsoft Graph's): signed with the account's token, patient
when the service says slow down, and several at a time when there are many messages to bring down."""

import threading
import time
from concurrent.futures import ThreadPoolExecutor


class NotFound(Exception):
    """404: the service has no such thing (a message deleted since, a place in the history it no longer keeps)."""


class Expired(Exception):
    """410: the place a sync left off is too old for the service; it starts over."""


class ServiceError(Exception):
    """The service refused or kept failing: said plainly, with its status, never the request's token."""


class Http:
    """GETs only (nothing here ever changes a mailbox). token: a callable giving the current token."""

    def __init__(self, token, tries=6):
        self.token, self.tries, self.local = token, tries, threading.local()

    def session(self):
        if not hasattr(self.local, "s"):
            import requests
            self.local.s = requests.Session()
        return self.local.s

    def get(self, url, params=None, headers=None):
        import requests
        wait = 1.0
        for attempt in range(self.tries):
            try:
                r = self.session().get(url, params=params, headers={"Authorization": f"Bearer {self.token()}", **(headers or {})}, timeout=120)
            except requests.RequestException as e:
                if attempt == self.tries - 1:
                    raise ServiceError(f"couldn't reach {url.split('/')[2]}: {type(e).__name__}") from None
                time.sleep(wait)
                wait = min(wait * 2, 60)
                continue
            if r.status_code == 404:
                raise NotFound(url.split("?")[0])
            if r.status_code == 410:
                raise Expired(url.split("?")[0])
            if r.status_code in (429, 500, 502, 503, 504) or (r.status_code == 403 and "ateLimit" in r.text):
                if attempt == self.tries - 1:
                    raise ServiceError(f"{url.split('/')[2]} kept answering {r.status_code}")
                after = r.headers.get("Retry-After", "")
                time.sleep(min(float(after), 300) if after.isdigit() else wait)
                wait = min(wait * 2, 60)
                continue
            if r.status_code == 400 and any(c in r.text for c in ("yncStateNotFound", "yncStateInvalid", "resyncRequired")):
                raise Expired(url.split("?")[0])  # Graph: a delta link it no longer knows
            if r.status_code >= 400:
                raise ServiceError(f"{url.split('/')[2]} answered {r.status_code} to {url.split('?')[0].rsplit('/', 1)[-1]}")
            return r
        raise ServiceError(f"{url.split('/')[2]} didn't answer")

    def json(self, url, params=None, headers=None):
        return self.get(url, params, headers).json()

    def bytes(self, url, params=None, headers=None):
        return self.get(url, params, headers).content


def together(fn, items, workers=6, ahead=25):
    """fn(item) for each item, a few at a time, as (item, result or the exception it raised), in order. Only
    workers * ahead are asked for before the caller has taken theirs, so messages brought down never pile up in memory
    faster than they're kept, and a caller that stops (on an error) leaves little asked for in vain."""
    items = list(items)
    if not items:
        return

    def one(x):
        try:
            return x, fn(x)
        except Exception as e:  # noqa: BLE001 - handed back: one message that fails doesn't stop the rest
            return x, e
    step = max(1, workers * ahead)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for at in range(0, len(items), step):
            yield from pool.map(one, items[at:at + step])
