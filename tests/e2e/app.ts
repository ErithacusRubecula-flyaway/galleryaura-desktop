import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { _electron, type ElectronApplication, expect, type Page, test as base } from '@playwright/test';
import sharp from 'sharp';

/** A recognisable picture: gradient, hue and one bright spot depend on the seed. */
export async function photo(file: string, seed: number, width = 480, height = 320, quality = 85): Promise<void> {
  mkdirSync(dirname(file), { recursive: true });
  const hue = (seed * 67) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320" width="${width}" height="${height}" preserveAspectRatio="none"><defs><linearGradient id="g" x1="${seed % 2}" y1="0" x2="${(seed + 1) % 2}" y2="1"><stop offset="0" stop-color="hsl(${hue},60%,75%)"/><stop offset="1" stop-color="hsl(${hue + 40},50%,25%)"/></linearGradient></defs><rect width="480" height="320" fill="url(#g)"/><circle cx="${60 + ((seed * 97) % 360)}" cy="${50 + ((seed * 53) % 200)}" r="${25 + ((seed * 11) % 40)}" fill="#fff"/><rect x="${(seed * 41) % 400}" y="180" width="70" height="140" fill="hsl(${hue + 180},40%,30%)"/></svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality }).toFile(file);
}

export interface Gallery {
  app: ElectronApplication;
  page: Page;
  photos: string;
  bin: string;
  data: string;
  /** Calls the same interface the UI uses. */
  call: <T = unknown>(method: string, ...args: unknown[]) => Promise<T>;
  scan: (folder?: string) => Promise<void>;
  /** The next folder or file dialog answers with this path. */
  pick: (path: string) => Promise<void>;
  tile: (name: string) => ReturnType<Page['locator']>;
  open: (nav: string | RegExp) => Promise<void>;
  restart: () => Promise<void>;
  problems: string[];
}

const ROOT = join(import.meta.dirname, '..', '..');

export const test = base.extend<{ gallery: Gallery }>({
  gallery: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'galerie-e2e-'));
    const photos = join(dir, 'Fotos & Übung');
    const data = join(dir, 'daten');
    const bin = join(dir, 'papierkorb');
    mkdirSync(bin);
    await Promise.all([
      photo(join(photos, 'Berge', 'berg_1.jpg'), 1), photo(join(photos, 'Berge', 'berg_2.jpg'), 2, 320, 480), photo(join(photos, 'Berge', 'berg_3.jpg'), 3),
      photo(join(photos, 'Meer', 'meer_1.jpg'), 4), photo(join(photos, 'Meer', 'meer_2.jpg'), 5, 400, 400), photo(join(photos, 'Meer', 'berg_3.jpg'), 6),
      photo(join(photos, 'Meer', '2025', 'strand.jpg'), 7, 2400, 1500)
    ]);
    ['Berge/berg_1.jpg', 'Berge/berg_2.jpg', 'Berge/berg_3.jpg'].forEach((f, n) => utimesSync(join(photos, f), 1_600_000_000 + n * 1000, 1_600_000_000 + n * 1000));

    const g = { photos, data, bin, problems: [] as string[] } as Gallery;
    const launch = async () => {
      g.app = await _electron.launch({ ...(process.env['GALLERY_EXE'] ? { executablePath: process.env['GALLERY_EXE'] } : { args: [ROOT] }), env: { ...process.env, GALLERY_DATA_DIR: data } as Record<string, string> });
      // Test files must not end up in the recycle bin of whoever runs the tests.
      await g.app.evaluate(({ shell }, target) => {
        const fs = process.getBuiltinModule('node:fs/promises');
        const path = process.getBuiltinModule('node:path');
        shell.trashItem = async (file: string) => fs.rename(file, path.join(target, `${Date.now()}-${Math.random()}-${path.basename(file)}`));
        shell.showItemInFolder = () => {};
        shell.openPath = async () => '';
      }, bin);
      g.page = await g.app.firstWindow();
      g.page.on('console', (m) => m.type() === 'error' && g.problems.push(m.text()));
      g.page.on('pageerror', (e) => g.problems.push(e.message));
      await g.page.locator('aside .brand').waitFor();
      await g.page.evaluate(() => window.bridge.invoke('settings.setUi', ['lang', 'de']));
    };
    g.call = async <T>(method: string, ...args: unknown[]) => {
      const reply = await g.page.evaluate(([m, a]) => window.bridge.invoke(m, a), [method, args] as [string, unknown[]]);
      if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`);
      return reply.value as T;
    };
    g.scan = async (folder = photos) => {
      await g.call('library.addRoot', folder);
      await expect.poll(async () => (await g.call<{ running: boolean; phase: string }>('scan.status')).phase, { timeout: 20_000 }).toBe('done');
      await expect(g.page.locator('nav').getByRole('button', { name: /^Alle Bilder/ })).toContainText(/[1-9]/);
    };
    g.pick = (path) => g.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog; }, path);
    g.tile = (name) => g.page.locator('.tile').filter({ has: g.page.getByRole('button', { name, exact: true }) });
    g.open = (nav) => g.page.locator('nav').getByRole('button', { name: nav }).first().click();
    g.restart = async () => { await g.app.close(); await launch(); };
    await launch();
    await use(g);
    await g.app.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    expect(g.problems).toEqual([]);
  }
});
export { expect };
export const files = (folder: string): string[] => readdirSync(folder).sort();
