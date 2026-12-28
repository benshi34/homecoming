// Whether what was read has all been built into what search, Ask and Explore use: each source's file and the manifest,
// then the index (corpus.db), then the events by month (stream/months.json, written last). A read stopped partway leaves
// something newer than what's built from it.

import fs from 'node:fs';
import path from 'node:path';

// In the library while a phone is being taken out of it (connectors/forget_phone.py).
export const FORGETTING = 'forgetting_phone';

const mtime = (f: string) => {
  try {
    return fs.statSync(f).mtimeMs;
  } catch {
    return 0;
  }
};

// When what isn't built was read; null when it all is, or nothing's been read.
export function unbuilt(corpus: string): number | null {
  const at = (f: string) => mtime(path.join(corpus, f));
  let sources: string[] = [];
  try {
    sources = fs.readdirSync(path.join(corpus, 'normalized')).filter((f) => f.endsWith('.jsonl'));
  } catch {
    /* nothing read yet */
  }
  const read = Math.max(at('manifest.json'), ...sources.map((f) => at(`normalized/${f}`)));
  if (at(FORGETTING)) return read || at(FORGETTING);
  if (!read) return null;
  const db = at('corpus.db');
  return db >= read && (!sources.length || at('stream/months.json') >= db) ? null : read;
}
