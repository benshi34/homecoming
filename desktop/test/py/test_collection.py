"""collection.py: every collected source at once, on a small made-up library."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "py"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import collection  # noqa: E402
from test_glance import library  # noqa: E402


class CollectionTest(unittest.TestCase):
    def test_each_source_and_the_whole(self):
        # Noon UTC: the same day in this Mac's time zone, nearly everywhere.
        rows = [{"source": "imessage", "kind": "message", "ts": f"2024-06-{d:02d}T12:00:00Z", "is_me": "1" if d <= 8 else "0", "thread": "t"} for d in range(1, 31)]
        rows += [{"source": "imessage", "kind": "message", "ts": "2019-01-05T12:00:00Z", "is_me": "0", "thread": "t"}]
        rows += [{"source": "imessage", "kind": "contact", "ts": "2024-06-01T12:00:00Z"}]  # not something you did
        rows += [{"source": "photos", "kind": "photo", "ts": "2023-03-04T12:00:00Z"} for _ in range(3)]
        rows += [{"source": "gmail", "kind": "email", "ts": "2022-02-02T12:00:00Z"}, {"source": "google_activity", "kind": "search", "ts": "2022-02-03T12:00:00Z"},
                 {"source": "google_activity", "kind": "visit", "ts": "2022-02-03T13:00:00Z"}]
        c = collection.collection(library(rows), {"imessage": ["imessage"], "photos": ["photos"], "google": ["gmail", "google_activity"], "none": ["nothing"]})
        m = c["sources"]["imessage"]
        self.assertEqual((m["total"], m["count"], m["unit"]), (31, 31, ["message", "messages"]))
        self.assertEqual(m["years"], {"2019": 1, "2024": 30})
        self.assertEqual((m["first"], m["last"]), ("2019-01-05", "2024-06-30"))
        self.assertEqual(m["fact"]["label"], "Longest run", "30 days in a row is worth saying")
        self.assertEqual(m["fact"]["value"], "30 days in a row")
        self.assertNotIn("months", m, "years apart: a bar a year")
        p = c["sources"]["photos"]
        self.assertEqual((p["count"], p["unit"]), (3, ["photo", "photos"]))
        self.assertEqual(p["months"], {"2023-03": 3}, "a year or two of it: a bar a month")
        self.assertEqual(p["fact"], {"label": "Busiest day", "value": "Mar 4, 2023", "detail": "3 photos"})
        # Several parts, none most of them: records.
        g = c["sources"]["google"]
        self.assertEqual((g["total"], g["count"], g["unit"]), (3, 3, ["record", "records"]))
        self.assertNotIn("none", c["sources"], "nothing in the library: no card")
        # The whole: what achievements are worked out from.
        self.assertEqual((c["records"], c["messages"], c["photos"], c["emails"]), (37, 31, 3, 1))
        self.assertEqual((c["first"], c["last"]), ("2019-01-05", "2024-06-30"))
        self.assertEqual(c["mine"]["messages"], 8)
        self.assertEqual(c["mine"]["streak"][0], 8)
        self.assertEqual(sum(c["mine"]["hours"]), 8)

    def test_nothing(self):
        c = collection.collection(library([]), {})
        self.assertEqual((c["sources"], c["records"], c["first"]), ({}, 0, None))


if __name__ == "__main__":
    unittest.main()
