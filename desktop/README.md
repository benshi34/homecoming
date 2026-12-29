# Working on Homecoming

Homecoming is an Electron app on top of Python scripts that read each source into one library.

## Run from source

You need a Mac with Apple silicon, [Node.js](https://nodejs.org/) 24, and Python 3.14 from [python.org](https://www.python.org/downloads/macos/).

```bash
/usr/local/bin/python3 -m pip install cryptography pypdf
cd desktop && npm ci
npm start
```

This way, Full Disk Access goes to Terminal, and your library is `corpus/` in the clone.

`npm run fresh` opens it as a new person would see it, with a library of its own.

## Test

```bash
npm run typecheck
npm test
python3 -m unittest discover -s ../connectors/tests
```

The tests run on made-up data.

## Build

`npm run install-app` builds Homecoming and puts it in Applications.

## What's where

| Folder | |
|---|---|
| `desktop/src` | The app: `main` runs it, `renderer` draws it, `shared` is what both use |
| `desktop/py` | What it asks the library: Explore, Ask, Query a Past You, Train Your Own |
| `desktop/data` | The services it knows, and how to read their exports |
| `connectors` | A reader for each source on a Mac or iPhone, and for downloads |
| `harness`, `training` | How a model of you looks things up, and what it learns from |

To add a service, start with `desktop/data/mappings`.
