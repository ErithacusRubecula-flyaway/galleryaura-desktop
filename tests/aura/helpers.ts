/** Real database in a temp folder, pictures made with sharp, a fake platform. No real network anywhere. */
import { mkdtemp, mkdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { computeThumbHash, openContext } from '../../src/core/index.ts';
import type { Ctx } from '../../src/core/context.ts';

export interface World {
  dir: string;
  photos: string;
  ctx: Ctx;
  events: { name: string; payload: unknown }[];
  addImage(name: string, width?: number, height?: number, folder?: string): Promise<{ id: number; path: string }>;
  cleanup(): Promise<void>;
}

export async function createWorld(): Promise<World> {
  const dir = await mkdtemp(path.join(tmpdir(), 'ga-test-'));
  const photos = path.join(dir, 'Fotos');
  await mkdir(photos, { recursive: true });
  const events: World['events'] = [];
  const ctx = openContext({
    dataDir: path.join(dir, 'data'),
    platform: {
      trash: async () => {},
      encrypt: async (text) => `enc:${Buffer.from(text).toString('base64')}`,
      decrypt: async (blob) => Buffer.from(blob.slice(4), 'base64').toString()
    },
    emit: (name, payload) => void events.push({ name, payload }),
    log: () => {}
  });
  ctx.db.prepare('INSERT INTO roots (path, label, added_at) VALUES (?, ?, ?)').run(photos, 'Fotos', 1);
  let shade = 0;
  return {
    dir,
    photos,
    ctx,
    events,
    async addImage(name, width = 320, height = 200, folder = photos) {
      await mkdir(folder, { recursive: true });
      const file = path.join(folder, name);
      shade += 23;
      await sharp({ create: { width, height, channels: 3, background: { r: shade % 255, g: 90, b: 160 } } }).jpeg().toFile(file);
      const info = await stat(file);
      const mtime = info.mtimeMs / 1000;
      const result = ctx.db
        .prepare(
          `INSERT INTO images (root_id, path, folder_path, filename, ext, size_bytes, mtime, ctime, width, height, thumb_hash)
           VALUES (1, ?, ?, ?, '.jpg', ?, ?, ?, ?, ?, ?)`
        )
        .run(file, folder, name, info.size, mtime, mtime, width, height, await computeThumbHash(file, mtime, info.size));
      return { id: Number(result.lastInsertRowid), path: file };
    },
    async cleanup() {
      ctx.db.close();
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };
}

export async function waitFor(check: () => unknown, ms = 8000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('timeout');
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}
