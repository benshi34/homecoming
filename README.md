# Homecoming

**Bring your data home.**

Every service you use keeps a record of your life, each in its own place. Homecoming is a Mac app that gathers it all into one library on your Mac, so you can explore it and ask it questions.

## Install

You need a Mac with Apple silicon and [Node.js](https://nodejs.org/). Paste this into Terminal:

```bash
git clone https://github.com/benshi34/homecoming.git ~/Developer/homecoming
cd ~/Developer/homecoming/desktop && npm ci && npm run install-app
```

If macOS offers to install developer tools, say yes, then paste it again. When it's done, open Homecoming from Applications and turn on Full Disk Access when it asks.

## Privacy

Your library stays on your Mac. There's no account and no analytics, and AI is off until you turn it on. [What can leave your Mac, and how to remove everything](PRIVACY.md)
