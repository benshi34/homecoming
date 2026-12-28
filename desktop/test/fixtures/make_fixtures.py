#!/usr/bin/env python3
"""Synthetic exports and a fake home folder for the tests. Shapes follow what connectors/imports.py and
the Mac connectors read, so the real parsers run on them.

    make_fixtures.py exports <dir>    one file per export kind (plus broken and unknown ones)
    make_fixtures.py home <dir>       a fake $HOME: Claude Code sessions, a git repo, Mail, Messages, settings
    make_fixtures.py backup <home>    a fake encrypted Finder backup under <home>/Library/.../MobileSync/Backup
    make_fixtures.py ask-corpus <dir> a small indexed corpus (corpus.db) for the Ask assistant
    make_fixtures.py cited-corpus <dir> one for opening what an answer cites (conversations, events)
"""

import collections
import datetime as dt
import io
import json
import os
import plistlib
import sqlite3
import subprocess
import sys
import zipfile
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]

ME = {"names": ["Ada Lovelace"], "emails": ["ada@example.com"], "usernames": ["ada_l"], "phones": []}


def _zip(path, files):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data if isinstance(data, (bytes, str)) else json.dumps(data))
    return path


MBOX = (
    "From MAILER-DAEMON Thu Jan  4 10:00:00 2024\n"
    "From: Ada Lovelace <ada@example.com>\nTo: Charles Babbage <charles@example.com>\n"
    "Subject: The engine\nDate: Thu, 04 Jan 2024 10:00:00 +0000\nMessage-ID: <1@example.com>\n\n"
    "Notes on the analytical engine.\n\n"
    "From MAILER-DAEMON Fri Jan  5 11:00:00 2024\n"
    "From: Charles Babbage <charles@example.com>\nTo: Ada Lovelace <ada@example.com>\n"
    "Subject: Re: The engine\nDate: Fri, 05 Jan 2024 11:00:00 +0000\nMessage-ID: <2@example.com>\n\n"
    "Splendid.\n\n"
)


def discord_files():
    return {
        "README.txt": "Discord data package",
        "Account/user.json": {"id": "1", "username": "ada_l", "relationships": [{"id": "2", "user": {"id": "2", "username": "charles"}}]},
        "Messages/index.json": {"123": "general in Test Server", "456": None},
        "Messages/c123/channel.json": {"id": "123", "type": 0, "name": "general", "guild": {"id": "9", "name": "Test Server"}},
        "Messages/c123/messages.json": [
            {"ID": "1001", "Timestamp": "2024-01-02 03:04:05", "Contents": "hello from the fixture", "Attachments": ""},
            {"ID": "1002", "Timestamp": "2024-01-03 04:05:06", "Contents": "second message", "Attachments": ""},
        ],
        "Messages/c456/channel.json": {"id": "456", "type": 1, "recipients": ["1", "2"]},
        "Messages/c456/messages.json": [{"ID": "2001", "Timestamp": "2024-02-01 10:00:00", "Contents": "a DM", "Attachments": ""}],
        "Servers/index.json": {"9": "Test Server"},
    }


def linkedin_files():
    return {
        "Connections.csv": "First Name,Last Name,URL,Email Address,Company,Position,Connected On\n"
                           "Charles,Babbage,https://www.linkedin.com/in/cb,,Difference Engines,Inventor,04 Jan 2024\n",
        "Registration.csv": "Registered At,Registration Ip,Subscription Types\n1/2/16, 10:00 AM,1.2.3.4,Basic\n",
        "Skills.csv": "Name\nMathematics\n",
        "Email Addresses.csv": "Email Address,Confirmed,Primary,Updated On\nada@example.com,Yes,Yes,\nada.work@example.com,Yes,No,\n",
        "Profile.csv": "First Name,Last Name,Headline\nAda,Lovelace,Analyst\n",
    }


# The Health app's own export: a month of days counted by an iPhone and a Watch, nights of sleep, and a run.
HEALTH = (
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE HealthData [\n<!ELEMENT HealthData (ExportDate,Me,(Record|Workout)*)>\n<!ATTLIST HealthData\n  locale CDATA #REQUIRED\n>\n]>\n'
    '<HealthData locale="en_US">\n <ExportDate value="2024-02-01 10:00:00 -0800"/>\n'
    + "".join(f' <Record type="HKQuantityTypeIdentifierStepCount" sourceName="{who}" unit="count" startDate="2024-01-{d:02d} 09:00:00 -0800" endDate="2024-01-{d:02d} 10:30:00 -0800" value="{n}"/>\n'
              for d in range(1, 31) for who, n in (("iPhone", 5000 + d), ("Watch", 7000 + d)))
    + "".join(f' <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2024-01-{d:02d} 00:00:00 -0800" endDate="2024-01-{d:02d} 07:00:00 -0800" value="HKCategoryValueSleepAnalysisAsleepCore"/>\n'
              for d in range(1, 31))
    + ' <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" sourceName="Watch" startDate="2024-01-05 07:00:00 -0800" endDate="2024-01-05 07:30:00 -0800">\n'
      '  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" sum="3" unit="mi"/>\n'
      '  <WorkoutRoute><FileReference path="/workout-routes/route_2024-01-05_7.30am.gpx"/></WorkoutRoute>\n </Workout>\n</HealthData>\n')


def exports(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    made = {}
    made["google_takeout"] = _zip(out / "takeout-20250301T120000Z-1-001.zip", {
        "Takeout/Mail/All mail Including Spam and Trash.mbox": MBOX,
        "Takeout/Chrome/History.json": {"Browser History": [{"title": "Fixture", "url": "https://example.com/", "time_usec": 1704067200000000}]},
        "Takeout/YouTube and YouTube Music/comments/comments.csv":
            "Comment ID,Channel ID,Comment Create Timestamp,Price,Parent Comment ID,Post ID,Video ID,Comment Text,Top-Level Comment ID\n"
            'c1,UCada,2024-01-02T10:00:00.123+00:00,0,,,vid00000001,"{""text"":""What a machine""}",\n',
        "Takeout/Tasks/Tasks.json": {"kind": "tasks#taskLists", "items": [{"kind": "tasks#tasks", "id": "L1", "title": "My Tasks", "items": [
            {"kind": "tasks#task", "id": "t1", "title": "Write the notes", "status": "needsAction", "created": "2024-01-03T09:00:00.000Z"}]}]},
    })
    made["google_photos_drive"] = _zip(out / "takeout-20250302T000000Z-1-001.zip", {
        "Takeout/Google Photos/Trip/IMG_0001.jpg.json": {"title": "IMG_0001.jpg", "photoTakenTime": {"timestamp": "1704067200"}},
    })
    made["instagram"] = _zip(out / "instagram-ada_l-2025-03-01-abc.zip", {
        "your_instagram_activity/messages/inbox/charles_1/message_1.json": {
            "participants": [{"name": "Charles"}, {"name": "Ada Lovelace"}], "title": "Charles",
            "messages": [{"sender_name": "Ada Lovelace", "timestamp_ms": 1704067200000, "content": "hi"}]},
        "personal_information/personal_information/personal_information.json": {},
    })
    made["instagram_pages"] = _zip(out / "instagram-ada_l-2025-03-02-def.zip", {  # as Instagram makes it unless you choose JSON
        "start_here.html": "<html><body>Your Instagram data</body></html>",
        "your_instagram_activity/messages/inbox/charles_1/message_1.html": "<html><body>Charles <p>hi</p> Jan 01, 2024 9:00 am</body></html>",
    })
    made["facebook"] = _zip(out / "facebook-ada-2025-03-01-xyz.zip", {
        "your_facebook_activity/messages/inbox/charles_1/message_1.json": {
            "participants": [{"name": "Charles"}, {"name": "Ada Lovelace"}], "title": "Charles",
            "messages": [{"sender_name": "Charles", "timestamp_ms": 1704067200000, "content": "hello"}]},
    })
    made["discord"] = _zip(out / "package.zip", discord_files())
    made["linkedin"] = _zip(out / "Complete_LinkedInDataExport_03-01-2025.zip", linkedin_files())
    inner = io.BytesIO()
    with zipfile.ZipFile(inner, "w") as z:
        for k, v in linkedin_files().items():
            z.writestr(k, v)
    made["linkedin_nested"] = _zip(out / "Basic_LinkedInDataExport_03-02-2025.zip.zip", {"Basic_LinkedInDataExport_03-02-2025.zip": inner.getvalue()})
    made["notion"] = _zip(out / "Export-1a2b3c4d-0000-4000-8000-00000000abcd.zip", {
        "Export-1a2b3c4d-0000-4000-8000-00000000abcd/Private & Shared/Research 0123456789abcdef0123456789abcdef.md": "# Research\nNotes.",
        "Export-1a2b3c4d-0000-4000-8000-00000000abcd/Private & Shared/Ideas fedcba9876543210fedcba9876543210.md": "# Ideas\nMore.",
    })
    made["x"] = _zip(out / "twitter-2025-03-01-abc.zip", {
        "data/account.js": 'window.YTD.account.part0 = [{"account": {"accountId": "42", "username": "ada_l"}}]',
        "data/tweets.js": 'window.YTD.tweets.part0 = [{"tweet": {"id_str": "1", "full_text": "first post", "created_at": "Tue Jan 02 03:04:05 +0000 2024"}}]',
    })
    made["x_malformed"] = _zip(out / "twitter-2025-03-02-old.zip", {
        "data/account.js": 'window.YTD.account.part0 = [{"account": {"username": "ada_l"}}]',
        "data/tweets.js": 'window.YTD.tweets.part0 = []',
    })
    made["chatgpt"] = _zip(out / "4f1c-2025-03-01-chatgpt.zip", {
        "conversations.json": [{"title": "Engines", "create_time": 1704067200, "mapping": {"a": {"id": "a", "message": None, "parent": None, "children": []}}, "current_node": "a"}],
        "chat.html": "<html></html>",
    })
    made["claude_ai"] = _zip(out / "data-2025-03-01-batch-0000.zip", {
        "conversations.json": [{"uuid": "c1", "name": "Engines", "created_at": "2024-01-01T00:00:00Z", "chat_messages": []}],
        "users.json": [{"uuid": "u1"}],
    })
    made["spotify"] = _zip(out / "my_spotify_data.zip", {
        "Spotify Extended Streaming History/Streaming_History_Audio_2024.json": [{"ts": "2024-01-01T00:00:00Z", "master_metadata_track_name": "Song", "master_metadata_album_artist_name": "Band", "ms_played": 180000}],
    })
    made["spotify_empty"] = _zip(out / "my_spotify_data (account only).zip", {
        "Spotify Account Data/StreamingHistory_music_0.json": [{"endTime": "2024-01-01 00:00", "trackName": "Skip", "msPlayed": 2000}],
    })
    made["reddit"] = _zip(out / "export_ada_l_20250301.zip", {
        "comments.csv": "id,permalink,date,body\n1,/r/x/1,2024-01-01 00:00:00 UTC,hi\n",
        "posts.csv": "id,permalink,date,title,body\n",
        "statistics.csv": "statistic,value\n",
    })
    made["whatsapp_chats"] = _zip(out / "WhatsApp Chat - Charles.zip", {
        "_chat.txt": "[1/2/24, 3:04:05 AM] Charles: hello\n[1/2/24, 3:05:00 AM] Ada Lovelace: hi\n",
    })
    made["slack"] = _zip(out / "Slack export Mar 1 2025.zip", {
        "users.json": [{"id": "U1", "name": "ada_l"}], "channels.json": [{"id": "C1", "name": "general"}],
        "general/2024-01-01.json": [{"user": "U1", "text": "hello", "ts": "1704067200.000100"}],
    })
    (out / "All Contacts.vcf").write_text("BEGIN:VCARD\nVERSION:3.0\nFN:Charles Babbage\nTEL:+14155550100\nEND:VCARD\n")
    made["iphone_vcard"] = out / "All Contacts.vcf"
    (out / "Inbox.mbox").mkdir(exist_ok=True)
    (out / "Inbox.mbox" / "mbox").write_text(MBOX)
    made["mailbox"] = out / "Inbox.mbox"
    (out / "meeting.vtt").write_text("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAda Lovelace: hello\n")
    made["zoom"] = out / "meeting.vtt"
    (out / "Timeline.json").write_text(json.dumps({"semanticSegments": [
        {"startTime": "2024-01-02T03:00:00.000-08:00", "endTime": "2024-01-02T05:00:00.000-08:00",
         "visit": {"topCandidate": {"placeId": "p1", "semanticType": "HOME", "placeLocation": {"latLng": "37.4°, -122.1°"}}}}]}))
    made["maps_timeline"] = out / "Timeline.json"
    made["apple_health"] = _zip(out / "export.zip", {
        "apple_health_export/export.xml": HEALTH, "apple_health_export/export_cda.xml": '<?xml version="1.0"?>\n<ClinicalDocument xmlns="urn:hl7-org:v3"/>',
        "apple_health_export/workout-routes/route_2024-01-05_7.30am.gpx": '<?xml version="1.0"?>\n<gpx version="1.1"><trk><trkseg>'
        '<trkpt lon="-122.40" lat="37.70"><time>2024-01-05T15:00:02Z</time></trkpt><trkpt lon="-122.40" lat="37.72"><time>2024-01-05T15:30:00Z</time></trkpt></trkseg></trk></gpx>',
    })
    made["unknown"] = _zip(out / "holiday-photos.zip", {"IMG_0001.txt": "not an export"})
    good = _zip(out / "_tmp.zip", discord_files())
    (out / "package-broken.zip").write_bytes(good.read_bytes()[: good.stat().st_size // 2])
    good.unlink()
    made["broken"] = out / "package-broken.zip"
    unz = out / "takeout-20250303T000000Z-1-001"
    (unz / "Takeout/Mail").mkdir(parents=True, exist_ok=True)
    (unz / "Takeout/Mail/All mail Including Spam and Trash.mbox").write_text(MBOX)
    made["google_takeout_folder"] = unz
    return {k: str(v) for k, v in made.items()}


def home(root):
    root = Path(root)
    (root / "Library/Mail").mkdir(parents=True, exist_ok=True)
    (root / "Library/Messages").mkdir(parents=True, exist_ok=True)
    (root / "Library/Preferences").mkdir(parents=True, exist_ok=True)
    (root / "Downloads").mkdir(parents=True, exist_ok=True)
    (root / "Library/Preferences/com.apple.MobileSMS.plist").write_bytes(plistlib.dumps({"KeepMessageForDays": 0}))
    # Where a Mac says who its owner is: Apple ID, iMessage addresses, the Claude account.
    (root / "Library/Preferences/MobileMeAccounts.plist").write_bytes(plistlib.dumps({"Accounts": [{"AccountID": "ada.lovelace@icloud.example"}]}))
    (root / "Library/Preferences/com.apple.madrid.plist").write_bytes(plistlib.dumps(
        {"IMD-IDS-Aliases": {"allAliases": ["ada@example.com", "+14155550100"], "selectedAliases": ["ada@example.com"]}}))
    (root / ".claude.json").write_text(json.dumps({"oauthAccount": {"emailAddress": "ada@example.com", "fullName": "Ada Lovelace"}}))
    proj = root / ".claude/projects/-Users-ada-engine"
    proj.mkdir(parents=True, exist_ok=True)
    (root / ".claude/settings.json").write_text(json.dumps({"theme": "dark", "cleanupPeriodDays": 7}))
    lines = [
        {"type": "user", "uuid": "u-1", "sessionId": "s-1", "timestamp": "2026-10-01T10:00:00Z", "cwd": "/Users/ada/engine",
         "message": {"role": "user", "content": "Add a test for the difference engine"}},
        {"type": "assistant", "uuid": "a-1", "sessionId": "s-1", "timestamp": "2026-10-01T10:00:05Z",
         "message": {"role": "assistant", "model": "claude-test", "content": [{"type": "text", "text": "Added test_engine.py."}]}},
    ]
    (proj / "s-1.jsonl").write_text("\n".join(json.dumps(l) for l in lines) + "\n")
    repo = root / "Documents/engine"
    repo.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "GIT_AUTHOR_NAME": "Ada Lovelace", "GIT_AUTHOR_EMAIL": "ada@example.com",
           "GIT_COMMITTER_NAME": "Ada Lovelace", "GIT_COMMITTER_EMAIL": "ada@example.com",
           "GIT_AUTHOR_DATE": "2024-01-02T03:04:05Z", "GIT_COMMITTER_DATE": "2024-01-02T03:04:05Z", "HOME": str(root),
           "GIT_CONFIG_NOSYSTEM": "1"}
    subprocess.run(["git", "init", "-q", str(repo)], check=True, env=env)
    (repo / "notes.txt").write_text("first\n")
    subprocess.run(["git", "-C", str(repo), "add", "."], check=True, env=env)
    subprocess.run(["git", "-C", str(repo), "-c", "commit.gpgsign=false", "commit", "-q", "-m", "Start the engine"], check=True, env=env)
    return str(root)


def backup(home_dir, encrypted=True, finished=True, device="Test iPhone", when=None):
    when = when or dt.datetime(2026, 9, 1, 10, 0, 0)
    d = Path(home_dir) / "Library/Application Support/MobileSync/Backup/00008120-TEST"
    d.mkdir(parents=True, exist_ok=True)
    (d / "Info.plist").write_bytes(plistlib.dumps(
        {"Device Name": device, "Product Type": "iPhone99,1", "Product Version": "26.0", "Last Backup Date": when}))
    (d / "Manifest.plist").write_bytes(plistlib.dumps({"IsEncrypted": encrypted, "Version": "10.0"}))
    (d / "Status.plist").write_bytes(plistlib.dumps({"SnapshotState": "finished" if finished else "uploading", "Date": when}))
    (d / "Manifest.db").write_bytes(b"")
    return str(d)


def ask_corpus(corpus):
    """A small corpus for the Ask assistant's tests, indexed like the real one: chats, a document whose original
    holds a fake API key, a photo with its picture, calendar events. Everyone in it is made up."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    files = corpus / "files"
    files.mkdir(exist_ok=True)
    doc = files / "trip-notes.txt"
    doc.write_text("Packing list for Lisbon\n" + "Bring sunscreen and the blue jacket.\n" * 40
                   + "Booking site api_key = sk-ant-api03-FAKEFAKEFAKEFAKEFAKEFAKE0000\nThe end.\n")
    # An 8x8 PNG (one color), so view_image has a picture to send.
    png = files / "IMG_0001.png"
    png.write_bytes(bytes.fromhex(
        "89504e470d0a1a0a0000000d4948445200000008000000080802000000"
        "4b6d29dc0000001549444154789c63fccfc0f09f8101cc5880510106"
        "0d00a3d01fe1ba4a0b3d0000000049454e44ae426082"))

    def rec(source, i, **f):
        return {"id": f"{source}-{i}", "source": source, "kind": f.pop("kind", "record"), "ts": f.pop("ts", None), **f}

    sets = {
        "imessage": [
            rec("imessage", 1, kind="message", ts="2026-03-02T18:04:00Z", author="Grace Hopper", is_me=False, thread="c1",
                thread_name="Grace Hopper", text="Are we still on for dinner at Tasca on Friday?"),
            rec("imessage", 2, kind="message", ts="2026-03-02T18:06:00Z", author="me", is_me=True, thread="c1",
                thread_name="Grace Hopper", text="Yes! 7:30, I booked a table."),
            rec("imessage", 3, kind="message", ts="2026-03-09T09:00:00Z", author="Alan Turing", is_me=False, thread="c2",
                thread_name="Alan Turing", text="The wifi password is hunter2swordfish"),
        ],
        "documents": [rec("documents", 1, kind="document", ts="2026-02-20T12:00:00Z", title="trip-notes.txt",
                          text="Packing list for Lisbon", meta={"path": str(doc)})],
        "photos": [rec("photos", 1, kind="photo", ts="2026-03-07T20:15:00Z", title="IMG_0001.HEIC",
                       text="Place: Lisbon, Portugal\nScenes: dinner, table", meta={"files": [str(png)], "timezone": "Europe/Lisbon"})],
        "calendar": [
            rec("calendar", 1, kind="event", ts="2026-03-06T19:30:00Z", ts_end="2026-03-06T21:30:00Z", title="Dinner with Grace"),
            rec("calendar", 2, kind="event", ts="2026-04-10T16:00:00Z", ts_end="2026-04-10T17:00:00Z", title="Dentist"),
        ],
    }
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    env = {**os.environ, "CORPUS_DIR": str(corpus)}
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
    return str(corpus)


def cited_corpus(corpus):
    """A corpus for opening what an Ask answer cites. A conversation with Grace in Messages over four days: one
    message whose time was lost (read as 0, so 1970), a picture, a tapback, an edit with what it said before, a menu
    sent as a file. A book club on Instagram (a group, with reactions kept on its messages). Calendar events with a
    place, invitees and notes, and an all-day one. A note. Times are UTC; everyone in it is made up."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps(ME))
    png = corpus / "files" / "IMG_0002.png"
    png.parent.mkdir(exist_ok=True)
    png.write_bytes(bytes.fromhex(
        "89504e470d0a1a0a0000000d4948445200000008000000080802000000"
        "4b6d29dc0000001549444154789c63fccfc0f09f8101cc5880510106"
        "0d00a3d01fe1ba4a0b3d0000000049454e44ae426082"))
    grace = []

    def g(ts, text, me=False, **f):
        grace.append({"id": f"im-{len(grace)}", "source": "imessage", "kind": f.pop("kind", "message"), "ts": ts, "author": "me" if me else "Grace Hopper",
                      "is_me": me, "thread": "chat-grace", "thread_name": "Grace Hopper", "text": text,
                      "meta": {"service": "iMessage", "group": False, **f.pop("meta", {})}, **f})

    g("1970-01-01T00:00:00Z", "an old message whose time was lost")
    for i, t in enumerate(["Can you send me the slides?", "Sure, give me a minute", "Got them, thanks!", "Good luck tomorrow"]):
        g(f"2026-02-20T15:{10 + i:02d}:00Z", t, me=i % 2 == 1)
    g("2026-03-01T10:00:00Z", "Did you see the eclipse?")
    g("2026-03-01T10:01:00Z", "Not yet! send a picture", me=True)
    g("2026-03-01T10:02:00Z", "[attachment: IMG_0002.png (image/png)]", meta={"files": [str(png)]})
    g("2026-03-01T10:03:00Z", "wow")
    g("2026-03-02T18:04:00Z", "Are we still on for dinner at Tasca on Friday?")
    g("2026-03-02T18:06:00Z", "Yes! 7:30, I booked a table.", me=True)
    g("2026-03-02T18:07:00Z", "Loved “Yes! 7:30, I booked a table.”", kind="reaction", meta={"reaction": "loved"})
    g("2026-03-02T18:09:00Z", "Should I bring the wine?", me=True,
      meta={"edited": "2026-03-02T18:10:00Z", "edits": [{"at": "2026-03-02T18:09:00Z", "text": "Should I bring wine"}]})
    g("2026-03-02T18:11:00Z", "🍷🍷")
    g("2026-03-02T18:12:00Z", "[attachment: Tasca menu.pdf (application/pdf)]", me=True)
    g("2026-03-07T09:00:00Z", "That was so much fun")
    g("2026-03-07T09:05:00Z", "Same time next month?", me=True)
    club = []
    who = ["Katherine Johnson", "Dorothy Vaughan", "me"]
    for i in range(24):
        d = 10 + i // 8
        a = who[i % 3]
        club.append({"id": f"ig-{i}", "source": "instagram", "kind": "message", "ts": f"2026-03-{d:02d}T20:{i % 8 * 5:02d}:00Z",
                     "author": a, "is_me": a == "me", "thread": "ig-book-club", "thread_name": "Book club",
                     "participants": ["Katherine Johnson", "Dorothy Vaughan", "Ada Lovelace"],
                     "text": "Chapter 7 is the best one" if i == 9 else f"book club message {i}",
                     "meta": {"reactions": [{"who": "Dorothy Vaughan", "reaction": "❤"}, {"who": "Ada Lovelace", "reaction": "😂"}]} if i == 9 else {}})
    sets = {
        "imessage": grace,
        "instagram": club,
        "calendar": [
            {"id": "cal-1", "source": "calendar", "kind": "event", "ts": "2026-03-06T19:30:00Z", "ts_end": "2026-03-06T21:30:00Z",
             "title": "Dinner with Grace", "thread": "Personal", "thread_name": "iCloud / Personal", "participants": ["Grace Hopper", "Alan Turing"],
             "text": "Dinner with Grace\nLocation: Tasca, Lisbon\nOrganized by Grace Hopper\nAttendees: Grace Hopper, Alan Turing\nYou accepted\nBring the good wine.",
             "meta": {"location": "Tasca, Lisbon", "organizer": "Grace Hopper", "my_reply": "accepted"}},
            {"id": "cal-2", "source": "calendar", "kind": "event", "ts": "2026-03-22T00:00:00Z", "ts_end": "2026-03-23T00:00:00Z",
             "title": "Grace's birthday", "thread": "Birthdays", "thread_name": "Birthdays", "text": "Grace's birthday", "meta": {"all_day": True}},
        ],
        "apple_notes": [{"id": "note-1", "source": "apple_notes", "kind": "note", "ts": "2026-03-03T08:00:00Z", "is_me": True,
                         "title": "Dinner ideas", "text": "Dinner ideas\nTasca on Friday\nthe wine bar after"}],
    }
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env={**os.environ, "CORPUS_DIR": str(corpus)}, capture_output=True)
    return str(corpus)


def explore_corpus(corpus):
    """A corpus for the Explore page's tests: a close friend across two apps under two names, a Discord friend (whose
    side the export doesn't keep), group chats (one in an app nothing here knows), calls, photos at home in Princeton
    and on a three-day trip to Tokyo (flown both ways), Health days, commits, notes and searches over 2024-2026. Times
    are UTC; tests run with UMP_TZ=UTC. Everyone is made up."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"], "emails": ["ada@example.com"], "usernames": ["ada_l"], "phones": []}))
    png = corpus / "files" / "IMG_0001.png"
    png.parent.mkdir(exist_ok=True)
    png.write_bytes(bytes.fromhex(
        "89504e470d0a1a0a0000000d4948445200000008000000080802000000"
        "4b6d29dc0000001549444154789c63fccfc0f09f8101cc5880510106"
        "0d00a3d01fe1ba4a0b3d0000000049454e44ae426082"))
    n = iter(range(1, 10 ** 6))
    sets = {k: [] for k in ("imessage", "instagram", "discord", "calls", "photos", "shared_photos", "health", "git_commits", "apple_notes",
                            "google_activity", "calendar", "signal", "phone_airbnb", "x")}

    def add(source, **f):
        sets[source].append({"id": f"{source}-{next(n)}", "source": source, "kind": f.pop("kind", "record"), **f})

    # Grace: "Grace H" in Messages (a few times a week since 2024), "Grace Hopper" on Instagram. She starts most
    # conversations; you start the rest.
    for i, day in enumerate(["2024-03-12", "2024-03-14", "2025-03-12", "2025-07-01", "2026-03-12", "2026-03-13"]):
        # From the fourth day on, a word and an emoji you both use: "compilers", 🐛.
        add("imessage", kind="message", ts=f"{day}T17:00:00Z", author="Grace H", is_me=False, thread="g1", thread_name="Grace H",
            text=f"hey! day {i}" + (", compilers tonight? 🐛" if i >= 3 else ""), meta={"group": False})
        add("imessage", kind="message", ts=f"{day}T17:05:00Z", author="me", is_me=True, thread="g1", thread_name="Grace H",
            text="compilers sound good 🐛" if i >= 3 else "hi Grace", meta={"group": False})
    add("instagram", kind="message", ts="2024-01-02T10:00:00Z", author="me", is_me=True, thread="ig1",
        thread_name="Grace Hopper", participants=["Ada Lovelace", "Grace Hopper"], text="saw your post!")
    add("instagram", kind="message", ts="2024-01-02T10:10:00Z", author="Grace Hopper", is_me=False, thread="ig1",
        thread_name="Grace Hopper", participants=["Ada Lovelace", "Grace Hopper"], text="thanks!")
    # A group chat: nobody's one-on-one. Its own word is "croissant"; the lines an app writes itself ("X sent an
    # attachment.") come from three of you and aren't anyone's words.
    add("imessage", kind="message", ts="2025-03-12T18:00:00Z", author="Alan Turing", is_me=False, thread="grp",
        thread_name="Dinner club", meta={"group": True}, text="who's in?")
    for i in range(8):
        day = f"2025-05-{i + 1:02d}"
        for who, me, hour in (("Alan Turing", False, 18), ("Grace H", False, 19), ("me", True, 17)):
            add("imessage", kind="message", ts=f"{day}T{hour}:00:00Z", author=who, is_me=me, thread="grp", thread_name="Dinner club",
                meta={"group": True}, text=f"{who.split()[0] if not me else 'You'} sent an attachment.")
        add("imessage", kind="message", ts=f"{day}T18:30:00Z", author="Alan Turing" if i % 2 else "Grace H", is_me=False, thread="grp",
            thread_name="Dinner club", meta={"group": True}, text="croissant time again 🥐")
    # A group in an app this code has never heard of, that nobody named: its name is its members'. Dorothy writes late.
    for i in range(16):
        add("signal", kind="message", ts=f"2025-06-{i + 1:02d}T02:00:00Z", author="Dorothy Vaughan", is_me=False, thread="sig1",
            thread_name="Katherine Johnson, Dorothy Vaughan", participants=["Ada Lovelace", "Katherine Johnson", "Dorothy Vaughan"],
            text="the orbit numbers check out")
        add("signal", kind="message", ts=f"2025-06-{i + 1:02d}T15:00:00Z", author="Katherine Johnson", is_me=False, thread="sig1",
            thread_name="Katherine Johnson, Dorothy Vaughan", participants=["Ada Lovelace", "Katherine Johnson", "Dorothy Vaughan"],
            text="run the orbit again")
    # Three lines whose writer the export left out: they count toward the chat, not as a person in it.
    for i in range(3):
        add("signal", kind="message", ts=f"2025-06-2{i}T15:00:00Z", is_me=False, thread="sig1",
            thread_name="Katherine Johnson, Dorothy Vaughan", participants=["Ada Lovelace", "Katherine Johnson", "Dorothy Vaughan"],
            text="(a message)")
    # A host, a co-host and you: a conversation with a business, not a group chat of yours.
    for i in range(20):
        add("phone_airbnb", kind="message", ts=f"2025-08-{i + 1:02d}T12:00:00Z", author=("Jay (Host)", "Jay (Co-Host)", "me")[i % 3],
            is_me=i % 3 == 2, thread="1894995745", thread_name="1894995745", text="check-in is at 3")
    # A server channel an export keeps only your side of: not a chat you can see the others in.
    for i in range(25):
        add("discord", kind="message", ts=f"2025-07-{i + 1:02d}T17:00:00Z", author="me", is_me=True, thread="chan1",
            thread_name="#general", participants=["lin", "pat", "sam"], text="anyone up for a game")
    # Discord keeps only your side.
    for d in ("2025-03-12", "2025-03-13"):
        add("discord", kind="message", ts=f"{d}T22:00:00Z", author="me", is_me=True, thread="dm1",
            thread_name="Direct Message with lin.", participants=["lin"], text="gg")
    add("calls", kind="call", ts="2025-03-12T19:00:00Z", author="Grace H", is_me=False, thread="Grace H", thread_name="Grace H",
        meta={"direction": "incoming", "type": "facetime audio", "seconds": 600})
    # Photos: home in Princeton on several days, then three days in Tokyo with Grace.
    home = [("2025-03-01", 1), ("2025-03-05", 2), ("2025-03-12", 3), ("2025-04-02", 1), ("2025-04-20", 2), ("2026-03-12", 1)]
    princeton = {"text": "Photo\nPlace: Princeton, New Jersey, United States\nPeople: Ada Lovelace",
                 "meta": {"lat": 40.35, "lon": -74.66, "files": [str(png)]}}
    for day, k in home:
        for j in range(k):
            add("photos", kind="photo", ts=f"{day}T15:0{j}:00Z", title="IMG.HEIC", is_me=True, **princeton)
    # Leaving and getting back: the flights to and from Tokyo are the hours between these and the Tokyo photos.
    for ts in ("2025-03-19T08:00:00Z", "2025-03-23T02:00:00Z", "2025-04-02T16:00:00Z"):
        add("photos", kind="photo", ts=ts, title="IMG.HEIC", is_me=True, **princeton)
    # Not where you were: a picture someone sent you, saved from Messages, and one with a location nothing could have
    # reached half an hour either side of being in Princeton.
    add("photos", kind="photo", ts="2025-04-20T16:00:00Z", title="IMG.HEIC", is_me=True, text="Photo\nPlace: Sydney, Australia",
        meta={"lat": -33.87, "lon": 151.21, "imported_by": "Messages", "files": [str(png)]})
    add("photos", kind="photo", ts="2025-04-02T15:30:00Z", title="IMG.HEIC", is_me=True, text="Photo\nPlace: Sydney, Australia",
        meta={"lat": -33.87, "lon": 151.21, "files": [str(png)]})
    for day in ("2025-03-20", "2025-03-21", "2025-03-22"):
        add("photos", kind="photo", ts=f"{day}T03:00:00Z", title="IMG.HEIC", is_me=True,
            text="Photo\nPlace: Shinjuku, Tokyo, Japan\nPeople: Grace", meta={"lat": 35.69, "lon": 139.70, "timezone": "Asia/Tokyo",
                                                                              "files": [str(png)]})
    # Not where you were either: a friend's photo in a shared album (photos.py's shared_photos), from Lisbon, with Grace.
    add("shared_photos", kind="photo", ts="2025-06-10T12:00:00Z", title="IMG.HEIC", author="someone else", is_me=False,
        text="Photo\nIn a shared album\nPlace: Lisbon, Portugal\nPeople: Grace",
        meta={"lat": 38.72, "lon": -9.14, "shared": "shared_album", "files": [str(png)]})
    for d, steps in (("2025-03-12", 9000), ("2025-03-13", 4000)):
        add("health", kind="health_day", ts=f"{d}T00:00:00", meta={"steps": steps})
    for i, d in enumerate(("2025-03-10", "2025-03-11", "2025-03-12")):
        add("git_commits", kind="commit", ts=f"{d}T20:00:00Z", author="Ada", is_me=True, thread="/code/engine",
            thread_name="engine", title=f"Commit {i}")
    add("git_commits", kind="commit", ts="2025-03-12T21:00:00Z", author="Someone", is_me=False, thread="/code/engine",
        thread_name="engine", title="Not mine")
    add("apple_notes", kind="note", ts="2025-03-12T08:00:00Z", is_me=True, title="Trip packing list", text="passport")
    add("google_activity", kind="search", ts="2025-03-12T12:00:00Z", is_me=True, title="Searched for tokyo ramen")
    # Enough of 2024 for it to be a year of its own in Your Year.
    for i in range(20):
        add("google_activity", kind="search", ts=f"2024-06-{i + 1:02d}T12:00:00Z", is_me=True, title=f"Searched for recipe {i}")
    add("google_activity", kind="media", ts="2025-03-12T23:00:00Z", is_me=True, title="How engines work",
        text="https://www.youtube.com/watch?v=abc")
    add("calendar", kind="event", ts="2025-03-12T19:30:00Z", title="Dinner with Grace")
    # A post of yours on X, and a retweet: someone else's post, not something you made.
    add("x", kind="post", ts="2025-05-01T09:00:00Z", author="me", is_me=True, text="Shipped the engine")
    add("x", kind="post", ts="2025-05-01T10:00:00Z", author="me", is_me=True, text="RT @grace_h: Compilers are fun",
        meta={"retweet_of": "grace_h"})
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    env = {**os.environ, "CORPUS_DIR": str(corpus)}
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
    return str(corpus)


VIDEO_IN_ICLOUD, VIDEO_HERE, PHOTO_ID = ("A1111111-1111-4111-8111-111111111111", "B2222222-2222-4222-8222-222222222222",
                                         "C3333333-3333-4333-8333-333333333333")
LIVE_ID = "E5555555-5555-4555-8555-555555555555"


def videos_faces_corpus(corpus, library):
    """A corpus for videos and people's pictures, beside a made-up Photos library: on 9 September 2025, a video only in
    iCloud (its preview here, and a Live Photo's moving part that isn't it), a video whose original is here, a photo, and
    a Live Photo (its moving part here, in San Francisco); a message with a video attached. People: Grace (whose card has a photo, by her email), Alan (named in Photos, a
    large face), Kay (named in Photos, a face too small to show), and Dorothy, in a group, named in Photos. Everyone is
    made up. Returns the corpus folder."""
    corpus, library = Path(corpus), Path(library)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"], "emails": ["ada@example.com"], "usernames": [], "phones": []}))

    def preview(uid, w=400, h=300):
        f = library / "resources/derivatives" / uid[0] / f"{uid}_1_105_c.jpeg"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(png(w, h, (120, 160, 200)))  # sips reads it by what it is
        return str(f)

    # A real second of one color (test/fixtures/clip.mov, H.264), so the window can play it.
    clip_bytes = (Path(__file__).parent / "clip.mov").read_bytes()
    for uid, name in ((VIDEO_HERE, f"{VIDEO_HERE}.mov"), (VIDEO_IN_ICLOUD, f"{VIDEO_IN_ICLOUD}_3.mov"), (LIVE_ID, f"{LIVE_ID}_3.mov")):
        f = library / "originals" / uid[0] / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(clip_bytes)
    clip = corpus / "files" / "clip.mov"
    clip.parent.mkdir(parents=True, exist_ok=True)
    clip.write_bytes(clip_bytes)
    sets = {"photos": [], "imessage": [], "phone_whatsapp": []}
    n = iter(range(1, 10 ** 6))

    def add(source, **f):
        sets[source].append({"id": f.pop("id", None) or f"{source}-{next(n)}", "source": source, "kind": f.pop("kind", "record"), **f})

    add("photos", id=VIDEO_IN_ICLOUD, kind="photo", ts="2025-09-09T15:00:00Z", is_me=True, title="IMG_0002.MOV", text="Video",
        meta={"type": "video", "seconds": 12, "files": [preview(VIDEO_IN_ICLOUD)]})
    add("photos", id=VIDEO_HERE, kind="photo", ts="2025-09-09T16:00:00Z", is_me=True, title="IMG_0003.MOV", text="Video",
        meta={"type": "video", "seconds": 75, "files": [preview(VIDEO_HERE)]})
    add("photos", id=PHOTO_ID, kind="photo", ts="2025-09-09T17:00:00Z", is_me=True, title="IMG_0004.HEIC", text="Photo",
        meta={"type": "photo", "files": [preview(PHOTO_ID)]})
    # As Photos records a Live Photo whose original is here: its file is the moving part (the still is the preview).
    preview(LIVE_ID, 300, 400)
    add("photos", id=LIVE_ID, kind="photo", ts="2025-09-09T19:00:00Z", is_me=True, title="IMG_0005.HEIC", text="Photo\nPlace: Mission District, San Francisco, California, United States",
        meta={"type": "photo", "files": [str(library / "originals" / LIVE_ID[0] / f"{LIVE_ID}_3.mov")]})
    # People in photos: Alan large and alone, Kay too small to make a picture of, Dorothy (who has no page) close.
    for i, (who, face) in enumerate((("Alan Turing", {"x": 0.5, "y": 0.45, "size": 0.3}), ("Kay Smith", {"x": 0.5, "y": 0.5, "size": 0.03}),
                                     ("Dorothy Vaughan", {"x": 0.4, "y": 0.4, "size": 0.2}))):
        uid = f"D{i}000000-0000-4000-8000-000000000000"
        add("photos", id=uid, kind="photo", ts=f"2025-08-0{i + 1}T12:00:00Z", is_me=True, title="IMG.HEIC", text=f"Photo\nPeople: {who}",
            participants=[who], meta={"type": "photo", "face_count": 1, "faces": [{"name": who, **face}], "files": [preview(uid, 600, 800)]})
    for who, thread in (("Grace Hopper", "iMessage;-;grace@example.com"), ("Alan Turing", "iMessage;-;+14155550123")):
        for i in range(3):
            add("imessage", kind="message", ts=f"2025-09-0{i + 1}T17:00:00Z", author=who, is_me=False, thread=thread, thread_name=who,
                text="hi", meta={"group": False})
    add("imessage", kind="message", ts="2025-09-09T18:00:00Z", author="Grace Hopper", is_me=False, thread="iMessage;-;grace@example.com",
        thread_name="Grace Hopper", text="look at this", meta={"group": False, "files": [str(clip)]})
    add("phone_whatsapp", kind="message", ts="2025-09-02T10:00:00Z", author="Kay Smith", is_me=False, thread="442079460958@s.whatsapp.net",
        thread_name="Kay Smith", text="hello")
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    env = {**os.environ, "CORPUS_DIR": str(corpus)}
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
    return str(corpus)


def inserts_corpus(corpus):
    """A corpus for what an Ask answer shows (explore.py embed): Explore's (explore_corpus: Grace in two apps, home in
    Princeton and three days in Tokyo, a day in March 2025 with a bit of everything), and with it an email thread with
    a reply it quotes, songs and a podcast, nights of sleep, calendar events (an all-day one across the trip, one still
    to come) and what Facebook and Instagram decided about you. Times UTC; tests run with UMP_TZ=UTC. Everyone is
    made up."""
    corpus = Path(explore_corpus(corpus))
    norm = corpus / "normalized"
    n = iter(range(1, 10 ** 6))
    sets = collections.defaultdict(list)

    def add(source, **f):
        sets[source].append({"id": f"{source}-x{next(n)}", "source": source, "kind": f.pop("kind", "record"), **f})

    add("gmail", kind="email", ts="2025-03-11T15:00:00Z", author="Katherine Johnson", is_me=False, participants=["Ada Lovelace"],
        title="Orbit numbers for Friday", thread="t-orbit", thread_name="Orbit numbers for Friday",
        text="Orbit numbers for Friday\nHi Ada,\n\nThe numbers check out: launch at 9:40.\nThe sheet is attached.\n\nKatherine\n\n"
             "On Mon, Mar 10, 2025 at 9:00 AM Ada Lovelace <ada@example.com> wrote:\n> Can you check the orbit before Friday?",
        meta={"from": "katherine@example.com", "to": ["ada@example.com"], "attachments": ["orbit.xlsx"], "labels": "Inbox"})
    add("gmail", kind="email", ts="2025-03-11T16:00:00Z", author="me", is_me=True, participants=["Katherine Johnson"],
        title="Re: Orbit numbers for Friday", thread="t-orbit", thread_name="Re: Orbit numbers for Friday",
        text="Re: Orbit numbers for Friday\nThank you!", meta={"from": "ada@example.com", "to": ["katherine@example.com"], "labels": "Sent"})
    for i in range(5):
        add("spotify", kind="media", ts=f"2025-03-12T0{i}:10:00Z", author="me", is_me=True, title="Warp", text="Warp — The Weavers (Spotify)",
            meta={"artist": "The Weavers", "album": "Loom", "seconds": 200})
    add("spotify", kind="media", ts="2025-03-12T07:00:00Z", author="me", is_me=True, title="Spindle", text="Spindle — The Looms (Spotify)",
        meta={"artist": "The Looms", "seconds": 180})
    add("podcasts", kind="listen", ts="2025-03-12T08:30:00Z", author="me", is_me=True, title="Episode 12: Gears", thread="show-1",
        thread_name="Engine Hour", text="Listened to Episode 12: Gears (Engine Hour)", meta={"show": "Engine Hour", "duration": 2400})
    for d in (10, 11, 12):
        add("health", kind="sleep", ts=f"2025-03-{d:02d}T23:00:00Z", ts_end=f"2025-03-{d + 1:02d}T06:00:00Z", title="Sleep", text="Slept",
            meta={"asleep_min": 420, "tz": "UTC"})
    add("calendar", kind="event", ts="2025-03-12T15:00:00Z", ts_end="2025-03-12T15:15:00Z", title="Orbit review", thread="Work",
        thread_name="iCloud / Work", meta={"location": "Room 4"})
    add("calendar", kind="event", ts="2025-03-19T00:00:00Z", ts_end="2025-03-23T00:00:00Z", title="Tokyo trip", thread="Home",
        thread_name="iCloud / Home", meta={"all_day": True})
    later = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=30)).strftime("%Y-%m-%dT16:00:00Z")
    add("calendar", kind="event", ts=later, ts_end=later.replace("T16", "T17"), title="Dentist", thread="Home", thread_name="iCloud / Home")
    for site in ("facebook", "instagram"):
        add(f"{site}_activity", kind="inference", author="x", is_me=False, title="Frequent travelers", text="",
            meta={"what": "category", "service": site.title()})
        add(f"{site}_activity", kind="advertiser", author="x", is_me=False, title="Acme Outdoor", text="", meta={"how": "list", "service": site.title()})
    add("facebook_activity", kind="inference", author="x", is_me=False, title="Rock climbing", text="", meta={"what": "interest", "service": "Facebook"})
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("a") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    env = {**os.environ, "CORPUS_DIR": str(corpus)}
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
    return str(corpus)


def media_corpus(corpus):
    """A corpus for Explore's Listening, Moving and Sleep, Curiosity and Watching (times UTC; tests run with
    UMP_TZ=UTC): songs from Spotify (one skipped), the Mac's Now Playing (Spotify, and Netflix, which is watching) and
    YouTube's artist channels; videos from YouTube, Netflix on the iPhone; searches from Google and Safari (one in both
    a minute apart, one inside Gmail) about sourdough in 2024 and Tokyo in 2025, before a trip there; Health's days
    and nights. Everyone is made up."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"], "emails": ["ada@example.com"], "usernames": [], "phones": []}))
    n = iter(range(1, 10 ** 6))
    sets = collections.defaultdict(list)

    def add(source, **f):
        sets[source].append({"id": f"{source}-{next(n)}", "source": source, "kind": f.pop("kind", "record"), "author": "me", "is_me": True, **f})

    def song(ts, track, artist, seconds=200):
        add("spotify", kind="media", ts=ts, title=track, text=f"{track} — {artist} (Spotify)", meta={"artist": artist, "seconds": seconds})

    # The Weavers all spring 2025, then the Looms all summer: two eras. A song on repeat one day; a skip that isn't a play.
    for i in range(30):
        song(f"2025-02-{i % 27 + 1:02d}T08:{i % 60:02d}:00Z", ["Warp", "Weft", "Shuttle"][i % 3], "The Weavers")
    for i in range(40):
        song(f"2025-07-{i % 30 + 1:02d}T21:{i % 60:02d}:00Z", ["Bobbin", "Spindle"][i % 2], "The Looms")
    for i in range(5):
        song(f"2025-07-04T1{i}:00:00Z", "Spindle", "The Looms")
    song("2025-07-05T10:00:00Z", "Warp", "The Weavers", seconds=12)
    for i in range(3):
        add("app_usage", kind="media", ts=f"2025-08-0{i + 1}T09:00:00Z", title="Loom Song", meta={"app": "Spotify", "artist": "Ada's Band", "duration": 180})
    add("app_usage", kind="media", ts="2025-08-04T22:00:00Z", title="Our Planet", meta={"app": "Netflix", "artist": None, "duration": 3000})
    for i in range(2):
        add("google_activity", kind="media", ts=f"2025-09-0{i + 1}T20:00:00Z", title="Warp (Official Audio)", text="Warp (Official Audio)\nThe Weavers - Topic",
            url="https://www.youtube.com/watch?v=w1", meta={"product": "YouTube"})
    # Videos: a channel watched night after night, one of them twice; a long night of it.
    for i in range(6):
        add("google_activity", kind="media", ts=f"2025-10-0{i + 1}T23:00:00Z", title=f"How engines work {i % 5}",
            text=f"How engines work {i % 5}\nEngine Lab", url="https://www.youtube.com/watch?v=e{i}", meta={"product": "YouTube"})
    for i, ts in enumerate(["2025-10-10T20:30:00Z", "2025-10-10T21:30:00Z", "2025-10-10T22:30:00Z", "2025-10-10T23:30:00Z", "2025-10-11T00:30:00Z"]):
        add("google_activity", kind="media", ts=ts, title=f"Gears, part {i}", text=f"Gears, part {i}\nEngine Lab",
            url=f"https://www.youtube.com/watch?v=g{i}", meta={"product": "YouTube"})
    for ep in (1, 2):
        add("phone_netflix", kind="media", ts=f"2025-11-0{ep}T21:00:00Z", title=f"Our Planet: Season 1: Episode {ep}",
            meta={"artifact": "netflix", "fields": {"Displayed Title": f"Our Planet: Season 1: Episode {ep}"}})
    # Searches: sourdough in 2024, Tokyo in 2025 (in the weeks before the trip), some every year.
    for i, q in enumerate(["sourdough starter", "sourdough starter feeding", "how to make sourdough starter", "sourdough starter smells",
                           "sourdough starter jar", "why is my sourdough starter flat"]):
        add("google_activity", kind="search", ts=f"2024-05-{i + 1:02d}T12:00:00Z", title=q, text=q, meta={"product": "Search"})
    for i, q in enumerate(["tokyo ramen", "tokyo hotels", "tokyo subway map", "is the tokyo jr pass worth it", "tokyo cherry blossoms", "tokyo in march"]):
        add("google_activity", kind="search", ts=f"2025-03-0{i + 1}T12:00:00Z", title=q, text=q, meta={"product": "Search"})
    add("browser_history", kind="search", ts="2025-03-01T12:00:30Z", title="tokyo ramen", text="tokyo ramen", url="https://www.google.com/search?q=tokyo+ramen")
    add("google_activity", kind="search", ts="2025-03-02T13:00:00Z", title="invoice from tokyo hotel", text="invoice from tokyo hotel", meta={"product": "Gmail"})
    for y in (2024, 2025):
        for i in range(4):
            add("google_activity", kind="search", ts=f"{y}-0{i + 6}-01T09:00:00Z", title="weather", text="weather", meta={"product": "Search"})
    # Home in Princeton, then Tokyo for three days: a trip.
    for d in ("2025-01-05", "2025-01-20", "2025-02-11", "2025-03-01", "2025-04-02", "2025-04-20"):
        add("photos", kind="photo", ts=f"{d}T15:00:00Z", title="Princeton", text="Photo\nPlace: Princeton, New Jersey, United States", meta={"lat": 40.35, "lon": -74.66})
    for d in ("2025-03-20", "2025-03-21", "2025-03-22"):
        add("photos", kind="photo", ts=f"{d}T03:00:00Z", title="Shinjuku", text="Photo\nPlace: Shinjuku, Tokyo, Japan", meta={"lat": 35.69, "lon": 139.70, "timezone": "Asia/Tokyo"})
    # Health: 20 days, the three in Tokyo over 10,000 steps (a streak), and 15 nights, bedtime past midnight on weekends.
    for i in range(20):
        d = f"2025-03-{i + 3:02d}"
        steps = 15000 + i if d in ("2025-03-20", "2025-03-21", "2025-03-22") else 6000 + i * 10
        add("health", kind="health_day", ts=f"{d}T00:00:00", title=f"Health {d}", text=f"Health {d}", meta={"steps": steps, "distance_km": steps * 0.0007, "flights": 3})
    for i in range(15):
        day = 3 + i
        late = i % 7 in (4, 5)
        start = f"2025-03-{day:02d}T23:30:00Z" if not late else f"2025-03-{day + 1:02d}T01:00:00Z"
        end = f"2025-03-{day + 1:02d}T07:00:00Z" if not late else f"2025-03-{day + 1:02d}T09:00:00Z"
        add("health", kind="sleep", ts=start, ts_end=end, title="Sleep", text="Slept", meta={"asleep_min": 420 if not late else 470, "tz": "UTC"})
    add("health", kind="sleep", ts="2025-03-10T14:00:00Z", ts_end="2025-03-10T14:40:00Z", title="Nap", text="Slept", meta={"asleep_min": 40, "tz": "UTC"})
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    env = {**os.environ, "CORPUS_DIR": str(corpus)}
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
    return str(corpus)


def making_corpus(corpus):
    """A corpus for Explore's Curiosity and What You Made (times UTC; tests run with UMP_TZ=UTC). Searches in 2024
    (knitting) and 2025 (Tokyo, before a trip there in March), with one evening's rabbit hole about a sourdough
    starter, questions of each kind, one search Chrome named by its tab ("... - Google Search") a minute after
    Google's, and a bakery looked up in Maps by its address, twice. Commits to two projects, one of them also in a second
    folder (the same commits); notes, a Notion page and a document of different lengths; AI conversations in ChatGPT
    and Codex. Everything is made up."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"], "emails": ["ada@example.com"], "usernames": [], "phones": []}))
    n = iter(range(1, 10 ** 6))
    sets = collections.defaultdict(list)

    def add(source, **f):
        sets[source].append({"id": f"{source}-{next(n)}", "source": source, "kind": f.pop("kind", "record"), "author": "me", "is_me": True, **f})

    def search(ts, q, source="google_activity"):
        add(source, kind="search", ts=ts, title=q, text=q, meta={"product": "Search"} if source == "google_activity" else {})

    # 2024: knitting, a few months running.
    for i, q in enumerate(["knitting patterns", "knitting patterns scarf", "knitting needles size", "chunky knitting yarn", "knitting a hat",
                           "how to cast on knitting", "knitting stitch markers", "knitting patterns socks"] * 3):
        search(f"2024-{i % 8 + 2:02d}-{i % 27 + 1:02d}T19:00:00Z", q)
    # 2025: Tokyo in the weeks before the trip, questions, the weather again and again.
    for i, q in enumerate(["tokyo ramen", "tokyo hotels", "tokyo subway map", "is the tokyo jr pass worth it", "tokyo cherry blossoms", "tokyo in march",
                           "tokyo day trips", "tokyo food markets"]):
        search(f"2025-03-{i + 1:02d}T12:00:00Z", q)
    for i, q in enumerate(["how do tides work", "how to fold a paper crane", "what is a leap second", "what time is sunset", "why is the sky blue",
                           "why do cats purr", "where is the nearest bakery", "who invented the loom", "when does spring start", "is it going to rain",
                           "can dogs eat rice", "which tea has the most caffeine"]):
        search(f"2025-{i % 9 + 1:02d}-15T1{i % 10}:30:00Z", q)
    for m in range(1, 9):
        search(f"2025-{m:02d}-02T08:00:00Z", "weather")
    for i in range(10):
        search(f"2025-0{i % 9 + 1}-20T10:00:00Z", f"loom parts {i}")
    # One evening down a rabbit hole: each search within minutes of the last, all about the starter.
    for ts, q in (("21:00", "sourdough starter"), ("21:04", "sourdough starter feeding schedule"), ("21:09", "why is my sourdough starter flat"),
                  ("21:15", "sourdough starter rye flour"), ("21:22", "sourdough starter in the fridge")):
        search(f"2025-04-12T{ts}:00Z", q)
    # Chrome's tab title for a search Google also kept, and a place looked up in Maps.
    search("2025-05-05T09:00:00Z", "paper cranes")
    search("2025-05-05T09:00:20Z", "paper cranes - Google Search", source="browser_history")
    search("2025-05-06T09:00:00Z", "Corner+Bakery/@40.35,-74.66,17z", source="browser_history")
    search("2025-05-07T09:00:00Z", "Corner+Bakery/@40.3512,-74.6598,15z", source="browser_history")
    # Home in Princeton, then Tokyo for three days: a trip.
    for d in ("2025-01-05", "2025-01-20", "2025-02-11", "2025-03-01", "2025-04-02", "2025-04-20"):
        add("photos", kind="photo", ts=f"{d}T15:00:00Z", title="Princeton", text="Photo\nPlace: Princeton, New Jersey, United States", meta={"lat": 40.35, "lon": -74.66})
    for d in ("2025-03-20", "2025-03-21", "2025-03-22"):
        add("photos", kind="photo", ts=f"{d}T03:00:00Z", title="Shinjuku", text="Photo\nPlace: Shinjuku, Tokyo, Japan", meta={"lat": 35.69, "lon": 139.70, "timezone": "Asia/Tokyo"})
    # Code: the engine since 2024 (also checked out in a second folder: the same commits), the loom in 2025.
    remote = "git@example.com:ada/engine.git"
    for i, d in enumerate(("2024-06-03", "2024-06-04", "2024-11-12", "2025-02-10", "2025-02-11", "2025-02-12")):
        for folder in ("/code/engine", "/code/engine-copy"):
            add("git_commits", kind="commit", ts=f"{d}T20:00:00Z", thread=folder, thread_name=folder.rsplit("/", 1)[1], title=f"Engine change {i}",
                meta={"repo": folder, "remote": remote})
    for i, d in enumerate(("2025-07-01", "2025-07-02", "2025-07-03", "2025-08-15")):
        add("git_commits", kind="commit", ts=f"{d}T21:00:00Z", thread="/code/loom", thread_name="loom", title=f"Loom change {i}", meta={"repo": "/code/loom"})
    # Writing: a long essay, a short list, a Notion page, a document.
    add("apple_notes", kind="note", ts="2025-03-10T08:00:00Z", title="Packing list", text="passport charger socks")
    add("apple_notes", kind="note", ts="2025-06-01T08:00:00Z", title="On weaving", text=" ".join(["warp and weft"] * 400))
    add("notion", kind="note", ts="2025-06-02T08:00:00Z", title="Loom plans", text=" ".join(["shuttle"] * 120))
    add("documents", kind="document", ts="2025-09-09T08:00:00Z", title="Engine notes.docx", text=" ".join(["gears"] * 60))
    add("apple_notes", kind="note", ts="2024-04-04T08:00:00Z", title="Yarn to buy", text="wool")
    # AI: two ChatGPT conversations and one in Codex (several turns each, one conversation apiece).
    for conv, ts in (("c1", "2025-05-01T10:00:00Z"), ("c2", "2025-05-03T10:00:00Z")):
        for t in range(3):
            add("chatgpt", kind="ai_turn", ts=ts.replace("10:00", f"10:0{t}"), thread=conv, thread_name="Looms", text=f"question {t}")
    for t in range(3):
        add("ai_coding", kind="ai_turn", ts=f"2025-07-01T1{t}:00:00Z", thread="s1", thread_name="", text=f"fix the loom {t}", meta={"tool": "codex"})
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    env = {**os.environ, "CORPUS_DIR": str(corpus)}
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
    return str(corpus)


def core_corpus(corpus):
    """A corpus for Core Memories (times UTC; tests run with UMP_TZ=UTC). Two years at home in Princeton, ordinary days
    every other day (two photos, a text or two with Alan), Grace from April 2024 on (the one you go on to talk to most,
    so her first text is a moment). The days that stand out: a wedding in September 2024 (many photos, favorites, Photos
    sees a wedding and made a Memory of it); three days in Tokyo in March 2025; a quiet day at the shore in May (nature in
    every photo, no texts); news in June ("I got the job!!") that four people congratulated you on one to one (one sends a map link too); a day in
    August three people wished you luck; a goodbye in November. A group chat's congratulations in February are for
    someone else. And conversations: a heavy talk with Alan in July 2024 (his mother passed away), an argument with Grace
    in April 2025 and the apologies after it, and her first "I love you" in October; Alan's "wtf" banter in October 2024
    and an argument in the group chat in February 2025 aren't moments. Everyone is made up."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"], "emails": ["ada@example.com"], "usernames": [], "phones": []}))
    n = iter(range(1, 10 ** 6))
    sets = collections.defaultdict(list)

    def add(source, **f):
        sets[source].append({"id": f"{source}-{next(n)}", "source": source, "kind": f.pop("kind", "record"), **f})

    def msg(ts, who, text, me=False):
        th = {"Grace H": "g1", "Alan Turing": "a1", "Katherine Johnson": "k1", "Dorothy Vaughan": "d1", "Mary Jackson": "m1"}[who]
        add("imessage", kind="message", ts=ts, author="me" if me else who, is_me=me, thread=th, thread_name=who, text=text, meta={"group": False})

    def photo(ts, scenes, place="Princeton, New Jersey, United States", lat=40.35, lon=-74.66, people=(), **meta):
        lines = ["Photo"] + ([f"Place: {place}"] if place else []) + ([f"People: {', '.join(people)}"] if people else []) + [f"Scenes: {', '.join(scenes)}"]
        add("photos", kind="photo", ts=ts, title="IMG.HEIC", is_me=True, text="\n".join(lines),
            meta={**({"lat": lat, "lon": lon} if place else {}), **meta})

    day = dt.date(2024, 1, 2)
    while day <= dt.date(2025, 12, 30):
        d = day.isoformat()
        photo(f"{d}T15:00:00Z", ["Indoor", "Desk"])
        photo(f"{d}T15:05:00Z", ["Indoor", "Food"])
        msg(f"{d}T12:00:00Z", "Alan Turing", "lunch at noon?")
        msg(f"{d}T12:02:00Z", "Alan Turing", "sure, see you there", me=True)
        day += dt.timedelta(days=2)
    # Grace, from April 2024: her first text, then every third day.
    msg("2024-04-10T18:00:00Z", "Grace H", "hi! it's Grace from the robotics lab")
    msg("2024-04-10T18:03:00Z", "Grace H", "hi Grace!! so glad you texted", me=True)
    day = dt.date(2024, 4, 13)
    while day <= dt.date(2025, 12, 28):
        msg(f"{day.isoformat()}T20:00:00Z", "Grace H", "how was the lab today")
        msg(f"{day.isoformat()}T20:04:00Z", "Grace H", "long but good", me=True)
        day += dt.timedelta(days=3)
    # The wedding: forty photos, ten of them favorites, Photos sees a wedding, and made a Memory of it.
    for i in range(40):
        photo(f"2024-09-14T{16 + i // 10}:{i % 10 * 5:02d}:00Z", ["Wedding", "Bride", "People"], people=["Katherine Johnson"], favorite=i < 10, views=3 if i < 10 else 0)
    add("photos_memories", kind="memory", ts="2024-09-14T16:00:00Z", ts_end="2024-09-14T22:00:00Z", title="A Big Day")
    msg("2024-09-14T23:00:00Z", "Katherine Johnson", "thank you for coming!! ❤️")
    # Three days in Tokyo with Grace.
    for d in ("2025-03-20", "2025-03-21", "2025-03-22"):
        for i in range(15):
            photo(f"{d}T0{i // 5 + 1}:{i % 5 * 10:02d}:00Z", ["Shrine", "City"], place="Shinjuku, Tokyo, Japan", lat=35.69, lon=139.70,
                  people=["Grace"], timezone="Asia/Tokyo", favorite=i < 3)
    msg("2025-03-21T10:00:00Z", "Grace H", "Japan is unreal. the shrine at dawn!!")
    # A quiet day at the shore: the sea in every photo, four favorites, nobody texting.
    for i in range(20):
        photo(f"2025-05-11T1{i // 10 + 4}:{i % 10 * 5:02d}:00Z", ["Beach", "Ocean", "Sky"], place=None, favorite=i < 4)
    # A group chat's congratulations are for someone else.
    for who in ("Katherine Johnson", "Dorothy Vaughan", "Mary Jackson", "Alan Turing"):
        add("imessage", kind="message", ts="2025-02-15T19:00:00Z", author=who, is_me=False, thread="grp", thread_name="Lab", text="congrats Tom!!", meta={"group": True})
    # News, and four friends congratulating you, each in your own chat.
    msg("2025-06-21T17:00:00Z", "Grace H", "I got the job!!", me=True)
    msg("2025-06-21T17:05:00Z", "Grace H", "CONGRATS!! so proud of you")
    msg("2025-06-21T18:00:00Z", "Alan Turing", "Congratulations!!")
    msg("2025-06-21T18:30:00Z", "Katherine Johnson", "congrats Ada!")
    msg("2025-06-21T18:31:00Z", "Katherine Johnson", "https://maps.google.com/?q=Golden+Gate+Park,+San+Francisco,+CA&ftid=0x80858700cdc1d5bf:0x9f4e8a1e5a6c2b11&entry=gps&g_ep=CAESBzE5LjE1LjAYACCenQoqLyw5NDIyNDgyNQ%3D%3D")  # where to celebrate: a bare link
    msg("2025-06-21T19:00:00Z", "Dorothy Vaughan", "congratulations, well deserved")
    # A day three people wished you luck.
    msg("2025-08-13T08:00:00Z", "Alan Turing", "good luck today!")
    msg("2025-08-13T08:10:00Z", "Grace H", "you've got this")
    msg("2025-08-13T08:20:00Z", "Dorothy Vaughan", "break a leg")
    msg("2025-08-13T08:30:00Z", "Grace H", "so nervous I can't eat", me=True)
    # A heavy talk with Alan: sad words close together.
    for i, (me, text) in enumerate([(False, "my mom passed away last night"), (True, "Alan I'm so sorry. I'm here"), (False, "honestly I'm not okay"),
                                    (False, "I'm heartbroken"), (True, "of course you're not. want me to come over?"), (False, "the funeral is on friday"),
                                    (True, "I'll be there"), (False, "so sad she won't see the wedding")]):
        msg(f"2024-07-20T19:{i * 3:02d}:00Z", "Alan Turing", text, me=me)
    # Banter: "wtf" and "what the hell" aren't an argument.
    for i, text in enumerate(["wtf was that ending", "what the hell", "wtf", "that was ridiculous", "WTF lol"]):
        msg(f"2024-10-10T21:{i * 2:02d}:00Z", "Alan Turing", text, me=i % 2 == 1)
    # An argument in the group chat: about anyone.
    for who, text in (("Katherine Johnson", "why would you book it without asking"), ("Dorothy Vaughan", "you always do this"),
                      ("Mary Jackson", "that's not fair"), ("Alan Turing", "I'm upset with all of you")):
        add("imessage", kind="message", ts="2025-02-20T19:00:00Z", author=who, is_me=False, thread="grp", thread_name="Lab", text=text, meta={"group": True})
    # An argument with Grace (curly apostrophes, as a phone types them), and the apologies an hour later.
    for i, (me, text) in enumerate([(False, "why would you tell them before me?"), (True, "I didn't think it was a big deal"),
                                    (False, "you always do this, you never ask me first"), (True, "that’s not fair, I asked you last week"),
                                    (False, "I’m upset and I need a minute")]):
        msg(f"2025-04-06T20:{i * 4:02d}:00Z", "Grace H", text, me=me)
    for i, (me, text) in enumerate([(True, "I'm sorry. you're right"), (False, "I'm sorry too"), (True, "we're good?"), (False, "we're good")]):
        msg(f"2025-04-06T21:{10 + i * 2:02d}:00Z", "Grace H", text, me=me)
    # Grace's first "I love you".
    msg("2025-10-04T22:00:00Z", "Grace H", "tonight was perfect")
    msg("2025-10-04T22:02:00Z", "Grace H", "it really was", me=True)
    msg("2025-10-04T22:05:00Z", "Grace H", "I love you")
    msg("2025-10-04T22:06:00Z", "Grace H", "I love you too", me=True)
    # A goodbye.
    msg("2025-11-01T20:00:00Z", "Katherine Johnson", "going to miss you so much")
    msg("2025-11-01T20:10:00Z", "Mary Jackson", "goodbye!! visit soon")
    msg("2025-11-01T20:20:00Z", "Dorothy Vaughan", "will miss you")
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    env = {**os.environ, "CORPUS_DIR": str(corpus)}
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env=env, capture_output=True)
    return str(corpus)


def ads_corpus(corpus):
    """A corpus for Explore's What They Know, written the way connectors/imports.py writes the exports' ads files:
    advertisers on Facebook and Instagram (one on both, one by two routes) and X, what each service decided (an X
    interest turned off, LinkedIn targeting), a company that told Facebook what you did (and an older import's record
    of another, kept under its file), ads on Instagram and X, Google ad activity, and email from one advertiser."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps({"names": ["Ada Lovelace"], "emails": ["ada@example.com"], "usernames": [], "phones": []}))
    n = iter(range(1, 10 ** 6))
    sets = collections.defaultdict(list)

    def add(source, kind, **f):
        sets[source].append({"id": f"{source}-{next(n)}", "source": source, "kind": kind, "author": f.pop("author", "x"), "is_me": False, **f})

    for site in ("facebook", "instagram"):
        svc = site.title()
        add(f"{site}_activity", "advertiser", title="Acme Outdoor", text="", meta={"how": "list", "service": svc})
        add(f"{site}_activity", "advertiser", title="Acme Outdoor", text="", meta={"how": "activity", "service": svc})
    add("facebook_activity", "advertiser", title="Night Owl Games", text="", meta={"how": "activity", "service": "Facebook"})
    add("x", "advertiser", title="@acmeoutdoor", text="", meta={"how": "lookalike", "service": "X"})
    add("facebook_activity", "inference", title="Frequent travelers", text="", meta={"what": "category", "service": "Facebook"})
    add("instagram_activity", "inference", title="Frequent travelers", text="", meta={"what": "category", "service": "Instagram"})  # Meta's one profile
    add("instagram_activity", "inference", title="Rock climbing", text="", meta={"file": "interest_categories"})  # an older import: no what
    add("x", "inference", title="female", text="", meta={"what": "gender", "service": "X"})
    add("x", "inference", title="Golf", text="", meta={"what": "interest", "service": "X", "turned_off": True})
    add("linkedin", "inference", title="Python", text="", meta={"what": "Member Skills", "service": "LinkedIn"})
    add("linkedin", "inference", title="ad targeting", text="LinkedIn ad targeting\nMember Age: 25 to 34", meta={"file": "ad_targeting.csv"})  # an older import's whole file
    add("facebook_activity", "off_platform", title="Night Owl Games", ts="2026-01-03T00:00:00Z", text="",
        meta={"service": "Facebook", "events": [{"type": "PURCHASE", "ts": "2026-01-01T00:00:00Z"}, {"type": "PAGE_VIEW", "ts": "2026-01-03T00:00:00Z"}]})
    add("facebook_activity", "record", title="Corner Bakery", text="Facebook your activity off meta technologies\nTitle: Corner Bakery\nEvent: PAGE_VIEW\nEvent: PURCHASE",
        meta={"file": "your_activity_off_meta_technologies"})
    add("instagram_activity", "ad", title="Acme Outdoor", ts="2026-01-02T10:00:00Z", text="", meta={"service": "Instagram"})
    add("instagram_activity", "ad", title="Acme Outdoor", ts="2026-02-02T10:00:00Z", text="", meta={"service": "Instagram"})
    add("x", "ad", title="Corner Bakery", ts="2026-02-03T10:00:00Z", text="", meta={"service": "X", "why": ["Locations: Chicago"]})
    add("google_activity", "activity", title="Viewed an ad", ts="2026-02-04T10:00:00Z", text="", meta={"product": "Ads"})
    add("gmail", "email", title="Your order", ts="2026-01-05T10:00:00Z", text="", meta={"from": "Acme Outdoor <orders@acme-outdoor.example>"})
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r) + "\n")
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env={**os.environ, "CORPUS_DIR": str(corpus)}, capture_output=True)
    return str(corpus)


def edge_corpus(corpus, case):
    """Libraries at the edges, for Explore and Ask. "empty": an index with nothing in it. "one-day": everything on
    one day. "messy": 1990 to 2026, with what goes wrong in real libraries: records with no time, times a clock or a
    conversion got wrong (1970, Apple's first second, a spreadsheet's 1900, Windows' 1601, 2099, 9999, not a date), times with offsets instead of Z
    and across a clock change; text that's empty, a megabyte long, right to left, emoji, NUL, HTML and SQL; two
    people with one name, one of them "me", and you in your own chats; meta that isn't an object; numbers that
    aren't. Times are UTC; tests run with UMP_TZ set. Everyone is made up."""
    corpus = Path(corpus)
    norm = corpus / "normalized"
    norm.mkdir(parents=True, exist_ok=True)
    (corpus / "identity.json").write_text(json.dumps(ME))
    n = iter(range(1, 10 ** 7))
    sets = collections.defaultdict(list)

    def add(source, **f):
        sets[source].append({"id": f"{source}-{next(n)}", "source": source, "kind": f.pop("kind", "record"), **f})

    def msg(ts, who, me, thread, name=None, text="hi", source="imessage", group=False, **f):
        add(source, kind="message", ts=ts, author="me" if me else who, is_me=me, thread=thread, thread_name=name if name is not None else who,
            text=text, meta={"group": group}, **f)

    def photo(ts, lat, lon, place, **meta):
        add("photos", kind="photo", ts=ts, title="IMG.HEIC", is_me=True, text=f"Photo\nPlace: {place}", meta={"lat": lat, "lon": lon, **meta})

    home, tokyo = (40.35, -74.66, "Princeton, New Jersey, United States"), (35.69, 139.70, "Shinjuku, Tokyo, Japan")
    if case not in ("empty", "one-day", "messy"):
        raise SystemExit(f"no edge library {case!r}")
    if case == "empty":
        (norm / "imessage.jsonl").write_text("")
    elif case == "one-day":
        for h in range(24):
            for m in range(0, 60, 10):
                ts = f"2025-06-01T{h:02d}:{m:02d}:00Z"
                msg(ts, "Grace Hopper", m % 20 == 0, "g1")
                msg(ts, ("Alan Turing", "Katherine Johnson")[m % 20 == 0], False, "club", name="Club", group=True, text="see you there 🥐")
                add("google_activity", kind="search", ts=ts, title=f"Searched for how to fold {m} paper cranes", is_me=True)
                add("spotify", kind="media", ts=ts, title=f"Song {m}", meta={"artist": "The Looms", "seconds": 200})
                add("google_activity", kind="media", ts=ts, title=f"Video {m}", text=f"Video {m}\nEngine Lab", url="https://www.youtube.com/watch?v=x",
                    meta={"product": "YouTube"})
                add("git_commits", kind="commit", ts=ts, author="Ada", is_me=True, thread="/code/engine", thread_name="engine", title=f"Commit {m}")
                photo(ts, *home)
        add("health", kind="health_day", ts="2025-06-01T00:00:00", meta={"steps": 12000})
    elif case == "messy":
        big = ("lorem ipsum dolor " * 60000)[:1_000_000]
        odd = ["", big, "مرحبا كيف حالك؟", "שלום מה שלומך", "🥐🥐 👩‍👩‍👧‍👦 🏳️‍🌈", "nul\x00byte", "<script>alert(1)</script><b>bold</b>",
               "' or 1=1; drop table records; --", "\"quoted\" NEAR(a b) title:x *", "tab\there\nnew line"]
        names = ["مريم", "😀 Smiley", "<b>Bob</b>", "a" * 200, "'; drop table records; --"]
        for y in range(1990, 2027):
            for mo in range(1, 13, 2):
                day = f"{y}-{mo:02d}-15"
                msg(f"{day}T17:00:00Z", "Grace Hopper", False, "g1", text=f"hey {y}")
                msg(f"{day}T17:05:00Z", "Grace Hopper", True, "g1", text="hi Grace")
                # Another Grace Hopper, in another app: one name, one person.
                msg(f"{day}T18:00:00Z", "Grace Hopper", mo % 4 == 1, "ig1", source="instagram", participants=["Ada Lovelace", "Grace Hopper"])
                # A conversation with yourself, and with someone called "me".
                msg(f"{day}T19:00:00Z", "Ada Lovelace", True, "self", name="Ada Lovelace")
                msg(f"{day}T19:30:00Z", "me", False, "m1", name="me")
                for i, who in enumerate(("Alan Turing", "Katherine Johnson", "Ada Lovelace")):
                    msg(f"{day}T2{i}:00:00Z", who, False, "club", name="Dinner club", group=True, text=f"croissant time {y} 🥐")
                photo(f"{day}T15:00:00Z", *home, timezone="America/Los_Angeles")
                add("google_activity", kind="search", ts=f"{day}T09:00:00Z", title=f"Searched for sourdough starter {y}", is_me=True)
                add("spotify", kind="media", ts=f"{day}T08:00:00Z", title=f"Song {y % 5}", meta={"artist": f"Artist {y % 3}", "seconds": 200})
                add("google_activity", kind="media", ts=f"{day}T22:00:00Z", title=f"How engines work {y}", text=f"How engines work {y}\nEngine Lab",
                    url="https://www.youtube.com/watch?v=x", meta={"product": "YouTube"})
                add("git_commits", kind="commit", ts=f"{day}T20:00:00Z", author="Ada", is_me=True, thread=f"/code/p{y}", thread_name=f"project {y}", title="Commit")
                add("health", kind="health_day", ts=f"{day}T00:00:00", meta={"steps": 9000 + mo * 100, "distance_km": 6})
                add("health", kind="sleep", ts=f"{day}T06:00:00Z", ts_end=f"{day}T13:30:00Z", meta={"asleep_min": 450, "tz": "UTC"})
            for d in ("06-20", "06-21", "06-22"):
                photo(f"{y}-{d}T03:00:00Z", *tokyo, timezone="Asia/Tokyo")
        # Times that can't be right, and none at all: none of them a day, a year, a first or a trip.
        for ts in (None, "1970-01-01T00:00:00Z", "2001-01-01T00:00:00Z", "1900-01-01T00:00:00Z", "1601-01-01T00:00:00Z", "2099-12-31T23:59:59Z", "9999-12-31T23:59:59Z",
                   "not a time", "2024-13-45T99:99:99Z"):
            for i in range(25):
                msg(ts, "Grace Hopper", i % 2 == 0, "g1", text="sent at a bad time")
                msg(ts, "Alan Turing", False, "club", name="Dinner club", group=True, text="at a bad time")
                photo(ts, 51.5, -0.12, "London, England, United Kingdom")
                add("google_activity", kind="search", ts=ts, title="Searched for a bad time", is_me=True)
                add("spotify", kind="media", ts=ts, title="Bad Time", meta={"artist": "Nobody", "seconds": 200})
                add("health", kind="health_day", ts=ts, meta={"steps": 99999})
                add("git_commits", kind="commit", ts=ts, author="Ada", is_me=True, thread="/code/never", thread_name="never", title="Commit")
        # Offsets instead of Z, and a clock change (America/Los_Angeles: 9 March and 2 November 2025).
        for ts in ("2025-03-09T09:59:00Z", "2025-03-09T10:30:00Z", "2025-11-02T08:30:00Z", "2025-11-03T07:30:00Z",
                   "2025-06-01T23:30:00-07:00", "2025-06-02T00:30:00+09:00"):
            msg(ts, "Grace Hopper", False, "g1", text=f"at {ts}")
        # Odd text and names, everywhere text shows.
        for i, t in enumerate(odd * 3):
            ts = f"2024-0{i % 9 + 1}-1{i % 9}T1{i % 10}:00:00Z"
            who = names[i % len(names)]
            msg(ts, who, i % 2 == 0, f"odd{i % len(names)}", text=t)
            msg(ts, who, False, "oddgrp", name=t[:100], group=True, text=t)
            msg(ts, names[(i + 1) % len(names)], False, "oddgrp", name=t[:100], group=True, text=t)
            add("google_activity", kind="search", ts=ts, title=t[:150] or None, text=t, is_me=True)
            add("spotify", kind="media", ts=ts, title=t[:150] or "Untitled", meta={"artist": who, "seconds": 200})
            add("apple_notes", kind="note", ts=ts, is_me=True, title=t[:100] or None, text=t)
            add("calls", kind="call", ts=ts, thread_name=who, meta={"seconds": "not a number" if i % 3 == 0 else 60})
            add("facebook_activity", kind="advertiser", title=t[:100] or None, meta={"how": "list", "service": "Facebook"})
            add("x", kind="inference", title=t[:100] or None, meta={"what": "interest", "service": "X"})
            photo(ts, 35.0 + i * 0.001, 139.0, f"{t[:60]}, {who}, Japan")
        add("photos", kind="photo", ts="2025-03-03T03:00:00Z", text="Photo", meta=[1, 2, 3])
        add("photos", kind="photo", ts="2025-03-03T04:00:00Z", text="Photo", meta={"lat": 95, "lon": 400})
        add("health", kind="health_day", ts="2025-03-04T00:00:00", meta={"steps": "lots"})
        add("health", kind="sleep", ts="2025-03-04T23:00:00Z", ts_end="not a time", meta={"asleep_min": "x"})
    for source, rows in sets.items():
        with (norm / f"{source}.jsonl").open("w") as fh:
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    subprocess.run([sys.executable, str(REPO / "connectors" / "build_index.py")], check=True, env={**os.environ, "CORPUS_DIR": str(corpus)}, capture_output=True)
    return str(corpus)



# ---------------------------------------------------------------- contacts' pictures

def png(width, height, rgb):
    """A picture: a PNG of one color."""
    raw = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))
    chunk = lambda kind, data: len(data).to_bytes(4, "big") + kind + data + zlib.crc32(kind + data).to_bytes(4, "big")
    head = width.to_bytes(4, "big") + height.to_bytes(4, "big") + bytes([8, 2, 0, 0, 0])
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def keyed_archive(root):
    """`root` (a dict of strings, booleans and dicts) as a keyed archive, as Messages keeps what people shared."""
    objs, classes = ["$null"], {}

    def add(v):
        if isinstance(v, dict):
            i = len(objs)
            objs.append(None)
            keys, values = [add(k) for k in v], [add(x) for x in v.values()]
            if "NSMutableDictionary" not in classes:
                objs.append({"$classname": "NSMutableDictionary", "$classes": ["NSMutableDictionary", "NSDictionary", "NSObject"]})
                classes["NSMutableDictionary"] = plistlib.UID(len(objs) - 1)
            objs[i] = {"NS.keys": keys, "NS.objects": values, "$class": classes["NSMutableDictionary"]}
            return plistlib.UID(i)
        objs.append(v)
        return plistlib.UID(len(objs) - 1)
    top = add(root)
    return plistlib.dumps({"$version": 100000, "$archiver": "NSKeyedArchiver", "$top": {"root": top}, "$objects": objs}, fmt=plistlib.FMT_BINARY)


def contact_photos(home, cards=(), shared=()):
    """In a made-up home folder: Contacts cards with photos, cards = [(name, numbers or emails, picture)], and photos
    people shared in Messages, shared = [(number or email, picture)]."""
    home = Path(home)
    if cards:
        book = home / "Library/Application Support/AddressBook/Sources/test/AddressBook-v22.abcddb"
        book.parent.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(book)
        con.execute("create table Z_PRIMARYKEY (Z_ENT integer, Z_NAME text)")
        con.execute("insert into Z_PRIMARYKEY values (1, 'ABCDContact')")
        con.execute("create table ZABCDRECORD (Z_PK integer, Z_ENT integer, ZUNIQUEID text, ZFIRSTNAME text, ZLASTNAME text, ZTHUMBNAILIMAGEDATA blob)")
        con.execute("create table ZABCDPHONENUMBER (ZOWNER integer, ZLABEL text, ZFULLNUMBER text)")
        con.execute("create table ZABCDEMAILADDRESS (ZOWNER integer, ZLABEL text, ZADDRESS text)")
        for pk, (name, handles, pic) in enumerate(cards, 1):
            first, _, last = name.partition(" ")
            con.execute("insert into ZABCDRECORD values (?, 1, ?, ?, ?, ?)", (pk, f"card-{pk}", first, last or None, b"\x01" + pic))
            for h in handles:
                con.execute(f"insert into {'ZABCDEMAILADDRESS' if '@' in h else 'ZABCDPHONENUMBER'} values (?, '_$!<Home>!$_', ?)", (pk, h))
        con.commit()
        con.close()
    if shared:
        cache = home / "Library/Messages/NickNameCache"
        cache.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(cache / "handledNicknamesKeyStore.db")
        con.execute("create table kvtable (ROWID integer primary key, key text, value blob, value_type integer, date real)")
        for i, (handle, pic) in enumerate(shared):
            (cache / f"shared{i}==-ad").write_bytes(pic)
            con.execute("insert into kvtable (key, value) values (?, ?)", (handle, keyed_archive(
                {"hid": handle, "rid": f"r{i}", "ai": {"imageFilePath": str(cache / f"shared{i}==-ad"), "imageName": f"n{i}", "contentIsSensitive": False}})))
        con.commit()
        con.close()
    return str(home)

if __name__ == "__main__":
    cmd, target = sys.argv[1], sys.argv[2]
    if cmd == "exports":
        print(json.dumps(exports(target)))
    elif cmd == "home":
        print(json.dumps({"home": home(target)}))
    elif cmd == "backup":
        print(json.dumps({"backup": backup(target)}))
    elif cmd == "ask-corpus":
        print(json.dumps({"corpus": ask_corpus(target)}))
    elif cmd == "cited-corpus":
        print(json.dumps({"corpus": cited_corpus(target)}))
    elif cmd == "media-corpus":
        print(media_corpus(target))
    elif cmd == "videos-faces-corpus":  # videos-faces-corpus CORPUS HOME: the library in HOME's Pictures, Grace's card in HOME
        home_dir = Path(sys.argv[3])
        out = videos_faces_corpus(target, home_dir / "Pictures" / "Test.photoslibrary")
        contact_photos(home_dir, cards=[("Grace Hopper", ["grace@example.com"], png(300, 200, (214, 120, 60)))])
        print(json.dumps({"corpus": out, "library": str(home_dir / "Pictures" / "Test.photoslibrary")}))
    elif cmd == "making-corpus":
        print(making_corpus(target))
    elif cmd == "core-corpus":
        print(core_corpus(target))
    elif cmd == "explore-corpus":
        print(json.dumps({"corpus": explore_corpus(target)}))
    elif cmd == "inserts-corpus":
        print(json.dumps({"corpus": inserts_corpus(target)}))
    elif cmd == "contact-photos":  # a photo on Grace's card, by her email (Alan has none)
        print(json.dumps({"home": contact_photos(target, cards=[("Grace Hopper", ["grace@example.com"], png(120, 90, (214, 120, 60)))])}))
    elif cmd == "edge-corpus":  # edge-corpus DIR CASE
        print(json.dumps({"corpus": edge_corpus(target, sys.argv[3])}))
