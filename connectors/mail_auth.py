"""Signing in to a mail service, and where what that gives is kept: this Mac's Keychain, nowhere else.

The sign-in itself is always yours: Google's and Microsoft's own page in your browser, or an app password you make
on the service's site and type at a prompt here. What comes back (a refresh token, or that password) is kept as a
Keychain item named "Homecoming mail", one per account. It's never printed, logged, put in a file or passed as a
command's argument: it goes to macOS's `security` tool on standard input, which no other program can list.

Google and Microsoft ask which app is signing in. The app is one you register yourself: its client id (and Google's
client secret, which for a desktop app isn't one) is kept in the Keychain with the token.
  Google     a Google Cloud project with the Gmail API on and an OAuth client of type Desktop app. While the project is in
             Testing, Google ends sign-ins after 7 days; In production, unverified, it doesn't, for up to 100 users.
  Microsoft  a Microsoft Entra app registration for organizations and personal Microsoft accounts, platform "Mobile and
             desktop", redirect http://localhost, delegated permission Mail.Read. A work or school can refuse it.
Both are asked for read-only access to mail: neither token can send, change or delete anything."""

import base64
import getpass
import json
import re
import subprocess
import time

SERVICE = "Homecoming mail"
PIECE = 2400  # `security -i` reads a line of at most 4096 bytes: a longer secret is kept in pieces
GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
GRAPH_SCOPES = ["Mail.Read"]  # msal adds offline_access (to stay signed in) itself
# Mail services that only take a password over IMAP: the host, and where you make the app password.
IMAP_HOSTS = {
    "icloud": ("imap.mail.me.com", "account.apple.com > Sign-In and Security > App-Specific Passwords"),
    "yahoo": ("imap.mail.yahoo.com", "login.yahoo.com/account/security > Generate app password"),
    "aol": ("imap.aol.com", "login.aol.com/account/security > Generate app password"),
    "fastmail": ("imap.fastmail.com", "Fastmail > Settings > Privacy & Security > App passwords (read-only IMAP)"),
    "gmail_imap": ("imap.gmail.com", "myaccount.google.com/apppasswords (needs 2-Step Verification)"),
}


class SignInError(Exception):
    """Said plainly to the user: what went wrong signing in, and what to do."""


# ---------------------------------------------------------------- the Keychain
def _name(account, n=1):
    if not re.fullmatch(r"[\w.@+-]{1,120}", account or ""):
        raise SignInError(f"an account's name is letters, digits and . _ @ + - only, not {account!r}")
    return account if n == 1 else f"{account}#{n}"


def _read(item):
    r = subprocess.run(["security", "find-generic-password", "-s", SERVICE, "-a", item, "-w"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else None


def _write(lines):
    r = subprocess.run(["security", "-i"], input="".join(lines), capture_output=True, text=True)
    return r.returncode == 0


def keychain_get(account):
    """What's kept for an account (a dict), or None: nothing kept, or the Keychain said no."""
    first = _read(_name(account))
    m = re.fullmatch(r"(\d+):(.*)", first or "")
    if not m:
        return None
    pieces = [m.group(2)] + [_read(_name(account, n)) or "" for n in range(2, int(m.group(1)) + 1)]
    try:
        value = json.loads(base64.b64decode("".join(pieces)))
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def keychain_set(account, value):
    """Keep a dict for an account, replacing what was kept. In base64, so nothing in it can end the line it's sent on."""
    before = re.fullmatch(r"(\d+):.*", _read(_name(account)) or "")
    blob = base64.b64encode(json.dumps(value).encode()).decode()
    pieces = [blob[i:i + PIECE] for i in range(0, len(blob), PIECE)] or [""]
    pieces[0] = f"{len(pieces)}:{pieces[0]}"
    lines = [f'add-generic-password -U -s "{SERVICE}" -a "{_name(account, n)}" -w {p}\n' for n, p in enumerate(pieces, 1)]
    lines += [f'delete-generic-password -s "{SERVICE}" -a "{_name(account, n)}"\n'
              for n in range(len(pieces) + 1, int(before.group(1)) + 1 if before else 0)]
    if not _write(lines) or keychain_get(account) != value:
        raise SignInError("the Keychain didn't keep the sign-in (was it locked, or the prompt refused?)")


def keychain_delete(account):
    before = re.fullmatch(r"(\d+):.*", _read(_name(account)) or "")
    if before:
        _write([f'delete-generic-password -s "{SERVICE}" -a "{_name(account, n)}"\n' for n in range(1, int(before.group(1)) + 1)])


# ---------------------------------------------------------------- Google
def google_sign_in(client_file):
    """Opens Google's sign-in page in your browser and waits for it to come back to this Mac. client_file: the OAuth
    client (type "Desktop app") downloaded from your own Google Cloud project. -> what to keep."""
    from google_auth_oauthlib.flow import InstalledAppFlow
    try:
        with open(client_file, encoding="utf-8") as f:
            client = json.load(f)["installed"]
    except (OSError, ValueError, KeyError, TypeError):
        raise SignInError(f"{client_file} isn't a Desktop app OAuth client downloaded from Google Cloud") from None
    flow = InstalledAppFlow.from_client_config({"installed": client}, scopes=[GMAIL_SCOPE])
    creds = flow.run_local_server(port=0, open_browser=True, access_type="offline", prompt="consent",
                                  authorization_prompt_message="Sign in to Google in the browser window that just opened.",
                                  success_message="Signed in. You can close this tab and go back to the terminal.")
    if not creds.refresh_token:
        raise SignInError("Google didn't give a way to stay signed in; try again and allow the access it lists")
    return {"kind": "google", "client_id": client["client_id"], "client_secret": client.get("client_secret"),
            "token_uri": client.get("token_uri") or "https://oauth2.googleapis.com/token", "refresh_token": creds.refresh_token}


def google_token(secret):
    """A token good for about an hour, from what the sign-in kept. -> (token, when it runs out, what to keep now)."""
    from google.auth.exceptions import RefreshError
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    creds = Credentials(None, refresh_token=secret["refresh_token"], client_id=secret["client_id"],
                        client_secret=secret.get("client_secret"), token_uri=secret["token_uri"], scopes=[GMAIL_SCOPE])
    try:
        creds.refresh(Request())
    except RefreshError:
        raise SignInError("Google no longer takes this sign-in (access taken away, the password changed, or the Google "
                          "Cloud project is still in Testing, where sign-ins last 7 days): sign in again") from None
    return creds.token, time.time() + 3000, secret


# ---------------------------------------------------------------- Microsoft
def _microsoft(secret):
    import msal
    cache = msal.SerializableTokenCache()
    if secret.get("cache"):
        cache.deserialize(secret["cache"])
    app = msal.PublicClientApplication(secret["client_id"], authority=f"https://login.microsoftonline.com/{secret.get('tenant') or 'common'}",
                                       token_cache=cache)
    return app, cache


def microsoft_sign_in(client_id, tenant="common"):
    """Opens Microsoft's sign-in page in your browser and waits for it to come back to this Mac. client_id: the
    Application (client) ID of the app you registered in Microsoft Entra. -> (what to keep, the address signed in)."""
    secret = {"kind": "microsoft", "client_id": client_id, "tenant": tenant}
    app, cache = _microsoft(secret)
    r = app.acquire_token_interactive(GRAPH_SCOPES, prompt="select_account")
    if "access_token" not in r:
        raise SignInError(f"Microsoft didn't sign you in: {r.get('error_description') or r.get('error') or 'no reason given'}")
    return {**secret, "cache": cache.serialize()}, (r.get("id_token_claims") or {}).get("preferred_username")


def microsoft_token(secret):
    """-> (token, when it runs out, what to keep now: Microsoft hands a new refresh token each time)."""
    app, cache = _microsoft(secret)
    accounts = app.get_accounts()
    r = app.acquire_token_silent(GRAPH_SCOPES, account=accounts[0]) if accounts else None
    if not r or "access_token" not in r:
        raise SignInError("Microsoft no longer takes this sign-in (access taken away, or not used for 90 days): sign in again")
    return r["access_token"], time.time() + min(int(r.get("expires_in") or 3000), 3000), {**secret, "cache": cache.serialize()}


# ---------------------------------------------------------------- a password (IMAP)
def password_sign_in(host, user, port=993):
    """Asks for the app password at a prompt that doesn't show it. -> what to keep."""
    password = getpass.getpass(f"App password for {user} on {host} (not shown, kept in the Keychain): ").strip()
    if not password:
        raise SignInError("no password given")
    return {"kind": "password", "host": host, "port": port, "user": user, "password": password.replace(" ", "") if "gmail" in host else password}


class Token:
    """A service's token, asked for again a few minutes before it runs out; what the service hands back to keep
    (Microsoft's next refresh token) goes to the Keychain as it changes."""

    def __init__(self, account, secret=None, refresh=None):
        self.account = account
        self.secret = secret or keychain_get(account)
        if not self.secret:
            raise SignInError(f"no sign-in kept for {account}: add it again (mail_sync.py add)")
        self.refresh = refresh or {"google": google_token, "microsoft": microsoft_token}[self.secret["kind"]]
        self.token, self.until = None, 0

    def __call__(self):
        if time.time() > self.until - 300:
            self.token, self.until, secret = self.refresh(self.secret)
            if secret != self.secret:
                keychain_set(self.account, secret)
                self.secret = secret
        return self.token
