// What went wrong, as the program that failed said it. The window says it in plain words ("This couldn't be made. Try
// again."); the rest goes here, to errors.log in the app's own folder, for whoever looks into it. It stays on this Mac.
// It can hold file names, so only this Mac's user can read it, and it's started over once it gets long.

import fs from 'node:fs';
import path from 'node:path';

const LONGEST = 1_000_000;
let file: string | null = null;

export function errorsGoTo(folder: string) { file = path.join(folder, 'errors.log'); }

export function logError(where: string, raw: unknown) {
  const said = raw instanceof Error ? raw.stack ?? raw.message : String(raw ?? '');
  if (!file || !said.trim()) return;
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > LONGEST) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${where}: ${said.trim().slice(0, 4000)}\n`, { mode: 0o600 });
  } catch { /* never in the way of what it's about */ }
}
