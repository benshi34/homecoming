"""glance.py: a collected source at a glance, on a small made-up library."""

import datetime as dt
import json
import random
import re
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "py"))
import glance  # noqa: E402

COLS = ["id", "source", "kind", "ts", "ts_end", "author", "is_me", "thread", "thread_name", "participants", "title", "text", "url", "meta"]


def library(rows):
    d = tempfile.mkdtemp()
    db = Path(d) / "corpus.db"
    con = sqlite3.connect(db)
    con.execute(f"create table records (rowid integer primary key, {', '.join(c + ' text' for c in COLS)}, unique(source, id))")
    for i, r in enumerate(rows):
        r = {"id": str(i), **r}
        if isinstance(r.get("meta"), dict):
            r["meta"] = json.dumps(r["meta"])
        con.execute(f"insert into records ({', '.join(r)}) values ({', '.join('?' * len(r))})", list(r.values()))
    con.commit()
    con.close()
    return db


def utc(row):
    """When a record was, whatever zone it's shown in: "2024-06-15T12:00:00Z"."""
    return dt.datetime.fromisoformat(row["ts"]).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class GlanceTest(unittest.TestCase):
    def test_a_day_without_a_time_is_that_day(self):
        # A bank's payment or a diary's entry: its day here, and no hour, wherever this Mac is.
        rows = [{"source": "s", "kind": "transaction", "ts": f"2024-06-{d:02d}T00:00:00", "is_me": "1"} for d in (15, 16)]
        g = glance.glance(library(rows), ["s"])
        self.assertEqual({f["label"]: f.get("detail") for f in g["facts"]}["Longest run"], "Jun 15, 2024 to Jun 16, 2024")
        self.assertEqual(sum(g["hours"]), 0)
        self.assertEqual(sorted(g["months"].items()), [("2024-06", 2)])

    def test_samples_of_a_source_with_no_dates(self):
        rows = [{"source": "s", "kind": "message", "text": f"hello {n}", "is_me": "0"} for n in range(3)]
        for mode in ("years", "recent", "random"):
            self.assertEqual(len(glance.samples(library(rows), ["s"], mode)["rows"]), 3)
        dated = [*rows, {"source": "s", "kind": "message", "ts": "2024-06-15T12:00:00Z", "text": "then", "is_me": "0"}]
        self.assertEqual([r["text"] for r in glance.samples(library(dated), ["s"], "recent")["rows"]], ["then"], "with some dated, those")

    def test_every_record_a_page_at_a_time_while_more_are_read(self):
        # Several at one time, and some with none; a newer one comes between the first page and the second.
        rows = [{"source": "s", "kind": "message", "ts": f"2024-06-{1 + n // 4:02d}T12:00:00Z", "text": f"{n:02d}", "is_me": "0"} for n in range(17)]
        rows += [{"source": "s", "kind": "contact", "text": f"no date {n}"} for n in range(5)]
        db = library(rows)
        said, after = [], None
        while True:
            page = glance.samples(db, ["s"], "all", 3, after)
            if not page["rows"]:
                break
            said += [r["text"] for r in page["rows"]]
            after = page["after"]
            if len(said) == 3:
                with sqlite3.connect(db) as con:
                    con.execute("insert into records (id, source, kind, ts, text) values ('new', 's', 'message', '2024-07-01T12:00:00Z', 'new')")
                con.close()
        self.assertEqual(said, [f"{n:02d}" for n in reversed(range(17))] + [f"no date {n}" for n in reversed(range(5))])
        self.assertEqual(glance.samples(db, ["s"], "all", 3)["rows"][0]["text"], "new", "asked for again, it's on top")

    def test_pages_across_sources_are_in_one_order(self):
        rows = [{"source": "ab"[n % 2], "kind": "message", "ts": f"2024-06-{1 + n // 5:02d}T12:00:00Z", "text": f"{n:02d}"} for n in range(23)]
        rows += [{"source": "ab"[n % 2], "kind": "contact", "text": f"no date {n}"} for n in range(5)]
        db, said, after, totals = library(rows), [], None, []
        while (page := glance.samples(db, ["a", "b"], "all", 4, after))["rows"]:
            said += [r["text"] for r in page["rows"]]
            totals.append(page["total"])
            after = page["after"]
        self.assertEqual(said, [f"{n:02d}" for n in reversed(range(23))] + [f"no date {n}" for n in reversed(range(5))])
        self.assertEqual((totals[0], set(totals[1:])), (28, {None}), "counted once")

    def test_a_search_is_for_what_was_typed(self):
        db = library([{"source": "s", "kind": "note", "text": t} for t in ("100% sure", "1000 steps", "file_name", "filename", r"C:\Notes", "notes")])
        found = lambda q: [r["text"] for r in glance.samples(db, ["s"], "all", 10, None, q)["rows"]]  # noqa: E731
        self.assertEqual((found("%"), found("_"), found("100%"), found("e_n"), found("\\")), (["100% sure"], ["file_name"], ["100% sure"], ["file_name"], [r"C:\Notes"]))
        self.assertEqual(found("NOTES"), ["notes", r"C:\Notes"])

    def test_songs_are_played_and_videos_watched(self):
        for source, said in (("spotify", "2 plays"), ("google_activity", "2 videos watched")):
            rows = [{"source": source, "kind": "media", "ts": "2024-06-15T12:00:00Z", "is_me": "1", "title": "Tides"} for _ in range(2)]
            facts = {f["label"]: f.get("detail") for f in glance.glance(library(rows), [source])["facts"]}
            self.assertEqual(facts["Busiest day"], said)

    def test_messages_over_time_and_in_words(self):
        # The library keeps UTC; the charts are in the zone you were in, here this Mac's. Noon UTC is the same day everywhere but the far east (and June has no clock change).
        rows = [{"source": "imessage", "kind": "message", "ts": f"2024-06-{d:02d}T12:00:00Z", "is_me": "1" if d % 2 else "0", "thread": "t1",
                 "thread_name": "Maya Chen", "text": "hello there"} for d in range(1, 11)]
        rows += [{"source": "imessage", "kind": "message", "ts": "2024-08-02T20:30:00Z", "is_me": "0", "thread": "t2", "text": "x"}]
        g = glance.glance(library(rows), ["imessage"])
        self.assertEqual(g["total"], 11)
        self.assertEqual(g["months"], {"2024-06": 10, "2024-08": 1})
        self.assertEqual(sum(g["hours"]), 11)
        local = dt.datetime(2024, 6, 1, 12, tzinfo=dt.timezone.utc).astimezone().hour
        self.assertEqual(g["hours"][local], 10, "at this Mac's hour")
        facts = {f["label"]: f for f in g["facts"]}
        self.assertEqual(facts["Your first message"]["value"], "Jun 1, 2024, with Maya Chen")
        self.assertEqual(facts["Your first message"]["detail"], "“hello there”")
        self.assertEqual(facts["Longest run"]["value"], "10 days in a row")
        self.assertEqual(facts["Written by you"]["value"], "45%")
        self.assertEqual(facts["Conversations"]["value"], "2")

    def test_calls_health_and_what_isnt_activity(self):
        rows = [{"source": "calls", "kind": "call", "ts": "2025-01-05T10:00:00", "thread_name": "Dad", "meta": {"seconds": 3600}},
                {"source": "calls", "kind": "call", "ts": "2025-01-06T10:00:00", "meta": {"seconds": 600}},
                {"source": "health", "kind": "health_day", "ts": "2025-01-05", "meta": {"steps": 10000, "distance_km": 7}},
                {"source": "health", "kind": "health_day", "ts": "2025-01-06", "meta": {"steps": 4000, "distance_km": 3}},
                {"source": "health", "kind": "health_sample", "ts": "2025-01-06T08:00:00"}]
        db = library(rows)
        calls = {f["label"]: f for f in glance.glance(db, ["calls"])["facts"]}
        self.assertEqual(calls["Time on calls"]["value"], "1.2 hours")
        self.assertEqual(calls["Longest call"]["value"], "1 hour")
        self.assertIn("with Dad", calls["Longest call"]["detail"])
        h = glance.glance(db, ["health"])
        self.assertEqual(h["total"], 2, "raw samples aren't something you did")
        hf = {f["label"]: f for f in h["facts"]}
        self.assertEqual(hf["Steps a day"]["value"], "7,000")
        self.assertEqual(hf["Most steps in a day"]["detail"], "Jan 5, 2025")
        self.assertNotIn("Busiest day", hf, "one a day: no busiest day")
        self.assertEqual(sum(h["hours"]), 0, "whole days have no hour")

    def test_nothing_there(self):
        self.assertEqual(glance.glance(library([]), ["imessage"]), {"total": 0})


    def test_cards_one_record_each_that_shows(self):
        # Mostly "ok"s, and one message with something in it: that one's picked. A photo only with a picture of it here.
        # Raw health samples aren't something you did: no card record.
        rows = [{"source": "imessage", "kind": "message", "ts": f"2024-01-{d:02d}T12:00:00Z", "is_me": "0", "thread": "t1", "text": "ok"} for d in range(1, 21)]
        rows += [{"source": "imessage", "kind": "message", "ts": "2024-02-01T12:00:00Z", "is_me": "1", "thread": "t1", "text": "see you at the trailhead at nine"}]
        rows += [{"source": "photos", "kind": "photo", "ts": f"2023-05-{d:02d}T12:00:00Z", "meta": {"files": [f"p{d}.jpg"]}} for d in range(1, 6)]
        rows += [{"source": "health", "kind": "health_sample", "ts": "2024-03-01T12:00:00Z", "text": "heart rate 60"}]
        db = library(rows)
        groups = {"imessage": ["imessage"], "photos": ["photos"], "health": ["health"], "none": ["nothing_here"]}
        got = glance.cards(db, groups, tries=200, seed=1, picture=lambda src, rid, m: m.get("files") == ["p3.jpg"])
        self.assertEqual([r["text"] for r in got["imessage"]], ["see you at the trailhead at nine"])
        self.assertTrue(got["imessage"][0]["is_me"])
        self.assertEqual([utc(r) for r in got["photos"]], ["2023-05-03T12:00:00Z"])
        self.assertEqual(got["health"], [])
        self.assertEqual(got["none"], [])
        # No way to tell there's a picture: no photo on the card.
        self.assertEqual(glance.cards(db, {"photos": ["photos"]}, tries=50, seed=1)["photos"], [])

    def test_a_card_skips_words_with_an_attachment_written_in(self):
        w = glance._worth_a_card
        self.assertEqual(w("message", "", "Word Hunt [attachment: jpeg-image-x1.jpeg (image/jpeg)]", False), 0)
        self.assertEqual(w("note", "SEE MORE PHOTOS", "[attachment: SEE MORE PHOTOS]", False), 0)
        self.assertEqual(w("message", "", "here's the map from the trip, look at the second one [attachment: a.png]", True), 1, "only if nothing better")
        self.assertEqual(w("message", "", "see you at the lake at seven", False), 2)

    def card(self, rows, sources=("s",), picture=None, tries=300, seed=1):
        """The card's records, picked from these."""
        return glance.cards(library(rows), {"x": list(sources)}, tries=tries, seed=seed, picture=picture)["x"]

    def test_a_message_comes_with_the_ones_round_it(self):
        # One worth a card, with short ones round it: three each way at most, of its own conversation, and none from
        # across a pause of hours.
        at = lambda h, m: f"2024-06-15T{h:02d}:{m:02d}:00Z"  # noqa: E731
        one = lambda t, text, thread="t1", **x: {"source": "s", "kind": "message", "ts": t, "is_me": "0", "author": "Ada", "thread": thread, "text": text, **x}  # noqa: E731
        rows = [one(at(6, 0), "gm"), *[one(at(12, m), f"b{m}") for m in range(1, 6)], one(at(12, 10), "the moth was in the relay, of all places"),
                one(at(12, 10), "lol", is_me="1"), one(at(12, 11), " "), one(at(12, 12), "no", "t2"), one(at(12, 13), "ha"), one(at(17, 0), "gn")]
        got = self.card(rows)
        self.assertEqual(got[0]["text"], "the moth was in the relay, of all places", "the card's own first")
        self.assertEqual(sorted(r["text"] for r in got[1:]), ["b3", "b4", "b5", "ha", "lol"], "one at the very same time too; an empty one isn't")
        # With no conversation to go by, it's alone.
        self.assertEqual(len(self.card([one(at(12, m), "something worth a card", None) for m in range(3)])), 1)

    def test_a_message_with_a_picture_here_says_so(self):
        rows = [{"source": "s", "kind": "message", "ts": "2024-06-15T12:00:00Z", "is_me": "0", "thread": "t", "text": "look at this one, from the train", "meta": {"files": [f"{n}.jpg"]}} for n in "ab"]
        got = {r["rowid"]: r["meta"].get("picture") for r in self.card(rows, picture=lambda src, rid, m: m["files"] == ["a.jpg"])}
        self.assertEqual(got, {1: True, 2: None})

    def test_photos_come_with_others_of_the_same_days(self):
        # Four in a burst, one an hour on, one the next day, a screenshot, one with no picture here, one weeks later.
        shot = lambda t, f, **m: {"source": "s", "kind": "photo", "ts": t, "meta": {"files": [f], **m}}  # noqa: E731
        burst = [shot(f"2024-06-15T12:00:0{n}Z", f"burst{n}") for n in range(4)]
        rows = [*burst, shot("2024-06-15T13:30:00Z", "later"), shot("2024-06-16T09:00:00Z", "next"), shot("2024-06-16T11:00:00Z", "screen", screenshot=True),
                shot("2024-06-16T12:00:00Z", "gone"), shot("2024-07-30T12:00:00Z", "weeks")]
        looked = []

        def picture(src, rid, m):
            looked.append(m["files"][0])
            return m["files"][0] != "gone"
        for seed in range(40):
            looked.clear()
            got = self.card(rows, picture=picture, tries=1, seed=seed)
            if got and utc(got[0]).startswith("2024-06-15T12"):
                self.assertEqual([utc(r) for r in got[1:]], ["2024-06-15T13:30:00Z", "2024-06-16T09:00:00Z"], "none of the burst again")
                self.assertLessEqual(len(looked), 14)
                break
        else:
            self.fail("never picked one of the burst")

    def test_an_event_a_search_a_commit_and_what_goes_with_them(self):
        ev = lambda t, title: {"source": "s", "kind": "event", "ts": t, "title": title}  # noqa: E731
        got = self.card([ev("2024-06-15T12:00:00Z", "Dentist"), ev("2024-06-15T18:00:00Z", "Dinner"), ev("2024-06-25T18:00:00Z", "Far off")], tries=1, seed=3)
        self.assertEqual({r["title"] for r in got}, {"Dentist", "Dinner"} if got[0]["title"] != "Far off" else {"Far off"})
        # Looked up twice is one; and only what came before it.
        se = lambda m, q: {"source": "s", "kind": "search", "ts": f"2024-06-15T12:{m:02d}:00Z", "text": q}  # noqa: E731
        for seed in range(9):
            got = self.card([se(1, "relay"), se(2, "Relay "), se(3, "moths"), se(4, "bowline")], tries=1, seed=seed)
            own = got[0]["ts"]
            self.assertTrue(all(r["ts"] < own for r in got[1:]))
            said = [r["text"].strip().lower() for r in got]
            self.assertEqual(len(said), len(set(said)), said)
        # Commits to the same repository, the same words once, three at most.
        co = lambda d, title, repo="/code/engine": {"source": "s", "kind": "commit", "ts": f"2024-06-{d:02d}T12:00:00Z", "title": title, "thread": repo, "meta": {"repo": repo}}  # noqa: E731
        got = self.card([co(d, "wip") for d in range(1, 9)] + [co(9, "Fold the cards"), co(10, "Oil the gears"), co(11, "Elsewhere", "/code/other"), co(12, "Punch"), co(13, "Sort")], tries=1, seed=5)
        self.assertLessEqual(len(got), 4)
        self.assertEqual(len({r["title"] for r in got}), len(got))
        self.assertEqual(len({r["meta"]["repo"] for r in got}), 1)

    def test_screen_time_is_the_day_not_one_session(self):
        rows = [{"source": "s", "kind": "app_usage", "ts": f"2024-06-15T1{n}:00:00Z", "title": "Maps", "text": "Maps, 9 minutes"} for n in range(9)]
        rows += [{"source": "s", "kind": "app_usage_day", "ts": "2024-06-15T00:00:00Z", "title": "Screen Time", "meta": {"minutes": {"Notes": 30, "Maps": 90, "Off": 0}}}]
        got = self.card(rows)
        self.assertEqual([r["kind"] for r in got], ["app_usage_day"])
        self.assertEqual((got[0]["meta"]["total"], json.loads(got[0]["meta"]["apps"])), (120, [["Maps", 90], ["Notes", 30]]))

    def test_contacts_are_a_few_people(self):
        # Nothing in it has a time: some of the people, each once, by name; none that's only an address or a number.
        rows = [{"source": "s", "kind": "contact", "title": t} for t in ("Ada Lovelace", "ada lovelace", "Joan Clarke", "shop@example.com", "+44 20 7946 0000", "Mum", None)]
        got = [r["title"] for r in self.card(rows)]
        self.assertEqual(len(got), 3)
        self.assertEqual({t.lower() for t in got}, {"ada lovelace", "joan clarke", "mum"})
        self.assertEqual(got[-1], "Mum", "whole names first")
        self.assertEqual(self.card([{"source": "s", "kind": "advertiser", "title": "Acme"}]), [])

    def test_what_a_card_draws_comes_with_its_record(self):
        note = self.card([{"source": "s", "kind": "note", "ts": "2024-06-15T12:00:00Z", "title": "List", "text": "List\nsocks\n\n\n\na  hat, for the sun"}])[0]
        self.assertEqual(note["text"], "List\nsocks\n\na hat, for the sun", "its lines kept")
        mail = self.card([{"source": "s", "kind": "email", "ts": "2024-06-15T12:00:00Z", "is_me": "1", "participants": "Joan Clarke", "title": "Tuesday", "text": "ok"}])[0]
        self.assertEqual(mail["meta"]["with"], "Joan Clarke")
        paid = self.card([{"source": "s", "kind": "transaction", "ts": "2024-06-15T12:00:00Z", "title": "Tea", "meta": {"fields": {"amount": 4.5, "raw": {"a": 1}}, "secret": "x"}}])[0]
        self.assertEqual(paid["meta"], {"amount": 4.5}, "an app's own column; nothing else of it")
        # Samples stay as they were: one line, and no more meta.
        db = library([{"source": "s", "kind": "note", "ts": "2024-06-15T12:00:00Z", "title": "List", "text": "a\nb", "meta": {"amount": 4.5}}])
        row = glance.samples(db, ["s"], "recent")["rows"][0]
        self.assertEqual((row["text"], row["meta"]), ("a b", {}))

    def test_an_iphone_apps_own_columns(self):
        # As the backup's reader leaves them: under each app's own labels, in fields, with the record's title and address empty.
        app = lambda kind, fields: {"source": "s", "kind": kind, "ts": "2024-06-15T12:00:00Z", "text": " | ".join(f"{k}: {v}" for k, v in fields.items()), "meta": {"artifact": "x", "fields": fields}}  # noqa: E731
        venmo = {"Action": "pay", "Payer": "Maya Chen", "Payer Username": "maya-chen-3", "Receiver": "Riley Park", "Receiver Username": "rileyp", "Note": "ramen", "Amount": "18.50",
                 "Status": "settled", "Audience": "friends", "Transaction Type": "payment", "Context": "Maya Chen paid Riley Park 18.50"}
        self.assertEqual(self.card([app("transaction", venmo)])[0]["meta"],
                         {"amount": "18.50", "payer": "Maya Chen", "receiver": "Riley Park", "action": "pay", "status": "settled", "paid_for": "ramen"})
        expense = {"Group Name": "Tahoe", "Created By": "Maya Chen (maya@example.com)", "Expense Description": "Groceries", "Cost": "64.20", "Currency": "USD", "Category": "Groceries", "Expense ID": "123"}
        balance = {"Friend Name": "Maya", "Email": "maya@example.com", "Balance": "-12.00", "Currency": "USD"}
        rows = [app("transaction", balance) for _ in range(8)] + [app("transaction", expense)]
        for seed in range(5):
            self.assertEqual(self.card(rows, seed=seed)[0]["meta"], {"amount": "64.20", "currency": "USD", "paid_for": "Groceries", "shared_in": "Tahoe", "added_by": "Maya Chen"}, "an expense before a balance")
        self.assertEqual(self.card([app("transaction", balance)])[0]["meta"], {}, "alone, it shows, with nothing drawn from it")
        self.assertNotIn("added_by", self.card([app("transaction", {**expense, "Created By": "maya@example.com"})])[0]["meta"], "never an address")
        self.assertEqual(self.card([app("transaction", {"Amount": "5", "Payer": "Maya"})])[0]["meta"], {}, "another app's: left alone")
        safari = {"Title": "Ramen near me - Google Search", "URL": "https://www.google.com/search?q=ramen", "Visit Count": "2", "Origin": "This Device", "Profile": "Default"}
        self.assertEqual(self.card([app("visit", safari)])[0]["url"], safari["URL"])
        self.assertEqual(self.card([{**app("visit", safari), "url": "https://example.org/"}])[0]["url"], "https://example.org/", "its own, when it has one")
        for bad in ("file:///etc/hosts", "javascript:alert(1)", "about:blank", ""):
            self.assertIsNone(self.card([app("visit", {**safari, "URL": bad})])[0]["url"])

    def test_what_goes_with_a_card_is_found_by_an_index(self):
        # In a library of millions a scan is seconds: every read there is by one of the library's own indexes.
        indexes = re.findall(r"create index records_\w+ on records\([^)]*\)", (Path(__file__).resolve().parents[3] / "connectors/build_index.py").read_text())
        self.assertGreater(len(indexes), 3)
        rows = [{"source": "s", "kind": k, "ts": f"2024-06-{d:02d}T12:00:00Z", "thread": "t", "title": f"{k} {d}", "text": f"{k} {d}", "meta": {"files": [f"{k}{d}"]}}
                for k in (*glance.BESIDE, "app_usage", "contact") for d in range(1, 9)]
        con = sqlite3.connect(library(rows))
        for sql in indexes:
            con.execute(sql)
        ran = []
        con.set_trace_callback(ran.append)
        for kind in (*glance.BESIDE, "app_usage"):
            glance._beside(con, con.execute(f"select {glance.SAMPLE_COLS} from records where kind = ? limit 1 offset 4", (kind,)).fetchone(), lambda *x: True)
        glance._people(con, ["s"], random.Random(1))
        con.set_trace_callback(None)
        asked = {q for q in ran if "limit 1 offset 4" not in q}
        self.assertGreater(len(asked), len(glance.BESIDE))
        for q in asked:
            plan = " ".join(r[3] for r in con.execute(f"explain query plan {q}"))
            self.assertTrue(plan.startswith("SEARCH"), f"{plan}: {q}")
            self.assertNotIn("TEMP B-TREE FOR ORDER BY", plan.replace("LAST TERM OF ", ""), q)
        con.close()


if __name__ == "__main__":
    unittest.main()
