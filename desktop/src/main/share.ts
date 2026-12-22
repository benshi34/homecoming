// Share pictures (renderer share.tsx): a PNG made in the window, out through the Mac's Share menu (AirDrop, Messages,
// Mail…), the clipboard, or a save dialog. The Share menu takes a file, so the picture is written first to a folder of
// its own in the Mac's temporary files: one picture at a time (the next share replaces it), gone when the app quits.
// Tests point UMP_EXTERNAL_LOG at a file: what would be shared or copied is written there instead (the clipboard is
// yours), and UMP_SHARE_TO says what the save dialog would.

import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow, clipboard, ClipboardItem, dialog, nativeImage, ShareMenu, shell } from 'electron';

export interface ShareOp { op: 'share' | 'copy' | 'save' | 'reveal'; png?: Uint8Array; name?: string; at?: { x: number; y: number } }
export interface ShareResult { ok?: boolean; canceled?: boolean; error?: string; file?: string; folder?: string }

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MADE_WRONG = 'The picture couldn’t be made. Try again.';

// A file name the picture can have: no folders in it, and a .png.
export function pictureName(name?: string): string {
  const n = (name ?? '').replace(/[/\\:\0]/g, '-').replace(/^[.\s]+/, '').trim().slice(0, 120);
  return /\.png$/i.test(n) ? n : `${n || 'Picture'}.png`;
}

export function shareOps(getWin: () => BrowserWindow | null, corpus: string) {
  const dir = path.join(app.getPath('userData'), 'share'); // this copy of the app's own: it's emptied as it quits
  const testLog = process.env.UMP_EXTERNAL_LOG;
  const log = (line: string) => fs.appendFileSync(testLog!, `${line}\n`);
  let saved: string | null = null;
  app.on('will-quit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return async (a: ShareOp): Promise<ShareResult> => {
    if (a.op === 'reveal') {
      if (!saved || !fs.existsSync(saved)) return { ok: false };
      if (testLog) log(`finder: ${saved}`);
      else shell.showItemInFolder(saved);
      return { ok: true };
    }
    const png = a.png ? Buffer.from(a.png) : null;
    if (!png || png.length < 16 || !png.subarray(0, 8).equals(PNG)) return { error: MADE_WRONG };
    const name = pictureName(a.name);
    const win = getWin();
    if (a.op === 'copy') {
      const img = nativeImage.createFromBuffer(png);
      if (img.isEmpty()) return { error: MADE_WRONG };
      if (testLog) log(`copy: ${img.getSize().width}x${img.getSize().height}`);
      else await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
      return { ok: true };
    }
    if (a.op === 'save') {
      let dest = process.env.UMP_SHARE_TO;
      if (!dest) {
        const opts = { title: 'Save Picture', buttonLabel: 'Save', defaultPath: path.join(app.getPath('desktop'), name),
          filters: [{ name: 'PNG image', extensions: ['png'] }], properties: ['createDirectory', 'showOverwriteConfirmation'] as ('createDirectory' | 'showOverwriteConfirmation')[] };
        const r = await (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts));
        if (r.canceled || !r.filePath) return { canceled: true };
        dest = r.filePath;
      }
      if (!/\.png$/i.test(dest)) dest += '.png';
      const rel = path.relative(path.resolve(corpus), path.resolve(dest));
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) return { error: 'Choose a place outside your library folder.' };
      try {
        fs.writeFileSync(dest, png);
      } catch (e) {
        return { error: `It couldn’t be saved there (${(e as NodeJS.ErrnoException).code ?? 'error'}). Choose another place.` };
      }
      saved = dest;
      return { ok: true, file: path.basename(dest), folder: path.basename(path.dirname(dest)) };
    }
    if (a.op === 'share') {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, name);
      fs.writeFileSync(file, png);
      if (testLog) log(`share: ${file}`);
      else new ShareMenu({ filePaths: [file] }).popup({ window: win ?? undefined, ...(a.at ? { x: a.at.x, y: a.at.y } : {}) });
      return { ok: true };
    }
    return { error: `unknown ${String(a.op)}` };
  };
}
