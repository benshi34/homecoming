// The renderer's only door to the main process.

import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('api', {
  snapshot: () => ipcRenderer.invoke('snapshot'),
  onSnapshot: (cb: (s: unknown) => void) => {
    const h = (_e: unknown, s: unknown) => cb(s);
    ipcRenderer.on('snapshot', h);
    return () => ipcRenderer.removeListener('snapshot', h);
  },
  onToast: (cb: (t: unknown) => void) => {
    const h = (_e: unknown, t: unknown) => cb(t);
    ipcRenderer.on('toast', h);
    return () => ipcRenderer.removeListener('toast', h);
  },
  action: (sourceId: string, action: string, payload?: unknown) => ipcRenderer.invoke('action', { sourceId, action, payload }),
  dropFiles: (files: File[], sourceId: string | null) =>
    ipcRenderer.invoke('drop-files', { paths: files.map((f) => webUtils.getPathForFile(f)).filter(Boolean), sourceId }),
  dragApp: () => ipcRenderer.invoke('drag-app'),
  guide: (op: string, id: string, height?: number) => ipcRenderer.invoke('guide', { op, id, height }),
  settings: (patch: unknown) => ipcRenderer.invoke('settings', patch),
  directory: () => ipcRenderer.invoke('directory'),
  aiChrome: () => ipcRenderer.invoke('ai-chrome'),
  icons: () => ipcRenderer.invoke('icons'),
  onboarding: (patch: unknown) => ipcRenderer.invoke('onboarding', patch),
  ask: (op: unknown) => ipcRenderer.invoke('ask', op),
  yourself: (op: unknown) => ipcRenderer.invoke('yourself', op),
  // Train Your Own (main train.ts), and its numbers as they move.
  train: (op: unknown) => ipcRenderer.invoke('train', op),
  onTraining: (cb: (t: unknown) => void) => {
    const h = (_e: unknown, t: unknown) => cb(t);
    ipcRenderer.on('training', h);
    return () => ipcRenderer.removeListener('training', h);
  },
  explore: (op: string, args?: unknown[]) => ipcRenderer.invoke('explore', { op, args }),
  exploreStatus: () => ipcRenderer.invoke('explore-status'),
  exploreFirst: (key: string) => ipcRenderer.invoke('explore-first', key),
  libraryExport: (op: string, parts?: string[]) => ipcRenderer.invoke('library-export', { op, parts }),
  shareImage: (op: unknown) => ipcRenderer.invoke('share-image', op),
  whatsNew: (op: 'get' | 'seen') => ipcRenderer.invoke('whats-new', op),
  update: (op: 'check' | 'start' | 'clear') => ipcRenderer.invoke('update', op),
  // How far an Explore artifact has got while it's built (main explore.ts).
  onExploreProgress: (cb: (p: unknown) => void) => {
    const h = (_e: unknown, p: unknown) => cb(p);
    ipcRenderer.on('explore-progress', h);
    return () => ipcRenderer.removeListener('explore-progress', h);
  },
  // The assistant's answers as they stream ("ask-event") and when each is done ("ask-done").
  onAsk: (cb: (channel: string, payload: unknown) => void) => {
    const hs = ['ask-event', 'ask-done'].map((ch) => {
      const h = (_e: unknown, p: unknown) => cb(ch, p);
      ipcRenderer.on(ch, h);
      return [ch, h] as const;
    });
    return () => hs.forEach(([ch, h]) => ipcRenderer.removeListener(ch, h));
  },
  // Query a Past You: a reply as it's made ("yourself-event") and when it's done ("yourself-done").
  onYourself: (cb: (channel: string, payload: unknown) => void) => {
    const hs = ['yourself-event', 'yourself-done'].map((ch) => {
      const h = (_e: unknown, p: unknown) => cb(ch, p);
      ipcRenderer.on(ch, h);
      return [ch, h] as const;
    });
    return () => hs.forEach(([ch, h]) => ipcRenderer.removeListener(ch, h));
  },
  // Menu commands: Settings…, Setup Assistant…, Home, AI Settings (from Settings), Export Your Library…, What's New,
  // a newer Homecoming (Check for Updates…, its notification), and your model's training (its notification, the menu bar).
  onMenu: (cb: (cmd: string) => void) => {
    const hs = ['show-settings', 'show-assistant', 'show-home', 'add-service', 'show-hub', 'show-ai', 'show-export', 'show-setup', 'show-whats-new', 'show-update', 'show-training', 'show-tutorial', 'open-source'].map((ch) => {
      // open-source carries the source to open: a notification about it was clicked.
      const h = (_e: unknown, id?: string) => cb(ch === 'open-source' ? `open-source:${id}` : ch);
      ipcRenderer.on(ch, h);
      return [ch, h] as const;
    });
    return () => hs.forEach(([ch, h]) => ipcRenderer.removeListener(ch, h));
  },
});
