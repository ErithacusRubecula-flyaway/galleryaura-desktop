import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, files, test } from './app.ts';

const unlock = (page: import('@playwright/test').Page) => page.getByRole('button', { name: 'Geschützt' }).click();

test('protection blocks every file change until it is lifted', async ({ gallery: { page, scan, open, tile, call, photos } }) => {
  await scan();
  await open(/^Alle Bilder/);
  await tile('meer_1.jpg').locator('.pick').click({ force: true });
  await page.keyboard.press('Delete');
  await expect(page.getByText('Schreibschutz ist an.')).toBeVisible();
  const { items } = await call<{ items: { id: number }[] }>('library.images', { q: 'meer_1' });
  await expect(call('files.trash', [items[0]!.id])).rejects.toThrow('safe_mode');
  await expect(call('files.createFolder', photos, 'neu')).rejects.toThrow('safe_mode');
  expect(existsSync(join(photos, 'Meer', 'meer_1.jpg'))).toBe(true);
  await page.getByRole('button', { name: 'Bearbeiten erlauben' }).click();
  await expect(page.getByRole('button', { name: 'Bearbeiten', exact: true })).toBeVisible();
});

test('rename, trash and undo', async ({ gallery: { page, scan, open, tile, photos, bin } }) => {
  await scan();
  await unlock(page);
  await open(/^Alle Bilder/);
  await tile('berg_1.jpg').locator('.pick').click({ force: true });
  await page.keyboard.press('F2');
  await page.getByLabel('Neuer Name').fill('gipfel');
  await page.keyboard.press('Enter');
  await expect(tile('gipfel.jpg')).toBeVisible();
  expect(files(join(photos, 'Berge'))).toContain('gipfel.jpg');
  await page.keyboard.press('Control+z');
  await expect(tile('berg_1.jpg')).toBeVisible();
  expect(files(join(photos, 'Berge'))).toContain('berg_1.jpg');

  await page.keyboard.press('Escape');
  await tile('meer_1.jpg').locator('.pick').click({ force: true });
  await tile('meer_2.jpg').locator('.pick').click({ force: true });
  await page.keyboard.press('Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'In den Papierkorb' }).click();
  await expect(tile('meer_1.jpg')).toHaveCount(0);
  expect(readdirSync(bin)).toHaveLength(2);
});

test('move by drag, with a name conflict', async ({ gallery: { page, scan, open, tile, photos, bin } }) => {
  await scan();
  await unlock(page);
  await page.getByRole('button', { name: /auf- oder zuklappen/ }).first().click();
  await open(/^Berge/);
  await page.keyboard.press('Control+a');
  await expect(page.getByText('3 ausgewählt')).toBeVisible();
  const from = (await tile('berg_1.jpg').boundingBox())!;
  const to = (await page.locator('[data-drop=folder]').filter({ hasText: 'Meer' }).boundingBox())!;
  await page.mouse.move(from.x + 60, from.y + 60);
  await page.mouse.down();
  await page.mouse.move(from.x + 90, from.y + 70, { steps: 3 });
  await page.mouse.move(to.x + 60, to.y + 12, { steps: 8 });
  await expect(page.getByText('Nach Meer verschieben')).toBeVisible();
  await page.mouse.up();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('2 Bilder ohne Konflikt, 0 identisch, 1 mit gleichem Namen')).toBeVisible();
  await dialog.getByRole('combobox').selectOption('rename');
  await dialog.getByRole('button', { name: 'Ausführen' }).click();
  await expect(page.getByText(/3 verschoben/)).toBeVisible();
  expect(files(join(photos, 'Berge'))).toEqual([]);
  expect(files(join(photos, 'Meer'))).toEqual(['2025', 'berg_1.jpg', 'berg_2.jpg', 'berg_3 (2).jpg', 'berg_3.jpg', 'meer_1.jpg', 'meer_2.jpg']);
  await page.keyboard.press('Control+z');
  await expect(page.getByText('3 Aktion(en) rückgängig gemacht')).toBeVisible();
  expect(files(join(photos, 'Berge'))).toEqual(['berg_1.jpg', 'berg_2.jpg', 'berg_3.jpg']);
  expect(readdirSync(bin)).toEqual([]);
});

test('quick target folder with Alt and a digit', async ({ gallery: { page, scan, open, tile, photos, pick } }) => {
  await scan();
  await unlock(page);
  await pick(join(photos, 'Meer', '2025'));
  await page.locator('aside footer').getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Ordner' }).click();
  await page.getByRole('button', { name: 'Festlegen' }).first().click();
  await expect(page.getByRole('dialog').getByText(join(photos, 'Meer', '2025'))).toBeVisible();
  await page.keyboard.press('Escape');
  await open(/^Alle Bilder/);
  await tile('berg_2.jpg').locator('.photo').click();
  await page.keyboard.press('Alt+1');
  await expect(page.getByText(/1 verschoben/)).toBeVisible();
  expect(files(join(photos, 'Meer', '2025'))).toEqual(['berg_2.jpg', 'strand.jpg']);
});

test('folders: create, rename, undo, remove from library', async ({ gallery: { page, scan, photos, bin } }) => {
  await scan();
  await unlock(page);
  await page.getByRole('button', { name: /auf- oder zuklappen/ }).first().click();
  const row = (name: string) => page.locator('[data-drop=folder]').filter({ hasText: name });
  await row('Berge').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Umbenennen' }).click();
  await page.getByLabel('Neuer Name').fill('Alpen_100%');
  await page.keyboard.press('Enter');
  await expect(row('Alpen_100%')).toBeVisible();
  await row('Alpen_100%').locator('.name').click();
  await expect(page.getByText('3 Bilder').first()).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(row('Berge')).toBeVisible();
  expect(files(photos)).toEqual(['Berge', 'Meer']);

  await row('Meer').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Neuer Unterordner' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Leer');
  await page.keyboard.press('Enter');
  await expect.poll(() => existsSync(join(photos, 'Meer', 'Leer'))).toBe(true);

  await row('Fotos & Übung').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Aus Bibliothek entfernen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.getByText('Ersten Ordner hinzufügen')).toBeVisible();
  expect(files(photos)).toEqual(['Berge', 'Meer']);
  expect(readdirSync(bin)).toEqual([]);
});

test('duplicates are found and only marked files go', async ({ gallery: { page, scan, open, photos, bin } }) => {
  const { copyFileSync } = await import('node:fs');
  copyFileSync(join(photos, 'Berge', 'berg_1.jpg'), join(photos, 'Meer', 'kopie.jpg'));
  const { photo } = await import('./app.ts');
  await photo(join(photos, 'Meer', 'klein.jpg'), 7, 600, 375, 60);
  await scan();
  await unlock(page);
  await open(/^Duplikate/);
  await page.getByRole('button', { name: 'Duplikate suchen' }).click();
  await expect(page.getByText('Identische Dateien')).toBeVisible();
  await expect(page.getByText('Ähnliche Bilder', { exact: false }).last()).toBeVisible();
  await page.getByRole('button', { name: 'Identische markieren' }).click();
  await page.getByRole('button', { name: /^1 in den Papierkorb/ }).click();
  await expect(page.getByText('Identische Dateien')).toHaveCount(0);
  expect(readdirSync(bin)).toHaveLength(1);
  expect(files(join(photos, 'Berge')).length + files(join(photos, 'Meer')).length).toBe(3 + 5);
});

test('backup covers groups and favourites and can be read back', async ({ gallery: { page, scan, call, data, pick } }) => {
  await scan();
  const { items } = await call<{ items: { id: number }[] }>('library.images', {});
  const group = await call<{ id: number }>('groups.create', { name: 'Sicher', hotkey: '3' });
  await call('groups.assign', group.id, [items[0]!.id, items[1]!.id], 'add');
  await call('library.setFavorite', [items[2]!.id], true);
  const { path } = await call<{ path: string }>('backup.save');
  expect(path.startsWith(data)).toBe(true);
  expect(readFileSync(path, 'utf8')).toContain('Sicher');
  await call('groups.remove', group.id);
  await call('library.setFavorite', [items[2]!.id], false);
  await pick(path);
  await page.locator('aside footer').getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Sicherung einlesen' }).click();
  await expect(page.getByText('Übernommen: 1 Gruppen, 2 Zuordnungen, 1 Favoriten')).toBeVisible();
  expect((await call<{ total_favorites: number }>('library.stats')).total_favorites).toBe(1);
});
