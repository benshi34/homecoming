"""A phone that wasn't yours, taken out of the library (forget_phone.py), and one writer to a library at a time
(common.library_lock), on a made-up home folder. Every name, number and message here is invented.

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import json
import os
import sqlite3
import subprocess
import sys
import time
import unittest
from pathlib import Path

CONNECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_iphone_formats import artifact, lava, sms_db
from test_mac_integrity import PHONE_WA, Home, call_db
from test_mac_sources import chat_storage

READ = "import imessage, calls, build_index; imessage.main(); calls.main(); build_index.main()"
FORGET = "import forget_phone, build_index; forget_phone.start(); build_index.main()"
NO_ROOM = {"UMP_INDEX_MARGIN_MB": str(1 << 40)}


class ForgetPhoneTests(Home):
    def setUp(self):
        super().setUp()
        self.mirror = self.corpus / "raw/iphone"
        self.chat = self.home / "Library/Messages/chat.db"
        self.phone_chat = self.mirror / "files/HomeDomain/Library/SMS/sms.db"
        self.calls = self.home / "Library/Application Support/CallHistoryDB/CallHistory.storedata"
        self.phone_calls = self.mirror / "files/HomeDomain/Library/CallHistoryDB/CallHistory.storedata"
        self.runs = self.home / "Library/Application Support/q1_user_model/ileapp"

    def call(self, uid, t=700000000.0, name=None):
        return (uid, t, 60, "+14155550100", name, 1, 1, 1, None)

    def phone(self, device="SAM"):
        """Sam's phone, read: a message and a call each of you has, and some of his own."""
        sms_db(self.phone_chat, [("both", "See you at the ferry", 0), ("sams", "Only on Sam's", 1)])
        call_db(self.phone_calls, [self.call("SAM-1", 700000002.0, "Sam's Mum"), self.call("SAM-2", 700100000.0)])
        (self.mirror / "backup.json").write_text(json.dumps({"backup": device, "udid": device, "device": "Sam's iPhone"}))
        (self.mirror / "Manifest.db").write_text("every file on the phone")

    def mac(self, messages=(("both", "See you at the ferry", 1), ("mine", "Only on the Mac", 1))):
        self.chat.parent.mkdir(parents=True, exist_ok=True)
        self.chat.unlink(missing_ok=True)
        sms_db(self.chat, messages)

    def found(self):
        """Each source and id the search index has."""
        db = self.corpus / "corpus.db"
        if not db.exists():
            return None
        con = sqlite3.connect(db)
        try:
            return sorted(con.execute("select source, id from records"))
        finally:
            con.close()

    def everything(self):
        """All the text in the library's files."""
        return b"\n".join(p.read_bytes() for p in self.corpus.rglob("*") if p.is_file())

    def test_the_macs_own_copies_come_back(self):
        self.mac()
        call_db(self.calls, [self.call("MAC-1")])
        self.phone()
        self.run_py(READ)
        self.assertEqual([(r["id"], r["meta"]["copy"], r["is_me"]) for r in self.records("imessage")],
                         [("both", "iphone", False), ("sams", "iphone", True), ("mine", "mac", True)])
        self.assertEqual(sorted(r["id"] for r in self.records("calls")), ["SAM-1", "SAM-2"])
        # Later both have gone from the Mac: what it had before is only in the library.
        self.mac([("mine", "Only on the Mac", 1)])
        call_db(self.calls, [])
        self.run_py(READ)
        self.run_py(FORGET)
        self.assertEqual(sorted((r["id"], r["meta"]["copy"], r["is_me"]) for r in self.records("imessage")),
                         [("both", "mac", True), ("mine", "mac", True)], "as the Mac has it: yours, not Sam's")
        [call] = self.records("calls")
        self.assertEqual((call["id"], call["thread_name"], call["meta"]["copy"]), ("MAC-1", "+14155550100", "mac"))
        m = self.manifest()
        self.assertEqual((m["imessage"]["count"], m["calls"]["count"], m["calls"]["first"]), (2, 1, call["ts"]))
        self.assertEqual(self.found(), [("calls", "MAC-1"), ("imessage", "both"), ("imessage", "mine")])
        for said in (b"Only on Sam's", b"Sam's Mum", b"every file on the phone"):
            self.assertNotIn(said, self.everything())
        self.assertEqual(sorted(p.name for p in self.corpus.iterdir()),
                         [".lock", "corpus.db", "identity.json", "left_out", "manifest.json", "normalized", "raw", "stream"])
        # Reading the Mac again changes nothing.
        self.run_py(READ)
        self.assertEqual(len(self.records("imessage")), 2)
        self.assertEqual([r["id"] for r in self.records("calls")], ["MAC-1"])

    def test_what_the_mac_had_before_its_copies_were_kept(self):
        """A library from before mac_copies/: the Mac's Messages and calls as they were last copied still have them."""
        for read_again_first in (False, True):
            with self.subTest(read_again_first=read_again_first):
                self.mac()
                call_db(self.calls, [self.call("MAC-1")])
                self.phone()
                self.run_py(READ)
                self.run_py("import common, shutil; shutil.rmtree(common.CORPUS / 'mac_copies')")
                self.mac([("mine", "Only on the Mac", 1)])
                call_db(self.calls, [])
                if read_again_first:
                    self.run_py(READ)
                self.run_py(FORGET)
                self.assertEqual(sorted(r["id"] for r in self.records("imessage")), ["both", "mine"])
                self.assertEqual([r["id"] for r in self.records("calls")], ["MAC-1"])

    def test_whatsapp_on_the_mac(self):
        chats = [(1, "15550001111@s.whatsapp.net", "Bea Quill", 0)]
        row = lambda pk, stanza, text: (pk, 1, 1, 780000000 + pk, text, stanza, 0, None, 0, None, None, 0)  # noqa: E731
        chat_storage(self.home / "Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite",
                     [row(1, "S1", "On both"), row(2, "S2", "Only here")], chats)
        self.phone()
        chat_storage(self.mirror / "files" / PHONE_WA, [row(1, "S1", "On both")], chats)
        self.run_py("""import common, whatsapp
with common.Writer("phone_whatsapp", "fixture", parser="fixture") as w:
    w.add(id="S1", kind="message", ts="2025-09-20T00:00:00Z", text="On both", thread="chat")
whatsapp.main()""")
        self.assertEqual([r["text"] for r in self.records("whatsapp")], ["Only here"], "the phone's copy of the other is kept")
        self.run_py(FORGET)
        self.assertEqual(sorted(r["text"] for r in self.records("whatsapp")), ["On both", "Only here"])

    def test_not_said_to_be_out_before_it_is(self):
        """No room for a new index: what was the phone's isn't found, streamed or kept in the old one."""
        self.mac()
        self.phone()
        self.run_py(READ)
        self.assertIn(("imessage", "sams"), self.found())
        number = dict(((s, i), n) for n, s, i in sqlite3.connect(self.corpus / "corpus.db").execute("select rowid, source, id from records"))
        out = self.run_py("import forget_phone, build_index; forget_phone.start(); print('built', build_index.main())", **NO_ROOM)
        self.assertIn("built False", out)
        self.assertIsNone(self.found())
        self.assertFalse((self.corpus / "stream").exists())
        self.assertNotIn(b"Only on Sam's", self.everything())
        self.run_py("import build_index; build_index.main()")
        self.assertEqual(self.found(), [("imessage", "both"), ("imessage", "mine")])
        con = sqlite3.connect(self.corpus / "corpus.db")
        self.assertEqual(dict(((s, i), n) for n, s, i in con.execute("select rowid, source, id from records")),
                         {k: number[k] for k in (("imessage", "both"), ("imessage", "mine"))}, "saved answers still open what they cite")
        con.close()
        self.assertFalse((self.corpus / "corpus.db.old").exists())

    def test_cut_short_anywhere_it_isnt_found_and_the_next_job_finishes(self):
        for step in ("build_index.keep_numbers", "common.read_manifest", "forget_phone.the_macs_own", "forget_phone.write_manifest",
                     "forget_phone.ileapp_runs"):
            with self.subTest(step=step):
                self.mac()
                self.phone()
                (self.runs / "SAM/latest").mkdir(parents=True, exist_ok=True)
                self.run_py(READ)
                (self.corpus / "normalized/phone_notes.jsonl").write_text('{"id": "1", "source": "phone_notes", "kind": "note", "text": "Sam\'s note"}\n')
                module, name = step.split(".")
                self.run_py(f"""import os, build_index, common, forget_phone
{module}.{name} = lambda *a: os._exit(0)  # the app killed, or the power gone
forget_phone.start()""")
                self.assertIsNone(self.found(), "nothing to search, rather than Sam's records")
                self.assertFalse((self.corpus / "stream").exists())
                self.run_py("import notion_local, run_all; run_all.main(['notion_local'])")  # any read
                self.assertEqual(self.found(), [("imessage", "both"), ("imessage", "mine")])
                self.assertFalse((self.corpus / "forgetting_phone").exists())
                self.assertEqual(sorted(p.name for p in self.mirror.iterdir()), [])
                self.assertFalse((self.runs / "SAM").exists())

    def test_ileapps_results_go_too_and_another_devices_stay(self):
        def ran(device, text):
            return lava(self.runs / device / "latest", {"notes_a": (["id", "title"], [("n1", text)])},
                        {"Notes": [artifact("notesApp", "notesA", "Notes - Notes", "notes_a", ["id", "title"])]})
        ran("SAM-20261001-120000", "Sam's note")
        self.phone("SAM")
        self.run_py("import ileapp; ileapp.import_latest()")
        self.assertEqual(len(self.records("phone_notesapp")), 1)
        ran("ADA", "Ada's note")
        self.run_py(FORGET)
        self.assertEqual([p.name for p in self.runs.iterdir()], ["ADA"])
        self.assertEqual(self.records("phone_notesapp"), [])

    def test_the_last_results_are_the_phones_that_was_decrypted(self):
        """Not whichever device iLEAPP ran on last: that one may be someone else's."""
        for device, text, at in (("ADA", "Ada's note", 1000), ("SAM", "Sam's note", 2000)):
            out = lava(self.runs / device / "latest", {"notes_a": (["id", "title"], [("n1", text)])},
                       {"Notes": [artifact("notesApp", "notesA", "Notes - Notes", "notes_a", ["id", "title"])]})
            os.utime(out, (at, at))
        self.mirror.mkdir(parents=True)
        (self.mirror / "backup.json").write_text(json.dumps({"backup": "ADA", "device": "Ada's iPhone"}))
        self.run_py("import ileapp; ileapp.import_latest()")
        self.assertIn("Ada's note", json.dumps(self.records("phone_notesapp")))


class LockTests(Home):
    WRITE = """import common, time
with common.Writer("notes", "fixture", parser="fixture") as w:
    print("in", flush=True)
    time.sleep(%s)
    w.add(id=%r, kind="note", text="x")
print("out", flush=True)"""

    def start(self, code):
        p = subprocess.Popen([sys.executable, "-u", "-c", code], cwd=CONNECTORS, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                             env={**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus)})
        self.addCleanup(p.stdout.close)
        return p

    def test_two_processes_writing_one_source_both_get_in(self):
        a = self.start(self.WRITE % (1, "a"))
        self.assertEqual(a.stdout.readline(), "in\n")
        b = self.start(self.WRITE % (0, "b"))
        self.assertEqual(b.stdout.readline(), "Something else is updating this library: waiting for it to finish.\n")
        self.assertEqual((a.wait(30), b.wait(30)), (0, 0))
        self.assertEqual(sorted(r["id"] for r in self.records("notes")), ["a", "b"])
        self.assertEqual(self.manifest()["notes"]["count"], 2)

    def test_the_index_waits_for_a_whole_read(self):
        read = self.start("import run_all, time, types, sys\n"
                          "import common\n"
                          "def main():\n"
                          "    with common.Writer('notes', 'fixture', parser='fixture') as w: w.add(id='1', kind='note', text='x')\n"
                          "    print('between', flush=True); time.sleep(1)\n"
                          "    with common.Writer('calls', 'fixture', parser='fixture') as w: w.add(id='2', kind='call', text='x')\n"
                          "sys.modules['notion_local'] = types.SimpleNamespace(main=main)\n"
                          "run_all.main(['notion_local'])")
        while (line := read.stdout.readline()) and line != "between\n":
            pass
        out = self.run_py("import build_index; build_index.main()")
        self.assertIn("waiting for it to finish", out)
        self.assertRegex(out, r"TOTAL\s+2 ", "not half of what was being read")
        read.stdout.read()
        self.assertEqual(read.wait(30), 0)

    def test_a_process_can_take_it_again_and_a_dead_one_lets_go(self):
        self.run_py("""import common, os
with common.library_lock(), common.library_lock():
    with common.Writer("notes", "fixture", parser="fixture") as w:
        w.add(id="1", kind="note", text="x")
        os._exit(0)""")
        t = time.time()
        self.run_py(self.WRITE % (0, "2"))
        self.assertLess(time.time() - t, 20)
        self.assertEqual([r["id"] for r in self.records("notes")], ["2"])


if __name__ == "__main__":
    unittest.main()
