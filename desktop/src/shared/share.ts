// Share pictures (renderer share.tsx): the parts of what a picture shows that don't need a screen, so they can be
// tested on their own. Your People's picture is the first one.

// First names, as a picture writes them where there's no room for whole ones. A first name two people on the same
// picture share gets their last name's first letter ("Sam O." and "Sam K."). A phone number, or a one-word name
// ("Mom"), is written as it is, and an emoji before a name is left off it.
export function firstNames(names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const words = (n: string) => n.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)); // not an emoji on its own
  const firstOf = (n: string) => (/^[+\d\s().-]+$/.test(n) ? n.trim() : words(n)[0] ?? n);
  const uses = new Map<string, Set<string>>();
  for (const n of new Set(names)) {
    const f = firstOf(n);
    uses.set(f, (uses.get(f) ?? new Set()).add(n));
  }
  for (const n of names) {
    const f = firstOf(n), w = words(n);
    out.set(n, (uses.get(f)?.size ?? 0) > 1 && w.length > 1 ? `${f} ${[...w[w.length - 1]][0]}.` : f);
  }
  return out;
}

// The years a picture shows: from `from` to `to` (either missing: the ends), at most `max` of them, the latest kept.
export function yearsShown(all: string[], from: string | null, to: string | null, max: number): string[] {
  const sorted = [...all].sort();
  const lo = from && sorted.includes(from) ? from : sorted[0];
  const hi = to && sorted.includes(to) ? to : sorted[sorted.length - 1];
  const [a, b] = lo <= hi ? [lo, hi] : [hi, lo];
  return sorted.filter((y) => y >= a && y <= b).slice(-max);
}

// A stretch of years picked on a timeline, as indexes into `n` years (whole or part way, while a knob is dragged): the
// end that moved goes where it was taken, inside the timeline, and pushes the other end along rather than pass it or
// make the stretch more than `max` years.
export function fitRange(from: number, to: number, moved: 'from' | 'to', n: number, max: number): [number, number] {
  const c = (v: number) => Math.min(n - 1, Math.max(0, v));
  let a = c(from), b = c(to);
  if (moved === 'from') {
    if (b < a) b = a;
    if (b - a > max - 1) b = a + max - 1;
  } else {
    if (a > b) a = b;
    if (b - a > max - 1) a = b - (max - 1);
  }
  return [a, b];
}

export interface Ranked { key: string; name: string; messages: number }

// Each person in the top `rows` of any of these years: where they were each year (the year's column and their place,
// 0 the closest), in the order they first come in. Their messages are over those years.
export interface Ribbon { key: string; name: string; messages: number; at: { col: number; rank: number }[] }
export function ribbons(circle: Record<string, Ranked[]>, years: string[], rows: number): Ribbon[] {
  const by = new Map<string, Ribbon>();
  years.forEach((y, col) => (circle[y] ?? []).slice(0, rows).forEach((p, rank) => {
    const r = by.get(p.key) ?? { key: p.key, name: p.name, messages: 0, at: [] };
    r.at.push({ col, rank });
    r.messages += p.messages;
    by.set(p.key, r);
  }));
  return [...by.values()];
}

// The runs of years in a row a ribbon is drawn through (a year out of the top breaks it).
export function runs(at: Ribbon['at']): Ribbon['at'][] {
  const out: Ribbon['at'][] = [];
  for (const a of at) {
    const last = out[out.length - 1];
    if (last && last[last.length - 1].col === a.col - 1) last.push(a);
    else out.push([a]);
  }
  return out;
}

// A picture's file name: what it is and its years ("My People 2019–2026.png").
export function shareFileName(title: string, years: string[]): string {
  const span = years.length ? (years[0] === years[years.length - 1] ? years[0] : `${years[0]}–${years[years.length - 1]}`) : '';
  return `${[title, span].filter(Boolean).join(' ')}.png`.replace(/[/:\\]/g, '-');
}

// Circles packed tight (Your People's Circle picture): each in the order given (largest first), put where it touches
// two already placed (or, failing that, one) nearest the middle, overlapping none, `gap` apart. `aspect` (width over
// height) stretches "nearest the middle" so the pack spreads to fill a wide frame. Centers only; radii are the caller's.
export function packCircles(rs: number[], gap = 0, aspect = 1): { x: number; y: number }[] {
  const out: { x: number; y: number; r: number }[] = [];
  for (const r of rs) {
    const free = (x: number, y: number) => out.every((p) => Math.hypot(x - p.x, y - p.y) >= p.r + r + gap - 1e-6);
    let at: { x: number; y: number } | null = null;
    let near = Infinity;
    const consider = (x: number, y: number) => {
      const d = Math.hypot(x / aspect, y);
      if (d < near - 1e-9 && free(x, y)) {
        near = d;
        at = { x, y };
      }
    };
    if (!out.length) consider(0, 0);
    else if (out.length === 1) consider(out[0].r + r + gap, 0);
    else {
      for (let i = 0; i < out.length; i++) {
        for (let j = i + 1; j < out.length; j++) {
          const a = out[i], b = out[j];
          const ra = a.r + r + gap, rb = b.r + r + gap;
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
          if (!d || d > ra + rb || d < Math.abs(ra - rb)) continue;
          const l = (ra * ra - rb * rb + d * d) / (2 * d), h = Math.sqrt(Math.max(0, ra * ra - l * l));
          const mx = a.x + (dx * l) / d, my = a.y + (dy * l) / d;
          consider(mx + (h * dy) / d, my - (h * dx) / d);
          consider(mx - (h * dy) / d, my + (h * dx) / d);
        }
      }
      if (!at) {
        for (const a of out) for (let k = 0; k < 36; k++) consider(a.x + (a.r + r + gap) * Math.cos((k * Math.PI) / 18), a.y + (a.r + r + gap) * Math.sin((k * Math.PI) / 18));
      }
    }
    const p: { x: number; y: number } = at ?? { x: 0, y: 0 };
    out.push({ x: p.x, y: p.y, r });
  }
  return out.map(({ x, y }) => ({ x, y }));
}

// Packed circles fitted into a w by h frame: the scale for their radii and each center in the frame, the pack centered.
export function fitPack(at: { x: number; y: number }[], rs: number[], w: number, h: number): { k: number; at: { x: number; y: number }[] } {
  if (!at.length) return { k: 1, at: [] };
  const x0 = Math.min(...at.map((p, i) => p.x - rs[i])), x1 = Math.max(...at.map((p, i) => p.x + rs[i]));
  const y0 = Math.min(...at.map((p, i) => p.y - rs[i])), y1 = Math.max(...at.map((p, i) => p.y + rs[i]));
  const k = Math.min(w / (x1 - x0 || 1), h / (y1 - y0 || 1));
  const ox = (w - (x1 - x0) * k) / 2 - x0 * k, oy = (h - (y1 - y0) * k) / 2 - y0 * k;
  return { k, at: at.map((p) => ({ x: ox + p.x * k, y: oy + p.y * k })) };
}

// The longest run of years in a row one person was closest (Your People's Story picture): who and how many years.
export function longestFirst(circle: Record<string, Ranked[]>, years: string[]): { key: string; name: string; years: number } | null {
  let best: { key: string; name: string; years: number } | null = null;
  let run = 0;
  years.forEach((y, i) => {
    const top = circle[y]?.[0];
    if (!top) {
      run = 0;
      return;
    }
    run = i > 0 && circle[years[i - 1]]?.[0]?.key === top.key ? run + 1 : 1;
    if (!best || run > best.years) best = { key: top.key, name: top.name, years: run };
  });
  return best;
}
