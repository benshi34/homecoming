// Asking a service for your data happens on its own site, in your browser. So the steps come along: a small panel that
// floats at the bottom right of the screen, over the browser, one step at a time (renderer export_guide.tsx). It's away
// while Homecoming itself is in front (its page has the same steps), and gone once you've asked, or gone on to something
// else in Homecoming (main_window.tsx).
import { BrowserWindow, screen } from 'electron';

const SIZE = { width: 328, height: 470 };
const EDGE = 20;

export function exportGuide(o: { page(): string; preload(): string; accent(): string; hidden: boolean; main(): BrowserWindow | null }) {
  let panel: BrowserWindow | null = null;
  let of: BrowserWindow | null = null; // the window it's kept away from

  const show = () => {
    if (panel && !panel.isDestroyed() && !o.hidden && !panel.isVisible()) panel.showInactive();
  };
  const hide = () => {
    if (panel && !panel.isDestroyed()) panel.hide();
  };
  const close = () => {
    if (of && !of.isDestroyed()) of.removeListener('focus', hide).removeListener('blur', show);
    of = null;
    const p = panel;
    panel = null;
    if (p && !p.isDestroyed()) p.destroy();
  };
  return {
    close,
    // As tall as the step it's on. Its foot stays where it is, so Next is under the pointer each time.
    fit(height: number) {
      if (!panel || panel.isDestroyed() || !(height > 0)) return;
      const b = panel.getBounds();
      const h = Math.round(Math.max(200, Math.min(620, height)));
      panel.setBounds({ ...b, height: h, y: b.y + b.height - h });
    },
    // free: what this Mac has, in bytes (guides.ts: what to leave out).
    open(id: string, free?: number) {
      close();
      of = o.main();
      const area = (of && !of.isDestroyed() ? screen.getDisplayMatching(of.getBounds()) : screen.getPrimaryDisplay()).workArea;
      // It takes no focus: the browser stays in front, and one press on it is enough. It can be dragged out of the way.
      panel = new BrowserWindow({
        ...SIZE, x: Math.round(area.x + area.width - SIZE.width - EDGE), y: Math.round(area.y + area.height - SIZE.height - EDGE),
        type: 'panel', show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
        focusable: false, acceptFirstMouse: true, skipTaskbar: true, alwaysOnTop: true, title: 'Homecoming',
        vibrancy: 'popover', visualEffectState: 'active', backgroundColor: '#00000000',
        webPreferences: { preload: o.preload(), contextIsolation: true, sandbox: true, devTools: false },
      });
      const mine = panel;
      mine.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      mine.on('closed', () => {
        if (panel === mine) close(); // its own close button
      });
      void mine.loadFile(o.page(), { search: new URLSearchParams({ guide: id, accent: o.accent(), ...(free === undefined ? {} : { free: String(free) }) }).toString() });
      if (of && !of.isDestroyed()) {
        of.on('focus', hide).on('blur', show);
        if (!of.isFocused()) mine.once('ready-to-show', show);
      }
    },
  };
}
