#!/usr/bin/env python3
"""Build the messaging training set: each chat as you saw it, with what you wrote next.

Reads corpus.nosync/corpus.db read-only and writes train/val/test.jsonl in chat format,
a manifest of counts, and rejects.jsonl with everything left out and why. Standard
library only; nothing leaves this Mac.

    python3 training/build_sft.py --output corpus.nosync/training/sft/2026-10-24

One example is a stretch of one chat: turns from the world (what happened since you last
wrote — who said what and when, and the time now) alternate with your replies, and every
reply carries loss. A reply is a burst: consecutive messages you sent within 2 minutes of
each other. A burst the rules leave out stays in the world's turn, as something you sent. A
chat is cut into stretches of about 48,000 characters; a new stretch opens with the last
4,000 characters of the chat before it, so no reply is without context. `--format burst` writes the older form instead:
one example per burst, its input the previous 16 messages. Splits are by chat, so no chat
is in two. Tokenizing happens in the trainer, not here.

What counts as typed text, and what doesn't, was settled by reading: platform notices
(calls, tapbacks, "You sent an attachment."), game moves and media placeholders are
events, shown in context as short tokens and never used as targets.
"""
import argparse
import difflib
import hashlib
import html
import json
import os
import re
import sqlite3
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from zoneinfo import ZoneInfo

from sft_families import reconcile

ROOT = Path(__file__).resolve().parents[1]
VERSION = 'sft-v5'
# Sources with timestamps and both sides of the conversation. Discord's export has only
# your side and no time zone; the phone copy of X DMs duplicates the native export;
# Airbnb is hosts' templated broadcasts (door codes, Wi-Fi passwords), none of your voice.
SOURCES = {'imessage': 'iMessage', 'instagram': 'Instagram', 'messenger': 'Messenger',
           'google_chat': 'Google Chat', 'phone_whatsapp': 'WhatsApp', 'phone_wechat': 'WeChat', 'x': 'X'}
BOTS = {'Meta AI'}
MAIL_SOURCES = {'gmail': 'Gmail', 'hotmail': 'Hotmail'}  # --source mail: a thread is a chat, one mail is one message
MAIL_MESSAGE_CHARS = 6000  # a mail is cut here (a chat message at MESSAGE_CHARS)
FORWARD = re.compile(r'\n*-{3,} ?Forwarded message ?-{3,}.*|\n*Begin forwarded message:.*', re.S)  # the forwarded mail is not your words
DANGLING_QUOTE = re.compile(r'(?:\A|\n)[ \t]*On [^\n]{5,300}(?:\n[^\n]{1,200})?\s*wrote:\s*\Z')  # the quote's header, on its own line or wrapped onto two, left behind by the parser's cut
MAIL_SIGNATURE = re.compile(r'\n*(?:Get Outlook for \w+|Sent from (?:Outlook|Mail|my \w+|Yahoo Mail))[^\n<]*(?:<[^>\n]*>)?\s*$', re.I)
BURST_GAP = 120         # seconds between your messages for them to count as one reply: read pairs say a message under
                        # 2 min after yours finishes the same reply (58 of 60), one 2–5 min after is a new one half the time
CONTEXT_MESSAGES = 16   # prior messages shown
CONTEXT_DAYS = 14       # and none older than this
MESSAGE_CHARS = 2000    # a single message is cut here
LINE_CHARS = 1200       # a single message shown in context is cut here
CONTEXT_CHARS = 12000   # the whole transcript; the oldest messages go first
LABEL_CHARS = 30        # a speaker's name is cut here (one contact is saved as 40 repeated words)
LONG_TARGET = 80        # a reply this long sent to several chats is kept once, in train
STRETCH_CHARS = 48000   # a chat is rendered in stretches of about this many characters of chat (up to ~28K tokens); ~ lines come on top
WARMUP_CHARS = 4000     # a stretch opens with this much of the chat before it, whatever its age
GAP_HOURS = 6           # a stretch that must close is cut at the most recent pause this long in its last quarter
OBSERVATION_CHARS = 8000  # one turn from the world is cut here, oldest lines first
# Context from outside the chat (--context): what you wrote elsewhere at the time, what you did that day, what you looked
# up, who the people are. Rendered as "~" lines in the world's turns, strictly before the reply they precede.
CONTEXT_CHANNELS = ('elsewhere', 'day', 'search', 'people')
CONTEXT_LINES = {'elsewhere': 8, 'day': 6, 'search': 4}  # --select recent: at most this many ~ lines of each kind in one turn from the world
SELECT_HOURS = 24        # --select relevant: what you did this long before a reply is a candidate for its turn from the world
SELECT_RECENT_MIN = 15   # everything from the last this-many minutes is shown, however short
SELECT_LINES = 6         # at most this many ~ lines in one turn from the world: six carry what eight do, at three quarters of the tokens
CONTEXT_STRETCH_CHARS = 20000  # once a stretch has shown this many characters of ~ lines, its later turns show only the last 15 minutes' lines
SELECT_MIN_WORDS = 3     # an older item must say this much to be a candidate; links and emoji alone are not
SELECT_RARE = 0.0005     # a word stem in at most this share of your messages is rare: sharing one with the chat is relevance
SELECT_CHAT_LINES = 15   # the chat lines the overlap is measured against
STEM = re.compile(r"[a-z][a-z']{3,}")
STEM_STOP = set('about after again also always another anyone anything around because been before being between both could does doing down each even '
                'every first from getting going good great have having here into just know like little long look make many maybe more most much need '
                'never only other over people please pretty probably really right said same should since some something still such sure take than that '
                'them then there these they thing think this those though through time today tonight tomorrow under very want week what when where which '
                'while will with would your yeah yall gonna wanna lmao haha okay thanks thank'.split())
HASHY = re.compile(r'[0-9a-f]{16,}|\d{6,}')  # an address that is an id, not a person
INCREMENTAL_SECONDS = 600  # a search that is the start of the next one this soon is the same search, half typed
CONTEXT_TURN_CHARS = 1800  # and this many characters of them all
CONTEXT_ITEM_CHARS = 200   # one ~ line is cut here
SYSTEM_CHAT = (
    'You are {name}. Below is one of your text conversations.\n'
    '- The user messages show the chat. The first one begins with the chat\'s name, the app and your time zone.\n'
    '- Each message starts on a new line with the time it was sent and who sent it; its extra lines are indented. '
    'Your own messages appear as {name}.\n'
    '- The last line of each user message, "Now:", is the current time. A user message with only "Now:" means nothing new '
    'happened before you wrote again.\n'
    '- The assistant messages are what you wrote next.\n'
    '- [photo], [sticker] and other tags in brackets stand for things not shown as text.\n'
    '- Times are your local time. A place after a time means you were in that place\'s time zone then.')
SYSTEM_MAIL = (
    'You are {name}. Below is one of your email threads.\n'
    '- The user messages show the thread. The first one begins with the people in it, the subject when you didn\'t start it, '
    'the mail service and your time zone.\n'
    '- Each email starts on a new line with the time it was sent and who sent it; its extra lines are indented. '
    'Your own emails appear as {name}.\n'
    '- The last line of each user message, "Now:", is the current time. A user message with only "Now:" means nothing new '
    'happened before you wrote again.\n'
    '- The assistant messages are the emails you wrote next.\n'
    '- [photo], [attachment] and other tags in brackets stand for things not shown as text.\n'
    '- Times are your local time. A place after a time means you were in that place\'s time zone then.')
SYSTEM_CONTEXT = '\n- Lines starting with ~ are things you did or knew outside this {where}.'
# The last line: what to write. The bullets above only describe the transcript; starting from a model that is told to
# write the next message puts it closer to the replies it is trained on (an untrained gpt-oss-20b texted more like a
# person with it: judged style +0.38, decisions unchanged; evals/decisions/DESIGN.md).
INSTRUCTION_CHAT = '\nWrite your next message in this chat as {name} would text it. Only the message, nothing else.'
INSTRUCTION_MAIL = '\nWrite your next email in this thread as {name} would write it. Only the email, nothing else.'
SYSTEM_NOTE = (
    'You are {name}. Below is one of your notes.\n'
    '- The user message gives the note\'s title (unless the note is one line), the app it is in and its folder when it has '
    'one. Its last line, "Now:", is the current time, in your time zone.\n'
    '- Quoted material is reference context; [quoted model output] marks its original place.\n'
    '- The assistant message is the note.\n'
    '- [attachment] and other tags in brackets stand for things not shown as text.')
SYSTEM_NOTE_PARTS = '\n- This note is long, so it comes in parts; a later part begins with the end of the part before it.'
INSTRUCTION_NOTE = '\nWrite the note. Only the note, nothing else.'
# --source documents: two kinds. A document of yours is yours to write, like a note; one in your files that you didn't
# necessarily write (it names you, or it's a file in one of your projects) is there for what it says about your life.
SYSTEM_DOC = (
    'You are {name}. Below is one of your documents.\n'
    '- The user message gives where it is in your files: its folder and file name. Its last line, "Now:", is the current '
    'time, in your time zone.\n'
    '- The assistant message is the document.')
INSTRUCTION_DOC = '\nWrite the document. Only the document, nothing else.'
SYSTEM_KEPT = (
    'You are {name}. Below is a document in your files that you did not necessarily write: one that names you, '
    'one you edited, or a file in one of your projects.\n'
    '- The user message gives where it is in your files (its folder and file name), and who made it or where it came '
    'from when that is known. Its last line, "Now:", is the current time, in your time zone.\n'
    '- The assistant message is the document as it reads.')
INSTRUCTION_KEPT = '\nWrite out the document. Only the document, nothing else.'
SYSTEM_DOC_PARTS = '\n- This document is long, so it comes in parts; a later part begins with the end of the part before it.'
DOC_SOURCES = ('documents', 'imported_documents')
DOC_TYPES = {'.docx': 'Word document', '.doc': 'Word document', '.pages': 'Pages document', '.rtf': 'RTF document',
             '.odt': 'OpenDocument text', '.tex': 'LaTeX file', '.md': 'Markdown file', '.markdown': 'Markdown file',
             '.txt': 'text file', '.pptx': 'PowerPoint deck', '.key': 'Keynote deck', '.pdf': 'PDF', '.html': 'web page',
             '.htm': 'web page', '.webarchive': 'web page', '.xlsx': 'Excel spreadsheet', '.numbers': 'Numbers spreadsheet'}
TYPED = {'.docx', '.doc', '.pages', '.rtf', '.odt', '.tex', '.md', '.markdown', '.txt', '.pptx', '.key'}  # made by typing, not printed or saved
DOC_MIN_CHARS = 200          # less is a name, a stub or a title page
VERSION_LIKE = 0.6           # two documents of one name this alike are versions: the newest is kept
CONTAINED = 0.8              # a note or document with this share of its passages inside a bigger one is a draft or a copy of it
SOFTWARE_PATH = re.compile(r'/(?:[^/]+\.app|[^/]+\.framework|Contents|node_modules|site-packages|vendor|third_party)/')  # inside software
LICENSE_TEXT = re.compile(r'(?i)license agreement|permission is hereby granted|licensed under the|copyright \(c\)|all rights reserved')
# What Pages, Keynote and Numbers files carry besides your text: their locale's date formats, quarters, eras, names of days.
IWORK_LOCALE = re.compile(r"(?i)(?:[1-4](?:st|nd|rd|th) quarter|q[1-4]|before christ|anno domini|bc|ad|am|pm|"
                          r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|sun|mon|tue|wed|thu|fri|sat)[a-z]*)")
IWORK_FORMAT = re.compile(r"[yMdEhHkKmsSaQGzZvVwWLcu ,.:/'’()-]+")

NOTE_SOURCES = {'apple_notes': 'Apple Notes', 'notion': 'Notion', 'notion_export': 'Notion', 'google_keep': 'Google Keep',
                'phone_notes': 'Apple Notes'}  # --source notes; the phone backup's copy of a Mac note only lends its date
NOTE_CHARS = 64000          # a longer note is cut into parts about this long, at a line break: about 16K tokens of English, so every note so far fits whole
NOTE_WARMUP_CHARS = 2000    # a later part opens with this much of the part before it
NOTE_FOLDERS_UNNAMED = {'notes', 'recently deleted', 'google keep'}  # the apps' own folder names say nothing about the note
PASTED_LINES = 5            # a run of this many lines that are mostly digits and punctuation is a paste: a tensor, a log
# A title that says the note keeps logins, and words in a note that mean it talks about them.
SECRET_TITLE = re.compile(r'(?i)\b(?:pass(?:word|code)s?|passwd|log ?ins?|user ?names?|credentials?|tokens?|keys?|wi-?fi|'
                          r'accounts?|pins?|codes?|ssn|bank(?:ing)?|cards?|2fa)\b')
SERVICE_TITLE = re.compile(r'(?i)^(?:e-?mail|g-?mail|hotmail|outlook|yahoo|icloud)(?:\s|$)')
SECRET_TALK = re.compile(r'(?i)\b(?:pass(?:word|code)s?|passwd|pwd?|log ?in|user ?name|credentials?|api ?keys?|access tokens?|'
                         r'ssid|2fa|recovery codes?|backup codes?)\b|\bpin(?: code)?:')
SECRET_SHAPE = re.compile(r'(?<![\w/.%-])(?=[\w-]*\d)(?=[\w-]*[A-Z])[\w-]{20,}\.[\w-]{5,}\.[\w-]{20,}(?![\w/-]|\.\w)'  # a bot token: three dotted parts
                          r'|(?<![\w/.%-])(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{16,}(?![\w/-]|\.\w)'  # a key: long, mixed case and digits
                          r'|(?<![\w/.%-])[0-9a-fA-F]{32,}(?![\w/-]|\.\w)'                                   # or long hex
                          r'|(?<![\w/.%-])(?=(?:[a-z]*\d){4})(?=(?:\d*[a-z]){4})[a-z0-9]{16,}(?![\w/-]|\.\w)'  # or letters and digits mixed, no words
                          r'|(?<![\w/.%-])(?=(?:[A-Z]*\d){4})(?=(?:\d*[A-Z]){4})[A-Z0-9]{16,}(?![\w/-]|\.\w)')  # or a code in capitals: a product key, a confirmation number
BLOB = re.compile(r'[A-Za-z0-9+/\\=]{60,}')  # base64: a key file or an encoded secret, unless it is a path
SSN = re.compile(r'(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])')  # a US social security number, as a form prints it


SEARCH_SOURCES = {'google_activity', 'browser_history', 'chrome_synced', 'phone_safariwebsearch', 'phone_safarihistory'}
CALENDAR_SOURCES = {'phone_calendarall', 'calendar', 'google_calendar'}


def system_prompt(name, mail=False, context=False, note=False, parts=False, doc=None):
    """The system message of every example: what the transcript shows, in plain words; the ~ line only when there is context;
    last, what to write."""
    if note:  # the parts line only for a note that comes in parts
        return (SYSTEM_NOTE + (SYSTEM_NOTE_PARTS if parts else '') + INSTRUCTION_NOTE).format(name=name)
    if doc:  # 'yours' or 'kept'
        system, instruction = (SYSTEM_DOC, INSTRUCTION_DOC) if doc == 'yours' else (SYSTEM_KEPT, INSTRUCTION_KEPT)
        return (system + (SYSTEM_DOC_PARTS if parts else '') + instruction).format(name=name)
    return ((SYSTEM_MAIL if mail else SYSTEM_CHAT).format(name=name) + (SYSTEM_CONTEXT.format(where='thread' if mail else 'chat') if context else '')
            + (INSTRUCTION_MAIL if mail else INSTRUCTION_CHAT).format(name=name))
VAL, TEST = 0.1, 0.1

# A photo, video or file. In context it's shown as a short token; a message you sent
# with one in it is an action, not a reply, so it's left out of the target.
MEDIA = re.compile(r'\[(?:\d+ attachments?|attachment(?::(?: [^\n]*? \([^()\n]*\)|[^\]\n]*))?|image|photo|video|call|voice message'
                   r'|audio(?:_file)?|sticker|link/file/mini-program|location|file|gif|shared: [^\]]*|forwarded: [^\]\n]*)\]', re.I)
# iMessage game moves. Metadata catches them all; the titles catch the moves whose
# metadata is missing. Title case only, so "play me in word hunt" stays typed text.
GAME = re.compile(r'^(?:GamePigeon message:.*|\[GamePigeon message\]|Word Hunt|Anagrams|8 Ball|Cup Pong|Mancala|Archery|Word Bites|Mini Golf'
                  r'|Sea Battle|Shuffleboard|Dots and Boxes|Gomoku|Crazy 8|Four in a Row|Paintball|Knockout|Darts|Basketball|Tanks)$', re.S)
# Platform notices: what they stand for, or None to leave the line out (an edit repeats
# the message it edited). Each applies only to the sources whose export writes it.
NOTICES = [(re.compile(p, re.S), token, set(sources.split())) for p, token, sources in (
    (r'^(?:You|[^\n]{1,40}?) sent an attachment\.$', '[attachment]', 'instagram messenger'),
    (r'^(?:You|[^\n]{1,40}?) shared an? (?:story|post|reel)\.$', '[attachment]', 'instagram messenger'),
    (r'^(?:You|[^\n]{1,40}?) (?:started|joined|missed) (?:a|the|your) (?:(?:video|voice|audio) )?call(?: from [^\n]{1,40}?)?\.?$', '[call]', 'instagram messenger'),
    (r'^(?:The (?:video |voice |audio )?call ended\.|You called [^\n]{1,40}\.|[^\n]{1,40} missed your (?:(?:video|voice) )?call\.)$', '[call]', 'instagram messenger'),
    (r'^(?:Liked|Loved|Disliked|Laughed at|Emphasized|Questioned|Le gustó|Le encantó|No le gustó|Se rio de|Enfatizó|Preguntó'
     r'|[\u200b\ufe0f]*[^\w\s\u200b\ufe0f]{1,8}[\u200b\ufe0f]* to) [“"].*[”"]$', '[reaction]', 'imessage'),  # tapbacks, in any language or as an emoji
    (r'^(?:Liked|Loved|Disliked|Laughed at|Emphasized|Questioned) an? (?:image|attachment|photo|video|movie|audio message|sticker|GIF|link)$',
     '[reaction]', 'imessage'),  # a tapback on a photo, sent as text to or from an Android phone: nothing to quote
    (r'^\u2764\ufe0f?$', '[reaction]', 'instagram'),  # the heart button
    (r'^(?:Photo Unavailable\n)?This (?:photo|video|post) is hidden because @\S+ has a private account\..*$', '[unavailable message]', 'instagram'),
    (r'(?i)^(?:(?:[^\n]{1,40} )?reacted .{1,8} to (?:your|a) message\.?|(?:[^\n]{1,40} )?liked a message)$', '[reaction]', 'instagram messenger'),
    (r'^You (?:added to|created|removed from) (?:a |the )?collection\b.*$', None, 'instagram'),
    (r"^Let's chat on Hangouts!.*$", None, 'google_chat'),
    (r"^You(?:'re| are) now (?:friends|connected)\b.*$", None, 'messenger instagram'),
    (r'^Edited to [“"].*[”"]$', None, 'imessage'),
    (r'^\d+@lid$', None, 'phone_whatsapp'),
    (r'^(?:You|[^\n]{1,40}?) (?:named the group .*|changed the group photo\.|added participants? to the group\.|added a participant\.'
     r'|added [^\n]{1,40} to the group\.|created the group(?: chat)?[.!]?|left the group\.)$', '[group update]', 'instagram messenger imessage'),
    (r'^Updated room membership\.$', '[group update]', 'google_chat'),
    (r'^[^\n]{1,40} sent a live location\.$', '[location]', 'messenger'),
    (r'^\[(?:recalled message|message deleted|unsent message|system message|unsupported message|text, compressed|edit'
     r'|compressed text[^\]]*)\]$', '[unavailable message]', ' '.join(SOURCES)),
    (r'^\[(?:GamePigeon|Find My|Apple Cash|Polls|Digital Touch|Photos|handwritten|sticker|link|[A-Z]\w{1,30}) message\]$',
     '[attachment]', 'imessage'),  # an iMessage app's bubble, as the connector names it
)]
PLATFORM = {'[system message]', "I've accepted your friend request. Now let's chat!"}
PREVIEW = re.compile(r'\[attachment: [^\]]*pluginPayloadAttachment[^\]]*\]', re.I)  # iMessage's link preview, not media
LINK_PREVIEW = re.compile(r'(https?://\S+)(?:\s*\n\[attachment\])+')  # the same preview, as the connector now writes it
SHARED = re.compile(r'\[shared: ([^\]]+)\]')  # Instagram's copy of a link you typed on the line above
URL = re.compile(r'https?://[^\s<>()\[\]"\']+')
KEEP_PARAMS = {'v', 't', 'q', 'query', 'list', 'id', 'p', 'u'}  # the few query parameters that name content
WECHAT_CODE = re.compile(r'\[([A-Z][A-Za-z]{1,12})\]')  # WeChat's emoji codes, [Clap]: shown as (Clap), not as an event
TOKENS = re.compile(r'(?:\[[^\]\n]+\]\s*)+')  # a line that is nothing but event tokens
# Things nobody typed: a pre-filled opt-in or RSVP text, an app's invitation boilerplate, a quiz paste.
BOILERPLATE = re.compile(r'(?i)\bsend this text to\b|\bconfirm (?:your )?rsvp\b|\bis inviting you to a scheduled zoom meeting\b'
                         r'|\breply stop\b|\btxt stop\b|\bmsg\s*&\s*data\s*rates?\b')
QUIZ = re.compile(r'(?m)^ *[WXYZ]\) ')  # continuation lines of a reply are indented
# A business or a service on the other side, by what it writes and what it is called.
SERVICE = re.compile(r'(?i)\bmsg\s*&\s*data\s*rates?|\breply (?:stop|help)\b|\btxt stop\b|\btext stop to\b|\bto opt[- ]out\b|\bunsubscribe\b|\bsend this text to\b')
SERVICE_NAMES = re.compile(r'(?i)\b(?:assistant|alerts?|notifications?|support|rewards|verify|no-?reply)\b')
# A reply that is a forwarded one-time-code text, or nothing but the secret it was asked for.
OTP_TEXT = re.compile(r"(?i)\b(?:verification|security|confirmation|authentication|one[- ]time|login) code\b|\bcode (?:expires|will expire)\b|\bdo not share\b|\bdon'?t share (?:this|it|the code)\b")
# A line typed just to go with the photo after it: "here", "look at this", "proof:".
LEAD_IN = re.compile(r"(?i)^(?:here|this|that|these|look|see|check|pic|pics|photo|photos|selfie|proof|evidence|exhibit|behold|presenting|who)\b(?!['’])")
REACTION = re.compile(r"(?i)^(?:so |omg |wow |haha+ |lol )?(?:cute|pretty|lol|lmao|omg|wow|haha+|huh|nice|aww+|yikes|damn|bruh|what'?s (?:this|that)|who'?s (?:this|that)|where'?s (?:this|that))\b|^[\W_]+$")
FRAGMENTS = set('the a an and but or so also then sounds like just this that here there well oh'.split())  # a line that trails off into the photo
SEE_THROUGH = {'sticker', 'reaction', 'game'}  # a reply after one of these answers what came before it
MEDIA_KINDS = {'photo', 'video', 'voice message', 'attachment', 'location'}  # what a reply can't be about without seeing it
# Where you were. Apple Health's daily records and the Photos library carry the device's time
# zone for the day; a photo that only has an offset is read as the zone you were in around then.
OFFSET_ZONES = {'GMT-0300': 'America/Halifax', 'GMT-0400': 'America/New_York', 'GMT-0500': 'America/New_York',
                'GMT-0600': 'America/Chicago', 'GMT-0700': 'America/Los_Angeles', 'GMT-0800': 'America/Los_Angeles',
                'GMT+0000': 'Europe/London', 'GMT+0100': 'Europe/London', 'GMT+0200': 'Europe/Madrid',
                'GMT+0530': 'Asia/Kolkata', 'GMT+0700': 'Asia/Bangkok', 'GMT+0800': 'Asia/Shanghai', 'GMT+0900': 'Asia/Seoul'}
URL_ONLY = re.compile(r'^(?:https?://\S+|www\.\S+)$', re.I)
BIDI = re.compile(r'[‎‏‪-‮⁦-⁩]')

# Credentials. A label is followed by its value: on the same line, after a separator, or on the
# next line. Codes, well-known key shapes and PEM blocks stand alone. Links lose their query
# strings altogether (trim_url), which is where tokens and signatures travel.
LABEL = re.compile(r'(?i)(?<![\w/])(?:(?:door(?: lock)?|lock(?:box)?|gate|access|entry|apartment|apt|building|unit|garage) (?:code|password|pin)'
                   r'|wi-?fi(?: password| pw| code| pass)?|network key|pass ?code|password|passwd|pwd|pw|pss|pin(?: code| number)?'
                   r'|api[_ -]?key|client[_ -]?secret|secret[_ -]?key|access[_ -]?token|refresh[_ -]?token|auth token'
                   r'|비밀번호|密码|密碼|パスワード|contraseña|[A-Z][A-Z0-9_]*_(?:API_KEY|TOKEN|SECRET|PASSWORD|PASSWD|KEY))'
                   r'(?![\w%])(?P<sep>\s*(?:(?:[\w\'’]+[ \t]+){0,4}?(?:[:=：]|\bis\b|updated to|changed to|reset to|set to)|-)?\s*)')  # "password for the wifi is …" 
STOP = set('press enter type input use click tap dial the is was are will be your my our his her their to for and or of in on at '
           'same below above attached sent see this that it as with from then new old none na n/a tbd later soon here there '
           'network name ssid username user login email link wrong right correct incorrect different long short weak strong easy '
           'hard fine good bad what which mine yours needed required optional changed updated reset still also just only text bro '
           'probably likely maybe already actually definitely literally basically something anything nothing everything there their'.split()
           ) | {'눌러', '입력', '누르고', '누르면'}
LABELISH = set('username user name login password passcode passwd pw pwd pss pin imei id meeting zoom code is the and my your first second '
               'email wifi wi fi network ssid guest account acct link passcode'.split())
TOKEN_STRIP = '"\'“”‘’()[]<>:;,.!?*`'
# A password or code asked for, or announced: "wifi password?", "Password:", "Password is", "what was the password",
# "I'll give u the verification code". A lone token in one of the next few messages is the value (code-like after a
# question or an announcement; any lone token after a label), and so is a code-like token inside a short answer.
ASK = re.compile(r'(?i)\b(?P<k>password|passcode|passwd|pass ?code|pw|pwd|pss|code|pin|login|credentials?|비밀번호|密码)\s*(?:\?+|[:：]|\bis\b)\s*$'
                 r"|^(?:what|whats|what'?s|wat|which)\b[^\n]{0,40}?\b(?P<k2>password|passcode|passwd|pw|pwd|pss|code|pin|login)\b[^\n]{0,20}$"
                 r"|\b(?:give|send|text|sent|here'?s|here is|i'?ll (?:give|send|text))\b[^\n]{0,30}?"
                 r'\b(?:verification |confirmation |security |2fa |auth(?:entication)? |access )?(?P<k3>code|password|passcode|pin)\b[^\n]{0,15}$')
NOT_ASK = re.compile(r'(?i)\b(?:post|zip|postal|area|promo|discount|referral|invite|invitation|dress|qr|country|airport|source|colou?r|bar'
                     r'|morse|hex|team|player|friend|game|class|course|section|room|html|python|java|js|c\+\+|conduct|building|error|status'
                     r'|zoom|meeting|(?:figure out|crack|solve|decode|guess|decipher) (?:this|the|my))\s*$')
MAP_PIN = re.compile(r'(?i)\bdrop(?:ped|ping)? (?:\w+ ){0,2}pin\b|\bpin\b[^\n]*\bmaps?\b|\bmaps?\b[^\n]*\bpin\b|https?://\S*(?:maps|goo\.gl)')
# A value named only after it was sent: "user is first password is second", or a label on its own ("IMEI").
LOOKBACK = re.compile(r'(?i)^(?:imei|password|passcode|passwd|pw|pwd|pss|pin|code|login|username|user ?name|wi-?fi(?: password)?|비밀번호|密码)[\s:：.!]*$'
                      r'|\b(?:password|passcode|pw|pwd|pin|code) (?:is|was) (?:the )?(?:first|second|above|top|bottom|below|last)\b'
                      r'|\b(?:user ?name|user|login|email) (?:is )?(?:the )?(?:first|second|above|top)\b[^\n]*\bpassword\b')
MEETING_ID = re.compile(r'(?i)^(?:meeting ?(?:id)?[:：]?\s*)?\d{3}[ -]?\d{3,4}[ -]?\d{3,4}$')  # a Zoom id: what follows it alone is the passcode
EMAIL = re.compile(r'[\w.+-]+@[\w-]+\.[\w.-]+')
# "my zoom code is …", "friend code?": a code that isn't a secret; and a code-shaped value that is a meeting id.
CODE_NOT_SECRET = set('zoom meeting friend invite invitation referral promo discount dress game room class join conference qr area zip post '
                      'postal country airport source morse hex color colour puzzle team player section course error status'.split())
CREDENTIALS = [(name, re.compile(p, f)) for name, p, f in (
    ('otp', r'\b(?:verification|security|authentication|login|one[- ]time|2fa|confirmation|access)\s+code[^\d\n]{0,12}(?P<v>\d{3}[- ]?\d{3,5})\b', re.I),
    ('otp', r'\b(?P<v>\d{3}[- ]?\d{3,5})\b(?=\s+is your\b[^\n]{0,40}\bcode\b)', re.I),
    ('otp', r'\bcode(?: is)?:?\s+(?P<v>\d{4,8})\b', re.I),
    ('otp', r'\b(?P<v>\d{4,8})\s+is\s+(?:the\s+)?(?:\w+\s+)?(?:password|passcode|pin|code)\b', re.I),
    ('code', r'\b(?:enter|press|dial|punch in|key in)\s+(?:the\s+)?(?:code\s+|pin\s+)?(?P<v>\d{4,8}[#*]?)(?!\d)', re.I),
    ('code', r"(?:(?P<pre>\w+)\s+)?\bcode\b(?:\s+[\w'’]+){0,4}\s+is:?\s+(?P<v>(?=\S*\d)[^\s.,!?]{4,20})", re.I),  # "the code for the garage is: 7731"
    ('code', r'^\d{3}[ -]?\d{3,4}[ -]?\d{3,4}\n(?:(?:passcode|password|pw|pwd)[:：]?\s*)?(?P<v>\S{4,20})$', re.I | re.M),  # a meeting id, then its passcode
    ('key', r'(?<![\w-])(?P<v>AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20}'
            r'|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|pcsk_[A-Za-z0-9_-]{10,}'
            r'|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}'
            r'|https://hooks\.slack\.com/services/\S+|https://discord(?:app)?\.com/api/webhooks/\S+)', 0),
    ('pem', r'(?P<v>-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----)', re.S),
    ('account', r'\b(?:acct\.?\s*(?:nbr|no\.?|#|number)|account\s*(?:number|no\.?|#)|imei|routing (?:number|no\.?)|ssn'
                r'|social security(?: number)?)\s*[:=]?\s*(?P<v>\d[\d -]{5,}\d)', re.I),
    ('account', r'\b(?P<v>\d{2}[ -]\d{6}[ -]\d{6}[ -]?\d)\b', 0),  # an IMEI typed with spaces
)]


def instant(value):
    t = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if t.tzinfo is None:
        raise ValueError('timestamp has no time zone')
    return t.astimezone(timezone.utc)


def place(zone):
    """A zone as the transcript names it: America/New_York → New York."""
    return zone.rsplit('/', 1)[-1].replace('_', ' ')


def zones_by_day(con):
    """The device's time zone for each day it recorded one: Health's daily records, then photos."""
    named = {}
    for ts, meta in con.execute("select ts, meta from records where kind='health_day'"):
        tz = (json.loads(meta) if meta else {}).get('tz')
        if tz:
            named[ts[:10]] = tz
    photos = defaultdict(Counter)
    first_in = {}  # (day, zone) → the first moment a photo was taken there that day
    for ts, meta in con.execute("select ts, meta from records where kind='photo' and source='photos'"):
        m = json.loads(meta) if meta else {}
        # The phone's own photos and screenshots say where it was; one saved out of Messages says where the sender was.
        if m.get('timezone') and (m.get('imported_by') or 'Camera') in ('Camera', 'SpringBoard'):
            photos[ts[:10]][m['timezone']] += 1
            try:
                at = instant(ts)
            except (ValueError, TypeError):
                continue
            key = (ts[:10], m['timezone'])
            first_in[key] = min(first_in.get(key, at), at)
    for day, counts in photos.items():
        names = [z for z in counts if not z.startswith('GMT')]
        if day not in named and names:
            named[day] = max(names, key=counts.get)
    known = sorted(named)
    for day, counts in photos.items():
        if day in named:
            continue
        offset = max(counts, key=counts.get)
        want = datetime.strptime(offset[3:], '%z').utcoffset()
        noon = datetime.fromisoformat(day) + timedelta(hours=12)
        i = bisect_left(known, day)
        near = [known[j] for j in (i - 1, i) if 0 <= j < len(known) and abs((datetime.fromisoformat(known[j]) - noon).days) <= 10]
        zone = next((named[d] for d in near if ZoneInfo(named[d]).utcoffset(noon) == want), OFFSET_ZONES.get(offset))
        if zone:
            named[day] = zone
    days = sorted(named)
    for a, b, c in zip(days, days[1:], days[2:]):  # a one-day blip between two days of one zone is a stray photo
        if named[a] == named[c] != named[b] and (datetime.fromisoformat(c) - datetime.fromisoformat(a)).days <= 3:
            named[b] = named[a]
    # A travel day has two zones. The first photo taken in the new one, that day or the day before, says when it began.
    starts = {}
    for a, b in zip(days, days[1:]):
        if named[a] != named[b]:
            eve = (datetime.fromisoformat(b) - timedelta(days=1)).date().isoformat()
            moments = [first_in[k] for k in ((eve, named[b]), (b, named[b])) if k in first_in]
            if moments:
                starts[b] = min(moments)
    return named, starts


class Zones:
    """The zone a moment is shown in: the device's zone for that day, carried from the last known day, else the default.
    On a day the zone changed, `starts` says when (the first photo taken in the new zone); before it, the old zone holds."""

    def __init__(self, days, default, starts=None):
        self.days = dict(sorted(days.items()))
        self.keys = list(self.days)
        self.default = default
        self.starts = starts or {}
        self.cache = {}

    def zone(self, at):
        key = self.default
        if self.keys:
            j = max(bisect_right(self.keys, at.date().isoformat()) - 1, 0)
            key = self.days[self.keys[j]]
            if self.keys[j] in self.starts and at < self.starts[self.keys[j]] and j > 0:  # the new zone hasn't begun yet
                key = self.days[self.keys[j - 1]]
            elif j + 1 < len(self.keys) and self.keys[j + 1] in self.starts and at >= self.starts[self.keys[j + 1]]:  # or it already has
                key = self.days[self.keys[j + 1]]
        if key not in self.cache:
            self.cache[key] = ZoneInfo(key)
        return self.cache[key]

    def runs(self):
        out = []
        for day, zone in self.days.items():
            if not out or out[-1][1] != zone:
                out.append([day, zone])
        return out


def codelike(t):
    """Looks like a password or code rather than a word."""
    return bool(re.search(r'\d', t) or re.search(r'[^\w\s]', t) or (len(t) >= 8 and re.search(r'[A-Z]', t[1:]))
                or (t.isupper() and len(t) >= 5))


def mostly_code(t):
    return sum(not c.isalpha() for c in t) >= 0.4 * len(t)


def label_values(text):
    """Spans of the values that follow credential labels."""
    spans = []
    for m in LABEL.finditer(text):
        sep = m.group('sep')
        plain_ok = re.search(r'(?i)wi-?fi (?:password|pw|pwd|pass)|\bpwd?\b|\bpss\b', m.group(0))  # a Wi-Fi password, or one called "pw", is often a plain word
        strong = bool(re.search(r'[:=：-]', sep)) or bool(plain_ok and re.search(r'\bis\b', sep))  # "Wifi - …" is a label too
        soft = bool(re.search(r'\b(?:is|to)\b', sep))
        start = m.end()
        end = text.find('\n', start)
        end = len(text) if end == -1 else end
        if not text[start:end].strip() and end < len(text):  # the value is on the next line
            start = end + 1
            end = text.find('\n', start)
            end = len(text) if end == -1 else end
        for tm in list(re.finditer(r'\S+', text[start:end]))[:4]:
            raw = tm.group(0)
            if raw.endswith('?'):  # "what's the wifi password to the gym?" is a question, not a value
                break
            core = raw.strip(TOKEN_STRIP)
            if core.casefold().startswith(('http://', 'https://', 'www.')):  # "your pin: <a maps link>" is a place, not a code
                break
            if not core or core.casefold() in STOP:
                continue
            if (strong and len(core) >= 4) or (soft and len(core) >= 4 and codelike(core)) or (len(core) >= 4 and mostly_code(core)):
                a = start + tm.start() + raw.index(core)
                b = a + len(core)
                while b < start + tm.end() and text[b] in '!#$%*@&^~+':  # "hunter2!" — the mark is part of it
                    b += 1
                spans.append((a, b))
                break
    return spans


def mask(text):
    """Replace credential values with [credential]; returns the text, the rules that fired and the values taken out."""
    rules = []
    values = set()
    spans = [(a, b, 'label') for a, b in label_values(text)]
    for name, pattern in CREDENTIALS:
        for m in pattern.finditer(text):
            if (m.groupdict().get('pre') or '').casefold() in CODE_NOT_SECRET or (name == 'code' and MEETING_ID.match(m.group('v'))):
                continue  # a zoom code is a meeting id, a friend code is a friend code
            spans.append((m.start('v'), m.end('v'), name))
    spans.sort()
    out, pos, last_end = [], 0, -1
    for a, b, name in spans:
        if a < last_end:  # overlapping rules caught the same value
            continue
        out.append(text[pos:a])
        out.append('[credential]')
        rules.append(name)
        values.add(text[a:b])
        pos, last_end = b, b
    out.append(text[pos:])
    return ''.join(out), rules, values


def secretish(core, short):
    """A token inside an answer to "password?" that looks like the password: letters and digits, or a plain code in a short answer."""
    return bool((len(core) >= 6 and re.search(r'\d', core) and re.search(r'[A-Za-z]', core)) or (short and re.fullmatch(r'\d{4,8}', core)))


def valueish(text):
    """A message that is a value on its own: one token, or a number typed with spaces, like an IMEI."""
    return lone(text) or bool(re.fullmatch(r'\d[\d\s-]{6,}\d', text))


def mask_chat(msgs):
    """Credentials across a whole chat, not one message at a time. A lone token a few messages after "password?" or
    "Password:" is the value; so is a code-like token inside a short answer to a question; a value named only afterwards
    ("user is first, password is second", a bare "IMEI") is found by looking back; the token sent alone after a meeting id
    is its passcode; and a value masked once is masked wherever else it appears in the chat. Sets `masked` and `rules`."""
    asked = None  # (index, after a label rather than a question)
    values = set()
    for i, m in enumerate(msgs):
        if m['event'] is not False:  # not typed text
            m['masked'], m['rules'] = m['text'], []
            continue
        text = m['text']
        masked, rules, found = mask(text)
        bare_text = text.strip()
        if asked is not None and i - asked[0] <= 3:
            if EMAIL.fullmatch(bare_text):  # the login asked for: its password is the next lone token
                asked = (i, 'email', m['speaker'])
            elif asked[1] == 'email':
                if m['speaker'] == asked[2] and lone(bare_text) and (bare(bare_text) or len(bare_text) >= 6):
                    masked, rules, found, asked = '[credential]', ['asked'], {bare_text}, None
            elif lone(bare_text) and (bare(bare_text) or asked[1]):
                masked, rules, found, asked = '[credential]', ['asked'], {bare_text}, None
            elif not asked[1]:  # "You try Abc1234 or Abc1235!"
                hits = []
                for tm in re.finditer(r'\S+', masked):
                    core = tm.group(0).strip(TOKEN_STRIP)
                    if (core and not any(c in core for c in '[/@') and not re.search(r'\.[a-z]{2,}', core, re.I)
                            and core.casefold() not in STOP and secretish(core, len(masked.split()) <= 10)):
                        a = tm.start() + tm.group(0).index(core)
                        hits.append((a, a + len(core)))
                for a, b in reversed(hits):
                    found.add(masked[a:b])
                    masked = masked[:a] + '[credential]' + masked[b:]
                if hits:
                    rules, asked = rules + ['asked'], None
        prev = next((msgs[j] for j in range(i - 1, max(i - 3, -1), -1) if msgs[j]['event'] is False), None)
        if (prev and prev['speaker'] == m['speaker'] and MEETING_ID.match(prev['text'].strip()) and lone(bare_text) and codelike(bare_text)
                and masked != '[credential]'):
            masked, rules, found = '[credential]', rules + ['after_id'], found | {bare_text}
        if LOOKBACK.search(text):
            taken = 0
            for j in range(i - 1, max(i - 4, -1), -1):
                p = msgs[j]
                if p['event'] is not False or p['speaker'] != m['speaker']:
                    continue
                if valueish(p['text'].strip()) and p['masked'] != '[credential]':
                    values.add(p['text'].strip())
                    p['masked'], p['rules'] = '[credential]', p['rules'] + ['lookback']
                    taken += 1
                if taken == 2:
                    break
        ask = ASK.search(text)
        if ask:
            k = next(g for g in ('k', 'k2', 'k3') if ask.group(g))
            before = text[max(0, ask.start(k) - 24):ask.start(k)]
            if NOT_ASK.search(before) or (ask.group(k).casefold() == 'pin' and MAP_PIN.search(text)):
                ask = None
        if ask:
            asked = (i, k == 'k' and not ask.group(0).rstrip().endswith('?'))
        m['masked'], m['rules'] = masked, rules
        values |= found
    # A value masked anywhere in the chat is masked everywhere in it (a year, or a short word, is not a value).
    values = {v for v in values if len(v) >= 4 and v.casefold() not in STOP and (codelike(v) or len(v) >= 8)
              and not (v.isdigit() and len(v) == 4 and v[:2] in ('19', '20'))}
    if values:
        again = re.compile(r'(?<!\w)(?:' + '|'.join(re.escape(v) for v in sorted(values, key=len, reverse=True)) + r')(?!\w)')
        for m in msgs:
            if m['event'] is False and again.search(m['masked']):
                m['masked'] = again.sub('[credential]', m['masked'])
                m['rules'] = m['rules'] + ['same_value']


def media_token(placeholder):
    """A short stand-in for a media placeholder; '' for a link preview, which isn't media."""
    p = placeholder.casefold()
    if 'pluginpayloadattachment' in p:
        return ''
    if p.startswith('[forwarded'):  # a forwarded mail: shown with its subject, not typed by you
        return placeholder
    for words, token in (('image photo jpeg jpg heic png gif webp', '[photo]'), ('video mov mp4', '[video]'),
                         ('voice audio caf m4a', '[voice message]'), ('[call]', '[call]'), ('sticker', '[sticker]'),
                         ('location', '[location]')):
        if any(w in p for w in words.split()):
            return token
    return '[attachment]'


def trim_url(url):
    """A link without its query string — tracking ids, search blobs, tokens, signatures — keeping the few parameters that name content."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return url
    if parts.netloc.endswith('google.com') and parts.path == '/url':  # a redirect wrapper: the link is the q= inside it
        inner = dict(parse_qsl(parts.query)).get('q') or dict(parse_qsl(parts.query)).get('url')
        if inner and inner.startswith('http'):
            return trim_url(inner)
    kept = [(k, v) for k, v in parse_qsl(parts.query) if k in KEEP_PARAMS and len(v) <= 40]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(kept), ''))


def tidy(text):
    """Lines without trailing spaces or blank lines; links without their query strings."""
    text = URL.sub(lambda m: trim_url(m.group(0)), text)
    return '\n'.join(line.rstrip() for line in text.split('\n') if line.strip())


def show(text, source=''):
    """A message as the model sees it in context: placeholders shortened, a run of them counted, links trimmed."""
    text = MEDIA.sub(lambda m: media_token(m.group(0)), text)
    if source == 'phone_wechat':
        text = WECHAT_CODE.sub(r'(\1)', text)
    runs = []
    for line in tidy(text).split('\n'):
        line = ' '.join(line.split())
        if runs and line == runs[-1][0] and re.fullmatch(r'\[[a-z ]+\]', line):  # [photo] ×3 → [3 photos]
            runs[-1][1] += 1
        else:
            runs.append([line, 1])
    return '\n'.join(line if n == 1 else f'[{n} {line[1:-1]}s]' for line, n in runs)


def event(text, source, game):
    """What a message that isn't typed text stands for: a token, None to leave it out, or False if it is typed text."""
    words = MEDIA.sub('', text).strip()  # Instagram writes "You sent an attachment." above the [shared: …] line
    if game or GAME.match(words):
        return '[game]'
    if not words.replace('�', '').replace('￼', '').strip():
        return False if MEDIA.search(text) else '[attachment]'  # a placeholder shows as itself; a bare � is an attachment
    for pattern, token, sources in NOTICES:
        if source in sources and pattern.match(words):
            return token
    return False


def is_name(s):
    return (bool(s) and bool(re.search(r'[^\W\d_]', s)) and '@' not in s and s != 'Instagram User'
            and not re.match(r'(?i)wxid_|gh_[a-z0-9]{8,}|[a-f0-9]{20,}$', s))  # an account id is not a name


def label(s):
    """A speaker's name as shown: no bidi marks, single spaces, no stray commas, repeated words once, cut at LABEL_CHARS."""
    s = re.sub(r'[\s,]+$', '', ' '.join(BIDI.sub('', s or '').split()))
    s = re.sub(r'\+?\d[\d\s().-]{6,}\d', 'Someone', s)  # a group named by its members' numbers
    words = s.split()
    if len(words) >= 3 and len({w.casefold() for w in words}) == 1:
        s = words[0]
    if len(s) > LABEL_CHARS:
        head = s[:LABEL_CHARS]
        s = (head.rsplit(' ', 1)[0] if ' ' in head else head).rstrip(' ,')
    return s


def reject(rejects, reason, **fields):
    """Everything left out is written to rejects.jsonl, so the rules can be checked by reading."""
    if rejects is not None:
        rejects.append({'reason': reason, **fields})


def load(con, name, rejects=None, *, rows=None):
    """Messages from the supported chats, grouped by chat and in time order, with speakers named."""
    threads = defaultdict(list)
    seen = set()
    skipped = Counter()
    marks = ','.join('?' * len(SOURCES))
    if rows is None:
        rows = con.execute('select id, source, thread, thread_name, participants, author, is_me, ts, text, meta '
                           f"from records where kind='message' and source in ({marks})", list(SOURCES))
    for id_, source, thread, thread_name, participants, author, is_me, ts, text, meta in rows:
        raw = html.unescape(BIDI.sub('', (text or '').replace(' ', ' '))).strip()
        text = LINK_PREVIEW.sub(r'\1', PREVIEW.sub('', raw)).strip()
        if source == 'phone_whatsapp':
            text = re.sub(r'@\d{8,15}\b', '@someone', text)  # a mention the export left as a phone number
        for m in SHARED.finditer(text):  # Instagram repeats a typed link as [shared: …]
            if m.group(1) in text.replace(m.group(0), ''):
                text = text.replace(m.group(0), '').strip()
        reason = None
        if not thread:
            reason = 'no_chat'
        elif str(is_me) not in ('0', '1'):
            reason = 'unknown_direction'
        elif not text or text in PLATFORM:
            reason = 'link_preview' if raw and not text else 'empty_or_platform'
        else:
            try:
                at = instant(ts)
            except (ValueError, TypeError, AttributeError):
                reason = 'bad_timestamp'
        key = (source, thread, ts, str(is_me), text)
        if not reason and key in seen:
            reason = 'duplicate'
        if reason:
            skipped[reason] += 1
            reject(rejects, 'message_' + reason, source=source, chat=thread_name, me=str(is_me) == '1', ts=ts, text=text[:500])
            continue
        seen.add(key)
        meta = json.loads(meta) if meta else {}
        author, thread_name = (author or '').strip(), re.sub(r'[\s,]+$', '', (thread_name or '').strip())
        if len(text) > MESSAGE_CHARS:
            text = re.sub(r'\[[^\]\n]*$', '', text[:MESSAGE_CHARS]).rstrip()  # not through the middle of a placeholder
        kind = event(text, source, 'gamepigeon' in (meta.get('app') or '').casefold())
        if kind is False and not show(text, source):  # only a link preview: nothing to show, nothing typed
            kind = None
        threads[(source, thread)].append({
            'id': id_, 'at': at, 'me': str(is_me) == '1', 'author': author, 'name': thread_name, 'text': text,
            'event': kind, 'source': source,
            'media': kind is False and any(media_token(m.group(0)) for m in MEDIA.finditer(text)),
            'group': bool(meta.get('group')) or len((participants or '').split(',')) >= 3})
    for (source, thread), msgs in threads.items():
        msgs.sort(key=lambda m: m['at'])
        # A group: the export says so, two or more other people wrote, or the chat id is a group's.
        others = {m['author'] for m in msgs if not m['me'] and m['author']}
        group = msgs[0]['group'] or len(others) >= 2 or thread.endswith(('@g.us', '@chatroom'))
        for m in msgs:
            m['group'] = group
            if m['me']:
                m['speaker'] = name
                continue
            author = '' if group and m['author'] == m['name'] else m['author']
            cand = author if is_name(author) else (m['name'] if not group and is_name(m['name']) else '')
            m['speaker'] = label(cand) or ('Someone' if group else 'Them')
        mask_chat(msgs)
        for m in msgs:
            m['shown'] = m['event'] if m['event'] is not False else show(m['masked'], source)
    return threads, skipped


HTML_TAG = re.compile(r'</?(?:p|br|div|td|tr|li|span|a|b|i|u|ul|ol|table|tbody|img|font|strong|em|h\d)\b[^>]*>', re.I)
CID = re.compile(r'\[cid:[^\]]*\]')  # an inline image's reference


def strip_html(text):
    """A mail body that arrived as HTML in a plain-text part: block tags end lines, other tags go, entities are read."""
    if not HTML_TAG.search(text):
        return text
    text = re.sub(r'(?i)<br\s*/?>|</p>|</div>|</tr>|</li>|</h\d>', '\n', text)
    text = html.unescape(HTML_TAG.sub(' ', text))
    return '\n'.join(' '.join(l.split()) for l in text.split('\n') if l.strip())


def unwrap(text):
    """Hard-wrapped mail (a line break every ~76 characters) as paragraphs again: a long line that doesn't end a sentence,
    or is followed by a lower-case word, continues on the next line."""
    out = []
    for line in text.split('\n'):
        prev = out[-1] if out else ''
        if (line.strip() and len(prev) >= 60 and not re.match(r'\s*(?:[-*•>]|\d+[.)]|\[)', line)
                and (not prev.rstrip().endswith(('.', '!', '?', ':')) or line.lstrip()[0].islower())):
            out[-1] = prev.rstrip() + ' ' + line.strip()
        else:
            out.append(line)
    return '\n'.join(out)


def load_mail(con, name, rejects=None):
    """Mail threads with a mail of yours in them, as chats: one mail is one message, the subject names the thread. The
    parser already cut quoted replies; what it left behind — a wrapped "On … wrote:" header, a mobile signature — goes
    here. A forwarded mail becomes [forwarded: subject] (not your words), a draft was never sent, and mail to yourself
    is not a conversation."""
    marks = ','.join('?' * len(MAIL_SOURCES))
    rows = con.execute('select id, source, thread, thread_name, participants, author, is_me, ts, text, title, meta from records '
                       f"where kind='email' and thread is not null and ts is not null and source in ({marks})", list(MAIL_SOURCES)).fetchall()
    own = set()  # your addresses: whatever your sent mail is from
    for r in rows:
        if str(r[6]) == '1':
            own.update(a.casefold() for a in EMAIL.findall(str((json.loads(r[10]) if r[10] else {}).get('from') or '')))
    by_thread = defaultdict(list)
    for r in rows:
        by_thread[(r[1], r[2])].append(r)
    threads = defaultdict(list)
    skipped = Counter()
    seen = set()
    for key, group in by_thread.items():
        if not any(str(r[6]) == '1' for r in group):
            skipped['thread_without_your_mail'] += len(group)
            continue
        for id_, source, thread, thread_name, participants, author, is_me, ts, text, title, meta in group:
            meta = json.loads(meta) if meta else {}
            me = str(is_me) == '1'
            full_subject = clean_text(title)
            subject = one_line(full_subject, 200)
            text = clean_text(text)
            if full_subject and text.startswith(full_subject):  # the parser writes the subject as the first line
                text = text[len(full_subject):].lstrip('\n')
            text = CID.sub('', strip_html(text)).strip()
            to = meta.get('to') or []
            to = {a.casefold() for a in EMAIL.findall(' '.join(to) if isinstance(to, list) else str(to))}
            reason = None
            if me and 'Drafts' in (meta.get('labels') or ''):
                reason = 'draft'
            elif me and to and to <= own:
                reason = 'to_yourself'
            else:
                try:
                    at = instant(ts)
                except (ValueError, TypeError, AttributeError):
                    reason = 'bad_timestamp'
            if not reason:
                m = FORWARD.search(text)
                if m:
                    fwd = re.search(r'^Subject: (.+)$', m.group(0), re.M)
                    text = (text[:m.start()].rstrip() + f"\n[forwarded: {one_line(fwd.group(1), 80) if fwd else 'a mail'}]").strip()
                for pattern in (MAIL_SIGNATURE, DANGLING_QUOTE, MAIL_SIGNATURE):
                    text = pattern.sub('', text).rstrip()
                text = unwrap(text)
                if not text:
                    reason = 'empty'
            k = (source, thread, ts, me, text)
            if not reason and k in seen:
                reason = 'duplicate'
            if reason:
                skipped[reason] += 1
                reject(rejects, 'mail_' + reason, source=source, chat=subject, me=me, ts=ts, text=text[:500])
                continue
            seen.add(k)
            if len(text) > MAIL_MESSAGE_CHARS:
                text = re.sub(r'\[[^\]\n]*$', '', text[:MAIL_MESSAGE_CHARS]).rstrip()
            kind = event(text, source, False)
            if kind is False and not show(text, source):
                kind = None
            threads[key].append({
                'id': id_, 'at': at, 'me': me, 'author': (author or '').strip(), 'name': subject, 'subject': subject, 'text': text,
                'event': kind, 'source': source,
                'media': kind is False and any(media_token(m.group(0)) for m in MEDIA.finditer(text)),
                'group': len(to - own) >= 2, 'to': sorted(to - own)})
    for key, msgs in list(threads.items()):
        msgs.sort(key=lambda m: m['at'])
        if not any(m['me'] for m in msgs):  # yours were all drafts or to yourself
            skipped['thread_without_your_mail'] += len(msgs)
            del threads[key]
            continue
        others = {m['author'] for m in msgs if not m['me'] and m['author']}
        group = any(m['group'] for m in msgs) or len(others) >= 2
        started = msgs[0]['me']
        names = [label(a) for a in sorted(others) if is_name(a)] or [person_from(a) for a in msgs[0]['to'][:3]]
        with_ = 'several people' if len(names) > 3 else ', '.join(names)
        for m in msgs:
            m['group'] = group
            m['name'] = '' if started else msgs[0]['subject']  # when you started the thread, the subject is yours to write
            m['with'] = with_
            m['speaker'] = name if m['me'] else (label(m['author']) if is_name(m['author']) else ('Someone' if group else 'Them'))
        if started and msgs[0]['subject'] and URL.sub('', MEDIA.sub('', msgs[0]['text'])).strip():  # a subject over a link or an attachment alone is not a reply
            msgs[0]['text'] = f"Subject: {msgs[0]['subject']}\n{msgs[0]['text']}"
        mask_chat(msgs)
        for m in msgs:
            m['shown'] = m['event'] if m['event'] is not False else show(m['masked'], m['source'])
    return threads, skipped


def when_or_none(value):
    try:
        return instant(value) if value else None
    except (ValueError, TypeError, AttributeError):
        return None


def note_key(text):
    return re.sub(r'\W+', ' ', (text or '').casefold()).strip()


def mask_note(title, body):
    """mask(), key-shaped strings anywhere, and, in a note about logins, a code-like line on its own too: a password kept
    under a site's name has no label. Returns the text and the rules that fired."""
    text, rules, _ = mask(body)
    text, n = SECRET_SHAPE.subn('[credential]', text)
    rules += ['key_shaped'] * n
    text, n = SSN.subn('[credential]', text)
    rules += ['ssn'] * n
    blobs = [m for m in BLOB.finditer(text) if blob(m.group(0))]
    for m in reversed(blobs):
        text = text[:m.start()] + '[credential]' + text[m.end():]
    rules += ['blob'] * len(blobs)
    cue_title, cue_body = (title or '').replace('[credential]', ''), body.replace('[credential]', '')
    if SECRET_TITLE.search(cue_title) or SERVICE_TITLE.search(cue_title) or SECRET_TALK.search(cue_body):
        lines = text.split('\n')
        for i, line in enumerate(lines):
            s = line.strip()
            if lone_code(s):
                lines[i] = line.replace(s, '[credential]')
                rules.append('lone_code')
            elif SECRET_TALK.search(line):  # "pw Ab3dEf9h": a code-like word on a line about a login
                words = line.split(' ')
                for j, w in enumerate(words):
                    core = w.strip(TOKEN_STRIP)
                    if len(core) >= 6 and lone_code(core) and not EMAIL.search(core):
                        words[j] = w.replace(core, '[credential]')
                        rules.append('code_on_login_line')
                lines[i] = ' '.join(words)
        text = '\n'.join(lines)
    return text, rules


def blob(s):
    """Base64 with letters of both cases and digits; a path has a slash every few characters, base64 one in sixty-four."""
    return (sum(c.isdigit() for c in s) >= 5 and sum(c.isupper() for c in s) >= 5 and sum(c.islower() for c in s) >= 5
            and s.count('/') + s.count('\\') <= len(s) / 16)


def lone_code(s):
    """A line that is one code-like token with letters and digits, as a password kept on its own line is; a date, a price,
    a path, a label ("Example:") or a quoted name in code is not."""
    return (bare(s) and bool(re.search(r'\d', s)) and bool(re.search(r'[A-Za-z]', s)) and not s.endswith((':', ','))
            and not re.search(r'[\'"/\\]', s))


def credentials_only(title, text):
    """A note that is a place to keep logins or codes: under 20 words are left once the lines with a masked value, a
    credential label, an address or a lone code are taken out (under 40 when its title says it keeps logins), or a
    masked value is on a third of its lines and on five or more (a list of codes)."""
    cue_title = (title or '').replace('[credential]', '')
    titled = bool(SECRET_TITLE.search(cue_title) or (SERVICE_TITLE.search(cue_title) and '[credential]' in text))
    if '[credential]' not in text and not titled:
        return False
    left = lines = masked = 0
    for line in text.split('\n'):
        s = line.strip()
        lines += bool(s)
        masked += '[credential]' in s
        if (not s or '[credential]' in s or EMAIL.search(s) or URL_ONLY.match(s) or bare(s)
                or ((SECRET_TALK.search(s) or SECRET_TITLE.search(s)) and len(s.split()) <= 6)):
            continue
        left += len(s.split())
    return left < (40 if titled else 20) or (masked >= 5 and masked * 3 >= lines)


def load_notes(con, as_of=None, rejects=None):
    """Full-text copies are kept once; differing snapshots, including phone versions under the same title, survive.
    Notion copies of one page share a date and use the longer text. Missing creation dates can use the last edit.
    Locked, empty, explicitly other-owned, undated, template and credential-only notes are excluded with ID-only rejects.
    """
    marks = ','.join('?' * len(NOTE_SOURCES))
    rows = con.execute('select source, id, ts, ts_end, is_me, thread_name, title, text, meta from records '
                       f"where kind='note' and source in ({marks})", list(NOTE_SOURCES)).fetchall()
    skipped = Counter()

    def drop(reason, n):
        skipped[reason] += 1
        reject(rejects, 'note_' + reason, source=n['source'], id=n['id'], item=n['source'] + ':' + str(n['id']))

    notes, phone = {}, []
    for source, id_, ts, ts_end, is_me, folder, title, text, meta in rows:
        meta = json.loads(meta) if meta else {}
        n = {'source': source, 'id': id_, 'app': NOTE_SOURCES[source], 'me': str(is_me) in ('1', 'True') or (source == 'phone_notes' and is_me is None),
             'made': None if meta.get('ts_from') == 'parent page' else when_or_none(ts),  # a parent page is older than its subpage
             'edited': when_or_none(ts_end or meta.get('modified')), 'title': clean_text(title), 'locked': bool(meta.get('locked')),
             'folder': clean_text(folder), 'text': clean_text((meta.get('fields') or {}).get('Note Contents') if source == 'phone_notes' else
                                                              attachments_named(text or '') if source == 'apple_notes' else text)}
        if not n['made'] and n['edited']:
            n['made'] = n['edited']
            skipped['dated_from_edit'] += 1
        if source == 'phone_notes':
            phone.append(n)
            continue
        key = ('notion', id_.replace('-', '')) if source in ('notion', 'notion_export') else (source, id_)
        old = notes.get(key)
        if old:  # the other Notion copy: the longer text, the earliest start, the latest edit
            skipped['notion_copy'] += 1
            longer = n if len(n['text']) > len(old['text']) else old
            n = {**longer, 'me': old['me'] and n['me'], 'made': min(filter(None, (old['made'], n['made'])), default=None),
                 'edited': max(filter(None, (old['edited'], n['edited'])), default=None)}
        notes[key] = n
    mac = defaultdict(list)
    for n in notes.values():
        if n['source'] == 'apple_notes':
            mac[note_key(n['title'])].append(n)
    for p in phone:
        same = mac.get(note_key(p['title']), [])
        copy = next((m for m in same if exact_text(m['text']) == exact_text(p['text']) and p['text'].strip()), None)
        if copy:
            skipped['phone_copy'] += 1
            if not copy['made'] and p['made']:
                copy['made'] = p['made']
                skipped['dated_from_phone'] += 1
        else:  # equal titles can hide a different note or a different historical draft
            notes[('phone_notes', p['id'])] = p
    out, seen = [], set()
    same_second = Counter(n['made'].replace(microsecond=0) for n in notes.values() if n['made'] and n['source'] == 'google_keep')
    same_minute = Counter(n['made'].replace(second=0, microsecond=0) for n in notes.values() if n['made'] and n['source'] in ('notion', 'notion_export'))
    for key, n in sorted(notes.items(), key=lambda kv: (kv[1]['made'] or datetime.max.replace(tzinfo=timezone.utc), kv[0])):
        if n['source'] == 'google_keep' and n['made'] and same_second[n['made'].replace(microsecond=0)] >= 3:
            n = {**n, 'me': False}  # notes made in the same second as two others: the welcome notes Keep writes for a new account
        batch = (n['source'] in ('notion', 'notion_export') and n['made'] and same_minute[n['made'].replace(second=0, microsecond=0)] >= 3
                 and (not n['edited'] or n['edited'] - n['made'] < timedelta(minutes=1)))  # pages made together and never touched again
        lines = n['text'].split('\n')
        titled = True
        if lines and note_key(lines[0].lstrip('# ')) == note_key(n['title']):  # the first line is the title
            if any(line.strip() for line in lines[1:]) or n['source'] in ('notion', 'notion_export'):
                lines = lines[1:]
            else:  # a one-line note: the line is the note, and the header doesn't give it away
                titled = False
        n = {**n, 'title': mask_note(n['title'], n['title'])[0] if titled else ''}  # an Apple note's title is its first line, and can hold a password
        body = re.sub(r'\n{3,}', '\n\n', '\n'.join(line.rstrip() for line in lines)).strip('\n')
        body = pasted_output(URL.sub(lambda m: trim_url(m.group(0)), body))
        if n['locked']:
            drop('locked', n)
        elif not re.sub(r'\[(?:page|attachment|pasted output)[^\]\n]*\]', '', body).strip():  # a title alone, attachments alone, links to subpages
            drop('empty', n)
        elif not n['me']:
            drop('not_yours', n)
        elif batch:  # a template, or a copy whose date is the copy's
            drop('template_or_copy', n)
        elif not n['made']:
            drop('undated', n)
        elif as_of and (n['edited'] or n['made']) >= as_of:  # the text is the last edit's
            skipped['after_as_of'] += 1
        else:
            masked, rules = mask_note(n['title'], body)
            if credentials_only(n['title'], masked):
                drop('credentials_only', n)
                continue
            seen_key = (note_key(n['title']), exact_text(masked))
            if seen_key in seen:
                drop('seen_twice', n)
                continue
            seen.add(seen_key)
            skipped.update(f'masked_{r}' for r in rules)
            folder = [s.strip() for s in re.split(r'\s*›\s*| / ', re.sub(r' ?\b[0-9a-f]{32}\b', '', n['folder']))]  # the export names a folder after its page, id and all
            folder = [s for i, s in enumerate(folder) if s and not (i == 0 and s in ('Private & Shared', 'Private', 'Shared', 'Teamspaces'))]  # Notion's sidebar sections
            folder = mask_note('', ' › '.join(folder))[0]
            out.append({**n, 'key': f"{n['source'] if n['source'] != 'notion_export' else 'notion'}:{key[1]}", 'body': masked, 'folder': folder})
    return out, skipped


def attachments_named(text):
    """An Apple note with its attachments named but not read: the connector lists them after the note, each with the text
    Notes recognized in it ("Text in it: …", a scan's whole page) and what it saw in a picture ("Shows: …"), which are
    not your words."""
    first = re.search(r'(?m)^\[attachment', text)
    if first is None:
        return text
    names = [line for line in text[first.start():].splitlines() if line.startswith('[attachment')]
    return '\n'.join([text[:first.start()].rstrip(), *names]).lstrip('\n')


def pasted_output(body):
    """A run of PASTED_LINES or more lines under a fifth letters (a printed tensor, a log, a table of numbers) is not your
    words: it becomes one [pasted output, N lines] tag."""
    out, run = [], []

    def flush():
        out.extend([f'[pasted output, {len(run)} lines]'] if len(run) >= PASTED_LINES else run)
        run.clear()

    for line in body.split('\n'):
        ink = [c for c in line if not c.isspace()]
        if ink and sum(c.isalpha() for c in ink) < 0.2 * len(ink):
            run.append(line)
        else:
            flush()
            out.append(line)
    flush()
    return '\n'.join(out)


def exact_text(text):
    """Full text with whitespace normalized; punctuation is meaningful (e.g. code and math)."""
    return ' '.join(text.split())


MODEL_FIELD = re.compile(r'(?im)^(?:\*\*)?Model Output:(?:\*\*)?[^\S\n]*')
AUTHOR_FIELD = re.compile(r'(?im)^(?:My Notes|My Analysis|Failure Mode|Commentary|Annotation):')


def reference_output(body):
    """Explicit Model Output fields are references, not assistant targets. Retain every quoted character in the user
    context. Without an explicit author-field boundary, the rest of the page is conservatively reference material."""
    own, quotes, pos = [], [], 0
    for m in MODEL_FIELD.finditer(body):
        if m.start() < pos:
            continue
        end = AUTHOR_FIELD.search(body, m.end())
        stop = end.start() if end else len(body)
        own.append(body[pos:m.start()])
        quotes.append(body[m.start():stop].rstrip())
        own.append('[quoted model output]\n')
        pos = stop
    own.append(body[pos:])
    return ''.join(own).strip(), '\n\n'.join(quotes)


def note_parts(body, limit):
    """A note cut at line breaks into parts of at most `limit` characters; a line longer than that is cut where it falls."""
    parts, cur = [], ''
    for line in body.split('\n'):
        for piece in [line[i:i + limit] for i in range(0, len(line), limit)] or ['']:
            if cur and len(cur) + len(piece) + 1 > limit:
                parts.append(cur.strip('\n'))
                cur = ''
            cur = f'{cur}\n{piece}' if cur else piece
    parts.append(cur.strip('\n'))
    return [p for p in parts if p.strip()] or ['']


def render_notes(notes, name, zones, seed, note_chars=NOTE_CHARS):
    """One example a note, or a part of a long one: the world names the note, and the time now is its last edit, since the
    text is the last edit's (a note started earlier can say what was known only by then); the note is yours."""
    out = []
    for n in notes:
        now = max(n['made'], n['edited'] or n['made'])
        here = zones.zone(now)
        folder = n['folder'] if n['folder'] and n['folder'].casefold() not in NOTE_FOLDERS_UNNAMED else ''
        target, references = reference_output(n['body'])
        parts = note_parts(target, note_chars)
        system = system_prompt(name, note=True, parts=len(parts) > 1)
        for k, part in enumerate(parts):
            world = [f"{'Note: ' + one_line(n['title'], 200) if n['title'] else 'Note'} ({n['app']}, {place(here.key)} time)"]
            if folder:
                world.append(f'Folder: {one_line(folder, 160)}')
            if references:
                world.append('Quoted material in this note (reference only):\n' + references)
            if len(parts) > 1:
                world.append(f'Part {k + 1}')
            if k:
                before = parts[k - 1][-NOTE_WARMUP_CHARS:]
                if len(parts[k - 1]) > NOTE_WARMUP_CHARS and '\n' in before:
                    before = before.split('\n', 1)[1]
                world.append(f'The part before ends:\n{before}')
            world.append(f'Now: {now.astimezone(here):%Y-%m-%d %H:%M}')
            out.append({'id': f"{n['key']}:{k}", 'source': n['source'], 'chat': n['key'], 'at': now, 'to': now,
                        'replies': 1, 'split': split_of(seed, f"note:{n['key']}"),
                        'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': '\n'.join(world)},
                                     {'role': 'assistant', 'content': part}]})
    return out


def names_you(identity):
    """A test for whether a text names you: your full names and email addresses from the corpus's identity.json (a first
    name alone could be anyone's)."""
    marks = {n.strip().casefold() for n in identity.get('names') or [] if n and ' ' in n.strip()}
    marks |= {e.strip().casefold() for e in identity.get('emails') or [] if e and '@' in e}
    return lambda text: bool(marks) and any(m in text.casefold() for m in marks)


def doc_folder(root, path):
    """Where a document is, as you'd say it: the root (Documents, iCloud Drive) and the last few folders under it."""
    parts = Path(path).parent.parts
    anchor = {'Documents': 'Documents', 'Desktop': 'Desktop', 'Downloads': 'Downloads', 'iCloud': 'com~apple~CloudDocs'}.get(root)
    if 'CloudStorage' in parts:  # a cloud drive: what's under its own folder (CloudStorage/<Provider>-<account>), My Drive aside
        rest = parts[parts.index('CloudStorage') + 2:]
        rest = rest[1:] if rest[:1] == ('My Drive',) else rest
    else:
        rest = parts[len(parts) - parts[::-1].index(anchor):] if anchor in parts else parts[-3:]
    label = {'iCloud': 'iCloud Drive'}.get(root, root or '')
    return ' › '.join([s for s in [label, *rest[-4:]] if s])


def iwork_text(text):
    """A Pages, Keynote or Numbers document's own words: the lines that are its locale's date formats ("MMM d, y",
    "h:mm a"), quarters, eras and names of months and days are left out."""
    return '\n'.join(line for line in text.split('\n') if not (IWORK_LOCALE.fullmatch(line.strip()) or (
        IWORK_FORMAT.fullmatch(line.strip()) and re.search(r'MM|EE|[hH]:mm|yy|\by\b|\bd\b', line))))


def load_documents(con, identity, as_of=None, rejects=None):
    """Files bearing your writing or life evidence. Creator metadata can support authorship; saving somebody else's
    file is ambiguous, so it is retained as reference. Every full snapshot uses the later known file timestamp.
    Exact full-text copies are kept once; differing versions and same-named PDFs survive for family split grouping.
    Credentials are masked, provenance uncertainty and upstream truncation are explicit.
    """
    names = names_you(identity)
    commits = defaultdict(Counter)  # a repo -> your commits and others'
    for is_me, meta in con.execute("select is_me, meta from records where source='git_commits'"):
        commits[json.loads(meta or '{}').get('repo')][str(is_me) in ('1', 'True')] += 1
    repos = tuple(r.rstrip('/') + '/' for r, n in commits.items() if r and n[True] >= n[False])  # yours: half its commits or more
    marks = ','.join('?' * len(DOC_SOURCES))
    rows = con.execute(f"select source, id, ts, is_me, title, text, meta from records where kind='document' and source in ({marks})",
                       list(DOC_SOURCES)).fetchall()
    skipped = Counter()
    docs = []
    for source, id_, ts, is_me, title, text, meta in rows:
        meta = json.loads(meta) if meta else {}
        path = meta.get('path') or id_ or ''
        ext = (os.path.splitext(path)[1] or meta.get('ext') or '').lower()
        text = clean_text(text)
        d = {'source': source, 'id': id_, 'key': f"{source}:{hashlib.sha256(path.encode()).hexdigest()[:12]}",
             'title': re.sub(r'(?i)(?:\s*\(\d+\)|\s+-\s+copy(?:\s*\(\d+\))?|\s+copy(?:\s+\d+)?)+$', '', clean_text(os.path.splitext(os.path.basename(path))[0] or title)),  # Finder's "name (1)", "name copy"; Windows' "name - Copy"
             'ext': ext,
             'type': DOC_TYPES.get(ext, ext.lstrip('.') + ' file' if ext else 'file'), 'folder': doc_folder(meta.get('root'), path)}
        marked_mine, others = str(is_me) in ('1', 'True'), str(is_me) in ('0', 'False')
        creator = (meta.get('made_by') or '').strip()
        mine = marked_mine and bool(creator) and names(creator)
        ambiguous = marked_mine and not mine
        downloaded = bool(meta.get('downloaded_from')) or meta.get('root') == 'Downloads' or '/Downloads/' in path  # iCloud Drive's too
        if ext in ('.pages', '.key', '.numbers'):
            text = iwork_text(text)
        in_project = path.startswith(repos) if repos else False
        if meta.get('type') or meta.get('error') or meta.get('left_out') or len(text) < DOC_MIN_CHARS:
            reason = 'no_text'
        elif ext == '.ipynb':
            reason = 'notebook'  # code and its output
        elif SOFTWARE_PATH.search(path) or LICENSE_TEXT.search(text[:3000]):
            reason = 'software'  # an app's or a library's files, a license
        elif mine:
            reason, d['kind'] = None, 'yours'
        elif ext in TYPED and not others and not ambiguous and not downloaded and not (in_project and ext in ('.md', '.markdown', '.txt')):
            reason, d['kind'], d['authorship_hint'] = None, 'kept', 'inferred_local'
        elif ambiguous or names(text) or (in_project and ext in ('.md', '.markdown') and not others):
            reason, d['kind'] = None, 'kept'
        else:
            reason = 'not_about_you'
        made, edited = when_or_none(meta.get('created')), when_or_none(ts)
        made = made if made and made.year > 1990 else None  # a file system with no birth time says 1970
        d['now'] = max(filter(None, (made, edited)), default=None)  # the whole text is a snapshot, including later edits
        d['authorship'] = d.get('authorship_hint') or ('creator_metadata' if mine else 'edited_or_unknown' if ambiguous else 'reference')
        d['source_truncated'] = (meta.get('chars') or 0) >= 200000  # upstream extraction cap, not the part size
        if not reason and not d['now']:
            reason = 'undated'
        if not reason and as_of and d['now'] >= as_of:
            skipped['after_as_of'] += 1
            continue
        if reason:
            skipped[reason] += 1
            reject(rejects, 'document_' + reason, source=source, id=d['key'], type=d['type'])
            continue
        froms = meta.get('downloaded_from') or []
        d['from'] = ', '.join(dict.fromkeys('a mail' if f == 'a mail' else urlsplit(f).netloc for f in froms if f)) or None
        made_by = meta.get('made_by') or ''
        d['made_by'] = made_by if (others or ambiguous) and not re.fullmatch(r'(?i)un-?named|unknown|user|author', made_by) else None  # an app's placeholder
        masked, rules = mask_note(d['title'], pasted_output(URL.sub(lambda m: trim_url(m.group(0)), text)))
        if credentials_only(d['title'], masked):
            skipped['credentials_only'] += 1
            reject(rejects, 'document_credentials_only', source=source, id=d['key'], type=d['type'])
            continue
        d['title'] = mask_note(d['title'], d['title'])[0]
        skipped.update(f'masked_{r}' for r in rules)
        docs.append({**d, 'body': masked})
    out, seen, by_name = [], set(), defaultdict(list)
    sources = {note_key(d['title']) for d in docs if d['authorship'] in ('creator_metadata', 'inferred_local') and d['ext'] != '.pdf'}
    for d in sorted(docs, key=lambda d: (d['now'], d['key']), reverse=True):  # newest first: the copy and the version kept
        reason = None
        if exact_text(d['body']) in seen:  # the same text, whole: one that only starts the same is for drop_contained to judge
            reason = 'copy'
        elif d['ext'] == '.pdf' and note_key(d['title']) in sources:
            reason = 'pdf_of_a_document_kept'
        elif any(difflib.SequenceMatcher(None, d['body'][:3000], o['body'][:3000]).quick_ratio() >= VERSION_LIKE
                 for o in by_name[note_key(d['title'])]):
            reason = 'older_version'
        if reason:
            skipped[reason] += 1
            reject(rejects, 'document_' + reason, source=d['source'], id=d['key'], type=d['type'])
            continue
        seen.add(exact_text(d['body']))
        by_name[note_key(d['title'])].append(d)
        out.append(d)
    skipped.update(f"kind_{d['kind']}" for d in out)
    return sorted(out, key=lambda d: d['now']), skipped


def render_documents(docs, name, zones, seed, doc_chars=NOTE_CHARS):
    """One example a document, or a part of a long one, as render_notes does a note: the world gives only where it is
    (its folder and file name, which say much of what it is and why it was written), for a kept one who made it or where
    it came from, and the time it's placed at; the document is the reply. Nothing the model couldn't know before writing
    it, such as its length (a part is numbered, not counted)."""
    out = []
    for d in docs:
        here = zones.zone(d['now'])
        parts = note_parts(d['body'], doc_chars)
        system = system_prompt(name, doc=d['kind'], parts=len(parts) > 1)
        for k, part in enumerate(parts):
            world = [f"Document: {one_line(' › '.join(filter(None, (d['folder'], d['title'] + d['ext']))), 260)} ({place(here.key)} time)"]
            if d['kind'] == 'kept' and d['made_by']:
                world.append(f"Made by: {one_line(d['made_by'], 80)}")
            if d['kind'] == 'kept' and d['from']:
                world.append(f"From: {one_line(d['from'], 120)}")
            if len(parts) > 1:
                world.append(f'Part {k + 1}')
            if k:
                before = parts[k - 1][-NOTE_WARMUP_CHARS:]
                if len(parts[k - 1]) > NOTE_WARMUP_CHARS and '\n' in before:
                    before = before.split('\n', 1)[1]
                world.append(f'The part before ends:\n{before}')
            world.append(f"Now: {d['now'].astimezone(here):%Y-%m-%d %H:%M}")
            out.append({'id': f"{d['key']}:{k}", 'source': d['source'], 'chat': d['key'], 'at': d['now'], 'to': d['now'], 'replies': 1,
                        'document_role': d['kind'], 'authorship': d['authorship'], 'source_truncated': d['source_truncated'],
                        'split': split_of(seed, f"doc:{d['key']}"),
                        'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': '\n'.join(world)},
                                     {'role': 'assistant', 'content': part}]})
    return out


def passages(text, n=6):
    """A text's runs of n words, hashed: what two drafts of one thing share however they're named or laid out."""
    words = re.findall(r'\w+', text.casefold())
    return {hashlib.blake2b(' '.join(words[i:i + n]).encode(), digest_size=8).digest() for i in range(len(words) - n + 1)}


def drop_contained(groups):
    """Notes and documents together: one whose passages are mostly (CONTAINED) inside a bigger one is a draft, a copy
    under another name, or a piece of a collection (an essay inside "all my essays"), and only the bigger is kept; of
    two the same size, the newer. A passage in more than 30 items is boilerplate and doesn't count, and an item under
    20 passages is too short to call a copy. Returns each group without the dropped ones, and what each dropped was
    inside."""
    items = [(g, x, passages(x['body'])) for g, xs in groups.items() for x in xs]
    index = defaultdict(list)
    for n, (_, _, ps) in enumerate(items):
        for p in ps:
            index[p].append(n)
    shared = Counter()
    for ns in index.values():
        if 1 < len(ns) <= 30:
            for i, a in enumerate(ns):
                for b in ns[i + 1:]:
                    shared[a, b] += 1
    near = defaultdict(list)
    for (a, b), k in shared.items():
        near[a].append((b, k))
        near[b].append((a, k))
    when = lambda x: (x.get('now') or x.get('edited') or x.get('made') or datetime.min.replace(tzinfo=timezone.utc)).timestamp()
    kept, dropped = set(), {g: [] for g in groups}
    for n in sorted(range(len(items)), key=lambda n: (-len(items[n][2]), -when(items[n][1]))):
        ps = items[n][2]
        inside = next((m for m, k in near[n] if m in kept and k >= CONTAINED * len(ps)), None) if len(ps) >= 20 else None
        if inside is None:
            kept.add(n)
        else:
            dropped[items[n][0]].append((items[n][1], items[inside][1]))
    ids = {id(items[n][1]) for n in kept}
    return {g: [x for x in xs if id(x) in ids] for g, xs in groups.items()}, dropped


def bursts(msgs):
    """Runs of your consecutive messages, each ≤ BURST_GAP after the one before; a double-send counts once."""
    i = 0
    while i < len(msgs):
        if not msgs[i]['me']:
            i += 1
            continue
        j = i + 1
        while j < len(msgs) and msgs[j]['me'] and (msgs[j]['at'] - msgs[j - 1]['at']).total_seconds() <= BURST_GAP:
            j += 1
        burst = []
        for m in msgs[i:j]:
            if not (burst and m['text'] == burst[-1]['text']):
                burst.append(m)
        yield i, burst, j - i - len(burst)
        i = j


def context_window(msgs, start_index, start):
    """The last CONTEXT_MESSAGES messages before the burst, none older than CONTEXT_DAYS."""
    prior = []
    for m in reversed(msgs[:start_index]):
        if (start - m['at']).total_seconds() > CONTEXT_DAYS * 86400 or len(prior) == CONTEXT_MESSAGES:
            break
        if m['at'] < start and m['event'] is not None:  # same-second messages have no clear order
            prior.append(m)
    prior.reverse()
    return prior


def lone(s):
    """One token on its own, as a value sent after "Password:" or "Password is" would be; not a link or an address."""
    return (' ' not in s and '\n' not in s and 4 <= len(s) <= 64 and not s.startswith('[') and s.casefold() not in STOP
            and '@' not in s and not s.casefold().startswith(('http://', 'https://', 'www.')))


def bare(s):
    """A lone code-like token, as a password sent on its own after "password?" would be; "ok!!" is not one."""
    return lone(s) and codelike(s) and (bool(re.search(r'\d', s)) or len(s) >= 8)


def stamp(zones, t, here):
    """A time as shown: in the zone you were in, named only when it differs from the zone the turn is in."""
    zone = zones.zone(t)
    shown = t.astimezone(zone).strftime('%Y-%m-%d %H:%M')
    return shown if zone.utcoffset(t) == here.utcoffset(t) else f'{shown} {place(zone.key)}'


def header(source, chat, here):
    if source in MAIL_SOURCES:  # the subject names the thread unless you started it, when it is yours to write
        return (f"Mail thread{' with ' + chat['with'] if chat.get('with') else ''}{': ' + one_line(chat['name'], 80) if chat['name'] else ''} "
                f"({MAIL_SOURCES[source]}, {place(here.key)} time)")
    return (f"{'Group chat' if chat['group'] else 'Chat'}: {label(chat['name']) if is_name(chat['name']) else 'unnamed'} "
            f"({SOURCES[source]}, {place(here.key)} time)")


def lines_of(msgs, zones, here):
    """Messages as transcript lines, each cut to 12 lines or LINE_CHARS; the same photo logged twice shows once, and a
    run of game moves back and forth is one line."""
    lines = []
    last = None
    moves = 0
    for m in msgs + [None]:
        if m is not None and m['shown'] == '[game]':
            moves += 1
            if moves > 1:
                continue
        elif moves > 1:
            lines[-1] += f' … ({moves - 1} more moves back and forth)'
            moves = 0
        elif moves:
            moves = 0
        if m is None:
            break
        shown = m['shown']
        if (m['speaker'], shown) == last and TOKENS.fullmatch(shown) and '[credential]' not in shown:
            continue
        last = (m['speaker'], shown)
        body = shown.split('\n')
        if len(body) > 12:  # a pasted wall of text: enough to know what it is
            shown = '\n'.join(body[:10] + [f'… ({len(body) - 10} more lines)'])
        if len(shown) > LINE_CHARS:
            shown = shown[:LINE_CHARS].rsplit(' ', 1)[0] + f' … ({len(shown) - LINE_CHARS} more characters)'
        if m['speaker'] == '~':
            lines.append(f"[{stamp(zones, m['at'], here)}] ~ {shown}")
        else:
            lines.append(f"[{stamp(zones, m['at'], here)}] {m['speaker']}: {shown.replace(chr(10), chr(10) + '  ')}")
    return lines


def clean_text(text):
    """A message's text as load() reads it, for text from outside the chats."""
    return html.unescape(BIDI.sub('', (text or '').replace('\u00a0', ' '))).strip()


def one_line(text, limit=CONTEXT_ITEM_CHARS):
    text = ' / '.join(l.strip() for l in text.split('\n') if l.strip())
    return text if len(text) <= limit else text[:limit].rsplit(' ', 1)[0] + ' …'


def stems(text):
    """The first five letters of each word of four or more, minus function words: the same word in two spellings counts once."""
    return {w[:5] for w in STEM.findall(text.casefold()) if w not in STEM_STOP}


def item_text(text):
    """What an item says, after its kind: 'to Sam: lunch?' → 'lunch?'; a photo or calendar line is its own text."""
    return text if text.startswith(('photo', 'today at ', 'today (all day)')) else text.partition(': ')[2]


def photo_line(n, place, scenes):
    return f"photo{'s' if n > 1 else ''}" + (f' ({n})' if n > 1 else '') + f': {place}' + (f' — {scenes}' if scenes else '')


def as_of(item, t1):
    """An item's line as it stood at t1: None for a calendar entry made after it; a call still going on, without its
    length; an hour's photos, counting only those taken by then."""
    if item.get('known') and item['known'] > t1:
        return None
    if item.get('until') and item['until'] > t1:
        return item['open']
    if item.get('times') and item['times'][-1] >= t1:
        return photo_line(bisect_left(item['times'], t1), item['place'], item['scenes'])
    return item['text']


def substantive(text):
    """An item with SELECT_MIN_WORDS words that is not a bare link or emoji alone."""
    said = item_text(text)
    return len(said.split()) >= SELECT_MIN_WORDS and not URL_ONLY.match(said) and not re.fullmatch(r'[\W_]+', said)


def person_from(header):
    """The name in an email header: "Jane Doe <jane@x.com>" → Jane Doe; "jane@x.com" → jane."""
    if isinstance(header, list):
        header = header[0] if header else ''
    header = str(header or '').split(',')[0].strip()
    m = re.match(r'"?([^"<]+?)"?\s*<', header)
    name = m.group(1).strip() if m else header.strip('<> ').split('@')[0]
    return name if HASHY.search(name) else label(name) or 'someone'  # an id stays whole, for the callers' HASHY check


def load_context(con, channels, zones, name, chats, self_card=None, seed='homecoming-v1'):
    """What you knew or did outside a chat, as timed items: your lines in other chats and sent mail (elsewhere), calls,
    calendar, photos with a place, payments and mail in threads you wrote in (day), searches (search); and, for people cards, contacts'
    birthdays and who shares which chats. Items from chats in val or test are left out, so no held-out reply leaks into a
    train example's context: for this set from its own splits, for the other set (mail when building chats, chats when
    building mail) by the same hash rule."""
    items = []
    counts = Counter()
    excluded = {(c['source'], c['thread']) for c in chats.values() if c['split'] != 'train'}
    building_mail = any(source in MAIL_SOURCES for source, _ in chats)  # which set this is: its own splits are known exactly

    def add(at, kind, text, chat=None, **later):
        """`later`: what as_of needs to show the line as it stood at a reply (known, until + open, times + place + scenes)."""
        text = one_line(mask(text)[0])
        if 'open' in later:
            later['open'] = one_line(mask(later['open'])[0])
        if text:
            items.append({'at': at, 'kind': kind, 'chat': chat, 'text': text, **later})
            counts[kind] += 1

    if 'elsewhere' in channels:
        marks = ','.join('?' * (len(SOURCES) + 1))
        rows = con.execute(f"select source, thread, thread_name, ts, text, meta from records where kind='message' and is_me in ('1', 'True') "
                           f'and source in ({marks})', [*SOURCES, 'discord'])
        for source, thread, thread_name, ts, text, meta in rows:
            if (source, thread) in excluded or (building_mail and held_out(seed, source, thread)) or not ts:
                continue
            text = clean_text(text)[:MESSAGE_CHARS]
            meta = json.loads(meta) if meta else {}
            if not text or event(text, source, 'gamepigeon' in (meta.get('app') or '').casefold()) is not False:
                continue
            shown = show(text, source)
            if not shown or TOKENS.fullmatch(shown):
                continue
            try:
                at = instant(ts)
            except (ValueError, TypeError):
                continue
            where = label(thread_name) if is_name(thread_name) else 'a chat'
            add(at, 'elsewhere', f"{'in #' + where + ' on Discord' if source == 'discord' else 'to ' + where}: {shown}", (source, thread))
        for source, thread, ts, title, meta in con.execute("select source, thread, ts, title, meta from records where kind='email' and is_me in ('1', 'True') and ts is not null"):
            if (source, thread) in chats or (source, thread) in excluded or (not building_mail and held_out(seed, source, thread)):  # a target or held out
                continue
            meta = json.loads(meta) if meta else {}
            who = person_from(meta.get('to'))
            if HASHY.search(who) or not clean_text(title):  # a system address, or no subject: nothing to say
                continue
            try:
                add(instant(ts), 'elsewhere', f"mail to {who}: {clean_text(title)}")
            except (ValueError, TypeError):
                pass
    if 'day' in channels:
        for ts, text in con.execute("select ts, text from records where kind='call' and ts is not null"):
            text = 'call: ' + re.sub(r', 0\.0 min$', '', clean_text(text))
            length = re.search(r', ([\d.]+) min$', text)
            try:
                at = instant(ts)
            except (ValueError, TypeError):
                continue
            if length:  # a reply during the call can't know how long it will run
                add(at, 'day', text, until=at + timedelta(minutes=float(length.group(1))), open=text[:length.start()])
            else:
                add(at, 'day', text)
        seen = set()
        marks = ','.join('?' * len(CALENDAR_SOURCES))
        for source, ts, title, meta in con.execute(f"select source, ts, title, meta from records where kind='event' and ts is not null and source in ({marks})", list(CALENDAR_SOURCES)):
            title = clean_text(title)
            if not title:
                continue
            meta = json.loads(meta) if meta else {}
            fields = meta.get('fields') or {}  # the phone's calendar names its own fields; its all-day events have no zone
            all_day = meta.get('all_day') or len(ts) == 10 or (fields and not fields.get('Timezone'))  # stored as the day's midnight in UTC, or as a bare date: the date is the day
            created = meta.get('created') or fields.get('Creation Time')
            try:
                if all_day:
                    day = datetime.fromisoformat(ts[:10]).date()
                    local = datetime(day.year, day.month, day.day, tzinfo=zones.zone(datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc)))
                else:
                    at = instant(ts)
                    local = at.astimezone(zones.zone(at))
                known = instant(created) if created else None
            except (ValueError, TypeError):
                continue
            key = (local.date(), title.casefold())
            if key in seen:
                continue
            seen.add(key)
            where = meta.get('location') or ''
            day = local.date()
            day_start = datetime(day.year, day.month, day.day, tzinfo=local.tzinfo).astimezone(timezone.utc)
            day_start = datetime(day.year, day.month, day.day, tzinfo=zones.zone(day_start)).astimezone(timezone.utc)  # a travel day starts in the zone its stamp shows
            when ='today (all day)' if all_day else f"today at {local.strftime('%H:%M')}"  # the time first: titles have times too
            if known and known > day_start + timedelta(days=1):  # made after the event itself: a sync or import stamp, not when you booked it
                known = None
            add(day_start, 'day', f'{when}: {title}' + (f' ({where})' if where and len(where) <= 40 else ''), known=known)  # an entry made later isn't known before
        groups = {}
        for ts, text, meta in con.execute("select ts, text, meta from records where kind='photo' and source='photos' and ts is not null"):
            meta = json.loads(meta) if meta else {}
            if (meta.get('imported_by') or 'Camera') not in ('Camera', 'SpringBoard'):
                continue
            try:
                at = instant(ts)
            except (ValueError, TypeError):
                continue
            fields = dict(part.split(': ', 1) for part in re.split(r'\n| \| ', text or '') if ': ' in part)  # Photo\nPlace: ...\nScenes: ...
            place = ', '.join((fields.get('Place') or '').split(', ')[:2])
            scenes = ', '.join((fields.get('Scenes') or '').split(', ')[:3])
            groups.setdefault((at.replace(minute=0, second=0, microsecond=0), place), []).append((at, scenes))
        for (_, place), shots in groups.items():
            if not place:  # scene labels alone ("Document, Line") say almost nothing
                continue
            shots.sort()  # the first photo's scenes; the count is cut at the reply by as_of
            add(shots[0][0], 'day', photo_line(len(shots), place, shots[0][1]), times=[t for t, _ in shots], place=place, scenes=shots[0][1])
        seen = set()
        for source, ts, text in con.execute("select source, ts, text from records where kind='transaction' and ts is not null and source in ('phone_venmo', 'phone_splitwise')"):
            fields = dict(part.split(': ', 1) for part in (text or '').split('; ') if ': ' in part)
            try:
                at = instant(ts)
            except (ValueError, TypeError):
                continue
            if source == 'phone_venmo':
                payer, receiver, note = fields.get('Payer', ''), fields.get('Receiver', ''), fields.get('Note', '')
                if not payer or not receiver:
                    continue
                add(at, 'day', f'venmo: {label(payer)} paid {label(receiver)}' + (f' for {note[:60]}' if note else ''))
            else:
                expense = fields.get('Expense', '')
                if not expense or (at.date(), expense.casefold()) in seen:
                    continue
                seen.add((at.date(), expense.casefold()))
                add(at, 'day', f'splitwise: {expense[:60]}')
        # Mail from a person is mail in a thread you wrote in: a sender's name matching someone in your chats let shops through.
        wrote_in = set(con.execute("select distinct source, thread from records where kind='email' and is_me in ('1', 'True') and thread is not null"))
        for source, thread, ts, title, meta in con.execute("select source, thread, ts, title, meta from records where kind='email' and is_me not in ('1', 'True') and ts is not null"):
            if (source, thread) not in wrote_in or (source, thread) in excluded or (not building_mail and held_out(seed, source, thread)):
                continue
            meta = json.loads(meta) if meta else {}
            sender = person_from(meta.get('from'))
            sender = 'someone' if HASHY.search(sender) else sender  # a relay address: a person behind an id
            try:
                add(instant(ts), 'day', f'mail from {sender}: {clean_text(title)}', (source, thread))
            except (ValueError, TypeError):
                pass
    if 'search' in channels:
        marks = ','.join('?' * len(SEARCH_SOURCES))
        searches = []  # (at, label, query), in time order
        for source, ts, title, meta in con.execute(f"select source, ts, title, meta from records where kind='search' and ts is not null and source in ({marks}) order by ts", list(SEARCH_SOURCES)):
            q = re.sub(r'^Safari Browser - Search Terms[:\s-]*(?:Search Term: )?', '', clean_text(title)).strip()
            if not q or re.match(r'https?://|www\.', q) or re.fullmatch(r'[A-Za-z]{1,2}', q):  # "pho" is a search; "ph" is typing
                continue
            meta = json.loads(meta) if meta else {}
            try:
                at = instant(ts)
            except (ValueError, TypeError):
                continue
            label_ = 'youtube: ' if (meta.get('product') or '').casefold() == 'youtube' or meta.get('youtube') else 'searched: '
            if searches and q.casefold().startswith(searches[-1][2].casefold()) and (at - searches[-1][0]).total_seconds() <= INCREMENTAL_SECONDS:
                searches[-1] = (searches[-1][0], label_, q)  # the same search, typed further
                continue
            if searches and q.casefold() == searches[-1][2].casefold():
                continue
            searches.append((at, label_, q))
        for at, label_, q in searches:
            if len(q) > 60:
                q = q[:60].rpartition(' ')[0] + '…' if ' ' in q[:60] else q[:60] + '…'
            add(at, 'search', label_ + q)
    items.sort(key=lambda it: it['at'])
    uniq, seen = [], set()  # the same message or search stored twice (phone and Mac, Google and Chrome): shown once
    for it in items:
        key = (it['kind'], it['at'].replace(second=0, microsecond=0), it['text'])
        if key not in seen:
            seen.add(key)
            uniq.append(it)
    items = uniq
    counts = Counter(it['kind'] for it in items)
    df = Counter()
    mine = 0
    for c in chats.values():
        for m in c['msgs']:
            if m['me']:
                mine += 1
                for st in stems(m['text']):
                    df[st] += 1
    rare_max = max(50, int(mine * SELECT_RARE))
    for n, it in enumerate(items):
        it['id'] = n
        it['stems'] = {st for st in stems(item_text(it['text'])) if df[st] <= rare_max}
    birthdays = {}
    if 'people' in channels:
        for title, meta in con.execute("select title, meta from records where kind='contact' and meta like '%birthday%'"):
            meta = json.loads(meta) if meta else {}
            m = re.search(r'(\d{2})-(\d{2})(?:T|$)', str(meta.get('birthday') or ''))
            if title and m:
                birthdays[label(title).casefold()] = datetime(2000, int(m.group(1)), int(m.group(2))).strftime('%B %-d')
    chats_of = defaultdict(set)
    for key, c in chats.items():
        for m in c['msgs']:
            if not m['me'] and m['speaker'] not in ('Them', 'Someone'):
                chats_of[m['speaker']].add(key)
    card = [l.strip() for l in (self_card or '').split('\n') if l.strip()]
    return {'channels': channels, 'items': items, 'times': [it['at'] for it in items], 'excluded': excluded, 'birthdays': birthdays,
            'chats_of': chats_of, 'self_card': card, 'counts': dict(counts), 'df': df, 'rare_max': rare_max}


def people_cards(c, name, context):
    """Who is in this chat, as the model may want to know: how long you've talked, how much, their birthday if your contacts
    have it, how many other chats you share — and whatever the self card says about you."""
    lines = [f'~ you: {l}' for l in context['self_card']]
    others = Counter(m['speaker'] for m in c['msgs'] if not m['me'])
    mine = sum(1 for m in c['msgs'] if m['me'])
    first = min(m['at'] for m in c['msgs']).strftime('%Y-%m')
    for who, n in others.most_common(6):
        if who in ('Them', 'Someone'):
            continue
        bits = []
        if who.casefold() in context['birthdays']:
            bits.append(f"birthday {context['birthdays'][who.casefold()]}")
        bits.append(f'chatting here since {first}')
        bits.append(f'{n:,} messages from them, {mine:,} from you' if len(others) == 1 else f'{n:,} messages here')
        shared = len(context['chats_of'].get(who, ())) - 1
        if shared > 0:
            bits.append(f"also in {shared} other chat{'s' if shared > 1 else ''} with you")
        lines.append(f'~ {who}: ' + '; '.join(bits))
    return lines



def transcript(source, chat, prior, start, zones):
    """The chat before a burst, as one turn: times in the zone you were in, credentials masked.
    Returns the text and the masking rules that fired in it."""
    here = zones.zone(start)
    head = header(source, chat, here)
    lines = lines_of(prior, zones, here)
    rules = [r for m in prior for r in m['rules']]
    tail = f'Now: {stamp(zones, start, here)}'
    while lines and len(head) + len(tail) + sum(len(l) + 1 for l in lines) > CONTEXT_CHARS:
        lines.pop(0)
    return '\n'.join([head, *lines, tail]), rules


def caption(text):
    """A line typed only to go with the photo after it: "here", "look at this", "proof:", a bare link, "The"; "yes" is a reply."""
    t = text.strip()
    words = t.split()
    return (t.endswith((':', '：')) or bool(URL_ONLY.match(t)) or bool(LEAD_IN.match(t) and len(words) <= 4)
            or bool(re.fullmatch(r'[~^.…\-—_ ]+', t)) or (len(words) == 1 and t.casefold().strip('.,…') in FRAGMENTS))


def words_of(m):
    """What was typed in a message, without the placeholders of the photos sent with it."""
    return MEDIA.sub('', m['masked']).strip()


def own_caption(text):
    """A word or two about the photo you just sent: "this", "so pretty"; "40 bucks" answers a question and stays."""
    words = text.split()
    return (len(words) <= 2 and not re.search(r'\d', text)) or text.rstrip().endswith((':', '：')) or bool(LEAD_IN.match(text) and len(words) <= 4)


def token_kinds(shown):
    """What a line of event tokens stands for: '[2 photos]' → photo, '[sticker]' → sticker."""
    return {w.rstrip('s') for w in re.findall(r'\[(?:\d+ )?([a-z ]+)\]', shown)}


def answers_media(prior, start, target, source):
    """Whether the reply answers a photo, video, voice message or file alone — something the model can't see. A sticker,
    a reaction or a game move just before it is looked past; a photo their words came with is captioned; and a reply an
    hour or more later that doesn't open as a reaction ("so cute", "omg") is about something else, except on Instagram,
    where a late reply is still about the reel."""
    k = len(prior) - 1
    while k >= 0 and TOKENS.fullmatch(prior[k]['shown']) and token_kinds(prior[k]['shown']) <= SEE_THROUGH:
        k -= 1
    if k < 0 or prior[k]['me'] or not TOKENS.fullmatch(prior[k]['shown']) or not token_kinds(prior[k]['shown']) & MEDIA_KINDS:
        return False
    j = k - 1
    while j >= 0 and not prior[j]['me']:  # their words since you last wrote, within five minutes of the media: it came with them
        if not TOKENS.fullmatch(prior[j]['shown']) and (prior[k]['at'] - prior[j]['at']).total_seconds() <= 300:
            return False
        j -= 1
    if j >= 0 and (prior[k]['at'] - prior[j]['at']).total_seconds() <= 60:  # or you were mid-thought a minute before it
        return False
    if source != 'instagram' and (start - prior[k]['at']).total_seconds() >= 3600 and not REACTION.match(target.split('\n')[0]):
        return False
    return True


def repeats(prior, target):
    """A resend: a line already sent twice in the window, or a long copy of what the other person wrote. Saying a line
    again to insist, or quoting them, is a reply; the same line twice within one burst is a double-send, counted once."""
    same = [m for m in prior if m['shown'] == target]
    if len(target) < 20 or not same:
        return False
    return sum(m['me'] for m in same) >= 2 or (len(target) >= 80 and any(not m['me'] for m in same))


def split_of(seed, chat):
    h = int(hashlib.sha256(f'{seed}:{chat}'.encode()).hexdigest()[:12], 16) / 16 ** 12
    return 'val' if h < VAL else 'test' if h < VAL + TEST else 'train'


def held_out(seed, source, thread):
    """Whether a chat or mail thread is in val or test, whichever set it belongs to: the same rule decide() uses, so a
    build of one set never shows another set's held-out lines as context."""
    if source not in SOURCES and source not in MAIL_SOURCES:
        return False  # never a target anywhere (Discord): nothing to hold out
    return split_of(seed, hashlib.sha256(f'{source}:{thread}'.encode()).hexdigest()[:12]) != 'train'


def thread_reason(msgs, aliases):
    """Why a whole chat is left out: a chat with yourself (named as you, nobody else writing in it), a bot, a short-code
    sender, or a business. A chat with a person who never answered is not one of these; it goes the normal way."""
    first, others = msgs[0], [m for m in msgs if not m['me']]
    if not first['group'] and first['name'] in aliases and all(m['author'] in aliases or not m['author'] for m in others):
        return 'self_chat'
    if first['name'] in BOTS or any(m['author'] in BOTS for m in others):
        return 'bot_chat'
    if others and not first['group'] and all(re.fullmatch(r'[\s()+-]*\d{3,6}[\s()+-]*', m['author'] or m['name'] or '') for m in others):
        return 'short_code'
    notices = sum(1 for m in others if SERVICE.search(m['text']))  # a friend forwarding two spam texts is not a business
    if first['source'] not in MAIL_SOURCES and ((notices >= 2 and notices * 5 >= len(others))  # business mail has footers; you replied
                                                 or (notices and (len(others) <= 3 or SERVICE_NAMES.search(first['name'] or '')))):
        return 'service_chat'  # … but one notice in a chat of three messages is a service you told to STOP
    return None


def decide(threads, name, zones, as_of, seed, aliases=(), rejects=None):
    """Every burst in every chat, kept with its reply or left out with a reason. Returns the chats, each with its
    messages, split and bursts, and the counts: bursts skipped and why, messages removed from replies and why,
    credentials masked by rule."""
    chats = {}
    skipped = Counter()
    removed = Counter()
    masked = Counter()
    aliases = {name, *aliases}
    for (source, thread), msgs in sorted(threads.items()):
        chat = hashlib.sha256(f'{source}:{thread}'.encode()).hexdigest()[:12]
        records = []
        chats[(source, thread)] = {'source': source, 'thread': thread, 'chat': chat, 'split': split_of(seed, chat), 'msgs': msgs, 'bursts': records}
        whole = thread_reason(msgs, aliases)
        links_before, scanned = set(), 0  # links already in the chat: a reply may copy one, never invent one
        for k, burst, doubles in bursts(msgs):
            for m in msgs[scanned:k]:
                links_before.update(trim_url(u) for u in URL.findall(m['masked']))
            scanned = k
            kinds = ['game' if m['event'] == '[game]' else 'notice' if m['event'] is not False
                     else 'media' if m['media'] and (not words_of(m) or caption(words_of(m))) else 'typed' for m in burst]
            # What you did before you typed — sent a photo, made a move, started a call — is context for what you
            # typed; the reply starts at your first typed message. Anything you did after it is left out of the target.
            first = kinds.index('typed') if 'typed' in kinds else len(burst)
            lead, rest = burst[:first], burst[first:]
            start = (rest or burst)[0]['at']
            prior = context_window(msgs, k, burst[0]['at']) + [m for m in lead if m['event'] is not None]
            shown, rules = transcript(source, burst[0], prior, start, zones)
            where = {'source': source, 'chat': burst[0]['name'], 'at': start.isoformat(), 'burst': [m['masked'] for m in burst]}
            rec = {'k': k, 'end': k + len(burst) + doubles, 'id': burst[0]['id'], 'burst': burst, 'lead': lead, 'start': start,
                   'context': shown, 'target': None, 'reason': None, 'left_out': []}
            records.append(rec)

            def drop(reason):
                rec['reason'] = reason
                skipped[reason] += 1
                reject(rejects, reason, context=shown, **where)

            if whole:
                drop(whole)
                continue
            if as_of and start >= as_of:
                drop('after_as_of')
                continue
            if not rest:
                drop('sent_media' if set(kinds) == {'media'} else 'nothing_typed')
                continue
            if doubles:
                removed['double_send'] += doubles
            for kind in kinds[:first]:
                removed['led_in_' + kind] += 1
            # The reply is what you typed, less a line typed only to go with the photo after it, a text you were told
            # to send, and a paste of twenty lines or more. What you did after the words — a move, a tapback, the photo
            # a line led into — is left out of the target.
            typed, left_out, said_by = [], [], {}
            after = kinds[first:]
            for n, (kind, m) in enumerate(zip(after, rest)):
                words = words_of(m)
                if kind != 'typed':
                    left_out.append((kind, m))
                    continue
                # A link the chat hasn't seen can't be predicted, only pasted: it leaves the reply for the world's next turn.
                novel = [u for u in URL.findall(words) if trim_url(u) not in links_before]
                said = words
                for u in novel:
                    said = re.sub(r'[ \t]*' + re.escape(u), '', said)
                said = said.strip()
                if BOILERPLATE.search(said):
                    left_out.append(('boilerplate', m))
                elif novel and (not said or caption(said)):  # "here" + the link: the message was the link
                    left_out.append(('link', m))
                elif (n + 1 < len(after) and after[n + 1] == 'media' and not words_of(rest[n + 1]) and caption(said)
                        and token_kinds(rest[n + 1]['shown']) & {'photo', 'video', 'attachment', 'voice message'}):
                    left_out.append(('caption', m))
                elif said.count('\n') >= (60 if source in MAIL_SOURCES else 20) or '(read as:' in said.casefold():  # mail runs long
                    left_out.append(('paste', m))
                else:
                    typed.append(m)
                    said_by[m['id']] = said
                    if m['media']:
                        removed['media'] += 1  # the photo sent with the words
                    for u in novel:
                        left_out.append(('link', {**m, 'id': f"{m['id']}:link", 'text': u, 'masked': u, 'shown': trim_url(u), 'media': False}))
            gone = {kind for kind, m in left_out}
            stub = (len(' '.join(said_by[m['id']] for m in typed).split()) <= 2
                    or all(caption(said_by[m['id']]) or re.search(r'(?i)\b(?:lyrics|song|itinerary|instructions|notes|checkout)\b', said_by[m['id']]) for m in typed))
            if not typed or (stub and gone & {'paste', 'boilerplate'}):  # "Resending" + a paste: nothing of a reply left
                drop('boilerplate' if 'boilerplate' in gone else 'long_paste' if 'paste' in gone
                     else 'leads_into_media' if gone & {'caption', 'media'} else 'bare_url' if 'link' in gone else 'nothing_typed')
                continue
            if any(m['media'] for m in lead) and all(own_caption(said_by[m['id']]) for m in typed):  # "this", "so pretty": about your own photo
                drop('captions_media')
                continue
            target = '\n'.join(tidy(said_by[m['id']]).replace('\n', '\n  ') for m in typed)
            rules2 = [r for m in typed for r in m['rules']]
            if URL_ONLY.match(target) or len(re.sub(r'https?://\S+|www\.\S+', '', target).split()) <= 1 and URL.search(target):  # "See" + a link
                drop('bare_url')
                continue
            if len(QUIZ.findall(target)) >= 2:
                drop('long_paste')
                continue
            run = re.fullmatch(r'(.)\1{9,}', re.sub(r'\s', '', target), re.S)
            if not target or (run and ord(run.group(1)) < 0x2600):  # a stuck key, or "?????" twenty times; a row of crying faces is a reply
                drop('degenerate')
                continue
            if not prior and source not in MAIL_SOURCES and not any(m['at'] < burst[0]['at'] and m['event'] is not None for m in msgs[:k]):  # nothing before it; a mail you start has its recipient
                drop('no_context')
                continue
            if prior and all(TOKENS.fullmatch(m['shown']) for m in prior):
                drop('events_only_context')
                continue
            if answers_media(prior, start, target, source):
                drop('answers_media')
                continue
            if repeats(prior, target):
                drop('repeats_context')
                continue
            user = shown
            masked.update(rules + rules2)
            free = [w for w in re.findall(r'[^\W\d_]+', re.sub(r'https?://\S+|\S+@\S+|\[credential\]', ' ', target)) if w.casefold() not in LABELISH]
            if rules2 and (len(free) < 3 or OTP_TEXT.search(target)):  # the reply was the secret, or a forwarded code text
                skipped['credential_reply'] += 1
                reject(rejects, 'credential_reply', context=user, target=target, **{k: v for k, v in where.items() if k != 'burst'})
                continue
            if rules or rules2:  # the masked rendering only; the values themselves are never written out
                reject(rejects, 'masked', context=user, target=target, rules=rules + rules2,
                       **{k: v for k, v in where.items() if k != 'burst'})
            for kind, m in left_out:
                removed[kind] += 1
                reject(rejects, 'removed_' + kind, text=m['masked'], **where)
            rec.update(target=target, left_out=left_out)
    # The same long reply pasted into several chats is kept once — in a train chat when there is one — so val and
    # test never hold an answer train has seen and no copy is overweighted.
    copies = defaultdict(list)
    for c in chats.values():
        for b in c['bursts']:
            if b['target'] is not None:
                key = ' '.join(re.sub(r'https?://\S+|\[[^\]]*\]', '', b['target']).split()).casefold()
                if len(key) >= LONG_TARGET:
                    copies[key].append((c, b))
    groups = [g for g in copies.values() if len({c['chat'] for c, b in g}) > 1]
    for group in groups:
        group.sort(key=lambda cb: (cb[1]['start'], cb[1]['id']))
        keep = next((cb for cb in group if cb[0]['split'] == 'train'), group[0])
        keep[1]['split'] = 'train'  # the burst format moves this one example to train; the chat format keeps its chat's split
        for c, b in group:
            if b is not keep[1]:
                b['target'], b['reason'] = None, 'duplicate_copy'
                skipped['duplicate_copy'] += 1
                reject(rejects, 'duplicate_copy', source=c['source'], at=b['start'].isoformat(), target=b['burst'][0]['masked'][:500])
    return chats, {'skipped_bursts': dict(skipped), 'removed_messages': dict(removed), 'masked_by_rule': dict(masked),
                   'long_copies_kept_once': len(groups)}


def render_bursts(chats, name):
    """The older form: one example per kept burst, its input the chat before it as one turn."""
    out = []
    for (source, thread), c in sorted(chats.items()):
        for b in c['bursts']:
            if b['target'] is not None:
                out.append({'id': hashlib.sha256(f"{source}:{thread}:{b['id']}".encode()).hexdigest()[:16],
                            'source': source, 'chat': c['chat'], 'at': b['start'], 'replies': 1, 'split': b.get('split') or c['split'],
                            'messages': [{'role': 'system', 'content': f'You are {name}.'},
                                         {'role': 'user', 'content': b['context']},
                                         {'role': 'assistant', 'content': b['target']}]})
    out.sort(key=lambda ex: (ex['at'], ex['id']))
    return out, {}


def render_chats(chats, name, zones, stretch_chars=STRETCH_CHARS, warmup_chars=WARMUP_CHARS, gap_hours=GAP_HOURS, episode_days=None, context=None, select='relevant',
                 context_budget=CONTEXT_STRETCH_CHARS, after_budget='fresh'):
    """One example per stretch of a chat: turns from the world — what happened since you last wrote, and the time
    now — alternate with your replies, and every reply carries loss. A burst the rules left out is part of the world,
    as something you sent; so is what you did after a reply's words. A stretch opens with the chat's header and a
    warm-up — the last CONTEXT_MESSAGES messages from the last CONTEXT_DAYS, or the last `warmup_chars` characters
    of the chat whatever their age — and closes at about `stretch_chars`. With `gap_hours`, a stretch that has to
    close is cut at the most recent pause that long in its last quarter, so it ends at a lull; with `episode_days`,
    a silence that long always starts a new stretch."""
    out = []
    cuts = episodes = 0
    ctx_lines = 0
    with_context = bool(context and context['channels'])

    def around(t0, t1, chat, recent=(), name_res=(), shown=None):
        """Context items for the turn from the world before a reply at t1, not from this chat. `recent`: the newest few of each
        kind strictly after t0 (your previous reply), within a budget. `relevant`: from the last SELECT_HOURS, everything from
        the last SELECT_RECENT_MIN minutes, then older items that say something, ranked by rare words shared with the last chat
        lines, names of people in this chat, and recency; the same text twice counts once, and nothing is shown twice in a
        stretch (`shown`)."""
        if not context or not context['items']:
            return []
        spent = shown is not None and shown['chars'] >= context_budget  # the stretch's budget is used: fresh lines only from here, or nothing
        if spent and after_budget == 'none':
            return []

        def at_reply(it):
            text = as_of(it, t1)
            return None if text is None else it if text == it['text'] else {**it, 'text': text}
        if select == 'recent':
            lo, hi = bisect_right(context['times'], t0), bisect_left(context['times'], t1)
            picked = []
            for kind, cap in CONTEXT_LINES.items():  # the latest few of each kind, so a busy hour elsewhere doesn't crowd the day out
                picked += [x for x in (at_reply(it) for it in context['items'][lo:hi] if it['kind'] == kind and it['chat'] != chat) if x][-cap:]
        else:
            lo, hi = bisect_right(context['times'], t1 - timedelta(hours=SELECT_HOURS)), bisect_left(context['times'], t1)
            seen, cands = set(), []
            for it in reversed(context['items'][lo:hi]):
                it = at_reply(it)
                if it is None:
                    continue
                key = item_text(it['text']).casefold()[:80]
                if it['chat'] == chat or (shown is not None and it['id'] in shown['ids']) or key in seen:
                    continue
                seen.add(key)
                cands.append(it)
            chat_stems = set()
            for m in recent:
                chat_stems |= {st for st in stems(m['shown']) if context['df'][st] <= context['rare_max']}
            fresh = t1 - timedelta(minutes=SELECT_RECENT_MIN)
            tier1 = [it for it in cands if it['at'] >= fresh][:SELECT_LINES]
            rest = [] if spent else [it for it in cands if it['at'] < fresh and substantive(it['text'])]

            def rank(it):
                text = it['text'].casefold()
                signal = len(it['stems'] & chat_stems) + 0.5 * sum(1 for r in name_res if r.search(text))
                return signal - (t1 - it['at']).total_seconds() / (SELECT_HOURS * 3600)
            rest.sort(key=rank, reverse=True)
            picked = tier1 + rest[:SELECT_LINES - len(tier1)]
        picked.sort(key=lambda it: it['at'])
        while picked and sum(len(it['text']) + 20 for it in picked) > CONTEXT_TURN_CHARS:
            picked.pop(0)
        if shown is not None:
            shown['ids'].update(it['id'] for it in picked)
            shown['chars'] += sum(len(it['text']) + 20 for it in picked)
        return [{'at': it['at'], 'speaker': '~', 'shown': it['text'], 'rules': [], 'event': False, 'me': True,
                 'ctx_id': it['id'], 'ctx_chars': len(it['text']) + 20} for it in picked]

    for (source, thread), c in sorted(chats.items()):
        msgs, at_index = c['msgs'], {b['k']: b for b in c['bursts']}
        if all(b['target'] is None for b in c['bursts']):
            continue
        people = {m['speaker'] for m in msgs if not m['me'] and m['speaker'] not in ('Them', 'Someone')}
        name_res = [re.compile(r'(?<!\w)' + re.escape(p.casefold()) + r'(?!\w)') for p in people if p]  # whole names only: "Al" is not in "also"
        shown = {'ids': set(), 'chars': 0}  # context items already in this stretch, and how much they take

        def recent_lines(k):
            """The last SELECT_CHAT_LINES shown messages before index k, found by walking back."""
            out, i = [], k - 1
            while i >= 0 and len(out) < SELECT_CHAT_LINES:
                if msgs[i]['event'] is not None:
                    out.append(msgs[i])
                i -= 1
            return out[::-1]

        openings = {}  # a stretch's first burst -> the ~ lines of its opening, chosen in time order with the other turns'

        def warmup_of(b):
            """The chat before this reply as far back as the warm-up goes, and where you were."""
            here = zones.zone(b['start'])
            lead = [m for m in b['lead'] if m['event'] is not None]
            if warmup_chars is None:
                before = context_window(msgs, b['k'], b['burst'][0]['at']) + lead
            else:
                before = [m for m in msgs[:b['k']] if m['event'] is not None][-(warmup_chars // 20 + 1):] + lead
                while before and sum(len(l) + 1 for l in lines_of(before, zones, here)) > warmup_chars:
                    before.pop(0)
            return before, here

        def opening_context(b):
            before, here = warmup_of(b)
            day_start = b['start'].astimezone(here).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
            since = min(before[0]['at'] if before else b['start'], day_start - timedelta(seconds=1))  # the day's calendar counts, even before the first line
            openings[b['id']] = around(since, b['start'], (source, thread), recent_lines(b['k']), name_res, shown)

        def opening(b):
            """The first turn of a stretch: the header, then the chat before this reply as far back as the warm-up goes."""
            before, here = warmup_of(b)
            if b['id'] not in openings:
                opening_context(b)
            world = sorted(before + openings[b['id']], key=lambda m: m['at'])
            cards = people_cards(c, name, context) if context and 'people' in context['channels'] else []
            return '\n'.join([header(source, b['burst'][0], here), *cards, *lines_of(world, zones, here), f"Now: {stamp(zones, b['start'], here)}"]), here

        def world_turn(world, b, here):
            lines = lines_of(sorted(world, key=lambda m: m['at']), zones, here)
            cut = 0
            while lines and sum(len(l) + 1 for l in lines) > OBSERVATION_CHARS:
                lines.pop(0)
                cut += 1
            if cut:
                lines.insert(0, f'… ({cut} earlier messages)')
            return '\n'.join(lines + [f"Now: {stamp(zones, b['start'], here)}"])

        def emit(units):
            nonlocal ctx_lines
            first = units[0][1]
            text, here = opening(first)
            ctx_lines += text.count('\n[') and sum(1 for l in text.split('\n') if '] ~ ' in l)
            ctx_lines += sum(1 for world, b in units[1:] for m in world if m['speaker'] == '~')
            turns = [{'role': 'system', 'content': system_prompt(name, source in MAIL_SOURCES, with_context)},
                     {'role': 'user', 'content': text}, {'role': 'assistant', 'content': first['target']}]
            for world, b in units[1:]:
                turns += [{'role': 'user', 'content': world_turn(world, b, here)}, {'role': 'assistant', 'content': b['target']}]
            out.append({'id': hashlib.sha256(f"{source}:{thread}:{first['id']}".encode()).hexdigest()[:16],
                        'source': source, 'chat': c['chat'], 'at': first['start'], 'to': units[-1][1]['start'],
                        'replies': len(units), 'split': c['split'], 'messages': turns})

        warmup = warmup_chars or CONTEXT_MESSAGES * 90  # what an opening costs, near enough
        kept = [b for b in c['bursts'] if b['target'] is not None]

        def moved_for_good(b, here):
            """Whether you are somewhere else now and still will be a week on — a move, not a trip (a trip keeps its tags)."""
            if zones.zone(b['start']).utcoffset(b['start']) == here.utcoffset(b['start']):
                return False
            later = next((k for k in kept if (k['start'] - b['start']).total_seconds() >= 7 * 86400), None)
            return later is not None and zones.zone(later['start']).utcoffset(later['start']) != here.utcoffset(later['start'])

        units, sizes, here = [], [], None  # (the world since your last reply, the burst), the characters each adds
        pending = []  # the world's messages since your last reply
        i = 0
        while i < len(msgs):
            b = at_index.get(i)
            if b is None:  # someone else's message
                if msgs[i]['event'] is not None:
                    pending.append(msgs[i])
                i += 1
                continue
            if b['target'] is None:  # a burst left out: the world's, as something you sent
                pending.extend(m for m in b['burst'] if m['event'] is not None)
                i = b['end']
                continue
            world = pending + [m for m in b['lead'] if m['event'] is not None]
            if units:  # what you knew elsewhere since your last reply; the opening of a stretch finds its own
                world = world + around(units[-1][1]['start'], b['start'], (source, thread), recent_lines(b['k']), name_res, shown)
            since = (b['start'] - units[-1][1]['start']).total_seconds() if units else 0
            moved = units and since >= 6 * 3600 and moved_for_good(b, here)
            if units and ((episode_days and since >= episode_days * 86400) or moved):
                emit(units)  # a long silence, or a change of where you are: the next reply opens a new stretch
                episodes += 1
                units, sizes = [], []
            if not units:
                here = zones.zone(b['start'])
                shown = {'ids': set(), 'chars': 0}  # a new stretch: its opening may show again what an earlier one showed
                opening_context(b)
            chat_only = [m for m in world if m['speaker'] != '~']  # ~ lines ride outside the cap: context never costs chat history
            size = (sum(len(l) + 1 for l in lines_of(chat_only, zones, here)) if units else warmup) + len(b['target'])
            if units and sum(sizes) + size > stretch_chars:
                j = len(units)
                if gap_hours:  # the most recent pause in the last quarter of the stretch; failing that, a shorter one
                    for hours in (gap_hours, gap_hours / 6, gap_hours / 24):
                        tail = 0
                        for jj in range(len(units) - 1, 0, -1):
                            tail += sizes[jj]
                            if tail > stretch_chars / 4:
                                break
                            if (units[jj][1]['start'] - units[jj - 1][1]['start']).total_seconds() >= hours * 3600:
                                j = jj
                                break
                        if j < len(units):
                            break
                emit(units[:j])
                cuts += 1
                units, sizes = units[j:], sizes[j:]
                here = zones.zone((units[0][1] if units else b)['start'])
                # the new stretch has shown what its carried-over turns and this one show: its opening must not repeat them
                shown = {'ids': set(), 'chars': 0}
                for w in [w for w, _ in units[1:]] + [world]:
                    for m in w:
                        if m.get('ctx_id') is not None and m['ctx_id'] not in shown['ids']:
                            shown['ids'].add(m['ctx_id'])
                            shown['chars'] += m['ctx_chars']
                if units:
                    units[0] = ([m for m in units[0][0] if m['speaker'] != '~'], units[0][1])  # its ~ lines are the opening's business now
                    sizes[0] = warmup + len(units[0][1]['target'])  # it opens the new stretch now
                    opening_context(units[0][1])
                else:  # this reply opens the new stretch itself
                    shown = {'ids': set(), 'chars': 0}
                    opening_context(b)
                    size = warmup + len(b['target'])
            units.append((world, b))
            sizes.append(size)
            pending = [m for kind, m in b['left_out'] if m['event'] is not None]  # the photo after the words: the world's, next
            i = b['end']
        if units:
            emit(units)
    out.sort(key=lambda ex: (ex['at'], ex['id']))
    return out, {'cuts': cuts, 'episodes': episodes, 'context_lines': ctx_lines}


def build(args):
    corpus = Path(args.corpus)
    output = Path(args.output)
    if not corpus.is_file():
        raise SystemExit(f'no corpus at {corpus}; pass --corpus')
    if output.exists():
        raise SystemExit(f'{output} exists; choose a new directory')
    as_of = instant(args.as_of) if args.as_of else None
    con = sqlite3.connect(f'{corpus.resolve().as_uri()}?mode=ro', uri=True)
    rejects = []
    what = getattr(args, 'source', None) or 'chat'
    threads, skipped = ({}, Counter()) if what in ('notes', 'documents') else (load_mail if what == 'mail' else load)(con, args.name, rejects)
    gap = getattr(args, 'cut_at_gap_hours', None)
    if gap is None:
        gap = 0 if what == 'mail' else GAP_HOURS  # a mail thread spans days and is short: it stays whole
    if args.zones:  # a schedule given by hand: "2014-11-01=America/New_York, 2025-06-15=America/Los_Angeles"
        days = dict(part.strip().split('=') for part in args.zones.split(',') if part.strip())
        starts, zone_source = {}, 'given'
    else:
        days, starts = zones_by_day(con)
        zone_source = "the device's daily zone (Health, photos)" if days else f'--tz {args.tz}'
    zones = Zones(days, args.tz, starts)
    aliases = [a.strip() for a in (args.aliases or '').split(',') if a.strip()]
    if what in ('notes', 'documents'):  # both are read: a note copied into a document is in once, and a draft of it in one split
        ident = corpus.parent / 'identity.json'  # who you are: what a document must name to be about you
        notes, nleft = load_notes(con, as_of, rejects if what == 'notes' else None)
        docs, dleft = load_documents(con, json.loads(ident.read_text()) if ident.is_file() else {}, as_of, rejects if what == 'documents' else None)
        # A note is compared only with notes, so the notes set stands on its own (trained with or without documents); a
        # document is compared with both, and one mostly inside a note goes. Each build makes both lists, so each sees the
        # other's items when it splits.
        kept_notes, dropped_notes = drop_contained({'notes': notes})
        kept_docs, dropped_docs = drop_contained({'notes': notes, 'documents': docs})
        notes, docs = kept_notes['notes'], kept_docs['documents']
        own, left, dropped = ('notes', nleft, dropped_notes) if what == 'notes' else ('documents', dleft, dropped_docs)
        for x, inside in dropped[own]:
            reject(rejects, f"{own[:-1]}_contained_in_another", source=x['source'], id=x['key'], inside=inside['key'])
        if dropped[own]:
            left['contained_in_another'] = len(dropped[own])
        chats, stats = {}, {own: len(notes if own == 'notes' else docs), f'{own}_left_out': dict(left)}
    else:
        chats, stats = decide(threads, args.name, zones, as_of, args.seed, aliases, rejects)
    channels = [ch for ch in (getattr(args, 'context', None) or '').split(',') if ch and what not in ('notes', 'documents')]
    unknown = set(channels) - set(CONTEXT_CHANNELS)
    if unknown:
        raise SystemExit(f"--context: unknown channel(s) {sorted(unknown)}; choose from {', '.join(CONTEXT_CHANNELS)}")
    context = None
    if channels:
        card_path = getattr(args, 'self_card', None)
        context = load_context(con, channels, zones, args.name, chats, Path(card_path).read_text() if card_path else None, args.seed)
        stats['context_items'] = context['counts']
    con.close()
    fmt = getattr(args, 'format', 'chat')
    if what in ('notes', 'documents'):
        both = {'notes': render_notes(notes, args.name, zones, args.seed, getattr(args, 'note_chars', None) or NOTE_CHARS),
                'documents': render_documents(docs, args.name, zones, args.seed, getattr(args, 'note_chars', None) or NOTE_CHARS)}
        out, more = both[what], {}
    elif fmt == 'chat':
        out, more = render_chats(chats, args.name, zones, getattr(args, 'stretch_chars', STRETCH_CHARS), getattr(args, 'warmup_chars', WARMUP_CHARS) or None,
                                 gap or None, getattr(args, 'episode_days', None), context, getattr(args, 'select', None) or 'relevant',
                                 getattr(args, 'context_budget_chars', None) or CONTEXT_STRETCH_CHARS, getattr(args, 'after_budget', None) or 'fresh')
    else:
        out, more = render_bursts(chats, args.name)
    stats.update(more)
    if what in ('notes', 'documents'):
        # Families are found across notes and documents both and only this set's rows are written: the other set's build
        # finds the same families, so a text and its copy or draft are in one split in both sets.
        grouped, quarantined, family_audit = reconcile([{**ex, '_split': ex['split'], '_kind': kind} for kind, exs in both.items() for ex in exs])
        assert not quarantined  # standalone auxiliary sets have no fixed anchors
        out = [{**ex, 'split': ex['_split']} for ex in grouped if ex['_kind'] == what]
        ours = {ex['id'] for ex in out}
        stats['duplicate_families'] = {'related_pairs': len(family_audit['related_pairs']),
                                       'across_notes_and_documents': family_audit['across_notes_and_documents'],
                                       'split_changes': sum(c['id'] in ours for c in family_audit['split_changes'])}
        stats['reference_notes'] = sum('Quoted material in this note' in ex['messages'][1]['content'] for ex in out)
    replies = ([ex['messages'][-1]['content'] for ex in out] if what in ('notes', 'documents') else
               [b['target'] for c in chats.values() for b in c['bursts'] if b['target'] is not None])
    stats['replies'] = len(replies)
    stats['examples_built'] = len(out)
    words = [len(t.split()) for t in replies]
    stats['targets'] = {'one_word': sum(w == 1 for w in words), 'two_words': sum(w == 2 for w in words),
                        'emoji_or_punctuation_only': sum(1 for t in replies if not any(c.isalnum() for c in t)),
                        'over_50_words': sum(w > 50 for w in words), 'median_words': sorted(words)[len(words) // 2] if words else 0}
    if fmt == 'chat' and out:
        per = sorted(ex['replies'] for ex in out)
        chars = sorted(sum(len(m['content']) for m in ex['messages']) for ex in out)
        stats['stretches'] = {'median_replies': per[len(per) // 2], 'max_replies': per[-1], 'median_chars': chars[len(chars) // 2], 'max_chars': chars[-1]}
    stats['zones'] = {'source': zone_source, 'runs': zones.runs()}
    if args.limit and len(out) > args.limit:  # evenly spaced through time, not the first N
        step = len(out) / args.limit
        out = [out[int(i * step)] for i in range(args.limit)]
    output.mkdir(parents=True)
    by_split = Counter()
    replies_by_split = Counter()
    by_source = Counter()
    by_year = Counter()
    files = {s: (output / f'{s}.jsonl').open('w') for s in ('train', 'val', 'test')}
    for ex in out:
        by_split[ex['split']] += 1
        replies_by_split[ex['split']] += ex['replies']
        by_source[ex['source']] += ex['replies']
        by_year[ex['at'].year] += ex['replies']
        row = {'id': ex['id'], 'source': ex['source'], 'chat': ex['chat'], 'at': ex['at'].isoformat().replace('+00:00', 'Z')}
        if fmt == 'chat':
            row.update(to=ex['to'].isoformat().replace('+00:00', 'Z'), replies=ex['replies'])
        row['messages'] = ex['messages']
        if what in ('notes', 'documents'):
            row['dataset_kind'] = what
            row['snapshot_time'] = row['at']
            row['duplicate_family'] = ex['duplicate_family']
            if what == 'documents':
                row.update({k: ex[k] for k in ('document_role', 'authorship', 'source_truncated')})
        files[ex['split']].write(json.dumps(row, ensure_ascii=False) + '\n')
    for f in files.values():
        f.close()
    with (output / 'rejects.jsonl').open('w') as f:
        for r in rejects:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    stat = corpus.stat()
    manifest = {
        'version': VERSION, 'built_at': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'code_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'family_code_sha256': hashlib.sha256(Path(__file__).with_name('sft_families.py').read_bytes()).hexdigest(),
        'corpus': {'path': str(corpus), 'size': stat.st_size, 'modified': datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(timespec='seconds')},
        'config': {'format': fmt, 'source': what, 'name': args.name, 'aliases': aliases, 'tz': args.tz, 'seed': args.seed, 'as_of': args.as_of, 'limit': args.limit,
                   'burst_gap_seconds': BURST_GAP, 'context_messages': CONTEXT_MESSAGES, 'context_days': CONTEXT_DAYS,
                   'message_chars': MESSAGE_CHARS, 'context_chars': CONTEXT_CHARS, 'label_chars': LABEL_CHARS, 'val': VAL, 'test': TEST,
                   'stretch_chars': getattr(args, 'stretch_chars', STRETCH_CHARS), 'observation_chars': OBSERVATION_CHARS,
                   'warmup_chars': getattr(args, 'warmup_chars', WARMUP_CHARS), 'cut_at_gap_hours': gap,
                   'episode_days': getattr(args, 'episode_days', None), 'context': channels, 'select': getattr(args, 'select', None) or 'relevant',
                   'context_budget_chars': getattr(args, 'context_budget_chars', None) or CONTEXT_STRETCH_CHARS, 'after_budget': getattr(args, 'after_budget', None) or 'fresh',
                   'self_card': bool(getattr(args, 'self_card', None)), 'note_chars': getattr(args, 'note_chars', None) or NOTE_CHARS},
        'messages_loaded': sum(map(len, threads.values())), 'messages_skipped': dict(skipped),
        'chats': len(threads), 'examples': len(out), 'rejects_written': len(rejects), 'by_split': dict(by_split),
        'replies_by_split': dict(replies_by_split), 'replies_by_source': dict(by_source),
        'replies_by_year': {str(y): n for y, n in sorted(by_year.items())}, **stats}
    (output / 'manifest.json').write_text(json.dumps(manifest, indent=1, ensure_ascii=False))
    print(f"{len(out):,} examples, {stats['replies']:,} replies ({', '.join(f'{s} {n:,}/{replies_by_split[s]:,}' for s, n in sorted(by_split.items()))}) → {output}")
    return manifest


def main():
    p = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    p.add_argument('--output', required=True, help='a new directory for train/val/test.jsonl, rejects.jsonl and manifest.json')
    p.add_argument('--corpus', default=str(ROOT / 'corpus.nosync/corpus.db'))
    p.add_argument('--name', default='Ben', help='how you appear in transcripts and the system prompt')
    p.add_argument('--aliases', default='', help='other names the exports give you; a chat with only them is a chat with yourself')
    p.add_argument('--tz', default='America/Los_Angeles', help="zone for the timestamps shown when the device didn't record one")
    p.add_argument('--zones', help='a zone schedule by hand, "YYYY-MM-DD=Zone, …", instead of the one read from Health and photos')
    p.add_argument('--seed', default='homecoming-v1', help='changes which chats land in val and test')
    p.add_argument('--as-of', help='only replies before this time, e.g. 2026-01-01T00:00:00-08:00')
    p.add_argument('--limit', type=int, help='keep this many examples, spread through time, for a quick run')
    p.add_argument('--source', choices=('chat', 'mail', 'notes', 'documents'), default='chat',
                   help='chat: the messaging apps (default); mail: your mail threads, one mail is one message, the subject names the thread; '
                        'notes: Apple Notes, Notion and Google Keep, one example a note, the note is yours to write; '
                        'documents: files of yours, yours to write, and files that name you, written out')
    p.add_argument('--note-chars', type=int, default=NOTE_CHARS, help='--source notes or documents: cut a longer one into parts of about this many characters')
    p.add_argument('--format', choices=('chat', 'burst'), default='chat',
                   help='chat: one example per stretch of a chat, loss on every reply (default); burst: one example per reply')
    p.add_argument('--stretch-chars', type=int, default=STRETCH_CHARS, help='cut a chat into stretches of about this many characters')
    p.add_argument('--warmup-chars', type=int, default=WARMUP_CHARS, help='open a stretch with the last N characters of the chat, whatever their age; '
                   f'0: the last {CONTEXT_MESSAGES} messages from the last {CONTEXT_DAYS} days')
    p.add_argument('--cut-at-gap-hours', type=float, help='when a stretch must close, cut it at the most recent pause this long '
                   f'in its last quarter, then a shorter one; 0: cut where the cap falls (default {GAP_HOURS}; 0 for mail)')
    p.add_argument('--episode-days', type=float, help='a silence this long always starts a new stretch')
    p.add_argument('--context', help='what you knew outside the chat, as ~ lines in the world\'s turns: a comma list of '
                   + ', '.join(CONTEXT_CHANNELS) + ' (elsewhere: your lines in other chats and sent mail; day: calls, calendar, photos, '
                   'photos with a place, payments, mail in threads you wrote in; search: web and YouTube searches; people: a card per participant)')
    p.add_argument('--self-card', help='a text file about you, one fact a line, shown as ~ you: lines when --context includes people')
    p.add_argument('--context-budget-chars', type=int, default=CONTEXT_STRETCH_CHARS, help='characters of ~ lines a stretch may show before the budget is spent')
    p.add_argument('--after-budget', choices=('fresh', 'none'), default='fresh', help="after the budget: 'fresh' shows only the last 15 minutes' lines, 'none' shows nothing "
                   '(use with a model whose context is tight: the longest example is then about --stretch-chars + the budget + the warm-up)')
    p.add_argument('--select', choices=('relevant', 'recent'), default='relevant',
                   help=f'which ~ lines a turn from the world shows. relevant (default): from the last {SELECT_HOURS} h, everything from the last '
                        f'{SELECT_RECENT_MIN} min, then items of {SELECT_MIN_WORDS}+ words ranked by rare words shared with the chat, names of its '
                        f'people, and recency, {SELECT_LINES} at most; recent: the newest few of each kind since your previous reply (the v4 rule)')
    build(p.parse_args())


if __name__ == '__main__':
    main()
