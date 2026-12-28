"""Explore's pages (explore.py) on small made-up libraries with odd shapes: chats that keep only the minute, whole days
seen from other time zones, New Year's Eve, a phone that measures no distance, a night in bed at noon, people named in
emoji, songs of your own with no artist."""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[3]
EXPLORE = REPO / "desktop" / "py" / "explore.py"


class Library:
    """A library of these records, in the zone the Mac is in; library("people") is that page."""
    def __init__(self, home, records, tz):
        self.dir = Path(home) / "Homecoming"
        (self.dir / "normalized").mkdir(parents=True)
        (self.dir / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"]}))
        self.env = {**os.environ, "HOME": home, "CORPUS_DIR": str(self.dir), "UMP_REPO": str(REPO), "UMP_TZ": tz,
                    "UMP_EXPLORE_CACHE": str(Path(home) / "cache")}
        by = {}
        for i, r in enumerate(records):
            by.setdefault(r["source"], []).append({"id": f"r{i}", **r})
        for source, rows in by.items():
            (self.dir / "normalized" / f"{source}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
        self.run(REPO / "connectors" / "build_index.py")

    def run(self, *args):
        p = subprocess.run([sys.executable, *map(str, args)], env=self.env, capture_output=True, text=True, timeout=120)
        assert p.returncode == 0, p.stderr
        return p.stdout

    def __call__(self, *args):
        return json.loads(self.run(EXPLORE, *args))

    def python(self, body):
        """What a few lines print, with explore.py as e and the library open."""
        return json.loads(self.run("-c", f"import json, sys\nsys.path[:0] = [{str(EXPLORE.parent)!r}, {str(REPO / 'connectors')!r}]\nimport explore as e\ncon = e.connect()\n{body}"))


def message(ts, text, source="whatsapp_export", thread="ada-bo", name="Bo Diaz", me=False, **more):
    return {"source": source, "kind": "message", "ts": ts, "text": text, "thread": thread, "thread_name": name,
            "author": "me" if me else name, "is_me": me, **more}


class OddLibraries(unittest.TestCase):
    def library(self, records, tz="America/Los_Angeles"):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        return Library(tmp.name, records, tz)

    def test_earlier_and_later_reach_every_message_of_one_minute(self):
        lib = self.library([message("2024-05-01T23:58:00Z", f"line {i:02d}", me=i % 2 == 0) for i in range(50)]
                      + [message("2024-05-02T18:00:00Z", "the next day")]
                      + [message("2024-05-04T18:00:00Z", f"later {i:02d}") for i in range(80)])
        rowid = lib.python("print(con.execute(\"select rowid from records where text = 'the next day'\").fetchone()[0])")
        t = lib("thread", rowid)
        said = [m["text"] for m in t["messages"]]
        self.assertEqual(len(said), 12 + 1 + 12)
        while t["more_before"]:
            first = t["messages"][0]
            t = lib("thread", rowid, "before", first["at"], first["rowid"])
            self.assertTrue(t["messages"])
            said = [m["text"] for m in t["messages"]] + said
        t = lib("thread", rowid)
        while t["more_after"]:
            last = t["messages"][-1]
            t = lib("thread", rowid, "after", last["at"], last["rowid"])
            self.assertTrue(t["messages"])
            said += [m["text"] for m in t["messages"]]
        self.assertEqual(said, [f"line {i:02d}" for i in range(50)] + ["the next day"] + [f"later {i:02d}" for i in range(80)])

    def test_a_long_day_opens_around_the_message_even_when_its_all_one_minute(self):
        lib = self.library([message("2024-05-01T23:58:00Z", f"line {i:03d}") for i in range(400)])
        rowid = lib.python("print(con.execute(\"select rowid from records where text = 'line 200'\").fetchone()[0])")
        t = lib("thread", rowid)
        self.assertEqual([m["text"] for m in t["messages"]], [f"line {i:03d}" for i in range(50, 350)])
        self.assertTrue(t["more_before"] and t["more_after"])

    def test_a_whole_day_is_that_day_in_any_zone(self):
        day = [{"source": "google_calendar", "kind": "event", "ts": "2024-01-02", "ts_end": "2024-01-03", "title": "Bo's birthday"},
               {"source": "calendar", "kind": "event", "ts": "2024-01-02T00:00:00Z", "ts_end": "2024-01-04T00:00:00Z", "title": "Offsite", "meta": {"all_day": True}}]
        for tz in ("America/Los_Angeles", "Pacific/Auckland"):
            lib = self.library(day, tz)
            self.assertEqual([(e["title"], e["start"], e["end"], e["all_day"]) for e in lib("embed", "agenda", "2024-01-02")["events"]],
                             [("Bo's birthday", "2024-01-02", None, True), ("Offsite", "2024-01-02", "2024-01-03", True)], tz)
            for other in ("2024-01-01", "2024-01-03"):
                self.assertEqual(lib("embed", "agenda", other), {"error": "no events then"}, (tz, other))

    def test_a_years_there_when_its_messages_are_from_it_where_you_were(self):
        lib = self.library([message(f"2025-01-01T01:{i:02d}:00Z", f"happy new year {i}") for i in range(20)])  # 5 pm on the 31st
        y = lib("year")
        self.assertEqual((y["year"], y["years"], y["messages"]["sent"] + y["messages"]["received"]), ("2024", ["2024"], 20))
        lib = self.library([{"source": "google_calendar", "kind": "event", "ts": "2025-01-01", "title": f"Holiday {i}"} for i in range(20)])
        self.assertEqual(lib.python("print(json.dumps(e.years_present(con)))"), ["2025"], "New Year's Day isn't New Year's Eve")

    def test_a_page_built_while_the_library_changed_isnt_kept(self):
        lib = self.library([message("2024-05-01T10:00:00Z", "hi")])
        kept = lib.python("""
import os
def slow():
    os.utime(e.DB, (1, 1))   # something was taken out of the library meanwhile
    return {"said": "hi"}
kept = lambda: len(list(e.CACHE.glob("page-*")))
print(json.dumps([e.cached("page", slow), kept(), e.cached("page", lambda: {"said": None}), kept()]))""")
        self.assertEqual(kept, [{"said": "hi"}, 0, {"said": None}, 1])

    def test_steps_with_no_distance_say_none(self):
        days = [{"source": "health", "kind": "health_day", "ts": f"2024-05-{i:02d}", "meta": {"steps": 5000 + i, **({"distance_km": 4.2} if i > 20 else {})}} for i in range(1, 25)]
        m = self.library(days)("movement")
        self.assertEqual(m["km"], 17, "the four days it was measured")
        self.assertEqual((m["daily"]["2024-05-03"][1], m["daily"]["2024-05-22"][1]), (None, 4.2))
        m = self.library(days[:20])("movement")
        self.assertEqual((m["km"], m["years"]["2024"]["km"], m["best"]["km"]), (None, None, None))

    def test_time_in_bed_isnt_sleep_and_noon_is_its_own_day(self):
        night = lambda start, end, **meta: {"source": "health", "kind": "sleep", "ts": start, "ts_end": end, "meta": meta}  # noqa: E731
        bed = [night(f"2023-05-{i:02d}T06:00:00Z", f"2023-05-{i:02d}T14:30:00Z", in_bed_min=510) for i in range(2, 12)]  # 11 pm to 7:30
        s = self.library(bed)("movement")["sleep"]
        self.assertEqual((s["avg_min"], s["in_bed"], s["years"]["2023"]["in_bed"], s["each"][0][5]), (510, True, True, True))
        s = self.library([*bed, *(night(f"2024-05-{i:02d}T06:00:00Z", f"2024-05-{i:02d}T13:00:00Z", asleep_min=400, in_bed_min=420) for i in range(2, 12)),
                     night("2024-06-01T19:30:00Z", "2024-06-01T22:30:00Z", asleep_min=170)])("movement")["sleep"]  # half past noon to half past three
        self.assertEqual((s["avg_min"], s["in_bed"]), (379, False), "how long you sleep, from the nights that say")
        self.assertEqual((s["years"]["2023"]["in_bed"], s["years"]["2024"]["in_bed"]), (True, False))
        chart = lambda y: {k: c.get(k) for c in [self.library([*bed, night("2024-05-02T06:00:00Z", "2024-05-02T13:00:00Z", asleep_min=400)])("embed", "trend", f"sleep:{y}")] for k in ("label", "months")}  # noqa: E731
        self.assertEqual(chart(2023), {"label": "Time in bed", "months": {"2023-05": 8.5}}, "a year of its own, whatever other years have")
        self.assertEqual(chart(2024)["months"], {"2024-05": 6.7})
        self.assertEqual(s["longest"]["minutes"], 400)
        self.assertEqual(s["each"][-1][:4], ["2024-06-01", 12.5, 15.5, 170], "not the night before")

    def test_a_friend_named_in_emoji(self):
        lib = self.library([message(f"2024-05-{i:02d}T10:00:00Z", "hi", source="imessage", thread="iMessage;-;+14155550142", name="\U0001f33b", me=i % 2 == 0) for i in range(1, 9)]
                      + [message(f"2024-05-{i:02d}T11:00:00Z", "hi", source="imessage", thread="x", name="?") for i in range(1, 9)]
                      + [message(f"2024-05-{i:02d}T12:00:00Z", "hi", source="instagram", thread="ig-alex", name="Alex") for i in range(1, 9)])
        people = {p["name"]: p["key"] for p in lib("people")["people"]}
        self.assertEqual(sorted(people), ["Alex", "\U0001f33b"], "and ? is no name")
        for name, key in people.items():
            p = lib("person", key)
            self.assertEqual((p["name"], p["key"], len(p["busiest_days"]) > 0), (name, key, True), "each has a page")

    def test_names_in_other_scripts(self):
        """Two names that differ by a vowel sign are two people; one written two ways is one."""
        lib = self.library([message(f"2024-05-0{i + 1}T18:0{n}:00Z", "hello", thread=f"t{i}", name=who)
                            for i, who in enumerate(("किरण", "करण", "Jos\u00e9", "Jose\u0301", "محمد", "مُحَمَّد")) for n in range(2)])
        talked = {p["name"]: p["messages"] for p in lib("people")["people"]}
        self.assertEqual((talked.get("किरण"), talked.get("करण"), sorted(talked.values())), (2, 2, [2, 2, 4, 4]))

    def test_a_day_trip_is_one_day(self):
        def photos(day, n, place, lat, lon):
            return [{"source": "photos", "kind": "photo", "ts": f"{day}T{17 + i % 6}:{i:02d}:00Z", "title": f"IMG_{day}_{i}.HEIC", "is_me": True, "text": f"Photo\nPlace: {place}",
                     "meta": {"lat": lat, "lon": lon, "favorite": True}} for i in range(n)]
        lib = self.library([p for d in range(1, 21) for p in photos(f"2024-05-{d:02d}", 2, "San Francisco, California, United States", 37.77, -122.42)]
                           + photos("2024-06-01", 30, "Yosemite Valley, California, United States", 37.74, -119.59))
        trip = next(m for m in lib("core")["moments"] if m["kind"] == "trip")
        self.assertRegex(trip["line"], r"^1 day in ")
        self.assertIn("1 day away", " ".join(trip["why"]))

    def test_songs_that_dont_say_whose_they_are(self):
        song = lambda i, artist: {"source": "spotify", "kind": "media", "ts": f"2024-05-{i:02d}T10:00:00Z", "title": f"Song {i % 3}",  # noqa: E731
                                  "meta": {"what": "song", "seconds": 200, **({"artist": artist} if artist else {})}}
        lib = self.library([song(i, None) for i in range(1, 9)])("listening")
        self.assertEqual((lib["plays"], lib["artists"], lib["top_artists"]), (8, 0, []))
        self.assertEqual({t["artist"] for t in lib["top_tracks"]}, {"Unknown artist"})
        both = self.library([*(song(i, None) for i in range(1, 9)), *(song(i, "The Analysts") for i in range(10, 13))])("listening")
        self.assertEqual((both["plays"], both["artists"], [a["name"] for a in both["top_artists"]]), (11, 1, ["The Analysts"]))

    def test_a_years_photos_on_a_drive_thats_away_are_looked_for_once(self):
        got = self.library([message("2024-05-01T10:00:00Z", "hi")]).python("""
from datetime import datetime, timedelta, timezone
weighed = 0
class Like(list):
    def __iter__(self):
        global weighed
        weighed += 1
        return super().__iter__()
e.viewable = lambda con, ids: None
shots = [{"rowid": i, "at": datetime(2024, 5, 1, tzinfo=timezone.utc) + timedelta(minutes=i), "score": 1.0, "like": Like(["Paris"]), "file": None} for i in range(2000)]
print(json.dumps([e.year_shots(con, shots), weighed]))""")
        self.assertEqual(got[0], {})
        self.assertLessEqual(got[1], 4000)

    def test_searches_before_a_trip_look_at_its_two_months(self):
        searches = [{"source": "browser_history", "kind": "search", "ts": (datetime(2024, 1, 1, 20, tzinfo=timezone.utc) + timedelta(days=d)).isoformat(), "title": f"lisbon {d}"} for d in range(200)]
        got = self.library(searches).python("""
from datetime import datetime
class When(datetime):
    looked = 0
    def date(self):
        When.looked += 1
        return super().date()
real = e.searches
e.searches = lambda con, pg: [(When.fromisoformat(t.isoformat()), q, r) for t, q, r in real(con, pg)]
trips = [{"id": i, "start": "2024-05-20", "days": 3, "places": ["Lisbon"], "countries": [], "sample": []} for i in range(50)]
e.cached = lambda name, fn, *a: {"trips": trips}
out = e.curiosity()
print(json.dumps([out["before_trips"][0]["count"], When.looked]))""")
        self.assertEqual(got[0], 61, "the sixty days before, and the day it began")
        self.assertLess(got[1], 1000, "not every search again for each trip")


if __name__ == "__main__":
    unittest.main()
