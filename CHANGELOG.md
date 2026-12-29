# What's new in Homecoming

Each version, newest first. The first time Homecoming opens after an update, it shows what's new since the version you had, from the copy of this file inside the app. Once a day, Homecoming reads this file on GitHub to see whether there's a newer version.

To update: **Update**, when Homecoming says there's a new version. Or in Terminal:

```bash
cd ~/Developer/homecoming/desktop
npm run update
```

## 0.6.0

- **A Mac app you can download,** signed and checked by Apple. **Update** gets each new version and opens it.
- **A new start:** a shorter Setup Assistant, then a tutorial that has you press Homecoming's own buttons.
- **Home:** a few finds from your library, different ones each day.
- **Query a Past You:** text a model of you from any year. It knows only what had happened by then.
- **Your model:** pick the AI that replies as you, or train your own on your messages with a Tinker account.
- **Core Memories,** new in Explore: the photos and conversations that stand out, as glowing orbs. Every other page is redrawn with your own pictures.
- **Share a picture** from seven Explore pages. It stays on your Mac until you send it.
- **Sources, in one place:** what you've collected, what's in progress and what you can add. Bringing things home earns achievements.
- **Steps beside your browser** for Google, Instagram and Facebook. Google makes a new export every month.
- **Names for your messages:** send your contacts from your iPhone with AirDrop.
- **More is read:** Apple Health's own export, Strava, Strong, WHOOP, Google Fit, Chess.com, Lichess, Kindle highlights, podcasts, Mint and YNAB, and more formats and languages of what was read before.
- **Thank you, @nathanjzhao,** who wrote these: Tumblr, comments and tracked changes in documents, virtual machines and Docker, your devices and phone lines, leaving coding folders out ([how](PRIVACY.md#leave-coding-folders-out)), and fixes for long coding histories, nearly full disks and WhatsApp.

## 0.5.0

- **35 more services,** each read from its own download, with nothing new leaving your Mac: Amazon (orders, Kindle reading), Netflix, Uber, Lyft, DoorDash, Snapchat, Telegram, PayPal, Venmo, Cash App, Apple Card, Coinbase, Robinhood, Chase, Bank of America, Capital One, Tinder, Hinge, Evernote, Day One, Trello, Todoist, Apple Music, Bing searches, Fitbit, Garmin, Letterboxd, Goodreads, IMDb, Trakt, MyAnimeList, The StoryGraph, Instapaper, Raindrop.io and Pocket. Each one's export steps are on its page.
- **They're new, so tell us if one is off:** only Letterboxd and Goodreads have been checked against real exports so far. If something of yours looks wrong, say so on Homecoming's GitHub page and it'll be fixed.
- **Bank and card downloads:** the file any bank, card or Apple Card gives for Quicken or QuickBooks (QFX, QBO or OFX) is read too, and a transaction that's in two downloads is kept once.
- **Fitbit, a day at a time:** steps, distance, calories, floors, heart rate, sleep, blood oxygen, skin temperature and the rest, one record a day each. A workout's route is one record too: where it started and ended, how far, how long.
- **Downloads Homecoming doesn't know** can be sorted in more formats than before.

## 0.4.0

- **Signal on this Mac:** your chats and calls in Signal Desktop, both sides, and who said what in groups, with reactions, edits and replies. Signal keeps them locked, so macOS asks once to let Homecoming read them. Signal Desktop has only what reached it since it was linked to your phone.
- **Zotero:** the papers and pages you saved, your notes on them and your highlights in their PDFs, from the Zotero app on this Mac: your library and the groups it syncs.
- **X messages name people:** a direct message's sender, and a one-on-one conversation, are named for the person where your own posts mention or reply to them, not by an account number.
- **A retweet isn't something you made:** What You Made and On This Day count only your own posts on X.
- **More dates are right:** a download with dates written like 2024/01/13 now has them.
- **Each git commit once:** a second copy of a project no longer brings its commits in again.
- **Thank you, @nathanjzhao,** who wrote all of these.

## 0.3.0

- **Homecoming tells you when there's a new version:** it looks once a day, and says so once, in a notification and at the bottom of the sidebar, with what's new in it. Nothing about you is sent. Turn it off in General; Homecoming → Check for Updates… looks now.
- **Update brings it in:** Homecoming gets the new version, puts it in Applications, then quits and opens again. Nothing is installed until you click it. If something is in the way, it stops, says what to do, and leaves your Homecoming as it was.
- **What's new, once:** the first time Homecoming opens after an update, it shows what changed. It's in the menu bar too: Homecoming → What's New in Homecoming.
- **Which version you have** is in Homecoming → About Homecoming, and at the bottom of General.
- **Do It for Me works on several sites at once:** 3 unless you change it, each in its own tabs in your browser. AI Settings → Do It for Me → Sites at once sets it, from one at a time to 5 at once: more is faster, but uses more of your Claude usage at a time.
- **Ask shows more right in its answers:** a map of where you were, a day as Your Stream has it, a chart over the months, a person, an email, songs, a trip, your calendar, and what a service decided about you. Each opens what it shows.
- **Saved Ask answers stay right:** after your library is read again, an answer still opens the messages it pointed to, and shows its photos.

## 0.2.0

The first public release.

- **Request your data:** Homecoming finds the accounts you use, opens each one's download page with the steps, tracks each request, and tells you when your data is ready.
- **Bring it home:** downloads are picked up from Downloads and read into one library on your Mac. What's on your Mac (Messages, Mail, Photos, Notes, your browsers and more) and an encrypted iPhone backup are read right away.
- **Explore it:** your year, your people, your places and the rhythm of your days, made from your library.
- **Ask:** questions in plain words, with answers that point to the messages and photos they came from. It uses Claude Code or Codex, only when you turn AI on.
- **Do It for Me and Ask for Everything:** Claude requests your exports in your own browser, one after another, and downloads each when it's ready.
- **Your Setup** shows who you are and what's on your Mac that Homecoming uses, and lets you change any of it. **Export Your Library** saves it all in one .zip.
