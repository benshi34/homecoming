// Big type set to an exact width and height (the postcard's place names, a boarding pass's cities): the system font has a
// width of its own to set (30, narrow, to 150, wide; 100 as usual), so a long name and a short one can both fill a line
// at the same height rather than one of them shrinking. On a Mac whose system font has no such setting, it shrinks.

import type { CSSProperties } from 'react';

export const CAP = 0.705; // a capital's height, of the font's size
const NARROWEST = 30, WIDEST = 140;

const seen = new Map<string, number>();

// How wide some text is, in points: measured by the window, once for each. (An element of its own each time: the window
// goes on using the first width it measured when only an element's font settings change.)
export function widthOf(text: string, px: number, weight = 400, wdth = 100, spacing = 0): number {
  const key = `${text}|${px}|${weight}|${wdth}|${spacing}`;
  const hit = seen.get(key);
  if (hit !== undefined) return hit;
  const ruler = document.createElement('span');
  ruler.style.cssText = `position:fixed;left:-100000px;top:0;visibility:hidden;white-space:pre;font-size:${px}px;font-weight:${weight};`
    + `font-variation-settings:"wdth" ${wdth};letter-spacing:${spacing}em`;
  ruler.textContent = text;
  document.body.append(ruler);
  const w = ruler.getBoundingClientRect().width;
  ruler.remove();
  if (seen.size > 2000) seen.clear();
  seen.set(key, w);
  return w;
}

export interface Fitted { px: number; wdth: number }
export const typeStyle = (f: Fitted): CSSProperties => ({ fontSize: f.px, fontVariationSettings: `"wdth" ${f.wdth}` });

// The size and width that make `text` fill `width`, its capitals `cap` points tall: narrowed or widened to fit, and only
// smaller when it's too long even at its narrowest (`narrowest` for text that must stay easy to read).
export function fitType(text: string, width: number, cap: number, weight = 800, narrowest = NARROWEST, widest = WIDEST): Fitted {
  const px = cap / CAP;
  if (widthOf(text, px, weight, narrowest) > width) {
    let small = px; // smaller letters are cut a little wider for their size, so it takes a few goes
    for (let i = 0; i < 4 && widthOf(text, small, weight, narrowest) > width; i++) small = Math.floor((small * width * 10) / widthOf(text, small, weight, narrowest)) / 10;
    return { px: small, wdth: narrowest };
  }
  let lo = narrowest, hi = widest;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (widthOf(text, px, weight, Math.round(mid * 10) / 10) > width) hi = mid;
    else lo = mid;
  }
  return { px: Math.round(px * 10) / 10, wdth: Math.floor(lo * 10) / 10 };
}

// The space a letter keeps at its sides, of its size: a stem's (H, N) most, a round's (O) less, a slant's (A, T) hardly
// any, and more the wider it's set. So lines of big capitals begin and end exactly on the margins.
const side = (c: string, wdth: number) => (/[BDEFHIKLMNPRU]/.test(c) ? 0.034 : /[COGQSJ]/.test(c) ? 0.018 : 0.004) * Math.max(0.15, (wdth - 15) / 120);
export function fitCaps(text: string, width: number, cap: number, weight = 900): Fitted & { left: number } {
  let f = fitType(text, width, cap, weight);
  const sides = () => [side(text[0], f.wdth) * f.px, side(text[text.length - 1].replace(/[KR]/, 'A'), f.wdth) * f.px];
  const [l, r] = sides();
  f = fitType(text, width + l + r, cap, weight);
  return { ...f, left: -sides()[0] };
}
