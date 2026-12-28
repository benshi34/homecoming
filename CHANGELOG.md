# What's new in Homecoming

Each version, newest first. The first time Homecoming opens after an update, it shows what's new since the version you had, from the copy of this file inside the app. Once a day, Homecoming reads this file on GitHub to see whether there's a newer version.

To update: **Update**, when Homecoming says there's a new version. Or in Terminal:

```bash
cd ~/Developer/homecoming/desktop
npm run update
```

## 0.6.0

- **Home:** Homecoming opens on a few things from Explore, different ones each day: a trip, the people of a year, a day like today years ago. There's also a question to ask and a few things to try, and it suggests what to add next.
- **A busy day stays short:** On This Day shows three commits, notes or events of a kind, and the rest a click away.
- **Query a Past You:** text a model of you from any year. It knows only what had happened by then. Or pick two yous, and AI writes both sides of their chat.
- **Explore, redrawn:** every page has more of your own pictures in it, from your year in photos to your trips as postcards. Photos and videos open large, and people show their picture.
- **Core Memories,** new in Explore: the photos and conversations that stand out, as glowing orbs colored by feeling.
- **Share a picture** from Core Memories, Your People, Your Year, Listening, Places and Trips, Journeys, and Moving and Sleep: a memory in its orb, your top artist on a record sleeve, a trip as a postcard, your countries as passport stamps. Each page has styles of its own to pick from, and the picture stays on your Mac until you send it.
- **Sources, in one place:** what you've collected, what's in progress and what you can add. **Add** puts a source in your queue, where each one shows its next step. What you bring home earns medals.
- **Achievements announce themselves.** Each one you unlock pops up with a name and a few words about what you did. There are 47. Your medals in Sources open them again.
- **Your Sources come to life:** each card is drawn as the thing it holds, from a stretch of chat or a phone call to a day in your calendar, a record or an envelope.
- **Your assistant and your model,** each picked on its own in AI Settings. Your model is the one that replies as you, and you can train your own on your messages, with a Tinker account.
- **Claude Code uses Opus 5.6** unless you pick another model.
- **Documents kept only in the cloud** can be read too: turn it on in General.
- **General is simpler:** five groups instead of ten, and a row explains itself only when something needs you.
- **Offline when it looked for updates?** Homecoming looks again within the hour, not the next day.
- **One permission:** drag Homecoming into System Settings' Full Disk Access list and it carries on by itself. macOS no longer asks about each folder and app on its own first.
- **If Full Disk Access goes off,** your browsing history is still read. Only Safari's has to wait for it.
- **A downloaded Homecoming updates itself:** if you installed it from the .dmg, **Update** downloads the new version from GitHub, puts it in place of yours, and opens it. macOS checks that it's signed by the same developer first. Nothing is downloaded until you click it.
- **Pin what you look at most:** in Explore, a tile's pin (in its corner when the pointer is over it, or at the top of its page) moves it to a Pinned section at the top. Unpin it and it goes back where it was.
- **Names for your messages:** the Setup Assistant asks for your iPhone, or just its contacts, sent over with AirDrop in about a minute, one thing to tap at a time, so Ask and Query a Past You know who's who.
- **A tutorial,** once you're set up: what each part of Homecoming is for, then finding Google (or Instagram or Facebook) in Sources, adding it and asking for your data, one press at a time. Ask, Query a Past You and Explore open when it's done. **Help → Tutorial** goes through it again.
- **Steps beside your browser:** for Google, Instagram and Facebook, a small panel shows one thing to click at a time. Google's are pieces of its real page.
- **Google, every month:** it's set to make a fresh export each month for a year, and Homecoming tells you when each one is ready.
- **How many sources you have** is a bar at the top of Collected, with stops at 50, 100 and 200.
- **Setting up is quicker:** the Setup Assistant takes one thing at a time, each page moving into the next, picks up where you left off, and ends with this Mac in your library, which is enough to start exploring and asking questions. The last page shows each source as it comes in and about how long is left, then opens Homecoming by itself. Mail is read last, so you don't wait for it. Add more accounts whenever you like, in Sources.
- **Apple Health's own export:** no iPhone backup needed. In Health on your iPhone, choose Export All Health Data, then add the file: your steps, sleep, workouts and readings by the hour.
- **More downloads are read right:** chats exported again, renamed groups, two accounts on one service, older formats and other languages, from WhatsApp, Instagram, Facebook, X, LinkedIn, Slack, Discord, Telegram, TikTok and Google. A newer download updates what an older one had, and nothing is counted twice.
- **More apps are read:** workouts from Strong and Strava, WHOOP and Google Fit, chess games from Chess.com and Lichess, Kindle highlights, podcast subscriptions, budgets from Mint and YNAB, Google Play and old Hangouts chats, and exports that come as spreadsheets.
- **A download that didn't work says why:** it's damaged, it's one part of several, it's web pages when JSON was needed, or it's a kind Homecoming can't read yet.
- **Not your iPhone?** What was read from the wrong backup comes out in one click, and what this Mac has of its own stays.
- **Homecoming offers to move to Applications** when it's opened from the .dmg or Downloads, since that's where it can update itself. A file you add from any other folder stays where it is.
- **Steadier:** a crashed page reloads, a full disk loses nothing, and an update that's interrupted leaves the version you had. Quitting works even while macOS is asking about one of your folders. **Help → Report a Problem…** opens a form on GitHub to fill in, and **Help → Acknowledgements** lists whose work Homecoming is built on.
- **Tumblr:** your blog's backup is read as posts, each with its time, tags, pictures and what it reblogged. Add Tumblr as a service, and drop in the export.
- **Comments and tracked changes** inside Word, Excel, PowerPoint and LibreOffice files are read with the document, so you can search for what was said about it. Your documents are read again once for this.
- **More in Your setup:** virtual machines from Lima, OrbStack, VirtualBox, VMware Fusion, tart and multipass, and Docker's containers and images, from a Docker on this Mac only.
- **An empty LinkedIn connections file** no longer leaves two stray records.
- **Your devices:** this Mac, the iPhones you've backed up to it, and your phone lines, each with its number, carrier and label. The phone's and the SIM's own ID numbers are never kept, and the ones an earlier iPhone read kept are taken out.
- **Leave coding folders out:** list folders in `ai_coding.json`, and the Claude Code and Codex sessions from them stay out of your library ([how](PRIVACY.md#leave-coding-folders-out)).
- **Long coding histories** are read in less time and memory, and a few messages that were missed before come in.
- **When your disk is nearly full,** the search index stays as it was instead of failing halfway, and Setup Checks says how much room it needs. Reading an iPhone backup asks for room by the backup's size, so a small one needs less than the 15 GB it did, and a large one more.
- **Run from source,** Homecoming finds whichever Python 3.14 you have, and Setup Checks says when yours is too old.
- **An export file nested too deeply to be real** is passed over, not kept as a blank record.
- **Thank you, @nathanjzhao,** who wrote all of these, from Tumblr down.
- **WhatsApp for Mac:** ordinary messages are no longer mistaken for changes to a group.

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
