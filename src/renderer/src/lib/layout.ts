export interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
}
const GAP = 10;

/** Absolute tile positions, so that only the visible part of a large library is in the DOM. */
export function arrange(items: { width: number; height: number }[], width: number, size: number, mode: 'grid' | 'masonry'): { cells: Cell[]; height: number } {
  const columns = Math.max(1, Math.floor((width + GAP) / (size + GAP)));
  const w = Math.max(40, (width - GAP * (columns - 1)) / columns);
  const bottoms = new Array<number>(columns).fill(0);
  const cells = items.map((item, n) => {
    let c = n % columns;
    let h = w * 0.75;
    if (mode === 'masonry') {
      c = bottoms.indexOf(Math.min(...bottoms));
      const ratio = item.width && item.height ? Math.min(2.4, Math.max(0.45, item.width / item.height)) : 4 / 3;
      h = w / ratio;
    }
    const cell = { x: c * (w + GAP), y: bottoms[c]!, w, h };
    bottoms[c] = cell.y + h + GAP;
    return cell;
  });
  return { cells, height: Math.max(0, Math.max(...bottoms) - GAP) };
}
