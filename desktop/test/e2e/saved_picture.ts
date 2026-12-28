// For the share pictures' tests: saves the picture a share sheet shows, and says what came out.
import fs from 'node:fs';
import path from 'node:path';
import type { Running } from './harness.ts';

// The saved PNG's size, and how many different colors a spread of its pixels has: a blank picture has one or two.
export async function savePicture(run: Running, file: string): Promise<{ size: [number, number]; colors: number }> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await run.app.evaluate((_e, f) => { process.env.UMP_SHARE_TO = f; }, file);
  await run.page.click('button[data-action=share-save]');
  await run.page.locator('[data-testid=share-said]', { hasText: `Saved “${path.basename(file)}”` }).waitFor();
  return run.app.evaluate(({ nativeImage }, f) => {
    const img = nativeImage.createFromPath(f), { width, height } = img.getSize(), px = img.toBitmap();
    const seen = new Set<number>();
    for (let i = 0; i + 4 <= px.length; i += 4 * 211) seen.add(((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3));
    return { size: [width, height] as [number, number], colors: seen.size };
  }, file);
}

// Anything written in a picture that runs past the picture's own edges, or is smaller than nine points.
export async function badText(run: Running): Promise<string[]> {
  return run.page.locator('[data-testid=share-picture]').evaluate((pic) => {
    const all = pic.getBoundingClientRect(), k = all.width / (pic as HTMLElement).offsetWidth, out: string[] = [];
    for (const el of pic.querySelectorAll('*')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
      if (!own) continue;
      const r = document.createRange();
      r.selectNodeContents(el);
      const b = r.getBoundingClientRect();
      if (b.left < all.left - 1 || b.right > all.right + 1 || b.top < all.top - 1 || b.bottom > all.bottom + 1) out.push(`past the edge: ${el.textContent}`);
      if (parseFloat(getComputedStyle(el).fontSize) < 9 && k > 0) out.push(`too small: ${el.textContent}`);
    }
    return out;
  });
}
