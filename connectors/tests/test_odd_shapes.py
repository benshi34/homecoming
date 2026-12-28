"""Downloads in shapes the readers weren't made for: tables without a header, in other encodings, with columns of one name;
dates of every sort; damaged and renamed files; a second, longer download. Found by handing the app made-up files; all invented.

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_data_integrity import Base, Collect, zipped  # noqa: E402

import email_parse  # noqa: E402
import imports  # noqa: E402
import tables  # noqa: E402


class Tables(unittest.TestCase):
    def rows(self, text):
        return tables.table(text)[0]

    def test_a_table_without_a_header_keeps_its_first_row(self):
        self.assertEqual(self.rows('2024-06-15,Red kite\n2024-06-16,Blue moon\n'),
                         [{'Column 1': '2024-06-15', 'Column 2': 'Red kite'}, {'Column 1': '2024-06-16', 'Column 2': 'Blue moon'}])

    def test_columns_of_one_name_or_none_are_all_kept(self):
        self.assertEqual(self.rows('Date,Note,Note\n2024-06-15,Red kite,Blue moon\n'), [{'Date': '2024-06-15', 'Note': 'Red kite', 'Note (2)': 'Blue moon'}])
        self.assertEqual(list(self.rows('Date,,\n2024-06-15,Red kite,Blue moon\n')[0].values()), ['2024-06-15', 'Red kite', 'Blue moon'])

    def test_a_table_apart_by_semicolons_with_a_line_break_in_a_cell(self):
        got = self.rows('Date;Montant;Libellé\n15/06/2024;12,50;"Café\navec Mira"\n16/06/2024;7,00;Fleurs\n')
        self.assertEqual([(r['Montant'], r['Libellé']) for r in got], [('12,50', 'Café\navec Mira'), ('7,00', 'Fleurs')])

    def test_a_first_row_that_only_sounds_like_a_header_is_a_row(self):
        self.assertEqual(self.rows('Marin Hill,First date at the pier\nPia Fern,Tea in the park\n')[0], {'Column 1': 'Marin Hill', 'Column 2': 'First date at the pier'})
        self.assertEqual(self.rows('Marin Hill,First date\nPia Fern,Tea\n')[0], {'Column 1': 'Marin Hill', 'Column 2': 'First date'})
        self.assertEqual(self.rows('Mira Bay,Quiet blue lantern\n'), [{'Column 1': 'Mira Bay', 'Column 2': 'Quiet blue lantern'}], 'the only row')
        self.assertEqual(self.rows('Kite\n'), [{'Column 1': 'Kite'}], 'the only cell')
        self.assertEqual(self.rows('Titel,Datum\n'), [], 'an empty table')

    def test_a_header_over_words_alone(self):
        self.assertEqual(self.rows('Front,Back\nCloud,Nube\nDay,Día\n'), [{'Front': 'Cloud', 'Back': 'Nube'}, {'Front': 'Day', 'Back': 'Día'}])
        self.assertEqual(self.rows('Title,Director\nBlue Moon,Mira Bay\n'), [{'Title': 'Blue Moon', 'Director': 'Mira Bay'}])
        self.assertEqual(self.rows('Order date,Shipped,Thing bought\n2024-01-01,,Lamp\n,,Kite\n')[1]['Thing bought'], 'Kite')

    def test_older_files_in_other_alphabets(self):
        for enc, text in (('gb18030', '日期,说明\n2024-06-15,北京\n'), ('cp932', 'Date,Note\n2024-06-15,京都\n'), ('cp932', '日付,摘要\n2024-06-15,ｺﾝﾋﾞﾆ ｾﾌﾞﾝ\n'),
                          ('big5', '日期,說明\n2024-06-15,今天去海邊走路\n'), ('cp949', '날짜,내용\n2024-06-15,오늘은 바다에 갔다 이것은 좋다\n'),
                          ('cp1251', 'Дата,Описание\n2024-06-15,Привет и пока\n'), ('cp1252', 'Date,Note\n2024-06-15,Café à Orléans – “très” élevé\n')):
            self.assertEqual(tables.decoded(text.encode(enc)), text, enc)

    def test_encodings(self):
        for enc in ('utf-8', 'utf-8-sig', 'utf-16', 'cp1252'):
            self.assertIn('Café', tables.decoded('Note\nCafé\n'.encode(enc)), enc)
        for words in ('A ação começa amanhã.', 'Descrição;Situação\nTransferência;Não', 'Niño, corazón y años'):
            self.assertEqual(tables.decoded(words.encode('cp1252')), words, 'two accents side by side in a word')


class Everything(Base):
    def setUp(self):
        super().setUp()
        p = patch.object(imports, 'CORPUS', self.root / 'corpus')
        p.start()
        self.addCleanup(p.stop)

    def run_all(self):
        """Every reader, one after another, as a real import does it."""
        writers, es, used = {}, imports.entries(), set()
        for state in (imports._DOCS_READ, imports.PHOTOS_READ, imports.MAPPED):
            state.clear()
        for parser in imports.PARSERS:
            parser(es, lambda s: writers.setdefault(s, Collect(s)), used)


class Leftovers(Everything):
    def others(self, name='skylark_other'):
        return Collect.recs.get(name, [])

    def test_when_a_row_happened(self):
        self.write('skylark/a.csv', 'Runtime_ms,Date\n1704067200,2025-07-06\n')
        self.write('skylark/b.json', json.dumps([{'date': '2024-06-15 03:45 PM'}, {'date': '2024-02-31'}, {'date': 'Jun 15, 2024'}]))
        self.write('skylark/c.csv', 'Date,Note\n03/04/2024,x\n13/04/2024,y\n')  # 13 can't be a month: day first
        self.run_all()
        at = {r['text']: r.get('ts') for r in self.others()}
        self.assertEqual(at['a: Runtime_ms: 1704067200; Date: 2025-07-06'], '2025-07-06T00:00:00')
        self.assertEqual(at['b: date: 2024-06-15 03:45 PM'], '2024-06-15T19:45:00Z')
        self.assertIsNone(at['b: date: 2024-02-31'], 'a day there never was')
        self.assertEqual(at['b: date: Jun 15, 2024'], '2024-06-15T00:00:00')
        self.assertEqual(at['c: Date: 03/04/2024; Note: x'], '2024-04-03T00:00:00')

    def test_a_rows_own_time_before_its_days(self):
        self.write('skylark/workouts.csv', 'Cycle start time,Cycle end time,Workout start time,Activity name\n2024-04-05 22:10:00,2024-04-06 22:15:00,2024-04-06 15:30:00,Running\n')
        self.write('skylark/sleeps.csv', 'Cycle start time,Cycle end time,Sleep onset,Wake onset\n2024-04-05 22:10:00,2024-04-06 22:15:00,2024-04-05 23:00:00,2024-04-06 07:00:00\n')
        self.run_all()
        self.assertEqual({r['title']: r['ts'] for r in self.others()}, {'workouts': '2024-04-06T19:30:00Z', 'sleeps': '2024-04-06T03:00:00Z'})

    def test_one_file_that_cant_be_read_stops_no_other(self):
        deep = '{"a":' * 997 + '1' + '}' * 997
        zipped(self.imports / 'skylark/x.zip', {'a.csv': 'Date,Note\n2024-06-15,Red kite\n', 'b.json': deep, 'c.csv': 'Date,Note\n2024-06-16,Blue moon\n',
                                                'd.json': '{"cut": '})
        zipped(self.imports / 'skylark/photos.zip', {'A.JPG': b'\xff\xd8a', 'Scan-2024-02-30-001.JPG': b'\xff\xd8b', 'C.JPG': b'\xff\xd8c'})
        self.run_all()
        self.assertEqual({r['text'] for r in self.others()} & {'a: Date: 2024-06-15; Note: Red kite', 'c: Date: 2024-06-16; Note: Blue moon'},
                         {'a: Date: 2024-06-15; Note: Red kite', 'c: Date: 2024-06-16; Note: Blue moon'})
        self.assertEqual(len(self.others('skylark_files')), 3, 'a name with numbers that are no day is only a name')

    def test_a_damaged_file_is_named_until_a_good_copy_is_read(self):
        def damaged():
            Collect.recs = {}
            imports._UNREAD.clear()
            es, used, writers, kept = imports.entries(), set(), {}, {}
            for parser in imports.PARSERS:
                parser(es, lambda s: writers.setdefault(s, Collect(s)), used)
            with patch.object(imports, 'read_manifest', dict), patch.object(imports, 'write_manifest', kept.update), \
                    patch.object(imports, 'record_left_out', lambda *a: None), patch.object(imports, 'remember_mailboxes', lambda m: None):
                imports.unclaimed_ledger(es, used)
            return [n for g in kept['_imports_unclaimed'] for n in g.get('damaged', [])]
        self.write('skylark/notes.json', '{"cut": ')
        self.assertEqual(damaged(), ['notes.json'])
        self.write('skylark/notes (1).json', '[{"text": "Red kite"}]')
        self.assertEqual(damaged(), [])

    def test_a_later_download_adds_what_is_new(self):
        zipped(self.imports / 'skylark/one.zip', {'Journal.csv': 'Date,Note\n2024-06-15,Red kite\n'})
        zipped(self.imports / 'skylark/two.zip', {'Journal.csv': 'Date,Note\n2024-06-16,Blue moon\n2024-06-15,Red kite\n'})
        self.run_all()
        self.assertEqual(sorted(r['text'] for r in self.others()), ['Journal: Date: 2024-06-15; Note: Red kite', 'Journal: Date: 2024-06-16; Note: Blue moon'])

    def test_who_wrote_a_message_is_not_always_you(self):
        self.write('skylark/people.json', json.dumps([{'author': 'Mira', 'text': 'Red kite'}, {'author': 'Ada Lovelace', 'text': 'Blue moon'},
                                                      {'from': 'Garden', 'to': 'Lab'}]))
        self.run_all()
        self.assertEqual([(r['author'], r.get('is_me')) for r in self.others()], [('Mira', False), ('me', True), ('me', None)])

    def test_someone_elses_conversations_json_is_kept(self):
        self.write('character_ai/conversations.json', json.dumps([{'character': 'Sage', 'messages': [{'text': 'Red kite'}]}]))
        self.run_all()
        self.assertEqual(len(self.others('character_ai_other')), 1)

    def test_a_zip_without_its_ending(self):
        zipped(self.imports / 'skylark/download.bin', {'notes.csv': 'Date,Note\n2024-06-15,Red kite\n'})
        self.run_all()
        self.assertEqual(len(self.others()), 1)


class Services(Everything):
    def test_chatgpt_in_numbered_parts(self):
        def chat(i, text):
            return {'id': i, 'title': i, 'create_time': 1700000000, 'current_node': 'b', 'mapping': {
                'a': {'id': 'a', 'parent': None, 'message': None},
                'b': {'id': 'b', 'parent': 'a', 'message': {'id': i + 'm', 'author': {'role': 'user'}, 'create_time': 1700000000,
                                                            'content': {'content_type': 'text', 'parts': [text]}}}}}
        zipped(self.imports / 'chatgpt/x.zip', {'conversations-000.json': [chat('c1', 'Red kite')], 'conversations-001.json': [chat('c2', 'Blue moon')]})
        self.run_all()
        self.assertEqual({r['text'] for r in Collect.recs['chatgpt']}, {'Red kite', 'Blue moon'})

    def test_spotify_keeps_plays_the_long_history_lacks(self):
        long = [{'ts': '2024-03-17T21:30:20Z', 'ms_played': 180000, 'master_metadata_track_name': 'Tides', 'master_metadata_album_artist_name': 'Sol'}]
        year = [{'endTime': '2024-01-05 10:00', 'artistName': 'Lune', 'trackName': 'Only in January', 'msPlayed': 60000},
                {'endTime': '2024-03-17 21:30', 'artistName': 'Sol', 'trackName': 'Tides', 'msPlayed': 180000}]
        zipped(self.imports / 'spotify/x.zip', {'Streaming_History_Audio_2024_1.json': long, 'Streaming_History_Audio_2023_0.json': '[{"ts": "2023',
                                                'StreamingHistory_music_0.json': year})
        self.run_all()
        self.assertEqual(sorted(r['title'] for r in Collect.recs['spotify']), ['Only in January', 'Tides'])

    def test_spotify_a_play_is_replaced_only_by_one_that_says_as_much(self):
        song = lambda ts, name, who, ms=180000: {'ts': ts, 'ms_played': ms, 'master_metadata_track_name': name, 'master_metadata_album_artist_name': who}  # noqa: E731
        long = [song('2024-03-01T10:00:20Z', 'Tides', 'Sol'), song('2024-03-02T10:00:20Z', None, None), song('2024-03-03T10:00:20Z', 'Harbor', None),
                song('2024-03-09T10:00:20Z', 'Lanterns (Remastered)', 'Lune', 181000), song('2024-03-20T10:00:20Z', 'Tides', 'Sol')]
        year = [{'endTime': f'2024-03-{day:02d} 10:00', 'artistName': who, 'trackName': name, 'msPlayed': ms}
                for day, name, who, ms in ((1, 'Tides', 'Sol', 180000), (2, 'Painted Sky', 'Sol', 180000), (3, 'Harbor', 'Mira', 180000), (5, 'Tides', 'Sol', 70000),
                                           (9, 'Lanterns', 'Lune', 181000))]
        zipped(self.imports / 'spotify/x.zip', {'Streaming_History_Audio_2024_1.json': long, 'StreamingHistory_music_0.json': year})
        zipped(self.imports / 'spotify/y.zip', {'StreamingHistory_music_0.json': year})  # and Account data again
        self.run_all()
        self.assertEqual(sorted((r['ts'][8:10], r['title'], r['meta'].get('artist')) for r in Collect.recs['spotify']),
                         [('01', 'Tides', 'Sol'), ('02', 'Painted Sky', 'Sol'), ('03', 'Harbor', 'Mira'), ('05', 'Tides', 'Sol'), ('09', 'Lanterns (Remastered)', 'Lune'),
                          ('20', 'Tides', 'Sol')])

    def test_spotify_two_songs_as_long_as_each_other_are_two(self):
        song = lambda ts, name, ms: {'ts': ts, 'ms_played': ms, 'master_metadata_track_name': name, 'master_metadata_album_artist_name': 'Sol'}  # noqa: E731
        long = [song('2024-03-17T11:59:55Z', 'Rain on Mars', 30000), song('2024-03-18T10:00:20Z', 'Night Boat', 183427)]
        year = [{'endTime': end, 'artistName': 'Sol', 'trackName': name, 'msPlayed': ms}
                for end, name, ms in (('2024-03-17 12:00', 'Under the Ice', 30000), ('2024-03-18 10:00', 'The Ferry', 183427))]
        zipped(self.imports / 'spotify/x.zip', {'Streaming_History_Audio_2024_1.json': long, 'StreamingHistory_music_0.json': year})
        self.run_all()
        self.assertEqual(sorted(r['title'] for r in Collect.recs['spotify']), ['Night Boat', 'Rain on Mars', 'Under the Ice'], 'one renamed since is one')

    def test_spotify_two_artists_songs_of_one_name(self):
        self.write('spotify/StreamingHistory_music_0.json', json.dumps([
            {'endTime': '2024-03-17 21:30', 'artistName': a, 'trackName': 'Tides', 'msPlayed': 15000} for a in ('Sol', 'Lune')]))
        self.run_all()
        self.assertEqual([r['meta']['artist'] for r in Collect.recs['spotify']], ['Sol', 'Lune'])

    def test_zoom_recording_from_the_web(self):
        self.write('zoom/GMT20240317-213000_Recording.transcript.vtt', 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nAda Lovelace: Red kite\n')
        self.run_all()
        [r] = Collect.recs['zoom']
        self.assertEqual((r['ts'], r['title'], r['text']), ('2024-03-17T21:30:00Z', 'Zoom recording', 'Ada Lovelace: Red kite'))

    def test_notion_pages_dated_in_french(self):
        i = '0123456789abcdef0123456789abcdef'
        zipped(self.imports / 'notion/Export-12345678-1234-4000-8000-123456789abc.zip', {
            f'Notes {i}.md': '# Notes\n\nCreated time: January 1, 2020 2:00 PM\n\nJournal',
            f'Notes {i}/Port {i[::-1]}.md': '# Port\n\nCréé le: 17 mars 2024 22:30\n\nLe port'})
        self.run_all()
        self.assertEqual({r['title']: r['ts'] for r in Collect.recs['notion_export']}, {'Notes': '2020-01-01T19:00:00Z', 'Port': '2024-03-18T02:30:00Z'})

    def test_calendar_in_a_windows_zone(self):
        self.write('outlook/calendar.ics', '\r\n'.join(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:1', 'SUMMARY:Tea', 'DTSTART;TZID=Tokyo Standard Time:20240615T090000',
                                                        'DTEND;TZID=Tokyo Standard Time:20240615T100000', 'END:VEVENT', 'END:VCALENDAR']))
        self.run_all()
        [r] = Collect.recs['outlook_calendar']
        self.assertEqual((r['ts'], r['ts_end']), ('2024-06-15T00:00:00Z', '2024-06-15T01:00:00Z'))

    def test_a_repeating_event_says_so_and_one_called_off_keeps_its_day(self):
        event = lambda *lines: '\r\n'.join(['BEGIN:VEVENT', *lines, 'END:VEVENT'])  # noqa: E731
        file = lambda *events: '\r\n'.join(['BEGIN:VCALENDAR', *events, 'END:VCALENDAR'])  # noqa: E731
        self.write('outlook/a.ics', file(event('UID:1', 'SUMMARY:Choir', 'DTSTART:20240101T190000Z', 'RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20240305T000000Z'),
                                         event('UID:2', 'SEQUENCE:0', 'SUMMARY:Dentist', 'DTSTART:20240202T190000Z', 'DTEND:20240202T200000Z')))
        self.write('outlook/b.ics', file('METHOD:CANCEL', event('UID:2', 'SEQUENCE:1', 'SUMMARY:Dentist')))
        self.run_all()
        got = {r['title']: r for r in Collect.recs['outlook_calendar']}
        self.assertIn('Repeats every 2 weeks until Mar 5, 2024', got['Choir']['text'])
        self.assertEqual((got['Canceled: Dentist']['ts'], got['Canceled: Dentist']['ts_end']), ('2024-02-02T19:00:00Z', '2024-02-02T20:00:00Z'))
        self.assertEqual(len(got), 2)


class Mail(unittest.TestCase):
    def test_a_blank_plain_part_leaves_the_html(self):
        from email import message_from_string, policy
        msg = message_from_string('Subject: Hi\nMIME-Version: 1.0\nContent-Type: multipart/alternative; boundary=x\n\n--x\nContent-Type: text/plain\n\n   \n'
                                  '--x\nContent-Type: text/html\n\n<p>Tuesday at <b>2 pm</b></p>\n--x--\n', policy=policy.default)
        self.assertEqual(' '.join(email_parse.body_text(msg).split()), 'Tuesday at 2 pm')

    def test_an_answer_between_the_quoted_lines_is_kept(self):
        said = email_parse.own_words('On Mon, Mar 4, 2024 at 9:00 AM Mira <mira@example.com> wrote:\n> Are you free at 3?\nYes, see you then.\n> Bring the map?\nI will.\n')
        self.assertIn('Yes, see you then.', said)
        self.assertIn('I will.', said)
        self.assertNotIn('Bring the map', said)


if __name__ == '__main__':
    unittest.main()
