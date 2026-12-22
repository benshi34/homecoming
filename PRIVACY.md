# Your data, and where it goes

Everything Homecoming collects stays on your Mac, in the `Homecoming` folder in your home folder, readable by your account only. If that folder would sync to iCloud, the app says so and offers to keep it on this Mac.

## What can leave your Mac

You start or turn on all of these except the last. AI is off until you turn it on.

- **Asking a question:** what's looked up in your library to answer goes to the company whose model you picked (Anthropic or OpenAI), with passwords and keys blanked out, and photos as they are. The app first shows what that company keeps, and waits for your OK. With a model that runs on your Mac, nothing leaves it.
- **Do It for Me:** Claude works in your own browser, on each service's export page and in the inboxes you turn on. What's on those pages goes to Anthropic.
- **A download Homecoming doesn't know:** the AI you picked can work out how it's laid out from its file and field names. An example value from each field is added only if you tick that box. You see it all before it's sent.
- **Asking for your data:** each service's page opens in your browser, signed in as you.
- **Looking for updates:** once a day, Homecoming reads its public list of versions on GitHub, which sees your internet address and nothing about you or your library. Turn it off in General → Updates.

There's no analytics, no account and no telemetry.

## What it changes on your Mac

Your messages, mail, photos and files are only read. Homecoming changes these:

- **Downloads you're expecting** move from Downloads into your library. Anything else waits for your OK.
- **Two settings, only if you click Keep:** Claude Code stops deleting its transcripts after 30 days (`~/.claude/settings.json`), and Terminal keeps every command (`~/.zshrc`).

## Removing Homecoming

1. Quit Homecoming, and drag it from Applications to the Trash.
2. Delete these folders:
   - `~/Homecoming`: your library, with every download it filed. If you chose Keep It on This Mac, delete `~/Homecoming.nosync` too.
   - `~/Library/Application Support/Homecoming`: settings, progress and conversations.
   - `~/Library/Application Support/q1_user_model`: the decrypted copy of your iPhone backup.
   - `~/Library/Caches/Homecoming`: copies of Mail's index and your notifications.
   - `~/Developer/homecoming`: the code it was built from.
3. If you used Do It for Me, delete the folders in `~/.claude/projects` with `homecoming-agent` in their names.
4. If you clicked Keep, remove the lines under `# Added by Homecoming` in `~/.zshrc`, and `cleanupPeriodDays` in `~/.claude/settings.json`.
5. Turn Homecoming off in System Settings → Privacy & Security → Full Disk Access.
