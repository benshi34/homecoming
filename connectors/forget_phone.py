#!/usr/bin/env python3
"""What was read from an iPhone backup, taken out of the library, for one that turned out not to be yours: the phone's own
sources, the phone's copies in Messages and calls, iLEAPP's results and the decrypted copy of the backup. What this Mac
had stays, its own copies of what both had included (Writer.set_aside).

The index and the event stream are put out of use first, so nothing finds what was the phone's from then on, and
build_index.py makes new ones from what's left. Until all of it is out there's a file in the library that says so
(common.FORGETTING): whoever writes to the library next finishes first (common.library_lock)."""

import json
import os
import shutil
from collections import Counter

import build_index
import common
from common import LeftOut, copy_of, ileapp_runs, mac_copies, record_of, write_manifest

PHONE_ONLY = ("iphone_contacts", "health", "health_samples")  # and every phone_* source (iLEAPP)
LEDGERS = ("iphone", "iphone_backup", "ileapp")  # what reading the phone left out


def start():
    """{source: how many of its records were taken out}."""
    with common.library_lock():  # finishes one that was cut short
        (common.NORM.parent / common.FORGETTING).touch()
        return finish()


def finish():
    library = common.NORM.parent
    norm, phone = common.NORM, library / "raw/iphone"
    build_index.retire()
    remove(library / "stream")
    remove(phone / "files")  # before the Mac's records are read again below: no name from the phone's contacts
    build_index.keep_numbers()
    manifest = common.read_manifest()
    removed = {}
    # By the manifest and by the files there (a manifest a crash cut short names none of them).
    here = {p.stem for p in norm.glob("*.jsonl")}
    for src in sorted(k for k in set(manifest) | here if k.startswith("phone_") or k in PHONE_ONLY):
        (norm / f"{src}.jsonl").unlink(missing_ok=True)
        LeftOut(src).path.unlink(missing_ok=True)
        removed[src] = (manifest.pop(src, None) or {}).get("count", 0)
    for src in LEDGERS:
        LeftOut(src).path.unlink(missing_ok=True)
    manifest.pop("_ileapp_left_out", None)
    for src in ("imessage", "calls", "whatsapp", "apple_maps", "devices"):
        n = without_phone(src, manifest)
        if n:
            removed[src] = n
    write_manifest(manifest)
    remove(library / "mac_copies")  # they're back in their sources' files
    for run in ileapp_runs():
        remove(run)
    if phone.is_dir():  # backup.json, which says whose backup it is, last
        for p in sorted(phone.iterdir(), key=lambda p: p.name == "backup.json"):
            remove(p)
    (library / common.FORGETTING).unlink()
    print(f"Taken out: {json.dumps(removed)}", flush=True)
    return removed


def remove(path):
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def the_macs_own(src):
    """The Mac's copies set aside when the phone's took their place: from the file they're kept in, or, for a library
    read before there was one, from the Mac's Messages or calls as they were last copied."""
    aside = mac_copies(src)
    if aside.exists():
        with aside.open(encoding="utf-8") as f:
            for line in f:
                yield json.loads(line)
    elif src == "imessage":
        import imessage
        for rec in imessage.mac_records():
            yield record_of(src, rec)
    elif src == "calls":
        import calls
        for rec in calls.mac_records():
            yield record_of(src, rec)


def without_phone(src, manifest):
    """A source's file without the phone's records, and with the Mac's own back in it. How many were taken out."""
    path = common.NORM / f"{src}.jsonl"
    if not path.exists():
        return 0
    tmp = path.with_suffix(".jsonl.tmp")
    ids, kinds, times, dropped = set(), Counter(), [], 0
    with path.open(encoding="utf-8", errors="replace") as f, tmp.open("w", encoding="utf-8") as out:
        def keep(rec):
            common.write_record(out, rec)
            ids.add(rec.get("id"))
            kinds[rec.get("kind", "?")] += 1
            if rec.get("ts"):
                times[:] = [min([rec["ts"], *times[:1]]), max([rec["ts"], *times[1:]])]
        for line in f:
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            if copy_of(rec) == "iphone" or (src == "devices" and rec.get("kind") == "phone_line"):
                dropped += 1
            else:
                keep(rec)
        for rec in the_macs_own(src):
            if rec.get("id") not in ids:
                keep(rec)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, path)
    if src in manifest:
        first, last = times or (None, None)
        manifest[src].update(count=len(ids), kinds=dict(kinds), first=first, last=last)
    return dropped


if __name__ == "__main__":
    start()
    build_index.main()
