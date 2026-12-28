"""Tests for desktop/py/explore.py, the Explore page's artifacts, run as the app runs them (a subprocess with
CORPUS_DIR pointed at a made-up corpus, make_fixtures.explore_corpus) in UTC."""

import base64
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[2]
REPO = DESKTOP.parent
EXPLORE = DESKTOP / "py" / "explore.py"
sys.path.insert(0, str(DESKTOP / "test" / "fixtures"))
import make_fixtures  # noqa: E402


class Explore(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.explore_corpus(root / "corpus"))
        cls.env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        cls.env.update(CORPUS_DIR=str(cls.corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"),
                       PYTHONDONTWRITEBYTECODE="1")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def run_explore(self, *args):
        p = subprocess.run([sys.executable, str(EXPLORE), *args], capture_output=True, text=True, env=self.env, timeout=120)
        self.assertEqual(p.returncode, 0, p.stderr[-2000:])
        return json.loads(p.stdout)

    def test_people_across_apps_and_names(self):
        out = self.run_explore("people")
        by = {p["name"]: p for p in out["people"]}
        self.assertNotIn("Ada Lovelace", by, "you aren't one of your people")
        self.assertNotIn("Dinner club", by, "group chats aren't one person")
        self.assertNotIn("Grace H", by, "Grace H in Messages and Grace Hopper on Instagram are one person")
        g = by["Grace Hopper"]
        self.assertEqual((g["messages"], g["sent"], g["calls"], g["call_minutes"]), (14, 7, 1, 10))
        self.assertEqual(g["apps"], {"imessage": 12, "instagram": 2})
        self.assertEqual(g["photos"], 3, 'photos naming "Grace" are hers: she is the only Grace you talk to')
        self.assertEqual(g["first"]["ts"][:10], "2024-01-02")
        self.assertEqual((g["starts_them"], g["starts_me"]), (6, 1), "she breaks the silence in Messages; you did on Instagram")
        self.assertEqual(by["lin"]["starts_me"] + by["lin"]["starts_them"], 0, "Discord keeps only your side: no one 'starts'")
        self.assertEqual([c["name"] for c in out["circle"]["2025"]][:1], ["Grace Hopper"])

    def test_one_person(self):
        out = self.run_explore("person", "gracehopper")
        self.assertEqual(out["name"], "Grace Hopper")
        self.assertEqual(out["months"]["2024-03"], {"imessage": 4})
        self.assertEqual(out["months"]["2024-01"], {"instagram": 2})
        self.assertEqual((out["call_count"], out["photo_count"]), (1, 3))
        self.assertEqual(out["hours"][17], 12)
        # The story of you two, month by month: yours, theirs, and the month's first message to read it from.
        self.assertEqual(out["story"]["2024-01"][:2], [1, 1])
        self.assertEqual(out["story"]["2024-03"][:2], [2, 2])
        self.assertEqual(sum(a + b for a, b, _ in out["story"].values()), 14)
        first = self.run_explore("thread", str(out["story"]["2024-01"][2]))
        self.assertIn("saw your post!", [m["text"] for m in first["messages"]])
        self.assertEqual(sum(out["photo_months"].values()), 3)
        self.assertEqual(out["longest_call"]["minutes"], 10)
        # Words you both use: "compilers" (each of you, three times, and in no other chat); her "hey" is only hers.
        words = {w["word"]: w for w in out["words"]}
        self.assertIn("compilers", words)
        self.assertEqual((words["compilers"]["mine"], words["compilers"]["theirs"]), (3, 3))
        self.assertNotIn("hey", words, "a word only one of you uses isn't one you both do")
        self.assertNotIn("grace", words, "nor is their name")
        said = self.run_explore("thread", str(words["compilers"]["rowid"]))
        self.assertTrue(any("compilers" in m["text"] for m in said["messages"]), "it opens where it was first said")
        self.assertEqual(out["emoji"], [{"emoji": "🐛", "mine": 3, "theirs": 3}])

    def test_on_this_day(self):
        out = self.run_explore("on-this-day", "03-12")
        self.assertEqual(out["label"], "March 12")
        years = {y["year"]: y for y in out["years"]}
        self.assertEqual(sorted(years), [2024, 2025, 2026])
        y = years[2025]
        self.assertEqual(y["photos"]["count"], 3)
        self.assertEqual(y["photos"]["places"], ["Princeton"])
        self.assertEqual(y["messages"]["count"], 4, "Grace, the group chat, and your side of a Discord DM")
        self.assertEqual({t["name"] for t in y["messages"]["threads"]}, {"Grace Hopper", "Dinner club", "lin"}, "by the names Your People uses")
        club = next(t for t in y["messages"]["threads"] if t["name"] == "Dinner club")
        self.assertEqual((club["group"], club["members"], club["key"]), (True, ["Alan Turing"], None), "a group, as a group")
        grace = next(t for t in y["messages"]["threads"] if t["name"] == "Grace Hopper")
        self.assertEqual((grace["group"], grace["key"], grace["apps"]), (False, "gracehopper", ["Messages"]))
        self.assertEqual(y["steps"], 9000, "a Health day is that date, never the day before")
        self.assertEqual([s["text"] for s in y["searches"]], ["tokyo ramen"])
        self.assertEqual((y["watch_count"], [w["title"] for w in y["watched"]]), (1, ["How engines work"]))
        self.assertEqual({m["kind"] for m in y["made"]}, {"code", "writing"})
        self.assertEqual([e["title"] for e in y["events"]], ["Dinner with Grace"])
        self.assertEqual(y["calls"][0]["name"], "Grace Hopper")
        self.assertNotIn("nearest", out, "a day with something on it")

    def test_on_this_day_one_person_across_apps(self):
        """Grace in Messages and on Instagram the same day is one face, opening the busier conversation."""
        y = next(y for y in self.run_explore("on-this-day", "01-02")["years"] if y["year"] == 2024)
        [grace] = y["messages"]["threads"]
        self.assertEqual((grace["name"], grace["messages"], grace["apps"]), ("Grace Hopper", 2, ["Instagram"]))

    def test_on_this_day_with_nothing_says_how_far_the_nearest_days_are(self):
        out = self.run_explore("on-this-day", "03-16")
        self.assertEqual(out["years"], [])
        self.assertEqual(out["nearest"], {"before": 2, "after": 3}, "March 14 (Grace, in 2024) and March 19 (a photo)")
    def test_places_and_trips(self):
        out = self.run_explore("places")
        self.assertEqual(out["countries"], {"United States": 13, "Japan": 3})
        [trip] = out["trips"]
        self.assertEqual((trip["start"], trip["end"], trip["days"], trip["photos"]), ("2025-03-20", "2025-03-22", 3, 3))
        self.assertEqual(len(trip["photo_ids"]), 3, "every photo of the trip, not a sample")
        self.assertEqual((trip["places"], trip["countries"]), (["Shinjuku"], ["Japan"]))
        self.assertGreater(trip["farthest_km"], 10000)
        self.assertEqual(len(out["points"]), 2, "home and Tokyo")
        tokyo = next(p for p in out["points"] if p["place"] == "Shinjuku")
        self.assertEqual(tokyo["years"], {"2025": 3}, "photos there each year, for the map's year by year")
        # The passport: every country in the order you were first there, with its days and trips.
        self.assertEqual([(s["country"], s["first"], s["days"], s["trips"], s["years"]) for s in out["passport"]],
                         [("United States", "2025-03-01", 8, 0, ["2025", "2026"]), ("Japan", "2025-03-20", 3, 1, ["2025"])])
        # Home stays Princeton through three days away: one home base, not a move to Tokyo and back.
        [home] = out["homes"]
        self.assertEqual((home["place"], home["country"], home["from"], home["to"]), ("Princeton", "United States", "2025-03-01", "2026-03-12"))
        # The trip day by day: a stop a day, from home, each stop's photos the next ones in photo_ids.
        self.assertEqual([(s["date"], s["place"], s["photos"]) for s in trip["route"]],
                         [("2025-03-20", "Shinjuku", 1), ("2025-03-21", "Shinjuku", 1), ("2025-03-22", "Shinjuku", 1)])
        self.assertEqual([s["rowid"] for s in trip["route"]], trip["photo_ids"])
        self.assertEqual(trip["home"]["place"], "Princeton")
        # A few photos of each place, stamp and home, for the hover cards: the ones taken there, first to last.
        self.assertEqual(sorted(tokyo["sample"]), sorted(trip["photo_ids"]), "Tokyo's three photos are the trip's")
        self.assertEqual(tokyo["sample"][0], tokyo["rowid"], "the first is the one a click opens")
        japan = out["passport"][1]
        self.assertEqual(sorted(japan["sample"]), sorted(trip["photo_ids"]))
        self.assertTrue(all(1 <= len(p["sample"]) <= 4 for p in out["points"] + out["passport"] + out["homes"]))
        self.assertNotIn("ids", out["passport"][0], "only the sample goes out, not every rowid")
        self.assertEqual(home["sample"][0], home["rowid"])

    def test_home_bases_and_trip_stops(self):
        """Where you lived, as runs of days with the same home (a few weeks away isn't a move), and a trip's stops: a
        new one on a new day or more than 15 km on."""
        import importlib.util
        from datetime import datetime, timedelta
        spec = importlib.util.spec_from_file_location("explore_in_process", EXPLORE)
        explore = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(explore)

        def at(day, lat, lon, place, country="United States", rowid=0):
            return (datetime(2024, 1, 1) + timedelta(days=day, hours=12), lat, lon, place, country, rowid)
        oldtown, newtown = (42.36, -71.06, "Oldtown"), (39.74, -104.99, "Newtown")
        pts = [at(d, *oldtown, rowid=d) for d in range(0, 200, 3)]  # Oldtown for half a year...
        pts += [at(d, 48.86, 2.35, "Farville", "France", d) for d in range(100, 120)]  # ...with three weeks in Farville...
        pts += [at(d, *newtown, rowid=d) for d in range(200, 420, 3)]  # ...then a move to Newtown
        by_day, home = explore.homes_by_day(sorted(pts))
        homes = explore.home_bases(by_day, home)
        self.assertEqual([h["place"] for h in homes], ["Oldtown", "Newtown"])
        self.assertLess(homes[0]["to"], homes[1]["from"])
        stops = explore.trip_route([at(0, *oldtown, rowid=1), at(0, 42.37, -71.10, "Nextdoor", rowid=2), at(0, 42.0, -71.0, "Elsewhere", rowid=3),
                                    at(1, 42.0, -71.0, "Elsewhere", rowid=4)])
        self.assertEqual([(s["place"], s["photos"], s["rowid"]) for s in stops], [("Oldtown", 2, 1), ("Elsewhere", 1, 3), ("Elsewhere", 1, 4)])

    def test_rhythms(self):
        out = self.run_explore("rhythms")
        m = out["kinds"]["messages"]
        self.assertEqual(m["peak_hour"], 17)
        self.assertEqual(m["count"], 42, "messages you sent, in every app, groups too")
        self.assertEqual(sum(map(sum, m["grid"])), 42)
        self.assertEqual(out["kinds"]["coding"]["count"], 3, "only your own commits")
        self.assertEqual(out["kinds"]["searches"]["count"], self.run_explore("curiosity")["searches"], "the searches Curiosity counts")
        self.assertEqual(out["steps"]["weekday"][2], 9000, "12 March 2025 was a Wednesday")
        # Each year's own day-by-hour grid adds up to that year's hours, and to the whole grid.
        self.assertEqual(sum(map(sum, m["grids"]["2025"])), sum(m["years"]["2025"]))
        self.assertEqual(sum(sum(map(sum, g)) for g in m["grids"].values()), 42)
        self.assertEqual(out["steps"]["goal"], 10000)

    def test_firsts(self):
        out = self.run_explore("firsts")
        kinds = {(i["kind"], i["what"]) for i in out["items"]}
        self.assertTrue({("country", "United States"), ("country", "Japan"), ("project", "engine"), ("place", "Princeton")} <= kinds)
        self.assertIn(("place", "Shinjuku"), kinds, "a place counts once you've been there on three days")
        self.assertEqual([i["ts"][:10] for i in out["items"]], sorted(i["ts"][:10] for i in out["items"]))

    def test_made(self):
        out = self.run_explore("made")
        self.assertEqual(out["streak"], {"days": 3, "start": "2025-03-10", "end": "2025-03-12"})
        self.assertEqual(out["totals"]["2025"]["code"], 3)
        self.assertEqual(out["days"]["2025-03-12"]["writing"], 1)
        self.assertEqual(out["days"]["2025-05-01"]["posts"], 1, "a retweet isn't a post you made")
        day = next(y for y in self.run_explore("on-this-day", "05-01")["years"] if y["year"] == 2025)
        self.assertEqual([m["title"] for m in day["made"]], ["Shipped the engine"])

    def test_summary_and_thumbs(self):
        s = self.run_explore("summary")
        self.assertEqual(s["places"]["trips"], 1)
        self.assertEqual(s["people"]["top"][0], "Grace Hopper")
        people = self.run_explore("people")["people"]
        self.assertEqual([p["messages"] for p in people], sorted((p["messages"] for p in people), reverse=True), "most messages first")
        rowid = s["on_this_day"]["cover"] or self.run_explore("places")["points"][0]["rowid"]
        t = self.run_explore("thumbs", str(rowid))
        self.assertTrue(t[str(rowid)].startswith("data:image/jpeg;base64,"))

    def test_a_conversation_around_a_message(self):
        """Both sides of the day's exchange, a little either side, and earlier or later on request."""
        mid = self.run_explore("person", "gracehopper")["busiest_days"]
        day = next(d for d in mid if d["date"] == "2025-03-12")
        t = self.run_explore("thread", str(day["rowid"]))
        self.assertEqual((t["name"], t["app"], t["group"]), ("Grace H", "Messages", False))
        texts = [(m["me"], m["text"]) for m in t["messages"]]
        self.assertIn((False, "hey! day 2"), texts)
        self.assertIn((True, "hi Grace"), texts)
        self.assertEqual([m["ts"][:10] for m in t["messages"]], sorted(m["ts"][:10] for m in t["messages"]), "oldest first")
        self.assertIn("2024-03-14", {m["ts"][:10] for m in t["messages"]}, "the messages just before that day, for context")
        self.assertNotIn("Dinner club", json.dumps(t), "only this conversation")
        first = t["messages"][0]
        earlier = self.run_explore("thread", str(day["rowid"]), "before", first["at"], str(first["rowid"]))
        self.assertTrue(all(m["at"] < first["at"] for m in earlier["messages"]))
        self.assertIn("error", self.run_explore("thread", str(self.run_explore("places")["points"][0]["rowid"])), "a photo isn't a conversation")

    def test_the_page_explore_has_for_a_conversation(self):
        """A one-on-one opens its person's page in Your People, by the name Your People shows them under ("Grace H" in
        Messages is Grace Hopper's); a group chat its page in Group Chats; a server channel only your side is kept of,
        neither. Asked for again (earlier or later), it isn't worked out again."""
        day = next(d for d in self.run_explore("person", "gracehopper")["busiest_days"] if d["date"] == "2025-03-12")
        t = self.run_explore("thread", str(day["rowid"]))
        self.assertEqual(t["explore"], {"page": "person", "key": "graceh", "name": "Grace H"})
        merged = self.run_explore("person", "graceh")
        self.assertEqual((merged["key"], merged["name"]), ("gracehopper", "Grace Hopper"), "one person, by either name")
        self.assertEqual(merged["months"], self.run_explore("person", "gracehopper")["months"])
        for g in self.run_explore("groups")["groups"]:
            self.assertEqual(self.run_explore("thread", str(g["first"]["rowid"]))["explore"], {"page": "group", "key": g["key"], "name": g["name"]})
        earlier = self.run_explore("thread", str(day["rowid"]), "before", t["messages"][0]["at"], str(t["messages"][0]["rowid"]))
        self.assertNotIn("explore", earlier)
        with closing(sqlite3.connect(self.corpus / "corpus.db")) as con:
            channel, dm = (con.execute("select rowid from records where thread = ? limit 1", (th,)).fetchone()[0] for th in ("chan1", "dm1"))
        self.assertIsNone(self.run_explore("thread", str(channel))["explore"], "not a group you can see the others in")
        # A handle alone, and no one in your Contacts by it: Discord's lin, kept as Your People keeps them.
        self.assertEqual(self.run_explore("thread", str(dm))["explore"], {"page": "person", "key": "discord:lin", "name": "lin"})
        self.assertIn("discord:lin", [p["key"] for p in self.run_explore("people")["people"]], "a page that's there")

    def test_what_an_answer_shows(self):
        """A few messages around one, an exchange from one message to another, and photos with where and when."""
        day = next(d for d in self.run_explore("person", "gracehopper")["busiest_days"] if d["date"] == "2025-03-12")
        t = self.run_explore("thread", str(day["rowid"]))
        at = next(i for i, m in enumerate(t["messages"]) if m["rowid"] == day["rowid"])
        one = self.run_explore("embed", "chat", str(day["rowid"]))
        self.assertEqual((one["kind"], one["name"], one["app"], one["group"]), ("chat", "Grace H", "Messages", False))
        self.assertEqual([m["rowid"] for m in one["messages"]], [m["rowid"] for m in t["messages"][max(0, at - 2):at + 4]],
                         "two before it and three after, in order")
        a, b = t["messages"][1]["rowid"], t["messages"][4]["rowid"]
        span = self.run_explore("embed", "chat", f"{b}-{a}")
        self.assertEqual([m["rowid"] for m in span["messages"]], [m["rowid"] for m in t["messages"][1:5]], "either way round")
        self.assertIn("error", self.run_explore("embed", "chat", "999999"))
        photo = self.run_explore("places")["points"][0]["rowid"]
        self.assertIn("error", self.run_explore("embed", "chat", str(photo)), "a photo isn't a conversation")
        convo = self.run_explore("groups")["groups"][0]["first"]["rowid"]
        self.assertIn("different conversations", self.run_explore("embed", "chat", f"{day['rowid']}-{convo}")["error"])
        ph = self.run_explore("embed", "photos", f"{photo},{day['rowid']},{photo}")
        self.assertEqual([p["rowid"] for p in ph["photos"]], [photo], "only photos, once each")
        self.assertTrue(ph["photos"][0]["thumb"].startswith("data:image/jpeg;base64,"))
        self.assertIn("error", self.run_explore("embed", "photos", str(day["rowid"])))

    def test_progress_while_building(self):
        """An artifact being built says how far it has got, all its steps together, on stderr, for the loading screen."""
        env = {**self.env, "UMP_EXPLORE_CACHE": str(Path(self.tmp.name) / "fresh-cache")}
        p = subprocess.run([sys.executable, str(EXPLORE), "firsts"], capture_output=True, text=True, env=env, timeout=120)
        lines = [json.loads(line[10:]) for line in p.stderr.splitlines() if line.startswith("@progress ")]
        self.assertTrue(all(set(x) == {"part"} and 0 <= x["part"] <= 1 for x in lines), "how far, and nothing about how it's made")
        parts = [x["part"] for x in lines]
        self.assertEqual(parts, sorted(parts), "it only moves on, even with people built inside")
        self.assertEqual(parts[0], 0)
        self.assertTrue(any(0 < x < 1 / 4 for x in parts), "people, built inside, moves it through the first of its four steps")
        self.assertGreaterEqual(parts[-1], 3 / 4)

    def test_group_chats_from_any_app(self):
        """Groups come from how a conversation looks, not which app it's in: one Messages marks as a group, and one in an
        app this code has never heard of with two others in it. A channel an export keeps only your side of isn't one."""
        out = self.run_explore("groups")
        by = {g["name"]: g for g in out["groups"]}
        self.assertEqual(set(by), {"Dinner club", "Katherine, Dorothy"}, "named by its members when nobody named it; not #general, not Airbnb")
        self.assertEqual(by["Katherine, Dorothy"]["app"], "Signal")
        self.assertFalse(by["Katherine, Dorothy"]["named"])
        club = by["Dinner club"]
        self.assertEqual([w["word"] for w in club["words"]], ["croissant"], "its own word; not the lines the app wrote itself")
        self.assertEqual(club["emoji"], [{"emoji": "🥐", "count": 8}])
        self.assertEqual({m["name"] for m in club["members"]}, {"Alan Turing", "Grace H", "You"})
        self.assertEqual(club["mine"], 8)
        self.assertEqual(club["liveliest"][0], club["busiest"], "its liveliest days, the busiest first")
        self.assertEqual([d["messages"] for d in club["liveliest"]], sorted((d["messages"] for d in club["liveliest"]), reverse=True))
        sig = by["Katherine, Dorothy"]
        self.assertEqual(sig["messages"], 35, "the three whose writer wasn't kept count toward the chat")
        self.assertEqual({m["name"] for m in sig["members"]}, {"Katherine Johnson", "Dorothy Vaughan"}, "but aren't a person in it")
        sup = {x["title"]: x["name"] for x in by["Katherine, Dorothy"]["superlatives"]}
        self.assertEqual(sup["Night owl"], "Dorothy Vaughan")
        # A group's conversation opens like any other, from any app.
        convo = self.run_explore("thread", str(by["Katherine, Dorothy"]["first"]["rowid"]))
        self.assertEqual((convo["app"], convo["group"]), ("Signal", True))

    def test_journeys_and_flights(self):
        """Moves between places you were, from where photos were taken; flights where nothing on the ground is that
        fast. A picture saved from Messages, and one nothing could have reached in time, aren't where you were."""
        out = self.run_explore("journeys")
        legs = [(leg["from"]["place"], leg["to"]["place"], leg["flew"]) for leg in out["legs"]]
        self.assertEqual(legs, [("Shinjuku", "Princeton", True), ("Princeton", "Shinjuku", True)], "newest first; no Sydney")
        self.assertEqual(out["flights"], 2)
        self.assertTrue(21000 < out["km"] < 22500, out["km"])
        self.assertEqual([c["country"] for c in out["countries"]], ["United States", "Japan"])
        # Each country and place has a few of its photos for its hover card, and only those.
        japan = out["countries"][1]
        self.assertEqual(len(japan["sample"]), 3)
        self.assertEqual(japan["sample"][0], japan["rowid"])
        self.assertNotIn("ids", japan)
        self.assertTrue(all(c["sample"] and c["sample"][0] == c["rowid"] for c in out["cities"]))
        self.assertTrue(all("ids" not in c for y in out["by_year"].values() for c in y["order"] + y["cities"]))
        self.assertNotIn("Australia", json.dumps(self.run_explore("places")), "places and trips leave them out too")
        self.assertNotIn("Australia", json.dumps(self.run_explore("firsts")))

    def test_an_ocean_away_is_a_flight_however_long_after(self):
        """The next photo months later, over an ocean: flown. A few hundred kilometers later on: not known to be."""
        with tempfile.TemporaryDirectory() as tmp:
            corpus = Path(make_fixtures.explore_corpus(Path(tmp).resolve() / "corpus"))
            with closing(sqlite3.connect(corpus / "corpus.db")) as con:
                cols = [c[1] for c in con.execute("pragma table_info(records)") if c[1] != "rowid"]
                row = dict(zip(cols, con.execute(f"select {','.join(cols)} from records where source = 'photos' and text like '%Shinjuku%'").fetchone()))
                for i, (ts, text, lat, lon) in enumerate((("2025-11-10T12:00:00Z", "Cape Town, South Africa", -33.92, 18.42), ("2025-11-11T12:00:00Z", "Cape Town, South Africa", -33.92, 18.42),
                                                          ("2025-12-10T12:00:00Z", "George, South Africa", -33.96, 22.46), ("2025-12-11T12:00:00Z", "George, South Africa", -33.96, 22.46))):
                    new = {**row, "ts": ts, "text": f"Photo\nPlace: {text}", "meta": json.dumps({"lat": lat, "lon": lon})}
                    new.update({k: f"new-{i}" for k in ("id", "uid", "native_id") if k in new})
                    con.execute(f"insert into records ({','.join(new)}) values ({','.join('?' * len(new))})", list(new.values()))
                con.commit()
            env = {**self.env, "CORPUS_DIR": str(corpus), "UMP_EXPLORE_CACHE": str(Path(tmp) / "cache")}
            p = subprocess.run([sys.executable, str(EXPLORE), "journeys"], capture_output=True, text=True, env=env, timeout=120)
            self.assertEqual(p.returncode, 0, p.stderr[-2000:])
            legs = [(leg["from"]["place"], leg["to"]["place"], leg["flew"]) for leg in json.loads(p.stdout)["legs"]]
            self.assertIn(("Cape Town", "George", False), legs)
            self.assertIn(("Princeton", "Cape Town", True), legs)

    def test_your_year(self):
        """A year as a story, from the other artifacts and that year's records."""
        out = self.run_explore("year", "2025")
        self.assertEqual(out["years"], ["2025", "2024"], "years with twenty or more things you did")
        self.assertEqual((out["people"]["count"], out["people"]["new"]), (2, 1), "Grace and lin; lin was new")
        self.assertEqual(out["trip_count"], 1)
        self.assertEqual((out["travel"]["flights"], out["travel"]["countries"]), (2, ["Japan", "United States"]))
        self.assertEqual(out["steps"]["total"], 13000)
        self.assertEqual(out["steps"]["best"], {"date": "2025-03-12", "steps": 9000})
        self.assertEqual(out["made"]["streak"]["days"], 3)
        self.assertEqual(out["busiest"]["date"], "2025-03-12")
        self.assertEqual(self.run_explore("year")["year"], "2025", "the latest year with data, by default")

    def test_your_year_widgets(self):
        """What Your Year's widgets draw: each number by month, steps and messages by day, the year's people with the new
        ones marked, every trip on the year's line, and the hours you messaged."""
        out = self.run_explore("year", "2025")
        self.assertTrue(all(len(ms) == 12 for ms in out["months"].values()))
        ms = out["messages"]["months"]
        self.assertEqual((sum(m for m, _ in ms), sum(t for _, t in ms)), (out["messages"]["sent"], out["messages"]["received"]))
        self.assertEqual(sum(out["days"]["steps"].values()), 13000)
        self.assertEqual(out["days"]["steps"]["2025-03-12"], 9000)
        self.assertEqual(len(out["days"]["made"]), out["made"]["days"])
        circle = {c["name"]: c["new"] for c in out["people"]["circle"]}
        self.assertEqual(circle, {"Grace Hopper": False, "lin": True}, "lin was new this year")
        self.assertEqual(sum(out["people"]["new_months"]), out["people"]["new"])
        self.assertEqual(len(out["timeline"]), out["trip_count"])
        rh = out["rhythm"]
        self.assertEqual(len(rh["hours"]), 24)
        self.assertEqual(rh["hours"].index(max(rh["hours"])), rh["peak_hour"], "the clock's longest bar is the busiest hour")

    def test_your_years_best_photos(self):
        """What Your Year's tile shows: real photos, those kept closest first, on different days across the months; never
        a screenshot, a paper or a video, nor one this Mac has no picture of."""
        import importlib.util
        from datetime import datetime, timezone
        spec = importlib.util.spec_from_file_location("explore_shots", EXPLORE)
        explore = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(explore)
        at = lambda mo, d, h=12: datetime(2025, mo, d, h, tzinfo=timezone.utc)  # noqa: E731
        shot = lambda rowid, when, text="Photo", **m: explore.shot_of(rowid, when, text, {"type": "photo", "lat": 1.0, **m})  # noqa: E731
        for text, m in (("Photo (Screenshot)", {}), ("Photo", {"screenshot": True}), ("Photo (Receipts)", {}), ("Video", {"type": "video"}),
                        ("Photo\nScenes: Document, Table", {})):
            self.assertIsNone(shot(1, at(1, 1), text, **m), text)
        plain, saved = shot(1, at(1, 1)), shot(2, at(1, 1), lat=None)
        self.assertGreater(plain["score"], saved["score"], "one you took over one saved from somewhere")
        for better in (shot(3, at(1, 1), favorite=True), shot(3, at(1, 1), "Photo\nPeople: Grace"), shot(3, at(1, 1), "Photo\nScenes: Outdoor, Beach")):
            self.assertGreater(better["score"], plain["score"])

        class Con:  # the records asked for: number 13 has no picture on this Mac
            def execute(self, _, args):
                files = [] if args[0] == 13 else [str(self.png)]
                return type("Rows", (), {"fetchone": lambda _s: ("imports", "x", json.dumps({"files": files}))})()
        con = Con()
        con.png = next((self.corpus / "files").glob("*.png"))
        shots = [shot(10, at(3, 4), favorite=True), shot(11, at(3, 4, 13), favorite=True), shot(12, at(3, 20)), shot(13, at(3, 25), favorite=True),
                 *(shot(100 + d, at(6, d)) for d in range(1, 21))]
        got = {mo: [s["rowid"] for s in ss] for mo, ss in explore.year_shots(con, shots).items()}
        self.assertEqual(got[3], [10, 12], "the favorite, then another day: not its twin, nor the one with no picture here")
        self.assertEqual((len(got[6]), sorted(got)), (explore.SHOTS_A_MONTH, [3, 6]))
        self.assertEqual(explore.year_shots(con, []), {}, "a year without photos")

    def test_your_years_photos_in_order(self):
        out = self.run_explore("year", "2025")["photos"]
        self.assertTrue(out["best"], "this library has photos")
        con = sqlite3.connect(self.corpus / "corpus.db")
        self.addCleanup(con.close)
        ts = [con.execute("select ts from records where rowid = ?", (r,)).fetchone()[0] for r in out["best"]]
        self.assertEqual(ts, sorted(ts), "as the year went")
        self.assertTrue({m["rowid"] for m in out["months"]} <= set(out["best"]), "a month's photo is its best")

    def test_no_corpus(self):
        env = {**self.env, "CORPUS_DIR": str(Path(self.tmp.name) / "nowhere")}
        p = subprocess.run([sys.executable, str(EXPLORE), "summary"], capture_output=True, text=True, env=env, timeout=60)
        self.assertIn("error", json.loads(p.stdout))


if __name__ == "__main__":
    unittest.main()


class VideosAndFaces(unittest.TestCase):
    """Videos (which they are, how long, the file to play when it's on this Mac, the id to open one in Photos) and a
    picture of each person (faces.py), on make_fixtures.videos_faces_corpus."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.library = root / "home" / "Pictures" / "Test.photoslibrary"
        cls.corpus = Path(make_fixtures.videos_faces_corpus(root / "corpus", cls.library))
        cls.card = make_fixtures.png(300, 200, (214, 120, 60))
        make_fixtures.contact_photos(root / "home", cards=[("Grace Hopper", ["Grace@Example.com"], cls.card)])
        cls.env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        cls.env.update(CORPUS_DIR=str(cls.corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"),
                       HOME=str(root / "home"), UMP_PHONE_REGION="US", UMP_PHOTOS_LIBRARY=str(cls.library), PYTHONDONTWRITEBYTECODE="1")
        with closing(sqlite3.connect(cls.corpus / "corpus.db")) as con:
            cls.rowid = {i: r for i, r in con.execute("select id, rowid from records")}
            cls.clip = con.execute("select rowid from records where source = 'imessage' and text = 'look at this'").fetchone()[0]

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    run_explore = Explore.run_explore

    def test_a_days_photos_say_which_are_videos(self):
        [y] = self.run_explore("on-this-day", "09-09")["years"]
        self.assertEqual((y["photos"]["count"], y["photos"]["videos"]), (4, 2))

    def test_thumbnails_say_which_are_videos_and_how_long(self):
        v, here, photo = (self.rowid[x] for x in (make_fixtures.VIDEO_IN_ICLOUD, make_fixtures.VIDEO_HERE, make_fixtures.PHOTO_ID))
        t = self.run_explore("thumbs", f"{v},{here},{photo}")
        self.assertTrue(all(t[str(r)].startswith("data:image/jpeg;base64,") for r in (v, here, photo)), "a video's picture is its preview")
        self.assertEqual(t["videos"], {str(v): 12, str(here): 75})

    def test_a_video_plays_only_when_its_file_is_here(self):
        away = self.run_explore("media", str(self.rowid[make_fixtures.VIDEO_IN_ICLOUD]))
        self.assertEqual((away["video"], away["seconds"], away["file"]), (True, 12, None), "only in iCloud: a Live Photo's moving part isn't it")
        self.assertEqual(away["photos_id"], f"{make_fixtures.VIDEO_IN_ICLOUD}/L0/001")
        here = self.run_explore("media", str(self.rowid[make_fixtures.VIDEO_HERE]))
        self.assertEqual((here["video"], here["seconds"]), (True, 75))
        self.assertEqual(Path(here["file"]), self.library / "originals" / "B" / f"{make_fixtures.VIDEO_HERE}.mov")
        photo = self.run_explore("media", str(self.rowid[make_fixtures.PHOTO_ID]))
        self.assertEqual((photo["video"], photo["live"], photo["file"], photo["photos_id"]), (False, False, None, f"{make_fixtures.PHOTO_ID}/L0/001"))
        live = self.run_explore("media", str(self.rowid[make_fixtures.LIVE_ID]))
        self.assertEqual((live["video"], live["live"], live["seconds"]), (False, True, None), "a Live Photo is a photo, its moving part to play")
        self.assertEqual(Path(live["file"]).name, f"{make_fixtures.LIVE_ID}_3.mov")
        self.assertFalse(away["live"], "a video is never a Live Photo")
        clip = self.run_explore("media", str(self.clip))
        self.assertEqual((clip["video"], Path(clip["file"]).name, clip["photos_id"]), (True, "clip.mov", None), "a video sent in Messages")
        self.assertIn("error", self.run_explore("media", "999999"))

    def test_each_persons_picture_is_their_card_else_their_face_in_photos(self):
        people = self.run_explore("people")["people"]
        self.assertFalse(any("handles" in p for p in people), "the numbers and emails a picture is found by stay here")
        faces = self.run_explore("faces", "gracehopper", "alanturing", "kaysmith", "Dorothy Vaughan", "Nobody Here")
        # Grace by the photo on her card (her email, written another way); Alan and Dorothy by their faces in Photos; Kay's
        # face is too small to make a picture of; nobody else has one.
        self.assertEqual(sorted(faces), ["Dorothy Vaughan", "alanturing", "gracehopper"])
        sizes = {}
        for k, url in faces.items():
            f = Path(self.tmp.name) / f"{k}.jpg"
            f.write_bytes(base64.b64decode(url.split(",", 1)[1]))
            said = subprocess.run(["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight", str(f)], capture_output=True, text=True).stdout
            sizes[k] = tuple(int(x) for x in re.findall(r"pixel(?:Width|Height): (\d+)", said))
        self.assertEqual(sizes["gracehopper"], (192, 192), "her card's photo, cut square and no larger than drawn")
        self.assertEqual(sizes["alanturing"], (192, 192), "2.4 face widths round his face, made smaller")
        self.assertEqual(sizes["Dorothy Vaughan"], (192, 192))
        self.assertEqual(self.run_explore("faces", "gracehopper", "alanturing", "kaysmith", "Dorothy Vaughan", "Nobody Here"), faces, "the same, from what's kept")


class ExploreMedia(unittest.TestCase):
    """Listening, Moving and Sleep, Curiosity and Watching, on make_fixtures.media_corpus."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.media_corpus(root / "corpus"))
        cls.env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        cls.env.update(CORPUS_DIR=str(cls.corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"),
                       PYTHONDONTWRITEBYTECODE="1")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    run_explore = Explore.run_explore

    def test_listening(self):
        out = self.run_explore("listening")
        # 30 + 40 + 5 on Spotify (the 12-second skip isn't a play), 3 from the Mac's Spotify, 2 from YouTube's artist channel;
        # Netflix playing on the Mac is watching.
        self.assertEqual(out["plays"], 80)
        self.assertEqual(out["from"], {"Spotify": 78, "YouTube": 2})
        self.assertEqual([a["name"] for a in out["top_artists"]], ["The Looms", "The Weavers", "Ada's Band"])
        self.assertEqual(out["top_artists"][1]["plays"], 32, "two plays on YouTube's Topic channel count for The Weavers")
        self.assertEqual([(e["artist"], e["start"]) for e in out["eras"]], [("The Weavers", "2025-Q1"), ("The Looms", "2025-Q3")])
        self.assertEqual(out["on_repeat"][0]["title"], "Spindle")
        self.assertEqual(out["on_repeat"][0]["date"], "2025-07-04")
        self.assertEqual(out["years"]["2025"]["new_artists"], 3)

    def test_watching(self):
        out = self.run_explore("watching")
        # 11 on YouTube (the artist channel's songs are in Listening), 2 Netflix episodes, and Netflix the Mac was playing.
        self.assertEqual(out["videos"], 14)
        self.assertEqual(out["from"], {"YouTube": 11, "Netflix": 3})
        self.assertEqual(out["top_channels"][0]["name"], "Engine Lab")
        self.assertIn("Our Planet", [c["name"] for c in out["top_channels"]], "episodes are their show")
        self.assertEqual([(r["title"], r["count"]) for r in out["rewatched"]], [("How engines work 0", 2)])
        self.assertEqual((out["binges"][0]["date"], out["binges"][0]["count"]), ("2025-10-10", 5))

    def test_curiosity(self):
        out = self.run_explore("curiosity")
        # 6 + 6 + 8, with Safari's "tokyo ramen" a minute after Google's counted once and the Gmail search left out.
        self.assertEqual(out["searches"], 20)
        self.assertEqual(out["top"][0], {**out["top"][0], "q": "weather", "count": 8})
        self.assertEqual([t["word"] for t in out["years"]["2024"]["topics"]][:1], ["sourdough starter"])
        self.assertNotIn("sourdough", [t["word"] for t in out["years"]["2024"]["topics"]], "not the word again once its phrase is in")
        self.assertEqual([t["word"] for t in out["years"]["2025"]["topics"]][:1], ["tokyo"])
        self.assertEqual([q["q"] for q in out["years"]["2024"]["questions"]], ["how to make sourdough starter", "why is my sourdough starter flat"])
        trip = out["before_trips"][0]
        self.assertEqual((trip["places"], trip["count"]), (["Shinjuku"], 6), "six different searches for Tokyo, which the trip's photos name; not the one in Gmail")
        self.assertIn("is the tokyo jr pass worth it", [q["q"] for q in trip["searches"]])

    def test_movement(self):
        out = self.run_explore("movement")
        self.assertEqual(out["days"], 20)
        self.assertEqual(out["best"]["date"], "2025-03-22")
        self.assertEqual((out["goal_days"], out["streak"]["days"], out["streak"]["start"]), (3, 3, "2025-03-20"))
        self.assertEqual(out["trips"]["days"], 3, "the three days in Tokyo were a trip")
        self.assertGreater(out["trips"]["avg"], 2 * out["trips"]["home_avg"])
        s = out["sleep"]
        self.assertEqual(s["nights"], 15, "a nap isn't a night")
        self.assertEqual(s["years"]["2025"]["bedtime"], 23.5)
        self.assertEqual(max(s["weekday"]), 470, "the late nights are longer")
        # Every day for the calendar, and every night for the sleep chart (the night after midnight counts from the evening before).
        self.assertEqual(len(out["daily"]), 20)
        self.assertEqual(out["daily"]["2025-03-22"][0], out["best"]["steps"])
        self.assertEqual(out["daily"]["2025-03-22"][2], out["best"]["rowid"])
        self.assertEqual(len(s["each"]), 15)
        self.assertEqual(s["each"][0], [*s["each"][0][:1], 23.5, 7.0, 420, s["each"][0][4], False])
        self.assertEqual(s["each"][0][0], "2025-03-03")
        late = [n for n in s["each"] if n[1] > 24]
        self.assertEqual((late[0][0], late[0][1], late[0][3]), ("2025-03-07", 25.0, 470), "1 am on the 8th is the night of the 7th")

    def test_health_from_its_own_export_is_the_same_pages(self):
        """The Health app's export (health_export) in place of an iPhone backup's Health: the same days and nights."""
        with tempfile.TemporaryDirectory() as t:
            corpus = Path(t).resolve() / "corpus"
            shutil.copytree(self.corpus, corpus)
            con = sqlite3.connect(corpus / "corpus.db")
            moved = con.execute("update records set source = 'health_export' where source = 'health'").rowcount
            con.commit()
            con.close()
            self.assertGreater(moved, 30)
            for op in (["movement"], ["rhythms"], ["year", "2025"]):
                p = subprocess.run([sys.executable, str(EXPLORE), *op], capture_output=True, text=True, timeout=120,
                                   env={**self.env, "CORPUS_DIR": str(corpus), "UMP_EXPLORE_CACHE": str(Path(t) / "cache")})
                self.assertEqual(p.returncode, 0, p.stderr[-2000:])
                self.assertEqual(json.loads(p.stdout), self.run_explore(*op), op)

    def test_your_year_counts_what_the_pages_count(self):
        """Your Year's numbers are the other pages' numbers for that year: songs past a skip, every video service but
        not the artist channels' songs, each search once; and Your Rhythms counts videos as Watching does."""
        out = self.run_explore("year", "2025")
        listening, watching, curiosity = (self.run_explore(op) for op in ("listening", "watching", "curiosity"))
        self.assertEqual(out["counts"]["songs played"], listening["years"]["2025"]["plays"])
        self.assertEqual(out["counts"]["songs played"], 80)
        self.assertEqual(out["counts"]["videos watched"], watching["years"]["2025"]["count"])
        self.assertEqual(out["counts"]["videos watched"], 14)
        self.assertEqual(out["counts"]["searches"], curiosity["years"]["2025"]["count"])
        rh = self.run_explore("rhythms")["kinds"]["watching"]
        self.assertEqual((rh["label"], rh["count"]), ("Videos you watched", watching["videos"]))

    def test_a_years_panels_have_that_years_numbers(self):
        """What a year picker shows below it, for each page: by hour, songs on repeat, long nights, watched again,
        searched again, every question once, biggest days and streaks."""
        ls = self.run_explore("listening")["years"]["2025"]
        self.assertEqual(sum(ls["by_hour"]), 80)
        self.assertEqual(ls["on_repeat"][0]["title"], "Spindle")
        w = self.run_explore("watching")
        self.assertEqual(sum(w["years"]["2025"]["by_hour"]), 14)
        self.assertEqual(w["years"]["2025"]["binges"][0]["date"], "2025-10-10")
        self.assertEqual([r["title"] for r in w["years"]["2025"]["rewatched"]], ["How engines work 0"])
        c = self.run_explore("curiosity")
        self.assertEqual(sum(len(v["questions"]) for v in c["years"].values()), c["questions"], "each question once, in the year first asked")
        self.assertEqual(c["years"]["2025"]["top"][0]["q"], "weather")
        self.assertEqual(sum(c["years"]["2024"]["by_hour"]), c["years"]["2024"]["count"])
        mv = self.run_explore("movement")["years"]["2025"]
        self.assertEqual((mv["goal_days"], mv["streak"]["days"], mv["top_days"][0]["date"]), (3, 3, "2025-03-22"))
        self.assertEqual(self.run_explore("movement")["sleep"]["years"]["2025"]["longest"]["minutes"], 470)

    def test_an_artist_opens_their_latest_play(self):
        out = self.run_explore("listening")
        looms = next(a for a in out["top_artists"] if a["name"] == "The Looms")
        self.assertEqual(looms["last"][:10], "2025-07-30")
        latest = self.run_explore("records", str(looms["rowid"]))[0]
        self.assertEqual(latest["ts"][:10], "2025-07-30", "the latest play, not the first")

    def test_listening_step_by_step(self):
        """The song of each step and the top artists' plays in each, the step sized to how long the plays run: months
        for February to September, weeks for a year's few months; and a year's weekdays."""
        out = self.run_explore("listening")
        tl = out["timeline"]
        self.assertEqual((tl["unit"], tl["keys"][0], tl["keys"][-1], len(tl["keys"])), ("month", "2025-02", "2025-09", 8), "every month, the quiet ones too")
        self.assertEqual(tl["plays"], [30, 0, 0, 0, 0, 45, 3, 2])
        self.assertEqual([(t or {}).get("title") for t in tl["top"]][4:], [None, "Spindle", "Loom Song", "Warp (Official Audio)"])
        self.assertEqual([a["name"] for a in tl["artists"]], ["The Looms", "The Weavers", "Ada's Band"])
        self.assertEqual(sum(tl["artists"][0]["values"]), 45)
        july = self.run_explore("records", str(tl["top"][5]["rowid"]))[0]
        self.assertEqual((july["title"], july["ts"][:7]), ("Spindle", "2025-07"), "a month's song opens its latest play that month")
        y = out["years"]["2025"]
        self.assertEqual(sum(y["weekday"]), 80)
        self.assertEqual(y["timeline"]["keys"], tl["keys"])

    def test_watching_evenings(self):
        """Every evening (one past midnight counts for the evening before), a long night's videos in order, the
        services by month, and how many different things a show or channel had."""
        out = self.run_explore("watching")
        self.assertEqual(out["nights"]["2025-10-10"][0], 5, "four before midnight and one after")
        self.assertNotIn("2025-10-11", out["nights"])
        self.assertEqual(sum(n for n, _, _ in out["nights"].values()), out["videos"])
        long = out["binges"][0]
        self.assertEqual([v["title"] for v in long["videos"]], [f"Gears, part {i}" for i in range(5)])
        self.assertEqual(long["videos"][-1]["ts"][:16], "2025-10-11T00:30")
        self.assertEqual(out["service_months"]["Netflix"], {"2025-08": 1, "2025-11": 2})
        by = {c["name"]: c for c in out["top_channels"]}
        self.assertEqual((by["Our Planet"]["titles"], by["Engine Lab"]["titles"]), (2, 10))
        self.assertEqual(out["years"]["2025"]["top_channels"][0]["service"], "YouTube")


class WatchingBookmarks(unittest.TestCase):
    """The iPhone's Netflix keeps where you stopped in each title, once in each app version's cache, and often names an
    episode without its show (all made up)."""

    def test_a_bookmark_counts_once_and_an_episode_alone_is_no_show(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t).resolve()
            norm = root / "corpus" / "normalized"
            norm.mkdir(parents=True)
            rows = []
            for i, (title, kind, ts) in enumerate([("Episode 5", "Episode", "2025-03-01T21:00:00Z"), ("Episode 5", "Episode", "2025-03-01T21:00:00Z"),
                                                   ("Episode 5", "Episode", "2025-03-01T21:00:00Z"), ("Episode 5", "Episode", "2025-03-08T21:00:00Z"),
                                                   ("The Long Film", "Movie", "2025-03-02T20:00:00Z"), ("The Long Film", "Movie", "2025-03-02T20:00:00Z")]):
                rows.append({"id": f"nf-{i}", "source": "phone_netflix", "kind": "media", "author": "me", "is_me": True, "ts": ts, "title": title,
                             "meta": {"artifact": "Netflix - Playback Bookmarks", "fields": {"Title": title, "Entity Type (as stored)": kind, "App Version (from file name)": f"18.{i}"}}})
            (norm / "phone_netflix.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
            env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
            env.update(CORPUS_DIR=str(root / "corpus"), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"), PYTHONDONTWRITEBYTECODE="1")
            subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
            p = subprocess.run([sys.executable, str(EXPLORE), "watching"], capture_output=True, text=True, env=env, timeout=120)
            self.assertEqual(p.returncode, 0, p.stderr[-2000:])
            out = json.loads(p.stdout)
            self.assertEqual(out["videos"], 3, "one each: the episode twice a week apart, the film once")
            self.assertEqual([c["name"] for c in out["top_channels"]], ["The Long Film"], "an episode with no show named isn't a show")
            self.assertEqual(out["rewatched"], [], "\"Episode 5\" a week later may be another show's")


class WatchingInTheBrowser(unittest.TestCase):
    """YouTube watch pages in browsing history are videos too, once each however often the page was loaded, and once
    when Google's own YouTube history has the same watch (all made up)."""

    def watching(self, rows):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t).resolve()
            norm = root / "corpus" / "normalized"
            norm.mkdir(parents=True)
            by = {}
            for i, r in enumerate(rows):
                by.setdefault(r["source"], []).append({"id": f"{r['source']}-{i}", "author": "me", "is_me": True, **r})
            for source, rs in by.items():
                (norm / f"{source}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rs))
            env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
            env.update(CORPUS_DIR=str(root / "corpus"), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"), PYTHONDONTWRITEBYTECODE="1")
            subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
            p = subprocess.run([sys.executable, str(EXPLORE), "watching"], capture_output=True, text=True, env=env, timeout=120)
            self.assertEqual(p.returncode, 0, p.stderr[-2000:])
            with closing(sqlite3.connect(root / "corpus" / "corpus.db")) as con:
                records = {rowid: (title, ts) for rowid, title, ts in con.execute("select rowid, title, ts from records")}
            return json.loads(p.stdout), records

    def test_watch_pages_count_once_each(self):
        def visit(ts, url, title, source="browser_history"):
            if source == "phone_safarihistory":  # the iPhone's keeps the page's address among its fields
                return {"source": source, "kind": "visit", "ts": ts, "title": title, "meta": {"fields": {"URL": url, "Title": title}}}
            return {"source": source, "kind": "visit", "ts": ts, "title": title, "url": url, "text": f"{title}\n{url}"}

        def google(ts, title, channel=None, url=None):
            return {"source": "google_activity", "kind": "media", "ts": ts, "title": f"Watched {title}", "url": url,
                    "text": "\n".join(x for x in (title, channel) if x), "meta": {"product": "YouTube"}}
        yt = "https://www.youtube.com/watch?v="
        browsing = [
            # A scarf video: loaded, reloaded, opened again at a moment in it, and the same visit synced from Chrome; two days later, again.
            visit("2025-04-01T20:00:00Z", yt + "knitScarf01", "Knitting a Scarf - YouTube"),
            visit("2025-04-01T20:00:05Z", yt + "knitScarf01", "Knitting a Scarf - YouTube", "chrome_synced"),
            visit("2025-04-01T20:03:00Z", yt + "knitScarf01", "Knitting a Scarf - YouTube"),
            visit("2025-04-01T20:25:00Z", yt + "knitScarf01&t=95s", "Knitting a Scarf - YouTube"),
            visit("2025-04-03T20:00:00Z", yt + "knitScarf01", "Knitting a Scarf - YouTube"),
            # A short link with notifications waiting, a short on the phone's site, and the iPhone's Safari.
            visit("2025-04-01T21:00:00Z", "https://youtu.be/tinyKitch02", "(2) Tiny Kitchen Tour - YouTube"),
            visit("2025-04-02T09:00:00Z", "https://m.youtube.com/shorts/paperBoat03", "Paper Boat #shorts - YouTube"),
            visit("2025-04-07T08:00:00Z", "https://m.youtube.com/watch?v=clayPots009", "Clay Pots - YouTube", "phone_safarihistory"),
            # Saved before the page had its title: named from another visit to it, or left out when none was.
            visit("2025-04-05T10:00:00Z", "https://youtu.be/tinyKitch02", "YouTube"),
            visit("2025-04-02T10:00:00Z", yt + "noTitle0004", "YouTube"),
            # Not a video: YouTube's home page, a channel, a search, and YouTube Music (songs).
            visit("2025-04-02T11:00:00Z", "https://www.youtube.com/", "YouTube"),
            visit("2025-04-02T11:01:00Z", "https://www.youtube.com/@MadeUpChannel", "Made Up Channel - YouTube"),
            visit("2025-04-02T11:02:00Z", "https://www.youtube.com/results?search_query=scarf", "scarf - YouTube"),
            visit("2025-04-02T11:03:00Z", "https://music.youtube.com/watch?v=loomSong005", "Loom Song - YouTube Music"),
            # Watches Google's history has too: by the video, by its title; and a song of an artist's channel.
            visit("2025-04-04T18:04:00Z", yt + "gearRatio06", "Gear Ratios Explained - YouTube"),
            visit("2025-04-06T12:05:00Z", yt + "breadHome08", "Bread at Home - YouTube"),
            visit("2025-04-08T12:00:00Z", yt + "loomSong010", "Loom Song - YouTube"),
            # The gear video again days later, which only the browser saw: its channel is Google's.
            visit("2025-04-09T18:00:00Z", yt + "gearRatio06", "Gear Ratios Explained - YouTube"),
        ]
        out, records = self.watching(browsing + [
            google("2025-04-04T18:00:00Z", "Gear Ratios Explained", "Engine Lab", yt + "gearRatio06"),
            google("2025-04-06T12:00:00Z", "Bread at Home"),
            google("2025-03-01T08:00:00Z", "Loom Song", "The Looms - Topic", yt + "loomSong010"),
        ])
        # Google's two, and from the browser: the scarf twice, the kitchen twice, the boat, the pots, and the gears again.
        self.assertEqual((out["videos"], out["from"]), (9, {"YouTube": 9}))
        self.assertEqual(sorted((r["title"], r["count"]) for r in out["rewatched"]),
                         [("Gear Ratios Explained", 2), ("Knitting a Scarf", 2), ("Tiny Kitchen Tour", 2)])
        self.assertEqual([(c["name"], c["count"]) for c in out["top_channels"]], [("Engine Lab", 2)])
        night = out["nights"]["2025-04-01"]
        self.assertEqual(night[0], 2, "the scarf and the kitchen, that evening")
        self.assertEqual(records[night[1]], ("Knitting a Scarf - YouTube", "2025-04-01T20:00:00Z"), "it opens the first visit")
        self.assertTrue(out["youtube_history"])
        # Browsing alone: every watch page is a video (the gears twice, the bread, the song), none with a channel, and
        # the page says Google's history would add more.
        alone, _ = self.watching(browsing)
        self.assertEqual((alone["videos"], alone["channels"], alone["top_channels"]), (10, 0, []))
        self.assertIn("Gear Ratios Explained", [r["title"] for r in alone["rewatched"]])
        self.assertFalse(alone["youtube_history"])


class ExploreMaking(unittest.TestCase):
    """Curiosity and What You Made, on make_fixtures.making_corpus."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.making_corpus(root / "corpus"))
        cls.env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        cls.env.update(CORPUS_DIR=str(cls.corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"),
                       PYTHONDONTWRITEBYTECODE="1")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    run_explore = Explore.run_explore

    def test_curiosity_words_holes_and_tidied_searches(self):
        out = self.run_explore("curiosity")
        y = out["years"]["2025"]
        # Chrome's "paper cranes - Google Search" a few seconds after Google's "paper cranes" is the one search.
        self.assertEqual((out["searches"], y["count"]), (70, 46))
        self.assertNotIn("paper cranes - Google Search", [e["q"] for t in y["topics"] for e in t["examples"]] + [q["q"] for q in y["top"]])
        self.assertIn(("Corner Bakery", 2), [(q["q"], q["count"]) for q in y["top"]], "a place looked up in Maps, by its name, the same each time")
        tokyo = next(t for t in y["topics"] if t["word"] == "tokyo")
        self.assertEqual(tokyo["months"], [0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0], "every Tokyo search in March")
        self.assertEqual(sum(tokyo["months"]), tokyo["count"])
        self.assertEqual(tokyo["examples"][0]["q"], "tokyo food markets", "the latest first")
        self.assertLessEqual(len(tokyo["examples"]), 6)
        self.assertEqual(len(y["holes"]), 1, "one evening down a rabbit hole; Tokyo's searches were days apart")
        hole = y["holes"][0]
        self.assertEqual((hole["word"], hole["count"]), ("sourdough starter", 5), "named for the phrase they all share")
        self.assertEqual([s["q"] for s in hole["searches"]][:2], ["sourdough starter", "sourdough starter feeding schedule"])
        self.assertEqual(out["years"]["2024"]["holes"], [])

    def test_made_projects_writing_and_ai(self):
        out = self.run_explore("made")
        projects = {p["name"]: p for p in out["projects"]}
        self.assertEqual(set(projects), {"engine", "loom"}, "the engine's second folder is the same project")
        self.assertEqual(projects["engine"]["commits"], 6, "each commit once, not once per folder")
        self.assertEqual(projects["engine"]["months"], {"2024-06": 2, "2024-11": 1, "2025-02": 3})
        self.assertEqual(out["projects"][0]["name"], "loom", "the latest worked on first")
        w = {p["title"]: p for p in out["writing"]}
        self.assertEqual((w["On weaving"]["words"], w["On weaving"]["from"]), (1200, "Notes"))
        self.assertEqual((w["Loom plans"]["from"], w["Engine notes.docx"]["from"]), ("Notion", "Documents"))
        self.assertEqual([p["ts"] for p in out["writing"]], sorted(p["ts"] for p in out["writing"]), "oldest first")
        self.assertEqual(out["ai"], {"2025": {"ChatGPT": 2, "Codex": 1}}, "each conversation once, by app")


class CoreMemories(unittest.TestCase):
    """Core Memories, on make_fixtures.core_corpus: the moments that stand out and the feeling each held, by rules."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.core_corpus(root / "corpus"))
        cls.env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        cls.env.update(CORPUS_DIR=str(cls.corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"),
                       PYTHONDONTWRITEBYTECODE="1")
        p = subprocess.run([sys.executable, str(EXPLORE), "core"], capture_output=True, text=True, env=cls.env, timeout=120)
        assert p.returncode == 0, p.stderr[-2000:]
        cls.out = json.loads(p.stdout)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def moment(self, start):
        return next(m for m in self.out["moments"] if m["start"] == start)

    def test_the_moments_and_their_feelings(self):
        got = [(m["start"], m["kind"], m["feeling"]) for m in self.out["moments"]]
        self.assertEqual(got, [("2025-11-01", "news", "sadness"), ("2025-10-04", "talk", "love"), ("2025-08-13", "news", "nerves"),
                               ("2025-06-21", "news", "joy"), ("2025-05-11", "day", "calm"), ("2025-04-06", "talk", "anger"),
                               ("2025-03-20", "trip", "joy"), ("2024-09-14", "day", "love"), ("2024-07-20", "talk", "sadness"),
                               ("2024-04-10", "first", "love")], "newest first; ordinary days aren't moments")
        starts = [m["start"] for m in self.out["moments"]]
        self.assertNotIn("2025-02-15", starts, "a group chat's congratulations are for someone else")
        self.assertNotIn("2025-02-20", starts, "and its argument could be about anyone")
        self.assertNotIn("2024-10-10", starts, "banter isn't an argument")
        self.assertEqual(self.out["counts"], {"joy": 2, "love": 3, "calm": 1, "nerves": 1, "sadness": 2, "anger": 1})
        self.assertEqual(self.out["years"], ["2025", "2024"])
        self.assertEqual((self.out["first"], self.out["last"]), ("2024-01-02", "2025-12-30"))

    def test_what_each_holds(self):
        news = self.moment("2025-06-21")
        self.assertEqual((news["title"], news["line"], news["why"][-1]), ("Good news", "“I got the job!!”", "8 texts"))
        self.assertIn("4 people sent congratulations", news["why"])
        self.assertEqual(news["texts"][0]["text"], "I got the job!!", "your news first, then what they said")
        self.assertEqual(news["texts"][0]["from"], "You")
        self.assertIn("CONGRATS!! so proud of you", [t["text"] for t in news["texts"][:5]])
        wedding = self.moment("2024-09-14")
        self.assertEqual((wedding["title"], wedding["photos_title"]), ("A Big Day", "A Big Day"))
        self.assertIn("A Memory in Photos", wedding["why"])
        self.assertEqual((wedding["favorites"], wedding["people"][0]["name"], wedding["people"][0]["photos"]), (10, "Katherine Johnson", 40))
        self.assertEqual(wedding["texts"][0]["text"], "thank you for coming!! ❤️", "the text with the feeling's own words first")
        self.assertIn("Wedding", wedding["scenes"])
        self.assertNotIn("People", wedding["scenes"])
        trip = self.moment("2025-03-20")
        self.assertEqual((trip["end"], trip["days"], trip["country"]), ("2025-03-22", 3, "Japan"))
        self.assertIsNotNone(trip["trip"], "it opens its trip")
        self.assertEqual(trip["texts"][0]["text"], "Japan is unreal. the shrine at dawn!!", "a text about where you were first")
        self.assertEqual(trip["people"][0]["name"], "Grace H", "Grace in its photos, by her name in Your People")
        page = next(t for t in json.loads(subprocess.run([sys.executable, str(EXPLORE), "places"], capture_output=True, text=True, env=self.env,
                                                         timeout=120).stdout)["trips"] if t["id"] == trip["trip"])
        self.assertEqual(trip["photos"], page["photos"], "as many photos as its trip says")
        self.assertEqual(self.moment("2025-08-13")["title"], "A big day")
        self.assertEqual(self.moment("2025-11-01")["line"], "3 people said goodbye")
        first = self.moment("2024-04-10")
        self.assertEqual((first["title"], first["texts"][0]["text"]), ("First text with Grace H", "hi! it's Grace from the robotics lab"))
        # What stands out, never how it was found or why it was given its feeling.
        for m in self.out["moments"]:
            self.assertNotIn("feeling_why", m)
            self.assertNotRegex(" ".join(m["why"]), r"×|usual|heated|in your texts|Photos sees|made a Memory")

    def test_each_text_says_whose_when_and_which_conversation(self):
        news = self.moment("2025-06-21")
        by = {t["text"]: t for t in news["texts"]}
        mine, grace, alan = by["I got the job!!"], by["CONGRATS!! so proud of you"], by["Congratulations!!"]
        self.assertEqual((mine["me"], mine["key"], mine["at"]), (True, None, "2025-06-21T17:00"), "yours: no key, its time there")
        people = {p["name"]: p["key"] for p in self.moment("2025-03-20")["people"]}
        self.assertEqual((grace["me"], grace["key"], grace["at"]), (False, people["Grace H"], "2025-06-21T17:05"), "theirs: their key, for their picture")
        self.assertIsNotNone(alan["key"])
        self.assertEqual(mine["chat"], grace["chat"], "one conversation")
        self.assertNotEqual(grace["chat"], alan["chat"], "another")
        self.assertEqual(len({t["chat"] for t in news["texts"]}), 4, "four people, four conversations")
        for m in self.out["moments"]:
            for t in m["texts"]:
                self.assertEqual(set(t), {"from", "text", "rowid", "me", "key", "at", "chat"})
                self.assertRegex(t["at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d$")
                self.assertEqual(t["me"], t["from"] == "You")

    def test_conversations(self):
        talks = {m["start"]: m for m in self.out["moments"] if m["kind"] == "talk"}
        fight = talks["2025-04-06"]
        self.assertTrue(fight["id"].startswith("2025-04-06~"), "a conversation's id: its day and who")
        self.assertEqual((fight["title"], fight["why"]), ("Talking it out with Grace", []))
        self.assertEqual((fight["cover"], fight["photos"], fight["texts"], fight["people"][0]["name"]), (None, 0, [], "Grace H"))
        t = fight["talk"]
        self.assertEqual((t["sub"], t["with"], t["from"], t["to"]), ("words", "Grace H", "2025-04-06T20:00", "2025-04-06T21:16"))
        self.assertEqual([(x["me"], x["text"]) for x in t["lines"]][:5], [
            (False, "why would you tell them before me?"), (True, "I didn't think it was a big deal"), (False, "you always do this, you never ask me first"),
            (True, "that’s not fair, I asked you last week"), (False, "I’m upset and I need a minute")], "in order, yours marked, as they were typed")
        self.assertEqual(t["lines"][-1]["text"], "we're good", "the making up after it")
        self.assertEqual(t["rowid"], t["lines"][0]["rowid"], "it opens the conversation where it started")
        self.assertEqual([x["from"] for x in t["lines"][:2]], ["Grace", "You"])
        heavy = talks["2024-07-20"]
        self.assertEqual(heavy["title"], "A heavy talk with Alan")
        love = talks["2025-10-04"]
        self.assertEqual((love["title"], love["why"][0], love["talk"]["sub"]), ("The first “I love you”", "Grace said it first", "love"))
        self.assertTrue(love["line"].startswith("With Grace, after "))
        self.assertIn("I love you", [x["text"] for x in love["talk"]["lines"]])
        with closing(sqlite3.connect(self.corpus / "corpus.db")) as con:
            for m in talks.values():
                t = m["talk"]
                self.assertLessEqual(len(t["lines"]), 20)
                self.assertTrue(all(x["at"][:10] == m["start"] for x in t["lines"]))
                self.assertEqual(t["more"], t["texts"] - len(t["lines"]))
                # One unbroken stretch of one chat: no text between any two shown.
                ids = [x["rowid"] for x in t["lines"]]
                (src, th), = set(con.execute(f"select source, thread from records where rowid in ({','.join('?' * len(ids))})", ids))
                chat = [r for r, in con.execute("select rowid from records where source = ? and thread = ? and kind = 'message' and trim(text) != '' "
                                                "order by ts, rowid", (src, th))]
                self.assertEqual(ids, chat[chat.index(ids[0]):chat.index(ids[0]) + len(ids)], m["title"])
        self.assertEqual((heavy["line"], heavy["talk"]["more"]), ("10 texts with Alan, 12:00 pm to 7:21 pm", 2), "the day's talk, from its first text")
        self.assertEqual(heavy["talk"]["lines"][0]["text"], "my mom passed away last night", "after the pause, not lunch plans hours before")

    def test_glow_and_the_brightest(self):
        glows = [m["glow"] for m in self.out["moments"]]
        self.assertTrue(all(0 <= g <= 1 for g in glows))
        self.assertEqual(max(glows), 1.0)
        self.assertEqual(self.moment("2024-09-14")["glow"], 1.0, "the wedding stands out most")
        bright = self.out["brightest"]
        self.assertEqual(len(bright), 5)
        kinds = [next(m for m in self.out["moments"] if m["id"] == b)["kind"] for b in bright]
        self.assertTrue(all(kinds.count(k) <= 2 for k in kinds), "two of a kind at most")
        self.assertLessEqual(kinds.count("talk"), 1, "one conversation at most")
        self.assertEqual(bright[0], "2024-09-14")

    def test_every_moment_says_where_it_came_from(self):
        for m in self.out["moments"]:
            self.assertEqual(m["id"], m["start"]) if m["kind"] != "talk" else self.assertTrue(m["id"].startswith(f"{m['start']}~"))
            self.assertLessEqual(len(m["texts"]), 10)
            self.assertLessEqual(len(m["sample"]), 12)
            self.assertLessEqual(len(m["people"]), 8)
            self.assertEqual(len({t["rowid"] for t in m["texts"]}), len(m["texts"]), "each text once")
            self.assertNotIn("wished", m)


class CoreTalkStretch(unittest.TestCase):
    """A conversation's texts on its sheet: one unbroken stretch of one chat, so it reads as it went. In process, on
    made-up chats with Grace (times UTC)."""

    @classmethod
    def setUpClass(cls):
        import importlib.util
        old = os.environ.get("UMP_TZ")
        os.environ["UMP_TZ"] = "UTC"
        try:
            spec = importlib.util.spec_from_file_location("explore_talks", EXPLORE)
            cls.x = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(cls.x)
        finally:
            os.environ.pop("UMP_TZ") if old is None else os.environ.__setitem__("UMP_TZ", old)

    def talks(self, rows):
        """rows: (source, thread, "YYYY-MM-DDTHH:MM", yours, text). The conversations that stand out, as moments, and the
        chats they came from."""
        x = self.x
        con = sqlite3.connect(":memory:")
        con.execute("create table records (rowid integer primary key, source text, kind text, thread text, ts text, is_me integer, author text, text text)")
        con.executemany("insert into records (source, kind, thread, ts, is_me, author, text) values (?, 'message', ?, ?, ?, ?, ?)",
                        [(src, th, f"{ts}:00Z", int(me), "me" if me else "Grace Hopper", text) for src, th, ts, me, text in rows])
        talks = x.collections.defaultdict(x._core_talk)
        for rowid, src, th, ts, me, text in con.execute("select rowid, source, thread, ts, is_me, text from records order by ts, rowid"):
            t = x.parse(ts)
            x.core_talk_text(talks[("gracehopper", x.night_of(t))], None, "gracehopper", "Grace Hopper", src, th, t, me == 1, rowid, text)
        return con, [m for m in (x.talk_moment(con, c) for c in x.core_talks(con, talks, {}, {"people": []}, None)) if m]

    def unbroken(self, con, m):
        """The chat a talk's lines came from; they're consecutive in it, no text between any two shown."""
        ids = [ln["rowid"] for ln in m["talk"]["lines"]]
        chats = set(con.execute(f"select source, thread from records where rowid in ({','.join('?' * len(ids))})", ids))
        self.assertEqual(len(chats), 1, "one chat, not two mixed")
        (src, th), = chats
        chat = [r for r, in con.execute("select rowid from records where source = ? and thread = ? and trim(text) != '' order by ts, rowid", (src, th))]
        i = chat.index(ids[0])
        self.assertEqual(ids, chat[i:i + len(ids)], "consecutive: no text left out between any two shown")
        return src, th, chat, i

    @staticmethod
    def at(day, start, i, every=4, off=0):
        h, mi = divmod(start * 60 + off + i * every, 60)
        return f"{day}T{h:02d}:{mi:02d}"

    def test_a_long_chat_with_its_sad_lines_far_apart(self):
        sad = {40: "I'm heartbroken", 48: "the funeral is on friday", 56: "honestly I'm not okay", 64: "so sad she won't see it", 72: "I cried all morning"}
        rows = [("imessage", "g1", self.at("2025-04-05", 12, i), i % 2 == 1, sad.get(i, f"text {i}")) for i in range(90)]
        con, (m,) = self.talks(rows)
        src, th, chat, i = self.unbroken(con, m)
        t, lines = m["talk"], m["talk"]["lines"]
        self.assertEqual(len(lines), 20, "about twenty texts in a row")
        shown = [ln["text"] for ln in lines]
        self.assertEqual(sum(s in sad.values() for s in shown), 3, "the stretch holding the most of them")
        first = next(j for j, s in enumerate(shown) if s in sad.values())
        self.assertLessEqual(first, 5, "a few texts before the first, to follow it")
        self.assertEqual(m["title"], "A heavy talk with Grace")
        self.assertEqual((t["texts"], t["more"], t["from"], t["to"]), (90, 70, "2025-04-05T12:00", "2025-04-05T17:56"), "the day's talk, not only what's shown")
        self.assertEqual(m["line"], "90 texts with Grace, 12:00 pm to 5:56 pm")
        self.assertIn(t["rowid"], [ln["rowid"] for ln in lines], "it opens where the stretch is")

    def test_it_starts_after_a_pause_not_mid_reply(self):
        # Half an hour of other texts, a pause, the argument and the making up, then more about something else. The
        # stretch could start a few texts before the argument; it starts after the pause.
        rows = [("imessage", "g1", self.at("2025-04-05", 20, i, 2), i % 2 == 1, f"earlier {i}") for i in range(30)]
        talk = ["why would you tell them before me?", "I didn't think it was a big deal", "you always do this", "that's not fair",
                "I'm upset and I need a minute", "ok", "I'm sorry. you're right", "I'm sorry too", "we're good?", "we're good"]
        rows += [("imessage", "g1", self.at("2025-04-05", 21, 8 + i, 3), i % 2 == 1, text) for i, text in enumerate(talk)]
        rows += [("imessage", "g1", self.at("2025-04-05", 21, 28 + i, 2), i % 2 == 0, f"after {i}") for i in range(20)]
        con, (m,) = self.talks(rows)
        self.unbroken(con, m)
        shown = [ln["text"] for ln in m["talk"]["lines"]]
        self.assertEqual(shown[:10], talk, "from the first heated line, all of it")
        self.assertEqual(len(shown), 20)
        self.assertEqual((m["title"], m["talk"]["more"]), ("Talking it out with Grace", 40))

    def test_one_person_in_two_chats_isnt_mixed(self):
        heated = {10: "why would you do that", 12: "you never ask me first", 14: "I'm upset with you", 16: "that's not fair", 18: "you always do this"}
        rows = [("imessage", "g1", self.at("2025-04-06", 20, i), i % 2 == 1, heated.get(i, f"imessage {i}")) for i in range(40)]
        rows += [("instagram", "ig1", self.at("2025-04-06", 20, i, off=2), i % 2 == 0, {11: "how could you", 13: "I'm so mad"}.get(i, f"instagram {i}"))
                 for i in range(30)]
        con, (m,) = self.talks(rows)
        src, th, chat, i = self.unbroken(con, m)
        self.assertEqual((src, th), ("imessage", "g1"), "the chat with the most of it")
        self.assertFalse(any(ln["text"].startswith("instagram") for ln in m["talk"]["lines"]))
        self.assertEqual(m["talk"]["texts"], 70, "the day's texts with her, both chats")

    def test_a_long_talk_isnt_called_a_fight_when_its_stretch_has_none(self):
        para = lambda i: f"Thinking about it more ({i}): we could plan the garden, the shelves and a long weekend upstate, " * 3  # noqa: E731
        usual = [("imessage", "g1", f"2025-03-{d:02d}T20:0{j}", j % 2 == 1, "how was the lab today") for d in range(1, 13) for j in range(4)]
        sharp = ["whatever", "this is ridiculous", "wtf", "whatever", "so mad", "ridiculous", "stop it", "whatever"]

        def day(evening):
            rows = [("imessage", "g1", self.at("2025-04-07", 8, i, 3), i % 2 == 1, text) for i, text in enumerate(sharp)] if not evening else []
            talk = [x for i in range(8) for x in ((i % 2 == 1, para(i)), (i % 2 == 0, sharp[i] if evening else "mm"))]
            rows += [("imessage", "g1", self.at("2025-04-07", 21, i, 3), me, text) for i, (me, text) in enumerate(talk)]
            con, ms = self.talks(usual + rows)
            m = next(m for m in ms if m["start"] == "2025-04-07")
            self.unbroken(con, m)
            return m
        calm = day(evening=False)  # its sharp words that morning, hours before its paragraphs
        self.assertEqual((calm["talk"]["sub"], calm["title"], calm["feeling"]), ("serious", "A long talk with Grace", "nerves"))
        self.assertEqual(calm["why"], ["Long texts from you both"])
        self.assertFalse(any(s in [ln["text"] for ln in calm["talk"]["lines"]] for s in sharp))
        sharp_ = day(evening=True)  # among them: it is
        self.assertEqual((sharp_["title"], sharp_["feeling"]), ("Talking it out with Grace", "anger"))


class ExploreNotEnough(unittest.TestCase):
    """A corpus with none of it: each artifact says so with zeros, and the app locks its tile."""

    def test_empty(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t).resolve()
            corpus = Path(make_fixtures.explore_corpus(root / "corpus"))
            env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
            env.update(CORPUS_DIR=str(corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"), PYTHONDONTWRITEBYTECODE="1")
            out = {}
            for op in ("listening", "movement", "curiosity", "watching"):
                p = subprocess.run([sys.executable, str(EXPLORE), op], capture_output=True, text=True, env=env, timeout=120)
                self.assertEqual(p.returncode, 0, p.stderr[-2000:])
                out[op] = json.loads(p.stdout)
            self.assertEqual((out["listening"]["plays"], out["listening"]["first"], out["listening"]["eras"]), (0, None, []))
            self.assertEqual(out["movement"]["days"], 2)
            self.assertIsNone(out["movement"]["sleep"])
            self.assertEqual(out["curiosity"]["searches"], 21)
            self.assertLess(out["watching"]["videos"], 30)


class TheyKnow(unittest.TestCase):
    """What They Know, on make_fixtures.ads_corpus."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        corpus = Path(make_fixtures.ads_corpus(root / "corpus"))
        env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        env.update(CORPUS_DIR=str(corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"), PYTHONDONTWRITEBYTECODE="1")
        p = subprocess.run([sys.executable, str(EXPLORE), "they-know"], capture_output=True, text=True, env=env, timeout=120)
        assert p.returncode == 0, p.stderr[-2000:]
        cls.out = json.loads(p.stdout)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_advertisers_once_each_with_every_service_and_route(self):
        o = self.out
        by = {a["name"]: a for a in o["advertiser_list"]}
        self.assertEqual(o["advertisers"], 2, "Acme on Facebook and Instagram, and @acmeoutdoor on X, are one company")
        self.assertEqual(by["Acme Outdoor"]["services"], {"Facebook": ["list", "activity"], "Instagram": ["list", "activity"], "X": ["lookalike"]})
        self.assertNotIn("@acmeoutdoor", by, "named by its name, not its handle")
        self.assertEqual((o["on_lists"], o["from_activity"]), (1, 2))
        self.assertTrue(by["Acme Outdoor"]["emailed"], "you have email from Acme Outdoor")
        self.assertFalse(by["Night Owl Games"]["emailed"])
        self.assertEqual(o["emailed"], 1)
        self.assertEqual(o["advertiser_list"][0]["name"], "Acme Outdoor", "on two services, by a list: first")

    def test_what_they_decided_grouped_by_what_it_is(self):
        groups = {(g["service"], g["what"]): g for g in self.out["decided"]}
        self.assertEqual(groups[("Facebook and Instagram", "category")]["group"], "guess")
        self.assertEqual(groups[("Facebook and Instagram", "category")]["services"], ["Facebook", "Instagram"], "the same list from both, said once")
        self.assertEqual(groups[("X", "gender")]["group"], "guess")
        self.assertEqual([i["value"] for i in groups[("Instagram", "interest")]["items"]], ["Rock climbing"], "an older import's interest, by its file")
        self.assertTrue(groups[("X", "interest")]["items"][0]["off"], "an interest you turned off says so")
        self.assertEqual(groups[("LinkedIn", "Member Skills")]["group"], "other")
        self.assertFalse(any(g["what"] == "ad_targeting.csv" for g in self.out["decided"]), "an older import's whole targeting file isn't one of them")
        self.assertEqual(self.out["decided_count"], 5)

    def test_who_told_on_you_and_the_ads(self):
        told = {t["name"]: t for t in self.out["told"]}
        self.assertEqual((told["Night Owl Games"]["events"], told["Night Owl Games"]["types"]), (2, {"PURCHASE": 1, "PAGE_VIEW": 1}))
        self.assertEqual(told["Night Owl Games"]["last"], "2026-01-03T00:00:00+00:00")
        self.assertEqual(told["Corner Bakery"]["events"], 2, "an older import's record, its events read from the text")
        self.assertEqual(self.out["told_months"], {"2026-01": 2})
        ads = self.out["ads"]
        self.assertEqual(ads["by_service"], {"Instagram": 2, "X": 1, "Google": 1})
        self.assertEqual(ads["top"][0], {"name": "Acme Outdoor", "count": 2, "rowid": ads["top"][0]["rowid"]})
        self.assertEqual(self.out["ads_count"], 4)
        svc = {s["service"]: s for s in self.out["services"]}
        self.assertEqual((svc["Facebook"]["advertisers"], svc["Facebook"]["told"], svc["X"]["advertisers"]), (2, 2, 1))

    def test_each_service_since_when_and_every_ad(self):
        """What each one keeps: a service's earliest dated record and its dated records by month (ads, and each time
        a company told it what you did); every company whose ads you saw, most first, with where."""
        svc = {s["service"]: s for s in self.out["services"]}
        self.assertEqual(svc["Facebook"]["since"], "2026-01-01T00:00:00+00:00", "the first time Night Owl Games told on you")
        self.assertEqual(svc["Facebook"]["months"], {"2026-01": 2})
        self.assertEqual(svc["Instagram"]["months"], {"2026-01": 1, "2026-02": 1})
        self.assertEqual(svc["X"]["since"], "2026-02-03T10:00:00+00:00")
        self.assertIsNone(svc["LinkedIn"]["since"], "nothing from LinkedIn has a date")
        self.assertEqual(svc["LinkedIn"]["months"], {})
        brands = self.out["ads"]["brands"]
        self.assertEqual([(b["name"], b["count"], b["services"]) for b in brands], [("Acme Outdoor", 2, ["Instagram"]), ("Corner Bakery", 1, ["X"])])
        self.assertEqual(brands[0]["rowid"], self.out["ads"]["top"][0]["rowid"])


class ExploreCited(unittest.TestCase):
    """A conversation opened from what an Ask answer cites (make_fixtures.cited_corpus): each message as the app it's
    from shows it."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.cited_corpus(root / "corpus"))
        cls.env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        cls.env.update(CORPUS_DIR=str(cls.corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"),
                       PYTHONDONTWRITEBYTECODE="1")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    run_explore = Explore.run_explore

    def rowid(self, like):
        with closing(sqlite3.connect(self.corpus / "corpus.db")) as con:
            return con.execute("select rowid from records where text like ?", (like,)).fetchone()[0]

    def test_a_message_as_its_app_shows_it(self):
        """A picture on this Mac is drawn; a file is named (not left as an empty bubble); an edit says so, with what it
        said before; a tapback is a line of its own; and the whole day is there, with the days before and after."""
        t = self.run_explore("thread", str(self.rowid("Are we still%")))
        self.assertEqual((t["name"], t["app"], t["group"]), ("Grace Hopper", "Messages", False))
        self.assertEqual(t["explore"], {"page": "person", "key": "gracehopper", "name": "Grace Hopper"})
        by = {m["text"]: m for m in t["messages"]}
        self.assertTrue(by["Did you see the eclipse?"] and by["That was so much fun"], "the days either side")
        picture = next(m for m in t["messages"] if m["image"])
        self.assertEqual((picture["text"], picture["attachments"]), ("", []), "drawn, not named too")
        menu = next(m for m in t["messages"] if m["attachments"])
        self.assertEqual((menu["text"], menu["attachments"], menu["me"]), ("", ["Tasca menu.pdf"], True))
        wine = by["Should I bring the wine?"]
        self.assertEqual((wine["edited"], wine["before"]), (True, ["Should I bring wine"]))
        self.assertFalse(by["Yes! 7:30, I booked a table."]["edited"])
        self.assertEqual(by["Loved “Yes! 7:30, I booked a table.”"]["kind"], "reaction")
        self.assertIsNone(t["messages"][0]["ts"], "the one whose time was lost: no made-up time")

    def test_reactions_kept_on_a_message_and_a_group(self):
        t = self.run_explore("thread", str(self.rowid("Chapter 7%")))
        self.assertEqual((t["name"], t["app"], t["group"]), ("Book club", "Instagram", True))
        [m] = [m for m in t["messages"] if m["reactions"]]
        self.assertEqual(m["reactions"], [{"who": "Dorothy Vaughan", "reaction": "❤"}, {"who": "You", "reaction": "😂"}], "yours, as you")
        [g] = self.run_explore("groups")["groups"]
        self.assertEqual(t["explore"], {"page": "group", "key": g["key"], "name": "Book club"})

    def test_earlier_and_later(self):
        t = self.run_explore("thread", str(self.rowid("That was so much fun")))
        self.assertTrue(t["more_before"])
        self.assertFalse(t["more_after"])
        earlier = self.run_explore("thread", str(self.rowid("That was so much fun")), "before", t["messages"][0]["at"], str(t["messages"][0]["rowid"]))
        self.assertEqual([m["text"] for m in earlier["messages"]], ["an old message whose time was lost", "Can you send me the slides?", "Sure, give me a minute"])
        self.assertFalse(earlier["more_before"])

    def test_not_a_message(self):
        with closing(sqlite3.connect(self.corpus / "corpus.db")) as con:
            for (rowid,) in con.execute("select rowid from records where source in ('calendar', 'apple_notes')"):
                self.assertIn("error", self.run_explore("thread", str(rowid)))


class ExploreEdges(unittest.TestCase):
    """Explore on make_fixtures.edge_corpus("messy"), in Los Angeles time: 37 years with records whose times are
    missing or can't be right, offsets and clock changes, odd text and names. Nothing crashes, and no time that can't
    be right is a day, a year, a first or a trip."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name).resolve()
        cls.corpus = Path(make_fixtures.edge_corpus(root / "corpus", "messy"))
        cls.env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
        cls.env.update(CORPUS_DIR=str(cls.corpus), UMP_REPO=str(REPO), UMP_TZ="America/Los_Angeles", UMP_EXPLORE_CACHE=str(root / "cache"),
                       PYTHONDONTWRITEBYTECODE="1")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    run_explore = Explore.run_explore
    WRONG = ("1970", "1601", "2099", "9999", "never")  # the bad times' years, and the project only they are in

    def test_no_time_that_cant_be_right_shows(self):
        for op in ("people", "places", "rhythms", "firsts", "made", "groups", "journeys", "listening", "movement", "curiosity", "watching", "year", "summary"):
            out = json.dumps(self.run_explore(op))
            for w in self.WRONG:
                self.assertNotIn(f'"{w}', out, f"{op} has nothing from {w}")
        self.assertEqual(self.run_explore("year")["years"], [str(y) for y in range(2026, 1989, -1)], "every year from 1990, no other")
        firsts = self.run_explore("firsts")["items"]
        self.assertEqual(firsts[0]["ts"][:4], "1990")
        self.assertNotIn("never", [i["what"] for i in firsts], "a project whose every commit has a bad time has no first")
        months = [m["month"] for m in self.run_explore("stream")["months"]]
        self.assertTrue(all(re.fullmatch(r"(199\d|20[0-2]\d)-(0[1-9]|1[0-2])", m) for m in months), "only months that exist")
        self.assertEqual(self.run_explore("movement")["first"], "1990-01-15")

    def test_people_and_you(self):
        names = [p["name"] for p in self.run_explore("people")["people"]]
        self.assertEqual(names[0], "Grace Hopper", "one name in two apps is one person")
        self.assertNotIn("me", names, '"me" is how some exports write you')
        self.assertNotIn("Ada Lovelace", names, "you aren't one of your people")
        grace = self.run_explore("people")["people"][0]
        self.assertEqual(set(grace["apps"]), {"imessage", "instagram"})

    def test_a_local_day_with_offsets_and_clock_changes(self):
        """On This Day is the day here: times written with an offset land on their own day, and a day the clocks
        change on is 23 or 25 hours long."""
        day = lambda md: next((y for y in self.run_explore("on-this-day", md)["years"] if y["year"] == 2025), None)  # noqa: E731
        self.assertEqual(day("06-01")["messages"]["count"], 2, "23:30 at -07:00 and 00:30 the next day at +09:00, both 1 June here")
        self.assertEqual(day("03-09")["messages"]["count"], 2, "1:59 am before the clocks went forward, 3:30 am after")
        self.assertEqual(day("11-02")["messages"]["count"], 2, "1:30 am, and 11:30 pm: the 25th hour of the day")
        self.assertIsNone(day("11-03"))

    def test_odd_arguments_say_so(self):
        for args in (("on-this-day", "13-40"), ("on-this-day", "xx"), ("year", "1899"), ("year", "9999"), ("thread", "abc"), ("person",)):
            self.assertIn("error", self.run_explore(*args), args)
        self.assertEqual(self.run_explore("stream", "2025-13")["month"], self.run_explore("stream")["month"], "a month that doesn't exist: the latest")
        self.assertEqual(sorted(r["rowid"] for r in self.run_explore("records", "1,2,abc,999999999")), [1, 2], "the ones there are")

    def test_a_conversation_with_messages_at_bad_times(self):
        grace = self.run_explore("people")["people"][0]
        t = self.run_explore("thread", str(grace["first"]["rowid"]))
        self.assertTrue(t["messages"])
        rowid = int(subprocess.run([sys.executable, "-c", "import sqlite3, sys; print(sqlite3.connect(sys.argv[1]).execute(\"select rowid from records "
                                    "where ts is null and kind = 'message' limit 1\").fetchone()[0])", str(self.corpus / "corpus.db")],
                                   capture_output=True, text=True).stdout)
        t = self.run_explore("thread", str(rowid))
        self.assertIn(rowid, [m["rowid"] for m in t["messages"]], "one with no time opens too")
        self.assertIsNone(next(m for m in t["messages"] if m["rowid"] == rowid)["ts"], "with no time, not a made-up one")


class ExploreBigAndBlank(unittest.TestCase):
    """An index with nothing in it, and one with everything on one day: every artifact answers."""

    def test_every_artifact_answers(self):
        for case in ("empty", "one-day"):
            with tempfile.TemporaryDirectory() as t:
                root = Path(t).resolve()
                corpus = Path(make_fixtures.edge_corpus(root / "corpus", case))
                env = {k: v for k, v in os.environ.items() if k != "CORPUS_DIR"}
                env.update(CORPUS_DIR=str(corpus), UMP_REPO=str(REPO), UMP_TZ="UTC", UMP_EXPLORE_CACHE=str(root / "cache"), PYTHONDONTWRITEBYTECODE="1")
                for op in ("summary", "on-this-day", "people", "places", "rhythms", "firsts", "made", "groups", "journeys", "year", "stream",
                           "listening", "movement", "curiosity", "watching", "they-know", "core"):
                    p = subprocess.run([sys.executable, str(EXPLORE), op], capture_output=True, text=True, env=env, timeout=120)
                    self.assertEqual(p.returncode, 0, p.stderr[-2000:])
                    self.assertNotIn("error", json.loads(p.stdout), (case, op))
                if case == "one-day":
                    self.assertEqual(json.loads(subprocess.run([sys.executable, str(EXPLORE), "year"], capture_output=True, text=True, env=env).stdout)["years"], ["2025"])
