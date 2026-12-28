"""Personal documents on disk, in iCloud Drive and in cloud drives (OneDrive, Google Drive, Dropbox, Box), plus
Obsidian vaults kept anywhere: text from PDFs, Word/RTF, PowerPoint, Excel, CSV, web pages, Pages/Keynote/Numbers,
notebooks, Markdown/TeX/text; metadata-only records for creative projects (Ableton, GarageBand, MuseScore, Logic)
and Google Docs (only a link on disk). Skips code dependencies, datasets and build output."""

import html
import json
import os
import plistlib
import re
import signal
import subprocess
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from pathlib import Path

import office_notes
import tables
from apple_notes import _fields, _varint
from common import (HOME, ID_AT_START, LIB, NORM, RAW, ROOT, Writer, cloud_only, from_unix, ids_in, left_out, read_json,
                    write_atomic)
from email_parse import html_to_text
from identity import ME, is_me_name

AVENUE = ("Filesystem walk of ~/Documents, ~/Desktop, ~/Downloads, ~/Library/Mobile Documents (iCloud Drive "
          "+ app containers like com~apple~Pages), each cloud drive's folder in ~/Library/CloudStorage (OneDrive, Google "
          "Drive, Dropbox, Box...) and ~/Dropbox, and the Obsidian vaults in ~/Library/Application Support/obsidian/"
          "obsidian.json that aren't inside those. A folder reached twice (~/Dropbox is often a link) is read once. "
          "Text: pypdf for PDF, macOS textutil for doc/docx/rtf/odt, zip+XML for pptx and xlsx (sheet names and cell "
          "text), IWA (snappy+protobuf) string walk for Pages/Keynote/Numbers, cell text for ipynb, tags stripped for "
          "html and webarchive. Heuristics drop dependencies, datasets (>5 .txt/.csv/.html per folder), exports and "
          "build output. Files only in the cloud (Optimize Mac Storage: .icloud placeholders before macOS 14, files "
          "flagged dataless since; cloud drives the same way) are listed but not read, so nothing is downloaded; one "
          "read before keeps what was read. A folder only in the cloud isn't walked. Google Docs/Sheets/Slides are only "
          "links on disk: name and dates. When Your Setup says to read files only in the cloud (UMP_READ_CLOUD_FILES=1), each "
          "text file not read before is brought down by reading it, read, and given back (Foundation's "
          "evictUbiquitousItemAtURL, as Finder's Remove Download does), at most UMP_CLOUD_BUDGET bytes (4 GB) a run; one the "
          "cloud won't take back stays downloaded, counted. Left out as not yours: exports unzipped in Downloads (read from corpus/imports as "
          "exports) and Meta conversations anywhere, "
          "OneDrive's shared libraries, Google Drive's Shared drives and Other computers, and ~/Library under a vault set "
          "at the home folder. A spreadsheet whose header names passwords, one-time codes or secrets (a password "
          "manager's export) keeps only its name. A file unchanged since it was read (size, time: corpus/raw/documents/"
          "read.json) isn't read again: its record carries over. Who made a file, as it says itself (Word, PowerPoint and "
          "Excel's creator and last saver, a PDF's author and the app that made it), is meta.made_by, last_saved_by and "
          "made_with, and is_me when it names you (or only others); where macOS says it was downloaded from or that it "
          "came in a mail is meta.downloaded_from.")

ROOTS = {"Documents": HOME / "Documents", "Desktop": HOME / "Desktop", "Downloads": HOME / "Downloads",
         "iCloud": HOME / "Library/Mobile Documents"}
CLOUD_STORAGE = HOME / "Library/CloudStorage"  # <Provider>-<account> folders, one per cloud drive app account
CLOUD_NAMES = {"OneDrive": "OneDrive", "GoogleDrive": "Google Drive", "Dropbox": "Dropbox", "Box": "Box",
               "ProtonDrive": "Proton Drive", "pCloud": "pCloud", "Nextcloud": "Nextcloud", "SynologyDrive": "Synology Drive"}
OBSIDIAN = HOME / "Library/Application Support/obsidian/obsidian.json"
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "env", "__pycache__", "site-packages", ".ipynb_checkpoints",
             "Library", ".Trash", "build", "dist", ".next", ".cache", "target", "DerivedData", "Pods", "_site",
             "Backup", "Samples", "Ableton Project Info", "imessage_export_mac", "babi_tasks", "LlamaFactory",
             "SWE-agent", "eval_output", "experiment_output", "train_output", "vendor", "third_party"}
VAULT_SKIP = {"node_modules"}  # a vault is notes: its "Library" or "Backup" folder is yours (.obsidian, .trash: hidden)
TEXT_EXT = {".pdf", ".docx", ".doc", ".rtf", ".odt", ".pptx", ".pages", ".key", ".numbers", ".ipynb", ".md",
            ".markdown", ".tex", ".txt", ".org", ".rst", ".xlsx", ".xlsm", ".csv", ".tsv", ".html", ".htm", ".webarchive"}
CREATIVE_EXT = {".als": "Ableton Live set", ".band": "GarageBand project", ".mscz": "MuseScore score",
                ".mscx": "MuseScore score", ".logicx": "Logic project", ".ptx": "Pro Tools session",
                ".flp": "FL Studio project", ".epub": "e-book"}
# Google Drive keeps a Google Doc as a small link file; what it says is online.
ONLINE_EXT = {".gdoc": "Google Docs document", ".gsheet": "Google Sheets spreadsheet",
              ".gslides": "Google Slides presentation", ".gdraw": "Google Drawings drawing", ".gform": "Google Forms form"}
# Plain text by the folderful is a dataset or a website, not something written: these are read only when a folder
# has 5 or fewer of them, and up to this size.
FEW_PER_FOLDER = {".txt": 2**20, ".csv": 2**20, ".tsv": 2**20, ".html": 5 * 2**20, ".htm": 5 * 2**20}
BOILERPLATE = re.compile(r"^(readme|license|licence|changelog|contributing|code_of_conduct|security|authors|notice|history)",
                         re.I)
MAX_BYTES = 60 * 2**20
MAX_CHARS = 200_000
MAX_PAGES = 60  # of a PDF
MAX_SHARED = 100_000  # of a spreadsheet's shared strings
# Folders the walk doesn't go into because of how their names end (apps, libraries, projects that are folders).
NOT_FOLDERS = (".app", ".photoslibrary", ".framework", ".bundle", ".xcodeproj", ".logicx")
# A password manager's or an authenticator's export (Chrome's Passwords.csv, 1Password's, Google Authenticator's):
# a header naming passwords, one-time codes or secrets. Only its name is kept, never what's in it.
SECRET_COLUMNS = re.compile(r"pass(word|wd|code)|otpauth|secret|totp|\b2fa\b|\bmfa\b", re.I)
# An export unzipped in Downloads, where it was downloaded (Safari unzips "safe" downloads): it's read as the export it
# is, from corpus/imports/, not as documents of yours. The same marks as desktop/src/main/downloads.ts looksLikeExport:
# what's at the top of one, and the names exports' folders have.
EXPORT_INSIDE = {"conversations.json", "your_instagram_activity", "your_facebook_activity", "channels.json", "Takeout",
                 "StreamingHistory_music_0.json", "Connections.csv", "tweets.js", "account.js"}
EXPORT_NAMES = re.compile(r"^(takeout\b|takeout-|instagram-|facebook-|export-|twitter-|discord|package|my_spotify_data|"
                          r"spotify (account data|extended streaming history)|mydata$|complete_linkedindataexport|"
                          r"basic_linkedindataexport|export_|whatsapp chat)", re.I)
MESSAGE_FILE = re.compile(r"^message_\d+\.(html|json)$")  # a Facebook or Instagram conversation, wherever it's put
# A cloud drive's folders that are other people's, not yours: OneDrive's and SharePoint's shared libraries (a folder
# of their own in CloudStorage), Google Drive's shared drives and the other computers it backs up.
SHARED_DRIVE = re.compile(r"-SharedLibraries-", re.I)
GOOGLE_NOT_MINE = ("Shared drives", "Other computers")
# Text read before, by path: its size and time then. A file unchanged since isn't read again; its record carries over.
READ = RAW / "documents" / "read.json"
# Why a file's text couldn't be read that may not hold next time (textutil out of time on a busy Mac, a disk that failed),
# as its record says: it's read again though it hasn't changed. A damaged or locked one isn't.
MAY_PASS = re.compile(rb'"error": "(?:TimeoutExpired|TimeoutError|OSError|PermissionError)"')
# Files only in the cloud are read only when the person turns it on in Your Setup (UMP_READ_CLOUD_FILES=1): each one is
# brought down by reading it (macOS fetches it from iCloud or the drive's app), read as any file is, and given back.
READ_CLOUD = os.environ.get("UMP_READ_CLOUD_FILES") == "1"
CLOUD_BUDGET = int(os.environ.get("UMP_CLOUD_BUDGET", 4 * 2**30))  # at most this much is brought down in one run; the rest waits
CLOUD_WAIT = 300  # seconds one file may take to come down
GIVE_BACK_BATCH = 25  # files handed back to the cloud at a time
READER = "4"  # 2: who made each file and where it came from (made_by, downloaded_from). 3: what was cut is recorded (left_out).
# 4: comments and tracked changes inside Office files (office_notes.py)
# What an app writes as a file's maker when it doesn't know who you are: names no one.
APP_DEFAULT = re.compile(r"^(?:microsoft office user|office user|user|author|admin(?:istrator)?|windows user|owner|"
                         r"unknown|un-?named|python-docx)$", re.I)


def snappy(data):
    """Raw snappy decompression (no framing)."""
    n, pos = _varint(data, 0)
    out = bytearray()
    while pos < len(data) and len(out) < n:
        tag = data[pos]
        pos += 1
        kind = tag & 3
        if kind == 0:
            ln = tag >> 2
            if ln >= 60:
                nb = ln - 59
                ln = int.from_bytes(data[pos:pos + nb], "little")
                pos += nb
            ln += 1
            out += data[pos:pos + ln]
            pos += ln
            continue
        if kind == 1:
            ln, off = ((tag >> 2) & 7) + 4, ((tag >> 5) << 8) | data[pos]
            pos += 1
        elif kind == 2:
            ln, off = (tag >> 2) + 1, int.from_bytes(data[pos:pos + 2], "little")
            pos += 2
        else:
            ln, off = (tag >> 2) + 1, int.from_bytes(data[pos:pos + 4], "little")
            pos += 4
        for _ in range(ln):
            out.append(out[-off])
    return bytes(out)


def _iwa_strings(buf, depth=0, out=None):
    out = [] if out is None else out
    try:
        for _, wt, v in _fields(buf):
            if wt != 2 or not v:
                continue
            try:
                s = v.decode("utf-8")
                if len(s) >= 3 and sum(c.isprintable() or c in "\n  \t" for c in s) / len(s) > 0.97 \
                        and (" " in s or len(s) > 20):
                    out.append(s)
                    continue
            except UnicodeDecodeError:
                pass
            if depth < 4:
                _iwa_strings(v, depth + 1, out)
    except (IndexError, ValueError):
        pass
    return out


def iwork_text(path):
    """Best-effort body text of a Pages/Keynote/Numbers file (zip of .iwa protobuf streams)."""
    texts = []
    with zipfile.ZipFile(path) as z:
        for name in sorted(n for n in z.namelist() if n.endswith(".iwa") and "Stylesheet" not in n
                           and "Metadata" not in n and "ViewState" not in n):
            raw, pos, data = z.read(name), 0, bytearray()
            while pos + 4 <= len(raw):
                ln = int.from_bytes(raw[pos + 1:pos + 4], "little")
                data += snappy(raw[pos + 4:pos + 4 + ln])
                pos += 4 + ln
            pos = 0
            while pos < len(data):
                n, pos = _varint(data, pos)
                info, pos = bytes(data[pos:pos + n]), pos + n
                for f, wt, mi in _fields(info):
                    if f == 2 and wt == 2:
                        length = next((v for ff, wtt, v in _fields(mi) if ff == 3 and wtt == 0), 0)
                        texts += _iwa_strings(bytes(data[pos:pos + length]))
                        pos += length
    return "\n".join(t.replace(" ", "\n") for t in dict.fromkeys(texts))


def pdf_text(path):
    from pypdf import PdfReader
    reader = PdfReader(str(path))
    parts = []
    pages = len(reader.pages)
    for page in reader.pages[:MAX_PAGES]:
        parts.append(page.extract_text() or "")
        if sum(map(len, parts)) > MAX_CHARS:
            break
    if len(parts) < pages:  # stopped at page 60, or once there was more text than is kept: the rest was never read
        left_out("pdf_pages_not_read", path, cut=True, pages=pages - len(parts),
                 detail=f"stopped at page {MAX_PAGES}" if len(parts) == MAX_PAGES else "enough text already")
    return "\n".join(parts)


def pptx_text(path):
    with zipfile.ZipFile(path) as z:
        slides = sorted((n for n in z.namelist() if re.match(r"ppt/(slides|notesSlides)/\w+\.xml$", n)),
                        key=lambda n: (n.split("/")[1], int(re.sub(r"\D", "", n) or 0)))
        return "\n".join(" ".join(re.findall(r"<a:t(?:\s[^>]*)?>([^<]*)</a:t>", z.read(n).decode("utf-8", "ignore"))) for n in slides)


def ipynb_text(path):
    nb = json.loads(path.read_text(errors="ignore"))
    cells = nb.get("cells") or []
    return "\n\n".join("".join(c.get("source", [])) for c in cells if c.get("cell_type") in ("markdown", "code"))


XL = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
XL_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def xlsx_text(path):
    """Each sheet's name, then its rows, cells joined by " | " (shared and inline strings, numbers and formula results
    as stored: a date is Excel's day number)."""
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        shared = []
        if "xl/sharedStrings.xml" in names:
            for _, el in ET.iterparse(z.open("xl/sharedStrings.xml")):
                if el.tag == XL + "si":
                    shared.append("".join(t.text or "" for t in el.iter(XL + "t")))
                    el.clear()
                    if len(shared) > MAX_SHARED:  # far more than the text kept: a data table, not a document
                        left_out("spreadsheet_strings_cut", path, cut=True, detail=f"only its first {MAX_SHARED:,} texts are looked up")
                        break
        targets = {}
        if "xl/_rels/workbook.xml.rels" in names:
            for r in ET.parse(z.open("xl/_rels/workbook.xml.rels")).getroot():
                t = r.get("Target") or ""
                targets[r.get("Id")] = t.lstrip("/") if t.startswith("/") else "xl/" + t
        out, size = [], 0
        for sheet in ET.parse(z.open("xl/workbook.xml")).getroot().iter(XL + "sheet"):
            part = targets.get(sheet.get(XL_REL))
            if part in names and size > MAX_CHARS:  # enough text already: this sheet isn't opened
                left_out("spreadsheet_sheets_not_read", path, cut=True, tally=True)
            if part not in names or size > MAX_CHARS:
                continue
            out.append(f"Sheet: {sheet.get('name')}")
            for _, el in ET.iterparse(z.open(part)):
                if el.tag != XL + "row":
                    continue
                cells = []
                for c in el.iter(XL + "c"):
                    t, v = c.get("t"), c.find(XL + "v")
                    if t == "inlineStr":
                        cells.append("".join(x.text or "" for x in c.iter(XL + "t")))
                    elif v is None or v.text is None:
                        continue
                    elif t == "s":
                        i = int(v.text) if v.text.isdigit() else -1
                        cells.append(shared[i] if 0 <= i < len(shared) else "")
                    elif t == "b":
                        cells.append("TRUE" if v.text == "1" else "FALSE")
                    else:
                        cells.append(v.text)
                el.clear()
                line = " | ".join(x.strip() for x in cells if x and x.strip())
                if line:
                    out.append(line)
                    size += len(line)
                if size > MAX_CHARS:  # the rest of this sheet's rows aren't read (how many isn't known without reading them)
                    left_out("spreadsheet_rows_not_read", path, cut=True, detail=str(sheet.get("name"))[:80])
                    break
        return "\n".join(out)


def decode(data):
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode(tables.older(data), "replace")


def webarchive_text(path):
    """Safari's saved page: a plist whose main resource is the page's HTML."""
    main = plistlib.loads(path.read_bytes()).get("WebMainResource") or {}
    data = main.get("WebResourceData") or b""
    try:
        html = data.decode(main.get("WebResourceTextEncodingName") or "utf-8")
    except (LookupError, UnicodeDecodeError):
        html = decode(data)
    return html_to_text(html)


def extract(path, ext):
    if ext == ".pdf":
        return pdf_text(path)
    if ext in (".docx", ".doc", ".rtf", ".odt"):
        return subprocess.run(["textutil", "-convert", "txt", "-stdout", str(path)], capture_output=True,
                              text=True, timeout=60).stdout
    if ext == ".pptx":
        return pptx_text(path)
    if ext in (".xlsx", ".xlsm"):
        return xlsx_text(path)
    if ext in (".pages", ".key", ".numbers"):
        return iwork_text(path)
    if ext == ".ipynb":
        return ipynb_text(path)
    if ext in (".html", ".htm"):
        return html_to_text(decode(path.read_bytes()))
    if ext == ".webarchive":
        return webarchive_text(path)
    return path.read_text(errors="ignore")


def made_by(path, ext):
    """Who made a file and with what, as the file says: Word, PowerPoint and Excel's creator and who saved it last
    (docProps/core.xml), a PDF's author and the app that made it (its Creator, else its Producer). An app's placeholder
    (Microsoft Office User) names no one. Empty when the file says nothing or can't be read. Not clipped: a long PDF
    author list can name you past the first 200 characters, so the caller clips what it keeps."""
    who = {}
    try:
        if ext in (".docx", ".pptx", ".xlsx", ".xlsm"):
            with zipfile.ZipFile(path) as z:
                core = z.read("docProps/core.xml").decode("utf-8", "ignore")
            for key, tag in (("made_by", "creator"), ("last_saved_by", "lastModifiedBy")):
                # whatever prefix the file binds the namespace to (dc:, cp: as Office writes it), attributes allowed
                m = re.search(rf"<(?:[\w.-]+:)?{tag}\b[^>]*>([^<]*)</(?:[\w.-]+:)?{tag}>", core)
                who[key] = html.unescape(m.group(1)).strip() if m else ""
        elif ext == ".pdf":
            from pypdf import PdfReader
            info = PdfReader(str(path)).metadata or {}
            who = {"made_by": str(info.get("/Author") or "").strip(),
                   "made_with": str(info.get("/Creator") or info.get("/Producer") or "").strip()}
    except Exception:
        return {}
    return {k: v for k, v in who.items() if v and not (k != "made_with" and APP_DEFAULT.match(v))}


def yours(who):
    """True when a file names you as its maker or last saver (a PDF's authors, you among them, too), False when it names
    only other people, None when it names no one."""
    people = [who[k] for k in ("made_by", "last_saved_by") if who.get(k)]
    if not people:
        return None
    full = {n for n in ME["names_l"] if " " in n}  # a first name alone could be anyone's
    # your full name as a whole name in a list of authors: "Ann Lee" is in "Ann Lee and Joe Park", not in "Joann Lee"
    return any(is_me_name(p) or any(re.search(rf"(?<!\w){re.escape(n)}(?!\w)", p.lower()) for n in full) for p in people)


def who_you_are():
    """What yours() reads from identity.json, so a read cache made under other names isn't trusted."""
    return sorted(ME["names_l"] | ME["usernames_l"])


def where_from(path):
    """Where macOS says a file came from (kMDItemWhereFroms, set when it's downloaded or saved from a mail): each
    address without its query string, or "a mail". None when it didn't come in that way."""
    try:
        import ctypes
        getxattr = ctypes.CDLL(None).getxattr
        getxattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
        getxattr.restype = ctypes.c_ssize_t
        name, p = b"com.apple.metadata:kMDItemWhereFroms", os.fsencode(path)
        size = getxattr(p, name, None, 0, 0, 0)
        if size <= 0:
            return None
        buf = ctypes.create_string_buffer(size)
        n = getxattr(p, name, buf, size, 0, 0)
        froms = plistlib.loads(buf.raw[:n]) if n > 0 else []
    except Exception:
        return None
    froms = [f.strip() for f in froms if isinstance(f, str) and f.strip()] if isinstance(froms, list) else []
    if any(f.startswith("message:") for f in froms):  # Mail's sender, subject and message id
        return ["a mail"]
    return [re.sub(r"[?#].*", "", f) for f in froms if re.match(r"https?://", f)][:3] or None


def fetch(path):
    """Bring a file that's only in the cloud down by reading it (cat, so one that never comes stops at CLOUD_WAIT):
    whether it's on this Mac now."""
    try:
        subprocess.run(["/bin/cat", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=CLOUD_WAIT, check=True)
    except (subprocess.SubprocessError, OSError):
        return False
    return not cloud_only(path)


EVICT = ("ObjC.import('Foundation'); var fm = $.NSFileManager.defaultManager, n = 0;"
         "JSON.parse(%s).forEach(function (p) { if (fm.evictUbiquitousItemAtURLError($.NSURL.fileURLWithPath(p), null)) n++; });"
         "String(n)")


class Stopped(BaseException):
    """SIGTERM (Stop, Quit, or Your Setup's switch turned off) while files brought down are waiting to go back."""


def stop(*_):
    raise Stopped


class GiveBack:
    """Files brought down to be read, handed back to the cloud a batch at a time: Foundation's evictUbiquitousItemAtURL
    (through osascript) removes the copy on this Mac and keeps the file in iCloud or the drive, as Finder's Remove
    Download does. A file the cloud won't take back stays downloaded, and is counted."""

    def __init__(self, notes):
        self.notes, self.paths = notes, []

    def add(self, path):
        self.paths.append(str(path))
        if len(self.paths) >= GIVE_BACK_BATCH:
            self.flush()

    def flush(self):
        if not self.paths:
            return
        paths, self.paths = self.paths, []
        try:
            r = subprocess.run(["osascript", "-l", "JavaScript", "-e", EVICT % json.dumps(json.dumps(paths))],
                               capture_output=True, text=True, timeout=120)
            back = int(r.stdout.strip() or 0)
        except (subprocess.SubprocessError, OSError, ValueError):
            back = 0
        self.notes["given_back_to_the_cloud"] = self.notes.get("given_back_to_the_cloud", 0) + back
        if back < len(paths):
            self.notes["kept_downloaded"] = self.notes.get("kept_downloaded", 0) + len(paths) - back


def cloud_drives():
    """(name, folder) for each cloud drive: ~/Library/CloudStorage/<Provider>-<account>, and ~/Dropbox (or "Dropbox
    (Personal)") from before Dropbox moved there, now often a link to it."""
    try:
        found = sorted(CLOUD_STORAGE.iterdir())
    except OSError:
        found = []
    out = []
    for p in [*found, *sorted(HOME.glob("Dropbox*"))]:
        if p.is_dir() and not SHARED_DRIVE.search(p.name):  # a shared library is other people's files
            provider = p.name.split("-", 1)[0].split(" (", 1)[0]
            out.append((CLOUD_NAMES.get(provider, provider), p))
    return out


def not_mine(label, root):
    """A drive's folders of other people's files, left out: Google Drive's shared drives and other computers."""
    return {Path(root) / d for d in GOOGLE_NOT_MINE} if label == "Google Drive" else set()


def secret_columns(text, ext):
    """Whether a table's header (each sheet's first row) names passwords, one-time codes or secrets."""
    lines = text.splitlines()
    heads = lines[:1] if ext in (".csv", ".tsv") else [lines[i + 1] for i, x in enumerate(lines[:-1]) if x.startswith("Sheet: ")]
    return any(SECRET_COLUMNS.search(h) for h in heads) or "otpauth://" in text[:50_000]


def looks_like_export(dp, dns, fns, downloads):
    """An unzipped export: a Meta conversation anywhere; in Downloads, where exports land, also what's at the top of one,
    or its folder's name. (Elsewhere a folder holding, say, a Takeout folder may hold your own files too.)"""
    if any(MESSAGE_FILE.match(f) for f in fns):
        return True
    if not downloads:
        return False
    if (set(dns) | set(fns)) & EXPORT_INSIDE or any(n.startswith(("Streaming_History", "StreamingHistory")) for n in fns):
        return True
    if EXPORT_NAMES.match(os.path.basename(dp)):
        return True
    if "data" in dns:
        try:
            return bool({"tweets.js", "account.js"} & set(os.listdir(os.path.join(dp, "data"))))
        except OSError:
            return False
    return False


def obsidian_vaults():
    """The vault folders Obsidian knows (obsidian.json), wherever they are."""
    try:
        vaults = json.loads(OBSIDIAN.read_text()).get("vaults") or {}
    except (OSError, ValueError, AttributeError):
        return []
    return [Path(v["path"]).expanduser() for v in vaults.values() if isinstance(v, dict) and v.get("path")]


def roots(notes=None):
    """(label, folder) for every folder read: the usual ones, each cloud drive, then Obsidian vaults; and their real
    paths. A folder that is another one, or inside one (a vault in Documents, ~/Dropbox linking to CloudStorage),
    isn't read again."""
    notes = {} if notes is None else notes
    out, real = [], []
    for label, p in [*ROOTS.items(), *cloud_drives(), *(("Obsidian", v) for v in obsidian_vaults())]:
        r = Path(os.path.realpath(p))
        if label == "Obsidian" and r.parts[1:2] == ("Volumes",):  # another disk: macOS would ask first
            notes["vaults_on_other_disks"] = notes.get("vaults_on_other_disks", 0) + 1
            left_out("vault_on_another_disk", p)
            continue
        if not r.is_dir() or any(r == q or q in r.parents for q in real):
            continue
        real.append(r)
        out.append((label, p))
    return out, set(real)


def walk(root, skip=SKIP_DIRS, others=(), notes=None, left=None, downloads=False):
    """Every file under root, with how many of each kind its folder has. A folder that is another root (OneDrive
    holding Documents) is left to that one. Not walked: a folder only in the cloud (listing it would download the list,
    and its files aren't here to read), unless you said to read files only in the cloud (READ_CLOUD: OneDrive keeps
    whole folders there), and an unzipped export (left, with its path, in `left`)."""
    notes = {} if notes is None else notes
    left = [] if left is None else left
    if cloud_only(root) and not READ_CLOUD:
        notes["folders_in_the_cloud_only"] = notes.get("folders_in_the_cloud_only", 0) + 1
        left_out("folder_only_in_the_cloud", root)
        return
    for dp, dns, fns in os.walk(root):
        if dp != str(root) and looks_like_export(dp, dns, fns, downloads):
            left.append(dp)
            notes["unzipped_exports"] = notes.get("unzipped_exports", 0) + 1
            left_out("unzipped_export_folder", dp)
            dns[:] = []
            continue
        for d in dns:  # folders not gone into, each with why (what's in them isn't counted: that would mean walking them)
            if d in skip:
                left_out("skipped_folder_name", os.path.join(dp, d), detail=d)
            elif d.startswith("."):
                left_out("hidden_folder", os.path.join(dp, d), detail=d)
            elif d.endswith(NOT_FOLDERS):
                if not d.endswith(".logicx"):  # a Logic project is kept, as a name (below)
                    left_out("app_or_library_folder", os.path.join(dp, d), detail=os.path.splitext(d)[1].lower())
            elif d.endswith("_files") and {d[:-6] + ".html", d[:-6] + ".htm"} & set(fns):
                left_out("saved_web_page_parts", os.path.join(dp, d))
            elif Path(dp, d) == ROOT / "corpus":
                left_out("the_corpus_itself", os.path.join(dp, d))
            elif Path(dp, d) in others and Path(dp, d).name in GOOGLE_NOT_MINE + ("Library",):
                left_out("other_peoples_shared_folder" if Path(dp, d).name in GOOGLE_NOT_MINE else "library_folder_in_vault",
                         os.path.join(dp, d))  # (any other folder in `others` is read as a root of its own: not left out)
        dns[:] = [d for d in dns if d not in skip and not d.startswith(".")
                  and not d.endswith(NOT_FOLDERS)
                  and not (d.endswith("_files") and {d[:-6] + ".html", d[:-6] + ".htm"} & set(fns))  # a saved page's parts
                  and not (Path(dp, d) == ROOT / "corpus") and Path(dp, d) not in others]
        for d in [d for d in dns if cloud_only(os.path.join(dp, d))]:
            if READ_CLOUD:  # its list comes down; its files are each brought down, read and given back
                notes["folders_listed_from_the_cloud"] = notes.get("folders_listed_from_the_cloud", 0) + 1
                continue
            dns.remove(d)
            notes["folders_in_the_cloud_only"] = notes.get("folders_in_the_cloud_only", 0) + 1
            left_out("folder_only_in_the_cloud", os.path.join(dp, d))
        if "package.json" in fns and len(Path(dp).relative_to(root).parts) > 1:
            left_out("javascript_package_folder", dp, files=len(fns))
            dns[:] = []  # a JavaScript package: skip its docs and dependencies
            continue
        counts = Counter(os.path.splitext(f[:-len(".icloud")] if f.endswith(".icloud") else f)[1].lower() for f in fns)
        for f in fns:
            yield Path(dp, f), counts
        for d in list(dns):  # .logicx / package-style projects appear as directories
            if d.endswith(".logicx"):
                yield Path(dp, d), counts


def to_try_again():
    """The files an earlier run got only the name of, for a reason that may have passed (MAY_PASS)."""
    try:
        with open(NORM / "documents.jsonl", "rb") as f:
            return {json.loads(m.group(1)) for line in f if MAY_PASS.search(line) for m in [ID_AT_START.match(line)] if m}
    except (OSError, ValueError):
        return set()


def main():
    # Files an earlier run read: one now only in iCloud keeps that record rather than becoming a name, and one unchanged
    # since isn't read again (READ): its record carries over.
    before = ids_in(NORM / "documents.jsonl")
    cache = read_json(READ, {})
    # read again after identity.json changes too: whether a file is yours depends on who you are
    was = (cache.get("files") or {}) if isinstance(cache, dict) and cache.get("reader") == READER \
        and cache.get("me") == who_you_are() else {}
    again = to_try_again()
    was = {path: sig for path, sig in was.items() if path not in again}
    files = {}  # text read this time: its size and time
    # Folders not walked because what's in them isn't yours: unzipped exports, other people's shared folders, ~/Library
    # under a vault set at your home folder. An earlier run's records of files in them aren't kept.
    left = [str(p) for p in (sorted(CLOUD_STORAGE.iterdir()) if CLOUD_STORAGE.is_dir() else []) if SHARED_DRIVE.search(p.name)]
    forget = lambda rec: any(str((rec.get("meta") or {}).get("path") or rec.get("id") or "").startswith(d.rstrip("/") + "/")  # noqa: E731
                             for d in left)
    with Writer("documents", AVENUE, forget=forget) as w:
        for d in left:
            w.left_out("other_peoples_shared_folder", d)
        give_back, budget = GiveBack(w.notes), CLOUD_BUDGET
        previous = signal.getsignal(signal.SIGTERM)
        if READ_CLOUD:
            w.notes["reading_cloud_files"] = True  # Your Setup's switch reached this run
            signal.signal(signal.SIGTERM, stop)  # a SIGTERM would skip the finally below and leave copies on this Mac
        try:
            budget = read_all(w, before, was, files, left, give_back, budget)
        except Stopped:
            give_back.flush()  # what this run brought down goes back first,
            signal.signal(signal.SIGTERM, signal.SIG_DFL)
            os.kill(os.getpid(), signal.SIGTERM)  # then the run ends as the SIGTERM would have ended it
        finally:
            give_back.flush()
            signal.signal(signal.SIGTERM, previous)
    write_atomic(READ, json.dumps({"reader": READER, "me": who_you_are(), "files": files}))


def read_all(w, before, was, files, left, give_back, budget):
    """Walk every root and add a record a file; with READ_CLOUD, one that's only in the cloud and not read before is
    brought down, read, and given back, within budget (bytes). Returns what's left of it."""
    folders, real = roots(w.notes)
    real |= {Path(p) for _, p in folders}  # each root as found too: a walk meets them by that path, not the real one
    for label, root in folders:
        drive = label not in ROOTS and label != "Obsidian"  # a cloud drive's folder
        away = label if drive else "iCloud" if label in ROOTS else "the cloud"  # where a file not downloaded is
        only = "in_cloud_drive_only" if drive else "in_icloud_only"
        vault = {"vault": Path(root).name} if label == "Obsidian" else {}
        others = real - {Path(os.path.realpath(root)), Path(root)} | not_mine(label, root)
        if label == "Obsidian" and LIB.is_relative_to(Path(root)):
            others |= {LIB}  # a vault set at your home folder: never ~/Library
        left += [str(p) for p in others - real]
        for path, counts in walk(root, VAULT_SKIP if label == "Obsidian" else SKIP_DIRS, others, w.notes, left,
                                 downloads=label == "Downloads"):
            name = path.name
            if name.endswith(".icloud"):  # not downloaded: ".Name.ext.icloud"
                real_name = name[1:-len(".icloud")] if name.startswith(".") else name[:-len(".icloud")]
                ext = os.path.splitext(real_name)[1].lower()
                if (ext in TEXT_EXT or ext in CREATIVE_EXT) and not (ext in FEW_PER_FOLDER and counts[ext] > 5):
                    st = path.stat()
                    w.add(id=str(path), kind="document", ts=from_unix(st.st_mtime), author="me", title=real_name,
                          text=f"{real_name} (in iCloud, not downloaded)", thread=label, thread_name=str(path.parent),
                          meta={"root": label, "path": str(path.parent / real_name), "downloaded": False, **vault})
                    w.left_out("only_in_the_cloud_name_kept", path.parent / real_name, cut=True, detail=ext)
                elif ext in FEW_PER_FOLDER:
                    w.left_out("many_alike_in_one_folder", path.parent / real_name, detail=ext)
                else:
                    w.left_out("not_a_document_type", path.parent / real_name, detail=ext or "(no extension)")
                continue
            ext = path.suffix.lower()
            try:
                st = path.stat()  # only the file's details: this doesn't download it
            except OSError as e:
                w.left_out("could_not_be_read", path, detail=type(e).__name__)
                continue
            if ext in ONLINE_EXT:  # the document itself is online: on disk, only a link to it (not opened)
                w.add(id=str(path), kind="document", ts=from_unix(st.st_mtime), author="me", title=path.stem,
                      text=f"{ONLINE_EXT[ext]}: {path.stem}\nFolder: {path.parent.name}", thread=label,
                      thread_name=str(path.parent),
                      meta={"root": label, "path": str(path), "type": ONLINE_EXT[ext], "online": True,
                            "created": from_unix(getattr(st, "st_birthtime", 0))})
                continue
            fetched = False
            if cloud_only(path):  # reading it would download it: its name and dates only, unless you said to read these
                wanted = (READ_CLOUD and ext in TEXT_EXT and 0 < st.st_size <= MAX_BYTES
                          and not (ext in FEW_PER_FOLDER and (counts[ext] > 5 or st.st_size > FEW_PER_FOLDER[ext]))
                          and not (ext in (".md", ".markdown", ".txt", ".rst") and BOILERPLATE.match(name)
                                   and label not in ("Documents", "Obsidian"))
                          and not (was.get(str(path)) == [st.st_size, st.st_mtime_ns] and str(path) in before))
                if wanted and st.st_size > budget:
                    w.notes["waiting_in_the_cloud"] = w.notes.get("waiting_in_the_cloud", 0) + 1  # the next run's
                    w.left_out("cloud_download_budget_used_up", path, cut=True, bytes=st.st_size)
                elif wanted:
                    budget -= st.st_size  # asked for: it counts, whether or not it all came down in time
                    fetched = fetch(path)
                    key = "read_from_the_cloud" if fetched else "not_brought_down"
                    w.notes[key] = w.notes.get(key, 0) + 1
                    if not fetched:
                        w.left_out("cloud_download_failed", path, cut=True, bytes=st.st_size)
            if cloud_only(path) and not fetched:
                if was.get(str(path)) == [st.st_size, st.st_mtime_ns]:
                    files[str(path)] = was[str(path)]  # read before and given back: still read
                if (ext in TEXT_EXT or ext in CREATIVE_EXT) and str(path) not in before \
                        and not (ext in FEW_PER_FOLDER and counts[ext] > 5):
                    w.add(id=str(path), kind="document", ts=from_unix(st.st_mtime), author="me", title=name,
                          text=f"{name} (in {away}, not downloaded)", thread=label, thread_name=str(path.parent),
                          meta={"root": label, "path": str(path), "downloaded": False, "bytes": st.st_size, **vault})
                w.notes[only] = w.notes.get(only, 0) + 1
                if was.get(str(path)) == [st.st_size, st.st_mtime_ns] and str(path) in before:
                    w.still_left_out(path)  # read in full on an earlier run: whatever was cut then still is
                elif ext in TEXT_EXT or ext in CREATIVE_EXT:
                    if ext in FEW_PER_FOLDER and counts[ext] > 5:
                        w.left_out("many_alike_in_one_folder", path, detail=ext, bytes=st.st_size)
                    else:  # a name-only record, this run's or an earlier one's
                        w.left_out("only_in_the_cloud_name_kept", path, cut=True, detail=ext, bytes=st.st_size)
                else:
                    w.left_out("not_a_document_type", path, detail=ext or "(no extension)", bytes=st.st_size)
                continue
            if ext in CREATIVE_EXT:
                w.add(id=str(path), kind="document", ts=from_unix(st.st_mtime), author="me", is_me=True,
                      title=path.stem, text=f"{CREATIVE_EXT[ext]}: {path.stem}\nFolder: {path.parent.name}",
                      thread=label, thread_name=str(path.parent),
                      meta={"root": label, "path": str(path), "type": CREATIVE_EXT[ext], "bytes": st.st_size,
                            "created": from_unix(getattr(st, "st_birthtime", 0))})
                continue
            if ext not in TEXT_EXT:
                w.left_out("not_a_document_type", path, detail=ext or "(no extension)", bytes=st.st_size)
                continue
            if st.st_size > MAX_BYTES:
                w.left_out("file_too_big", path, detail=ext, bytes=st.st_size)
                continue
            if st.st_size == 0:
                w.left_out("empty_file", path, detail=ext)
                continue
            if ext in FEW_PER_FOLDER and counts[ext] > 5:
                w.left_out("many_alike_in_one_folder", path, detail=ext, bytes=st.st_size)
                continue
            if ext in FEW_PER_FOLDER and st.st_size > FEW_PER_FOLDER[ext]:
                w.left_out("plain_text_or_table_too_big", path, detail=ext, bytes=st.st_size)
                continue
            if ext in (".md", ".markdown", ".txt", ".rst") and BOILERPLATE.match(name) \
                    and label not in ("Documents", "Obsidian"):
                w.left_out("readme_or_license_file", path, bytes=st.st_size)
                continue
            sig = [st.st_size, st.st_mtime_ns]
            files[str(path)] = sig
            if was.get(str(path)) == sig and str(path) in before:
                w.still_left_out(path)  # whatever was cut when it was read still is
                continue  # unchanged since it was read: its record carries over
            try:
                text = extract(path, ext) or ""
            except Exception as e:  # unreadable / encrypted / malformed file: keep metadata only
                text, err = "", type(e).__name__
                w.left_out("could_not_be_read_name_kept", path, cut=True, detail=f"{ext} {err}", bytes=st.st_size)
            else:
                err = None
            secret = ext in (".csv", ".tsv", ".xlsx", ".xlsm") and secret_columns(text, ext)
            if secret:  # passwords or one-time codes: only that the file is there
                w.left_out("passwords_or_codes_name_kept", path, cut=True, chars=len(text))
                text = ""
                w.notes["password_files"] = w.notes.get("password_files", 0) + 1
            text = re.sub(r"[ \t]+", " ", text).strip()
            # comments, replies and tracked changes in Office and LibreOffice files, after the text
            found = office_notes.notes(path) if ext in office_notes.OFFICE_EXT and not secret and not err else None
            if found:
                text = f"{text}\n\n{office_notes.as_text(found)}".strip()
            if len(text) > MAX_CHARS:
                w.left_out("text_cut", path, cut=True, chars=len(text) - MAX_CHARS, detail=ext)
            elif not text and not err and not secret:
                w.left_out("no_text_found_name_kept", path, cut=True, detail=ext, bytes=st.st_size)  # a scan, pictures only
            text = text[:MAX_CHARS]
            who = made_by(path, ext)
            mine = yours(who)  # False: the file names only other people, so it isn't written as yours
            w.add(id=str(path), kind="document", ts=from_unix(st.st_mtime),
                  author="me" if mine is not False else who.get("made_by") or who.get("last_saved_by"), is_me=mine, title=name,
                  text=text or name, thread=label, thread_name=str(path.parent),
                  meta={k: v for k, v in (("root", label), ("path", str(path)), ("ext", ext), ("bytes", st.st_size),
                                          ("created", from_unix(getattr(st, "st_birthtime", 0))),
                                          ("error", err), ("chars", len(text)), *office_notes.counts(found).items(),
                                          *((k, v[:200]) for k, v in who.items()),
                                          ("downloaded_from", where_from(path)),
                                          ("left_out", "passwords or codes: only its name is kept" if secret else None),
                                          *vault.items()) if v})
            if fetched:
                give_back.add(path)  # read: the copy on this Mac goes back to the cloud
    return budget


if __name__ == "__main__":
    main()
