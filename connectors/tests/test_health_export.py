"""Apple Health's own export (connectors/health_export.py): a made-up one, read through imports.py in a temporary corpus, as
the Health app writes it (an iPhone's and a Watch's readings, sleep, workouts and their routes, ECGs, rings), then damaged,
cut short, in other languages, twice, and with an iPhone backup's Health beside it.

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

CONNECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CONNECTORS))
import health_export as he
from left_out import REASONS

# As iOS 17 writes it, with an entity that would be this file's own and one that would be fetched, and iOS 16's broken line.
DOCTYPE = """<!DOCTYPE HealthData [
<!-- HealthKit Export Version: 14 -->
<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;"><!ENTITY out SYSTEM "file:///etc/hosts">
<!ELEMENT HealthData (ExportDate,Me,(Record|Correlation|Workout|ActivitySummary|ClinicalRecord|Audiogram|VisionPrescription)*)>
<!ATTLIST HealthData
  locale CDATA #REQUIRED
>
<!ELEMENT Record ((MetadataEntry|HeartRateVariabilityMetadataList)*)>
<!ATTLIST Record
  type          CDATA #REQUIRED
  startDate     CDATA #REQUIRED
>
<!ATTLIST startDate CDATA #REQUIRED
]>
"""
PHONE = "&lt;&lt;HKDevice: 0x{:x}&gt;, name:iPhone, manufacturer:Apple Inc., model:iPhone, hardware:iPhone14,2, software:17.1&gt;"
WATCH = "&lt;&lt;HKDevice: 0x{:x}&gt;, name:Apple Watch, manufacturer:Apple Inc., model:Watch, hardware:Watch6,2, software:10.1&gt;"
_n = 0x283a1c000


def record(kind, start, end=None, value=None, unit=None, who="phone", inside="", group="Quantity"):
    global _n
    _n += 0x80  # its place in the phone's memory: another each time
    name, device = {"phone": ("Ada’s iPhone", PHONE), "watch": ("Ada’s Apple\u00a0Watch", WATCH), "app": ("Sleepy", None)}[who]
    a = [("type", f"HK{group}TypeIdentifier{kind}"), ("sourceName", name), ("sourceVersion", "17.1"),
         ("device", device and device.format(_n)), ("unit", unit), ("creationDate", start), ("startDate", start),
         ("endDate", end if end is not None else start), ("value", value)]
    tag = " <Record " + " ".join(f'{k}="{v}"' for k, v in a if v not in (None, "")) + ">"
    return f"{tag}\n{inside}\n </Record>" if inside else tag[:-1] + "/>"


def at(clock, day="2024-01-05", off="-0800"):
    return f"{day} {clock} {off}"


def sleep(stage, a, b, who="watch", day="2024-01-06", inside=""):
    return record("SleepAnalysis", at(a, day), at(b, day), f"HKCategoryValueSleepAnalysis{stage}", who=who, group="Category", inside=inside)


WORKOUT = """ <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30.5" durationUnit="min" sourceName="Ada’s Apple&#160;Watch" sourceVersion="10.1" device="{}" creationDate="2024-01-05 07:31:00 -0800" startDate="2024-01-05 07:00:00 -0800" endDate="2024-01-05 07:30:30 -0800">
  <MetadataEntry key="HKIndoorWorkout" value="0"/>
  <MetadataEntry key="HKTimeZone" value="America/Los_Angeles"/>
  <WorkoutEvent type="HKWorkoutEventTypeSegment" date="2024-01-05 07:00:00 -0800" duration="10" durationUnit="min"/>
  <WorkoutActivity uuid="A" startDate="2024-01-05 07:00:00 -0800" endDate="2024-01-05 07:30:30 -0800" duration="30.5" durationUnit="min">
   <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" average="1" minimum="1" maximum="1" unit="count/min"/>
  </WorkoutActivity>
  <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" startDate="x" endDate="x" average="151.4" minimum="98" maximum="176" unit="count/min"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="1284.488" unit="kJ"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" sum="3.1" unit="mi"/>
  <WorkoutRoute sourceName="Ada’s Apple&#160;Watch" sourceVersion="10.1" startDate="2024-01-05 07:00:02 -0800" endDate="2024-01-05 07:30:00 -0800">
   <MetadataEntry key="HKMetadataKeySyncVersion" value="2"/>
   <FileReference path="/workout-routes/route_2024-01-05_7.30am.gpx"/>
  </WorkoutRoute>
 </Workout>""".format(WATCH.format(1))
GPX = """<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Apple Health Export" xmlns="http://www.topografix.com/GPX/1/1"><metadata><time>2024-06-01T17:00:00Z</time></metadata>
 <trk><name>Route 2024-01-05 7:30am</name><trkseg>
  <trkpt lon="-122.400000" lat="37.700000"><ele>10</ele><time>2024-01-05T15:00:02Z</time><extensions><speed>2.7</speed></extensions></trkpt>
  <trkpt lon="-122.400000" lat="37.720000"><ele>11</ele><time>2024-01-05T15:15:00Z</time></trkpt>
  <trkpt lon="-122.400000" lat="37.745000"><ele>12</ele><time>2024-01-05T15:30:00Z</time></trkpt>
 </trkseg></trk></gpx>"""
ECG = 'Name,Ada Example\nDate of Birth,"Jan 1, 1990"\nRecorded Date,2024-01-05 21:10:11 -0800\nClassification,Sinus Rhythm\nSymptoms,\n' \
      'Software Version,2.0\nDevice,"Watch6,2"\nSample Rate,512 hertz\n\n\nLead,Lead I\nUnit,µV\n\n' + "\n".join(["12.5", "-3.25"] * 7680) + "\n"
RINGS = """ <ActivitySummary dateComponents="1969-12-30" activeEnergyBurned="0" activeEnergyBurnedGoal="0" activeEnergyBurnedUnit="Cal" appleExerciseTime="0" appleStandHours="0"/>
 <ActivitySummary dateComponents="2024-01-05" activeEnergyBurned="512.5" activeEnergyBurnedGoal="600" activeEnergyBurnedUnit="Cal" appleMoveTime="0" appleMoveTimeGoal="0" appleExerciseTime="41" appleExerciseTimeGoal="30" appleStandHours="11" appleStandHoursGoal="12"/>"""


def xml(*lines, exported="2024-06-01 10:00:00 -0700", doctype=DOCTYPE, end="</HealthData>\n"):
    return ('<?xml version="1.0" encoding="UTF-8"?>\n' + doctype + '<HealthData locale="en_US">\n'
            f' <ExportDate value="{exported}"/>\n <Me HKCharacteristicTypeIdentifierDateOfBirth="1990-01-01" HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexNotSet"/>\n'
            + "\n".join(lines) + "\n" + end)


def zipped(files, **how):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data)
    return out.getvalue()


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root = Path(t.name)
        self.corpus = self.root / "corpus"
        self.imports = self.corpus / "imports" / "apple_health"
        self.imports.mkdir(parents=True)
        (self.root / "home").mkdir()
        (self.corpus / "identity.json").write_text(json.dumps({"names": [], "emails": [], "usernames": []}))

    def put(self, rel, data):
        p = self.imports / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data.encode() if isinstance(data, str) else data)
        return p

    def run_py(self, script="imports.py", **env):
        r = subprocess.run([sys.executable, str(CONNECTORS / script)], cwd=CONNECTORS, capture_output=True, text=True, timeout=120,
                           env={**os.environ, "HOME": str(self.root / "home"), "CORPUS_DIR": str(self.corpus), "TZ": "America/Los_Angeles",
                                "UMP_TZ": "America/Los_Angeles", "UMP_INDEX_MARGIN_MB": "0", **env})
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.said = r.stdout + r.stderr
        return self.said

    def records(self, source=he.DAYS):
        f = self.corpus / "normalized" / f"{source}.jsonl"
        return [json.loads(line) for line in f.read_text().splitlines()] if f.exists() else []

    def read(self, data, name="export.zip", **env):
        """The records of an export (its files in a zip, or an export.xml's text)."""
        if isinstance(data, dict):
            data = zipped(data)
        self.put(name, data)
        self.run_py(**env)
        return self.records()

    def left(self, *sources):
        """{reason: how many rows or files} left out, by the export's two sources."""
        out = {}
        for s in sources or (he.DAYS, he.SAMPLES):
            f = self.corpus / "left_out" / f"{s}.jsonl"
            for r in (json.loads(line) for line in f.read_text().splitlines()) if f.exists() else []:
                if r.get("reason"):
                    self.assertIn(r["reason"], REASONS)
                    out[r["reason"]] = out.get(r["reason"], 0) + (r.get("rows") or 1)
        return out

    def manifest(self):
        return json.loads((self.corpus / "manifest.json").read_text())

    def day(self, date="2024-01-05"):
        return next(r for r in self.records() if r["id"] == f"day:{date}")

    def of(self, kind, source=he.DAYS):
        return [r for r in self.records(source) if r["kind"] == kind]


FULL = xml(
    record("StepCount", at("08:00:00"), at("08:10:00"), 700, "count"),
    record("StepCount", at("08:00:00"), at("08:10:00"), 900, "count", "watch"),
    record("StepCount", at("08:20:00"), at("08:30:00"), 400, "count", "watch"),
    record("StepCount", at("13:00:00"), at("13:10:00"), 500, "count"),  # the Watch was charging
    record("DistanceWalkingRunning", at("08:00:00"), at("08:10:00"), 1, "mi", "watch"),
    record("FlightsClimbed", at("08:00:00"), at("08:10:00"), 3, "count"),
    record("ActiveEnergyBurned", at("08:00:00"), at("08:10:00"), 418.4, "kJ", "watch"),
    record("BasalEnergyBurned", at("08:00:00"), at("08:10:00"), 11.5, "Cal", "watch"),
    record("HeartRate", at("08:01:00"), None, 60, "count/min", "watch", '  <MetadataEntry key="HKMetadataKeyHeartRateMotionContext" value="1"/>'),
    record("HeartRate", at("08:06:00"), None, 1.5, "count/s", "watch"),
    record("BodyMass", at("07:00:00"), None, 150, "lb"),
    record("Height", at("07:00:00"), None, 5.5, "ft"),
    record("HeartRateVariabilitySDNN", at("03:00:00"), at("03:01:00"), 41.2, "ms", "watch",
           '  <HeartRateVariabilityMetadataList>\n   <InstantaneousBeatsPerMinute bpm="61" time="3:00:01.10 AM"/>\n  </HeartRateVariabilityMetadataList>'),
    record("AppleStandHour", at("09:00:00"), at("10:00:00"), "HKCategoryValueAppleStandHourStood", who="watch", group="Category"),
    sleep("InBed", "00:00:00", "07:10:00", "phone"),
    sleep("AsleepCore", "00:10:00", "03:10:00", inside='  <MetadataEntry key="HKTimeZone" value="America/Denver"/>'),
    sleep("AsleepDeep", "03:10:00", "04:10:00"),
    sleep("Awake", "04:10:00", "04:20:00"),
    sleep("AsleepREM", "04:20:00", "07:00:00"),
    sleep("AsleepUnspecified", "00:30:00", "06:30:00", "app"),
    ' <Correlation type="HKCorrelationTypeIdentifierBloodPressure" sourceName="Cuff" startDate="2024-01-05 09:00:00 -0800" endDate="2024-01-05 09:00:00 -0800">\n'
    + record("BloodPressureSystolic", at("09:00:00"), None, 118, "mmHg") + "\n </Correlation>",
    record("BloodPressureSystolic", at("09:00:00"), None, 118, "mmHg"),
    WORKOUT, RINGS,
    ' <ClinicalRecord type="Condition" identifier="1" sourceName="A clinic" sourceURL="https://clinic.example" fhirVersion="4" receivedDate="2024-01-01 00:00:00 -0800" resourceFilePath="/clinical-records/Condition-1.json"/>')
FILES = {"apple_health_export/export.xml": FULL, "apple_health_export/export_cda.xml": '<?xml version="1.0"?>\n<ClinicalDocument xmlns="urn:hl7-org:v3"/>',
         "apple_health_export/workout-routes/route_2024-01-05_7.30am.gpx": GPX, "apple_health_export/electrocardiograms/ecg_2024-01-05.csv": ECG}


class WholeExportTests(Base):
    def test_every_part_of_an_export(self):
        self.read(FILES)
        day = self.day()
        # The Watch's 1,300 steps, and the iPhone's 500 while it was charging; not the iPhone's 700 of the same walk.
        self.assertEqual(day["meta"], {"steps": 1800, "distance_km": 1.609, "flights": 3, "active_kcal": 100, "resting_kcal": 11.5,
                                       "heart_rate_bpm": 75, "heart_rate_min": 60, "heart_rate_max": 90})
        self.assertEqual(day["text"], "Health 2024-01-05 (America/Los_Angeles): 1,800 steps, 1.6 km walked/run, 3 flights climbed, "
                                      "100 active kcal, 12 resting kcal, heart rate 75 bpm avg (60–90)")
        self.assertEqual((day["kind"], day["ts"], day["title"]), ("health_day", "2024-01-05T00:00:00", "Health 2024-01-05"))

        night, = self.of("sleep")  # the Watch's stages, the time in bed the iPhone noted, on the clock of where it was slept
        self.assertEqual(night["meta"], {"asleep_min": 400, "core_min": 180, "deep_min": 60, "awake_min": 10, "rem_min": 160, "in_bed_min": 430, "tz": "America/Denver"})
        self.assertEqual((night["ts"], night["ts_end"], night["title"]), ("2024-01-06T08:00:00Z", "2024-01-06T15:10:00Z", "Sleep 2024-01-06"))
        self.assertIn("Slept 6.7 h, Sat Jan 06 01:00 to 08:10 (America/Denver)", night["text"])

        body = {r["title"]: r for r in self.of("measurement")}
        self.assertEqual(body["weight kg"]["text"], "weight kg: 68.0389 (2024-01-05)")
        self.assertEqual(body["height m"]["meta"], {"height_m": 1.6764})
        self.assertEqual(body["ECG"]["text"], "ECG: Sinus Rhythm (2024-01-05 21:10)")
        self.assertEqual(body["ECG"]["meta"], {"found": "Sinus Rhythm", "device": "Watch6,2", "seconds": 30})
        self.assertNotIn("Ada Example", json.dumps(body["ECG"]))

        run, = self.of("workout")
        self.assertEqual((run["title"], run["ts"], run["ts_end"]), ("Running", "2024-01-05T15:00:00Z", "2024-01-05T15:30:30Z"))
        self.assertEqual(run["meta"]["fields"], {
            "Activity Type": "Running", "Location Type": "Outdoor", "Duration": "30 min", "Distance (in KM)": 4.99, "Total Active Energy (kcal)": 307,
            "Min. Heart Rate (BPM)": 98, "Max. Heart Rate (BPM)": 176, "Average Heart Rate (BPM)": 151, "Source": "Ada’s Apple\u00a0Watch"})
        self.assertEqual(run["meta"]["route"], {"from": "37.70000°, -122.40000°", "to": "37.74500°, -122.40000°", "meters": 5004, "points": 3})
        self.assertIn("5.0 km, 307 active kcal, heart rate 151 bpm avg (98–176), Fri Jan 05 07:00 to 07:30 (America/Los_Angeles); a route of 5.0 km from", run["text"])

        samples = {}
        for r in self.records(he.SAMPLES):
            samples.setdefault(r["title"], []).append(r)
        steps = {r["meta"]["app"]: r for r in samples["Steps"] if "08:" in r["text"]}
        self.assertEqual(steps["Ada’s Apple\u00a0Watch"]["text"], "Steps: 1300 steps (2 readings), 2024-01-05 08:00–08:30 (America/Los_Angeles), Ada’s Apple\u00a0Watch")
        self.assertEqual(steps["Ada’s iPhone"]["meta"]["value"], 700)
        beat, = samples["Heart rate"]
        self.assertEqual({k: beat["meta"][k] for k in ("value", "low", "high", "readings", "unit")}, {"value": 75, "low": 60, "high": 90, "readings": 2, "unit": "bpm"})
        self.assertEqual([r["text"] for r in samples["Stand hour"]], ["Stand hour: Stood, 1 h 0 min, 2024-01-05 09:00–10:00 (America/Los_Angeles), Ada’s Apple\u00a0Watch"])
        self.assertEqual(len(samples["Blood pressure systolic"]), 1)
        self.assertEqual([r["text"] for r in samples["Activity rings"]], ["Activity rings: move 512/600 kcal, exercise 41 min, stand 11 h, 2024-01-05"])
        self.assertEqual(len(samples["Sleep"]), 6)

        left = self.left()
        self.assertEqual({k: left.get(k) for k in ("another_devices_count_of_the_same_day", "raw_location_points_not_kept", "health_group_not_kept", "health_entry_not_read",
                                                   "same_as_another", "could_not_be_read", "row_without_time", "unit_not_understood")},
                         {"another_devices_count_of_the_same_day": 3, "raw_location_points_not_kept": 3, "health_group_not_kept": 1, "health_entry_not_read": 1,
                          "same_as_another": 1, "could_not_be_read": None, "row_without_time": 1, "unit_not_understood": None})
        self.assertEqual(self.manifest().get("_imports_unclaimed") or [], [])

    def test_an_unzipped_folder_a_bare_file_and_other_languages(self):
        seen = {}
        for name, files in (("zip", {"export.zip": zipped(FILES)}), ("folder", FILES),
                            ("german", {"Export.zip": zipped({k.replace("export.xml", "Exportieren.xml").replace("apple_health_export/w", "apple_health_export/w"): v for k, v in FILES.items()})}),
                            ("chinese", {"导出.zip": zipped({k.replace("export.xml", "导出.xml"): v for k, v in FILES.items()})}),
                            ("two zips deep", {"parts.zip": zipped({"export.zip": zipped(FILES)})})):
            with self.subTest(name):
                self.setUp()
                for rel, data in files.items():
                    self.put(rel, data)
                self.run_py()
                seen[name] = [self.records(), self.records(he.SAMPLES)]
                self.assertEqual(seen[name], seen["zip"])
                self.assertEqual(len(seen[name][0]), 6)
        self.setUp()
        self.put("export.xml", FULL)  # on its own: everything but the route and the ECG
        self.run_py()
        self.assertEqual(sorted(r["kind"] for r in self.records()), ["health_day", "measurement", "measurement", "sleep", "workout"])

    def test_another_xml_is_not_one(self):
        self.put("notes.xml", '<?xml version="1.0"?><notes><note about="HealthData">hello there</note></notes>')
        self.run_py()
        self.assertFalse((self.corpus / "normalized/health_export.jsonl").exists())

    def test_the_doctypes_entities_are_neither_expanded_nor_fetched(self):
        self.read(xml(record("StepCount", at("08:00:00"), at("08:10:00"), 700, "count")).replace("Ada’s iPhone", "&lol2;&out;"), "export.xml")
        text = json.dumps(self.records() + self.records(he.SAMPLES))
        self.assertNotIn("lollol", text)
        self.assertNotIn("localhost", text)


class DamageTests(Base):
    GOOD = [record("StepCount", at(f"{h:02d}:00:00"), at(f"{h:02d}:10:00"), 100, "count") for h in range(8, 18)]

    def test_a_file_cut_short(self):
        whole = xml(*self.GOOD)
        self.read(whole[:whole.index(self.GOOD[7]) + 60], "export.xml")
        self.assertEqual(self.day()["meta"]["steps"], 700)
        self.assertEqual(self.left()["could_not_be_read"], 1)
        self.assertIn("damaged", self.manifest()[he.DAYS]["notes"])

    def test_a_zip_damaged_partway(self):
        lines = [record("StepCount", at("08:00:00", f"20{y:02d}-{m:02d}-{d:02d}"), at("08:10:00", f"20{y:02d}-{m:02d}-{d:02d}"), 100 + d * m, "count")
                 for y in range(10, 24) for m in range(1, 13) for d in range(1, 29)]
        data = bytearray(zipped({"apple_health_export/export.xml": xml(*lines)}))
        data[len(data) // 2:len(data) // 2 + 200] = bytes(200)
        self.read(bytes(data))
        self.assertIn("could_not_be_read", self.left())
        self.assertIn("read in part", self.said)

    def test_lines_that_cannot_be_parsed_are_passed_over(self):
        bad = ' <Record type="HKQuantityTypeIdentifierStepCount" sourceName="a < b & c" startDate="2024-01-05 08:00:00 -0800" value="5"/>'
        torn = ' <Record type="HKQuantityTypeIdentifierStepCount" sourceName="Ada'
        self.read(xml(*self.GOOD[:3], bad, *self.GOOD[3:6], torn, self.GOOD[6], "\x01", *self.GOOD[7:]), "export.xml")
        self.assertGreaterEqual(self.day()["meta"]["steps"], 900)  # the line after a torn one goes with it at most
        self.assertGreaterEqual(self.left()["could_not_be_read"], 2)

    def test_odd_readings_are_counted(self):
        self.read(xml(
            *self.GOOD,
            record("StepCount", at("19:00:00"), at("18:00:00"), 5, "count"),  # ends before it starts
            record("StepCount", at("19:00:00"), at("19:10:00"), 6, "count").replace("endDate", "endedDate"),  # no end
            record("StepCount", at("20:00:00"), at("20:10:00"), 7, "count").replace("startDate", "beganDate"),  # no start
            record("StepCount", "yesterday", at("20:10:00"), 7, "count"),
            record("StepCount", at("21:00:00"), at("21:10:00"), "lots", "count"),
            record("StepCount", at("21:00:00"), at("21:10:00"), None, "count"),
            record("StepCount", at("21:00:00"), at("21:10:00"), "nan", "count"),
            record("StepCount", at("21:00:00"), at("21:01:00"), 90000, "count"),
            record("DistanceWalkingRunning", at("21:00:00"), at("21:10:00"), 2, "furlong"),
            record("BrandNewThing", at("21:00:00"), at("21:10:00"), 4.5, "zorks"),
            sleep("Dreaming", "01:00:00", "02:00:00"),
            " <SomethingNew sourceName='x' type='HKThing'/>",
            ' <Workout workoutActivityType="HKWorkoutActivityTypeYoga" sourceName="x"/>'), "export.xml")
        self.assertEqual(self.day()["meta"], {"steps": 1011})
        self.assertEqual(self.left(), {"time_not_kept": 2, "row_without_time": 3, "sample_without_value": 4, "impossible_reading": 1,
                                       "unit_not_understood": 1, "health_entry_not_read": 1, "detail_not_kept": 1,
                                       "readings_kept_as_an_hours_figures": self.left().get("readings_kept_as_an_hours_figures")})
        odd = {r["title"]: r["text"] for r in self.records(he.SAMPLES)}
        self.assertTrue(odd["Distance walking running"].startswith("Distance walking running: 2 furlong, "))
        self.assertTrue(odd["Brand new thing"].startswith("Brand new thing: 4.5 zorks, "))

    def test_an_empty_export(self):
        for i, data in enumerate((xml(), xml(end="")[:900], "<HealthData locale='x'>")):
            with self.subTest(i):
                self.setUp()
                self.read(data, "export.xml")
                self.assertEqual(self.records(), [])


class CountedOnceTests(Base):
    def test_exact_copies_and_where_another_app_copied_the_scale(self):
        one = [record("StepCount", at("08:00:00"), at("08:10:00"), 700, "count"), sleep("AsleepCore", "00:10:00", "03:10:00", "app")]
        weight = record("BodyMass", at("07:00:00"), None, 150, "lb")
        self.read(xml(*one, *one, weight, weight.replace("Ada’s iPhone", "Scale app")), "export.xml")
        self.assertEqual(self.day()["meta"]["steps"], 700)
        self.assertEqual(self.of("sleep")[0]["meta"]["asleep_min"], 180)
        self.assertEqual(len(self.of("measurement")), 1)
        self.assertEqual(self.left()["same_as_another"], 3)

    def test_a_workout_and_an_apps_copy_of_it(self):
        copy = ' <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" totalDistance="5" totalDistanceUnit="km" sourceName="Runs" startDate="2024-01-05 07:00:20 -0800" endDate="2024-01-05 07:30:20 -0800"/>'
        later = copy.replace("07:", "18:")
        self.read({"apple_health_export/export.xml": xml(copy, WORKOUT, later), **{k: v for k, v in FILES.items() if k.endswith("gpx")}})
        runs = self.of("workout")
        self.assertEqual([(r["ts"][11:16], r["meta"]["fields"]["Source"], "route" in r["meta"]) for r in runs],
                         [("15:00", "Ada’s Apple\u00a0Watch", True), ("02:00", "Runs", False)])
        self.assertEqual(runs[1]["meta"]["fields"]["Distance (in KM)"], 5)

    def test_two_exports_the_newer_first(self):
        old = [record("StepCount", at("08:00:00", d), at("08:10:00", d), 100, "count") for d in ("2022-03-01", "2024-01-05")]
        new = [record("StepCount", at("08:00:00", d), at("08:10:00", d), 700, "count") for d in ("2024-01-05", "2024-01-06")]
        self.put("a.zip", zipped({"apple_health_export/export.xml": xml(*old, WORKOUT, exported="2024-01-05 12:00:00 -0800")}))
        self.put("b.zip", zipped({"apple_health_export/export.xml": xml(*new, WORKOUT)}))
        self.put("c.zip", zipped({"apple_health_export/export.xml": xml(*new, WORKOUT)}))
        self.run_py()
        self.assertEqual({r["ts"][:10]: r["meta"]["steps"] for r in self.of("health_day")}, {"2022-03-01": 100, "2024-01-05": 700, "2024-01-06": 700})
        self.assertEqual(sorted(r["ts"][:10] for r in self.of("health_sample", he.SAMPLES)), ["2022-03-01", "2024-01-05", "2024-01-06"])
        self.assertEqual(len(self.of("workout")), 1)

    def test_the_same_export_is_not_read_again_when_something_else_is_added(self):
        self.read(FILES)
        before = [self.records(), self.records(he.SAMPLES)]
        self.put("other/notes.txt", "Something else entirely, about gardening.")
        self.run_py()
        self.assertIn("what was read stays", self.said)
        self.assertEqual([self.records(), self.records(he.SAMPLES)], before)
        self.assertEqual(self.manifest()[he.DAYS]["count"], 6)
        self.run_py(UMP_REREAD_ALL="1")
        self.assertNotIn("what was read stays", self.said)
        self.assertEqual([self.records(), self.records(he.SAMPLES)], before)

    def test_days_are_the_readings_own(self):
        self.read(xml(record("StepCount", at("23:50:00"), at("23:55:00"), 10, "count"), record("StepCount", at("00:05:00", "2024-01-06"), None, 20, "count"),
                      record("StepCount", at("00:30:00", "2024-07-06", "+0530"), None, 30, "count")), "export.xml")
        self.assertEqual({r["ts"][:10]: r["meta"]["steps"] for r in self.of("health_day")}, {"2024-01-05": 10, "2024-01-06": 20, "2024-07-06": 30})
        self.assertIn("(GMT+0530)", self.day("2024-07-06")["text"])


class WithABackupTests(Base):
    def index(self):
        self.run_py("build_index.py")
        con = sqlite3.connect(self.corpus / "corpus.db")
        try:
            return sorted(con.execute("select source, id from records")), sorted(con.execute("select source, kind, count(*) from records group by 1, 2"))
        finally:
            con.close()

    def backup(self):
        rows = {"health": [{"id": "day:2024-01-05", "kind": "health_day", "ts": "2024-01-05T00:00:00", "title": "Health 2024-01-05", "text": "Health", "meta": {"steps": 1498}},
                           {"id": "sleep:9", "kind": "sleep", "ts": "2024-01-06T08:00:00Z", "ts_end": "2024-01-06T15:10:00Z", "title": "Sleep 2024-01-06", "text": "Slept"},
                           {"id": "body:4", "kind": "measurement", "ts": "2024-01-05T15:00:00Z", "title": "weight kg", "text": "weight kg: 68.0389 (2024-01-05)"}],
                "health_samples": [{"id": "sample:1", "kind": "health_sample", "ts": "2024-01-05T16:00:00Z", "title": "Steps", "text": "Steps: 700"}],
                "phone_health": [{"id": "w1", "kind": "workout", "ts": "2024-01-05T15:00:01Z", "title": "Running", "text": "Running"}]}
        for s, rs in rows.items():
            (self.corpus / "normalized" / f"{s}.jsonl").write_text("".join(json.dumps({"source": s, **r}) + "\n" for r in rs))
        m = self.manifest()
        m.update({s: {"count": len(rs)} for s, rs in rows.items()})
        (self.corpus / "manifest.json").write_text(json.dumps(m))

    def test_the_backups_is_kept_whichever_was_read_last(self):
        other = record("StepCount", at("08:00:00", "2020-02-02"), at("08:10:00", "2020-02-02"), 42, "count")
        filler = "".join(json.dumps({"id": str(i), "source": "notes", "kind": "note", "ts": "2024-01-01T00:00:00Z", "title": f"Note {i}", "text": "word " * 200}) + "\n" for i in range(60))
        self.read({**FILES, "apple_health_export/export.xml": FULL.replace(RINGS, RINGS + "\n" + other)})
        (self.corpus / "normalized/notes.jsonl").write_text(filler)  # so an update is one, not a build from nothing
        alone, _ = self.index()
        self.assertEqual(len([1 for s, _ in alone if s == he.DAYS]), 7)
        self.assertNotIn("in_the_iphone_backup", self.manifest()[he.DAYS].get("notes", {}))
        self.backup()
        both, kinds = self.index()
        self.assertIn("read again", self.said)
        self.assertEqual([k for k in kinds if k[0] in (he.DAYS, he.SAMPLES)],
                         [(he.DAYS, "health_day", 1), (he.DAYS, "measurement", 2), (he.SAMPLES, "health_sample", 1)])  # 2020's day; a height and an ECG
        self.assertEqual(self.manifest()[he.DAYS]["notes"]["in_the_iphone_backup"], 4)
        self.assertIn("already in the iPhone backup", self.said)
        self.run_py("build_index.py", UMP_FULL_INDEX="1")
        self.assertEqual(self.index()[0], both, "built from nothing, the same")
        self.run_py(UMP_REREAD_ALL="1")  # the export's reader writes its notes again; its records are the same
        self.index()
        self.assertEqual(self.manifest()[he.DAYS]["notes"]["in_the_iphone_backup"], 4)
        for s in he.STEPS_ASIDE_FOR:  # the iPhone's data is forgotten
            (self.corpus / "normalized" / f"{s}.jsonl").unlink()
        self.assertEqual(self.index()[0], alone)
        self.assertNotIn("in_the_iphone_backup", self.manifest()[he.DAYS]["notes"])


    def test_in_the_timeline_a_day_a_night_and_a_workout_but_no_readings(self):
        self.read(FILES)
        self.index()
        events = [json.loads(line) for f in sorted((self.corpus / "stream").glob("2024-01.jsonl")) for line in f.read_text().splitlines()]
        said = {e["title"]: (e["kind"], e["app"]) for e in events}
        for title, kind in (("You walked 1,800 steps, 1.6 km, 3 flights of stairs", "health"), ("Slept 6 h 40 min", "sleep"), ("Running, 30 min, 4.99 km", "health")):
            self.assertEqual(said.get(title), (kind, "Health"), said)
        self.assertFalse([r for e in events for r in e["refs"] if r.startswith(he.SAMPLES)])


class PartsTests(unittest.TestCase):
    def test_times(self):
        self.assertEqual(he.clock("2024-01-05 08:12:33 -0800"), (1704471153, -480))
        self.assertEqual(he.clock("2024-01-05 08:12:34 -0800"), (1704471154, -480))
        self.assertEqual(he.clock("2024-01-05T16:12:33Z"), (1704471153, 0))
        self.assertEqual(he.clock("2024-01-05 8:12:33 PM +0530"), he.clock("2024-01-05 20:12:33 +0530"))  # a 12-hour phone's
        for bad in ("", "soon", "2024-13-05 08:12:33 -0800", "2024-01-05"):
            with self.assertRaises(ValueError):
                he.clock(bad)

    def test_names_in_words(self):
        for name, said in (("HKQuantityTypeIdentifierHeartRateVariabilitySDNN", "Heart rate variability SDNN"), ("HKQuantityTypeIdentifierVO2Max", "VO2 max"),
                           ("HKCategoryTypeIdentifierAppleStandHour", "Stand hour"), ("HKDataTypeSleepDurationGoal", "Sleep duration goal"), (None, "Unknown")):
            self.assertEqual(he.words(name), said)
        self.assertEqual(he.words("HKWorkoutActivityTypeTraditionalStrengthTraining", title=True), "Traditional Strength Training")

    def test_a_days_total_from_several_devices(self):
        row = lambda s, e, v, c: (7, 0, s, e, 0, v, c)  # noqa: E731
        self.assertEqual(he.day_total([row(0, 60, 5, 0), row(100, 160, 6, 0)]), (11, 0))
        self.assertEqual(he.day_total([row(0, 60, 500, 0), row(0, 60, 40, 1), row(659, 700, 7, 1), row(661, 700, 9, 1)]), (509, 1))
        self.assertEqual(he.day_total([row(0, 60, 50, 0), row(5000, 5060, 40, 1), row(5000, 5060, 30, 2)]), (90, 1))


if __name__ == "__main__":
    unittest.main()
