import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { bmpSize, decodeBmp } from './bmp.ts';
import { type Ctx, MOBILE_PREVIEW_EDGE, MOBILE_PREVIEW_QUALITY, THUMB_EDGE, THUMB_QUALITY } from './context.ts';
import { isFile, statOrNull } from './util.ts';

// libvips would otherwise keep source files open, which blocks rename and recycle bin on Windows.
sharp.cache(false);

/** A sharp pipeline for any supported source, upright according to EXIF. */
export async function openImage(file: string): Promise<Sharp> {
  if (path.extname(file).toLowerCase() === '.bmp') {
    const raw = decodeBmp(await readFile(file));
    if (raw) return sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: raw.channels } });
  }
  return sharp(file, { failOn: 'none' }).rotate();
}

/** Header-only size, EXIF rotation applied; 0/0 when unreadable. */
export async function readDimensions(file: string): Promise<{ width: number; height: number }> {
  try {
    if (path.extname(file).toLowerCase() === '.bmp') {
      const handle = await open(file, 'r');
      try {
        const head = Buffer.alloc(26);
        await handle.read(head, 0, 26, 0);
        return bmpSize(head) ?? { width: 0, height: 0 };
      } finally {
        await handle.close();
      }
    }
    const meta = await sharp(file, { failOn: 'none' }).metadata();
    const w = meta.width ?? 0;
    const h = meta.pageHeight ?? meta.height ?? 0;
    return (meta.orientation ?? 1) >= 5 ? { width: h, height: w } : { width: w, height: h };
  } catch {
    return { width: 0, height: 0 };
  }
}

export interface ThumbSource { path: string; thumb_hash: string }

async function ensureDerived(ctx: Ctx, image: ThumbSource, dir: string, edge: number, quality: number): Promise<string | null> {
  const out = path.join(dir, image.thumb_hash.slice(0, 2), `${image.thumb_hash}.webp`);
  if (await statOrNull(out)) return out;
  if (!(await isFile(image.path))) return null;
  const tmp = `${out}.${randomUUID()}.tmp`;
  try {
    await mkdir(path.dirname(out), { recursive: true });
    const img = await openImage(image.path);
    await img.resize(edge, edge, { fit: 'inside', withoutEnlargement: true }).webp({ quality, effort: 4 }).toFile(tmp);
    await rename(tmp, out);
    return out;
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    if (await statOrNull(out)) return out;
    ctx.log('warn', `Vorschau nicht erzeugt: ${image.path}`, e);
    return null;
  }
}

export const ensureThumb = (ctx: Ctx, image: ThumbSource): Promise<string | null> =>
  ensureDerived(ctx, image, ctx.dirs.thumbs, THUMB_EDGE, THUMB_QUALITY);

export const ensurePreview = (ctx: Ctx, image: ThumbSource): Promise<string | null> =>
  ensureDerived(ctx, image, ctx.dirs.mobilePreviews, MOBILE_PREVIEW_EDGE, MOBILE_PREVIEW_QUALITY);
