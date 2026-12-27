import { readdirSync } from 'node:fs';
import { expect, test } from './app.ts';

test('demo frame: crop, send, show, hide, take back', async ({ gallery: { page, scan, open, tile, call } }) => {
  await scan();
  await page.getByRole('button', { name: /Aura-Rahmen verbinden/ }).click();
  await expect(page.getByRole('button', { name: 'Verbinden', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Demo starten' }).click();
  await expect(page.locator('[data-drop=frame]')).toHaveCount(2);
  await open(/^Alle Bilder/);
  await call('aura.recallImages', 'demo-frame-livingroom', (await call<number[]>('library.imageIds', {})));
  await tile('strand.jpg').locator('.pick').click({ force: true });
  await page.keyboard.press('a');
  await expect(page.getByText('2400 × 1500 px')).toBeVisible();
  await page.getByRole('button', { name: '1:1' }).click();
  await expect(page.getByText('1500 × 1500 px')).toBeVisible();
  await page.getByLabel('Bildunterschrift').fill('Am Strand');
  await page.keyboard.press('Enter');
  await expect(tile('strand.jpg').getByText('Rahmen', { exact: true })).toBeVisible({ timeout: 12_000 });
  await page.locator('[data-drop=frame] .main').filter({ hasText: 'Wohnzimmer' }).click();
  const card = page.locator('.card').filter({ hasText: 'Am Strand' });
  await card.getByRole('button', { name: 'Jetzt zeigen' }).click();
  await expect(card.getByText('Läuft')).toBeVisible();
  await card.getByRole('button', { name: 'Ausblenden' }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: /^Ausgeblendet/ }).click();
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: 'Einblenden' }).click();
  await open(/^Alle Bilder/);
  await tile('strand.jpg').locator('.pick').click({ force: true });
  await page.keyboard.press('a');
  await expect(page.getByText(/vom Rahmen geholt/)).toBeVisible();
  await expect(tile('strand.jpg').getByText('Rahmen', { exact: true })).toHaveCount(0);
});

test('frame settings are saved', async ({ gallery: { page, scan, call } }) => {
  await scan();
  await call('aura.enableDemo');
  await page.locator('[data-drop=frame] .main').filter({ hasText: 'Wohnzimmer' }).click();
  await page.getByRole('button', { name: '15 min' }).click();
  await expect(page.getByText('Gespeichert')).toBeVisible();
  await page.getByRole('button', { name: 'Alle Einstellungen' }).click();
  await page.getByLabel('Gesten am Rahmen').uncheck();
  await page.getByLabel('Rand bei anderem Format').selectOption('black');
  await expect(page.getByRole('dialog').getByText('Gespeichert')).toBeVisible();
  const frame = (await call<{ frames: Record<string, unknown>[] }>('aura.frames')).frames.find((f) => String(f['name']).startsWith('Wohnzimmer'));
  expect(frame).toMatchObject({ slideshow_interval: 900, gestures_on: false, letterbox_style: 'black' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Aktivitäten' }).click();
  await page.getByPlaceholder('Kommentar schreiben').fill('Schön!');
  await page.keyboard.press('Enter');
  await expect(page.locator('article')).toContainText('Schön!');
});

test('official ways work without any account', async ({ gallery: { page, scan, open, tile, pick, bin } }) => {
  await scan();
  await open(/^Alle Bilder/);
  await pick(bin);
  await tile('strand.jpg').locator('.photo').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Bilderrahmen' }).hover();
  await page.getByRole('menuitem', { name: 'Für den Web-Uploader vorbereiten' }).click();
  await expect(page.getByText('1 Dateien fertig')).toBeVisible();
  await tile('strand.jpg').locator('.photo').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Bilderrahmen' }).hover();
  await page.getByRole('menuitem', { name: 'Als E-Mail-Entwürfe vorbereiten' }).click();
  await page.getByRole('dialog').getByLabel('E-Mail').fill('rahmen@example.com');
  await page.keyboard.press('Enter');
  await expect.poll(() => readdirSync(bin, { recursive: true }).filter((f) => /\.(eml|jpg)$/.test(String(f))).length).toBe(2);
});

test('the demo has pictures even before the first folder', async ({ gallery: { page, call } }) => {
  await call('aura.enableDemo');
  await page.locator('[data-drop=frame] .main').first().click();
  await expect(page.locator('.card')).toHaveCount(5);
  await expect.poll(() => page.locator('main img').evaluateAll((all) => all.length > 5 && all.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
});
