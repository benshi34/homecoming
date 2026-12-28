"""Old records keep their day and hour wherever this Mac is now (connectors/zones.py), in everything that says when: Explore's
pages, the stream, a conversation, a source's page and card, the Collected tab, and the assistant's tools. A made-up library of
someone who lives in Chicago, went to Tokyo in March 2024, and has the Mac somewhere else since."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_explore_odd import Library, message  # noqa: E402

PY = Path(__file__).resolve().parents[2] / "py"
HOME, AWAY = "America/Chicago", "Asia/Tokyo"
MACS = ("Asia/Shanghai", "America/Los_Angeles", "Pacific/Kiritimati")


def health(month, first, last, tz):
    return [{"source": "health", "kind": "health_day", "ts": f"2024-{month:02d}-{d:02d}", "title": "Health", "is_me": True, "meta": {"steps": 4000 + d, "tz": tz}} for d in range(first, last + 1)]


RECORDS = [
    *health(2, 1, 29, HOME), *health(3, 1, 9, HOME), *health(3, 10, 17, AWAY), *health(3, 18, 31, HOME), *health(4, 1, 30, HOME),
    {"source": "photos", "kind": "photo", "ts": "2024-03-10T09:00:00Z", "title": "IMG_1.HEIC", "is_me": True, "meta": {"timezone": AWAY, "imported_by": "Camera"}},
    message("2021-07-04T03:30:00Z", "fireworks from the roof tonight", me=True),  # before anything says where: July 3, 10:30 pm
    message("2024-02-15T04:05:00Z", "happy valentine's day, my love"),  # February 14, 10:05 pm
    message("2024-02-15T04:20:00Z", "and to you, always", me=True),
    message("2024-03-12T14:30:00Z", "the ramen here at midnight, unreal", me=True),  # Tokyo, 11:30 pm
    message("2024-03-20T03:00:00Z", "home, and so jet lagged", me=True),  # March 19, 10 pm
    {"source": "calls", "kind": "call", "ts": "2024-02-15T05:30:00Z", "ts_end": "2024-02-15T06:15:00Z", "thread": "bo", "thread_name": "Bo Diaz", "is_me": True, "meta": {"seconds": 2700}},
    {"source": "calendar", "kind": "event", "ts": "2024-02-14T00:00:00Z", "ts_end": "2024-02-15T00:00:00Z", "title": "Valentine's Day", "meta": {"all_day": True}},
]


class SameWhereverTheMacIs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.lib = Library(cls.tmp.name, RECORDS, HOME)
        cls.rowid = {t: cls.lib.python(f"print(con.execute('select rowid from records where text = ?', ({t!r},)).fetchone()[0])")
                     for t in ("happy valentine's day, my love", "the ramen here at midnight, unreal")}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def everywhere(self, ask):
        """What it says with the Mac in each of these zones, which has to be the same; once."""
        said = []
        for tz in MACS:
            self.lib.env["UMP_TZ"] = tz
            said.append(ask())
        for tz, x in zip(MACS[1:], said[1:]):
            self.assertEqual(x, said[0], f"{tz} and {MACS[0]}")
        return said[0]

    def tool(self, script, *args, stdin=""):
        p = subprocess.run([sys.executable, str(PY / script), *map(str, args)], env=self.lib.env, input=stdin, capture_output=True, text=True, timeout=120)
        self.assertEqual(p.returncode, 0, p.stderr)
        said = json.loads(p.stdout)
        return {k: v for k, v in said.items() if k != "seconds"}  # but how long it took

    def test_a_conversation(self):
        t = self.everywhere(lambda: self.lib("thread", self.rowid["happy valentine's day, my love"]))
        self.assertEqual([m["ts"][:16] for m in t["messages"]],
                         ["2021-07-03T22:30", "2024-02-14T22:05", "2024-02-14T22:20", "2024-03-12T23:30", "2024-03-19T22:00"])

    def test_the_day_is_the_one_it_was(self):
        day = self.everywhere(lambda: self.lib("on-this-day", "02-14"))
        [y] = day["years"]
        self.assertEqual((y["date"], y["messages"]["count"]), ("2024-02-14", 2))
        self.assertNotIn("2024-02-15", [y["date"] for y in self.everywhere(lambda: self.lib("on-this-day", "02-15"))["years"] if y["messages"]["count"]])

    def test_the_stream(self):
        events = self.everywhere(lambda: self.lib("stream", "2024-02")["events"])
        said = {e["title"]: e["start"][:16] for e in events if e["kind"] in ("conversation", "call")}
        self.assertEqual(sorted(said.values()), ["2024-02-14T22:05", "2024-02-14T23:30"])

    def test_hours(self):
        r = self.everywhere(lambda: self.lib("rhythms"))
        self.assertIsNone(r["timezone"], "two of them, so no one to name")
        g = self.everywhere(lambda: self.tool("bridge.py", "glance", "whatsapp_export"))
        self.assertEqual({h: n for h, n in enumerate(g["hours"]) if n}, {22: 4, 23: 1})
        self.assertEqual(g["weekdays"], [0, 0, 2, 2, 0, 0, 1])
        self.assertEqual((g["first"], g["last"]), ("2021-07-03T22:30:00-05:00", "2024-03-19T22:00:00-05:00"))
        self.assertEqual(g["facts"][0]["value"], "Jul 3, 2021, with Bo Diaz")
        calls = self.everywhere(lambda: self.tool("bridge.py", "glance", "calls"))
        self.assertIn("Feb 14, 2024, with Bo Diaz", [f.get("detail") for f in calls["facts"]])

    def test_collected_and_the_sources(self):
        c = self.everywhere(lambda: self.tool("bridge.py", "collection", stdin=json.dumps({"groups": {"w": ["whatsapp_export"]}})))
        self.assertEqual((c["first"], c["last"], c["mine"]["hours"][22:]), ("2021-07-03", "2024-03-19", [3, 1]))
        rows = self.everywhere(lambda: self.tool("bridge.py", "samples", stdin=json.dumps({"sources": ["whatsapp_export"], "mode": "all", "limit": 2})))
        self.assertEqual([r["ts"] for r in rows["rows"]], ["2024-03-19T22:00:00-05:00", "2024-03-12T23:30:00+09:00"])
        self.assertEqual(rows["after"][0], "2024-03-12T14:30:00Z", "where the next page goes on from, as the library has it")
        [event] = self.everywhere(lambda: self.tool("bridge.py", "samples", stdin=json.dumps({"sources": ["calendar"], "mode": "all"})))["rows"]
        self.assertEqual((event["ts"], event["ts_end"]), ("2024-02-14", "2024-02-15"), "a whole day is its date")

    def test_the_assistant(self):
        r = self.everywhere(lambda: self.tool("ask_tools.py", "record", self.rowid["the ramen here at midnight, unreal"]))
        self.assertEqual(r["ts"], "2024-03-12T23:30:00+09:00")
        query = ("select local_time(ts) a, local_time(ts, 'America/New_York') b, local_time(ts, json_extract(meta, '$.timezone')) c, local_time(ts, 'Nowhere') d "
                 "from records where kind in ('message', 'photo') order by ts")
        a = self.everywhere(lambda: self.tool("ask_tools.py", "call", "sql", stdin=json.dumps({"query": query})))
        rows = [x.split("\t") for x in a["text"].splitlines()[1:-1]]
        self.assertEqual([x[0] for x in rows], ["2021-07-03T22:30:00-05:00", "2024-02-14T22:05:00-06:00", "2024-02-14T22:20:00-06:00", "2024-03-10T18:00:00+09:00",
                                                "2024-03-12T23:30:00+09:00", "2024-03-19T22:00:00-05:00"])
        self.assertEqual(rows[1], ["2024-02-14T22:05:00-06:00", "2024-02-14T23:05:00-05:00", "2024-02-14T22:05:00-06:00", ""], "in a zone it names; with none of its own, where you were")
        self.assertEqual(rows[3][2], "2024-03-10T18:00:00+09:00")
        p = self.everywhere(lambda: self.tool("ask_tools.py", "call", "python", stdin=json.dumps({"code": "print(local_time('2024-03-12T14:30:00Z'))"})))
        self.assertEqual(p["text"].strip(), "2024-03-12T23:30:00+09:00")

    def test_today_is_the_macs(self):
        days = []
        for tz in ("Pacific/Pago_Pago", "Pacific/Kiritimati"):  # a day and an hour apart
            self.lib.env["UMP_TZ"] = tz
            days.append(self.lib.python("print(json.dumps(e.today().isoformat()))"))
        self.assertLess(*days)

    def test_with_nothing_to_say_where_its_the_macs(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        lib = Library(tmp.name, [message("2024-02-15T04:05:00Z", "happy valentine's day")], HOME)
        when = lambda: lib.python("print(json.dumps([m['ts'][:16] for m in e.thread(1)['messages']]))")  # noqa: E731
        self.assertEqual(when(), ["2024-02-14T22:05"])
        lib.env["UMP_TZ"] = "Asia/Shanghai"
        self.assertEqual(when(), ["2024-02-15T12:05"])
        lib.env["UMP_ZONES"] = json.dumps([["2026-01-01T00:00:00.000Z", HOME], ["2026-06-01T00:00:00.000Z", "Asia/Shanghai"]])  # as the app has noted them
        self.assertEqual(when(), ["2024-02-14T22:05"], "the Mac moved since, and it was home then")


if __name__ == "__main__":
    unittest.main()
