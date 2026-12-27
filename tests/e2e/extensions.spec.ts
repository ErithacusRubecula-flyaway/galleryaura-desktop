import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, files, test } from './app.ts';

test('a dropped-in file becomes a menu entry, changes count at once, broken ones are explained', async ({ gallery: { page, scan, open, tile, pick, bin, data } }) => {
  await scan();
  await page.locator('aside footer').getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Erweiterungen' }).click();
  await page.getByRole('button', { name: 'Beispiel hinzufügen' }).click();
  await expect(page.getByText('Copy for USB frame (1280 × 800)')).toBeVisible();
  await page.keyboard.press('Escape');

  const start = async (name: string) => {
    await open(/^Alle Bilder/);
    await tile('strand.jpg').locator('.photo').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Erweiterungen' }).hover();
    await page.getByRole('menuitem', { name }).click();
  };
  await pick(bin);
  await start('Copy for USB frame (1280 × 800)');
  await expect(page.getByText('1 photos copied')).toBeVisible();
  const [made] = files(bin);
  expect(await sharp(join(bin, made!)).metadata()).toMatchObject({ width: 1280, height: 800, format: 'jpeg' });

  const folder = join(data, 'extensions');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'mine.mjs'), 'export default { name: "Erste Fassung", run: () => "eins" };');
  writeFileSync(join(folder, 'broken.mjs'), 'export const nothing = 1;');
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await focus();
  await start('Erste Fassung');
  await expect(page.getByText('eins', { exact: true })).toBeVisible();
  writeFileSync(join(folder, 'mine.mjs'), 'export default { name: "Zweite Fassung", run: () => { throw new Error("Stick voll"); } };');
  await focus();
  await start('Zweite Fassung');
  await expect(page.getByText('Stick voll')).toBeVisible();
  await page.locator('aside footer').getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Erweiterungen' }).click();
  await expect(page.getByText('export default { name, run } fehlt')).toBeVisible();
});

test('the examples in the guides really work', async ({ gallery: g }) => {
  await g.scan();
  const code = (file: string) => [...readFileSync(join(import.meta.dirname, '..', '..', file), 'utf8').matchAll(/```js\r?\n([\s\S]*?)```/g)].map((m) => m[1]!).filter((c) => c.includes('export default'));
  const examples = [...code('README.md'), ...code('README.de.md'), ...code('docs/extensions.md').map((c) => c.replace(/^ {3}/gm, ''))];
  expect(examples).toHaveLength(5);
  mkdirSync(join(g.data, 'extensions'), { recursive: true });
  const out = join(g.data, '..', 'kopien');
  mkdirSync(out);
  await g.pick(out);
  const ids = await g.call<number[]>('library.imageIds', { q: 'berg_' });
  for (const [n, text] of examples.entries()) {
    writeFileSync(join(g.data, 'extensions', `beispiel-${n}.mjs`), text);
    const { message } = await g.call<{ message: string | null }>('extensions.run', `beispiel-${n}.mjs`, ids);
    expect(message, text).toBeTruthy();
  }
  expect(files(join(g.photos, 'Berge')).filter((f) => / (bw|sw)\.jpg$/.test(f))).toHaveLength(6);
  expect(files(out).length).toBeGreaterThan(0);
  expect(await g.call<{ name: string; image_count: number }[]>('groups.list')).toEqual([expect.objectContaining({ name: 'Portrait' })]);
});
