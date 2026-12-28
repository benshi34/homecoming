"""The downloads more_exports.py reads (chess, Kindle, Netflix's profile list, podcasts, Strong, Google Fit, Google Play, Hangouts),
the mappings added with it (Strava, WHOOP, YNAB, Mint), spreadsheets, and older Google files. The columns and layouts are the
services' (PARSERS.md says where each was seen); everything in them is invented.

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import io
import json
import os
import re
import shutil
import sys
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_data_integrity import Collect, zipped  # noqa: E402
from test_odd_shapes import Everything  # noqa: E402

import imports  # noqa: E402
import left_out  # noqa: E402
import mapped_exports  # noqa: E402
import spreadsheets  # noqa: E402

LEFT = []  # why each thing was left out


class Kept(Collect):
    def __init__(self, source):
        super().__init__(source)
        self.notes = {}

    def left_out(self, reason, what, **how):
        LEFT.append(reason)


SHIPPED = Path(__file__).resolve().parents[2] / 'desktop/data/mappings'


class Case(Everything):
    def setUp(self):
        super().setUp()
        for p in (patch.object(mapped_exports, 'MAPPINGS', self.root / 'corpus/mappings'), patch.dict(mapped_exports.MAPPED, clear=True)):
            p.start()
            self.addCleanup(p.stop)

    def add(self, slug):
        """The mapping the app ships for a service, copied into the library as adding the service does."""
        to = self.root / 'corpus/mappings'
        to.mkdir(parents=True, exist_ok=True)
        shutil.copy(SHIPPED / f'{slug}.json', to)

    def read(self):
        """What every reader makes of the downloads, as a real import runs them."""
        Collect.recs, writers, es, used = {}, {}, imports.entries(), set()
        LEFT.clear()
        for state in (imports._DOCS_READ, imports.PHOTOS_READ, imports.MAPPED):
            state.clear()
        for parser in imports.PARSERS:
            parser(es, lambda s: writers.setdefault(s, Kept(s)), used)
        self.assertLessEqual(set(LEFT), set(left_out.REASONS), 'each said in plain words')
        return Collect.recs

    def ago(self, rel, days):
        """A download that came days ago."""
        p = self.imports / rel
        at = p.stat().st_mtime - days * 86400
        os.utime(p, (at, at))

    def said(self):
        return json.dumps(Collect.recs, ensure_ascii=False)


GAME = '''[Event "Live Chess"]
[Site "Chess.com"]
[Date "2024.04.06"]
[Round "-"]
[White "ada_l"]
[Black "rookery77"]
[Result "1-0"]
[UTCDate "2024.04.06"]
[UTCTime "18:30:00"]
[WhiteElo "1210"]
[BlackElo "1188"]
[TimeControl "600+5"]
[Termination "ada_l won by checkmate"]
[ECOUrl "https://www.chess.com/openings/Italian-Game"]
[EndDate "2024.04.06"]
[EndTime "18:41:10"]
[Link "https://www.chess.com/game/live/100000001"]

1. e4 {[%clk 0:09:58]} 1... e5 {[%clk 0:09:57]} 2. Nf3 $1 (2. Bc4 Nc6) 2... Nc6 {a note
[Result "?"] over lines} 3. Bc4 1-0
'''
LICHESS = '''[Event "Rated blitz game"]
[Site "https://lichess.org/abcd1234"]
[Date "2024.04.07"]
[White "someone"]
[Black "ada_l"]
[Result "1/2-1/2"]
[UTCDate "2024.04.07"]
[UTCTime "02:15:00"]
[Opening "Sicilian Defense"]
[TimeControl "180+0"]

1. e4 c5 1/2-1/2
'''


class Chess(Case):
    def test_a_record_a_game(self):
        zipped(self.imports / 'chess-com/games.zip', {'ChessCom_ada_l_202404.pgn': GAME})
        self.write('chess-com/lichess_ada_l_2024-04-07.pgn', LICHESS)
        recs = {r['title']: r for r in self.read()['chess_com']}
        self.assertEqual(set(recs), {'Won against rookery77', 'Drew with someone'})
        won, drew = recs['Won against rookery77'], recs['Drew with someone']
        self.assertEqual((won['ts'], won['ts_end'], won['kind'], won['is_me']), ('2024-04-06T18:30:00Z', '2024-04-06T18:41:10Z', 'game', True))
        self.assertIn('You played White, rated 1210 against 1188', won['text'])
        self.assertIn('10 min + 5 s a move', won['text'])
        self.assertTrue(won['text'].endswith('\n1. e4 e5 2. Nf3 Nc6 3. Bc4'), won['text'])
        self.assertEqual((won['meta']['opening'], won['url']), ('Italian Game', 'https://www.chess.com/game/live/100000001'))
        self.assertEqual((drew['ts'], drew['meta']['color']), ('2024-04-07T02:15:00Z', 'Black'))

    def test_a_later_download_adds_only_new_games_and_a_damaged_one_stops_nothing(self):
        self.write('lichess/all.pgn', LICHESS)
        self.write('lichess/all (1).pgn', LICHESS + '\n' + LICHESS.replace('abcd1234', 'efgh5678').replace('02:15:00', '03:00:00'))
        zipped(self.imports / 'lichess/cut.zip', {'x.pgn': GAME})
        data = (self.imports / 'lichess/cut.zip').read_bytes()
        (self.imports / 'lichess/cut.zip').write_bytes(data[:len(data) // 2])
        self.assertEqual(sorted(r['ts'] for r in self.read()['lichess']), ['2024-04-07T02:15:00Z', '2024-04-07T03:00:00Z'])

    def test_a_file_damaged_inside_its_zip_stops_no_other(self):
        files = {'a.pgn': GAME, 'b.txt': CLIPS + 'x' * 300, 'c.csv': 'Date,Workout Name\n' + 'x' * 300, 'd.opml': '<opml>' + 'x' * 300,
                 'NetflixViewingHistory.csv': 'Title,Date\n' + 'x' * 300, 'e.xlsx': 'x' * 300, 'Hangouts.json': '{"conversations"' + 'x' * 300}
        p = zipped(self.imports / 'skylark/all.zip', {**files, 'good.pgn': LICHESS})
        b = bytearray(p.read_bytes())
        for name in files:  # (stored as they are: a byte of each is changed)
            b[b.find(name.encode()) + len(name) + 40] ^= 1
        p.write_bytes(bytes(b))
        self.assertEqual([r['title'] for r in self.read()['skylark']], ['someone against ada_l, 1/2-1/2'], 'whose it is, one game alone cannot say')
        self.assertEqual({p for _, p in imports._UNREAD}, set(files))

    def test_games_of_other_people_and_days_not_known(self):
        self.write('games/old.pgn', '[White "Anderssen"]\n[Black "Kieseritzky"]\n[Date "1851.??.??"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n\n'
                                    '[White "Ada Lovelace"]\n[Black "Garden Club"]\n[Date "2024.05.01"]\n[Result "0-1"]\n\n1. d4 d5 0-1\n')
        recs = self.read()['games']
        self.assertEqual([(r['title'], r.get('ts'), r['is_me']) for r in recs],
                         [('Anderssen against Kieseritzky, 1-0', None, False), ('Lost to Garden Club', '2024-05-01', True)])


CLIPS = '''The Garden Year (Karel Marsh)
- Your Highlight on page 12 | Location 170-171 | Added on Saturday, April 6, 2024 9:15:30 PM

Soil is patient.
==========
The Garden Year (Karel Marsh)
- Your Note on page 12 | Location 171 | Added on Saturday, April 6, 2024 9:16:00 PM

try this in spring
==========
The Garden Year (Karel Marsh)
- Your Bookmark on page 40 | Location 600 | Added on Sunday, April 7, 2024 8:00:00 AM


==========
'''


class Kindle(Case):
    def test_highlights_and_notes(self):
        self.write('kindle/My Clippings.txt', '\ufeff' + CLIPS)
        recs = self.read()['kindle']
        self.assertEqual([(r['ts'], r['text'], r['thread_name'], r['meta']['book_author'], r['meta']['page']) for r in recs],
                         [('2024-04-07T01:15:30Z', '“Soil is patient.”', 'The Garden Year', 'Karel Marsh', '12'),
                          ('2024-04-07T01:16:00Z', 'Your note: try this in spring', 'The Garden Year', 'Karel Marsh', '12')])
        self.assertNotIn('imported_documents', Collect.recs, 'not a document too')

    def test_a_longer_one_later_replaces_the_first(self):
        self.write('kindle/My Clippings.txt', CLIPS)
        self.write('kindle/My Clippings (1).txt', CLIPS + CLIPS.split('==========\n')[0].replace('170-171', '170-172').replace(
            'patient.', 'patient. So are you.').replace('April 6', 'April 8') + '==========\n')
        self.assertEqual(sorted(r['text'] for r in self.read()['kindle']), ['Your note: try this in spring', '“Soil is patient. So are you.”'])

    def test_a_place_in_german(self):
        self.write('kindle/My Clippings.txt', 'Der See (Karel Marsh)\n- Ihre Notiz auf Seite 8 | Position 80 | Hinzugefügt am Sonntag, 17. März 2024 22:35:00\n\nIns Wasser.\n==========\n')
        (r,) = self.read()['kindle']
        self.assertEqual((r['text'], r['meta']['page'], r['meta']['location']), ('Your note: Ins Wasser.', '8', '80'))

    def test_any_other_text_is_a_document(self):
        self.write('kindle/notes.txt', 'Shopping\n- eggs\n- 2 lemons\n')
        self.assertEqual(set(self.read()), {'imported_documents'})


class Netflix(Case):
    def test_the_profile_list_is_days(self):
        self.write('netflix/NetflixViewingHistory.csv', 'Title,Date\n"Tides: Season 1: ""Low Water""",3/17/24\nThe Lighthouse Year,4/6/24\n')
        self.write('netflix/NetflixViewingHistory (1).csv', 'Title,Date\nHarbor,4/8/24\nThe Lighthouse Year,4/6/24\n')
        self.assertEqual(sorted((r['ts'][:10], r['title']) for r in self.read()['netflix']),
                         [('2024-03-17', 'Tides: Season 1: "Low Water"'), ('2024-04-06', 'The Lighthouse Year'), ('2024-04-08', 'Harbor')])
        self.assertTrue(all(re.fullmatch(r'\d{4}-\d\d-\d\d(T00:00:00)?', r['ts']) for r in Collect.recs['netflix']), 'a day, not a time')

    def test_beside_the_accounts_own_download(self):
        self.add('netflix')
        zipped(self.imports / 'netflix/netflix-report.zip', {'CONTENT_INTERACTION/ViewingActivity.csv':
            'Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country\n'
            'Ada,2024-04-07 02:10:00,01:30:00,,The Lighthouse Year,,TV,01:30:00,01:30:00,US (United States)\n'})
        self.write('netflix/NetflixViewingHistory.csv', 'Title,Date\nThe Lighthouse Year,4/6/24\nHarbor,4/8/24\n')
        self.assertEqual(sorted((r['ts'], r['title']) for r in self.read()['netflix']),
                         [('2024-04-07T02:10:00Z', 'The Lighthouse Year'), ('2024-04-08', 'Harbor')])

    def test_one_play_is_one_day_of_the_list(self):
        self.add('netflix')
        zipped(self.imports / 'netflix/netflix-report.zip', {'CONTENT_INTERACTION/ViewingActivity.csv':
            'Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country\n'
            'Ada,2024-06-15 21:30:00,00:42:00,,Harbor,,TV,00:42:00,00:42:00,US\nAda,2024-06-15 22:30:00,00:02:00,,Harbor,,TV,00:44:00,00:44:00,US\n'})
        self.write('netflix/NetflixViewingHistory.csv', 'Title,Date\nHarbor,6/16/24\nHarbor,6/15/24\nHarbor,6/14/24\n')
        self.assertEqual(sorted(r['ts'] for r in self.read()['netflix']), ['2024-06-14', '2024-06-15T21:30:00Z', '2024-06-15T22:30:00Z', '2024-06-16'])

    def test_someone_elses_watching_isnt_yours(self):
        self.add('netflix')
        zipped(self.imports / 'netflix/netflix-report.zip', {'CONTENT_INTERACTION/ViewingActivity.csv':
            'Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country\n'
            'Sam,2024-05-18 12:00:00,00:42:00,,Harbor Lights,,TV,00:42:00,00:42:00,US\nAda,2024-05-10 12:00:00,00:42:00,,Tides,,TV,00:42:00,00:42:00,US\n'
            'Ada,2024-05-11 12:00:00,00:42:00,,The Lighthouse Year,,TV,00:42:00,00:42:00,US\n'})
        self.write('netflix/NetflixViewingHistory.csv', 'Title,Date\nHarbor Lights,5/19/24\nThe Lighthouse Year,5/11/24\nTides,5/10/24\n')
        self.assertEqual(sorted(r['ts'][:10] for r in self.read()['netflix'] if r['title'] == 'Harbor Lights'), ['2024-05-18', '2024-05-19'])
        self.assertEqual(len(self.read()['netflix']), 4, 'and yours once')

    def test_days_written_day_first(self):
        self.write('netflix/NetflixViewingHistory.csv', 'Title,Date\nHarbor,04/03/2024\nTides,17/03/2024\n')
        self.assertEqual({r['title']: r['ts'][:10] for r in self.read()['netflix']}, {'Harbor': '2024-03-04', 'Tides': '2024-03-17'})


OPML = '''<?xml version="1.0" encoding="utf-8"?>
<opml version="1.0"><head><title>Podcasts</title></head><body><outline text="feeds">
<outline type="rss" text="Night Garden" title="Night Garden" xmlUrl="https://feeds.example.com/night" htmlUrl="https://example.com/night"{more}>{episodes}</outline>
<outline type="rss" text="Paid Show" xmlUrl="https://ada:secretword@feeds.example.com/paid?token=abc123secret"/>
</outline></body></opml>'''


class Podcasts(Case):
    def test_what_you_follow_without_a_private_feeds_key(self):
        self.write('pocket-casts/podcasts.opml', OPML.format(more='', episodes='').replace('Night Garden" title', 'Night &amp; Garden" title'))
        self.write('pocket-casts/podcasts (1).opml', OPML.format(more='', episodes=''))
        recs = self.read()['pocket_casts']
        self.assertEqual(sorted(r['text'] for r in recs), ['Follows Night Garden', 'Follows Paid Show'])
        self.assertNotIn('secret', self.said())

    def test_overcasts_played_episodes(self):
        self.write('overcast-fm/overcast.opml', OPML.format(more=' subscribed="1" overcastAddedDate="2023-01-02T10:00:00Z"', episodes='''
<outline type="podcast-episode" overcastId="11" title="Moths" url="https://example.com/moths" played="1" userUpdatedDate="2024-04-06T12:00:00-04:00" pubDate="2024-04-01T00:00:00Z"/>
<outline type="podcast-episode" overcastId="12" title="Owls" progress="600" userUpdatedDate="2024-04-07T12:00:00Z"/>
<outline type="podcast-episode" overcastId="13" title="Never heard" userUpdatedDate="2024-04-07T12:00:00Z"/>'''))
        recs = {r['title']: r for r in self.read()['overcast_fm']}
        self.assertEqual(set(recs), {'Night Garden', 'Paid Show', 'Moths', 'Owls'})
        self.assertEqual((recs['Moths']['ts'], recs['Moths']['text'], recs['Moths']['thread_name']),
                         ('2024-04-06T16:00:00Z', 'Listened to Moths (Night Garden)', 'Night Garden'))
        self.assertEqual((recs['Owls']['meta']['seconds_in'], recs['Night Garden']['ts']), (600, '2023-01-02T10:00:00Z'))

    def test_xml_that_defines_entities_isnt_read(self):
        self.write('pocket-casts/podcasts.opml', '<!DOCTYPE x [<!ENTITY a "b">]>' + OPML.format(more='', episodes=''))
        self.assertNotIn('pocket_casts', self.read())


class Strong(Case):
    def test_a_workout_is_one_record(self):
        self.write('strong/strong.csv', 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n'
                                        '2024-04-06 18:00:00,Evening,1h 5m,Squat,1,60.0,5,0,0,"felt good","",\n'
                                        '2024-04-06 18:00:00,Evening,1h 5m,Squat,2,62.5,5,0,0,"","",\n'
                                        '2024-04-06 18:00:00,Evening,1h 5m,Plank,1,0,0,0,60,"","",\n')
        self.write('strong/strong (1).csv', 'Date;Workout Name;Exercise Name;Set Order;Weight (kg);Reps;Duration (sec)\n'
                                            '2024-04-08 07:00:00;Morning;Bench;1;40;8;1800\n2024-04-08 07:00:00;Morning;Bench;Rest Timer;;;1800\n')
        recs = {r['title']: r for r in self.read()['strong']}
        self.assertEqual((recs['Evening']['ts'], recs['Evening']['ts_end']), ('2024-04-06T22:00:00Z', '2024-04-06T23:05:00Z'))
        self.assertEqual(recs['Evening']['text'], 'Evening: 1 h 5 min\nSquat: 60 × 5, 62.5 × 5\nPlank: 1 min\nSquat: felt good')
        self.assertEqual(recs['Morning']['text'], 'Morning: 30 min\nBench: 40 kg × 8')


STRAVA = ('Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Filename,Elapsed Time,Distance,Athlete Weight\n'
          '900,"Jun 15, 2024, 1:05:00 PM",{name},Run,,1800,5.0,activities/900.gpx,1800.0,5012.3,61\n')


class Strava(Case):
    def setUp(self):
        super().setUp()
        self.add('strava')

    def test_an_activity_once_as_the_latest_download_has_it(self):
        zipped(self.imports / 'strava/export_1.zip', {'activities.csv': STRAVA.format(name='Lunch Run'), 'activities/900.gpx': '<gpx/>', 'profile.csv': 'Athlete ID\n5\n'})
        zipped(self.imports / 'strava/export_2.zip', {'activities.csv': STRAVA.format(name='River loop') + '901,"Jun 16, 2024, 11:00:00 PM",Dusk,Ride,,60,1,,60.0,900,61\n',
                                                      'activities/900.gpx': '<gpx/>', 'activities/901.fit.gz': b'\x1f\x8b'})
        self.ago('strava/export_1.zip', 3)
        recs = {r['title']: r for r in self.read()['strava']}
        self.assertEqual({t: r['ts'] for t, r in recs.items()}, {'River loop': '2024-06-15T13:05:00Z', 'Dusk': '2024-06-16T23:00:00Z'})
        said = json.dumps(recs)
        self.assertIn('5012.3', said, 'the second Distance, in metres, too')
        self.assertNotIn('Athlete Weight', said)
        self.assertNotIn('gpx', json.dumps(Collect.recs.get('strava_other', [])), 'a track is not a record')

    def test_a_damaged_download_stops_no_other(self):
        zipped(self.imports / 'strava/export_1.zip', {'activities.csv': STRAVA.format(name='River loop')})
        (self.imports / 'strava/export_2.zip').write_bytes(b'PK\x03\x04 cut')
        self.assertEqual(len(self.read()['strava']), 1)


class Whoop(Case):
    def test_times_by_the_days_zone(self):
        self.add('whoop')
        files = {'workouts.csv': 'Cycle start time,Cycle timezone,Workout start time,Workout end time,Duration (min),Activity name,Activity Strain\n'
                                 '2024-04-06 23:10:00,UTC-07:00,2024-04-07 17:00:00,2024-04-07 17:45:00,45,Cycling,11.2\n',
                 'sleeps.csv': 'Cycle start time,Cycle timezone,Sleep onset,Wake onset,Sleep performance %,Nap\n'
                               '2024-04-06 23:10:00,UTC-07:00,2024-04-06 23:10:00,2024-04-07 07:00:00,88,false\n',
                 'physiological_cycles.csv': 'Cycle start time,Cycle timezone,Recovery score %,Day Strain\n2024-04-06 23:10:00,UTC-07:00,71,12.9\n'}
        zipped(self.imports / 'whoop/my_whoop_data_1.zip', files)
        zipped(self.imports / 'whoop/my_whoop_data_2.zip', files)
        self.assertEqual(sorted((r['ts'], r['title'] if 'title' in r else None) for r in self.read()['whoop'] if 'Cycling' in r['text']),
                         [('2024-04-08T00:00:00Z', 'Cycling')])
        self.assertEqual(sorted(r['ts'] for r in Collect.recs['whoop']), ['2024-04-07T06:10:00Z', '2024-04-07T06:10:00Z', '2024-04-08T00:00:00Z'])


class Money(Case):
    def test_ynab_register_and_plan(self):
        self.add('ynab-you-need-a-budget')
        head = '"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"\n'
        row = '"Checking","","{}","Corner Bakery","Everyday: Food","Everyday","Food","rolls",$4.50,$0.00,"Cleared"\n'
        plan = '"Month","Category Group/Category","Category Group","Category","Assigned","Activity","Available"\n"Apr 2024","Everyday: Food","Everyday","Food",$50.00,-$4.50,$45.50\n'
        zipped(self.imports / 'ynab-you-need-a-budget/a.zip', {'YNAB Export - Home - Register.csv': head + row.format('04/06/2024'), 'YNAB Export - Home - Plan.csv': plan})
        zipped(self.imports / 'ynab-you-need-a-budget/b.zip', {'YNAB Export - Home - Register.csv': head + row.format('04/17/2024') + row.format('04/06/2024'),
                                                               'YNAB Export - Home - Plan.csv': plan})
        recs = self.read()['ynab_you_need_a_budget']
        self.assertEqual(sorted(r['ts'][:10] for r in recs), ['2024-04-01', '2024-04-06', '2024-04-17'])
        self.assertEqual({r['title'] for r in recs if r['kind'] == 'transaction'}, {'Corner Bakery'})

    def test_ynab_of_a_country_that_writes_the_day_first(self):
        self.add('ynab-you-need-a-budget')
        self.write('ynab-you-need-a-budget/Heim - Register.tsv', 'Account\tFlag\tDate\tPayee\tMemo\tOutflow\tInflow\tCleared\n'
                                                                'Giro\t\t04.05.2024\tBäcker\t\t4,50€\t0,00€\tCleared\nGiro\t\t17.05.2024\tMarkt\t\t9,00€\t0,00€\tCleared\n')
        self.assertEqual(sorted(r['ts'][:10] for r in self.read()['ynab_you_need_a_budget']), ['2024-05-04', '2024-05-17'])

    def test_mint(self):
        self.add('mint')
        head = '"Date","Description","Original Description","Amount","Transaction Type","Category","Account Name","Labels","Notes"\n'
        self.write('mint/transactions.csv', head + '"3/04/2023","Corner Bakery","CORNER BAKERY 12","4.50","debit","Food","Checking","",""\n')
        self.write('mint/transactions (1).csv', head + '"3/17/2023","Pay","PAYROLL","900.00","credit","Income","Checking","",""\n'
                                                       '"3/04/2023","Corner Bakery","CORNER BAKERY 12","4.50","debit","Food","Checking","",""\n')
        self.assertEqual(sorted((r['ts'][:10], r['title']) for r in self.read()['mint']), [('2023-03-04', 'Corner Bakery'), ('2023-03-17', 'Pay')])


class Google(Case):
    DAILY = 'Date,Move Minutes count,Calories (kcal),Distance (m),Heart Points,Average heart rate (bpm),Max heart rate (bpm),Min heart rate (bpm),Step count\n'

    def test_fit_by_the_day_and_the_session(self):
        session = {'fitnessActivity': 'walking', 'startTime': '2024-04-06T14:00:00Z', 'endTime': '2024-04-06T14:30:00Z', 'duration': '1800s',
                   'aggregate': [{'metricName': 'com.google.step_count.delta', 'intValue': 3000}, {'metricName': 'com.google.distance.delta', 'floatValue': 2100.4}]}
        zipped(self.imports / 'google-takeout/takeout-1.zip', {
            'Takeout/Fit/Daily activity metrics/Daily activity metrics.csv': self.DAILY + '2024-04-06,30,1800,2500.5,20,,,,4000\n2024-04-07,,,,,,,,\n',
            'Takeout/Fit/Daily activity metrics/2024-04-06.csv': 'Start time,End time,Step count\n14:00:00.000-04:00,14:15:00.000-04:00,1500\n',
            'Takeout/Fit/All Sessions/2024-04-06T14_00_00Z_WALKING.json': session})
        zipped(self.imports / 'google-takeout/takeout-2.zip', {
            'Takeout/Fit/Daily activity metrics/Daily activity metrics.csv': self.DAILY + '2024-04-06,45,2100,4100.0,31,80,120,55,6200\n',
            'Takeout/Fit/All Sessions/2024-04-06T14_00_00Z_WALKING.json': session, 'Takeout/Fit/All Sessions/cut.json': '{"fitness'})
        self.ago('google-takeout/takeout-1.zip', 3)
        recs = {r['title']: r for r in self.read()['google_fit']}
        self.assertEqual(set(recs), {'Your day in Google Fit', 'Walking'})
        self.assertEqual((recs['Your day in Google Fit']['ts'], recs['Your day in Google Fit']['meta']['steps']), ('2024-04-06T00:00:00', 6200))
        self.assertEqual((recs['Walking']['ts'], recs['Walking']['text']), ('2024-04-06T14:00:00Z', 'Walking: 30 min, 3,000 steps, 2.1 km'))
        self.assertNotIn('takeout_other', Collect.recs)

    def test_play_store_without_the_phone_or_the_card(self):
        at = '2024-04-06T15:00:00.123Z'
        zipped(self.imports / 'google-takeout/takeout-1.zip', {
            'Takeout/Google Play Store/Installs.json': [{'install': {'doc': {'documentType': 'Android Apps', 'title': 'Tide Table'}, 'firstInstallationTime': '2023-02-01T10:00:00Z',
                                                                     'deviceAttribute': {'model': 'Pixel SECRET', 'carrier': 'SECRET'}}}],
            'Takeout/Google Play Store/Order History.json': [{'orderHistory': {'orderId': 'GPA.SECRET', 'creationTime': at, 'totalPrice': '$4.99', 'tax': '$0.00',
                                                                               'refundAmount': '$0.00', 'billingInstrument': {'displayName': 'Card SECRET'},
                                                                               'billingContact': {'name': 'SECRET'}, 'ipAddress': 'SECRET',
                                                                               'lineItem': [{'doc': {'documentType': 'Android Apps', 'title': 'Star Map'}, 'quantity': '1'}]}}],
            'Takeout/Google Play Store/Purchase History.json': [{'purchaseHistory': {'invoicePrice': '$4.99', 'paymentMethodTitle': 'Card SECRET', 'purchaseTime': at,
                                                                                    'doc': {'documentType': 'Android Apps', 'title': 'Star Map'}}}]})
        recs = self.read()['google_play']
        self.assertEqual([(r['kind'], r['text'], r['ts'][:19]) for r in recs],
                         [('app', 'Installed Tide Table', '2023-02-01T10:00:00'), ('purchase', 'Bought Star Map for $4.99', '2024-04-06T15:00:00')])
        self.assertNotIn('SECRET', self.said())

    def test_hangouts_with_google_chats_messages(self):
        def event(i, who, us, text):
            return {'event_id': i, 'sender_id': {'gaia_id': who, 'chat_id': who}, 'timestamp': us, 'event_type': 'REGULAR_CHAT_MESSAGE',
                    'chat_message': {'message_content': {'segment': [{'type': 'TEXT', 'text': text}]}}}
        chats = {'conversations': [{'conversation': {'conversation_id': {'id': 'c1'}, 'conversation': {
            'id': {'id': 'c1'}, 'type': 'STICKY_ONE_TO_ONE', 'self_conversation_state': {'self_read_state': {'participant_id': {'gaia_id': '1', 'chat_id': '1'}}},
            'participant_data': [{'id': {'gaia_id': '1', 'chat_id': '1'}, 'fallback_name': 'Ada Lovelace'}, {'id': {'gaia_id': '2', 'chat_id': '2'}, 'fallback_name': 'Mira Sol'}]}},
            'events': [event('e1', '1', '1712426400000000', 'Kite at noon?'), event('e2', '2', '1712426460000000', 'Yes'),
                       {'event_id': 'e3', 'sender_id': {'gaia_id': '2'}, 'timestamp': '1712426470000000', 'event_type': 'HANGOUT_EVENT'}]}]}
        zipped(self.imports / 'google-takeout/takeout-1.zip', {'Takeout/Hangouts/Hangouts.json': chats})
        zipped(self.imports / 'google-takeout/takeout-2.zip', {'Takeout/Hangouts/Hangouts.json': chats})
        self.assertEqual([(r['ts'], r['author'], r['is_me'], r['text'], r['thread_name']) for r in self.read()['google_chat']],
                         [('2024-04-06T18:00:00Z', 'Ada Lovelace', True, 'Kite at noon?', 'Mira Sol'), ('2024-04-06T18:01:00Z', 'Mira Sol', False, 'Yes', 'Mira Sol')])
        # One of them that Google carried over to Google Chat: kept once, as Chat has it.
        zipped(self.imports / 'google-takeout/takeout-3.zip', {'Takeout/Google Chat/Groups/DM x/messages.json': {'messages': [
            {'creator': {'name': 'Mira Sol', 'email': 'mira@example.com'}, 'created_date': 'Saturday, April 6, 2024 at 6:01:00\u202fPM UTC', 'text': 'Yes', 'message_id': 'x/1/1'}]}})
        self.assertEqual(sorted(r['text'] for r in self.read()['google_chat']), ['Kite at noon?', 'Yes'])

    def test_contacts_as_csv(self):
        self.write('google-contacts/contacts.csv', 'First Name,Middle Name,Last Name,Nickname,Organization Name,Birthday,Notes,Labels,E-mail 1 - Label,E-mail 1 - Value,'
                                                   'Phone 1 - Label,Phone 1 - Value\nMira,,Sol,,Harbor Lab,,met at the pier,* myContacts,* Home,mira@example.com,Mobile,+1 555-010-0100\n')
        recs = self.read()['google_contacts']
        self.assertEqual(len(recs), 1)
        self.assertIn('Mira Sol', recs[0]['title'])
        self.assertIn('mira@example.com', json.dumps(recs[0]))

    def test_an_event_that_says_how_long_it_is(self):
        self.write('google-calendar/Harbor.ics', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1@example.com\nDTSTART:20240406T220000Z\nDURATION:PT1H30M\nSUMMARY:Kite club\nEND:VEVENT\n'
                                                 'BEGIN:VEVENT\nUID:2@example.com\nDTSTART;VALUE=DATE:20240407\nDURATION:P2D\nSUMMARY:Fair\nEND:VEVENT\nEND:VCALENDAR\n')
        recs = {r['title']: r for rs in self.read().values() for r in rs}
        self.assertEqual((recs['Kite club']['ts'], recs['Kite club']['ts_end']), ('2024-04-06T22:00:00Z', '2024-04-06T23:30:00Z'))
        self.assertTrue(recs['Fair']['ts_end'].startswith('2024-04-09'), recs['Fair'])

    def test_an_unzipped_takeouts_mail_in_another_language(self):
        self.write('Takeout 3/Gmail/Alle Nachrichten einschließlich Spam.mbox',
                   'From 1@xxx Sat Apr 06 12:00:00 +0000 2024\nMessage-ID: <m1@example.com>\nFrom: Mira Sol <mira@example.com>\nTo: ada@example.com\n'
                   'Subject: Kite\nDate: Sat, 06 Apr 2024 12:00:00 +0000\n\nSee you at noon.\n')
        self.assertEqual([r['title'] for r in self.read()['gmail']], ['Kite'])


BOOK = {
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'
                                  '<Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    'xl/styles.xml': '<styleSheet xmlns="{m}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd&quot; at &quot;hh:mm"/></numFmts>'
                     '<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="46"/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml': '<sst xmlns="{m}"><si><t>Date</t></si><si><t>Note</t></si><si><r><t>Red </t></r><r><t>kite</t></r></si><si><t>Miles</t></si></sst>',
}


def book(sheets, date1904=''):
    m = spreadsheets.XL.strip('{}')
    names = ''.join(f'<sheet name="{n}" sheetId="{i}" r:id="rId{i}"/>' for i, n in enumerate(sheets, 1))
    parts = {k: v.replace('{m}', m) for k, v in BOOK.items()}
    parts['xl/workbook.xml'] = f'<workbook xmlns="{m}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">{date1904}<sheets>{names}</sheets></workbook>'
    for i, rows in enumerate(sheets.values(), 1):
        parts[f'xl/worksheets/sheet{i}.xml'] = f'<worksheet xmlns="{m}"><sheetData>' + ''.join(f'<row>{r}</row>' for r in rows) + '</sheetData></worksheet>'
    return parts


TRIPS = ['<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>3</v></c>',
         '<c r="A2" s="1"><v>45388</v></c><c r="B2" t="s"><v>2</v></c><c r="D2"><v>3.3000000000000003</v></c>',
         '<c r="A3" s="2"><v>45389.75</v></c><c r="B3" t="inlineStr"><is><t>Blue moon</t></is></c><c r="D3" t="str"><f>1+1</f><v>2</v></c>']


class Spreadsheets(Case):
    def test_rows_as_a_csv_s_are(self):
        zipped(self.imports / 'skylark/trips.xlsx', book({'Trips': TRIPS}))
        recs = self.read()['skylark_other']
        self.assertEqual([(r['ts'], r['text']) for r in recs], [('2024-04-06T00:00:00', 'trips: Date: 2024-04-06; Note: Red kite; Miles: 3.3'),
                                                               ('2024-04-07T22:00:00Z', 'trips: Date: 2024-04-07 18:00:00; Note: Blue moon; Miles: 2')])

    def test_two_sheets_and_a_later_copy(self):
        zipped(self.imports / 'skylark/trips.xlsx', book({'Trips': TRIPS, 'Walks': TRIPS[:2]}))
        zipped(self.imports / 'skylark/trips (1).xlsx', book({'Trips': TRIPS, 'Walks': TRIPS}))
        self.assertEqual(sorted(r['title'] for r in self.read()['skylark_other']), ['Trips', 'Trips', 'Walks', 'Walks'])

    def test_one_in_drive_is_a_document(self):
        zipped(self.imports / 'google-takeout/Takeout/Drive/Trips.xlsx', book({'Trips': TRIPS}))
        recs = self.read()
        self.assertEqual(set(recs), {'imported_documents'})
        self.assertEqual(recs['imported_documents'][0]['text'], 'Sheet: Trips\nDate | Note | Miles\n2024-04-06 | Red kite | 3.3\n2024-04-07 18:00:00 | Blue moon | 2')

    def test_dates_of_an_old_macs_and_lengths(self):
        def of(rows, **how):
            b = io.BytesIO()
            with zipfile.ZipFile(b, 'w') as z:
                for k, v in book({'S': rows}, **how).items():
                    z.writestr(k, v)
            return spreadsheets.sheets(b.getvalue())[0][1]
        self.assertEqual(of(['<c s="1"><v>43926</v></c><c s="3"><v>1.0625</v></c><c><v>1</v></c>'], date1904='<workbookPr date1904="1"/>'), [['2024-04-06', '25:30:00', '1']])
        self.assertEqual(of(['<c s="1"><v>1</v></c><c s="1"><v>-4</v></c><c t="e"><v>#REF!</v></c><c s="99"><v>45388</v></c>']), [['1900-01-01', '-4', '45388']])

    def test_one_that_cant_be_read_stops_no_other(self):
        self.write('skylark/a.xlsx', b'PK\x03\x04 cut')
        zipped(self.imports / 'skylark/b.xlsx', {**book({'Trips': TRIPS}), 'xl/sharedStrings.xml': '<!DOCTYPE x [<!ENTITY a "b">]><sst/>'})
        self.write('skylark/c.csv', 'Date,Note\n2024-06-15,Red kite\n')
        self.assertEqual([r['text'] for r in self.read()['skylark_other']], ['c: Date: 2024-06-15; Note: Red kite'])


class Sources(Case):
    def test_a_source_goes_when_its_download_does(self):
        def ledger():
            es, used, kept = imports.entries(), set(), {}
            Collect.recs = {}
            for parser in imports.PARSERS:
                parser(es, Kept, used)
            with patch.object(imports, 'read_manifest', lambda: {'lichess': {'parser': 'connectors/imports.py:chess_games'}}), \
                    patch.object(imports, 'write_manifest', kept.update), patch.object(imports, 'record_left_out', lambda *a: None), \
                    patch.object(imports, 'remember_mailboxes', lambda m: None):
                imports.unclaimed_ledger(es, used)
            return set(kept)
        p = self.write('lichess/all.pgn', LICHESS)
        self.assertIn('lichess', ledger())
        p.unlink()
        self.assertNotIn('lichess', ledger())

    def test_a_file_sent_in_a_chat_isnt_mixed_in_with_the_chat(self):
        self.write('whatsapp/game.pgn', GAME)
        self.assertEqual(set(self.read()), {'whatsapp_other'})


if __name__ == '__main__':
    unittest.main()
