// The installed app takes nothing from whoever opened it (launch_env.ts): any program that can start it could otherwise
// have it run code of its own, with the app's Full Disk Access. The settings meant for tests (UMP_*, CORPUS_DIR) would
// point it at another Python, Claude Code or API address; Tinker's (TINKER_*) say where its packages are and where your
// key and chats go; Python's (PYTHON*) and Node's load code; and Chromium's switches run programs. A build made for the
// end-to-end tests (package_mac.mjs --test-hooks) keeps them. Imported first, before anything reads them.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { ownEnv, switches } from './launch_env.ts';

// Whether this is a copy people run, rather than one run from source or built for the tests.
export const RELEASED = app.isPackaged && !fs.existsSync(path.join(app.getAppPath(), '.test-hooks'));

if (RELEASED) {
  const own = ownEnv(process.env, os.userInfo());
  for (const k of Object.keys(process.env)) if (!(k in own)) delete process.env[k];
  Object.assign(process.env, own);
  // Before the app is ready, so before Chromium starts any process of its own.
  for (const s of switches(process.argv.slice(1))) app.commandLine.removeSwitch(s);
}
