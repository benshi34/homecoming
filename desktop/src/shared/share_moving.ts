// Moving and Sleep's share pictures (renderer share_moving.tsx): what they show, worked out without a screen so it can be
// tested. Steps and distance only: sleep is never in one.

import type { Movement } from './explore.ts';

export type TopDay = Movement['top_days'][number];
// A month's ring: its steps a day; null when it has none; 'ahead' when it's still to come.
export type MonthRing = number | null | 'ahead';
export interface Moved {
  title: string; // "2025", or "2020–2026"
  years: string[]; // for the file's name
  avg: number; goal: number; km: number | null;
  rows: { year: string; months: MonthRing[] }[]; // oldest first
  days: TopDay[]; // the biggest first
}

// A year's steps, or everything ('all'). `now` is this month ("2026-12").
export function movedIn(d: Movement, year: string, now: string): Moved {
  const all = Object.keys(d.years).sort();
  const y = d.years[year];
  const years = y ? [year] : all;
  return {
    title: years.length > 1 ? `${years[0]}–${years[years.length - 1]}` : years[0] ?? '', years,
    avg: y ? y.avg : d.avg, goal: d.goal || 10000, km: Math.round((y ? y.km : d.km) ?? 0) || null,
    rows: years.map((yy) => ({
      year: yy,
      months: Array.from({ length: 12 }, (_, i) => {
        const m = `${yy}-${String(i + 1).padStart(2, '0')}`;
        return m > now ? 'ahead' : d.months[m] || null;
      }),
    })),
    days: (y ? y.top_days ?? (y.best ? [{ ...y.best, place: null, trip: false }] : []) : d.top_days).filter((t) => t.steps > 0),
  };
}

const ORDINALS = ['', 'second ', 'third ', 'fourth ', 'fifth ', 'sixth ', 'seventh ', 'eighth ', 'ninth ', 'tenth '];
// "My biggest day", "My third biggest day of 2025".
export const dayTitle = (rank: number, year: string | null) => `My ${ORDINALS[rank] ?? ''}biggest day${year ? ` of ${year}` : ''}`;

// The land as it's seen from over one place, on a globe of radius `r` around 0,0: an SVG path. Coastlines (as [lon, lat])
// on the far side follow the globe's edge, so land that goes over it is cut there. Islands too small to see are left out.
export function globeLand(rings: [number, number][][], lon0: number, lat0: number, r: number): string {
  const rad = Math.PI / 180;
  const s0 = Math.sin(lat0 * rad), c0 = Math.cos(lat0 * rad);
  const see = ([lon, lat]: [number, number]) => {
    const dl = (lon - lon0) * rad, s = Math.sin(lat * rad), c = Math.cos(lat * rad);
    return { x: c * Math.sin(dl), y: -(c0 * s - s0 * c * Math.cos(dl)), z: s0 * s + c0 * c * Math.cos(dl) };
  };
  const p = (v: { x: number; y: number }) => `${(v.x * r).toFixed(1)},${(v.y * r).toFixed(1)}`;
  const edge = (v: { x: number; y: number }) => {
    const l = Math.hypot(v.x, v.y) || 1;
    return { x: v.x / l, y: v.y / l };
  };
  return rings.map((ring) => {
    const vs = ring.map(see);
    if (vs.length < 3 || vs.every((v) => v.z < 0)) return '';
    const span = (k: 'x' | 'y') => (Math.max(...vs.map((v) => v[k])) - Math.min(...vs.map((v) => v[k]))) * r;
    if (Math.max(span('x'), span('y')) < 2.5) return '';
    let d = '';
    let last: { x: number; y: number } | null = null; // the last point, when it's on the edge
    const along = (to: { x: number; y: number }) => {
      d += last ? `A${r},${r} 0 0 ${last.x * to.y - last.y * to.x > 0 ? 1 : 0} ${p(to)}` : `${d ? 'L' : 'M'}${p(to)}`;
      last = to;
    };
    vs.forEach((v, i) => {
      const before = vs[(i + vs.length - 1) % vs.length];
      if (i && before.z < 0 !== v.z < 0) { // over the edge, between these two
        const k = before.z / (before.z - v.z);
        const at = edge({ x: before.x + (v.x - before.x) * k, y: before.y + (v.y - before.y) * k });
        if (v.z < 0) last = null;
        along(at);
      }
      if (v.z < 0) along(edge(v));
      else {
        d += `${d ? 'L' : 'M'}${p(v)}`;
        last = null;
      }
    });
    return `${d}Z`;
  }).join('');
}
