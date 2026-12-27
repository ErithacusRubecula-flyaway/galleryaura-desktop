import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createCore, openContext } from '../../src/core/index.ts';
import type { Platform } from '../../src/core/context.ts';

export interface Env {
  dir: string;
  lib: string;
  bin: string;
  ctx: ReturnType<typeof openContext>;
  core: ReturnType<typeof createCore>;
  events: { event: string; payload: unknown; at: number }[];
  trashed: string[];
  scan(): Promise<void>;
  duplicates(similar: boolean): Promise<Awaited<ReturnType<ReturnType<typeof createCore>['duplicates']['status']>>>;
  ids(query?: Parameters<ReturnType<typeof createCore>['library']['imageIds']>[0]): Promise<number[]>;
  names(query?: Parameters<ReturnType<typeof createCore>['library']['imageIds']>[0]): Promise<string[]>;
  id(filename: string): Promise<number>;
  close(): Promise<void>;
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Everything lives in one throwaway folder below the system temp directory. */
export async function makeEnv(opts: { safeMode?: boolean; name?: string } = {}): Promise<Env> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ga-core-'));
  const lib = path.join(dir, opts.name ?? 'Bibliothek Ö');
  const bin = path.join(dir, 'papierkorb');
  mkdirSync(lib, { recursive: true });
  mkdirSync(bin);
  const events: Env['events'] = [];
  const trashed: string[] = [];
  const platform: Platform = {
    async trash(p) {
      if (!p.startsWith(dir)) throw new Error('outside the test folder');
      renameSync(p, path.join(bin, `${trashed.length}-${path.basename(p)}`));
      trashed.push(p);
    },
    encrypt: async (t) => t,
    decrypt: async (t) => t,
  };
  const ctx = openContext({
    dataDir: path.join(dir, 'data'),
    platform,
    emit: (event, payload) => events.push({ event, payload, at: Date.now() }),
    log: () => {},
  });
  const core = createCore(ctx);
  if (!opts.safeMode) await core.settings.setSafeMode(false);

  const env: Env = {
    dir, lib, bin, ctx, core, events, trashed,
    async scan() {
      while ((await core.scan.status()).running) await wait(5);
    },
    async duplicates(similar) {
      await core.duplicates.start({ similar });
      while ((await core.duplicates.status()).running) await wait(5);
      return core.duplicates.status();
    },
    ids: async (query = {}) => core.library.imageIds(query),
    names: async (query = {}) => (await core.library.imagesByIds(await core.library.imageIds(query))).map((i) => i.filename),
    async id(filename) {
      const item = (await core.library.images({ limit: 2000 })).items.find((i) => i.filename === filename);
      if (!item) throw new Error(`not indexed: ${filename}`);
      return item.id;
    },
    async close() {
      await core.shutdown();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    },
  };
  return env;
}

let shade = 0;
/** A small real image; every call without `color` differs from the previous one. */
export async function makeImage(file: string, opts: { width?: number; height?: number; color?: number } = {}): Promise<string> {
  mkdirSync(path.dirname(file), { recursive: true });
  const color = opts.color ?? (shade = (shade + 37) % 256);
  const img = sharp({ create: { width: opts.width ?? 40, height: opts.height ?? 30, channels: 3, background: { r: color, g: 90, b: 140 } } });
  const ext = path.extname(file).toLowerCase();
  const buffer = await (ext === '.png' ? img.png() : ext === '.gif' ? img.gif() : ext === '.webp' ? img.webp() : img.jpeg()).toBuffer();
  writeFileSync(file, buffer);
  return file;
}

export { existsSync as exists, path };
