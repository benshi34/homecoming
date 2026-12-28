// The time zones this Mac has been in, from the one it was in when Homecoming was first opened: what says where you were when your iPhone's
// records don't (connectors/zones.py). A short list, added to only when the zone changes, kept with the rest of what the
// app remembers and given to every Python it starts (UMP_ZONES).

import fs from 'node:fs';

export type Been = [from: string, zone: string];

// The zone this Mac is in now, as Python has it (zones.py local_zone). Null: it can't be told.
export function macZone(env: NodeJS.ProcessEnv = process.env, link: () => string = () => fs.realpathSync('/etc/localtime')): string | null {
  if (env.UMP_TZ) return env.UMP_TZ;
  try {
    return link().split('zoneinfo/')[1] || null;
  } catch {
    return null;
  }
}

// When macOS last set this Mac's zone: what it was moved at, even with Homecoming closed. Null: it can't be told.
export function zoneSet(env: NodeJS.ProcessEnv = process.env, link: () => Date = () => fs.lstatSync('/etc/localtime').mtime): Date | null {
  if (env.UMP_TZ) return null;
  try {
    return link();
  } catch {
    return null;
  }
}

// The list with the zone it's in now, from when macOS set it, or else from now: the same list while it hasn't moved. A
// zone noted later than it was set, as the first may have been, is given its own start.
export function noteZone(been: Been[], zone: string | null, now: Date, set: Date | null = null): Been[] {
  if (!zone) return been;
  const here = been.at(-1)?.[1] === zone, before = been.at(here ? -2 : -1)?.[0];
  const since = set && set <= now && (!before || set > new Date(before)) ? set : null;
  if (!here) return [...been, [(since ?? now).toISOString(), zone]];
  return since && since < new Date(been.at(-1)![0]) ? [...been.slice(0, -1), [since.toISOString(), zone]] : been;
}
