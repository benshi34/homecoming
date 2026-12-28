"""The Mac's AddressBook files from different years: your own card under either name, fields a file doesn't have, and
one file that can't be read. After a tester's report and fix (benshi34/homecoming#1): an AddressBook last written around
2018 marks your card by a source, not a container, and the query for the newer name stopped Contacts, and Messages and
calls with it (they look names up here). Synthetic files in a made-up home folder only.

Run: python3 -m unittest discover -s connectors/tests -p 'test_*.py'
"""
import hashlib
import json
import os
import plistlib
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

CONNECTORS = Path(__file__).resolve().parents[1]

RECORD = ("Z_PK integer, Z_ENT integer, ZUNIQUEID text, ZFIRSTNAME text, ZMIDDLENAME text, ZLASTNAME text, ZNICKNAME text, "
          "ZORGANIZATION text, ZJOBTITLE text, ZDEPARTMENT text, ZBIRTHDAY real, ZCREATIONDATE real, ZMODIFICATIONDATE real")
MULTI = {"ZABCDPHONENUMBER": "ZFULLNUMBER", "ZABCDEMAILADDRESS": "ZADDRESS", "ZABCDSOCIALPROFILE": "ZUSERNAME",
         "ZABCDURLADDRESS": "ZURL", "ZABCDRELATEDNAME": "ZNAME"}


def address_book(path, me_column, record=RECORD, without=()):
    """An AddressBook-v22.abcddb with the tables load_contacts reads, your card marked by me_column (or not at all),
    and the tables in `without` left out, as an older file might."""
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path)
    con.execute("create table Z_PRIMARYKEY (Z_ENT integer, Z_NAME text)")
    con.execute("insert into Z_PRIMARYKEY values (1, 'ABCDContact')")
    con.execute(f"create table ZABCDRECORD ({record}{f', {me_column} integer' if me_column else ''})")
    for table, col in MULTI.items():
        if table not in without:
            con.execute(f"create table {table} (ZOWNER integer, ZLABEL text, {col} text)")
    if "ZABCDPOSTALADDRESS" not in without:
        con.execute("create table ZABCDPOSTALADDRESS (ZOWNER integer, ZSTREET text, ZCITY text, ZSTATE text, ZZIPCODE text, ZCOUNTRYNAME text)")
    if "ZABCDNOTE" not in without:
        con.execute("create table ZABCDNOTE (ZCONTACT integer, ZTEXT text)")
    return con


class Mac(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.home, self.corpus = Path(t.name) / "home", Path(t.name) / "corpus"
        self.corpus.mkdir(parents=True)
        self.ab = self.home / "Library/Application Support/AddressBook"

    def run_py(self, code):
        env = {**os.environ, "HOME": str(self.home), "CORPUS_DIR": str(self.corpus), "UMP_PHONE_REGION": "US"}
        r = subprocess.run([sys.executable, "-c", code], cwd=CONNECTORS, env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout

    def contacts(self):
        out = self.run_py("import contacts, json; print(json.dumps(contacts.load_contacts()))")
        lines = out.strip().splitlines()
        return {c["uid"]: c for c in json.loads(lines[-1])}, lines[:-1]


class LoadContactsTests(Mac):
    def test_your_card_under_either_name_and_a_file_without_one(self):
        newer = address_book(self.ab / "Sources/new/AddressBook-v22.abcddb", "ZCONTAINERWHERECONTACTISME")
        newer.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME, ZCONTAINERWHERECONTACTISME) values (1, 1, 'ada', 'Ada', 1)")
        newer.execute("insert into ZABCDPHONENUMBER values (1, '_$!<Mobile>!$_', '4155550100')")
        newer.commit()
        older = address_book(self.ab / "Sources/old/AddressBook-v22.abcddb", "ZSOURCEWHERECONTACTISME")
        older.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME, ZSOURCEWHERECONTACTISME) values (1, 1, 'grace', 'Grace', 1)")
        older.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME, ZSOURCEWHERECONTACTISME) values (2, 1, 'bob', 'Bob', 0)")
        older.commit()
        plain = address_book(self.ab / "AddressBook-v22.abcddb", None)
        plain.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME) values (1, 1, 'lin', 'Lin')")
        plain.commit()
        found, said = self.contacts()
        self.assertEqual(set(found), {"ada", "grace", "bob", "lin"})
        self.assertEqual({u: c["is_me"] for u, c in found.items()}, {"ada": True, "grace": True, "bob": False, "lin": False})
        self.assertEqual(found["ada"]["phones"], [["Mobile", "4155550100"]])
        self.assertEqual(said, [], "nothing to say")

    def test_an_older_file_without_some_fields_or_tables(self):
        record = ("Z_PK integer, Z_ENT integer, ZUNIQUEID text, ZFIRSTNAME text, ZLASTNAME text, ZORGANIZATION text, "
                  "ZCREATIONDATE real, ZMODIFICATIONDATE real")
        old = address_book(self.ab / "Sources/old/AddressBook-v22.abcddb", "ZSOURCEWHERECONTACTISME", record=record,
                           without=("ZABCDSOCIALPROFILE", "ZABCDRELATEDNAME", "ZABCDNOTE"))
        old.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME, ZLASTNAME, ZSOURCEWHERECONTACTISME) values (1, 1, 'grace', 'Grace', 'Hopper', 0)")
        old.execute("insert into ZABCDEMAILADDRESS values (1, '_$!<Work>!$_', 'grace@navy.example')")
        old.execute("insert into ZABCDPOSTALADDRESS values (1, '1 Main St', 'Arlington', 'VA', '22201', NULL)")
        old.commit()
        found, said = self.contacts()
        g = found["grace"]
        self.assertEqual((g["name"], g["emails"], g["addresses"]), ("Grace Hopper", [["Work", "grace@navy.example"]], ["1 Main St, Arlington, VA, 22201"]))
        self.assertEqual((g["nickname"], g["department"], g["social"], g["note"]), (None, None, [], None), "what it doesn't have: empty")
        self.assertEqual(said, [])

    def test_a_file_it_cant_read_is_left_out_and_the_rest_are_read(self):
        good = address_book(self.ab / "Sources/good/AddressBook-v22.abcddb", "ZCONTAINERWHERECONTACTISME")
        good.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME) values (1, 1, 'ada', 'Ada')")
        good.commit()
        odd = self.ab / "Sources/odd/AddressBook-v22.abcddb"
        odd.parent.mkdir(parents=True)
        sqlite3.connect(odd).execute("create table something_else (x integer)").connection.commit()
        found, said = self.contacts()
        self.assertEqual(set(found), {"ada"})
        self.assertEqual(len(said), 1)
        self.assertRegex(said[0], r"^\[contacts\] couldn't read the address book in odd \(.*\); the others are read$")


class ResolverTests(Mac):
    def test_messages_and_calls_find_names_in_an_older_file(self):
        old = address_book(self.ab / "Sources/old/AddressBook-v22.abcddb", "ZSOURCEWHERECONTACTISME")
        old.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME, ZLASTNAME, ZSOURCEWHERECONTACTISME) values (1, 1, 'grace', 'Grace', 'Hopper', 0)")
        old.execute("insert into ZABCDPHONENUMBER values (1, '_$!<Mobile>!$_', '(415) 555-0100')")
        old.commit()
        out = self.run_py("import contacts; print(contacts.Resolver().name('+14155550100'))")
        self.assertEqual(out.strip().splitlines()[-1], "Grace Hopper")



def png(side=2, rgb=(200, 80, 60)):
    """A picture: a square PNG of one color."""
    raw = b"".join(b"\x00" + bytes(rgb) * side for _ in range(side))
    chunk = lambda kind, data: len(data).to_bytes(4, "big") + kind + data + zlib.crc32(kind + data).to_bytes(4, "big")
    head = side.to_bytes(4, "big") * 2 + bytes([8, 2, 0, 0, 0])
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def archive(root):
    """`root` (a dict of strings, booleans and dicts) as a keyed archive, as Messages keeps what people shared."""
    objs, classes = ["$null"], {}

    def cls(name):
        if name not in classes:
            objs.append({"$classname": name, "$classes": [name, "NSObject"]})
            classes[name] = plistlib.UID(len(objs) - 1)
        return classes[name]

    def add(v):
        if isinstance(v, dict):
            i = len(objs)
            objs.append(None)
            keys, values = [add(k) for k in v], [add(x) for x in v.values()]
            objs[i] = {"NS.keys": keys, "NS.objects": values, "$class": cls("NSMutableDictionary")}
            return plistlib.UID(i)
        objs.append(v)
        return plistlib.UID(len(objs) - 1)
    top = add(root)
    return plistlib.dumps({"$version": 100000, "$archiver": "NSKeyedArchiver", "$top": {"root": top}, "$objects": objs}, fmt=plistlib.FMT_BINARY)


def tag(b):
    return hashlib.sha256(b).hexdigest()[:8]


class PicturesTests(Mac):
    """A picture of each person, under each of their numbers and emails: their card's photo on the Mac or the iPhone,
    else the one they shared with you in Messages."""

    def pictures(self, which):
        out = self.run_py(f"import contacts, hashlib, json; print(json.dumps({{k: hashlib.sha256(v).hexdigest()[:8] for k, v in contacts.{which}().items()}}))")
        return json.loads(out.strip().splitlines()[-1])

    def mac_card(self, pk, first, photo, numbers=(), emails=()):
        self.mac.execute("insert into ZABCDRECORD (Z_PK, Z_ENT, ZUNIQUEID, ZFIRSTNAME, ZTHUMBNAILIMAGEDATA) values (?, 1, ?, ?, ?)", (pk, first.lower(), first, photo))
        for n in numbers:
            self.mac.execute("insert into ZABCDPHONENUMBER values (?, '_$!<Mobile>!$_', ?)", (pk, n))
        for e in emails:
            self.mac.execute("insert into ZABCDEMAILADDRESS values (?, '_$!<Home>!$_', ?)", (pk, e))

    def setUp(self):
        super().setUp()
        book = self.ab / "Sources/s1/AddressBook-v22.abcddb"
        self.mac = address_book(book, "ZCONTAINERWHERECONTACTISME", record=RECORD + ", ZTHUMBNAILIMAGEDATA blob")
        self.addCleanup(self.mac.close)
        self.beside = book.parent / ".AddressBook-v22_SUPPORT/_EXTERNAL_DATA"
        self.beside.mkdir(parents=True)
        self.nick = self.home / "Library/Messages/NickNameCache"
        self.nick.mkdir(parents=True)

    def test_the_macs_card_photos_kept_in_the_row_or_beside_the_file(self):
        grace, alan = png(2, (10, 20, 30)), png(3, (40, 50, 60))
        (self.beside / "A1B2-C3").write_bytes(alan)
        (self.home / "outside.png").write_bytes(png(4))
        self.mac_card(1, "Grace", b"\x01" + grace, numbers=["(415) 555-0100"], emails=["Grace@Example.com"])
        self.mac_card(2, "Alan", b"\x02A1B2-C3\x00", numbers=["+1 415 555 0101"])
        self.mac_card(3, "Bob", b"\x02GONE\x00", numbers=["415 555 0102"])  # its file isn't there
        self.mac_card(4, "Lin", b"\x00\x00\x00\x00", numbers=["415 555 0103"])  # not a picture
        self.mac_card(5, "Eve", b"\x02../../../outside.png\x00", numbers=["415 555 0104"])  # a name that leaves the folder
        self.mac_card(6, "Kay", None, numbers=["415 555 0105"])  # no photo
        self.mac.commit()
        self.assertEqual(self.pictures("mac_pictures"), {"+14155550100": tag(grace), "grace@example.com": tag(grace), "+14155550101": tag(alan)})

    def phone_books(self):
        root = self.corpus / "raw/iphone/files/HomeDomain/Library/AddressBook"
        root.mkdir(parents=True)
        book = sqlite3.connect(root / "AddressBook.sqlitedb")
        book.execute("create table ABPerson (ROWID integer, First text)")
        book.execute("create table ABMultiValue (UID integer, record_id integer, property integer, label integer, value text)")
        images = sqlite3.connect(root / "AddressBookImages.sqlitedb")
        images.execute("create table ABThumbnailImage (ROWID integer, record_id integer, format integer, derived_from_format integer, data blob)")
        images.execute("create table ABFullSizeImage (ROWID integer, record_id integer, data blob)")
        return book, images

    def test_the_iphones_largest_small_photo_else_its_full_one(self):
        book, images = self.phone_books()
        small, larger, full, only = png(2), png(6), png(40), png(5, (1, 2, 3))
        for rid, first, number in ((1, "Grace", "415 555 0100"), (2, "Alan", "415 555 0101"), (3, "Bob", "415 555 0102")):
            book.execute("insert into ABPerson values (?, ?)", (rid, first))
            book.execute("insert into ABMultiValue values (?, ?, 3, null, ?)", (rid, rid, number))
        book.execute("insert into ABMultiValue values (9, 1, 4, null, 'grace@example.com')")
        book.execute("insert into ABMultiValue values (10, 1, 5, null, 'an address')")  # not a number or email
        images.executemany("insert into ABThumbnailImage values (?, ?, ?, 0, ?)", [
            (1, 1, 0, small), (2, 1, 4, larger), (3, 1, 5, b"\x00\x00" * 50),  # raw pixels: left out
            (4, 2, 0, b"\x00\x00" * 50), (5, 3, 0, b"\x00\x00")])
        images.executemany("insert into ABFullSizeImage values (?, ?, ?)", [(1, 1, full), (2, 2, only)])
        book.commit()
        images.commit()
        book.close()
        images.close()
        self.assertEqual(self.pictures("phone_pictures"), {"+14155550100": tag(larger), "grace@example.com": tag(larger), "+14155550101": tag(only)})

    def store(self, name, entries):
        con = sqlite3.connect(self.nick / name)
        con.execute("create table kvtable (ROWID integer primary key, key text, value blob, value_type integer, date real)")
        con.executemany("insert into kvtable (key, value) values (?, ?)", entries)
        con.commit()
        con.close()

    def test_photos_shared_in_messages(self):
        shown, older, new, private = png(2, (9, 9, 9)), png(3), png(4), png(5)
        for name, data in (("aaa-ad", shown), ("bbb-ad", older), ("ccc-ad", new), ("ddd-ad", private)):
            (self.nick / name).write_bytes(data)
        (self.home / "elsewhere-ad").write_bytes(png(6))
        shared = lambda handle, file, sensitive=False: archive({"hid": handle, "rid": "r", "fn": "F", "ai": {"imageFilePath": f"/Users/someone/Library/Messages/NickNameCache/{file}", "imageName": "n", "contentIsSensitive": sensitive}})
        self.store("handledNicknamesKeyStore.db", [
            ("+14155550100", shared("+14155550100", "aaa-ad")),
            ("+14155550101", shared("+14155550101", "ddd-ad", sensitive=True)),  # Messages hides it: so is it here
            ("+14155550102", archive({"hid": "+14155550102", "ai": {"contentIsSensitive": False}})),  # shared a name, no photo
            ("+14155550103", shared("+14155550103", "../../../elsewhere-ad")),  # only a name in this folder is read
            ("+14155550104", b"not an archive")])
        self.store("pendingNicknamesKeyStore.db", [("+14155550100", shared("+14155550100", "bbb-ad")), ("Lin@Example.com", shared("Lin@Example.com", "ccc-ad"))])
        self.assertEqual(self.pictures("shared_pictures"), {"+14155550100": tag(shown), "lin@example.com": tag(new)})

    def test_a_cards_photo_comes_before_the_one_they_shared(self):
        card, theirs = png(2, (1, 1, 1)), png(2, (2, 2, 2))
        self.mac_card(1, "Grace", b"\x01" + card, numbers=["415 555 0100"])
        self.mac.commit()
        (self.nick / "aaa-ad").write_bytes(theirs)
        self.store("handledNicknamesKeyStore.db", [(h, archive({"hid": h, "ai": {"imageFilePath": "/x/aaa-ad", "contentIsSensitive": False}})) for h in ("+14155550100", "+14155550109")])
        self.assertEqual(self.pictures("pictures"), {"+14155550100": tag(card), "+14155550109": tag(theirs)})

    def test_a_file_that_wont_open_leaves_the_others_pictures(self):
        """Without Full Disk Access the Mac's contacts are there and won't open: the photo shared in Messages, or on
        the iPhone's card, still shows. The same when one of those won't."""
        phone, theirs = png(6), png(2, (2, 2, 2))
        self.mac_card(1, "Grace", b"\x01" + png(3), numbers=["415 555 0100"])
        self.mac.commit()
        book, images = self.phone_books()
        book.execute("insert into ABMultiValue values (1, 1, 3, null, '415 555 0101')")
        images.execute("insert into ABThumbnailImage values (1, 1, 4, 0, ?)", (phone,))
        for con in (book, images):
            con.commit()
            con.close()
        (self.nick / "aaa-ad").write_bytes(theirs)
        store = self.nick / "handledNicknamesKeyStore.db"
        self.store(store.name, [("+14155550109", archive({"hid": "+14155550109", "ai": {"imageFilePath": "/x/aaa-ad", "contentIsSensitive": False}}))])
        shut = [self.ab / "Sources/s1/AddressBook-v22.abcddb", self.corpus / "raw/iphone/files/HomeDomain/Library/AddressBook/AddressBookImages.sqlitedb", store]
        every = [{"+14155550100": tag(png(3))}, {"+14155550101": tag(phone)}, {"+14155550109": tag(theirs)}]
        self.addCleanup(lambda: [f.chmod(0o600) for f in shut])
        for i, f in enumerate(shut):
            with self.subTest(f.name):
                f.chmod(0)
                self.assertEqual(self.pictures("pictures"), {k: v for j, e in enumerate(every) if j != i for k, v in e.items()})
                f.chmod(0o600)

if __name__ == "__main__":
    unittest.main()
