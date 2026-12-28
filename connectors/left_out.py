"""What the corpus build left out, in plain words: for each source, what was left out entirely and what was kept but
cut short, how many and how much for each reason, a few examples of each (names only, never what they say), and
what was kept, so the proportions show.

    python3 connectors/left_out.py                      # every source
    python3 connectors/left_out.py documents mail       # just these (part of a name is enough)
    python3 connectors/left_out.py --examples 10        # more examples of each reason (default 3)
    python3 connectors/left_out.py documents --list text_cut   # every item left out for one reason
    python3 connectors/left_out.py --codes              # every reason there is, with its code
    python3 connectors/left_out.py --json               # the same numbers, for a program
    python3 connectors/left_out.py --corpus <folder>    # a corpus somewhere else (default: CORPUS_DIR, or corpus/)

It reads corpus/left_out/<source>.jsonl, which each collector writes as it runs (common.py's LeftOut: every skip, cap
and cut goes through Writer.left_out), and corpus.db's own note of what the search index left out. It reads nothing
else and changes nothing. A source collected before this existed has no file yet: it's listed, and filled in the next
time that source is collected."""

import argparse
import heapq
import json
import os
import sqlite3
import sys
from collections import Counter
from pathlib import Path

import common

SIZES = ("bytes", "chars", "pages", "rows", "files")

# Every reason code the collectors use, in plain words: (what was left out, what one of them is called).
# A code that isn't here is shown as its own words (text_cut -> "Text cut"); test_left_out.py keeps this complete.
REASONS = {
    # ---- any source
    "text_cut": ("Text longer than this source keeps: the end was cut off", "item"),
    "list_cut": ("A long list (of people, attachments, labels) kept only up to its limit", "list"),
    "could_not_be_read": ("Could not be opened or read", "item"),
    "same_as_another": ("The same thing was already there (a second copy)", "copy"),
    "empty_file": ("Empty files", "file"),
    "row_without_time": ("Rows with no date or time", "row"),
    "not_yours": ("Other people's, not yours", "item"),
    "file_too_big": ("Files too big to read", "file"),
    "not_a_document_type": ("Files of a kind that isn't read as a document (pictures, code, archives, apps' own files)", "file"),
    # ---- documents
    "documents:text_cut": ("Documents with more than 200,000 characters of text: the rest was cut off", "document"),
    "documents:file_too_big": ("Files over 60 MB: not read at all", "file"),
    "pdf_pages_not_read": ("PDFs read only part of the way: later pages were never read", "PDF"),
    "spreadsheet_sheets_not_read": ("Spreadsheets with enough text already: later sheets were not opened", "sheet"),
    "spreadsheet_rows_not_read": ("Spreadsheet sheets read only part of the way (how many rows were missed isn't known)", "sheet"),
    "spreadsheet_strings_cut": ("Very large spreadsheets: only the first 100,000 pieces of text are looked up", "spreadsheet"),
    "vault_on_another_disk": ("Obsidian vaults on another disk", "vault"),
    "folder_only_in_the_cloud": ("Folders that are only in the cloud, not on this Mac (what's in them isn't known)", "folder"),
    "unzipped_export_folder": ("Folders that are an unzipped export from a service (read as an export instead)", "folder"),
    "skipped_folder_name": ("Folders skipped because of their name (code dependencies, build output, backups…)", "folder"),
    "hidden_folder": ("Hidden folders (names starting with a dot)", "folder"),
    "app_or_library_folder": ("Apps, photo libraries and code projects that look like folders", "folder"),
    "saved_web_page_parts": ("The pictures and scripts saved beside a saved web page", "folder"),
    "the_corpus_itself": ("The corpus's own folder", "folder"),
    "other_peoples_shared_folder": ("Shared drives and other people's shared libraries in a cloud drive", "folder"),
    "library_folder_in_vault": ("The Mac's Library folder, inside a vault set at the home folder", "folder"),
    "javascript_package_folder": ("JavaScript packages (a folder with package.json): its files and folders", "folder"),
    "only_in_the_cloud_name_kept": ("Files only in the cloud, not on this Mac: only the name is kept", "file"),
    "many_alike_in_one_folder": ("Plain text, tables or web pages in a folder with more than 5 of the same kind (taken to be a dataset)", "file"),
    "plain_text_or_table_too_big": ("Plain text or tables over 1 MB, web pages over 5 MB", "file"),
    "readme_or_license_file": ("README, LICENSE, CHANGELOG and the like, outside Documents", "file"),
    "cloud_download_budget_used_up": ("Cloud files waiting for a later run: this run's download limit was used up", "file"),
    "cloud_download_failed": ("Cloud files that did not come down in time", "file"),
    "could_not_be_read_name_kept": ("Files that could not be read (locked, damaged): only the name is kept", "file"),
    "comments_could_not_be_read": ("Comments and tracked changes in an Office file that could not be read (damaged): the document itself is kept", "file"),
    "passwords_or_codes_name_kept": ("Tables of passwords or one-time codes: only the name is kept, on purpose", "file"),
    "no_text_found_name_kept": ("Files with no text found in them (a scan, pictures only): only the name is kept", "file"),
    # ---- chats (Messages, WhatsApp, Signal)
    "unsent_words_not_kept": ("Unsent messages: what they said before being unsent is not kept", "message"),
    "attachment_named_not_read": ("Attachments (pictures, videos, files): named in the record, but the file itself is not read", "attachment"),
    "chat_event_without_words": ("Chat events no text could be made for", "event"),
    "other_peoples_status_updates": ("Other people's status updates", "row"),
    "attachment_without_a_message": ("Attachment rows that no message points at", "row"),
    "not_a_message": ("Rows that aren't messages (key changes, profile and group changes, stories)", "row"),
    "attachment_row_not_kept": ("Link previews, quote thumbnails, stickers and the like", "row"),
    "earlier_versions_not_kept": ("Edited messages: what they said before the edit is not kept", "message"),
    # ---- notes (Apple Notes, Notion)
    "not_downloaded_from_icloud": ("Notes this Mac never downloaded from iCloud", "note"),
    "locked_note_body_not_read": ("Locked notes: the title is kept, the body is never read", "note"),
    "attachment_without_a_note": ("Attachment rows that belong to no note", "row"),
    "deleted_in_notion": ("Pages and parts of pages deleted in Notion but still on this Mac", "block"),
    "not_in_this_devices_cache": ("Parts of a page this Mac never opened, so they aren't here to read", "block"),
    "not_part_of_a_page_here": ("Notion blocks whose page isn't on this Mac", "block"),
    "block_without_words": ("Notion blocks with no text (pictures, files, dividers, embeds)", "block"),
    "database_fields_not_kept": ("Notion database pages: only the title and body are kept, not the other fields (dates, tags, people)", "page"),
    "empty_page": ("Pages with no title and no body", "page"),
    # ---- photos, recordings, podcasts, books, Zotero
    "hidden_photo": ("Hidden photos and videos", "photo"),
    "in_the_trash": ("In the trash (Recently Deleted)", "item"),
    "label_kind_not_kept": ("Kinds of photo search labels that aren't written (dates, seasons and others)", "label"),
    "no_picture_on_this_mac": ("Photos with no picture on this Mac: described, but nothing to look at", "photo"),
    "memory_without_title": ("Photo Memories with no title", "memory"),
    "memory_you_turned_down": ("Photo Memories you rejected", "memory"),
    "month_or_year_summary": ("Photos' own month and year summaries", "summary"),
    "titled_day_without_title": ("Days in Photos with no title", "day"),
    "recording_not_transcribed": ("Recordings kept by title, date and length only: what was said isn't in the corpus", "recording"),
    "show_not_followed": ("Podcast shows you don't follow", "show"),
    "episode_never_played": ("Podcast episodes never played", "episode"),
    "older_copy_not_read": ("Older copies of a database, when there are several: only the newest is read", "file"),
    "row_without_id": ("Rows with no id", "row"),
    "bookmark_without_words": ("Bookmarks and reading places (no text)", "bookmark"),
    "not_your_library_or_a_group": ("Zotero items in a library that is neither yours nor a group's (feeds)", "item"),
    "attachment_file_not_read": ("Zotero's PDFs and saved pages: the files aren't read (their highlights are)", "file"),
    "item_field_not_kept": ("Zotero item fields that aren't written (pages, volume, ISBN and others)", "field"),
    # ---- the iPhone backup and what's read from it
    "device_or_sim_number": ("The phone's and the SIM's own ID numbers (serial number, IMEI, ICCID…): left out on purpose", "number"),
    "phone_line_without_details": ("Phone lines with no number, label or carrier", "line"),
    "part_of_the_phone_not_read": ("A part of the iPhone that failed to read this time: what was read before stays", "part"),
    "source_not_read_again": ("A source that failed when everything was read again: what it had before stays", "source"),
    "another_backup_not_read": ("Other iPhone backups (older, another device's, unfinished): only the newest finished one is read", "backup"),
    "backup_not_encrypted": ("The backup isn't encrypted, so it has no Health, call history, Safari history or Wi-Fi networks", "backup"),
    "copy_of_another_device_removed": ("An earlier copy from a different device, removed before copying this one", "copy"),
    "saved_passwords_never_copied": ("Saved passwords (the keychain): never copied, on purpose", "file"),
    "saved_login_never_copied": ("Apps' saved sign-ins and cookies: never copied, on purpose", "file"),
    "photo_copies_not_copied": ("Thumbnails and other copies of photos the phone can make again", "file"),
    "unsafe_path": ("Files whose name points outside the folder they belong in", "file"),
    "no_longer_in_the_backup": ("Files removed from the copy because the backup no longer has them", "file"),
    "ileapp_module_never_run": ("Phone readers never run, on purpose (Photos analysis, keychain, SIM identifiers, app cookies)", "reader"),
    "covered_by_our_own_parser": ("Phone data read by another collector instead (messages, calls, Health, contacts)", "kind of data"),
    "private_or_security": ("Phone data left out for privacy or security (tokens, identifiers)", "kind of data"),
    "nothing_about_the_person": ("Phone data with nothing about the person (app settings)", "kind of data"),
    "artifact_not_imported": ("Phone data not brought in", "kind of data"),
    "domain_not_shown_to_ileapp": ("Parts of the backup the phone reader has no place for: their files are never looked at", "part"),
    "file_not_shown_to_ileapp": ("Files that couldn't be shown to the phone reader", "file"),
    "secret_field_not_kept": ("Columns that look like tokens, passwords or cookies: the value is dropped, on purpose", "value"),
    "binary_value_not_kept": ("Values that aren't text: only their size is kept", "value"),
    "secret_inside_value_removed": ("A secret-looking value inside a longer value, blanked out on purpose", "value"),
    "attached_file_not_in_the_copy": ("A picture or file a row points to that isn't in the copy of the phone", "file"),
    "time_not_kept": ("A date before 2000 or not a date: the record is kept without it", "record"),
    "compressed_body_not_read": ("Messages packed in a way that can't be unpacked here: kept without their words", "message"),
    "deleted_in_health": ("Samples the Health app marks as deleted", "sample"),
    "sample_without_value": ("Health samples with no value", "sample"),
    "impossible_reading": ("Health readings that can't be real (a glitch)", "sample"),
    "type_not_in_the_summaries": ("Health sample types the daily summaries don't cover (they are kept in health_samples)", "sample"),
    "another_devices_count_of_the_same_day": ("A day's total from another device: the device that counted most is used", "total"),
    "unit_not_understood": ("Health readings in a unit that isn't known here: kept as they are, but not in their day's figures", "reading"),
    "readings_kept_as_an_hours_figures": ("Health readings in an export: an app's readings in one hour are one record (their total, or average, lowest and highest)", "group"),
    "health_group_not_kept": ("Health readings that belong together (a blood pressure, a meal): each is kept on its own, not that they belong together", "group"),
    "health_entry_not_read": ("Parts of a Health export that aren't read (hearing tests, prescriptions, records from a doctor)", "entry"),
    "card_with_no_name_or_details": ("Contact cards with no name and no phone, email or other detail", "card"),
    "not_a_contact_card": ("Address-book rows that aren't a card (groups and the like)", "row"),
    "contact_detail_kind_not_read": ("Contact details of a kind that isn't read", "detail"),
    "not_a_live_record": ("Deleted entries in the phone's activity logs", "entry"),
    # ---- browsers
    "frame_inside_a_page": ("Visits that were a frame inside a page, not a page you went to", "visit"),
    "download_not_a_visit": ("History entries that were a download, not a visit", "entry"),
    "redirect_to_another_page": ("Visits that only passed you on to another page (that page is kept)", "visit"),
    "old_history_left_behind": ("An old history file a browser left behind, not read again", "file"),
    "download_without_a_file": ("Downloads with no file name", "download"),
    "tag_entry_not_a_bookmark": ("Tags on a page, which aren't bookmarks", "entry"),
    "tab_no_longer_open": ("Tabs that were open on another device at an earlier run and aren't now", "tab"),
    "browser_turned_off": ("Browsers turned off in Your Setup", "profile"),
    # ---- app use
    "entry_without_app_or_time": ("Screen-time entries that don't say which app or when", "entry"),
    "in_focus_under_two_seconds": ("An app in front for less than two seconds", "moment"),
    "system_screen_not_an_app": ("The lock screen, Dock, password prompts and the like", "moment"),
    "session_cut_to_three_hours": ("Sessions longer than three hours, kept as three hours", "session"),
    "not_playing": ("Now Playing entries that aren't a track starting", "entry"),
    "playing_without_a_title": ("Now Playing entries with no title", "entry"),
    # ---- AI coding tools, editors, the terminal
    "line_not_whole": ("Transcript lines that are cut off", "line"),
    "line_not_a_record": ("Transcript lines that aren't a record", "line"),
    "in_a_folder_you_left_out": ("Coding sessions in a folder you chose to leave out (ai_coding.json)", "session"),
    "the_apps_own_agent_session": ("This app's own agent sessions, not yours", "session"),
    "written_by_the_tool_not_you": ("\"User\" messages the tool wrote itself (command output, reminders, interruptions)", "message"),
    "subagent_conversation": ("Side conversations between the assistant and its helpers", "message"),
    "message_without_an_id": ("Messages with no id", "message"),
    "message_without_words": ("Messages with no text", "message"),
    "thinking_not_kept": ("The assistant's thinking: not kept", "piece"),
    "tool_call_not_kept": ("The assistant's tool calls: not kept", "call"),
    "tool_output_not_kept": ("What tools gave back: not kept", "output"),
    "image_not_kept": ("Images in a conversation: not kept", "image"),
    "part_not_kept": ("Other parts of a message that aren't text: not kept", "part"),
    "not_a_file_history": ("Editor history files that aren't a file's history", "file"),
    "saved_copy_not_kept": ("An editor's saved copies of a file: only that it was saved, and when, is kept", "version"),
    "secret_replaced": ("Kept with a password or key replaced by [redacted], on purpose", "item"),
    # ---- your setup
    "generated_file_gone": ("A program-written settings file that is gone: its last record is dropped", "file"),
    "folder_not_a_file": ("A folder where a settings file was looked for", "folder"),
    "took_too_long": ("Took too long, so it was stopped", "item"),
    "setting_not_on_the_list": ("Mac settings outside the fixed list that is read", "setting"),
    "app_bookkeeping_not_a_choice": ("App preferences that are bookkeeping, not choices (window positions, counts, dates)", "setting"),
    "data_not_text": ("Settings that are raw data, not text", "setting"),
    "setting_too_long": ("One setting longer than 400 characters", "setting"),
    "nested_too_deep": ("Settings nested more than three levels deep, shown as {…}", "setting"),
    "link_to_a_program_elsewhere": ("Links to programs kept elsewhere", "link"),
    "not_a_program": ("Files among your programs that can't be run", "file"),
    "not_a_machine": ("A network's own relay, not one of your machines", "row"),
    "ssh_setting_not_kept": ("ssh settings other than a host's name, address, user and jump host", "line"),
    "command_not_kept": ("A command in a settings file, kept only as \"a command\"", "command"),
    "ssh_settings_for_every_host": ("ssh settings that apply to every host", "line"),
    "include_too_deep": ("A settings file that includes others more than three deep", "file"),
    "device_without_a_name": ("Devices with no name", "device"),
    "phone_not_ready": ("Phones plugged in but not unlocked or allowed", "phone"),
    "built_in_usb_part": ("The Mac's own USB ports and hubs", "part"),
    # ---- calendar, reminders, maps, git
    "older_calendar_store_not_read": ("The calendar store of macOS 13 and earlier, which isn't read", "store"),
    "not_an_event": ("Rows in the calendar that aren't events", "row"),
    "subscribed_calendar": ("Events in calendars you subscribe to (holidays, schedules)", "event"),
    "reminders_scheduled_item": ("Reminders' own entries in the calendar (kept as reminders)", "event"),
    "birthdays_calendar": ("The Birthdays calendar (kept with contacts)", "event"),
    "deleted_reminder": ("Reminders you deleted that are still in the store", "reminder"),
    "reminder_without_words": ("Reminders with no title or notes", "reminder"),
    "empty_favorite_slot": ("Favorite places never filled in", "slot"),
    "no_git_to_read_with": ("No git on this Mac, so no repository was read", "run"),
    "history_only_in_the_cloud": ("Repositories whose history is only in iCloud", "repository"),
    "folder_too_deep": ("Folders more than four levels down, not searched for repositories", "folder"),
    # ---- mail
    "quoted_earlier_mail_cut": ("Replies: the earlier mail quoted underneath is not kept with the reply", "mail"),
    "attachment_contents_not_kept": ("Mail attachments: kept by name only, what's in them is not read", "mail"),
    "bounced_mail_copy_not_kept": ("Bounce notices: their copy of the mail that bounced is not kept", "mail"),
    "more_forwarded_mails_not_kept": ("Several mails forwarded inside one mail: only the first is kept", "mail"),
    "mbox_lines_before_first_message": ("Lines in a mailbox file before its first mail", "file"),
    "older_mail_folder_not_read": ("An older Mail folder beside the newest one: not read", "folder"),
    # ---- exports read by a mapping
    "row_not_picked_by_mapping": ("Rows in an export file that no rule wanted", "file"),
    "csv_lines_outside_the_tables_read": ("Lines in a table file outside the tables that were read", "file"),
    "same_id_as_another_item": ("A different item with the same id as one already kept", "item"),
    "only_the_mapped_list_kept": ("Files read for one list only: the rest of the file is read by nothing (how much isn't known)", "file"),
    "field_left_out_by_mapping": ("Fields left out on purpose (IP addresses, device ids)", "value"),
    "nested_value_not_kept": ("Fields holding a nested list or group that nothing reads", "value"),
    "time_not_understood": ("A date that couldn't be understood: the record is kept without it", "record"),
    "cells_past_the_header": ("Table rows with more cells than the header has columns: the extra cells are dropped", "row"),
    "xml_attributes_not_read": ("XML files: attributes aren't read, only elements and their text", "file"),
    "account_number_last_four_digits_kept": ("Bank account numbers: only the last four digits are kept, on purpose", "value"),
    # ---- the timeline (corpus/stream): these records are still in corpus.db, only not in the timeline
    "device_bookkeeping": ("Device bookkeeping (raw Health samples, Wi-Fi joins, app state): not a timeline event", "record"),
    "summary_or_state_not_an_event": ("Day totals, Photos memories, open tabs: not a timeline event", "record"),
    "shown_or_decided_by_a_service": ("Ads and what services decided about you: not a timeline event", "record"),
    "spam": ("Spam", "record"),
    "deleted": ("Deleted items", "record"),
    "earlier_version": ("Earlier versions of something edited later", "record"),
    "export_bookkeeping_file": ("Services' own bookkeeping files in an export", "record"),
    "app_glance_under_two_minutes": ("App use of under two minutes at a time", "glance"),
    "time_could_not_be_read": ("Records whose time can't be read as a date", "record"),
    "placeholder_or_impossible_date": ("Dates before 1900, after 2100, or a clock's first second", "record"),
    "dated_after_this_month": ("Records dated later than the month being built", "record"),
    # ---- exports (corpus/imports)
    "system_file": ("Files a Mac adds to a zip that aren't anyone's data", "file"),
    "hidden_file": ("Hidden files (names starting with a dot)", "file"),
    "link_not_followed": ("Links to somewhere else: never followed", "link"),
    "name_points_outside_the_export": ("Files whose name points outside the export they came in", "file"),
    "still_downloading": ("Downloads a browser was still writing", "file"),
    "locked_with_a_password": ("Locked with a password", "file"),
    "packed_in_a_way_that_cant_be_read": ("Packed in a way that can't be unpacked here", "file"),
    "looks_like_a_zip_bomb": ("Archives that unpack to many times their size", "file"),
    "zip_inside_too_many_zips": ("Zips more than three zips deep", "file"),
    "no_room_to_unpack": ("Archives that need more free disk space than there is", "file"),
    "could_not_be_opened": ("Archives that can't be opened (a download cut short)", "file"),
    "could_not_be_copied": ("Attachments damaged in their zip: the message is kept without them", "file"),
    "app_or_viewer_file": ("The viewer that comes with an export (icons, styles, indexes), not data", "file"),
    "login_or_security_details": ("Logins, sessions, IP addresses, devices and tokens: left out on purpose", "item"),
    "no_reader_for_this_kind_of_file": ("Export files of a kind nothing reads", "file"),
    "photos_file_not_about_a_photo": ("Google Photos files that aren't about a photo (album details, print orders)", "file"),
    "describes_its_own_columns": ("Lists that only describe a file's columns", "list"),
    "device_or_ad_ids": ("Lists of advertising ids or IP addresses: left out on purpose", "list"),
    "point_that_cant_be_read": ("GPS points with no readable time or position", "point"),
    "point_at_nowhere": ("GPS points at 0,0 or off the map", "point"),
    "turn_not_shown_in_the_chat": ("AI chat turns the chat itself doesn't show (the model's thinking, system turns, tool output)", "turn"),
    "turn_without_words": ("AI chat turns with no text", "turn"),
    "thinking_or_tool_result_not_kept": ("The assistant's thinking and what tools gave back, inside a kept message", "piece"),
    "row_with_nothing_in_it": ("Rows with no text, name or title", "row"),
    "contact_without_a_name": ("Contacts with no name", "contact"),
    "place_without_a_name": ("Saved places with no name, address or link", "place"),
    "bookmark_without_a_link": ("Bookmarks with no address", "bookmark"),
    "event_alarm_not_kept": ("Calendar events' alarms: not kept", "alarm"),
    "raw_location_points_not_kept": ("Raw GPS points: only visits, trips and a route's first 200 points are kept", "group"),
    "detail_not_kept": ("Extra fields of an item that aren't kept", "item"),
    "chat_event_not_a_message": ("Chat events that aren't messages (joins, leaves)", "event"),
    "played_under_ten_seconds": ("Songs played for under ten seconds", "play"),
    "joined_or_left_not_kept": ("\"Joined\" and \"left the channel\" lines", "line"),
    "link_preview_not_kept": ("Link previews attached to a message", "preview"),
    "reading_without_a_value": ("Readings with no number", "reading"),
    "billing_and_device_details_not_kept": ("Play Store records: the phone, the card, addresses and order numbers aren't kept, on purpose", "group"),
    "episode_never_played": ("Podcast episodes the app had listed that you never played", "episode"),
    "clipping_limit_reached": ("Kindle highlights the book's publisher doesn't let be copied: no text", "highlight"),
    "readings_kept_as_a_days_figures": ("Readings kept only as each day's total or low, average and high", "group"),
    "login_or_device_field_not_kept": ("Login, IP address or ad-id fields removed from a kept record, on purpose", "field"),
}

UNITS = {"bytes": None, "chars": "characters", "pages": "pages", "rows": "rows", "files": "files"}


def size(n):
    for unit, step in (("GB", 2**30), ("MB", 2**20), ("KB", 2**10)):
        if n >= step:
            return f"{n / step:.1f} {unit}"
    return f"{n} bytes"


def amount(key, n):
    return size(n) if key == "bytes" else f"{n:,} {UNITS[key]}"


def plural(n, word):
    return f"{n:,} {word}" if n == 1 else f"{n:,} {word}s"


def words(reason, source=None):
    """(what it means, what one is called) for a reason code; a source can say its own ("documents:text_cut")."""
    return REASONS.get(f"{source}:{reason}") or REASONS.get(reason) or (reason.replace("_", " ").capitalize(), "item")


def short(what):
    """A path with the home folder as ~."""
    home = str(Path.home())
    return "~" + what[len(home):] if what.startswith(home + os.sep) else what


class Group:
    """Everything one source left out for one reason."""

    def __init__(self, reason, cut):
        self.reason, self.cut, self.n = reason, cut, 0
        self.lost = Counter()
        self.details = Counter()
        self.top = []  # the few that lost the most, as examples
        self.seq = 0

    def add(self, e, examples):
        n = e.get("n", 1)
        self.n += n
        for k in SIZES:
            if e.get(k):
                self.lost[k] += e[k]
        if e.get("detail"):
            self.details[e["detail"]] += n
        self.seq += 1
        weight = max((e.get(k, 0) for k in SIZES), default=0)
        item = (weight, -self.seq, e)  # the biggest first; among equals, the first met
        if len(self.top) < examples:
            heapq.heappush(self.top, item)
        elif examples and item > self.top[0]:
            heapq.heapreplace(self.top, item)

    def examples(self):
        return [e for _, _, e in sorted(self.top, reverse=True)]


def read(path, examples=3):
    """One source's file: its groups by (reason, cut), what was kept, and when it ran."""
    groups, kept, ran_at = {}, {}, None
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if not isinstance(e, dict):
                continue
            if "kept" in e:
                kept, ran_at = e.get("kept") or {}, e.get("ran_at")
            elif "reason" in e:
                key = (e["reason"], bool(e.get("cut")))
                groups.setdefault(key, Group(*key)).add(e, examples)
    return groups, kept, ran_at


def every(path, reason):
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if isinstance(e, dict) and e.get("reason") == reason:
                yield e


def example(e):
    lost = ", ".join(amount(k, e[k]) for k in SIZES if e.get(k))
    times = f" × {e['n']:,}" if e.get("n", 1) > 1 else ""
    return short(str(e.get("what"))) + times + (f" ({lost})" if lost else "")


def describe(g, kept, examples, source=None):
    """The lines for one reason."""
    meaning, one = words(g.reason, source)
    lost = ", ".join(amount(k, g.lost[k]) for k in SIZES if g.lost.get(k))
    line = f"    {meaning}\n        {plural(g.n, one)}" + (f" · {lost}" if lost else "")
    if g.cut and g.lost.get("chars") and kept.get("chars"):
        had = kept["chars"] + g.lost["chars"]
        line += f" ({100 * g.lost['chars'] / had:.1f}% of all the text this source had)"
    out = [line]
    if g.details:
        most = ", ".join(f"{d} {n:,}" for d, n in g.details.most_common(8))
        more = len(g.details) - 8
        out.append(f"        by kind: {most}" + (f", and {more:,} more" if more > 0 else ""))
    for e in g.examples()[:examples]:
        out.append(f"        e.g. {example(e)}")
    out.append(f"        (code: {g.reason})")
    return out


def index_note(corpus):
    """What building the search database left out, from its own note (built_from): Mail's copies of emails an export has."""
    db = corpus / "corpus.db"
    if not db.exists():
        return []
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        try:
            rows = con.execute("select source, rows, same from built_from where same > 0 order by source").fetchall()
        finally:
            con.close()
    except sqlite3.Error:
        return []
    return [(s, n, same) for s, n, same in rows]


def summary(corpus, only=(), examples=3):
    """Everything the report says, as data: {sources: {name: {...}}, not_recorded: [...], index: [...]}."""
    folder = corpus / "left_out"
    have = {p.stem: p for p in sorted(folder.glob("*.jsonl"))} if folder.is_dir() else {}
    collected = {p.stem for p in (corpus / "normalized").glob("*.jsonl")} if (corpus / "normalized").is_dir() else set()
    want = lambda s: not only or any(o in s for o in only)  # noqa: E731
    out = {"corpus": str(corpus), "sources": {}, "not_recorded": sorted(s for s in collected - set(have) if want(s)),
           "index": [{"source": s, "kept": n, "same_as_an_export": same} for s, n, same in index_note(corpus) if want(s)]}
    for s, p in have.items():
        if not want(s):
            continue
        groups, kept, ran_at = read(p, examples)
        out["sources"][s] = {
            "ran_at": ran_at, "kept": kept, "groups": groups,
            "left_out": sum(g.n for g in groups.values() if not g.cut),
            "cut_short": sum(g.n for g in groups.values() if g.cut),
            "chars_cut": sum(g.lost.get("chars", 0) for g in groups.values() if g.cut),
        }
    return out


def as_json(data):
    for name, s in data["sources"].items():
        s["reasons"] = [{"reason": g.reason, "meaning": words(g.reason, name)[0], "cut_short": g.cut, "count": g.n,
                         "lost": dict(g.lost), "by_kind": dict(g.details.most_common()),
                         "examples": [short(str(e.get("what"))) for e in g.examples()]}
                        for g in sorted(s.pop("groups").values(), key=lambda g: (g.cut, -g.n))]
    return json.dumps(data, indent=2, ensure_ascii=False)


def report(data, examples=3):
    lines = ["WHAT THE CORPUS BUILD LEFT OUT", f"Corpus: {short(data['corpus'])}", "",
             "Each source below says what it kept, what it left out entirely, and what it kept but cut short.",
             "Only names and counts are shown, never what anything says.", ""]
    sources = data["sources"]
    if sources:
        lines += ["AT A GLANCE", f"  {'source':24s} {'kept':>12s} {'left out':>12s} {'cut short':>12s}   text cut off"]
        for s, d in sources.items():
            kept_chars = (d["kept"] or {}).get("chars", 0)
            share = f"{d['chars_cut']:,} characters ({100 * d['chars_cut'] / (kept_chars + d['chars_cut']):.1f}%)" if d["chars_cut"] else "none"
            lines.append(f"  {s:24s} {(d['kept'] or {}).get('records', 0):>12,} {d['left_out']:>12,} {d['cut_short']:>12,}   {share}")
        lines += ["  (kept: records in the corpus. left out: files, rows or folders that never became a record.",
                  "   cut short: things kept only in part, or by name only.)", ""]
    for s, d in sources.items():
        kept = d["kept"] or {}
        lines += [f"{s.upper()}  (collected {str(d['ran_at'] or 'unknown')[:16].replace('T', ' ')} UTC)",
                  f"  Kept: {plural(kept.get('records', 0), 'record')}, {kept.get('chars', 0):,} characters of text."]
        groups = sorted(d["groups"].values(), key=lambda g: -g.n)
        if not groups:
            lines += ["  Nothing was left out or cut short.", ""]
            continue
        for title, cut in (("Left out entirely", False), ("Kept, but cut short or by name only", True)):
            mine = [g for g in groups if g.cut == cut]
            if mine:
                lines += ["", f"  {title}:"]
                for g in mine:
                    lines += describe(g, kept, examples, s)
        lines.append("")
    if data["index"]:
        lines += ["WHEN THE SEARCH DATABASE (corpus.db) WAS BUILT"]
        for i in data["index"]:
            lines.append(f"  {i['source']}: {plural(i['same_as_an_export'], 'email')} left out because an export already has the same "
                         f"email ({i['kept']:,} kept). They are still in this source's own file.")
        lines.append("")
    if data["not_recorded"]:
        lines += ["NO RECORD YET", "  These sources were collected before this report existed, so what they left out isn't known.",
                  "  Collect them again to fill it in:", "  " + ", ".join(data["not_recorded"]), ""]
    if not sources and not data["not_recorded"]:
        lines += ["Nothing has been collected here yet.", ""]
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description="What the corpus build left out, in plain words.")
    ap.add_argument("sources", nargs="*", help="only these sources (part of a name is enough)")
    ap.add_argument("--examples", type=int, default=3, help="how many examples of each reason (default 3)")
    ap.add_argument("--list", metavar="CODE", help="list every item left out for this reason code")
    ap.add_argument("--codes", action="store_true", help="every reason there is, with its code")
    ap.add_argument("--json", action="store_true", help="the numbers as JSON")
    ap.add_argument("--corpus", type=Path, default=common.CORPUS, help="the corpus folder (default: CORPUS_DIR, or corpus/)")
    a = ap.parse_args(argv)
    if a.codes:
        for code, (meaning, _) in REASONS.items():
            print(f"{code:34s} {meaning}")
        return
    if a.list:
        folder = a.corpus / "left_out"
        for p in sorted(folder.glob("*.jsonl")) if folder.is_dir() else []:
            if a.sources and not any(o in p.stem for o in a.sources):
                continue
            for e in every(p, a.list):
                print(f"{p.stem}\t{example(e)}" + (f"\t{e['detail']}" if e.get("detail") else ""))
        return
    data = summary(a.corpus, a.sources, a.examples)
    print(as_json(data) if a.json else report(data, a.examples))


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:  # piped into head
        sys.exit(0)
