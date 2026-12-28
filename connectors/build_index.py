"""Load every corpus/normalized/*.jsonl into one searchable SQLite DB: corpus/corpus.db
(records table + FTS5 full-text index over title/text/author/thread/participants).

One email is one record: the same message (by Message-ID) read from Mail on this Mac and from a mailbox export
(Takeout's Gmail, an exported Outlook mailbox) is kept once, the export's copy, and Mail's count of the others goes in
the manifest's notes. Each source's own file keeps every message it read. Apple Health's own export is the same with an
iPhone backup's Health: the backup's days, nights, workouts and readings are kept, and the export's of the same are left out.

Only the sources whose files changed since the last build are loaded again (built_from keeps each file's size, time
and a hash of what it says: one written again the same is left as it is), into a clone of the database that then
takes its place, so a search never sees half a build. Mail goes again whenever a source with emails does (which of
its emails are an export's depends on them), and Health's export whenever the backup's Health does. It's built from nothing when the database is from before this (or
UMP_FULL_INDEX=1), when most of it changed, or when it has come to hold a lot of free space from what it dropped.

Before writing, allow twice the sources' size (only changed sources for an update, after cloning), plus
UMP_INDEX_MARGIN_MB (5120 by default: room for macOS to grow swap after the build). Too little space or a disk that
fills leaves the last index in place, records why in the manifest, and skips the stream so the next read can try again."""

import ctypes
import datetime as dt
import errno
import hashlib
import json
import os
import shutil
import sqlite3
from contextlib import closing, contextmanager
from itertools import islice

import health_export
from common import CORPUS, FIELDS, MANIFEST, NORM, library_lock, write_manifest

DB = CORPUS / "corpus.db"
OLD = CORPUS / "corpus.db.old"  # the last index, while there's none to search (forget_phone.py)
COLS = [f for f in FIELDS]
SCHEMA = 2  # v2 reserves record numbers across incremental updates, full builds and deletions
FTS_COLS = "title, text, author, thread_name, participants"
ASIDE = (health_export.DAYS, health_export.SAMPLES)  # loaded after the sources they step aside for (health_export.STEPS_ASIDE_FOR)
SAME = {"mail": "in_an_export", **dict.fromkeys(ASIDE, "in_the_iphone_backup")}  # the manifest's note of how many were left out


class _NotEnoughSpace(Exception):
    def __init__(self, free_bytes, need_bytes):
        super().__init__(free_bytes, need_bytes)
        self.free_bytes = free_bytes
        self.need_bytes = need_bytes


def margin_bytes():
    try:
        return max(0, int(os.environ.get("UMP_INDEX_MARGIN_MB", "5120"))) * (1 << 20)
    except ValueError:
        return 5120 * (1 << 20)


def free_bytes():
    return shutil.disk_usage(CORPUS).free


def space_needed(sizes):
    return 2 * sum(sizes) + margin_bytes()


def ensure_space(need):
    free = free_bytes()
    if free < need:
        raise _NotEnoughSpace(free, need)
    return free


def is_disk_full(error):
    if isinstance(error, OSError):
        return error.errno == errno.ENOSPC
    if isinstance(error, sqlite3.OperationalError):
        if getattr(error, "sqlite_errorcode", None) == getattr(sqlite3, "SQLITE_FULL", 13):
            return True
        text = str(error).lower()
        return "database or disk is full" in text or "sqlite_full" in text
    return False


@contextmanager
def disk_full_guard(need):
    try:
        yield
    except (sqlite3.OperationalError, OSError) as error:
        if not is_disk_full(error):
            raise
        raise _NotEnoughSpace(free_bytes(), need) from error


def note_not_rebuilt(note=None):
    """Record a skipped build, or clear it before a successful swap. A failure keeps the manifest's stamp: the
    app tries an older index once per stamp, so changing it on every failed attempt would keep it retrying."""
    stamp = None
    try:
        stamp = MANIFEST.stat()
        manifest = json.loads(MANIFEST.read_text())
    except (OSError, ValueError):
        manifest = {}
    if not isinstance(manifest, dict):
        manifest = {}
    index = manifest.get("index")
    if not isinstance(index, dict):
        index = {}
    if note is not None:
        index["not_rebuilt"] = note
    elif "not_rebuilt" in index:
        index.pop("not_rebuilt")
    else:
        return
    if index:
        manifest["index"] = index
    else:
        manifest.pop("index", None)
    write_manifest(manifest)
    if note is not None:
        # A manual full rebuild can start with the index newer than the manifest. Make it stale once in that
        # case, then preserve this stamp on retries. A successful swap touches the index after clearing the note.
        at = stamp.st_mtime_ns if stamp is not None else MANIFEST.stat().st_mtime_ns
        if DB.exists() and at <= DB.stat().st_mtime_ns:
            at = DB.stat().st_mtime_ns + 1_000_000
        os.utime(MANIFEST, ns=(MANIFEST.stat().st_atime_ns, at))


def stop_not_rebuilt(tmp, free, need):
    tmp.unlink(missing_ok=True)
    note_not_rebuilt({"free_bytes": free, "need_bytes": need,
                      "at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")})
    print(f"index: not rebuilt: {free / 1e9:.1f} GB free, it needs about {need / 1e9:.1f} GB. "
          "The last index stays; the next read tries again.")


def note_same(same):
    """How many of a source's records were already in the library from another (SAME), in the manifest. Written only when
    it changes, and before the new index is in place: an index older than the manifest is rebuilt."""
    try:
        manifest = json.loads(MANIFEST.read_text())
    except (OSError, ValueError):
        return
    changed = False
    for source, n in same.items():
        entry = manifest.get(source)
        if not entry:
            continue
        notes = dict(entry.get("notes") or {})
        if n:
            notes[SAME[source]] = n
        else:
            notes.pop(SAME[source], None)
        if notes == (entry.get("notes") or {}):
            continue
        changed = True
        if notes:
            entry["notes"] = notes
        else:
            entry.pop("notes", None)
    if changed:
        write_manifest(manifest)


class Rows:
    """A normalized file's records as table rows, read a line at a time (never all of a source at once). emails: the
    export emails' ids so far (Mail's copies of them are left out, and counted). has: a test for a record another source
    has already, left out and counted too. Afterwards: how many rows, how many were left out, whether it had emails, and
    the hash of the file."""

    def __init__(self, path, emails, has=None):
        self.path, self.emails, self.n, self.same, self.email, self.hash = path, emails, 0, 0, False, hashlib.sha1()
        self.has = has

    def __iter__(self):
        with self.path.open("rb") as f:
            for line in f:
                self.hash.update(line)
                r = json.loads(line)
                if r.get("kind") == "email":
                    self.email = True
                    if r.get("id") in self.emails and self.path.stem == "mail":
                        self.same += 1
                        continue
                    self.emails.add(r.get("id"))
                if self.has and self.has(r):
                    self.same += 1
                    continue
                r["is_me"] = None if r.get("is_me") is None else int(bool(r["is_me"]))
                for k in ("participants", "meta"):
                    if r.get(k) is None:
                        r[k] = None
                    elif k == "meta":
                        r[k] = json.dumps(r[k], ensure_ascii=False)
                    elif isinstance(r[k], (list, tuple)):
                        r[k] = ", ".join(map(str, r[k]))
                    else:  # one record from one app shaped oddly mustn't stop the whole index
                        r[k] = str(r[k])
                self.n += 1
                yield tuple(r.get(c) for c in COLS)


def file_hash(path):
    h = hashlib.sha1()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def files():
    """{source: (size, mtime_ns, path)} of the normalized files, Mail on this Mac last: an email it shares with an
    export is the export's. Health's export just before it, after the iPhone backup's."""
    out = {}
    for path in sorted(NORM.glob("*.jsonl"), key=lambda p: (p.stem == "mail", p.stem in ASIDE, p.stem)):
        st = path.stat()
        out[path.stem] = (st.st_size, st.st_mtime_ns, path)
    return out


def load(con, source, f, emails):
    """One source's file into the table, and noted in built_from. Returns its Rows."""
    rows = Rows(f[2], emails, health_export.in_the_backup(con) if source in ASIDE else None)
    # Stage a source in bulk, then join it to its permanent numbers. Assigning numbers as records are inserted
    # would make a saved Ask citation point elsewhere after a source is re-read or the index is rebuilt.
    con.execute(f"create temp table if not exists incoming as select {', '.join(COLS)} from records where 0")
    records = iter(rows)
    # Bound the staging space even for a multi-gigabyte mailbox or message history.
    for batch in iter(lambda: list(islice(records, 512)), []):
        con.execute("delete from incoming")
        con.executemany(f"insert into incoming values ({', '.join('?' * len(COLS))})", batch)
        if source.endswith("_mail"):  # read as its folder's name before (imports.py mail_source): an email keeps that number
            con.execute("""update record_ids set key = record_key(?, i.id) from incoming i
                           where record_ids.key = record_key(?, i.id) and i.kind = 'email'
                             and not exists (select 1 from record_ids k where k.key = record_key(?, i.id))
                             and not exists (select 1 from records r where r.rowid = record_ids.rowid)""",
                        (source, source.removesuffix("_mail"), source))
        con.execute("""insert into record_ids (key)
                       select distinct record_key(source, id) from incoming i
                       where not exists (select 1 from record_ids k where k.key = record_key(i.source, i.id))""")
        con.execute(f"""insert or ignore into records (rowid, {', '.join(COLS)})
                        select k.rowid, {', '.join('i.' + c for c in COLS)} from incoming i
                        join record_ids k on k.key = record_key(i.source, i.id)""")
    con.execute("delete from incoming")
    con.execute("insert into built_from values (?, ?, ?, ?, ?, ?)", (source, f[0], f[1], rows.hash.hexdigest(), rows.n, rows.same))
    return rows


def record_key(source, rid):
    # Deleted records leave only an opaque reservation, not their original source or identifier.
    return hashlib.sha256(json.dumps([source, rid], ensure_ascii=False).encode()).hexdigest()


def fresh(tmp, now):
    """A new database with every source in it: {source: (rows, left out as another's)}."""
    need = space_needed(f[0] for f in now.values())
    with disk_full_guard(need):
        ensure_space(need)
        with closing(sqlite3.connect(tmp)) as con:
            con.create_function("record_key", 2, record_key, deterministic=True)
            con.execute("pragma journal_mode = off")  # a file of its own until it's done: nothing to roll back to
            con.executescript(f"""
                create table records (rowid integer primary key, {", ".join(f"{c} text" for c in COLS)}, unique(source, id));
                create table record_ids (rowid integer primary key, key text not null unique);
                create virtual table fts using fts5({FTS_COLS},
                    content='records', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2');
                create table built_from (source text primary key, size integer, mtime_ns integer, hash text, rows integer, same integer);
            """)
            last = DB if DB.exists() else OLD
            if last.exists():
                previous = sqlite3.connect(f"file:{last}?mode=ro", uri=True)
                try:
                    # Keep reservations for deleted records too: a missing citation must never open a new record. On the
                    # first v2 build, adopt the existing numbers so saved answers survive the upgrade.
                    if previous.execute("select 1 from sqlite_master where name = 'record_ids'").fetchone():
                        reserved = previous.execute("select rowid, key from record_ids")
                    else:
                        reserved = ((rowid, record_key(source, rid)) for rowid, source, rid in previous.execute("select rowid, source, id from records"))
                    con.executemany("insert into record_ids (rowid, key) values (?, ?)", reserved)
                finally:
                    previous.close()
            totals, emails = {}, set()
            for source, f in now.items():
                r = load(con, source, f, emails)
                totals[source] = (r.n, r.same)
            con.executescript(f"""
                insert into fts(fts) values('rebuild');
                create index records_ts on records(ts);
                create index records_source_ts on records(source, ts);
                create index records_thread_ts on records(thread, ts);
                create index records_kind_source on records(kind, source);
                pragma user_version = {SCHEMA};
            """)
            con.commit()
    return totals, True


def clone(src, dst):
    """dst as an APFS clone of src (no copying, no space until one changes), else a plain copy."""
    try:
        if ctypes.CDLL(None).clonefile(os.fsencode(src), os.fsencode(dst), 0) == 0:
            return
    except (OSError, AttributeError):
        pass
    shutil.copyfile(src, dst)


def built():
    """{source: (size, mtime_ns, hash, rows, same)} the database was built from, or None if it wasn't built this way."""
    try:
        con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
        try:
            if con.execute("pragma user_version").fetchone()[0] != SCHEMA:
                return None
            return {s: tuple(x) for s, *x in con.execute("select source, size, mtime_ns, hash, rows, same from built_from")}
        finally:
            con.close()
    except sqlite3.Error:
        return None


def retire():
    """The index put out of use: nothing is found until the next one is built, from nothing."""
    if DB.exists():
        DB.replace(OLD)


def keep_numbers():
    """The retired index cut down to its records' numbers, all the next one needs of it."""
    if not OLD.exists():
        return
    tmp = OLD.with_suffix(".old.tmp")
    tmp.unlink(missing_ok=True)
    try:
        with closing(sqlite3.connect(tmp)) as con:
            con.create_function("record_key", 2, record_key, deterministic=True)
            con.execute("attach ? as last", (str(OLD),))
            numbered = con.execute("select 1 from last.sqlite_master where name = 'record_ids'").fetchone()
            con.execute("create table record_ids as select " + ("rowid, key from last.record_ids" if numbered else
                                                                "rowid, record_key(source, id) as key from last.records"))
            con.commit()
        tmp.replace(OLD)
    except sqlite3.Error as e:  # it stays whole until the next one is built
        print(f"index: the last one couldn't be cut down ({e})")
    finally:
        tmp.unlink(missing_ok=True)


def drop(con, source):
    """A source's records out of the table and the search index (an index of another table's text is told what it had)."""
    con.execute(f"insert into fts(fts, rowid, {FTS_COLS}) select 'delete', rowid, {FTS_COLS} from records where source = ?", (source,))
    con.execute("delete from records where source = ?", (source,))
    con.execute("delete from built_from where source = ?", (source,))


def index_text(con, source):
    con.execute(f"insert into fts(rowid, {FTS_COLS}) select rowid, {FTS_COLS} from records where source = ?", (source,))


def update(tmp, now, was):
    """The database, cloned to tmp, with the sources whose files changed loaded again: {source: (rows, left out as
    another's)}, and whether Mail's were counted again. None when building it from nothing is as quick (most of it changed)
    or tidier (it holds a lot of free space)."""
    touched = [s for s in now if now[s][:2] != was.get(s, (None, None))[:2]]
    hashes = {s: file_hash(now[s][2]) for s in touched if s in was}
    same_text = [s for s in hashes if hashes[s] == was[s][2]]  # written again, saying the same
    changed = [s for s in touched if s not in same_text]
    gone = [s for s in was if s not in now]
    if {*changed, *gone} & set(health_export.STEPS_ASIDE_FOR):  # what the backup has of the export's may be different now
        changed += [s for s in ASIDE if s in now and s not in changed]
        same_text = [s for s in same_text if s not in changed]
    if sum(now[s][0] for s in changed) + sum(was[s][0] for s in gone) > sum(f[0] for f in now.values()) / 2:
        return None
    need = space_needed(now[s][0] for s in changed)
    with disk_full_guard(need):
        clone(DB, tmp)
        ensure_space(need)  # a plain copy has already paid for itself; an APFS clone has not
        with closing(sqlite3.connect(tmp)) as con:
            con.create_function("record_key", 2, record_key, deterministic=True)
            con.execute("pragma journal_mode = off")
            if con.execute("pragma freelist_count").fetchone()[0] * 4 > con.execute("pragma page_count").fetchone()[0]:
                return None
            for s in same_text:
                con.execute("update built_from set size = ?, mtime_ns = ? where source = ?", (now[s][0], now[s][1], s))
            totals = {s: (n, same) for s, (_, _, _, n, same) in was.items()}
            emails_moved = False  # an export's emails changed: which of Mail's it has may be different now
            for s in gone + changed:
                if s != "mail":
                    emails_moved = emails_moved or con.execute("select 1 from records where kind = 'email' and source = ? limit 1", (s,)).fetchone() is not None
                    drop(con, s)
                    totals.pop(s, None)
            if any(s.endswith("_mail") for s in changed):  # one may have an email Mail's copy had the number of (load)
                drop(con, "mail")
                emails_moved = True
            for s in sorted(changed, key=lambda s: s in ASIDE):
                if s != "mail":
                    r = load(con, s, now[s], set())
                    index_text(con, s)
                    totals[s] = (r.n, r.same)
                    emails_moved = emails_moved or r.email
            mail = "mail" in now and (emails_moved or "mail" in changed)
            if mail or "mail" in gone:
                drop(con, "mail")
                totals.pop("mail", None)
            if mail:
                emails = {i for (i,) in con.execute("select id from records where kind = 'email' and source != 'mail'")}
                r = load(con, "mail", now["mail"], emails)
                index_text(con, "mail")
                totals["mail"] = (r.n, r.same)
            con.commit()
    again = [s for s in changed if s != "mail"] + (["mail"] if mail else [])
    print(f"index: read again {', '.join(again) or 'nothing'}" + (f"; taken out {', '.join(gone)}" if gone else ""))
    return {s: totals[s] for s in now if s in totals}, mail or "mail" in gone


@library_lock()
def main():
    """Whether the index was built (not, when there isn't the space)."""
    tmp = DB.with_suffix(".db.tmp")
    tmp.unlink(missing_ok=True)
    now = files()
    was = built() if DB.exists() and os.environ.get("UMP_FULL_INDEX") != "1" else None
    try:
        result = update(tmp, now, was) if was is not None else None
        if result is None:
            tmp.unlink(missing_ok=True)
            result = fresh(tmp, now)
        totals, mail = result
        # Mail's when what it shares with an export was counted again; the others' whenever they're there (their reader
        # writes its notes anew, whether or not what it read has changed).
        note_same({s: totals[s][1] for s in ASIDE + (("mail",) if mail else ()) if s in totals})
        note_not_rebuilt()
        tmp.replace(DB)
        os.utime(DB)  # newer than the manifest it was built from, note included: the app rebuilds an index older than it
        OLD.unlink(missing_ok=True)
    except _NotEnoughSpace as error:
        stop_not_rebuilt(tmp, error.free_bytes, error.need_bytes)
        return False
    finally:
        tmp.unlink(missing_ok=True)
    for k, (n, same) in totals.items():
        print(f"{k:18s} {n:>8,}" + (f"  ({same:,} already {SAME[k].replace('_', ' ').replace('iphone', 'iPhone')})" if same else ""))
    print(f"{'TOTAL':18s} {sum(n for n, _ in totals.values()):>8,}  -> {DB}")
    # The event stream (corpus/stream/), for the months whose records changed. Never fails the index.
    try:
        import stream
        stream.build()
    except Exception as e:  # noqa: BLE001
        print(f"stream: not updated ({type(e).__name__}: {e})")
    return True


if __name__ == "__main__":
    main()
