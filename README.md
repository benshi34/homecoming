# Homecoming

**Bring your data home.**

Homecoming helps you collect your digital footprint into one place to explore: a library on your Mac that you can ask questions.

## Install

**[Download Homecoming](https://benshi34.github.io/#/homecoming)** for Macs with Apple silicon and macOS 13 or later, and drag it into Applications. Turn on Full Disk Access when it asks.

Or build it yourself: install [Node.js](https://nodejs.org/), then paste this into Terminal:

```bash
git clone https://github.com/benshi34/homecoming.git ~/Developer/homecoming
cd ~/Developer/homecoming/desktop && npm ci && npm run install-app
```

If macOS offers to install developer tools, say yes, then paste it again.

## What's new in 0.6.0

- **A Mac app to download,** signed and checked by Apple, that updates in a click.
- **Query a Past You:** text a model of you from any year.
- **Core Memories:** the photos and conversations that stand out, as glowing orbs.
- **Explore, redrawn** with your own pictures, and seven pages you can share.
- **Train your own:** a model of you, made from your messages with a Tinker account.
- **An easier start:** a shorter setup, then a tutorial.

[Everything that's new](CHANGELOG.md)

## Privacy

Your library stays on your Mac. There's no account and no analytics, and AI is off until you turn it on. [What can leave your Mac, and how to remove everything](PRIVACY.md)
