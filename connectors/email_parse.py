"""RFC 822 email -> normalized record fields. Shared by Mail.app (.emlx) and Takeout (.mbox)."""

import csv
import datetime as dt
import email
import email.message
import email.policy
import email.utils
import hashlib
import html
import re
from xml.etree import ElementTree

import common
from identity import is_me_email

MAX_TEXT = 40_000  # of a mail's text in all: its subject, its body, a mail forwarded inside it
MAX_BODY = 30_000  # of one body
MAX_PEOPLE = 30  # of the people a mail is to (participants, meta.to)
MAX_ATTACHMENTS = 20  # of its attachments' names

# Mail folders, by name (Mail.app's own and a mailbox export's): mail in these is the user's own...
SENT_FOLDERS = {"sent", "sent items", "sent messages", "sent mail"}
# ...and mail in these is kept, but tagged meta.tier so searches can leave it out: junk can hide real mail, and
# deleted mail is mail the user received or wrote.
SKIP_FOLDERS = {"junk", "junk email", "spam", "trash", "deleted items", "deleted messages", "outbox"}
TIER_OF_FOLDER = {"junk": "spam", "junk email": "spam", "spam": "spam", "trash": "deleted", "deleted items": "deleted",
                  "deleted messages": "deleted", "outbox": "unsent"}

# Gmail's own labels (X-Gmail-Labels) that say a mail is yours, in the bin or spam. A Takeout writes them in the
# account's language, as Gmail shows them ("Messages envoyés"): English (Bin in British English), German, Spanish,
# French, Italian, Portuguese, Dutch, Japanese.
SENT_LABELS = {"Sent", "Gesendet", "Enviados", "Messages envoyés", "Posta inviata", "E-mails enviados", "Verzonden", "送信済みメール"}
TRASH_LABELS = {"Trash", "Bin", "Papierkorb", "Papelera", "Corbeille", "Cestino", "Lixeira", "Lixo", "Prullenbak", "ゴミ箱"}
SPAM_LABELS = {"Spam", "迷惑メール"}

QUOTE_START = re.compile(r"^(On .{5,200} wrote:|-----Original Message-----|From: .+\nSent: |_{20,})", re.M)


DIVIDER = re.compile(r"_{20,}\s*\n\s*\W{0,2}(?:From|Von|De|Da|Van):", re.M)  # Outlook's line over the mail it answers; else a line of your own


def own_words(text):
    """A mail's text without the earlier mail in it: from "-----Original Message-----" (or a header block) on, and the lines quoted
    with ">". Answers written between or under the lines quoted are its own."""
    out, at = [], 0
    for m in QUOTE_START.finditer(text):
        if m.start() < at or m.start() == 0 and not m[0].startswith("On "):
            continue
        if m[0].startswith("_") and not DIVIDER.match(text, m.start()):
            continue
        out.append(text[at:m.start()])
        at = m.end()
        if m[0].startswith("On ") and re.match(r"\s*\n(?:[ \t]*\n)*[ \t]*>", text[at:at + 400]):
            continue  # what it quotes is marked, line by line: what isn't is new
        at = len(text)
        break
    whole = "".join(out) + text[at:]
    return "\n".join(x for x in whole.splitlines() if not x.startswith(">")).strip()


def html_to_text(s):
    s = re.sub(r"(?is)<(script|style|head).*?</\1>", " ", s)
    s = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</tr>|</li>", "\n", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return re.sub(r"[ \t\xa0]+", " ", re.sub(r"\n\s*\n+", "\n\n", s)).strip()


def decode(b):
    """Bytes of text whose charset isn't known (or is wrong): UTF-8, else Windows' Latin-1, as most such mail is."""
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return b.decode("cp1252", "replace")


def body_text(msg, what=None, record=None):
    """A mail's own words: its plain text (else its HTML's), without what it quotes of earlier mail. what: the mail's
    id, for the record of what was cut (record(reason, what, ...), common.left_out when not given; no id, no record)."""
    record = (record or common.left_out) if what else (lambda *a, **k: None)
    text = ""
    for kind in ("plain", "html"):
        try:
            part = msg.get_body(preferencelist=(kind,))
        except (KeyError, LookupError, ValueError, AssertionError):
            part = msg
        text = part_text(part) if part is not None else ""
        if text.strip():  # some mail's plain part is blank, and all it says is in the HTML
            break
    whole = len(text.strip())
    text = own_words(text)
    if len(text) < whole:  # the earlier mail it quotes ("On ... wrote:" and after, lines starting ">"): not kept with this one
        record("quoted_earlier_mail_cut", what, cut=True, chars=whole - len(text))
    if len(text) > MAX_BODY:
        record("text_cut", what, cut=True, chars=len(text) - MAX_BODY, detail="body")
    return text[:MAX_BODY]


def part_text(part):
    """One part's text: its words, when it's HTML."""
    try:
        text = part.get_content()
        if part.get_content_charset() in (None, "us-ascii") and "\ufffd" in text:
            # 8-bit text that never said its charset (old mail, Windows' mostly): read as ASCII, each é was lost
            payload = part.get_payload(decode=True)
            text = decode(payload) if isinstance(payload, bytes) else text
    except (KeyError, LookupError, ValueError, AssertionError):  # a charset Python doesn't know: the part's own bytes
        payload = part.get_payload(decode=True) or b""
        text = decode(payload) if isinstance(payload, bytes) else str(payload)
    return html_to_text(text) if part.get_content_type() == "text/html" else text


def forwarded(msg, what=None, record=None):
    """A mail forwarded as an attachment (message/rfc822, what Outlook and Mail's "Forward as Attachment" send): who
    wrote it, its subject and its words, which are in no other part. Not a bounce's copy of the mail that bounced.
    what, record: as body_text's."""
    record = (record or common.left_out) if what else (lambda *a, **k: None)
    inside = [p for p in msg.walk() if p.get_content_type() == "message/rfc822"] if msg.is_multipart() else []
    if msg.get_content_type() == "multipart/report":
        if inside:
            record("bounced_mail_copy_not_kept", what, cut=True, files=len(inside))
        return ""
    for n, p in enumerate(inside):
        try:
            inner = p.get_content()
            head = [f"Forwarded: {inner.get('From') or ''} {inner.get('Subject') or ''}".strip()]
            text = "\n".join([*head, body_text(inner, what, record)]).strip()
        except (KeyError, LookupError, ValueError, AssertionError, AttributeError, TypeError, IndexError) as e:
            record("could_not_be_read", what, cut=True, detail=f"a mail forwarded inside it: {type(e).__name__}")
            continue
        if len(inside) > n + 1:  # only the first one that can be read is kept
            record("more_forwarded_mails_not_kept", what, cut=True, files=len(inside) - n - 1)
        return text
    return ""


def olm_message(raw):
    """A message in an Outlook for Mac archive (.olm, a zip): an XML file of its own (<emails><email>...), as RFC 822
    bytes for parse(): who it's from and to, its subject, its time (written without a zone, taken as UTC), its body
    (HTML, or plain text) and its attachments' names."""
    root = ElementTree.fromstring(raw)
    m = root if root.tag == "email" else root.find("email")
    if m is None:
        raise ValueError("no <email> in it")
    one = lambda s: re.sub(r"[\r\n]+", " ", s or "").strip()  # noqa: E731 - a header is one line

    def people(tag):
        return ", ".join(email.utils.formataddr((one(a.get("OPFContactEmailAddressName")), one(a.get("OPFContactEmailAddressAddress"))))
                         for a in m.iterfind(f"{tag}/emailAddress") if a.get("OPFContactEmailAddressAddress"))
    msg = email.message.EmailMessage()
    for header, tag in (("From", "OPFMessageCopyFromAddresses"), ("To", "OPFMessageCopyToAddresses"),
                        ("Cc", "OPFMessageCopyCCAddresses"), ("Message-ID", "OPFMessageCopyMessageID"),
                        ("Subject", "OPFMessageCopySubject")):
        v = people(tag) if tag.endswith("Addresses") else one(m.findtext(tag))
        if v:
            msg[header] = v
    if "From" not in msg and people("OPFMessageCopySenderAddress"):
        msg["From"] = people("OPFMessageCopySenderAddress")
    try:
        when = dt.datetime.fromisoformat(one(m.findtext("OPFMessageCopySentTime") or m.findtext("OPFMessageCopyReceivedTime")))
        msg["Date"] = email.utils.format_datetime(when if when.tzinfo else when.replace(tzinfo=dt.timezone.utc))
    except ValueError:
        pass
    body, plain = m.findtext("OPFMessageCopyHTMLBody") or "", m.findtext("OPFMessageCopyBody") or ""
    html_body = body or (plain if re.search(r"<(html|body|div|p|br)\b", plain, re.I) else "")
    msg.set_content(html_body or plain, subtype="html" if html_body else "plain")
    for a in m.iterfind("OPFMessageCopyAttachmentList/messageAttachment"):
        kind = (a.get("OPFAttachmentContentType") or "application/octet-stream").split("/", 1)
        msg.add_attachment(b"", maintype=kind[0], subtype=kind[1] if len(kind) > 1 else "octet-stream",
                           filename=one(a.get("OPFAttachmentName")) or "attachment")
    return msg.as_bytes()


def gmail_labels(s):
    """X-Gmail-Labels as a list: names separated by commas, one with a comma in it in quotes."""
    return [x.strip() for x in next(csv.reader([s], skipinitialspace=True), []) if x.strip()] if s else []


def eight_bit_headers(raw):
    """Headers written in raw 8-bit, not encoded (old mail): Python reads them as UTF-8, so headers that aren't are
    turned from Windows' Latin-1 into UTF-8 first. The body is left as it is."""
    probe = raw[:1 << 20]  # the headers end well before (a body's attachment can be MBs)
    end = min((i for i in (probe.find(b"\r\n\r\n"), probe.find(b"\n\n")) if i >= 0), default=len(probe))
    head = raw[:end]
    if head.isascii():
        return raw
    try:
        head.decode("utf-8")
        return raw
    except UnicodeDecodeError:
        return head.decode("cp1252", "replace").encode("utf-8") + raw[end:]


EMPTIED = "X-Homecoming-Left-Out"  # on an attachment a synced mail's store emptied (mail_store.slim): the bytes it held


def held(part):
    """How many bytes an attachment holds as it is in the mail (encoded): what its header says, for one emptied since."""
    said = re.match(r"\d+", str(part.get(EMPTIED, "") or ""))
    payload = part.get_payload()
    return int(said.group()) if said else len(payload) if isinstance(payload, (str, bytes)) else 0


def unrecorded(*a, **k):
    """parse's record, for a caller that reads a mail only to know which it is and isn't writing it: nothing is recorded."""


def made_id(raw, msg):
    """An id for a mail with none: its start and, when it's a long one, its words too (two can begin alike and end otherwise).
    Not its attachments, which a synced mail's store empties."""
    try:
        words = (msg.get_body(preferencelist=("plain", "html")) or msg).get_payload(decode=True) or b""
    except (KeyError, LookupError, ValueError, AssertionError, AttributeError):
        words = b""
    return hashlib.sha1(raw[:4096] + (words if len(words) > 2048 else b"")).hexdigest()


def conversation(msg, mid, subject):
    """The conversation a mail is in, when its service gave it no id: the first mail it answers (References names them all, oldest
    first; else In-Reply-To), or itself when it starts one. A reply that names none goes by its subject."""
    named = re.findall(r"<[^<>\s]+>", f"{msg.get('References') or ''} {msg.get('In-Reply-To') or ''}")
    if named:
        return named[0]
    bare = re.sub(r"^((re|fwd?|aw):\s*)+", "", subject, flags=re.I).lower()
    return bare if bare != subject.lower() or not msg.get("Message-ID") else mid


def mail_time(msg):
    """When a mail was sent, in UTC: its Date, else when it arrived (the first Received line). A Date at -0000 is UTC
    (RFC 5322); one with no zone at all stays as written."""
    def when(v):
        try:
            date = email.utils.parsedate_to_datetime(str(v).strip())
        except (TypeError, ValueError, IndexError):
            return None
        if not date.tzinfo and "-0000" in str(v):
            date = date.replace(tzinfo=dt.timezone.utc)
        return date.astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z") if date.tzinfo else date.isoformat()
    ts = when(msg.get("Date"))
    if ts:
        return ts
    received = next((str(r) for r in msg.get_all("Received") or [] if ";" in str(r)), None)
    return when(received.rsplit(";", 1)[-1]) if received else None


def parse(raw, record=None):
    """bytes -> dict of record fields (id, ts, author, is_me, participants, title, text, thread, meta).

    What is cut from the mail on the way (text past the caps, quoted earlier mail, attachments' contents, people past
    the first 30) is recorded as record(reason, the mail's id, ...): Writer.left_out's arguments. Not given, that's
    common.left_out (the source being written now). A caller that may yet drop the mail (a copy of one it has) passes
    its own and keeps what it's told until it knows."""
    record = record or common.left_out
    msg = email.message_from_bytes(eight_bit_headers(raw), policy=email.policy.default)
    mid = str(msg.get("Message-ID", "") or "").strip() or made_id(raw, msg)
    try:
        frm = email.utils.getaddresses([str(msg.get("From", ""))])
        to = email.utils.getaddresses([str(msg.get("To", "")), str(msg.get("Cc", ""))])
    except (TypeError, ValueError, IndexError) as e:
        frm, to = [], []
        record("could_not_be_read", mid, cut=True, detail=f"who it's from and to: {type(e).__name__}")
    sender_name, sender = (frm[0] if frm else ("", ""))
    ts = mail_time(msg)
    subject = str(msg.get("Subject", "") or "").strip()
    labels = str(msg.get("X-Gmail-Labels", "") or "")
    thread = str(msg.get("X-GM-THRID", "") or "") or conversation(msg, mid, subject)
    me = is_me_email(sender) or bool(SENT_LABELS & set(gmail_labels(labels)))
    to = [(n, a) for n, a in to if a]
    people = [n or a for n, a in to]
    if len(to) > MAX_PEOPLE:
        record("list_cut", mid, cut=True, detail=f"people it's to: only the first {MAX_PEOPLE} kept", rows=len(to) - MAX_PEOPLE)
    attached, named = (list(msg.iter_attachments()) if msg.is_multipart() else []), []
    if attached:  # an attachment is kept as its name: what's in it isn't read (its size as it is in the mail, encoded)
        named = [p.get_filename() for p in attached if p.get_filename()]
        size = sum(held(p) for p in attached)
        record("attachment_contents_not_kept", mid, cut=True, files=len(attached), bytes=size,
               **({"detail": f"{len(attached) - len(named)} with no name: not listed either"} if len(attached) > len(named) else {}))
        if len(named) > MAX_ATTACHMENTS:
            record("list_cut", mid, cut=True, detail=f"attachments' names: only the first {MAX_ATTACHMENTS} kept",
                   files=len(named) - MAX_ATTACHMENTS)
    text = "\n".join(x for x in (subject, body_text(msg, mid, record), forwarded(msg, mid, record)) if x)
    if len(text) > MAX_TEXT:
        record("text_cut", mid, cut=True, chars=len(text) - MAX_TEXT, detail="subject, body and forwarded mail together")
    return {
        "id": mid, "ts": ts, "author": "me" if me else (sender_name or sender), "is_me": me,
        "participants": people[:MAX_PEOPLE] or None, "title": subject, "thread": thread, "thread_name": subject,
        "text": text[:MAX_TEXT],
        "meta": {k: v for k, v in (("from", sender), ("to", [a for _, a in to][:MAX_PEOPLE]), ("labels", labels or None),
                                    ("attachments", named[:MAX_ATTACHMENTS] if msg.is_multipart() else None)) if v},
        "_labels": labels,
    }


# ---------------------------------------------------------------- one record, whatever route a mail came by
# How a mail was sorted (meta.category), in Gmail's words. Gmail gives a mail several ("Category Updates" and "Category
# Travel" for a booking): it takes the first of these it has, the more specific one. Apple's Mail sorts into personal,
# transactions, updates and promotions (mail_app.py). meta.category_by says whose sorting it is: gmail or apple_mail.
CATEGORIES = ("personal", "travel", "purchases", "bills", "updates", "forums", "social", "promotions")


def gmail_category(labels):
    """Gmail's own sorting of a mail, from its labels (["Inbox", "Category Updates", "Category Travel"] -> travel)."""
    have = {x[len("Category "):].lower() for x in labels if x.startswith("Category ")}
    return next((c for c in CATEGORIES if c in have), None)


def join_labels(labels):
    """Labels as X-Gmail-Labels writes them: separated by commas, one with a comma in it in quotes."""
    return ",".join(f'"{x}"' if "," in x else x for x in labels)


def message_key(mid):
    """A Message-ID as mail is matched by it across routes: without its angle brackets or the space around it."""
    return (mid or "").strip().strip("<>").strip()


def record(raw, *, route, account=None, provider=None, folder=None, role=None, labels=None, read=None, flagged=None,
           focused=None, thread=None, gone=False, category=None, sorted_by_mail=None, extra=None, left_out=None):
    """One mail's record, the same fields whatever brought it: a sync with the service (mail_sync.py: gmail_api, graph,
    imap), Mail on this Mac (mail_app) or a mailbox file (export). raw is the message; the rest is what its route
    knows about it and the message doesn't say:

      account, provider   whose mailbox, and which service's (gmail, outlook, icloud, yahoo, imap)
      folder              the folder it's in ("Inbox", "Archive/2019"); Gmail has labels instead
      role                what the service says the folder is, whatever it's called: sent, drafts, outbox, junk, trash
      labels              Gmail's labels by name, when the route was told them; None reads the export's X-Gmail-Labels
      read, flagged       as the service or Mail has it
      focused             Outlook's Focused (True) or Other (False)
      thread              the service's own conversation id, when it has one
      gone                the service no longer has it (deleted there since): kept, tagged as deleted mail is
      category            Apple Mail's sorting of this very message (mail_app.py, which knows its row)
      sorted_by_mail      Message-ID -> Apple Mail's category (mail_app.sorted_by_mail), for mail whose service has none
      extra               anything else its route knows, into meta as it is (Mail's last viewed time)
      left_out            what's told each thing cut from the mail (parse's record); not given, the source being written

    Yours: sent from one of your addresses, labeled Sent, or in a sent, drafts or outbox folder. meta.tier: spam or
    deleted by label, else by folder. meta.category: Gmail's own when the mail has one, else Apple Mail's."""
    rec = parse(raw, record=left_out)
    header = rec.pop("_labels")
    names = gmail_labels(header) if labels is None else [str(x) for x in labels if x]
    meta = rec["meta"]
    if labels is not None:
        meta.pop("labels", None)
        if names:
            meta["labels"] = join_labels(names)
    have = set(names)
    base = (folder or "").rsplit("/", 1)[-1].lower()
    tier = ("spam" if have & SPAM_LABELS or role == "junk" else "deleted" if have & TRASH_LABELS or role == "trash" else
            TIER_OF_FOLDER.get(base) or ("unsent" if role == "outbox" else "deleted" if gone else None))
    if tier:
        meta["tier"] = tier
    if have & SENT_LABELS or base in SENT_FOLDERS or base in ("drafts", "outbox") or role in ("sent", "drafts", "outbox"):
        rec["is_me"], rec["author"] = True, "me"
    if thread:
        rec["thread"] = str(thread)
    by = "gmail" if gmail_category(names) else "apple_mail"
    category = gmail_category(names) or category or (sorted_by_mail or {}).get(message_key(rec["id"]))
    meta.update({k: v for k, v in (("folder", folder), ("account", account), ("provider", provider), ("route", route),
                                    ("read", read), ("flagged", flagged or None), ("focused", focused),
                                    ("category", category), ("category_by", by if category else None)) if v is not None})
    meta.update({k: v for k, v in (extra or {}).items() if v is not None})
    return rec


# The line an mbox starts each message with: "From ", who or what sent it, and when, as mbox writers put it (Takeout:
# "From 1788000000000000001@xxx Sat Jan 13 18:57:09 +0000 2024"; Mail.app: "From a@b.com Mon Jan  1 00:00:00 2024").
SEPARATOR = re.compile(rb"From \S*\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*,?\s+(?:\d{1,2}\s+)?"
                       rb"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\s+(?:\d{1,4}\s+)?\d{1,2}:\d{2}")
# The headers a message starts with, for a separator dated some other way.
FIRST_HEADER = re.compile(rb"(?:Received|Return-Path|Delivered-To|Message-ID|MIME-Version|Date|From|X-[\w-]+):", re.I)
QUOTED_FROM = re.compile(rb">+From ")


def iter_mbox(fobj):
    """Stream messages (bytes) out of an mbox file object opened in binary mode. A body's own "From " lines aren't
    always quoted (">From "): only one like a separator starts a message, or one after a blank line that headers
    follow."""
    buf, pending, blank = None, None, True
    before = 0  # bytes ahead of the first "From " line: no message's
    for line in fobj:
        if pending is not None:  # an undated "From " line after a blank one: a separator if headers follow it
            if FIRST_HEADER.match(line):
                if buf:
                    yield b"".join(buf)
                buf = []
            else:
                buf.append(pending)
            pending = None
        if line.startswith(b"From "):
            if buf is None or SEPARATOR.match(line):
                if buf:
                    yield b"".join(buf)
                buf, blank = [], False
                continue
            if blank:
                pending = line
                continue
        if buf is not None:
            buf.append(line[1:] if line.startswith(b">") and QUOTED_FROM.match(line) else line)
        elif not line.isspace():
            before += len(line)
        blank = line.isspace()
    if before:
        common.left_out("mbox_lines_before_first_message", getattr(fobj, "name", None) or "a mailbox file", bytes=before)
    if pending is not None:
        buf.append(pending)
    if buf:
        yield b"".join(buf)
