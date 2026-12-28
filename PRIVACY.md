# Your data, and where it goes

Everything Homecoming collects stays on your Mac, in the `Homecoming` folder in your home folder, readable by your account only. If that folder would sync to iCloud, the app says so and offers to keep it on this Mac.

To tell you when an export is ready, Homecoming looks in Mail and your notifications on this Mac, and uses only the ones about your exports. Each has a switch in General.

## What can leave your Mac

You start or turn on all of these except the last. AI is off until you turn it on.

- **Asking a question, or a past you:** your question, your name, a list of your sources, and what's looked up in your library to answer go to the company whose model you picked (Anthropic or OpenAI), with passwords and keys blanked out, and photos as they are. The app first shows what that company keeps, and waits for your OK. With a model that runs on your Mac, nothing leaves it.
- **Color with AI, in Core Memories:** the words, places, people and photo labels in those moments go to the same company, but no photos.
- **Training your own model:** your conversations, other people's messages included, go to OpenAI, where Codex writes examples from them. The examples go to Thinking Machines (Tinker), which trains and keeps your model. Chats with it go there too, with what it looks up. You can leave years and people out. Deleting the model in the app deletes it from Tinker.
- **Do It for Me:** Claude works in your own browser, on each service's export page and in the inboxes you turn on. What's on those pages goes to Anthropic.
- **A download Homecoming doesn't know:** the AI you picked can work out how it's laid out from its file and field names. An example value from each field is added only if you tick that box. You see it all before it's sent.
- **Asking for your data:** each service's page opens in your browser, signed in as you. A few only take an email: you see it, and it goes from Mail when you click Send.
- **Reporting a problem:** Help → Report a Problem… opens a form on GitHub in your browser, with your Homecoming and macOS versions filled in. The rest is what you write there.
- **Looking for updates:** once a day, Homecoming reads its public list of versions on GitHub, which sees your internet address and nothing about you or your library. Turn it off in General (**Look for updates every day**). When you click Update, the new version is downloaded from GitHub.

There's no analytics, no account and no telemetry.

`connectors/mail_sync.py` can read mail straight from Gmail or Microsoft. It's a command-line tool you'd set up yourself. The app never runs it.

## What it changes on your Mac

Your messages, mail, photos and files are only read. Homecoming changes these:

- **Downloads you're expecting** move from Downloads into your library. Anything else there waits for your OK. A file you pick from another folder stays where it is, and your library keeps a copy.
- **Documents kept only in iCloud or a cloud drive** are downloaded, read and removed from this Mac again, only if you turn that on.
- **Two settings, only if you click Keep:** Claude Code stops deleting its transcripts after 30 days (`~/.claude/settings.json`), and Terminal keeps every command (`~/.zshrc`).

## Leave coding folders out

Claude Code and Codex sessions from folders you pick can stay out of your library. Save this as `ai_coding.json` in your `Homecoming` folder, with your own folders in it:

```json
{ "leave_out": ["~/dev/private-project", "~/dev/scratch-*"] }
```

Folders inside those are left out too. Then click **Read Now** in General. Sessions already in your library from those folders are taken out. Cursor and VS Code chats aren't covered.

## Removing Homecoming

1. If you trained your own model, delete it in AI Settings, so it's deleted from Tinker too.
2. Quit Homecoming, and drag it from Applications to the Trash.
3. Delete these folders:
   - `~/Homecoming`: your library, with every download it filed. If you chose Keep It on This Mac, delete `~/Homecoming.nosync` too.
   - `~/Library/Application Support/Homecoming`: settings, progress and conversations.
   - `~/Library/Application Support/q1_user_model`: the decrypted copy of your iPhone backup.
   - `~/Library/Caches/Homecoming`: copies of Mail's index and your notifications.
   - `~/Library/Caches/org.homecoming.desktop.ShipIt` and `~/Library/HTTPStorages/org.homecoming.desktop`, if they're there: what Update downloaded.
   - `~/Library/Preferences/org.homecoming.desktop.plist`: window settings.
   - `~/Developer/homecoming`: the code, if you built it yourself.
4. If you used Do It for Me, delete the folders in `~/.claude/projects` with `homecoming-agent` in their names.
5. If you clicked Keep, remove the lines under `# Added by Homecoming` in `~/.zshrc`, and `cleanupPeriodDays` in `~/.claude/settings.json`. If `~/.claude/cleanupPeriodDays-before-homecoming` is there, you had a number of your own: put it back instead, and delete that file.
6. In Keychain Access, delete **Homecoming Safe Storage**, which locks the keys you gave the app.
7. Turn Homecoming off in System Settings → Privacy & Security → Full Disk Access.
