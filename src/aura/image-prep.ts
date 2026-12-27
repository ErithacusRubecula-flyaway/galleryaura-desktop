/** JPEG preparation for upload and export: EXIF orientation, rotation, crop, sRGB, size limit. */
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { openImage } from '../core/thumbs.ts';
import type { CropRect, UploadProfile } from '../shared/types.ts';

export const UPLOAD_PROFILES: Record<string, UploadProfile> = {
  compact: { label: 'Kompakt (1920px, Q86)', max_edge: 1920, quality: 86 },
  balanced: { label: 'Ausgewogen (2560px, Q90)', max_edge: 2560, quality: 90 },
  high: { label: 'Maximum (3840px, Q92)', max_edge: 3840, quality: 92 }
};

/** Safely under the service's 9.5 MB ceiling. */
export const MAX_UPLOAD_BYTES = 9_200_000;

export interface PreparedImage {
  jpeg: Buffer;
  width: number;
  height: number;
  /** base64 */
  md5: string;
  /** BLAKE2b-256 of the original file */
  hash: string;
  takenAt: string;
  modifiedAt: string;
  originalFilename: string;
}

export interface PrepareOptions {
  profile?: string;
  hash: string;
  crop?: CropRect | null;
  rotationCw?: number;
  /** Keep the capture date as EXIF in the JPEG (files handed to other programs). */
  keepCaptureDate?: boolean;
  maxBytes?: number;
}

/** Reads DateTimeOriginal / DateTimeDigitized / DateTime from a raw EXIF block, as "YYYY:MM:DD HH:MM:SS". */
export function exifCaptureDate(exif: Buffer): string | null {
  try {
    const start = exif.toString('latin1', 0, 6) === 'Exif\0\0' ? 6 : 0;
    const tiff = exif.subarray(start);
    const le = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const u32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
    const found = new Map<number, string>();
    let subIfd = 0;
    const readIfd = (offset: number) => {
      const entries = u16(offset);
      for (let i = 0; i < entries; i++) {
        const at = offset + 2 + i * 12;
        const tag = u16(at);
        if (tag === 0x8769) subIfd = u32(at + 8);
        if (tag !== 0x9003 && tag !== 0x9004 && tag !== 0x0132) continue;
        const length = u32(at + 4);
        const from = length > 4 ? u32(at + 8) : at + 8;
        found.set(tag, tiff.toString('latin1', from, from + length).replace(/\0+$/, '').trim());
      }
    };
    readIfd(u32(4));
    if (subIfd) readIfd(subIfd);
    for (const tag of [0x9003, 0x9004, 0x0132]) {
      const value = found.get(tag);
      if (value && parseExifDate(value)) return value;
    }
  } catch {
    // damaged EXIF: fall back to the file date
  }
  return null;
}

/** EXIF times carry no zone; they are read as UTC, as the previous version did. */
function parseExifDate(text: string): string | null {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d) (\d\d):(\d\d)(?::(\d\d))?/.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0)) as [number, number, number, number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return y > 1800 && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date.toISOString() : null;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

export async function prepareJpeg(path: string, opts: PrepareOptions): Promise<PreparedImage> {
  const info = await stat(path);
  const profile = UPLOAD_PROFILES[opts.profile ?? ''] ?? UPLOAD_PROFILES.balanced!;
  const maxBytes = opts.maxBytes ?? MAX_UPLOAD_BYTES;
  // BMP has no metadata reader in sharp
  const meta = await sharp(path).metadata().catch(() => null);
  const captured = meta?.exif ? exifCaptureDate(meta.exif) : null;
  const fileTime = info.birthtimeMs > 0 ? Math.min(info.mtimeMs, info.birthtimeMs) : info.mtimeMs;

  // Each geometric step gets its own pipeline, sharp applies only one rotation per pipeline.
  const toRaw = async (pipeline: Sharp) => {
    const { data, info: out } = await pipeline.raw().toBuffer({ resolveWithObject: true });
    return { data, width: out.width, height: out.height, channels: out.channels };
  };
  const open = (img: Awaited<ReturnType<typeof toRaw>>) =>
    sharp(img.data, { raw: { width: img.width, height: img.height, channels: img.channels } });

  let img = await toRaw((await openImage(path)).flatten({ background: { r: 13, g: 15, b: 20 } }).toColourspace('srgb'));
  const rotation = (((opts.rotationCw ?? 0) % 360) + 360) % 360;
  if (rotation === 90 || rotation === 180 || rotation === 270) img = await toRaw(open(img).rotate(rotation));

  if (opts.crop) {
    const x = clamp(opts.crop.x, 0, 0.98);
    const y = clamp(opts.crop.y, 0, 0.98);
    const w = clamp(opts.crop.w, 0.02, 1 - x);
    const h = clamp(opts.crop.h, 0.02, 1 - y);
    if ((x > 0.002 || y > 0.002 || w < 0.998 || h < 0.998) && img.width >= 16 && img.height >= 16) {
      const left = clamp(Math.round(x * img.width), 0, img.width - 16);
      const top = clamp(Math.round(y * img.height), 0, img.height - 16);
      const width = clamp(Math.round((x + w) * img.width), left + 16, img.width) - left;
      const height = clamp(Math.round((y + h) * img.height), top + 16, img.height) - top;
      img = await toRaw(open(img).extract({ left, top, width, height }));
    }
  }

  if (Math.max(img.width, img.height) > profile.max_edge) {
    img = await toRaw(open(img).resize(profile.max_edge, profile.max_edge, { fit: 'inside' }));
  }

  let quality = profile.quality;
  let jpeg: Buffer;
  let width: number;
  let height: number;
  for (let attempt = 0; ; attempt++) {
    let pipeline = open(img).jpeg({ quality, progressive: true });
    if (opts.keepCaptureDate && captured) pipeline = pipeline.withExif({ IFD2: { DateTimeOriginal: captured } });
    const out = await pipeline.toBuffer({ resolveWithObject: true });
    jpeg = out.data;
    width = out.info.width;
    height = out.info.height;
    if (jpeg.length <= maxBytes) break;
    if (attempt >= 8) throw new Error('Bild lässt sich nicht unter die Größengrenze bringen.');
    if (quality > 72) quality -= 6;
    else img = await toRaw(open(img).resize(Math.max(1, Math.round(img.width * 0.85))));
  }

  return {
    jpeg,
    width,
    height,
    md5: createHash('md5').update(jpeg).digest('base64'),
    hash: opts.hash,
    takenAt: (captured && parseExifDate(captured)) || new Date(fileTime).toISOString(),
    modifiedAt: new Date(info.mtimeMs).toISOString(),
    originalFilename: basename(path)
  };
}
