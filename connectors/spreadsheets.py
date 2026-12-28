"""Excel's .xlsx (and Google Sheets', as Takeout has them) as tables, with the standard library only: a zip of XML, a file a sheet.
imports.py's catch-all reads one's rows as it does a CSV's, a mapping can read them too (mapped_exports.py), and one in a Takeout's
Drive is a document, its cells as text.

A cell is what you'd see in it, near enough: its text, its number, or the day or time its number stands for (Excel keeps a date as
the days since 1899; the cell's style says it's one). A formula is its last result.
"""

import io
import re
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta

import tables

XL = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
STRICT = "{http://purl.oclc.org/ooxml/spreadsheetml/main}"  # "Strict Open XML", which Excel can save too
SHEETS = 50  # read; the rest are counted
PART = 200 << 20  # bytes one sheet, or the texts they share, may unpack to
CELLS = 5_000_000  # in all, blanks among them too
# The number formats Excel has built in that are a date, a time or both, by their number.
DAYS, TIMES, BOTH = {14, 15, 16, 17, *range(27, 32), 36, *range(50, 59)}, {18, 19, 20, 21, 32, 33, 34, 35, 45, 46, 47}, {22}


def parts(z, name):
    """A part's elements as each ends, with Strict's names as the usual ones."""
    info = z.getinfo(name)
    if info.file_size > PART:
        raise ValueError("a sheet too large to read")
    with z.open(info) as f:
        if b"<!DOCTYPE" in f.read(1024):  # none has one: it could only be there to define entities
            raise ValueError("XML that declares entities isn't read")
    with z.open(info) as f:
        for _, el in ET.iterparse(f):
            yield el.tag.replace(STRICT, XL), el


def children(el, name):
    return [x for x in el.iter() if x.tag in (XL + name, STRICT + name)]


def words(el):
    """A text of several runs, without how it's said (Japanese's phonetic runs)."""
    out = []
    for x in el:
        tag = x.tag.rsplit("}", 1)[-1]
        if tag == "t":
            out.append(x.text or "")
        elif tag == "r":
            out += [t.text or "" for t in children(x, "t")]
    return "".join(out)


def told(code):
    """What a number format shows: "day", "time", "both", "long" (hours past 24, [h]:mm), or None for a number."""
    code = re.sub(r'"[^"]*"|\\.|_.|\*.', "", code.split(";")[0].lower())
    if re.search(r"\[(h+|m+|s+)\]", code):
        return "long"
    code = re.sub(r"\[[^\]]*\]", "", code)  # a color, a currency, a language
    if "general" in code or re.search(r"[#?]|e\+", code):
        return None
    clock = bool(re.search(r"h|s|am/pm", code))
    day = bool(re.search(r"[yd]", code)) or "m" in code and not clock
    return "both" if day and clock else "day" if day else "time" if clock else None


def styles(z, names):
    """What each cell style shows its numbers as (told)."""
    custom, out = {}, []
    if "xl/styles.xml" in names:
        for tag, el in parts(z, "xl/styles.xml"):
            if tag == XL + "numFmt":
                custom[el.get("numFmtId")] = told(el.get("formatCode") or "")
            elif tag == XL + "cellXfs":
                for x in children(el, "xf"):
                    n = x.get("numFmtId") or "0"
                    out.append(custom[n] if n in custom else "day" if int(n) in DAYS else "long" if n == "46" else "time" if int(n) in TIMES
                               else "both" if int(n) in BOTH else None)
    return out


def shown(v, how, since):
    """A stored number as its cell shows it: 45458.5 -> "2024-06-15 12:00:00" in a cell of dates; 0.1 + 0.2 -> "0.3"."""
    n = float(v)
    if how and 0 <= n < 2958466:  # the year 10000
        at = since + timedelta(seconds=round(n * 86400))
        if how == "long":
            s = round(n * 86400)
            return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}"
        if how == "time" or n < 1:
            return at.strftime("%H:%M:%S")
        if since.year < 1900 and n < 61:  # Excel counts a February 29, 1900 there never was
            at += timedelta(days=1)
        return at.strftime("%Y-%m-%d") if how == "day" else at.strftime("%Y-%m-%d %H:%M:%S")
    return str(int(n)) if n == int(n) and abs(n) < 1e15 else format(n, ".15g")


def column(ref):
    """"AB12" -> 27."""
    n = 0
    for c in re.match(r"[A-Z]*", ref or "")[0]:
        n = n * 26 + ord(c) - 64
    return n - 1


def sheets(data, left=None):
    """[(a sheet's name, its rows as lists of text)] of an .xlsx's bytes, blank rows and sheets out. left(how many): told of the sheets
    past the first 50."""
    out, cells = [], 0
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = set(z.namelist())
        shared = []
        if "xl/sharedStrings.xml" in names:
            for tag, el in parts(z, "xl/sharedStrings.xml"):
                if tag == XL + "si":
                    shared.append(words(el))
                    el.clear()
        look = styles(z, names)
        where = {}
        if "xl/_rels/workbook.xml.rels" in names:
            for _, r in parts(z, "xl/_rels/workbook.xml.rels"):
                if r.get("Id"):
                    t = r.get("Target") or ""
                    where[r.get("Id")] = t.lstrip("/") if t.startswith("/") else "xl/" + t
        listed, since = [], datetime(1899, 12, 30)
        for tag, el in parts(z, "xl/workbook.xml"):
            if tag == XL + "workbookPr" and el.get("date1904") in ("1", "true"):  # an old Mac's Excel
                since = datetime(1904, 1, 1)
            elif tag == XL + "sheet":
                part = where.get(next((v for k, v in el.items() if k.endswith("}id")), None))
                if part in names and "/worksheets/" in f"/{part}":  # (a chart can be a sheet)
                    listed.append((el.get("name") or f"Sheet {len(listed) + 1}", part))
        if left and len(listed) > SHEETS:
            left(len(listed) - SHEETS)
        for name, part in listed[:SHEETS]:
            rows = []
            for tag, el in parts(z, part):
                if tag != XL + "row":
                    continue
                row = []
                for c in el:
                    kind, v = c.get("t"), next((x.text for x in c if x.tag.endswith("}v")), None)
                    if kind == "inlineStr":
                        said = "".join(words(x) for x in c if x.tag.endswith("}is"))
                    elif v is None or kind == "e":  # nothing in it, or a formula that went wrong
                        continue
                    elif kind == "s":
                        said = shared[int(v)] if v.isdigit() and int(v) < len(shared) else ""
                    elif kind == "b":
                        said = "TRUE" if v == "1" else "FALSE"
                    elif kind in ("str", "d"):
                        said = v
                    else:
                        style = int(c.get("s") or 0)
                        try:
                            said = shown(v, look[style] if style < len(look) else None, since)
                        except (ValueError, OverflowError):
                            said = v
                    at = column(c.get("r"))
                    at = at if at >= len(row) else len(row)
                    cells += at + 1 - len(row)
                    if cells > CELLS:
                        raise ValueError("too many cells to read")
                    row += [""] * (at - len(row)) + [said]
                el.clear()
                if any(x.strip() for x in row):
                    rows.append(row)
            if rows:
                out.append((name, rows))
    return out


def as_data(data, left=None, above=None):
    """An .xlsx as an export's data: its one sheet's rows as dicts by column, or, of several, {the sheet's name: its rows}. above: a list
    that gets the lines over a sheet's table, as (the sheet's name, the lines)."""
    out = {}
    for name, rows in sheets(data, left):
        got, over, _ = tables.of_rows(rows)
        if over and above is not None:
            above.append((name, over))
        out[name] = got
    return next(iter(out.values())) if len(out) == 1 else out


def as_text(data, left=None):
    """An .xlsx as a document's text: each sheet's name, then its rows, their cells joined by " | "."""
    return "\n".join(line for name, rows in sheets(data, left)
                     for line in [f"Sheet: {name}", *(" | ".join(x.strip() for x in r if x.strip()) for r in rows)])
