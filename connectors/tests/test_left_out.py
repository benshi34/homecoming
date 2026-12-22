"""What the collectors leave out is recorded (common.py's LeftOut) and reported in plain words (left_out.py), on a
made-up home folder and corpus.

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CONNECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CONNECTORS))
MARK = "PLUMCAKE"  # in every made-up file's text: it must never reach the record of what was left out, or the report

try:
    import pypdf  # noqa: F401
except ImportError:
    pypdf = None


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.home, self.corpus = Path(t.name) / "home", Path(t.name) / "corpus"
        self.home.mkdir()
        self.corpus.mkdir()
        (self.corpus / "identity.json").write_text('{"names":["Ada Lovelace"],"emails":[],"usernames":[],"phones":[]}')

    def py(self, code, ok=True):
        env = {**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus)}
        r = subprocess.run([sys.executable, "-c", code], cwd=CONNECTORS, env=env, capture_output=True, text=True, timeout=120)
        if ok:
            self.assertEqual(r.returncode, 0, r.stderr)
        return r

    def left(self, source):
        """(entries, kept) of a source's left-out file."""
        f = self.corpus / "left_out" / f"{source}.jsonl"
        lines = [json.loads(l) for l in f.read_text().splitlines()] if f.exists() else []
        return [e for e in lines if "reason" in e], next((e for e in lines if "kept" in e), None)

    def report(self, *args):
        r = subprocess.run([sys.executable, str(CONNECTORS / "left_out.py"), "--corpus", str(self.corpus), *args],
                           env={**os.environ, "HOME": str(self.home)}, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout


class RecorderTests(Base):
    def test_writer_records_what_it_left_out_and_what_it_kept(self):
        self.py("""
from common import Writer, cut_text, left_out
with Writer("toys", "made up") as w:
    w.add(id="1", kind="note", text="x" * 30)
    w.add(id="2", kind="note", text=cut_text("y" * 100, 40, "note-2"))
    w.left_out("file_too_big", "/toys/big.bin", bytes=5000, detail=".bin")
    for i in range(1000):
        w.left_out("row_without_time", "toy_table", tally=True, rows=1)
    left_out("could_not_be_read", "/toys/locked.db", detail="DatabaseError")  # a helper with no Writer in hand
""")
        entries, kept = self.left("toys")
        self.assertEqual(kept["kept"], {"records": 2, "chars": 70, "kinds": {"note": 2}})
        self.assertEqual(kept["source"], "toys")
        by = {e["reason"]: e for e in entries}
        self.assertEqual(by["text_cut"], {"reason": "text_cut", "what": "note-2", "cut": True, "chars": 60})
        self.assertEqual(by["file_too_big"], {"reason": "file_too_big", "what": "/toys/big.bin", "detail": ".bin", "bytes": 5000})
        self.assertEqual(by["row_without_time"], {"reason": "row_without_time", "what": "toy_table", "n": 1000, "rows": 1000},
                         "a rule that drops rows by the thousand is one line, counted")
        self.assertEqual(by["could_not_be_read"]["what"], "/toys/locked.db")
        self.assertEqual(len(entries), 4)

    def test_a_run_that_leaves_nothing_out_says_so(self):
        self.py('from common import Writer\nwith Writer("toys", "made up") as w:\n    w.add(id="1", kind="note", text="hello")')
        entries, kept = self.left("toys")
        self.assertEqual(entries, [])
        self.assertEqual(kept["kept"]["records"], 1)
        self.assertIn("Nothing was left out or cut short.", self.report())

    def test_a_failed_run_keeps_the_last_runs_record(self):
        ok = 'from common import Writer\nwith Writer("toys", "made up") as w:\n    w.left_out("file_too_big", "first-run.bin", bytes=9)'
        self.py(ok)
        r = self.py('from common import Writer\nwith Writer("toys", "made up") as w:\n    w.left_out("file_too_big", "second-run.bin")\n'
                    '    raise RuntimeError("stopped")', ok=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual([e["what"] for e in self.left("toys")[0]], ["first-run.bin"])
        self.assertEqual(list((self.corpus / "left_out").glob("*.tmp")), [], "no half-written file is left behind")

    def test_each_run_replaces_the_record_and_unchanged_things_carry_over(self):
        self.py('from common import Writer\nwith Writer("toys", "made up") as w:\n'
                '    w.left_out("text_cut", "a.txt", cut=True, chars=7)\n    w.left_out("file_too_big", "gone.bin")')
        self.py('from common import Writer\nwith Writer("toys", "made up") as w:\n    w.still_left_out("a.txt")\n    w.still_left_out("never-seen.txt")')
        self.assertEqual(self.left("toys")[0], [{"reason": "text_cut", "what": "a.txt", "cut": True, "chars": 7}])

    def test_sizes_are_named_and_nothing_is_recorded_outside_a_run(self):
        self.py('from common import left_out, cut_text\nleft_out("text_cut", "a", chars=3)\nassert cut_text("abcdef", 2, "a") == "ab"')
        self.assertFalse((self.corpus / "left_out").exists())
        r = self.py('from common import Writer\nwith Writer("toys", "made up") as w:\n    w.left_out("text_cut", "a", words=3)', ok=False)
        self.assertIn("unknown sizes", r.stderr)

    def test_a_step_with_no_writer_records_too(self):
        self.py('from common import LeftOut\nwith LeftOut("copying") as left:\n    left.add("could_not_be_read", "AppDomain/x.db", bytes=12)')
        entries, kept = self.left("copying")
        self.assertEqual(entries, [{"reason": "could_not_be_read", "what": "AppDomain/x.db", "bytes": 12}])
        self.assertEqual(kept["kept"], {})

    def test_with_two_writers_open_a_helper_records_under_the_one_made_current(self):
        self.py("""
from common import Writer, left_out, make_current
with Writer("first", "made up") as a, Writer("second", "made up") as b:
    left_out("empty_file", "to-second")
    make_current(a)
    left_out("empty_file", "to-first")
    b.left_out("empty_file", "also-to-second")
""")
        self.assertEqual([e["what"] for e in self.left("first")[0]], ["to-first"])
        self.assertEqual([e["what"] for e in self.left("second")[0]], ["to-second", "also-to-second"])

    def test_records_kept_from_earlier_runs_count_as_kept(self):
        self.py('from common import Writer\nwith Writer("toys", "made up") as w:\n    w.add(id="old", kind="note", text="12345")')
        self.py('from common import Writer\nwith Writer("toys", "made up") as w:\n    w.add(id="new", kind="note", text="123")')
        self.assertEqual(self.left("toys")[1]["kept"], {"records": 2, "chars": 8, "kinds": {"note": 2}})


class DocumentsTests(Base):
    """Every rule documents.py leaves a file or folder out by, on made-up files."""

    def setUp(self):
        super().setUp()
        docs = self.home / "Documents"
        for d in ("Documents/dataset", "Documents/node_modules/leftpad", "Documents/code/app/docs", "Documents/.hidden",
                  "Documents/Notes.app", "Documents/page_files", "Desktop", "Downloads/takeout-20240101"):
            (self.home / d).mkdir(parents=True)
        (docs / "essay.md").write_text(f"{MARK} a short essay")
        (docs / "long.md").write_text(MARK + "a" * 250_000)  # 250,008 characters: 50,008 over
        (docs / "holiday.jpg").write_bytes(b"\xff\xd8" + b"0" * 500)
        (docs / "nothing.md").write_text("")
        (docs / "log.txt").write_text(MARK + "\n" * (2**20 + 10))  # plain text over 1 MB
        for i in range(6):
            (docs / "dataset" / f"sample{i}.txt").write_text(f"{MARK} row {i}")
        (docs / "node_modules/leftpad/index.md").write_text(MARK)
        (docs / "code/app/package.json").write_text("{}")
        (docs / "code/app/guide.md").write_text(MARK)
        (docs / "code/app/docs/more.md").write_text(MARK)
        (docs / ".hidden/secret.md").write_text(MARK)
        (docs / "Notes.app/inside.md").write_text(MARK)
        (docs / "page.html").write_text(f"<html><body>{MARK} saved page</body></html>")
        (docs / "page_files/script.md").write_text(MARK)
        (docs / "logins.csv").write_text(f"site,username,password\nexample.test,ada,{MARK}\n")
        (docs / "broken.xlsx").write_bytes(b"not a zip at all " + MARK.encode())
        with open(docs / "film.pdf", "wb") as f:  # too big to read: 61 MB, none of it written to disk
            f.truncate(61 * 2**20)
        (self.home / "Desktop/README.md").write_text(f"{MARK} how to build")
        (self.home / "Downloads/takeout-20240101/archive_browser.html").write_text(MARK)
        if pypdf:
            w = pypdf.PdfWriter()
            for _ in range(63):
                w.add_blank_page(width=72, height=72)
            with open(docs / "manual.pdf", "wb") as f:
                w.write(f)

    def collect(self):
        self.py("import documents; documents.main()")
        entries, kept = self.left("documents")
        by = {}
        for e in entries:
            by.setdefault(e["reason"], []).append(e)
        return by, kept

    def names(self, entries):
        return sorted(Path(e["what"]).name for e in entries)

    def test_every_rule_leaves_a_trace(self):
        by, kept = self.collect()
        docs = str(self.home / "Documents")
        cut = by["text_cut"]
        self.assertEqual([(e["what"], e["chars"], e["cut"]) for e in cut], [(f"{docs}/long.md", 250_000 + len(MARK) - 200_000, True)])
        self.assertEqual(self.names(by["not_a_document_type"]), ["holiday.jpg"])
        self.assertEqual(by["not_a_document_type"][0]["detail"], ".jpg")
        self.assertEqual(by["not_a_document_type"][0]["bytes"], 502)
        self.assertEqual(self.names(by["empty_file"]), ["nothing.md"])
        self.assertEqual(self.names(by["plain_text_or_table_too_big"]), ["log.txt"])
        self.assertEqual(self.names(by["many_alike_in_one_folder"]), [f"sample{i}.txt" for i in range(6)])
        self.assertEqual([(Path(e["what"]).name, e["detail"]) for e in by["skipped_folder_name"]], [("node_modules", "node_modules")])
        self.assertEqual([(Path(e["what"]).name, e["files"]) for e in by["javascript_package_folder"]], [("app", 2)])
        self.assertEqual(self.names(by["hidden_folder"]), [".hidden"])
        self.assertEqual(self.names(by["app_or_library_folder"]), ["Notes.app"])
        self.assertEqual(self.names(by["saved_web_page_parts"]), ["page_files"])
        self.assertEqual(self.names(by["readme_or_license_file"]), ["README.md"])
        self.assertEqual(self.names(by["unzipped_export_folder"]), ["takeout-20240101"])
        self.assertEqual([(Path(e["what"]).name, e["bytes"]) for e in by["file_too_big"]], [("film.pdf", 61 * 2**20)])
        self.assertEqual([(Path(e["what"]).name, e["cut"]) for e in by["passwords_or_codes_name_kept"]], [("logins.csv", True)])
        self.assertEqual([(Path(e["what"]).name, e["detail"]) for e in by["could_not_be_read_name_kept"]], [("broken.xlsx", ".xlsx BadZipFile")])
        # what was kept: the essay, the long one (cut), the page, and by name only the passwords and the broken one (+ the PDF)
        self.assertEqual(kept["kept"]["records"], 5 + bool(pypdf))
        self.assertNotIn(MARK, (self.corpus / "left_out/documents.jsonl").read_text(), "names and sizes only: never a file's text")

    @unittest.skipUnless(pypdf, "needs pypdf to make a PDF")
    def test_a_long_pdf_says_how_many_pages_were_not_read(self):
        by, _ = self.collect()
        self.assertEqual([(Path(e["what"]).name, e["pages"], e["cut"], e["detail"]) for e in by["pdf_pages_not_read"]],
                         [("manual.pdf", 3, True, "stopped at page 60")])

    def test_a_file_not_read_again_is_still_recorded_as_cut(self):
        first, _ = self.collect()
        second, kept = self.collect()  # nothing changed: no file is read again
        self.assertEqual(second["text_cut"], first["text_cut"])
        self.assertEqual(second.get("passwords_or_codes_name_kept"), first.get("passwords_or_codes_name_kept"))
        self.assertEqual(self.names(second["not_a_document_type"]), ["holiday.jpg"])
        self.assertEqual(kept["kept"]["records"], 5 + bool(pypdf))
        (self.home / "Documents/long.md").write_text("short now")  # edited: read again, and no longer cut
        third, _ = self.collect()
        self.assertNotIn("text_cut", third)

    def test_the_report_is_in_plain_words_with_names_and_proportions(self):
        self.collect()
        out = self.report()
        self.assertIn("WHAT THE CORPUS BUILD LEFT OUT", out)
        self.assertIn("DOCUMENTS", out)
        self.assertIn("Left out entirely:", out)
        self.assertIn("Kept, but cut short or by name only:", out)
        self.assertIn("Documents with more than 200,000 characters of text: the rest was cut off", out)
        self.assertRegex(out, r"1 document · 50,008 characters \(\d+\.\d% of all the text this source had\)")
        self.assertIn("e.g. ~/Documents/long.md (50,008 characters)", out, "a path is shown from the home folder")
        self.assertIn("Files over 60 MB: not read at all", out)
        self.assertIn("e.g. ~/Documents/film.pdf (61.0 MB)", out)
        self.assertIn("6 files", out)  # the dataset folder's
        self.assertIn("by kind: .txt 6", out)
        self.assertIn("(code: many_alike_in_one_folder)", out)
        self.assertNotIn(MARK, out)
        self.assertNotIn(str(self.home), out)
        # one source, more examples, every item of one reason, and the numbers for a program
        self.assertIn("Nothing has been collected here yet.", self.report("mail"))
        self.assertEqual(self.report("--examples", "6").count("e.g. ~/Documents/dataset/sample"), 6)
        listed = self.report("--list", "many_alike_in_one_folder").splitlines()
        self.assertEqual(len(listed), 6)
        self.assertTrue(all(l.startswith("documents\t~/Documents/dataset/sample") for l in listed))
        data = json.loads(self.report("--json"))
        d = data["sources"]["documents"]
        self.assertEqual(d["chars_cut"], 50_008 + len(f"site,username,password\nexample.test,ada,{MARK}\n"))
        self.assertEqual(next(r for r in d["reasons"] if r["reason"] == "text_cut")["lost"], {"chars": 50_008})

    def test_sources_collected_before_this_existed_are_listed(self):
        (self.corpus / "normalized").mkdir()
        (self.corpus / "normalized/old_source.jsonl").write_text("")
        out = self.report()
        self.assertIn("NO RECORD YET", out)
        self.assertIn("old_source", out)


class ReasonsTests(unittest.TestCase):
    def test_every_reason_code_the_collectors_use_is_said_in_plain_words(self):
        import left_out
        used = {}
        for p in sorted(CONNECTORS.glob("*.py")):
            if p.name == "left_out.py":
                continue
            src = p.read_text()
            for m in re.finditer(r"""(?:\bleft_out|\bleft\.add|\bstill|\.left\.add)\(\s*["']([a-z0-9_]+)["']""", src):
                used.setdefault(m.group(1), p.name)
            for m in re.finditer(r"""\breason\s*=\s*["']([a-z0-9_]+)["']""", src):
                used.setdefault(m.group(1), p.name)
        self.assertIn("text_cut", used)
        missing = {code: where for code, where in used.items() if code not in left_out.REASONS}
        self.assertEqual(missing, {}, "add these to REASONS in left_out.py, in plain words")
        for code, (meaning, one) in left_out.REASONS.items():
            self.assertTrue(meaning and one and not meaning.endswith("."), code)


if __name__ == "__main__":
    unittest.main()
