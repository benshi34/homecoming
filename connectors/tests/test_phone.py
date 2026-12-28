"""Small synthetic fixtures for phone parsing, decryption, and iLEAPP normalization."""
import importlib.util
import io
import json
import sqlite3
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import common
import calls
import contacts
import health
import ileapp
import imessage
import iphone_backup
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.keywrap import aes_key_wrap


class PhoneTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for name, value in [('NORM', self.root / 'normalized'), ('MANIFEST', self.root / 'manifest.json')]:
            p = patch.object(common, name, value)
            p.start()
            self.addCleanup(p.stop)
        p = patch.object(common, 'code_version', return_value='fixture')
        p.start()
        self.addCleanup(p.stop)
        self.output = redirect_stdout(io.StringIO())
        self.output.__enter__()
        self.addCleanup(self.output.__exit__, None, None, None)

    def db(self, name='fixture.db'):
        con = sqlite3.connect(self.root / name)
        con.row_factory = sqlite3.Row
        self.addCleanup(con.close)
        return con

    def records(self, source):
        return [json.loads(line) for line in (common.NORM / f'{source}.jsonl').read_text().splitlines()]

    def test_encrypted_file_preserves_growth_beyond_manifest_size(self):
        key, class_key = b'k' * 32, b'c' * 32
        data = b'Synthetic contents grew while the backup was running.'
        pad = 16 - len(data) % 16
        enc = Cipher(algorithms.AES(key), modes.CBC(bytes(16))).encryptor()
        encrypted = enc.update(data + bytes([pad]) * pad) + enc.finalize()
        file_id = 'ab' + '0' * 38
        (self.root / 'ab').mkdir()
        (self.root / 'ab' / file_id).write_bytes(encrypted)
        backup = iphone_backup.Backup.__new__(iphone_backup.Backup)
        backup.dir, backup.classes = self.root, {1: {'KEY': class_key}}
        target = self.root / 'decrypted' / 'sample'
        backup.extract(file_id, (1, aes_key_wrap(class_key, key)), 12, target)
        self.assertEqual(target.read_bytes(), data)
        self.assertFalse(target.with_name('sample.part').exists())

    def test_mirror_rejects_absolute_and_parent_paths(self):
        for path in ('/etc/passwd', '../outside', 'Library/../../outside'):
            self.assertFalse(iphone_backup.safe_rel(path))
        self.assertTrue(iphone_backup.safe_rel('Library/SMS/sms.db'))

    def test_calls_merge_phone_and_mac(self):
        cols = '(ZUNIQUE_ID, ZDATE, ZDURATION, ZADDRESS, ZNAME, ZORIGINATED, ZANSWERED, ZCALLTYPE, ZLOCATION)'
        phone, mac = self.db('phone.db'), self.db('mac.db')
        for con in (phone, mac):
            con.execute(f'create table ZCALLRECORD{cols}')
        phone.execute('insert into ZCALLRECORD values ("shared", 700000000, 60, "+15555550100", "Alex", 1, 1, 1, null)')
        mac.execute('insert into ZCALLRECORD values ("shared", 700000000, 60, "+15555550100", "Alex", 1, 1, 1, null)')
        # The two copies give the same call different ids: same number within 5 seconds is the same call.
        mac.execute('insert into ZCALLRECORD values ("mac-id", 700000002, 60, "(555) 555-0100", "Alex", 1, 1, 1, null)')
        mac.execute('insert into ZCALLRECORD values ("mac-only", 700003600, 0, "+15555550100", "Alex", 0, 0, 8, null)')
        names = types.SimpleNamespace(label=lambda x: x)
        written = {}
        with common.Writer('calls', 'fixture', parser='fixture', accumulate=False) as w:
            calls.add_calls(phone, names, w, 'iphone', written)
            calls.add_calls(mac, names, w, 'mac', written)
            self.assertEqual(w.notes['same_call_in_both_copies'], 1)
        rows = self.records('calls')
        self.assertEqual([r['id'] for r in rows], ['shared', 'mac-only'])
        self.assertEqual(rows[0]['meta']['copy'], 'iphone')
        self.assertEqual(rows[1]['meta']['direction'], 'missed')

    def test_imessage_merges_guids_and_supports_older_schema(self):
        def database(name, rows):
            con = self.db(name)
            con.executescript('''
                create table handle(id text);
                create table chat_handle_join(chat_id, handle_id);
                create table chat(guid, style, display_name, chat_identifier);
                create table chat_message_join(message_id, chat_id);
                create table attachment(transfer_name, mime_type, filename, total_bytes);
                create table message_attachment_join(message_id, attachment_id);
                create table message(guid, text, attributedBody, handle_id, is_from_me, date, service,
                  item_type, associated_message_type, associated_message_guid, thread_originator_guid,
                  is_audio_message, balloon_bundle_id);
                insert into handle values ('fixture@example.test');
                insert into chat values ('chat', 45, 'Alex', 'fixture@example.test');
                insert into chat_handle_join values (1,1);
            ''')
            for guid, text in rows:
                cur = con.execute('insert into message values (?,?,null,1,0,700000000,"iMessage",0,0,null,null,0,null)', (guid, text))
                con.execute('insert into chat_message_join values (?,1)', (cur.lastrowid,))
            con.commit()
            return self.root / name
        phone = database('phone.db', [('shared', 'phone copy')])
        mac = database('mac.db', [('shared', 'mac copy'), ('new', 'new message')])
        with patch.object(imessage, 'phone', return_value=phone), \
             patch.object(imessage, 'snapshot_sqlite', return_value=mac), \
             patch.object(imessage, 'Resolver', return_value=types.SimpleNamespace(label=lambda x: 'Alex')):
            imessage.main()
        rows = self.records('imessage')
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['text'], 'phone copy')
        self.assertEqual(rows[1]['meta']['copy'], 'mac')

    MESSAGES = '''
        create table handle(ROWID integer primary key, id text, service text);
        create table chat(ROWID integer primary key, guid text, style int, display_name text, chat_identifier text, service_name text);
        create table chat_handle_join(chat_id int, handle_id int);
        create table chat_message_join(chat_id int, message_id int);
        create table attachment(ROWID integer primary key, transfer_name text, mime_type text, filename text, total_bytes int);
        create table message_attachment_join(message_id int, attachment_id int);
        create table message(ROWID integer primary key, guid text, text text, attributedBody blob, handle_id int, is_from_me int,
          date int, service text, item_type int default 0, associated_message_type int default 0, associated_message_guid text,
          balloon_bundle_id text, cache_has_attachments int default 0, date_edited int default 0, date_retracted int default 0);
    '''
    T = 700000000 * 10 ** 9  # 2023-03, in nanoseconds (iOS 11 on)

    def messages_db(self, name, handles, chats, messages):
        """A Messages database: handles (id, service), chats (guid, style, service, member handle ROWIDs), messages
        (guid, text, handle ROWID, from me, seconds after T, chat ROWID or None for one that has lost its chat, extras)."""
        con = self.db(name)
        con.executescript(self.MESSAGES)
        con.executemany('insert into handle(id, service) values (?, ?)', handles)
        for guid, style, service, members in chats:
            cur = con.execute('insert into chat(guid, style, chat_identifier, service_name) values (?, ?, ?, ?)', (guid, style, guid, service))
            con.executemany('insert into chat_handle_join values (?, ?)', [(cur.lastrowid, h) for h in members])
        for guid, text, handle, me, after, chat, *extra in messages:
            extra = extra[0] if extra else {}
            cols = {'guid': guid, 'text': text, 'handle_id': handle, 'is_from_me': me, 'date': self.T + after * 10 ** 9,
                    'service': extra.pop('service', 'iMessage'), **extra}
            cur = con.execute(f'insert into message({", ".join(cols)}) values ({", ".join("?" * len(cols))})', list(cols.values()))
            if chat:
                con.execute('insert into chat_message_join values (?, ?)', (chat, cur.lastrowid))
        con.commit()
        return self.root / name

    def read_messages(self, phone, mac=None):
        with patch.object(imessage, 'phone', return_value=phone), \
             patch.object(imessage, 'snapshot_sqlite', return_value=mac or self.root / 'no-mac.db'), \
             patch.object(imessage, 'Resolver', return_value=types.SimpleNamespace(label=lambda x: x)):
            imessage.main()
        return {r['id']: r for r in self.records('imessage')}, json.loads(common.MANIFEST.read_text())['imessage'].get('notes', {})

    def test_imessage_gives_a_message_that_lost_its_chat_the_one_it_can_have_been_in(self):
        A, B, C, SHORT, D, E, F, G = range(1, 9)  # handle ROWIDs
        handles = [('+15555550101', 'iMessage'), ('+15555550102', 'iMessage'), ('c@example.test', 'iMessage'), ('22000', 'SMS'),
                   ('+15555550105', 'iMessage'), ('e@example.test', 'iMessage'), ('+15555550107', 'SMS'), ('+15555550108', 'iMessage')]
        chats = [('one-a', 45, 'iMessage', [A]), ('group-abc', 43, 'iMessage', [A, B, C]), ('one-b', 45, 'iMessage', [B]),
                 ('group-bc', 43, 'iMessage', [B, C]), ('one-d', 45, 'iMessage', [D]), ('group-ea', 43, 'iMessage', [E, A]),
                 ('one-f-sms', 45, 'SMS', [F]), ('one-f-imessage', 45, 'iMessage', [F]), ('one-g', 45, 'iMessage', [G])]
        H = 3600
        db = self.messages_db('phone.db', handles, chats, [
            ('m1', 'in its chat', A, 0, 0, 1),
            ('o1', 'from someone in one chat only', D, 0, 30 * H, None),                   # handle: the only 1:1 chat with D, alone
            ('o2', None, A, 0, 200, None, {'associated_message_type': 2000, 'associated_message_guid': 'p:0/m1'}),  # on m1
            ('o3', 'your code is 123456', SHORT, 0, 300, None, {'service': 'SMS'}),         # a short code: left out
            ('o4', 'session one', B, 0, 4 * H, None),                                      # B and C: the smallest chat with both
            ('o5', 'session one too', C, 0, 4 * H + 60, None),
            ('o6', 'my reply', 0, 1, 4 * H + 120, None),                                   # mine, a minute after theirs
            ('o7', 'mine, hours later', 0, 1, 6 * H + 120, None),                          # mine, no orphan within half an hour
            ('o8', 'session two', A, 0, 10 * H, None),                                     # A and B: only group-abc has both
            ('o9', 'session two as well', B, 0, 10 * H + 30, None),
            ('o10', 'from someone only in a group', E, 0, 14 * H, None),                   # handle: E's only chat
            ('o11', 'my answer', 0, 1, 14 * H + 10, None),                                 # mine, with the session E's message decided
            ('o12', 'mine, alone', 0, 1, 18 * H, None),                                    # a session of my own: left out
            ('o13', 'a text from F', F, 0, 22 * H, None, {'service': 'SMS'}),              # two 1:1 chats with F: the SMS one
            # A weekend's group chat since deleted: D and G talk in one session, and no chat has both. D's only chat is a
            # 1:1 with me, but a message in a session with another sender isn't put there on D's account alone.
            ('o14', 'in a group that is gone', D, 0, 26 * H, None),
            ('o15', 'answering D', G, 0, 26 * H + 60, None),
            ('o16', 'me, in the gone group', 0, 1, 26 * H + 120, None),
        ])
        got, notes = self.read_messages(db)
        self.assertEqual(got['m1']['thread'], 'one-a')
        self.assertNotIn('chat_recovered', got['m1']['meta'])
        expected = {'o1': ('one-d', 'handle'), 'o2': ('one-a', 'reaction'), 'o4': ('group-bc', 'session'), 'o5': ('group-bc', 'session'),
                    'o6': ('group-bc', 'session'), 'o8': ('group-abc', 'session'), 'o9': ('group-abc', 'session'),
                    'o10': ('group-ea', 'handle'), 'o11': ('group-ea', 'session'), 'o13': ('one-f-sms', 'session')}
        for guid, (thread, how) in expected.items():
            self.assertEqual((got[guid].get('thread'), got[guid]['meta'].get('chat_recovered')), (thread, how), guid)
        for guid in ('o3', 'o7', 'o12', 'o14', 'o15', 'o16'):
            self.assertNotIn('thread', got[guid], guid)
            self.assertNotIn('chat_recovered', got[guid]['meta'], guid)
        self.assertEqual(got['o4']['participants'], ['+15555550102', 'c@example.test'])
        self.assertEqual(got['o4']['thread_name'], '+15555550102, c@example.test')
        self.assertTrue(got['o4']['meta']['group'])
        self.assertEqual(got['o2']['kind'], 'reaction')
        self.assertEqual(notes, {'without_chat': 6, 'chat_recovered': {'handle': 2, 'reaction': 1, 'session': 7}})

    def test_imessage_keeps_the_copy_that_knows_the_chat(self):
        handles = [('+15555550101', 'iMessage'), ('+15555550102', 'iMessage')]
        chats = [('one-a', 45, 'iMessage', [1]), ('group-ab', 43, 'iMessage', [1, 2]), ('one-b', 45, 'iMessage', [2])]
        H = 3600
        phone = self.messages_db('phone.db', handles, chats, [
            ('known', 'the Mac knows this chat', 1, 0, 0, None),             # lost here (worked out as one-a); the Mac has it in group-ab
            ('guessed', 'both lost it', 2, 0, 5 * H, None),                  # lost on both: this copy's guess stays
            ('alone', 'only the phone has it', 1, 0, 10 * H, None),          # lost, and the Mac has no chat for it either
            ('mine', 'from me, alone', 0, 1, 20 * H, None)])                 # mine, with no orphan near: no chat
        mac = self.messages_db('mac.db', handles, chats, [
            ('known', 'the Mac knows this chat', 1, 0, 0, 2),
            ('guessed', 'both lost it', 2, 0, 5 * H, None),
            ('alone', 'only the phone has it', 1, 0, 10 * H, None),
            ('newer', 'only on the Mac', 1, 0, 15 * H, 1)])
        got, notes = self.read_messages(phone, mac)
        self.assertEqual((got['known']['thread'], got['known']['meta']['copy']), ('group-ab', 'mac'))
        self.assertNotIn('chat_recovered', got['known']['meta'])
        self.assertEqual((got['guessed']['thread'], got['guessed']['meta']['copy'], got['guessed']['meta']['chat_recovered']), ('one-b', 'iphone', 'session'))
        self.assertEqual((got['alone']['thread'], got['alone']['meta']['copy'], got['alone']['meta']['chat_recovered']), ('one-a', 'iphone', 'session'))
        self.assertEqual((got['mine'].get('thread'), got['mine']['meta']['copy']), (None, 'iphone'))
        self.assertEqual((got['newer']['thread'], got['newer']['meta']['copy']), ('one-a', 'mac'))
        self.assertEqual(notes, {'without_chat': 1, 'chat_recovered': {'mac': 1, 'session': 2}})

    def test_imessage_a_message_edited_or_unsent_since_the_backup_says_what_it_says_now(self):
        handles, chats = [('+15555550101', 'iMessage')], [('one-a', 45, 'iMessage', [1])]
        later = lambda s: self.T + s * 10 ** 9
        phone = self.messages_db('phone.db', handles, chats, [
            ('edited', 'See you at 5', 1, 0, 0, 1),
            ('unsent', 'A secret', 1, 0, 60, 1),
            ('on-phone', 'Edited on the phone', 1, 0, 120, 1, {'date_edited': later(200)}),   # the Mac hasn't caught up
            ('twice', 'Second try', 1, 0, 180, 1, {'date_edited': later(200)}),
            ('lost-here', 'Before', 1, 0, 240, None)])                                         # the Mac knows its chat, and the edit
        con = self.db('phone.db')
        con.execute("insert into attachment values (1, 'IMG_1.jpeg', 'image/jpeg', 'IMG_1.jpeg', 4)")
        con.execute('insert into message_attachment_join values (2, 1)')
        con.commit()
        mac = self.messages_db('mac.db', handles, chats, [
            ('edited', 'See you at 6', 1, 0, 0, None, {'date_edited': later(300)}),            # and the Mac has lost its chat
            ('unsent', None, 1, 0, 60, 1, {'date_retracted': later(90)}),
            ('on-phone', 'As it was', 1, 0, 120, 1),
            ('twice', 'Third try', 1, 0, 180, 1, {'date_edited': later(400)}),
            ('lost-here', 'After', 1, 0, 240, 1, {'date_edited': later(300)})])
        got, notes = self.read_messages(phone, mac)
        self.assertEqual({k: r['text'] for k, r in got.items()}, {
            'edited': 'See you at 6', 'unsent': '[unsent message]', 'on-phone': 'Edited on the phone', 'twice': 'Third try', 'lost-here': 'After'})
        self.assertEqual({r['thread'] for r in got.values()}, {'one-a'}, 'and each keeps the chat one of the copies knows')
        self.assertEqual(got['twice']['meta']['edited'], common.from_apple(later(400)))
        self.assertIn('unsent', got['unsent']['meta'])
        self.assertNotIn('attachments', got['unsent']['meta'], 'what was attached is gone with it')

    def test_imessage_attachment_markers_never_reach_the_text(self):
        def typedstream(text):  # the part of an NSAttributedString typedstream decode_attributed_body reads
            data = text.encode()
            return b'\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01+' + bytes([len(data)]) + data + b'\x86\x84\x02iI\x01\x01\x92'
        game = 'com.apple.messages.MSMessageExtensionBalloonPlugin:EWFNLB79LQ:com.gamerdelights.gamepigeon.ext'
        other = 'com.apple.messages.MSMessageExtensionBalloonPlugin:ABCDEF1234:com.example.CoolThing.MessagesExtension'
        db = self.messages_db('phone.db', [('+15555550101', 'iMessage')], [('one-a', 45, 'iMessage', [1])], [
            ('photo', None, 1, 0, 0, 1, {'attributedBody': typedstream('\ufffd\ufffc'), 'cache_has_attachments': 1}),
            ('photo-and-words', '\ufffd\ufffcLook at this', 1, 0, 60, 1, {'cache_has_attachments': 1}),
            ('game', '\ufffd', 1, 0, 120, 1, {'balloon_bundle_id': game}),
            ('app', '\ufffd', 0, 1, 180, 1, {'balloon_bundle_id': other}),
            ('gone', '\ufffd', 1, 0, 240, 1, {'cache_has_attachments': 1}),
            ('words', None, 1, 0, 300, 1, {'attributedBody': typedstream('Just words \ufffd here')}),
            # A lost attachment: its place in the body (with the transfer attribute), but no attachment row and no count
            ('lost', '\ufffc', 1, 0, 360, 1, {'attributedBody': typedstream('\ufffc') + b'__kIMFileTransferGUIDAttributeName'}),
            ('blank', '\n', 1, 0, 420, 1, {}),
        ])
        con = self.db('phone.db')
        con.execute("insert into attachment values (1, 'IMG_0001.jpeg', 'image/jpeg', 'IMG_0001.jpeg', 4)")
        con.execute('insert into message_attachment_join values (1, 1), (2, 1)')
        con.commit()
        got, _ = self.read_messages(db)
        self.assertEqual(got['photo']['text'], '[attachment: IMG_0001.jpeg (image/jpeg)]')
        self.assertEqual(got['photo-and-words']['text'], 'Look at this\n[attachment: IMG_0001.jpeg (image/jpeg)]')
        self.assertEqual(got['game']['text'], '[GamePigeon message]')
        self.assertEqual(got['app']['text'], '[CoolThing message]')
        self.assertEqual(got['gone']['text'], '[attachment]')
        self.assertEqual(got['words']['text'], 'Just words \ufffd here')  # a stray one among words is left as it is
        self.assertEqual(got['lost']['text'], '[attachment]')
        self.assertNotIn('text', got['blank'])
        self.assertFalse([r for r in got.values() if r.get('text') == '\ufffd'])

    def test_phone_contacts_map_multivalue_and_missing_birthday(self):
        con = self.db()
        con.executescript('''
          create table ABMultiValueLabel(value);
          create table ABMultiValueEntryKey(value);
          create table ABMultiValueEntry(parent_id, key, value);
          create table ABMultiValue(UID, record_id, property, label, value);
          create table ABPerson(guid, First, Middle, Last, Nickname, Organization, JobTitle, Department,
                               Birthday, CreationDate, ModificationDate, Note);
          insert into ABPerson values ('person', 'Alex', null, 'Example', null, 'Example Co', null, null,
                                       null, 700000000, 700000001, 'Synthetic contact');
          insert into ABMultiValueLabel values ('_$!<Mobile>!$_');
          insert into ABMultiValue values (1,1,3,1,'+15555550100');
        ''')
        con.commit()
        with patch.object(contacts, 'PHONE_AB', self.root / 'fixture.db'):
            rows = contacts.load_phone_contacts()
        self.assertEqual(rows[0]['name'], 'Alex Example')
        self.assertEqual(rows[0]['phones'], [('Mobile', '+15555550100')])
        self.assertIsNone(rows[0]['birthday'])

    def test_health_dedup_outliers_device_overlap_and_sleep(self):
        con = self.db()
        con.executescript('''
          create table samples(data_id, data_type, start_date, end_date);
          create table objects(data_id, provenance, type);
          create table data_provenances(tz_name, origin_product_type, source_id);
          create table quantity_samples(data_id, quantity);
          create table category_samples(data_id, value);
          insert into data_provenances values ('UTC','phone-a',1), ('UTC','phone-b',2);
        ''')
        for did, kind, quantity, category, provenance, duration in [
            (1,7,100,None,1,60), (2,7,100,None,1,60), (3,7,10000,None,1,60),
            (4,7,150,None,2,60), (5,63,None,3,1,3600), (6,63,None,3,1,3600)]:
            con.execute('insert into samples values (?,?,700000000,?)', (did,kind,700000000+duration))
            con.execute('insert into objects values (?,?,1)', (did, provenance))
            if quantity is not None:
                con.execute('insert into quantity_samples values (?,?)', (did,quantity))
            if category is not None:
                con.execute('insert into category_samples values (?,?)', (did,category))
        con.commit()
        with patch.object(health, 'DB', self.root / 'fixture.db'):
            health.main()  # an older database: no activity_caches table
        rows = self.records('health')
        self.assertEqual(next(r for r in rows if r['kind']=='health_day')['meta']['steps'], 150)
        self.assertEqual(next(r for r in rows if r['kind']=='sleep')['meta']['asleep_min'], 60)
        manifest = json.loads(common.MANIFEST.read_text())
        notes = manifest['health']['notes']
        self.assertEqual(notes['duplicates'], 2)
        self.assertEqual(notes['implausible'], 1)
        # Every live sample is kept too, apart from exact duplicates and impossible readings.
        samples = self.records('health_samples')
        self.assertEqual(sorted(r['meta']['type'] for r in samples), [7, 7, 63])
        self.assertEqual(manifest['health_samples']['notes'], {'duplicates': 2, 'implausible': 1, 'no_value': 0})
        self.assertTrue(next(r for r in samples if r['meta']['type'] == 63)['text'].startswith('Sleep: core'), 'stage 3 is core sleep')
        # Activity rings keep their numbers in activity_caches (some columns missing on some versions).
        con.executescript('''
          create table activity_caches(data_id, energy_burned, energy_burned_goal, brisk_minutes, steps);
          insert into samples values (7, 76, 700086400, 700086400);
          insert into objects values (7, 1, 1);
          insert into activity_caches values (7, 412, 500, 31, 9000);
        ''')
        con.commit()
        with patch.object(health, 'DB', self.root / 'fixture.db'):
            health.samples()
        ring = next(r for r in self.records('health_samples') if r['meta']['type'] == 76)
        self.assertEqual(ring['title'], 'Activity rings')
        self.assertTrue(ring['text'].startswith('Activity rings: move 412/500 kcal, exercise 31 min, 9000 steps'))

    def test_a_night_two_trackers_recorded_counts_once(self):
        con = self.db()
        con.executescript('''
          create table samples(data_id, data_type, start_date, end_date);
          create table objects(data_id, provenance, type);
          create table data_provenances(tz_name, origin_product_type, source_id);
          create table category_samples(data_id, value);
          insert into data_provenances values ('UTC','watch',1), (null,'mat',2), ('UTC','phone',3);
        ''')
        in_bed, asleep, awake, core, deep, rem = range(6)
        nights = [[(1, core, 0, 4), (1, awake, 4, 4.5), (1, deep, 4.5, 6), (1, rem, 6, 7), (1, in_bed, 0, 8),  # hours from 11 pm
                   (2, core, 0, 3), (2, deep, 3, 5), (2, asleep, 0, 8), (3, asleep, 0, 8), (3, in_bed, 0, 8)],
                  [(2, asleep, 0, 4), (3, asleep, 0, 4), (3, asleep, 3, 7)]]                                  # neither has stages
        did = 0
        for i, night in enumerate(nights):
            for source, stage, start, end in night:
                did += 1
                t = 700000000 + i * 86400
                con.execute('insert into samples values (?,63,?,?)', (did, t + start * 3600, t + end * 3600))
                con.execute('insert into objects values (?,?,1)', (did, source))
                con.execute('insert into category_samples values (?,?)', (did, stage))
        con.commit()
        with patch.object(health, 'DB', self.root / 'fixture.db'):
            health.main()
        one, two = [r for r in self.records('health') if r['kind'] == 'sleep']
        hours = lambda r: {k[:-4]: v / 60 for k, v in r['meta'].items() if k.endswith('_min')}
        self.assertEqual(hours(one), {'asleep': 7.5, 'in_bed': 8, 'core': 4, 'awake': 0.5, 'deep': 1.5, 'rem': 1},
                         "the watch's stages, then the hour after it that the others have; its half hour awake")
        self.assertTrue(one['text'].startswith('Slept 7.5 h'), one['text'])
        self.assertEqual(hours(two), {'asleep': 7})
        self.assertEqual(len(self.records('health_samples')), did, 'every sample is still kept')

    def test_ileapp_retains_whatsapp_bursts_but_collapses_join_duplicates(self):
        con = self.db()
        con.execute('create table messages(conversation, direction, timestamp, message)')
        con.executemany('insert into messages values ("chat","out",1700000000,"[image]")', [(), ()])
        conv = {'conversationDiscriminatorColumn':'conversation', 'conversationLabelColumn':'conversation',
                'directionColumn':'direction', 'directionSentValue':'out', 'timeColumn':'timestamp', 'textColumn':'message'}
        for module, key, count in [('whatsApp','whatsAppMessages',2), ('Airbnb','airbnbMessages',1)]:
            artifact = {'name':'Messages', 'tablename':'messages', 'artifact_key':key,
                        'column_map':{}, 'object_columns':[{'name':'timestamp','type':'datetime'}],
                        'data_views':{'conversation':conv}}
            ileapp.write_module(module, [('Chats',artifact)], con, {}, 'fixture', {}, {})
            rows = self.records('phone_'+module.lower())
            self.assertEqual(len(rows), count)
            self.assertEqual(rows[0]['author'], 'me')
            self.assertEqual(rows[0]['thread'], 'chat')

    def test_ileapp_leaves_out_device_and_sim_ids(self):
        # Made-up values, shaped like the real ones.
        con = self.db()
        con.execute('create table device_data(property, property_value)')
        con.executemany('insert into device_data values (?, ?)', [
            ('ProductVersion', '18.7'), ('imeis', "['350000000000017']"), ('ReportedPhoneNumber', '+14155550100'),
            ('SerialNumber', 'XQ17SERIAL'), ('Unique Identifier', '00008101-TEST'),
            ('UniqueDeviceID', '00008101-TEST'), ('InternationalMobileEquipmentIdentity', '350000000000017')])
        con.execute('create table backup_info(device_name, imei, iccid, phone_number)')
        con.execute('insert into backup_info values ("Ada\'s iPhone", "350000000000017", "8901260000000000017", "+14155550100")')
        ileapp.write_module('deviceDatam', [('Device Information', {'name': 'Device Data', 'tablename': 'device_data',
                            'artifact_key': 'deviceDatam', 'column_map': {}, 'object_columns': []})], con, {}, 'fixture', {}, {})
        ileapp.write_module('iTunesBackupInfo', [('iTunes Backup', {'name': 'iTunes Backup Information', 'tablename': 'backup_info',
                            'artifact_key': 'iTunesBackupInfo', 'column_map': {}, 'object_columns': []})], con, {}, 'fixture', {}, {})
        raw = json.dumps(self.records('phone_devicedatam') + self.records('phone_itunesbackupinfo'))
        for value in ('350000000000017', '8901260000000000017', 'XQ17SERIAL', '00008101-TEST'):
            self.assertNotIn(value, raw)
        self.assertIn('18.7', raw)
        self.assertIn('+14155550100', raw)  # your own number stays

    def test_ileapp_keeps_a_row_whose_name_only_mentions_an_id_number(self):
        con = self.db()
        con.execute('create table shortcuts(name, folder, created, uses, colour)')
        con.execute('insert into shortcuts values ("Find my serial number", "Work", "2026-01-01", "3", "blue")')
        ileapp.write_module('shortcuts', [('Shortcuts', {'name': 'Shortcuts', 'tablename': 'shortcuts',
                            'artifact_key': 'shortcuts', 'column_map': {}, 'object_columns': []})], con, {}, 'fixture', {}, {})
        self.assertIn('Find my serial number', json.dumps(self.records('phone_shortcuts')))

    def test_wechat_group_sender_and_compressed_text(self):
        conv = ileapp.CONVERSATIONS['weChatMessages']
        row = {'type_as_stored':1, 'message':'wxid_test:\nHello', 'chat_partner':'group@chatroom'}
        self.assertEqual(ileapp.wechat_message(row, conv, {'wxid_test':'Alex'}), ('Alex','Hello'))
        row['message'] = b'\x28\xb5\x2f\xfdsynthetic'  # a zstd frame whose header names a dictionary nobody has
        notes = {}
        self.assertEqual(ileapp.wechat_message(row, conv, {}, {}, notes)[1], "[compressed text; WeChat's dictionary isn't in the backup]")
        self.assertEqual(list(notes['compressed_bodies']), [f'dictionary {ileapp.zstd_dictionary_id(row["message"])}'])
        row['type_as_stored'] = 3
        self.assertEqual(ileapp.wechat_message(row, conv, {}, {}, notes)[1], '[image]')

    @unittest.skipIf(ileapp.zstd is None, 'no zstd in this Python')
    def test_wechat_compressed_bodies_are_read_with_their_dictionary(self):
        # WCDB compresses bodies with zstd and a dictionary of WeChat's own: a frame made without one is read as it is,
        # one made with a dictionary only when that dictionary (by its id) is at hand, and the import counts the rest.
        zstd = ileapp.zstd
        samples = [f'wxid_{i}:\nhello group number {i}, see you at {i % 7}'.encode() for i in range(200)]
        d = zstd.train_dict(samples, 4096)
        folder = self.root / 'dicts'
        folder.mkdir()
        (folder / f'{d.dict_id}.dict').write_bytes(d.dict_content)
        (folder / 'readme.dict').write_bytes(b'not a dictionary')
        dicts = ileapp.wechat_dictionaries(folder)
        self.assertEqual(list(dicts), [d.dict_id])
        plain = zstd.compress('wxid_test:\nHello from the plain frame'.encode())
        self.assertEqual(ileapp.zstd_dictionary_id(plain), 0)
        with_dict = zstd.compress('wxid_test:\nHello with the dictionary'.encode(), zstd_dict=d)
        self.assertEqual(ileapp.zstd_dictionary_id(with_dict), d.dict_id)
        con = self.db()
        con.execute('create table wechatmessages(sent, direction_as_stored, type_as_stored, message, chat_partner, chat_partner_name)')
        con.executemany('insert into wechatmessages values (?, ?, ?, ?, ?, ?)', [
            (1700000000, 1, 1, plain, 'group@chatroom', 'Garden'),
            (1700000001, 1, 1, with_dict, 'group@chatroom', 'Garden'),
            (1700000002, 1, 3, with_dict, 'group@chatroom', 'Garden'),
            (1700000003, 0, 1, 'mine, in the clear', 'group@chatroom', 'Garden')])
        artifact = {'name': 'WeChat - Messages', 'tablename': 'wechatmessages', 'artifact_key': 'weChatMessages', 'column_map': {},
                    'object_columns': [{'name': 'sent', 'type': 'datetime'}], 'data_views': None}
        nick = {'wxid_test': 'Alex'}
        with patch.object(ileapp, 'WECHAT_DICTS', folder):
            ileapp.write_module('weChat', [('Chats', artifact)], con, {}, 'fixture', nick, {})
        rows = sorted(self.records('phone_wechat'), key=lambda r: r['ts'])
        self.assertEqual([r['text'] for r in rows], ['Hello from the plain frame', 'Hello with the dictionary', '[image]', 'mine, in the clear'])
        self.assertEqual([r['author'] for r in rows], ['Alex', 'Alex', 'Alex', 'me'])
        self.assertNotIn('compressed_bodies', json.loads(common.MANIFEST.read_text())['phone_wechat']['notes'])
        with patch.object(ileapp, 'WECHAT_DICTS', self.root / 'nowhere'):
            ileapp.write_module('weChat', [('Chats', artifact)], con, {}, 'fixture', nick, {})
        rows = sorted(self.records('phone_wechat'), key=lambda r: r['ts'])
        self.assertEqual(rows[1]['text'], "[compressed text; WeChat's dictionary isn't in the backup]")
        self.assertEqual(rows[2]['text'], '[image]')
        self.assertEqual(json.loads(common.MANIFEST.read_text())['phone_wechat']['notes']['compressed_bodies'], {f'dictionary {d.dict_id}': 2})

    def test_airbnb_sent_messages_come_once_with_the_display_name(self):
        # iLEAPP joins Airbnb's users table, which holds the account twice (with and without a display name), so every
        # sent message comes out twice; rows alike but for that column are one row, the one with the name.
        con = self.db()
        con.execute('create table airbnb_messages(created_timestamp, sent, sender_display_name, thread_id, original_message, sender_user_id)')
        con.executemany('insert into airbnb_messages values (?, ?, ?, ?, ?, ?)', [
            (1700000000, 1, None, 'thread-1', 'Is the room free on Friday?', 7),
            (1700000000, 1, 'Ada', 'thread-1', 'Is the room free on Friday?', 7),
            (1700000000, 1, 'Ada', 'thread-1', 'Is the room free on Friday?', 7),  # an exact repeat too
            (1700000060, 0, None, 'thread-1', 'Yes, it is', 8),
            (1700000120, 1, None, 'thread-1', 'Great', 7)])  # no named twin: kept as it is
        conv = {'conversationDiscriminatorColumn': 'thread_id', 'conversationLabelColumn': 'thread_id', 'textColumn': 'original_message',
                'directionColumn': 'sent', 'directionSentValue': 1, 'timeColumn': 'created_timestamp', 'senderColumn': 'sender_display_name'}
        artifact = {'name': 'Airbnb - Messages', 'tablename': 'airbnb_messages', 'artifact_key': 'airbnb_messages', 'column_map':
                    {'sender_display_name': 'Sender Display Name'}, 'object_columns': [{'name': 'created_timestamp', 'type': 'datetime'}],
                    'data_views': {'conversation': conv}}
        ileapp.write_module('Airbnb', [('Chats', artifact)], con, {}, 'fixture', {}, {})
        rows = sorted(self.records('phone_airbnb'), key=lambda r: r['ts'])
        self.assertEqual([r['text'] for r in rows], ['Is the room free on Friday?', 'Yes, it is', 'Great'])
        self.assertEqual(rows[0]['meta']['fields']['Sender Display Name'], 'Ada')
        self.assertEqual([r['is_me'] for r in rows], [True, False, True])

    def load_artifact(self, name):
        # Exercise the custom parser itself without installing or invoking iLEAPP.
        helpers = types.ModuleType('scripts.ilapfuncs')
        helpers.artifact_processor = lambda fn: fn
        helpers.open_sqlite_db_readonly = lambda path: sqlite3.connect(f'file:{path}?mode=ro', uri=True)
        from datetime import datetime, timezone
        helpers.convert_unix_ts_to_utc = lambda t: datetime.fromtimestamp(t, timezone.utc)
        path = Path(ileapp.CUSTOM) / (name + '.py')
        spec = importlib.util.spec_from_file_location(name, path)
        module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {'scripts':types.ModuleType('scripts'), 'scripts.ilapfuncs':helpers}):
            spec.loader.exec_module(module)
        return module

    def context(self, paths):
        return types.SimpleNamespace(get_files_found=lambda:paths, get_relative_path=lambda p:Path(p).name)

    def test_wallet_utf8_and_utf16_yield_one_row_per_pass(self):
        module = self.load_artifact('corpusWalletPasses')
        paths = []
        for n, encoding in enumerate(('utf-8-sig','utf-16')):
            path = self.root / f'{n}.pkpass' / 'pass.json'
            path.parent.mkdir()
            path.write_text(json.dumps({'description':'Synthetic ticket', 'eventTicket':{
                'primaryFields':[{'label':'Event','value':'Example'}]}, 'barcode':{'message':'omitted'}}), encoding=encoding)
            paths.append(path)
        headers, rows, _ = module.corpusWalletPasses(self.context(paths))
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0][7], 'Event: Example')
        self.assertNotIn('omitted', repr(rows))

    def test_x_dm_parser_ignores_read_events_and_marks_outgoing(self):
        con = self.db('123-dmv2.db')
        con.executescript('''
          create table dm_user(id, screen_name, nickname);
          create table dm_conversation(conversation_id, custom_title);
          create table dm_entry(entry_id, conversation_id, timestamp, sender_id, sender_is_owner, plain_text,
                                has_attachment, attachment_types, message_status, entry_type);
          insert into dm_user values (123,'test_owner',null), (456,'test_other',null);
          insert into dm_conversation values ('123:456',null);
          insert into dm_entry values ('m1','123:456',1700000000,123,1,'Synthetic message',0,null,'sent','message');
          insert into dm_entry values ('r1','123:456',1700000001,456,0,null,0,null,'read','read');
        ''')
        con.commit()
        module = self.load_artifact('corpusXDirectMessages')
        _, rows, _ = module.corpusXDirectMessages(self.context([self.root / '123-dmv2.db']))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][4], 'test_other')
        self.assertEqual(rows[0][5], 'Outgoing')
        self.assertEqual(rows[0][7], 'Synthetic message')


if __name__ == '__main__':
    unittest.main()
