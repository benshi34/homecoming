// Explore's home is a bento: a grid of tiles of a few sizes, laid out by CSS's dense grid. Its order was chosen so the
// tiles fit with no gaps, but pinning moves tiles to the top, in any order. So each tile is placed where the dense grid
// will put it, and a gap left over is closed by widening the tile to its left, or else lengthening the one above.
// Growing a tile into cells nothing else takes leaves every tile where it was, so the grid lays them out as here.

// A tile's size: columns ('full': the whole row) by rows.
export interface Shape { w: number | 'full'; h: number }
export interface Placed { w: number; h: number; row: number; col: number }

// The home's tiles, in the order they come in, and their sizes in a grid of three columns (two in a narrow window).
export const HOME_TILES: Record<string, Shape> = {
  core: { w: 'full', h: 1 }, year: { w: 'full', h: 1 }, 'on-this-day': { w: 2, h: 2 }, people: { w: 1, h: 2 }, places: { w: 2, h: 1 }, 'they-know': { w: 2, h: 1 },
  listening: { w: 1, h: 2 }, movement: { w: 2, h: 1 }, curiosity: { w: 1, h: 1 }, journeys: { w: 2, h: 1 }, watching: { w: 1, h: 1 },
  rhythms: { w: 1, h: 1 }, groups: { w: 1, h: 1 }, firsts: { w: 1, h: 1 }, made: { w: 'full', h: 1 }, stream: { w: 'full', h: 1 },
};

export function pack(tiles: Shape[], cols: number): Placed[] {
  const out: Placed[] = tiles.map((t) => ({ w: t.w === 'full' ? cols : Math.max(1, Math.min(t.w, cols)), h: Math.max(1, t.h), row: 0, col: 0 }));
  const grid: number[][] = []; // the tile in each cell, -1 for none
  const cell = (r: number, c: number) => grid[r]?.[c] ?? -1;
  const take = (i: number, r: number, c: number) => {
    while (grid.length <= r) grid.push(new Array(cols).fill(-1));
    grid[r][c] = i;
  };
  const fits = (t: Placed, r: number, c: number) => {
    for (let y = r; y < r + t.h; y++) for (let x = c; x < c + t.w; x++) if (cell(y, x) !== -1) return false;
    return true;
  };
  // The dense grid: each tile in the first place it fits, looking along each row from the top.
  out.forEach((t, i) => {
    for (let r = 0; ; r++) {
      const c = [...Array(cols - t.w + 1).keys()].find((x) => fits(t, r, x));
      if (c === undefined) continue;
      Object.assign(t, { row: r, col: c });
      for (let y = r; y < r + t.h; y++) for (let x = c; x < c + t.w; x++) take(i, y, x);
      return;
    }
  });
  // Close each gap until there are none left that a tile can grow into.
  for (let grew = true; grew;) {
    grew = false;
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < cols; c++) {
        if (cell(r, c) !== -1) continue;
        const left = c > 0 ? cell(r, c - 1) : -1;
        const up = r > 0 ? cell(r - 1, c) : -1;
        if (left !== -1 && [...Array(out[left].h).keys()].every((y) => cell(out[left].row + y, c) === -1)) {
          for (let y = 0; y < out[left].h; y++) take(left, out[left].row + y, c);
          out[left].w++;
          grew = true;
        } else if (up !== -1 && [...Array(out[up].w).keys()].every((x) => cell(r, out[up].col + x) === -1)) {
          for (let x = 0; x < out[up].w; x++) take(up, r, out[up].col + x);
          out[up].h++;
          grew = true;
        }
      }
    }
  }
  return out;
}
