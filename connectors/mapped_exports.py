"""Exports in formats no parser knows, read with a mapping: which files hold which kind of item, and which of
an item's fields are its time, text, title, author and thread.

A mapping is data, never code. The desktop app has Claude write one from the export's structure (field names
and shapes, plus example values only if the person allows it), runs it over the whole export to show what it
gets, and saves it once the person confirms: corpus/mappings/<folder>.json, for corpus/imports/<folder>/.
imports.py applies them before its catch-alls, so mapped files aren't also kept as generic records.

  {"service": "Wattpad", "version": 1, "items": [
     {"describe": "Stories you wrote", "file": "**/stories.json", "path": "stories", "kind": "post",
      "time": "createDate", "title": "title", "text": ["description", "tags"], "author": "me",
      "thread": "id", "url": "url", "id": "id"}]}

file: a glob matched against the path inside the export (and against the file name alone). path: dot path to
the list of items in the file ("" = the file itself; CSV files are lists of rows). author: a field, or "me"
for things the export's owner made. Any field can be a dot path ("user.name") and text takes a list. zone: "UTC"
when the export's times carry no zone but are UTC (TikTok's are); otherwise they're read as this Mac's time.
A rule with a path takes only that list: the rest of the file is still kept by imports.py's catch-all, so a
mapping that names a few lists loses nothing it doesn't name.

For CSV exports whose rows aren't all alike (the mappings the app ships, data/mappings/, use these):
  time: a list of fields, the first one filled in ("Date Read", then "Date Added"; a date of zeros, 0000-00-00, or with
    an unknown month or day, 2023-00-00, isn't). "Date + Time + TimeZone" is one time written in three columns. formats: strptime formats
    the time is in when it isn't ISO ("%Y/%m/%d"; Strava's "Jan 5, 2024, 3:12:45 PM"). One with no hour, minute or
    second reads a day ("%a %b %d 00:00:00 %Y": IMDb's old ctime is a date padded with midnight). One ending " %Z" has a
    zone's name last (PST, America/New_York). Numbers that could be either order (3/4/2024) are read in the order the rest of
    their column shows (a 17 is no month), else as the first of the formats that fits.
  where / unless: {field: [values]}: only the rows whose field is (or isn't) one of them ("" for empty: Netflix's
    viewing that isn't a trailer). A file read without a
    path is taken whole, so the rules on it should leave no row out between them.
  A CSV's cells may be split by commas, semicolons, tabs or bars, in UTF-8, UTF-16 or Windows-1252; a second column of the
    same name is "Distance (2)", and a table with no header has "Column 1", "Column 2"... (tables.py).
  header: the start of the line a CSV's header is on, quoted or not, for a file with more than one table (a
    Letterboxd list: the list, a blank line, then its films) or with lines before it (Venmo's statement). The table
    runs to the next blank line.
  omit: fields not kept in a record's meta.fields (Apple Music's IP address and device ids).
  html: fields whose values are markup (Evernote's note content): read as their words.
  needs: fields a row must have filled in (Venmo's balance rows have no ID: they aren't transactions).
  not: globs of paths the rule leaves to others (reviews.csv, but not likes/reviews.csv).
  "@file" as a field: the file's name without its extension (a list's films, by the list).
  mine: {field: [values]}: the rows that are yours though their author is a name (Snapchat's IsSender: True).
  path with "*": every value of an object or item of a list ("*" for Snapchat's chats, by friend;
    "chats.list.*.messages" for Telegram's), with "@key" and "@up.<field>" (a chat's name) as fields; "@root.<field>"
    is the file's. title, author, thread, thread_name, url and id take a list too: the first one filled in.
  deleted (on the mapping): globs of the paths whose items you deleted (Letterboxd's deleted/): meta.tier.
  overlap: true when the files can hold the same items (a bank's downloads, Jan-Mar then Feb-Apr). An item's id is then
    its rule's, its thread's and its id field's, not its file's (FITID is unique in its account), so one in two files
    is kept once, as the newest file has it (notes.in_another_file); a second in one file is another item (a bank that gave
    two one FITID).

XML files (MyAnimeList's list, Evernote's .enex) are read as JSON would be: an element is a dict of its children, a child's text as
the value, a tag that repeats a list ({"myinfo": {...}, "anime": [{...}, ...]}, so path "anime"). A .gz is read
unpacked (animelist_<time>_-_<id>.xml.gz), to no more than common.BOMB_RATIO times its size.

OFX, QFX and QBO files (a bank's or card's download for Quicken, QuickBooks or Money; OFX 1.x's SGML or 2.x's XML)
are read as {"BANKMSGSRSV1": [...], "CREDITCARDMSGSRSV1": [...]}: every STMTTRN in their statements, its fields as
the file names them (TRNTYPE, DTPOSTED, DTUSER, TRNAMT, FITID, NAME, MEMO, CHECKNUM...), with its statement's CURDEF
and "account", the account number's last four digits (the rest isn't kept). So path "BANKMSGSRSV1", id "FITID".
"""

import collections
import csv
import gzip
import hashlib
import html
import io
import json
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from fnmatch import fnmatch
from html.parser import HTMLParser
from pathlib import PurePosixPath
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import common
from common import CORPUS
from tables import COPY, Repeats, names_of, table, under_header
from tables import text_of as table_text

TABLES = (".csv", ".tsv", ".tab")
MAPPINGS = CORPUS / "mappings"
MAPPED = {}  # export path -> dot paths of the lists a mapping read there (the catch-all leaves those out: was_mapped)
SOURCES = set()  # the sources this run's mappings wrote: one whose mapping was taken out is removed (imports.py)
KINDS = {"post", "message", "comment", "note", "event", "reminder", "visit", "search", "purchase", "transaction",
         "trip", "media", "listen", "watch", "read", "review", "contact", "follow", "like", "photo", "document",
         "activity", "saved", "record"}
FIELDS = ("time", "title", "text", "author", "thread", "thread_name", "url", "id")
MAX_TITLE = 300  # characters of a title
MAX_FIELDS = 40  # of an item's fields kept with it (meta.fields)
MAX_VALUES = 30  # of a field's values, when it's a list of them
MAX_JSON_DEPTH = 100  # exports are trees of records; deeper input is left to the catch-all


def was_mapped(file, keys):
    """Whether a mapping read the list at these keys of a file. A path may name any key: "ChatHistory.*" is each chat."""
    def under(path):
        parts = path.split(".")
        return len(parts) == len(keys) and all(a in ("*", b) for a, b in zip(parts, keys))
    paths = MAPPED.get(file, ())
    return ".".join(keys) in paths or any(under(p) for p in paths if "*" in p)


def folder_key(folder):
    """The source a folder's mapped records go to: what imports.py's catch-alls would prefix with."""
    return re.sub(r"\W+", "_", folder.lower())


def load():
    if not MAPPINGS.is_dir():
        return {}
    out = {}
    for p in sorted(MAPPINGS.glob("*.json")):
        try:
            out[p.stem] = validate(json.loads(p.read_text()))
        except (ValueError, OSError):
            continue
    return out


def validate(m):
    """The mapping, cleaned: unknown keys dropped, kinds limited to KINDS. Raises ValueError if unusable."""
    if not isinstance(m, dict) or not isinstance(m.get("items"), list) or not m["items"]:
        raise ValueError("a mapping needs a list of items")
    items = []
    for r in m["items"]:
        if not isinstance(r, dict) or not isinstance(r.get("file"), str) or not r["file"].strip():
            raise ValueError("each item needs a file pattern")
        clean = {"file": r["file"].strip(), "path": str(r.get("path") or ""), "describe": str(r.get("describe") or r["file"])[:120],
                 "kind": r.get("kind") if r.get("kind") in KINDS else "record"}
        if str(r.get("zone") or "").upper() == "UTC":
            clean["zone"] = "UTC"
        if isinstance(r.get("header"), str) and r["header"].strip():
            clean["header"] = r["header"].strip()
        if r.get("overlap") is True:
            clean["overlap"] = True
        for k in ("formats", "not", "needs", "html", "omit"):
            if strings(r.get(k)):
                clean[k] = strings(r[k])
        vals = lambda v: [x for x in ([v] if isinstance(v, str) else v if isinstance(v, list) else []) if isinstance(x, str)]  # noqa: E731
        for k in ("where", "unless"):  # (and "mine", below); "" is a value: the field left empty
            if isinstance(r.get(k), dict):
                cond = {f: vals(v) for f, v in r[k].items() if isinstance(f, str) and vals(v)}
                if cond:
                    clean[k] = cond
        for k in FIELDS:
            v = r.get(k)
            if k == "time" and isinstance(v, list):
                v = strings(v)
                if v:
                    clean[k] = v[0] if len(v) == 1 else v
            elif k == "text":
                v = [v] if isinstance(v, str) else [x for x in v if isinstance(x, str)] if isinstance(v, list) else []
                if v:
                    clean[k] = v
            elif strings(v):  # a field, or a list of them: the first one filled in
                clean[k] = strings(v)[0] if len(strings(v)) == 1 else strings(v)
        if isinstance(r.get("mine"), dict):
            cond = {f: vals(v) for f, v in r["mine"].items() if isinstance(f, str) and vals(v)}  # ("": yours when no one is named)
            if cond:
                clean["mine"] = cond
        items.append(clean)
    out = {"service": str(m.get("service") or ""), "version": 1, "items": items}
    if strings(m.get("deleted")):
        out["deleted"] = strings(m["deleted"])
    return out


def strings(v):
    """A string or a list of them, as a list of the non-empty ones."""
    v = [v] if isinstance(v, str) else v if isinstance(v, list) else []
    return [x for x in v if isinstance(x, str) and x.strip()]


def get(obj, path):
    if isinstance(obj, dict) and path in obj:  # a name with a dot in it: Capital One's "Card No."
        return obj[path]
    for part in (path or "").split("."):
        if part == "":
            continue
        if isinstance(obj, dict):
            obj = obj.get(part)
        elif isinstance(obj, list) and part.isdigit() and int(part) < len(obj):
            obj = obj[int(part)]
        else:
            return None
    return obj


def unpacked(e):
    """A .gz's text, unpacked: no more than BOMB_RATIO times its packed size (at least 64 MB), or ValueError."""
    raw = e.read() if hasattr(e, "read") else e.text().encode("latin-1")
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as f:
        room = max(common.BOMB_RATIO * len(raw), 64 << 20)
        out = f.read(room + 1)
    if len(out) > room:
        raise ValueError("unpacks to many times its size")
    return out.decode("utf-8-sig", "replace")


def xml_data(text, left=None):
    """An XML file as dicts and lists: an element's children by tag (a repeated tag a list), a leaf its text."""
    # A DOCTYPE that only names its DTD (Evernote's <!DOCTYPE en-export SYSTEM "...dtd">) is fine: it isn't fetched.
    # One with declarations of its own ([...]) or any entity isn't read: no billion laughs.
    root = re.search(r"<[^?!]", text)  # where the root element starts: declarations can only come before it
    if re.search(r"<!DOCTYPE[^>]*\[|<!ENTITY", text[:root.start() if root else len(text)], re.I):
        raise ValueError("XML that declares entities isn't read")

    attributes = set()

    def conv(el):
        attributes.update(el.keys())
        if not len(el):
            return (el.text or "").strip()
        out = {}
        for c in el:
            out.setdefault(c.tag, []).append(conv(c))
        return {k: v[0] if len(v) == 1 else v for k, v in out.items()}
    try:
        data = conv(ET.fromstring(text.lstrip("\ufeff").encode("utf-8")))
    except ET.ParseError as x:
        raise ValueError(str(x)) from x
    if attributes and left:  # only elements and their text are read: <note id="7"> keeps no id
        left("xml_attributes_not_read", cut=True, detail=", ".join(sorted(attributes)[:8]))
    return data


# Where an OFX file's transactions are: (message set, its statements, the account they're of).
OFX_STATEMENTS = (("BANKMSGSRSV1", "STMTTRNRS.STMTRS", "BANKACCTFROM"), ("CREDITCARDMSGSRSV1", "CCSTMTTRNRS.CCSTMTRS", "CCACCTFROM"))


def ofx_text(e):
    """An OFX file's text: Windows-1252 when its 1.x header says CHARSET:1252 (and not ENCODING:UTF-8), else UTF-8
    (2.x's always is), else Windows-1252."""
    if not hasattr(e, "read"):
        return e.text()
    raw = e.read()
    start = re.search(rb"<OFX[\s>]", raw, re.I)
    head = raw[:start.start() if start else 2000]
    if re.search(rb"CHARSET:\s*1252", head, re.I) and not re.search(rb"ENCODING:\s*UTF-?8", head, re.I):
        return raw.decode("cp1252", "replace")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("cp1252", "replace")


def ofx_time(v):
    """An OFX date as ISO: 20260305 -> 2026-03-05, 20260305120000.000[-5:EST] -> 2026-03-05T12:00:00-05:00. A time
    with no zone stays zoneless, this Mac's time: the spec says GMT, but a bank's 050000 is often midnight in New
    York, so the day stays the day. A time of 00:00:00 is a day too: a bank writing one, which read in its zone
    would be the evening before west of it. Anything else as it is."""
    m = re.fullmatch(r"(\d{4})(\d\d)(\d\d)(?:(\d\d)(\d\d)(\d\d)?)?(?:[.:]\d+)?\s*(?:\[\s*(?:([+-]?)(\d+)(?:\.(\d+))?)?\s*(?::[^\]]*)?\])?",
                     str(v).strip())
    if not m:
        return v
    y, mo, d, h, mi, s, sign, oh, om = m.groups()
    if not h or h + mi + (s or "00") == "000000":
        return f"{y}-{mo}-{d}"
    t = f"{y}-{mo}-{d}T{h}:{mi}:{s or '00'}"
    if oh is None:
        return t
    return t + f"{sign or '+'}{int(oh):02}:{int(om or 0):02}"  # [-5:EST], [0:GMT], [+5.30:IST], [+5.45:NPT]


def ofx_data(text, left=None):
    """An OFX, QFX or QBO file's transactions, by message set (see the top). The header before <OFX> (OFXHEADER:100
    and its lines, or <?xml?><?OFX?>) is passed over. In 1.x's SGML a leaf's value runs to the next tag and its end
    tag may be left out; an aggregate's end tag isn't. A tag with no value that's never closed (a bank's empty <MEMO>)
    is an empty leaf: what came after it goes back beside it."""
    start = re.search(r"<OFX[\s>]", text, re.I)
    if not start:
        raise ValueError("not an OFX file")
    body = re.sub(r"<!--.*?-->", "", text[start.start():], flags=re.S)
    body = re.sub(r"<!\[CDATA\[(.*?)\]\]>", lambda m: html.escape(m.group(1), quote=False), body, flags=re.S)
    top = []
    stack = [("", top)]  # the aggregates open: (tag, its children, each (tag, value) or (tag, children))
    opened = collections.Counter()  # how many of each tag are open in stack: an end tag's check, without a walk down it
    # [^<>], not [^>]: a "<" that's never closed is passed over, not looked past to the end of the file at every one
    for end, tag, closed, value in re.findall(r"<(/?)([\w.]+)[^<>]*?(/?)>([^<]*)", body):
        tag = tag.upper()
        if end:
            if opened[tag]:  # (else a leaf's end tag: 2.x's, or 1.x's when it has them)
                while stack[-1][0] != tag:
                    t, kids = stack.pop()
                    opened[t] -= 1
                    stack[-1][1][-1] = (t, "")
                    stack[-1][1].extend(kids)
                stack.pop()
                opened[tag] -= 1
        elif closed or value.strip():
            stack[-1][1].append((tag, html.unescape(value.strip())))
        else:
            stack[-1][1].append((tag, []))
            stack.append((tag, stack[-1][1][-1][1]))
            opened[tag] += 1

    def conv(kids):
        out = {}
        for t, v in kids:
            out.setdefault(t, []).append(v if isinstance(v, str) else conv(v) if v else "")
        return {k: v[0] if len(v) == 1 else v for k, v in out.items()}

    def under(x, path):  # every aggregate at a dot path, any step of it repeated (two accounts' STMTTRNRS)
        xs = [x]
        for part in path.split("."):
            xs = [y for x in xs if isinstance(x, dict) for y in (x[part] if isinstance(x.get(part), list) else [x.get(part)])]
        return [x for x in xs if isinstance(x, dict)]
    tree, out = conv(top), {}
    for msgs, statements, acct in OFX_STATEMENTS:
        for st in under(tree, f"OFX.{msgs}.{statements}"):
            digits = re.sub(r"\D", "", str(get(st, f"{acct}.ACCTID") or ""))
            last4 = digits[-4:]
            if len(digits) > 4 and left:
                left("account_number_last_four_digits_kept", cut=True, tally=True)
            for t in under(st, "BANKTRANLIST.STMTTRN"):
                out.setdefault(msgs, []).append({**{k: ofx_time(v) if k.startswith("DT") else v for k, v in t.items()},
                                                 **({"CURDEF": st["CURDEF"]} if st.get("CURDEF") else {}),
                                                 **({"account": last4} if last4 else {})})
    return out


def json_data(text):
    """JSON with a fixed nesting limit, independent of the Python decoder's recursion limit."""
    data = json.loads(text)
    stack = [iter((data,))]
    while stack:
        try:
            value = next(stack[-1])
        except StopIteration:
            stack.pop()
            continue
        if isinstance(value, (dict, list)):
            if len(stack) > MAX_JSON_DEPTH:
                raise ValueError("JSON is nested too deeply")
            stack.append(iter(value.values() if isinstance(value, dict) else value))
    return data


def parse(e, header=None, left=None, tables=None, fields=()):
    """An export file as data. fields: the columns a rule reads (tables.py's table). left(reason, ...): told what of the file isn't read. tables: a dict that gets, for a CSV
    read by its header, its lines and the places of the ones read (so the lines in no table can be counted)."""
    name = e.path.lower()
    text = None
    if name.endswith(".gz"):
        name, text = name[:-3], unpacked(e)
    if name.endswith((".ofx", ".qfx", ".qbo")):
        return ofx_data(text if text is not None else ofx_text(e), left)
    if name.endswith((".xml", ".enex")):
        return xml_data(text if text is not None else e.text(), left)
    if name.endswith(TABLES):
        text = (text if text is not None else table_text(e)).lstrip("\ufeff").replace("\x00", "")
        if header:  # one table of several: from its header line to the next blank line
            if tables is not None:
                tables.setdefault("lines", text.splitlines())
                tables.setdefault("read", set())
            got = under_header(text, header)
            if got is None:
                return []
            rows, lines = got
            if tables is not None:
                tables["read"].update(lines)
            names = names_of(rows[0], len(rows[0]))
            return [{**dict.fromkeys(names), **dict(zip(names, r)), **({None: r[len(names):]} if len(r) > len(names) else {})} for r in rows[1:]]
        rows, before, _ = table(text, fields)
        if tables is not None:
            tables["whole"] = True
        if before and left:
            left("lines_above_the_table_not_read", cut=True, rows=len(before))
        return rows
    text = text if text is not None else e.text()
    if name.endswith(".js"):  # window.YTD.x.part0 = [...] and friends
        text = text[text.find("=") + 1:] if re.match(r"^\s*[\w.$\[\]'\"]+\s*=", text) else text
    return json_data(text)


def scalar(v):
    if isinstance(v, (str, int, float, bool)):
        return v
    if isinstance(v, list) and all(isinstance(x, (str, int, float)) for x in v):
        return ", ".join(str(x) for x in v[:MAX_VALUES])
    if isinstance(v, list) and v and all(isinstance(x, str) or isinstance(x, dict) and isinstance(x.get("text"), str) for x in v):
        return "".join(x if isinstance(x, str) else x["text"] for x in v)  # Telegram's text: plain parts and {type, text} ones
    return None


def field(it, f, path, ctx=None):
    """An item's field, by dot path. "@file": the name of the file it's in; "@key": the key or place its list had
    where the path has a "*"; "@up.<field>": the item that list is in (a Telegram chat); "@root.<field>": the file's."""
    ctx = ctx or {}
    if f == "@file":
        return PurePosixPath(path).stem
    if f == "@key":
        return ctx.get("key")
    for prefix, obj in (("@up.", ctx.get("up")), ("@root.", ctx.get("root"))):
        if f.startswith(prefix):
            return get(obj, f[len(prefix):])
    return get(it, f)


class _Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []

    def handle_starttag(self, tag, attrs):
        if tag in ("br", "div", "p", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"):
            self.out.append("\n")

    def handle_data(self, data):
        self.out.append(data)


def html_text(v):
    """A field that's a page or a note's markup (Evernote's ENML), as its words: tags out, &nbsp; and friends read."""
    if not isinstance(v, str) or "<" not in v:
        return v
    p = _Text()
    try:
        p.feed(re.sub(r"<\?xml[^>]*\?>|<!DOCTYPE[^>]*>", "", v))
        p.close()
    except Exception:  # noqa: BLE001 - markup too broken to read: as it was
        return v
    return re.sub(r"[ \t\xa0]+", " ", re.sub(r"\s*\n\s*", "\n", "".join(p.out))).strip()


def value(it, f, path, ctx, rule):
    """A field's scalar value, its markup read as words when the rule says it's HTML."""
    v = scalar(field(it, f, path, ctx))
    return html_text(v) if f in rule.get("html", ()) else v


def first(it, fs, path, ctx, rule=None):
    """The first of the fields (one or a list) filled in, as a scalar."""
    for f in [fs] if isinstance(fs, str) else fs or []:
        v = value(it, f, path, ctx, rule or {})
        if v not in (None, ""):
            return v
    return None


def items_at(data, path):
    """(item, context) for every item at a dot path. A "*" part is every value of an object (Snapchat's chats, by
    friend) or every item of a list (Telegram's chats, each with its messages): the items under each have its key as
    "@key" and it as "@up"."""
    def walk(obj, parts, ctx):
        if not parts:
            scalar_under_star = "key" in ctx and obj not in (None, "") and not isinstance(obj, (list, dict))
            for x in obj if isinstance(obj, list) else [obj] if isinstance(obj, dict) or scalar_under_star else []:
                yield x, ctx  # a plain value under a "*" (Tinder's opens by day: {"2024-01-05": 3}) is an item, "value"
            return
        if parts[0] != "*":
            yield from walk(get(obj, parts[0]), parts[1:], ctx)
            return
        pairs = obj.items() if isinstance(obj, dict) else enumerate(obj) if isinstance(obj, list) else ()
        for k, v in pairs:
            yield from walk(v, parts[1:], {**ctx, "key": str(k), "up": v if isinstance(v, dict) else obj})
    yield from walk(data, [x for x in (path or "").split(".") if x], {"root": data})


def picked(rule, it, path, ctx=None, keys=("needs", "where", "unless")):
    """Whether a row is one of the rule's: its needs, where and unless (or, with keys=("mine",), whether it's yours)."""
    norm = lambda f: str(scalar(field(it, f, path, ctx)) if scalar(field(it, f, path, ctx)) is not None else "").strip()
    if keys == ("mine",):
        return bool(rule.get("mine")) and all(norm(f) in v for f, v in rule["mine"].items())
    return all(norm(f) for f in rule.get("needs", [])) and all(norm(f) in v for f, v in rule.get("where", {}).items()) and \
        not any(norm(f) in v for f, v in rule.get("unless", {}).items())


def zone_named(name):
    """A zone by its name (America/New_York) or its short one (PST), else None."""
    from imports import ZONES
    if name.upper() in ZONES:
        return timezone(timedelta(minutes=ZONES[name.upper()]))
    try:
        return ZoneInfo(name) if "/" in name else None
    except (ValueError, KeyError, ZoneInfoNotFoundError, OSError):
        return None


def day_orders(rule, rows):
    """{time field: whether its column writes 17/03/2024, the day first (True), or 3/17/2024 (False)}, for those that show it."""
    from imports import day_first
    out = {}
    for f in strings(rule.get("time")):
        order = day_first(v for it in rows if isinstance(it, dict) for v in [str(it.get(f) or "").strip().split(" ")[0]] if v)
        if order is not None:
            out[f] = order
    return out


def time_of(rule, it, path, ctx=None, orders=None):
    """The first of the rule's time fields filled in, in the rule's formats when it isn't ISO, marked UTC if the
    export's times are. orders: day_orders'."""
    from imports import numbers_time
    for f in ([rule["time"]] if isinstance(rule["time"], str) else rule["time"]):
        v = field(it, f, path, ctx)
        if v is None and " + " in f:
            v = " ".join(str(x).strip() for x in (field(it, k, path, ctx) for k in f.split(" + ")) if x not in (None, ""))
        if v in (None, "") or re.fullmatch(r"\d{4}-\d\d-00|\d{4}-00-\d\d|0000-.*", str(v).strip()):  # MyAnimeList's unset or partial dates
            continue
        order, read = (orders or {}).get(f), False
        for fmt in rule.get("formats", []):
            if order is not None and re.match(r"%m[/.-]%d" if order else r"%d[/.-]%m", fmt):  # the other order: 3/4 would read, wrongly
                continue
            said, zone = re.sub(r"\s+", " ", str(v)).strip(), None  # Strava's narrow space before PM too
            if fmt.endswith(" %Z"):  # PST, America/New_York: strptime knows only this Mac's own
                said, _, name = said.rpartition(" ")
                fmt, zone = fmt[:-3], zone_named(name)
                if not zone:
                    continue
            try:
                t = datetime.strptime(said, fmt)
            except ValueError:
                continue
            t = t.replace(tzinfo=zone) if zone else t
            v, read = t.isoformat() if re.search(r"%[HIMSp]", fmt) else t.date().isoformat(), True
            break
        if not read and order is not None and rule.get("zone") != "UTC":
            v = numbers_time(v, order) or v
        return utc(v) if rule.get("zone") == "UTC" else v
    return None


def columns(rules):
    """The names every rule reads a row's cells by: a table's first row that has one is its header."""
    return {x.strip() for r in rules for k in (*FIELDS, "needs", "omit") for f in strings(r.get(k)) for x in [f, *f.split(" + ")]} - {"me"} | \
        {f for r in rules for k in ("where", "unless", "mine") for f in r.get(k) or {}}


def matches(rule, path):
    """Whether a rule reads a file: by its glob, on its path or its name. A second download's "result (1).json" is result.json."""
    path = re.sub(r" ?\(\d+\)(?=(\.\w+)+$)", "", path)
    return (fnmatch(path, rule["file"]) or fnmatch(PurePosixPath(path).name, rule["file"]) or fnmatch(path, f"*/{rule['file']}")) \
        and not any(fnmatch(path, g) or fnmatch(path, f"*/{g}") for g in rule.get("not", []))


def first_name(path):
    """A file's path without the number or "copy" a second download's name gets: "library (1).csv" is library.csv."""
    folder, _, name = path.rpartition("/")
    stem, dot, ext = name.rpartition(".") if "." in name[1:] else (name, "", "")
    return f"{folder}/" * bool(folder) + COPY.sub("", stem) + dot + ext


def utc(v):
    """A zoneless time marked UTC ("2026-06-13 07:51:55" -> "2026-06-13 07:51:55 UTC"); anything else as it is."""
    if isinstance(v, str) and re.match(r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d", v.strip()) and \
            not re.search(r"(Z|[+-]\d\d:?\d\d|UTC|GMT)$", v.strip(), re.I):
        return v.strip() + " UTC"
    return v


def records(mapping, entries, when=None, is_me=None, left=None):
    """(rule index, entry, record) for every item a mapping finds. when(value) -> ISO time or None;
    is_me(value) -> whether an author value is the export's owner. left(file, reason, what, ...): told what a file's
    rules leave out of it or cut short (Writer.left_out's arguments after the file's path). It's lost only if the
    mapping takes the file, which the caller knows: a file that gives no record is left to imports.py's catch-all."""
    when = when or (lambda v: None)
    is_me = is_me or (lambda v: False)
    left = left or (lambda *a, **k: None)
    for e in entries:
        rules = [(i, r) for i, r in enumerate(mapping["items"]) if matches(r, e.path)]
        if not rules:
            continue
        parsed = {}
        deleted = any(fnmatch(e.path, g) for g in mapping.get("deleted", []))
        tables = {}  # a CSV read by its headers: its lines, and which of them were in a table that was read
        lists = {}  # (path, header) -> [items in that list, the places of the ones a rule took]
        for i, r in rules:
            try:
                if r.get("header") not in parsed:
                    parsed[r.get("header")] = parse(e, r.get("header"), tables=tables, fields=columns(mapping["items"]),
                                                    left=lambda reason, **how: left(e.path, reason, e.path, **how))
            except Exception as x:  # noqa: BLE001 - not what its name says, damaged, too deep (RecursionError) or a CSV field
                # too long (csv.Error): the catch-all has it, and no other export is stopped by it
                left(e.path, "could_not_be_read", e.path, detail=f"by its mapping: {type(x).__name__}")
                break
            data = parsed[r.get("header")]
            here = {}  # (overlap) how many items this file has given each id so far
            part = r["path"] or r.get("header", "")
            seen = lists.setdefault((r["path"], r.get("header")), [0, set()])
            orders = day_orders(r, data) if isinstance(data, list) else {}
            named = {f.split(".")[0] for k in FIELDS for f in strings(r.get(k))}  # the fields its rule reads into (a.b reads a)
            for n, (it, ctx) in enumerate(items_at(data, r["path"])):
                seen[0] = max(seen[0], n + 1)
                it = it if isinstance(it, dict) else {"value": it}
                if not picked(r, it, e.path, ctx):
                    continue
                seen[1].add(n)
                one = lambda k: first(it, r.get(k), e.path, ctx, r)
                text = "\n".join(str(v) for f in r.get("text", []) for v in [value(it, f, e.path, ctx, r)] if v not in (None, ""))
                title, ident = one("title"), one("id")
                known = ident not in (None, "")
                rid = f"{first_name(e.path) if known else e.path}#{r['path'] or r.get('header', '')}#{ident if known else n}"
                if r.get("overlap") and known:  # (a chat's messages are its messages, in the whole export or on its own)
                    rid = f"{r['path'].split('*.')[-1] or r.get('header') or r['file']}#{one('thread') or ''}#{ident}"
                    here[rid] = here.get(rid, 0) + 1
                    rid += f"#{here[rid]}" if here[rid] > 1 else ""
                author = "me" if r.get("author") == "me" else one("author")
                if isinstance(author, str):  # Todoist's "Ada Lovelace (45612378)": the name, without the account's number
                    author = re.sub(r"(?<=\S) \(\d{3,}\)$", "", author)
                yours = picked(r, it, e.path, ctx, ("mine",))
                fields = {k: scalar(v) for k, v in it.items() if k is not None and k not in r.get("omit", ()) and scalar(v) not in (None, "")}
                ts = when(time_of(r, it, e.path, ctx, orders)) if r.get("time") else None
                # What of this item isn't kept. By the thousand, so counted by file and field, not listed by item.
                for k, v in it.items():
                    if k is None:  # a CSV row with more cells than its header has columns
                        left(e.path, "cells_past_the_header", e.path, cut=True, tally=True, detail=part)
                    elif k in r.get("omit", ()):
                        if scalar(v) not in (None, ""):
                            left(e.path, "field_left_out_by_mapping", e.path, cut=True, tally=True, detail=str(k)[:80])
                    elif scalar(v) is None and v not in (None, "", [], {}) and str(k) not in named:
                        left(e.path, "nested_value_not_kept", e.path, cut=True, tally=True, detail=str(k)[:80])
                    elif isinstance(v, list) and len(v) > MAX_VALUES and all(isinstance(x, (str, int, float)) for x in v):
                        left(e.path, "list_cut", e.path, cut=True, tally=True, rows=len(v) - MAX_VALUES,
                             detail=f"{str(k)[:60]}: only its first {MAX_VALUES} values kept")
                if len(fields) > MAX_FIELDS:
                    left(e.path, "list_cut", e.path, cut=True, tally=True, rows=len(fields) - MAX_FIELDS,
                         detail=f"{part}: only an item's first {MAX_FIELDS} fields kept")
                if title not in (None, "") and len(str(title)) > MAX_TITLE:
                    left(e.path, "text_cut", rid, cut=True, chars=len(str(title)) - MAX_TITLE, detail="title")
                if r.get("time") and ts is None and any(field(it, f, e.path, ctx) not in (None, "") for f in strings(r["time"])):
                    left(e.path, "time_not_understood", e.path, cut=True, tally=True, detail=part)
                rec = {"id": rid, "kind": r["kind"],
                       "ts": ts,
                       "title": str(title)[:MAX_TITLE] if title not in (None, "") else None,
                       "text": text or (str(title) if title else "; ".join(f"{k}: {v}" for k, v in list(fields.items())[:20])),
                       "author": str(author) if author not in (None, "") else "me" if yours else None,
                       "is_me": author == "me" or yours or (author is not None and is_me(str(author))),
                       "thread": str(one("thread")) if one("thread") is not None else None,
                       "thread_name": str(one("thread_name")) if one("thread_name") is not None else None,
                       "url": str(one("url")) if one("url") else None,
                       "meta": {"file": e.path, "mapped": r["describe"], "fields": dict(list(fields.items())[:MAX_FIELDS]),
                                **({"tier": "deleted"} if deleted else {})}}
                yield i, e, {k: v for k, v in rec.items() if v is not None}
        for (path, header), (n, took) in lists.items():
            if took and n > len(took):  # rows no rule on this list wanted (its needs, where and unless)
                left(e.path, "row_not_picked_by_mapping", e.path, rows=n - len(took), detail=path or header or "")
        if tables.get("read") and not tables.get("whole"):
            outside = sum(1 for j, line in enumerate(tables["lines"]) if line.strip() and j not in tables["read"])
            if outside:  # a file of several tables, read by their headers: the lines in none of the ones read
                left(e.path, "csv_lines_outside_the_tables_read", e.path, rows=outside)


def mapped_exports(es, W, used):
    """imports.py parser: every corpus/imports/<folder>/ with a mapping -> source <folder>. An item whose id another
    one has already (a mapping that names a field that isn't unique) is skipped and counted, not a failure: one
    mapping's mistake mustn't stop the others. In another file, that's the same item: counted apart, and kept as the newest
    export has it (a book read since, a task done), so files whose items have ids are read newest first."""
    SOURCES.clear()
    maps = load()
    if not maps:
        return
    repeats, now = Repeats(), None
    from identity import is_me_email, is_me_name
    from imports import AV, DROP, export_of, leftover_time, made
    for folder, m in maps.items():
        mine = [e for e in es if e.path not in used and (PurePosixPath(e.origin).parts[:1] == (folder,) if e.origin else False)]
        ids = [any(r.get("id") and matches(r, e.path) for r in m["items"]) for e in mine]
        if len({e.origin for e in mine}) > 1 or sum(ids) > 1:
            when = {}  # an export (or a loose file) -> when it was made
            age = [when.setdefault(export_of(e), made(e)) if export_of(e) not in when else when[export_of(e)] for e in mine]
            mine = [mine[n] for n in sorted(range(len(mine)), key=lambda n: ids[n] and age[n] or ("", 0), reverse=True)]
        source = folder_key(folder)
        SOURCES.add(source)
        kept_in = {}  # id -> the file it was kept from
        AV.setdefault(source, f"The {m['service'] or folder} export in corpus/imports/{folder}/, read with the mapping in "
                              f"corpus/mappings/{folder}.json. {DROP}")
        # What the rules leave out of a file is lost only once the mapping has taken the file (a record came of it:
        # until then the catch-all still has it whole), so it waits here until that's known.
        waiting, w = [], None
        whole = set()  # files taken whole for a rule that reads one list of them: said once each

        def tell(w, *a, **k):  # (a stand-in for a Writer, as the tests have, may keep no such record)
            getattr(w, "left_out", lambda *a, **k: None)(*a, **k)

        def settle(w):
            for file, a, k in waiting:
                if file in used or file in MAPPED:
                    tell(w, *a, **k)
            waiting[:] = [x for x in waiting if not (x[0] in used or x[0] in MAPPED)]
        for i, e, rec in records(m, mine, when=leftover_time, is_me=lambda a: is_me_name(a) or is_me_email(a),
                                 left=lambda file, *a, **k: waiting.append((file, a, k))):
            w = W(source)
            path = m["items"][i]["path"].split("*")[0].rstrip(".")  # chats.list.*.messages: the catch-all leaves chats.list
            if now != (e.origin, e.path):
                now = (e.origin, e.path)
                repeats.start(e)
            said = json.dumps([rec.get("ts"), rec.get("author"), rec.get("text"), rec.get("title"), rec["meta"]["fields"]], ensure_ascii=False, sort_keys=True, default=str)
            part = rec.get("thread") or ""
            if m["items"][i].get("thread") == "@file":  # a statement by its account: Chase1234_Activity_20240101_20240331
                part = re.sub(r"\d{6,}", "#", COPY.sub("", part))
            if repeats.again(f"{i}:{part}", said):  # a row an earlier export had
                w.notes["in_another_file"] = w.notes.get("in_another_file", 0) + 1
                tell(w, "same_as_another", e.path, tally=True, detail=m["items"][i]["path"] or m["items"][i].get("header", ""))
            elif w.has(rec["id"]) and not m["items"][i].get("id"):  # known by its place in the file: another export has something else there
                w.add(**{**rec, "id": f"{rec['id']}~{hashlib.sha1((e.origin + said).encode('utf-8', 'surrogatepass')).hexdigest()[:12]}"})
            elif w.has(rec["id"]):
                note = "in_another_file" if m["items"][i].get("overlap") or kept_in.get(rec["id"]) != now else "same_id_as_another"
                w.notes[note] = w.notes.get(note, 0) + 1
                # in_another_file: the same item, kept once. same_id_as_another: the mapping's id field isn't unique,
                # so this is another item, and it's lost.
                tell(w, "same_as_another" if note == "in_another_file" else "same_id_as_another_item", e.path, tally=True,
                     detail=m["items"][i]["path"] or m["items"][i].get("header", ""))
            else:
                w.add(**rec)
                kept_in[rec["id"]] = now
            if path and e.path.lower().endswith((".json", ".csv", ".js")):
                MAPPED.setdefault(e.path, set()).update({path, m["items"][i]["path"]})
            else:  # the whole file ("", or "*": every list in it), or one the catch-all can't read (XML)
                used.add(e.path)
                if path and (e.path, path) not in whole:  # an XML or OFX file: the rest of it is read by nothing
                    whole.add((e.path, path))
                    tell(w, "only_the_mapped_list_kept", e.path, cut=True, detail=path)
            settle(w)
        if w is not None:
            settle(w)
