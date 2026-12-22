// Home's things to try (shared/home.ts): each part of the window says here when one has been done. Said once a window,
// and main adds it to what's kept (Settings.tried), so nothing here needs to know what else has been.
import type { TryId } from '../shared/home.ts';
import { api } from './api.ts';

const said = new Set<TryId>();
export function markTried(id: TryId) {
  if (said.has(id)) return;
  said.add(id);
  void api.settings({ tried: [id] });
}
