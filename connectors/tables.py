"""Tables in text files (.csv, .tsv and the like), however they were written: which characters, what's between the cells,
where the header is and whether there is one. imports.py's catch-all, the mappings (mapped_exports.py) and the app's
description of a file for sorting (bridge.py describe_export) all read a table through here, so they agree on its columns."""

import collections
import csv
import io
import re

DELIMITERS = (",", ";", "\t", "|")
SAMPLE = 60  # rows looked at to tell what a table is
csv.field_size_limit(1 << 24)  # a long note in a cell (the default refuses one over 128 KB, and the whole file with it)

# Words a header is made of. A first row with none of them, over columns that are all text, may be data: it's not taken
# for a header, so its values never pass for the names of columns.
HEADER_WORDS = set("""account action activity address age album amount answer app artist author authors back balance bio birth birthday body book
browser calories caption category channel city class code color comment comments company contact content count country course
created credit currency date day debit deck definition deleted description details device direction distance duration email end entry episode
event expires fee field file finished first folder format from front game genre group guid handle height host id identifier image
index isbn item items job key kind label language last latitude link list location longitude lyrics media member memo merchant
message method minutes model modified month name names note notes number occupation order organization owner page payee people
person phone photo place platform playlist podcast position post price priority product profile project publisher quantity
query question rating read reason recipient ref reference region result review role room score seconds sender series service
session show size song source stars start started state status steps store street subject subtitle summary symbol tag tags
team term text time timestamp timezone title to topic total track transaction type unit updated uri url user username value vendor
version video views visibility visited watched website week weight word words year zip""".split())
CAMEL = re.compile(r"[a-z]+(?:[A-Z][a-z0-9]+)+|[a-z][a-z0-9]*(?:[_.][a-z0-9]+)+|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+")


EVERYDAY_KOREAN = set("이다는에의을가고하한지사로를은서기아도시리어인일대나해스자전정")
# What older files are in, and how much a character says so (0 to 1), by its bytes: what's read a lot in that language says it is,
# since nearly any bytes read as something in each. The first of those that fit alike: Korean's are Chinese's too.
OLDER = {
    "cp949": lambda c, b: "가" <= c <= "힣" and len(b) == 2 and b[1] > 0xa0,
    "cp932": lambda c, b: 0.5 if len(b) == 1 else 0x81 <= b[0] <= 0x83 or 0x88 <= b[0] <= 0x97,  # Japanese (half: a bank's narrow kana)
    "gb18030": lambda c, b: len(b) == 2 and b[1] > 0xa0 and (b[0] in (0xa1, 0xa3) or 0xb0 <= b[0] <= 0xd7),
    "big5": lambda c, b: len(b) == 2 and 0xa1 <= b[0] <= 0xc6,
    "cp1251": lambda c, b: "а" <= c <= "я" or c == "ё" or 0.5 * ("А" <= c <= "Я"),  # Russian
}


def older(raw):
    """What a file from before UTF-8 is written in. Western ones (Windows-1252: older banks' and IMDb's) have an accent here and there
    among plain letters; one with runs of them is in another alphabet, the one it reads best in."""
    part = raw[:200_000]
    runs = [len(x) for x in re.findall(rb"[\x80-\xff]+", part)]
    if runs.count(1) >= 0.6 * sum(runs):
        return "cp1252"
    best, most = "cp1252", 0.6
    for name, says in OLDER.items():
        text = part.decode(name, "replace")
        # Accents side by side in a word of plain letters (Portuguese's ação) read as another alphabet's too, in the middle of that word.
        inside = [bool(re.search("[A-Za-z]", w)) for w in re.findall(r"[^\W\d_]+", text) if not w.isascii()]
        if sum(inside) > 0.5 * len(inside):
            continue
        words = [c for c in text if ord(c) > 127]
        fits = sum(says(c, c.encode(name, "replace")) for c in words) / max(1, len(words))
        if name == "cp949" and sum(c in EVERYDAY_KOREAN for c in words) < 0.1 * len(words):
            continue
        if fits > most:
            best, most = name, fits
    return best


def decoded(raw):
    """A text file's words: UTF-8, UTF-16 (Excel's "Unicode text"; with its mark or by its zeros), else what older files
    are in (older())."""
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return raw.decode("utf-16", "replace")
    head = raw[:400]
    if len(head) >= 8 and head.count(0) > len(head) / 3:
        return raw.decode("utf-16-le" if head[1::2].count(0) > head[::2].count(0) else "utf-16-be", "replace").lstrip("\ufeff")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError as x:
        # A stray byte or a file cut off in the middle of a character is still UTF-8: more of it is than isn't.
        good = raw.decode("utf-8", "ignore")
        accents = sum(1 for c in good if ord(c) > 127)
        bad = len(raw) - len(good.encode("utf-8"))
        return raw.decode("utf-8-sig", "replace") if accents > bad or x.start >= len(raw) - 3 and min(raw[x.start:]) > 127 else raw.decode(older(raw), "replace")


def text_of(e):
    """An export entry's text (imports.Entry, or a test's stand-in with only text())."""
    return decoded(e.read()) if hasattr(e, "read") else e.text().lstrip("\ufeff")


def split(text, delimiter=","):
    """A table's rows as lists of cells, the blank lines out (a blank line inside quotes is a cell's own)."""
    for row in csv.reader(io.StringIO(text.replace("\x00", ""), newline=""), delimiter=delimiter):
        if len(row) > 1 or row and row[0].strip():
            yield row


def _sample(text, delimiter):
    out = []
    try:
        for row in split(text[:400_000], delimiter):
            out.append(row)
            if len(out) >= SAMPLE:
                break
    except csv.Error:
        pass
    return out


def width_of(rows):
    """How many cells a table's rows have: what most of its rows with more than one do."""
    n = collections.Counter(len(r) for r in rows if len(r) > 1)
    return max(n, key=lambda k: (n[k], k)) if n else 1


def delimiter_of(text):
    """What's between a table's cells: the one that splits the most rows alike. A comma when nothing does better: with
    decimal commas (12,35) in a table split by semicolons, commas split its rows unevenly, or its header differently."""
    best, most = ",", 0.0
    for d in DELIMITERS:
        rows = _sample(text, d)
        w = width_of(rows)
        if w < 2:
            continue
        first = next((r for r in rows if len(r) == w), rows[0])
        alike = sum(1 for r in rows if len(r) == w) / len(rows)
        # A name of a column has none of the others in it, or nearly none: "Buchungstag;Betrag" split at a comma does.
        clean = sum(1 for c in first if not any(o in c for o in DELIMITERS if o != d)) / w
        score = alike * clean * (1 + min(w, 12) / 100)
        if score > most + 1e-9:
            best, most = d, score
    return best


DATE = re.compile(r"\s*(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{8}|\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{2,4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})(?:[T ,].*)?\s*", re.S)
NUMBER = re.compile(r"\s*[-+(]?\s*(?:[$€£¥₹]|[A-Z]{3}\s)?\s*[-+]?\d[\d.,'\u00a0\u202f ]*\s*(?:[$€£¥₹%]|[A-Z]{3})?\)?\s*")
OTHER = re.compile(r"\s*(?:https?://\S+|\S+@\S+\.\w+|(?=[0-9a-f-]*\d)[0-9a-f-]{16,}|\d{1,2}:\d\d(?::\d\d)?(?:\s*[AaPp]\.?[Mm]\.?)?|true|false)\s*", re.I)


def typed(cell):
    """Whether a cell is a date, a time, a number or an amount, a link, an address or an id: a value, never a column's name."""
    return bool(DATE.fullmatch(cell) or NUMBER.fullmatch(cell) or OTHER.fullmatch(cell))


def is_header(row, rows):
    """Whether a table's first full row names its columns, rather than being the first of its rows."""
    cells = [c.strip() for c in row]
    if not any(cells):
        return False
    years = [c for c in cells if re.fullmatch(r"(19|20)\d\d(-\d\d)?", c)]  # a table by year has them for names
    if any(typed(c) and c not in years for c in cells):
        return False
    words = lambda c: re.findall(r"[^\W\d_]+", re.sub(r"([a-z])([A-Z])", r"\1 \2", c).lower())  # noqa: E731
    known = lambda c: sum(w in HEADER_WORDS or w.rstrip("s") in HEADER_WORDS for w in words(c))  # noqa: E731
    # A name is short: "First date at the pier" is what somebody wrote, though it has "date" in it.
    named = sum(1 for c in cells if CAMEL.fullmatch(c) or len(words(c)) <= 4 and known(c) * 3 >= max(1, len(words(c))))
    filled = [c for c in cells if c]
    if named * 2 > len(filled):
        return True
    # Fewer than most of them: names if each is one word (Title, Director), or a column has dates or numbers.
    single = all(len(words(c)) <= 1 or CAMEL.fullmatch(c) for c in filled)
    under = [r for r in rows if len(r) == len(row)]
    if not under:  # nothing under it: an empty table's names, or the only words there are
        return single and len(filled) > 1
    under_it = lambda i: [r[i] for r in under if r[i].strip()]  # noqa: E731
    if named * 3 >= len(filled) and (single or any(c and (v := under_it(i)) and sum(map(typed, v)) >= 0.6 * len(v) for i, c in enumerate(cells))):
        return True
    # Names in another language: a column of dates or numbers under a cell that's neither says the cell is its name.
    return any(c and sum(1 for r in under if typed(r[i])) >= max(1, 0.6 * len(under)) for i, c in enumerate(cells))


def names_of(row, width):
    """A header's names, each its own: an empty one by its place ("Column 3"), a second "Amount" as "Amount (2)"."""
    out, seen = [], collections.Counter()
    for i in range(max(width, len(row))):
        name = row[i] if i < len(row) and row[i].strip() else f"Column {i + 1}"
        seen[name] += 1
        out.append(name if seen[name] == 1 else f"{name} ({seen[name]})")
    return out


def table(text, fields=()):
    """(rows, before, headed): a file's one table as dicts by column, the lines before its header (a statement's account
    and dates), and whether it has a header at all. Without one, its columns are "Column 1" and on, and its first row is a
    row. fields: names a mapping uses; a first row that has any is the header. A row with more cells than the header keeps
    them under None, as csv.DictReader has it."""
    return of_rows(list(split(text, delimiter_of(text))), fields)


def of_rows(rows, fields=()):
    """table(), of rows as lists of cells: a spreadsheet's (spreadsheets.py)."""
    if not rows:
        return [], [], True
    sample = rows[:SAMPLE]
    width = width_of(sample)
    known = lambda r: any(c.strip() in fields for c in r)  # noqa: E731
    # The header is the first row that's as wide as the table is, near its top: above it are a statement's own lines.
    at = next((i for i, r in enumerate(sample) if known(r)), None) if fields else None
    if at is None:
        at = next((i for i, r in enumerate(sample[:40]) if len(r) == width), 0)
        if at and len(rows[0]) > 1 and is_header(rows[0], rows[1:SAMPLE]) and abs(len(rows[0]) - width) <= 1:
            at = 0  # its header is a cell short, or long, of its rows (a comma at each row's end)
    head = rows[at]
    headed = known(head) or is_header(head, rows[at + 1:SAMPLE])
    names = names_of([c.strip() for c in head], len(head)) if headed else names_of([], width)
    out = []
    for r in rows[at + 1 if headed else at:]:
        d = dict(zip(names, r))
        d.update(dict.fromkeys(names[len(r):]))
        if len(r) > len(names):
            if any(c.strip() for c in r[len(names):]):
                d[None] = r[len(names):]
        out.append(d)
    return out, rows[:at], headed


def under_header(text, header):
    """One table of several in a file: (its rows, the lines it's on), from the line that starts with `header` to the next blank
    line that isn't inside a cell. None when no line does."""
    lines = text.splitlines()
    plain = lambda s: s.replace('"', "").lstrip()  # noqa: E731
    start = next((i for i, x in enumerate(lines) if plain(x).startswith(plain(header))), None)
    if start is None:
        return None
    # What's between its cells: the header's own, given; else what splits it best.
    rest = "\n".join(lines[start:start + 400])
    delimiter = "," if "," in header else delimiter_of(rest)
    reader = csv.reader((x + "\n" for x in lines[start:]), delimiter=delimiter)
    rows, end = [], start
    for row in reader:
        if not row or len(row) == 1 and not row[0].strip():
            break
        rows.append(row)
        end = start + reader.line_num
    if len(rows) == 1 or end - start > 50 * len(rows) + 200:  # a quote that's never closed took the rest of the file: by lines
        end = next((i for i in range(start + 1, len(lines)) if not lines[i].strip()), len(lines))
        rows = [r for r in csv.reader(io.StringIO("\n".join(lines[start:end])), delimiter=delimiter) if r]
    return rows, range(start, end)


# ---------------------------------------------------------------- the same rows in another export

COPY = re.compile(r"(?:\s*\(\d+\)|\s+copy(?:\s*\d+)?|(?<=[a-z])\s+\d{1,2})$", re.I)  # "transactions (2)", "transactions copy", "transactions 2"
DATED = re.compile(r"\b(?:19|20)\d\d[-/.]?(?:0\d|1[0-2])\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b|\b1[0-9]{9}(?:\d{3})?\b|\b[A-Z][a-z]{2,8}\.? \d{1,2},? (?:19|20)\d\d\b"
                   r"|\b\d{1,2} [A-Z][a-z]{2,8}\.?,? (?:19|20)\d\d\b")


class Repeats:
    """Which rows an earlier file had already: a service's next export has all it had before and a little more, and a bank's
    downloads overlap. Rows are compared by what's in them, never by their place in the file (new ones go on top), and counted: two
    coffees on one day are two rows of each file, so two are kept, not one and not four.

    A file is another's later copy when it's in the same place with the same name ("transactions (2)" is "transactions"). One
    whose name differs only in its numbers (Activity_20240101, Activity_20240401) can overlap it too, but two days' heart rates
    can be alike and be two things: only its rows with a date in them are compared."""

    def __init__(self):
        self.before, self.here, self.file = collections.Counter(), collections.Counter(), None

    def start(self, e):
        """A new file: what the last one had joins what's known."""
        for k, n in self.here.items():
            self.before[k] = max(self.before[k], n)
        self.here.clear()
        folder, _, name = e.path.rpartition("/")
        stem, ext = name.rsplit(".", 1) if "." in name else (name, "")
        same = COPY.sub("", stem)
        self.file = (e.origin.split("/")[0] if e.origin else "", folder, ext.lower()), same, re.sub(r"\d+", "#", same)

    def again(self, part, text):
        """Whether this row of the file, in its list `part`, is one an earlier file had."""
        place, same, like = self.file
        k = (place, part, like if DATED.search(text) else same, hash(text))
        self.here[k] += 1
        return self.here[k] <= self.before[k]
