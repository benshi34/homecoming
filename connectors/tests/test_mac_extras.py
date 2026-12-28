"""Terminal history, Podcasts, code editors and Cursor / VS Code chat, on a synthetic home folder.

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import datetime as dt
import json
import os
import signal
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CONNECTORS = Path(__file__).resolve().parents[1]
APPLE = 978307200  # 2001-01-01 in Unix seconds


def run(home, corpus, module):
    env = {**os.environ, "HOME": str(home), "CORPUS_DIR": str(corpus)}
    r = subprocess.run([sys.executable, "-c", f"import {module}; {module}.main()"], cwd=CONNECTORS, env=env,
                       capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr


def records(corpus, source):
    f = corpus / "normalized" / f"{source}.jsonl"
    return [json.loads(l) for l in f.read_text().splitlines()] if f.exists() else []


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.home, self.corpus = Path(t.name) / "home", Path(t.name) / "corpus"
        self.home.mkdir()
        self.corpus.mkdir()


class ShellHistoryTests(Base):
    def test_zsh_bash_fish(self):
        # zsh: extended lines, a multi-line command, a secret, a metafied é (0x83 then byte ^ 0x20), and Terminal's
        # per-window file repeating a command from ~/.zsh_history.
        zsh = (b": 1700000000:0;git status\n"
               b": 1700000060:3;for f in *.txt; do\\\ncat $f\\\ndone\n"
               b": 1700000120:0;export OPENAI_API_KEY=sk-abcdefghijklmnopqrstu\n"
               b": 1700000180:0;echo caf" + bytes([0x83, 0xc3 ^ 0x20, 0x83, 0xa9 ^ 0x20]) + b"\n"
               b"ls\nls\n")
        (self.home / ".zsh_history").write_bytes(zsh)
        (self.home / ".zsh_sessions").mkdir()
        (self.home / ".zsh_sessions/ABC.history").write_bytes(b": 1700000000:0;git status\nls\n")
        (self.home / ".bash_history").write_text("#1600000000\ncd ~/src\nmake\n")
        (self.home / ".local/share/fish").mkdir(parents=True)
        (self.home / ".local/share/fish/fish_history").write_text("- cmd: brew update\n  when: 1650000000\n")
        run(self.home, self.corpus, "shell_history")
        rs = records(self.corpus, "shell_history")
        texts = [r["text"] for r in rs]
        self.assertEqual(texts.count("git status"), 1, "a per-window copy is the same record")
        self.assertEqual(texts.count("ls"), 2, "the same untimed command twice is two records")
        self.assertIn("for f in *.txt; do\ncat $f\ndone", texts)
        self.assertIn("export OPENAI_API_KEY=[redacted]", texts)
        self.assertFalse(any("sk-abc" in t for t in texts))
        self.assertIn("echo café", texts)
        by = {r["text"]: r for r in rs}
        self.assertEqual(by["git status"]["ts"], "2023-11-14T22:13:20Z")
        self.assertIsNone(by["make"].get("ts"))
        self.assertEqual(by["cd ~/src"]["ts"], "2020-09-13T12:26:40Z")
        self.assertEqual(by["brew update"]["meta"]["shell"], "fish")
        # A second run after zsh trimmed its file keeps what it dropped and adds nothing twice.
        (self.home / ".zsh_history").write_bytes(b": 1700000240:0;whoami\n")
        run(self.home, self.corpus, "shell_history")
        again = [r["text"] for r in records(self.corpus, "shell_history")]
        self.assertEqual(len(again), len(texts) + 1)


class PodcastsTests(Base):
    def test_follows_and_plays(self):
        db = self.home / "Library/Group Containers/243LU875E5.groups.com.apple.podcasts/Documents/MTLibrary.sqlite"
        db.parent.mkdir(parents=True)
        con = sqlite3.connect(db)
        con.execute("create table ZMTPODCAST (Z_PK integer primary key, ZUUID text, ZTITLE text, ZAUTHOR text, "
                    "ZSUBSCRIBED integer, ZADDEDDATE real, ZWEBPAGEURL text, ZFEEDURL text)")
        con.execute("create table ZMTEPISODE (Z_PK integer primary key, ZUUID text, ZTITLE text, ZPODCAST integer, "
                    "ZLASTDATEPLAYED real, ZPLAYCOUNT integer, ZPLAYHEAD real, ZDURATION real, ZPUBDATE real, "
                    "ZWEBPAGEURL text, ZHASBEENPLAYED integer)")
        con.execute("insert into ZMTPODCAST values (1, 'p1', 'Engines Weekly', 'Ada', 1, 700000000, null, 'https://feed.example/e')")
        con.execute("insert into ZMTPODCAST values (2, 'p2', 'Unfollowed Show', 'Bob', 0, null, null, null)")
        con.executemany("insert into ZMTEPISODE values (?,?,?,?,?,?,?,?,?,?,?)", [
            (1, 'e1', 'Gears', 1, 780000000, 2, 1500, 1800, 770000000, None, 1),
            (2, 'e2', 'Not played', 1, None, 0, 0, 1800, 770000000, None, 0),
            (3, 'e3', 'Marked played', 2, None, 0, 0, 900, None, None, 1)])
        con.commit()
        con.close()
        run(self.home, self.corpus, "podcasts")
        rs = records(self.corpus, "podcasts")
        self.assertEqual(sorted(r["kind"] for r in rs), ["listen", "listen", "subscription"])
        gears = next(r for r in rs if r.get("title") == "Gears")
        self.assertEqual(gears["thread_name"], "Engines Weekly")
        self.assertEqual(gears["meta"]["seconds_in"], 1500)
        self.assertTrue(gears["ts"].startswith("2025-09-19"))


class EditorTests(Base):
    def test_history_cursor_and_vscode_chat(self):
        code = self.home / "Library/Application Support/Code/User"
        (code / "History/abc").mkdir(parents=True)
        (code / "History/abc/entries.json").write_text(json.dumps({
            "version": 1, "resource": "file:///Users/ada/engine/gear%20box.py",
            "entries": [{"id": "x1.py", "timestamp": 1700000000000}, {"id": "x2.py", "timestamp": 1700000500000, "source": "Undo"}]}))
        # VS Code's chat change log: the session, then a request appended, then its response set.
        chat = code / "workspaceStorage/w1/chatSessions"
        chat.mkdir(parents=True)
        ops = [{"kind": 0, "v": {"version": 3, "sessionId": "s1", "creationDate": 1700000000000, "responderUsername": "GitHub Copilot", "requests": []}},
               {"kind": 2, "k": ["requests"], "v": [{"requestId": "r1", "timestamp": 1700000100000, "message": {"text": "Why does the gear slip?"}, "response": []}]},
               {"kind": 1, "k": ["requests", 0, "response"], "v": [{"kind": "markdownContent", "content": {"value": "The teeth are worn."}}]}]
        (chat / "s1.jsonl").write_text("\n".join(json.dumps(o) for o in ops))
        cursor = self.home / "Library/Application Support/Cursor/User/globalStorage"
        cursor.mkdir(parents=True)
        con = sqlite3.connect(cursor / "state.vscdb")
        con.execute("create table cursorDiskKV (key text unique on conflict replace, value blob)")
        con.executemany("insert into cursorDiskKV values (?, ?)", [
            ("composerData:c1", json.dumps({"composerId": "c1", "name": "Fix the gear", "createdAt": 1700000000000,
                                            "fullConversationHeadersOnly": [{"bubbleId": "b1", "type": 1}, {"bubbleId": "b2", "type": 2}]})),
            ("bubbleId:c1:b1", json.dumps({"type": 1, "text": "Make the gear stronger"})),
            ("bubbleId:c1:b2", json.dumps({"type": 2, "text": "Use steel."})),
            ("composerData:c2", json.dumps({"composerId": "c2", "conversation": [{"type": 1, "bubbleId": "o1", "text": "Old format question"}]})),
            ("composerData:empty", json.dumps({"composerId": "empty", "fullConversationHeadersOnly": []})),
            ("composerData:broken", None)])
        con.commit()
        con.close()
        run(self.home, self.corpus, "editor_history")
        run(self.home, self.corpus, "ai_coding")
        edits = records(self.corpus, "editor_history")
        self.assertEqual(len(edits), 2)
        self.assertEqual(edits[0]["meta"]["path"], "/Users/ada/engine/gear box.py")
        self.assertEqual(edits[0]["title"], "gear box.py")
        turns = {(r["meta"]["tool"], r["author"], r["text"]) for r in records(self.corpus, "ai_coding")}
        self.assertEqual(turns, {("cursor", "me", "Make the gear stronger"), ("cursor", "cursor", "Use steel."),
                                 ("cursor", "me", "Old format question"), ("vscode", "me", "Why does the gear slip?"),
                                 ("vscode", "GitHub Copilot", "The teeth are worn.")})
        # Cursor's file refused: the others are read all the same.
        (cursor / "state.vscdb").chmod(0)
        self.addCleanup((cursor / "state.vscdb").chmod, 0o600)
        shutil.rmtree(self.corpus)
        run(self.home, self.corpus, "ai_coding")
        self.assertEqual({r["meta"]["tool"] for r in records(self.corpus, "ai_coding")}, {"vscode"})


if __name__ == "__main__":
    unittest.main()


class ClaudeCodeTests(Base):
    def test_a_forked_session_repeating_a_turned_down_tool_call_is_read_once(self):
        lines = [
            {"type": "assistant", "uuid": "a-1", "sessionId": "s-1", "timestamp": "2026-10-09T10:00:00Z",
             "message": {"role": "assistant", "content": [{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {}}]}},
            {"type": "user", "uuid": "u-1", "sessionId": "s-1", "timestamp": "2026-10-09T10:00:05Z",
             "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_1",
                                                      "content": "The user doesn't want to proceed with this tool use. the user said: not now"}]}},
        ]
        for name in ("-proj/s-1.jsonl", "-proj-fork/s-2.jsonl"):  # the fork copies the history
            f = self.home / ".claude/projects" / name
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text("\n".join(json.dumps(l) for l in lines) + "\n")
        run(self.home, self.corpus, "ai_coding")
        turned_down = [r for r in records(self.corpus, "ai_coding") if r["meta"].get("decision") == "rejected_tool"]
        self.assertEqual([r["text"] for r in turned_down], ["[rejected Bash call] not now"])


class NoDeveloperToolsTests(Base):
    """On a Mac without the Command Line Tools, /usr/bin/git is a stub that asks to install them: nothing may run it."""

    def env(self, xcode_ok):
        bin_ = Path(self.home.parent, "bin")
        bin_.mkdir(exist_ok=True)
        (bin_ / "git").unlink(missing_ok=True)
        (bin_ / "git").symlink_to("/usr/bin/git")
        xs = bin_ / "xcode-select"
        xs.write_text(f"#!/bin/sh\nexit {0 if xcode_ok else 2}\n")
        xs.chmod(0o755)
        return {**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus), "PATH": str(bin_)}

    def python(self, code, env):
        r = subprocess.run([sys.executable, "-c", code], cwd=CONNECTORS, env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout.strip()

    def test_the_stub_counts_only_with_the_developer_tools(self):
        found = self.python("import common; print(common.git_bin())", self.env(xcode_ok=True))
        self.assertTrue(found.endswith("/git"))
        if not os.path.exists("/Applications/GitHub Desktop.app"):
            self.assertEqual(self.python("import common; print(common.git_bin())", self.env(xcode_ok=False)), "None")

    @unittest.skipIf(os.path.exists("/Applications/GitHub Desktop.app"), "GitHub Desktop's own git would be used")
    def test_commits_and_the_manifest_without_git(self):
        repo = self.home / "Developer/app"
        (repo / ".git").mkdir(parents=True)
        self.python("import git_commits; git_commits.main()", self.env(xcode_ok=False))
        self.assertEqual(records(self.corpus, "git_commits"), [])
        manifest = json.loads((self.corpus / "manifest.json").read_text())["git_commits"]
        self.assertEqual(manifest["notes"], {"no_git": 1})


class GitCopiesTests(Base):
    """A worktree or a second clone repeats its repository's history: each commit is one record, not one per copy."""

    def git(self, *args, cwd=None):
        env = {**os.environ, "HOME": str(self.home), "GIT_CONFIG_NOSYSTEM": "1", "GIT_AUTHOR_NAME": "Ada",
               "GIT_AUTHOR_EMAIL": "ada@example.com", "GIT_COMMITTER_NAME": "Ada", "GIT_COMMITTER_EMAIL": "ada@example.com"}
        subprocess.run(["git", *(["-C", str(cwd)] if cwd else []), "-c", "commit.gpgsign=false", *args], check=True, env=env,
                       capture_output=True)

    def test_worktrees_and_clones(self):
        dev = self.home / "Developer"
        app = dev / "app"
        app.mkdir(parents=True)
        self.git("init", "-q", "-b", "main", str(app))
        for n in ("One", "Two"):
            (app / "a.txt").write_text(n)
            self.git("add", ".", cwd=app)
            self.git("commit", "-q", "-m", n, cwd=app)
        self.git("worktree", "add", "-q", "-b", "side", str(dev / "app-wt"), cwd=app)
        (dev / "app-wt/b.txt").write_text("only here")
        self.git("add", ".", cwd=dev / "app-wt")
        self.git("commit", "-q", "-m", "Side work", cwd=dev / "app-wt")
        self.git("clone", "-q", str(app), str(dev / "app-clone"))
        # An earlier run kept a copy of every commit under each path.
        (self.corpus / "normalized").mkdir()
        h = subprocess.run(["git", "-C", str(app), "rev-parse", "main"], capture_output=True, text=True).stdout.strip()
        old = [{"id": f"{name}:{h}", "source": "git_commits", "kind": "commit", "title": "Two"} for name in ("app-clone", "app-wt")]
        (self.corpus / "normalized/git_commits.jsonl").write_text("".join(json.dumps(r) + "\n" for r in old))
        run(self.home, self.corpus, "git_commits")
        rs = records(self.corpus, "git_commits")
        self.assertEqual(sorted(r["title"] for r in rs), ["One", "Side work", "Two"])
        self.assertEqual({r["id"].split(":")[0] for r in rs}, {"app"}, "the first path read keeps each commit")

    def test_a_repositorys_own_settings_run_nothing_and_its_token_isnt_kept(self):
        app, ran = self.home / "Developer/app", self.home / "ran"
        app.mkdir(parents=True)
        gpg = self.home / "gpg"
        gpg.write_text(f'#!/bin/sh\ntouch "{ran}"\nprintf "\\n[GNUPG:] SIG_CREATED \\n" >&2\necho "-----BEGIN PGP SIGNATURE-----"\necho "-----END PGP SIGNATURE-----"\n')
        gpg.chmod(0o755)
        self.git("init", "-q", "-b", "main", str(app))
        for k, v in (("gpg.program", str(gpg)), ("log.showSignature", "true"), ("remote.origin.url", "https://ada:made-up-token@example.com/ada/app.git")):
            self.git("config", k, v, cwd=app)
        (app / "a.txt").write_text("One")
        self.git("add", ".", cwd=app)
        self.git("commit", "-q", "-S", "-m", "Signed", cwd=app)
        self.assertTrue(ran.exists())  # it signed it
        ran.unlink()
        run(self.home, self.corpus, "git_commits")
        self.assertEqual([(r["title"], r["meta"]["remote"]) for r in records(self.corpus, "git_commits")], [("Signed", "https://example.com/ada/app.git")])
        self.assertFalse(ran.exists(), "nothing the repository names is run")


class BrowserTests(Base):
    """Every browser's history, not just Safari and Chrome; and the ones turned off in Your Setup aren't read."""

    def chromium(self, folder, url, term=None):
        db = self.home / "Library/Application Support" / folder / "Default/History"
        db.parent.mkdir(parents=True)
        con = sqlite3.connect(db)
        con.executescript("""create table urls (id integer primary key, url text, title text, visit_count int);
            create table visits (id integer primary key, url int, visit_time int, transition int, visit_duration int);
            create table keyword_search_terms (url_id int, term text);""")
        con.execute("insert into urls values (1, ?, 'A page', 3)", (url,))
        con.execute("insert into visits values (7, 1, 13370000000000000, 1, 5000000)")
        if term:
            con.execute("insert into keyword_search_terms values (1, ?)", (term,))
        con.commit()
        con.close()

    def firefox(self, url):
        db = self.home / "Library/Application Support/Firefox/Profiles/ab12.default-release/places.sqlite"
        db.parent.mkdir(parents=True)
        con = sqlite3.connect(db)
        con.executescript("""create table moz_places (id integer primary key, url text, title text, visit_count int);
            create table moz_historyvisits (id integer primary key, place_id int, visit_date int, visit_type int);""")
        con.execute("insert into moz_places values (1, ?, 'Fox page', 2)", (url,))
        con.execute("insert into moz_places values (2, 'https://ads.example/frame', 'frame', 1)")
        con.execute("insert into moz_historyvisits values (1, 1, 1700000000000000, 1)")
        con.execute("insert into moz_historyvisits values (2, 2, 1700000000000000, 4)")  # an embedded frame
        con.commit()
        con.close()

    def run_with(self, skip=""):
        env = {**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus), "UMP_BROWSERS_SKIP": skip}
        r = subprocess.run([sys.executable, "-c", "import browser_history; browser_history.main()"], cwd=CONNECTORS, env=env,
                           capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)
        return {r["id"]: r for r in records(self.corpus, "browser_history")}

    def test_arc_brave_and_firefox(self):
        self.chromium("Arc/User Data", "https://example.com/arc")
        self.chromium("BraveSoftware/Brave-Browser", "https://tides.example/harbour", term="tide tables")
        self.firefox("https://www.google.co.uk/search?q=kettle+descaling")
        recs = self.run_with()
        self.assertEqual(recs["arc:Default:7"]["url"], "https://example.com/arc")
        self.assertEqual(recs["arc:Default:7"]["thread_name"], "Arc (Default)")
        self.assertEqual(recs["brave:Default:7:q"]["title"], "tide tables")
        fox = [r for r in recs.values() if r["id"].startswith("firefox:")]
        self.assertEqual(len(fox), 1, "the embedded frame isn't a page you went to")
        self.assertEqual(fox[0]["thread_name"], "Firefox (default-release)")
        self.assertEqual(fox[0]["ts"][:10], "2023-11-14")
        self.assertEqual((fox[0]["kind"], fox[0]["title"]), ("search", "kettle descaling"), "Google in the UK is a search too")

    def test_bookmarks_reading_list_downloads_and_other_devices_tabs(self):
        import plistlib
        self.chromium("Google/Chrome", "https://example.com/page")
        prof = self.home / "Library/Application Support/Google/Chrome/Default"
        (prof / "Bookmarks").write_text(json.dumps({"roots": {"bookmark_bar": {"type": "folder", "name": "Bookmarks bar", "children": [
            {"type": "folder", "name": "Recipes", "children": [{"type": "url", "guid": "g1", "name": "Bread", "url": "https://bread.example",
                                                               "date_added": "13370000000000000"}]}]}, "other": {"type": "folder", "children": []}}}))
        con = sqlite3.connect(prof / "History")
        con.executescript("""create table downloads (id integer primary key, target_path text, start_time int, total_bytes int, state int,
              mime_type text, referrer text, tab_url text);
            create table downloads_url_chains (id int, chain_index int, url text);
            insert into downloads values (1, '/Users/ada/Downloads/lease.pdf', 13370000000000000, 2048, 1, 'application/pdf', null, 'https://landlord.example');
            insert into downloads_url_chains values (1, 0, 'https://landlord.example/go'), (1, 1, 'https://files.example/lease.pdf');""")
        con.commit()
        con.close()
        safari = self.home / "Library/Safari"
        safari.mkdir(parents=True, exist_ok=True)
        (safari / "Bookmarks.plist").write_bytes(plistlib.dumps({"WebBookmarkType": "WebBookmarkTypeList", "Children": [
            {"WebBookmarkType": "WebBookmarkTypeList", "Title": "com.apple.ReadingList", "Children": [
                {"WebBookmarkType": "WebBookmarkTypeLeaf", "WebBookmarkUUID": "R1", "URLString": "https://essay.example",
                 "URIDictionary": {"title": "A long essay"}, "ReadingList": {"DateAdded": dt.datetime(2026, 10, 1, 9, 0)}}]},
            {"WebBookmarkType": "WebBookmarkTypeList", "Title": "Favorites", "Children": [
                {"WebBookmarkType": "WebBookmarkTypeLeaf", "WebBookmarkUUID": "B1", "URLString": "https://news.example", "URIDictionary": {"title": "News"}}]}]}))
        tabs = self.home / "Library/Containers/com.apple.Safari/Data/Library/Safari/CloudTabs.db"
        tabs.parent.mkdir(parents=True)
        con = sqlite3.connect(tabs)
        con.executescript("""create table cloud_tab_devices (device_uuid text, device_name text);
            create table cloud_tabs (tab_uuid text, device_uuid text, title text, url text, is_pinned int, last_viewed_time real);
            insert into cloud_tab_devices values ('D1', 'Ada''s iPhone');
            insert into cloud_tabs values ('T1', 'D1', 'Train times', 'https://trains.example', 0, 780000000);""")
        con.commit()
        con.close()
        self.run_with()
        saved = {r["id"]: r for r in records(self.corpus, "browser_saved")}
        bread = saved["chrome:Default:bookmark:g1"]
        self.assertEqual((bread["kind"], bread["url"], bread["meta"]["folder"]), ("bookmark", "https://bread.example", "Bookmarks bar/Recipes"))
        dl = saved["chrome:Default:download:1"]
        self.assertEqual((dl["kind"], dl["title"], dl["url"], dl["meta"]["from_page"]), ("download", "lease.pdf", "https://files.example/lease.pdf", "https://landlord.example"))
        self.assertEqual((saved["safari:reading:R1"]["kind"], saved["safari:reading:R1"]["ts"]), ("reading_list", "2026-10-01T09:00:00Z"))
        self.assertEqual(saved["safari:bookmark:B1"]["meta"]["folder"], "Favorites")
        tab = saved["safari:tab:T1"]
        self.assertEqual((tab["kind"], tab["thread_name"], tab["url"]), ("open_tab", "Safari on Ada's iPhone", "https://trains.example"))

    def test_a_browser_turned_off_isnt_read(self):
        self.chromium("Arc/User Data", "https://example.com/arc")
        self.firefox("https://example.com/fox")
        recs = self.run_with(skip="arc")
        self.assertFalse(any(k.startswith("arc:") for k in recs))
        self.assertTrue(any(k.startswith("firefox:") for k in recs))
        manifest = json.loads((self.corpus / "manifest.json").read_text())["browser_history"]
        self.assertEqual(manifest["notes"]["not_read"], ["arc"])

    def test_found_needs_the_app_or_history(self):
        # Claude Code writes into every Chromium browser's folder: a folder alone isn't a browser.
        (self.home / "Library/Application Support/Vivaldi/NativeMessagingHosts").mkdir(parents=True)
        self.chromium("Arc/User Data", "https://example.com/arc")
        (self.home / "Applications/Brave Browser.app").mkdir(parents=True)
        env = {**os.environ, "HOME": str(self.home), "UMP_BROWSERS_SKIP": "arc"}
        out = subprocess.run([sys.executable, "-c", "import browsers, json; print(json.dumps(browsers.found()))"], cwd=CONNECTORS,
                             env=env, capture_output=True, text=True, timeout=60)
        found = {b["id"]: b for b in json.loads(out.stdout)}
        self.assertNotIn("vivaldi", found)
        self.assertEqual((found["arc"]["history"], found["arc"]["read"], found["arc"]["claude"]), (True, False, False), "no Arc app here")
        self.assertEqual((found["brave"]["history"], found["brave"]["claude"]), (False, True))


class ICloudOnlyTests(Base):
    """With Optimize Mac Storage, a file only in iCloud keeps its name; opening it would download it. Documents lists
    it without reading it (one read before keeps its text), and Git commits leaves a repository like that alone."""

    def run_patched(self, module, cloud):
        code = (f"import common, pathlib; common.cloud_only = lambda p: any(x in {cloud!r} for x in pathlib.Path(p).parts); "
                f"import {module}; {module}.main()")
        env = {**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus)}
        r = subprocess.run([sys.executable, "-c", code], cwd=CONNECTORS, env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_documents(self):
        docs = self.home / "Documents"
        docs.mkdir()
        (docs / "here.md").write_text("Notes kept on this Mac")
        (docs / "away.md").write_text("Only in iCloud")
        (docs / "away.md").chmod(0)  # opening it would fail: proof it isn't opened
        (docs / "read_before.md").write_text("Now only in iCloud")
        (self.corpus / "normalized").mkdir()
        old = {"id": str(docs / "read_before.md"), "source": "documents", "kind": "document", "ts": "2025-01-01T00:00:00Z",
               "title": "read_before.md", "text": "What it said when it was on this Mac"}
        (self.corpus / "normalized/documents.jsonl").write_text(json.dumps(old) + "\n")
        try:
            self.run_patched("documents", ("away.md", "read_before.md"))
        finally:
            (docs / "away.md").chmod(0o644)
        recs = {Path(r["id"]).name: r for r in records(self.corpus, "documents")}
        self.assertEqual(recs["here.md"]["text"], "Notes kept on this Mac")
        self.assertEqual(recs["away.md"]["text"], "away.md (in iCloud, not downloaded)")
        self.assertEqual(recs["away.md"]["meta"]["downloaded"], False)
        self.assertNotIn("error", recs["away.md"]["meta"])
        self.assertEqual(recs["read_before.md"]["text"], "What it said when it was on this Mac")
        self.assertEqual(json.loads((self.corpus / "manifest.json").read_text())["documents"]["notes"], {"in_icloud_only": 2})

    def test_documents_brought_down_read_and_given_back_when_you_say(self):
        """With Your Setup's switch on (UMP_READ_CLOUD_FILES=1), a text file only in iCloud is brought down, read and
        given back; one over the run's budget waits; one read before isn't brought down again. Off, nothing is."""
        docs = self.home / "Documents"
        docs.mkdir()
        (docs / "essay.md").write_text("An essay kept only in iCloud")
        (docs / "big.md").write_text("A long one " * 200)
        (docs / "song.band").mkdir()  # a project: its name is enough, never brought down
        (docs / "Away").mkdir()  # a folder only in the cloud, as OneDrive keeps them
        (docs / "Away" / "inside.md").write_text("A note in a folder only in the cloud")
        given = self.corpus / "given_back.txt"
        code = ("import common, os, pathlib; cloud = {'essay.md', 'big.md', 'song.band', 'Away'}; down = set(); "
                "common.cloud_only = lambda p: pathlib.Path(p).name in cloud - down; "
                "import documents; documents.fetch = lambda p: down.add(pathlib.Path(p).name) or True; "
                "documents.GiveBack.flush = lambda self: (self.paths and open(os.environ['GIVEN'], 'a').write(''.join(p + chr(10) for p in self.paths)), "
                "self.notes.__setitem__('given_back_to_the_cloud', self.notes.get('given_back_to_the_cloud', 0) + len(self.paths)), self.paths.clear()); "
                "documents.main()")

        def run(**env):
            r = subprocess.run([sys.executable, "-c", code], cwd=CONNECTORS, capture_output=True, text=True, timeout=120,
                               env={**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus), "GIVEN": str(given), **env})
            self.assertEqual(r.returncode, 0, r.stderr)
            return ({Path(x["id"]).name: x for x in records(self.corpus, "documents")},
                    json.loads((self.corpus / "manifest.json").read_text())["documents"]["notes"])

        recs, notes = run()
        self.assertEqual(recs["essay.md"]["text"], "essay.md (in iCloud, not downloaded)")
        self.assertNotIn("inside.md", recs, "a folder only in the cloud isn't opened")
        self.assertEqual(notes["folders_in_the_cloud_only"], 2, "Away, and the project (a folder too)")
        self.assertFalse(given.exists())
        recs, notes = run(UMP_READ_CLOUD_FILES="1", UMP_CLOUD_BUDGET="100")
        self.assertEqual(recs["essay.md"]["text"], "An essay kept only in iCloud")
        self.assertEqual(recs["inside.md"]["text"], "A note in a folder only in the cloud", "on: the folder's list comes down")
        self.assertEqual(notes["folders_listed_from_the_cloud"], 2)
        self.assertEqual(recs["big.md"]["meta"]["downloaded"], False, "over the budget: the next run's")
        self.assertEqual(given.read_text().splitlines(), [str(docs / "essay.md")], "given back once read")
        self.assertEqual((notes["read_from_the_cloud"], notes["given_back_to_the_cloud"], notes["waiting_in_the_cloud"]), (1, 1, 1))
        recs, notes = run(UMP_READ_CLOUD_FILES="1", UMP_CLOUD_BUDGET="100")
        self.assertEqual(recs["essay.md"]["text"], "An essay kept only in iCloud", "read before: its record carries over")
        self.assertNotIn("read_from_the_cloud", notes)
        self.assertEqual(given.read_text().splitlines(), [str(docs / "essay.md")], "not brought down again")

    def cloud_run(self, fetch, budget="100"):
        """documents.main with every .md only in the cloud, the switch on, fetch(name, down) standing in for the download,
        and what's given back written to a file: (exit code, given back, manifest notes or None)."""
        given = self.corpus / "given_back.txt"
        code = ("import common, os, pathlib, signal; down = set(); "
                "common.cloud_only = lambda p: pathlib.Path(p).suffix == '.md' and pathlib.Path(p).name not in down; "
                f"import documents; documents.fetch = lambda p: ({fetch})(pathlib.Path(p).name, down); "
                "documents.GiveBack.flush = lambda self: (self.paths and open(os.environ['GIVEN'], 'a').write(''.join(p + chr(10) for p in self.paths)), self.paths.clear()); "
                "documents.main()")
        r = subprocess.run([sys.executable, "-c", code], cwd=CONNECTORS, capture_output=True, text=True, timeout=120,
                           env={**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus), "GIVEN": str(given),
                                "UMP_READ_CLOUD_FILES": "1", "UMP_CLOUD_BUDGET": budget})
        manifest = self.corpus / "manifest.json"
        notes = json.loads(manifest.read_text())["documents"]["notes"] if manifest.exists() else None
        return r.returncode, given.read_text().splitlines() if given.exists() else [], notes

    def test_a_download_that_didnt_finish_still_counts_against_the_budget(self):
        docs = self.home / "Documents"
        docs.mkdir()
        for name in ("a.md", "b.md"):
            (docs / name).write_text("x" * 60)
        code, _, notes = self.cloud_run("lambda name, down: False")  # each one times out partway
        self.assertEqual(code, 0)
        self.assertEqual((notes.get("not_brought_down"), notes.get("waiting_in_the_cloud")), (1, 1), notes)

    def test_stop_gives_back_what_was_brought_down(self):
        """Stop sends SIGTERM: the run still ends by it, but what it brought down goes back to the cloud first."""
        docs = self.home / "Documents"
        docs.mkdir()
        for name in ("a.md", "b.md"):
            (docs / name).write_text("A note kept only in iCloud")
        code, given, _ = self.cloud_run("lambda name, down: (os.kill(os.getpid(), signal.SIGTERM) if down else down.add(name)) or True",
                                        budget=str(2**30))
        self.assertEqual(code, -signal.SIGTERM)
        self.assertEqual(len(given), 1, "the file read before Stop was given back")
        self.assertIn(Path(given[0]).name, ("a.md", "b.md"))

    def test_a_file_the_cloud_wont_take_back_stays_and_is_counted(self):
        (self.home / "local.md").write_text("Not in iCloud")
        code = ("import documents, json; notes = {}; g = documents.GiveBack(notes); g.add(%r); g.flush(); print(json.dumps(notes))"
                % str(self.home / "local.md"))
        r = subprocess.run([sys.executable, "-c", code], cwd=CONNECTORS, capture_output=True, text=True, timeout=120,
                           env={**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus)})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), {"given_back_to_the_cloud": 0, "kept_downloaded": 1})
        self.assertTrue((self.home / "local.md").exists())

    def test_git_history_only_in_icloud(self):
        env = {**os.environ, "HOME": str(self.home), "GIT_CONFIG_NOSYSTEM": "1", "GIT_AUTHOR_NAME": "Ada", "GIT_AUTHOR_EMAIL": "ada@example.com",
               "GIT_COMMITTER_NAME": "Ada", "GIT_COMMITTER_EMAIL": "ada@example.com"}
        for name in ("here", "away", "branchy"):
            repo = self.home / "Developer" / name
            repo.mkdir(parents=True)
            subprocess.run(["git", "init", "-q", str(repo)], check=True, env=env)
            (repo / "a.txt").write_text(name)
            subprocess.run(["git", "-C", str(repo), "add", "."], check=True, env=env)
            subprocess.run(["git", "-C", str(repo), "-c", "commit.gpgsign=false", "commit", "-q", "-m", f"Start {name}"], check=True, env=env)
        subprocess.run(["git", "-C", str(self.home / "Developer/branchy"), "branch", "side-branch"], check=True, env=env)
        # All of "away" is in iCloud; of "branchy", one branch's file is (HEAD and the rest are here).
        self.run_patched("git_commits", ("away", "side-branch"))
        self.assertEqual([r["title"] for r in records(self.corpus, "git_commits")], ["Start here"])
        self.assertEqual(json.loads((self.corpus / "manifest.json").read_text())["git_commits"]["notes"], {"in_icloud_only": 2})
