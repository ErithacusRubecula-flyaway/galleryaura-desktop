/** The official ways onto a frame: files for the web uploader, or mail drafts. Nothing is sent. */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, parse } from 'node:path';
import { AppError } from '../shared/api.ts';
import type { FrameExportResult } from '../shared/types.ts';
import type { PreparedImage } from './image-prep.ts';
import type { LocalImage } from './store.ts';

type Prepare = (image: LocalImage) => Promise<PreparedImage>;

const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

export function checkRecipient(address: string): string {
  // no trim before the test: any line break is rejected, not repaired
  if (typeof address !== 'string' || address.length > 254 || !EMAIL.test(address)) {
    throw new AppError('invalid_input', 'Die E-Mail-Adresse des Rahmens ist ungültig.');
  }
  return address;
}

/** Writes `<stem><ext>`, or `<stem> (n)<ext>`; an existing file is never touched. */
async function writeNew(folder: string, stem: string, ext: string, data: Buffer | string): Promise<void> {
  for (let n = 1; n < 10_000; n++) {
    const name = n === 1 ? `${stem}${ext}` : `${stem} (${n})${ext}`;
    try {
      await writeFile(join(folder, name), data, { flag: 'wx' });
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  throw new Error('Kein freier Dateiname.');
}

export function mailDraft(recipient: string, filename: string, jpeg: Buffer): string {
  const boundary = `galleryaura-${randomUUID()}`;
  const clean = filename.replace(/[\x00-\x1f\x7f"\\]/g, '_');
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_');
  const utf8 = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const base64 = jpeg.toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    `To: ${checkRecipient(recipient)}`,
    'Subject: Foto',
    'X-Unsent: 1',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    '',
    `--${boundary}`,
    `Content-Type: image/jpeg; name="${ascii}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`,
    '',
    base64,
    `--${boundary}--`,
    ''
  ].join('\r\n');
}

export async function exportImages(
  images: LocalImage[],
  requested: number[],
  folder: string,
  prepare: Prepare,
  mailTo: string | null
): Promise<FrameExportResult> {
  if (typeof folder !== 'string' || !isAbsolute(folder)) throw new AppError('invalid_input', 'Kein gültiger Zielordner.');
  try {
    await mkdir(folder, { recursive: true });
  } catch {
    throw new AppError('io', 'Der Zielordner lässt sich nicht anlegen.');
  }
  const errors: string[] = [];
  const missing = new Set(requested).size - images.length;
  if (missing > 0) errors.push(`${missing} Bild(er) nicht in der Bibliothek gefunden.`);
  let written = 0;
  for (const image of images) {
    try {
      const prepared = await prepare(image);
      const stem = parse(image.filename).name || 'Foto';
      if (mailTo === null) await writeNew(folder, stem, '.jpg', prepared.jpeg);
      else await writeNew(folder, stem, '.eml', mailDraft(mailTo, `${stem}.jpg`, prepared.jpeg));
      written++;
    } catch (err) {
      errors.push(`${image.filename}: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? 'Datei fehlt' : 'nicht exportiert'}`);
    }
  }
  return { folder, written, errors };
}
