"""The zone each moment was in (zones.py), on small made-up libraries: someone who lives in Chicago, goes to Tokyo for a
week, and has the Mac in Shanghai now."""
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import zones  # noqa: E402

HOME, AWAY, MAC = "America/Chicago", "Asia/Tokyo", "Asia/Shanghai"


def days(first, last, tz):
    """A day of Health for each day, as connectors/health.py writes them."""
    a, b = date.fromisoformat(first), date.fromisoformat(last)
    return [{"source": "health", "kind": "health_day", "ts": (a + timedelta(days=n)).isoformat(), "meta": {"steps": 5000, "tz": tz}} for n in range((b - a).days + 1)]


def photo(ts, tz, **meta):
    return {"source": "photos", "kind": "photo", "ts": ts, "meta": {"timezone": tz, "imported_by": "Camera", **meta}}


# Home from January to March 9, Tokyo from the evening of the 10th (the first photo there says when) to the 17th, home until June.
TRIP = [*days("2024-01-10", "2024-03-09", HOME), photo("2024-03-10T09:00:00Z", AWAY), *days("2024-03-10", "2024-03-17", AWAY), *days("2024-03-18", "2024-06-01", HOME)]


class ZonesTest(unittest.TestCase):
    def then(self, records, here=MAC, been=None):
        """The zones of a library of these records, on a Mac that's here and has been in been."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        db = Path(tmp.name) / "corpus.db"
        con = sqlite3.connect(db)
        con.execute("create table records (source text, kind text, ts text, meta text)")
        con.executemany("insert into records values (?, ?, ?, ?)", [(r["source"], r["kind"], r["ts"], json.dumps(r.get("meta") or {})) for r in records])
        con.commit()
        con.close()
        self.db, self.cache = db, Path(tmp.name) / "cache"
        with patch.dict(os.environ, {"UMP_TZ": here, "UMP_ZONES": json.dumps(been or [])}):
            return zones.then(db, cache=self.cache)

    def clock(self, there, *times):
        return [zones.shown(t, there)[:16] for t in times]

    def test_before_during_and_after_a_trip(self):
        for here in (MAC, HOME, AWAY, "Pacific/Honolulu"):
            there = self.then(TRIP, here)
            self.assertEqual(self.clock(there, "2024-02-15T04:05:00Z", "2024-03-12T14:00:00Z", "2024-03-20T03:00:00Z"),
                             ["2024-02-14T22:05", "2024-03-12T23:00", "2024-03-19T22:00"], here)
        self.assertEqual(zones.shown("2024-02-15T04:05:00Z", there), "2024-02-14T22:05:00-06:00", "with its offset")
        self.assertEqual([z for _, z in there.runs], [HOME, AWAY, HOME])
        self.assertIsNone(there.only(), "no one zone to name")

    def test_the_day_it_changed(self):
        there = self.then(TRIP)
        # An hour before the first photo in Tokyo, and at it. (Chicago's clocks went forward that night.)
        self.assertEqual(self.clock(there, "2024-03-10T07:30:00Z", "2024-03-10T08:30:00Z", "2024-03-10T09:00:00Z"),
                         ["2024-03-10T01:30", "2024-03-10T03:30", "2024-03-10T18:00"])
        # Back with no photo to say when: between Chicago's midnight and Tokyo's.
        self.assertEqual(self.clock(there, "2024-03-17T15:30:00Z", "2024-03-18T06:00:00Z"), ["2024-03-18T00:30", "2024-03-18T01:00"])

    def test_before_the_first_and_long_after_the_last(self):
        there = self.then(TRIP)
        self.assertEqual(self.clock(there, "2019-07-04T03:00:00Z", "2025-07-01T04:00:00Z"), ["2019-07-03T22:00", "2025-06-30T23:00"], "where you usually were")

    def test_a_trip_at_the_end_isnt_where_you_live(self):
        # The last the iPhone says is Tokyo: for a week, not for ever.
        there = self.then([*days("2024-01-10", "2024-03-09", HOME), *days("2024-03-10", "2024-03-17", AWAY)])
        self.assertEqual([str(there.on(date(2024, 3, d))) for d in (9, 12, 24)], [HOME, AWAY, AWAY])
        self.assertEqual([str(there.on(d)) for d in (date(2024, 3, 27), date(2024, 8, 1))], [HOME, HOME])

    def test_a_move(self):
        there = self.then([*days("2018-01-01", "2020-06-30", "America/Los_Angeles"), *days("2020-07-01", "2022-06-30", HOME)])
        self.assertEqual([str(there.on(d)) for d in (date(2010, 1, 1), date(2019, 1, 1), date(2021, 1, 1), date(2024, 1, 1))],
                         ["America/Los_Angeles", "America/Los_Angeles", HOME, HOME], "each by the years around it")

    def test_a_few_photos_abroad_dont_say_where_you_live(self):
        there = self.then([photo(f"2024-03-{d:02d}T03:00:00Z", AWAY) for d in range(10, 15)], HOME)
        self.assertEqual([str(there.on(d)) for d in (date(2023, 1, 1), date(2024, 3, 12), date(2024, 9, 1))], [HOME, AWAY, HOME])

    def test_only_what_the_iphone_took_counts(self):
        # A photo saved out of Messages says where its sender was; one with no zone, or one that isn't, says nothing.
        there = self.then([photo("2024-03-10T09:00:00Z", AWAY, imported_by="Messages"), photo("2024-03-11T09:00:00Z", None), photo("2024-03-12T09:00:00Z", "Nowhere/Else"),
                           {"source": "photos", "kind": "photo", "ts": "not a time", "meta": {"timezone": AWAY}}], HOME)
        self.assertEqual([z for _, z in there.runs], [HOME])

    def test_nothing_to_go_by_but_the_mac(self):
        self.assertEqual(self.then([], MAC).only(), MAC)
        self.assertEqual(self.clock(self.then([], HOME), "2024-02-15T04:05:00Z"), ["2024-02-14T22:05"])
        # The app has noted where the Mac was: home until it moved.
        there = self.then([], MAC, [["2026-01-01T00:00:00.000Z", HOME], ["2026-06-01T00:00:00.000Z", MAC]])
        self.assertEqual(self.clock(there, "2024-02-15T04:05:00Z", "2026-05-31T23:00:00Z", "2026-06-02T00:00:00Z"),
                         ["2024-02-14T22:05", "2026-05-31T18:00", "2026-06-02T08:00"])

    def test_the_mac_moving_is_news_until_the_iphone_says(self):
        been = [["2024-01-01T00:00:00Z", HOME], ["2024-06-20T00:00:00Z", MAC], ["2024-07-01T00:00:00Z", HOME]]
        there = self.then([*TRIP, *days("2024-06-24", "2024-06-25", "Asia/Seoul")], HOME, been)
        self.assertEqual([str(there.on(date(2024, 6, d))) for d in (10, 21, 24, 28)], [HOME, MAC, "Asia/Seoul", "Asia/Seoul"])
        self.assertEqual(str(there.on(date(2024, 7, 3))), HOME, "and back")

    def test_a_list_that_isnt_one(self):
        for text in ("", "nonsense", "3", '{"a": 1}', '[["2024-01-01T00:00:00Z"]]', '[["2024-01-01T00:00:00Z", "Nowhere/Else"]]', '[["yesterday", "Asia/Tokyo"]]'):
            self.assertEqual(zones.macs_zones(text), [], text)

    def test_kept_until_the_library_changes_and_told_apart(self):
        there = self.then(TRIP)
        [kept] = self.cache.glob("zones-*.json")
        zones._made.clear()
        with patch.dict(os.environ, {"UMP_TZ": MAC, "UMP_ZONES": "[]"}), patch.object(zones, "zones_by_day", side_effect=AssertionError("read again")):
            self.assertEqual(zones.then(self.db, cache=self.cache).runs, there.runs)
        # What a cache is kept under: the same wherever the Mac is, while it doesn't matter; between two moments, only theirs.
        self.assertEqual(self.then(TRIP, HOME).stamp(), there.stamp())
        self.assertNotEqual(self.then(TRIP[:60], HOME).stamp(), there.stamp())
        feb = [datetime(2024, 2, d, tzinfo=timezone.utc) for d in (1, 28)]
        self.assertEqual(self.then(TRIP[:60], HOME).stamp(*feb), there.stamp(*feb))

    def test_shown(self):
        there = self.then(TRIP)
        self.assertEqual(zones.shown("2024-02-14", there), "2024-02-14", "a day is that day")
        self.assertEqual(zones.shown("2024-02-14T00:00:00", there), "2024-02-14T00:00:00", "and one written as its midnight")
        self.assertEqual(zones.shown("2024-02-14T18:00:00", there), "2024-02-14T12:00:00-06:00", "with no zone, it's UTC")
        self.assertEqual(zones.shown("2024-02-14T18:00:00Z", there, "Europe/Paris"), "2024-02-14T19:00:00+01:00", "a photo's own")
        self.assertEqual(zones.shown("2024-02-14T18:00:00Z", there, "GMT-0500"), "2024-02-14T13:00:00-05:00")
        self.assertEqual([zones.shown(x, there) for x in (None, "", "soon", "0001-01-01T00:00:00Z")], [None, "", "soon", "0001-01-01T00:00:00Z"])


if __name__ == "__main__":
    unittest.main()
