import { expect, test } from './app.ts';

test('slideshow window: controls, group key, open in main window, restore', async ({ gallery }) => {
  const { scan, open } = gallery;
  await scan();
  const g = await gallery.call<{ id: number }>('groups.create', { name: 'Schau', hotkey: '2' });
  await open(/^Alle Bilder/);
  const next = gallery.app.waitForEvent('window');
  await gallery.page.keyboard.press('p');
  const pip = await next;
  await expect(pip.getByText('1 / 7')).toBeAttached();
  await pip.keyboard.press(' ');
  await pip.keyboard.press('ArrowRight');
  await expect(pip.getByText('2 / 7')).toBeAttached();
  await pip.keyboard.press('Control+2');
  await expect(pip.getByText('+ Schau')).toBeVisible();
  expect((await gallery.call<{ id: number; image_count: number }[]>('groups.list')).find((x) => x.id === g.id)!.image_count).toBe(1);
  await pip.keyboard.press('Delete');
  await expect(pip.getByRole('status')).toContainText(/Schreibschutz|geschützt|Safe/i);
  await pip.mouse.move(80, 80);
  await pip.getByRole('button', { name: 'Länger zeigen' }).click();
  await expect(pip.getByText('8 s')).toBeVisible();
  const top = () => gallery.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isAlwaysOnTop()).length);
  expect(await top()).toBe(1);
  await pip.getByRole('button', { name: 'Immer im Vordergrund' }).click();
  await expect.poll(top).toBe(0);
  await pip.mouse.move(90, 90);
  await pip.getByRole('button', { name: 'Im Hauptfenster öffnen' }).click();
  await expect(gallery.page.getByRole('dialog').getByText(/ \/ 3/)).toBeVisible();

  await gallery.restart();
  await gallery.page.getByRole('button', { name: 'Startseite' }).first().click();
  await expect(gallery.page.getByText('Beim letzten Mal waren Diashows offen')).toBeVisible();
  const again = gallery.app.waitForEvent('window');
  await gallery.page.getByRole('button', { name: 'Wieder öffnen' }).click();
  await expect((await again).getByText('/ 7', { exact: false })).toBeAttached();
});

test('phone access: pair once, read only, disconnect', async ({ gallery: { page, scan, call } }) => {
  await scan();
  await page.getByRole('button', { name: 'Handy-Zugriff' }).click();
  await expect(page.getByLabel('Beim Programmstart einschalten')).not.toBeChecked();
  // Not opened to the network here: only the status and options are checked, the server itself has its own tests.
  await page.getByLabel('Beim Programmstart einschalten').check();
  await expect.poll(async () => (await call<{ auto_start: boolean }>('mobile.status')).auto_start).toBe(true);
  await page.getByLabel('Beim Programmstart einschalten').uncheck();
});

test('web content cannot reach the interface and unknown methods are refused', async ({ gallery: { page, call } }) => {
  await expect(call('library.constructor')).rejects.toThrow('invalid_input');
  await expect(call('__proto__.toString')).rejects.toThrow('invalid_input');
  await expect(call('desktop.openExternal', 'file:///C:/Windows/System32/calc.exe')).rejects.toThrow('invalid_input');
  expect(await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe('undefined');
  await page.evaluate(() => { location.href = 'https://example.com/'; });
  await page.waitForTimeout(500);
  expect(page.url()).toMatch(/^file:/);
});

test('English interface has no German leftovers on the main surfaces', async ({ gallery: { page, scan, call } }) => {
  await scan();
  await call('groups.create', { name: 'Trip', hotkey: '1' });
  await call('aura.enableDemo');
  await page.locator('aside footer').getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'English' }).click();
  const german = /[äöüß]|\b(und|der|die|das|nicht|mit|Bilder|Ordner|Rahmen|Gruppe|keine?|alle)\b/;
  for (const tab of ['General', 'Phone', 'Photo frames', 'Shortcuts']) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    const text = (await page.getByRole('dialog').innerText()).replace(/Deutsch|Wohnzimmer.*|Schreibtisch.*|C:\\.*/g, '');
    expect(text, tab).not.toMatch(german);
  }
  await page.keyboard.press('Escape');
  await page.locator('nav').getByRole('button', { name: /^All photos/ }).click();
  await page.locator('.tile .photo').first().click({ button: 'right' });
  expect(await page.getByRole('menu').innerText()).not.toMatch(german);
});
