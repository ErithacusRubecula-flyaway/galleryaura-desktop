import type { CropRect } from '@shared/types.ts';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
export const isFull = (c: CropRect) => c.x < 0.002 && c.y < 0.002 && c.w > 0.998 && c.h > 0.998;

/** Largest centred crop of a pixel ratio inside a picture of the given ratio. */
export function centred(ratio: number, picture: number): CropRect {
  const n = ratio / picture;
  const w = Math.min(1, n);
  const h = Math.min(1, 1 / n);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
export const moved = (c: CropRect, dx: number, dy: number): CropRect => ({ ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) });

/** Zooms around the centre and keeps the shape. */
export function scaled(c: CropRect, factor: number, min = 0.1): CropRect {
  const f = clamp(factor, min / Math.min(c.w, c.h), Math.min(1 / c.w, 1 / c.h));
  const w = c.w * f, h = c.h * f;
  return { w, h, x: clamp(c.x + (c.w - w) / 2, 0, 1 - w), y: clamp(c.y + (c.h - h) / 2, 0, 1 - h) };
}

/** Drags one corner to (px, py). The opposite corner stays put. `norm` is w/h in relative units, null means free. */
export function resized(c: CropRect, corner: string, px: number, py: number, norm: number | null, min = 0.08): CropRect {
  const left = corner.includes('w'), upper = corner.includes('n');
  const ax = left ? c.x + c.w : c.x, ay = upper ? c.y + c.h : c.y;
  const roomX = left ? ax : 1 - ax, roomY = upper ? ay : 1 - ay;
  let w = clamp(left ? ax - px : px - ax, Math.min(min, roomX), roomX);
  let h = clamp(upper ? ay - py : py - ay, Math.min(min, roomY), roomY);
  if (norm) {
    w = Math.min(Math.max(w, h * norm, min, min * norm), roomX, roomY * norm);
    h = w / norm;
  }
  return { x: left ? ax - w : ax, y: upper ? ay - h : ay, w, h };
}
