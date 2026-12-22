// How far each end of the sources' carousel fades: over a card that's cut off there, never one that's whole. It grows as
// a card goes out of sight, and is gone again by the time the next one reaches the edge.
const FADE = 56; // px, at most
const GAP = 14; // between cards (styles.css .rec-track)

// cards: where each starts and how wide it is; left, right: the part of the row that shows.
export function edgeFades(cards: { x: number; w: number }[], left: number, right: number): [number, number] {
  const at = (edge: number, showing: (c: { x: number; w: number }) => number) => {
    const c = cards.find((v) => v.x < edge && v.x + v.w > edge);
    return c ? Math.min(FADE, c.w - showing(c), showing(c) + GAP) : 0;
  };
  return [at(left, (c) => c.x + c.w - left), at(right, (c) => right - c.x)];
}
