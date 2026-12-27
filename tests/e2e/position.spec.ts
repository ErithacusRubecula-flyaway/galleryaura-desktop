import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, photo, test } from './app.ts';

const many = async (photos: string, count: number) => {
  mkdirSync(join(photos, 'Viele'), { recursive: true });
  await photo(join(photos, 'Viele', 'v_0000.jpg'), 9, 90, 60, 40);
  for (let n = 1; n < count; n++) copyFileSync(join(photos, 'Viele', 'v_0000.jpg'), join(photos, 'Viele', `v_${String(n).padStart(4, '0')}.jpg`));
};

test('position survives tab changes, a new size and the viewer', async ({ gallery: g }) => {
  await many(g.photos, 900);
  await g.scan();
  await g.open(/^Alle Bilder/);
  const list = g.page.locator('.content .view');
  const top = () => list.evaluate((el) => el.scrollTop);
  const first = () => g.page.evaluate(() => {
    const box = document.querySelector('.content .view')!.getBoundingClientRect();
    return [...document.querySelectorAll('.tile')].map((t) => ({ r: t.getBoundingClientRect(), n: t.querySelector('img')?.getAttribute('src') }))
      .filter((t) => t.r.bottom > box.top + 20).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)[0]?.n ?? null;
  });
  await list.waitFor();
  // Scroll far beyond the first page.
  await expect.poll(async () => { await list.evaluate((el) => { el.scrollTop = 14_000; }); return top(); }, { timeout: 15_000 }).toBe(14_000);
  await expect.poll(first).not.toBeNull();
  await g.page.waitForTimeout(400);
  const before = await first();
  expect(before).not.toBeNull();

  await g.page.keyboard.press('Control+t');
  await expect(g.page.locator('.home')).toBeVisible();
  await g.page.keyboard.press('Control+Tab');
  await expect.poll(top).toBe(14_000);
  await expect.poll(first).toBe(before);

  await g.page.getByRole('button', { name: 'Ansicht' }).click();
  const size = g.page.locator('input[type=range]').first();
  // Other columns, so the photo may not be the first of its row any more, but it stays in sight.
  await size.fill('280');
  await expect.poll(top).not.toBe(14_000);
  await g.page.waitForTimeout(300);
  await expect(g.page.locator(`.tile:has(img[src="${before}"])`)).toBeInViewport();
  await size.fill('200');
  await expect.poll(top).toBe(14_000);
  await g.page.waitForTimeout(300);
  expect([await top(), await first()]).toEqual([14_000, before]);
  await g.page.keyboard.press('Escape');
  // The viewer jumps to a photo that is not loaded in the list yet.
  await g.page.locator('.tile img').nth(30).click();
  await g.page.keyboard.press('End');
  await expect(g.page.getByText('v_0899.jpg').first()).toBeVisible();
  await g.page.keyboard.press('Escape');
  await expect(g.tile('v_0899.jpg')).toBeInViewport();
});

test('a search stays in its tab, Esc closes the menu before the viewer', async ({ gallery: g }) => {
  await g.scan();
  await g.open(/^Alle Bilder/);
  await g.page.keyboard.press('Control+t');
  await g.open(/^Alle Bilder/);
  const search = g.page.locator('#search');
  await search.fill('strand');
  await g.page.keyboard.press('Control+Tab');
  await g.page.waitForTimeout(600);
  await expect(g.page.locator('.tile')).toHaveCount(7);
  await g.page.keyboard.press('Control+Tab');
  await expect(g.page.locator('.tile')).toHaveCount(1);

  await g.page.locator('.tile img').first().click();
  await expect(g.page.locator('.shell')).toHaveAttribute('inert', '');
  await g.page.mouse.click(600, 400, { button: 'right' });
  await expect(g.page.getByRole('menu')).toBeVisible();
  await g.page.keyboard.press('Escape');
  await expect(g.page.getByRole('menu')).toHaveCount(0);
  await expect(g.page.locator('.shell')).toHaveAttribute('inert', '');
  await g.page.keyboard.press('Escape');
  await expect(g.page.locator('.shell')).not.toHaveAttribute('inert', '');
});
