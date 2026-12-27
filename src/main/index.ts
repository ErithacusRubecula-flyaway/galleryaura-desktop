import { appendFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog, ipcMain, nativeImage, nativeTheme, session, type WebContents } from 'electron';
import { createAura } from '../aura/index.ts';
import type { Ctx } from '../core/context.ts';
import { createCore, ensureThumb, openContext } from '../core/index.ts';
import { createMobile, setStaticDir } from '../mobile/index.ts';
import { APP_NAME } from '../shared/brand.ts';
import { type Api, AppError } from '../shared/api.ts';
import { createDesktop, existingPaths } from './desktop.ts';
import { createExtensions } from './extensions.ts';
import { registerMediaScheme, serveMedia } from './media.ts';
import { platform } from './platform.ts';
import { Windows } from './windows.ts';

const dataDir = process.env['GALLERY_DATA_DIR'] ?? join(app.getPath('appData'), APP_NAME);
app.setPath('userData', join(dataDir, 'browser'));
registerMediaScheme();

const logFile = join(dataDir, 'app.log');
const log: Ctx['log'] = (level, message, detail) => {
  const text = detail instanceof Error ? (detail.stack ?? detail.message) : detail === undefined ? '' : JSON.stringify(detail);
  try {
    if ((statSync(logFile, { throwIfNoEntry: false })?.size ?? 0) > 5_000_000) renameSync(logFile, `${logFile}.old`);
    appendFileSync(logFile, `${new Date().toISOString()} ${level} ${message} ${text}\n`);
  } catch {
    // Logging must never take the app down.
  }
};
process.on('uncaughtException', (error) => log('error', 'uncaught', error));
process.on('unhandledRejection', (error) => log('error', 'unhandled rejection', error));

const own = (target: unknown, key: string): unknown =>
  typeof target === 'object' && target !== null && Object.hasOwn(target, key) ? (target as Record<string, unknown>)[key] : undefined;

async function start(): Promise<void> {
  const ctx = openContext({ dataDir, platform, log, emit: (event, payload) => windows.send(event, payload) });
  const core = createCore(ctx);
  const windows = new Windows({
    onPipBounds: ({ collection_id }, bounds) => {
      if (collection_id != null) void Promise.resolve(core.groups.setPipBounds(collection_id, bounds)).catch((e) => log('warn', 'pip bounds', e));
    },
    onMainClose: (open) => void core.settings.savePips(open)
  });
  const aura = createAura(ctx);
  setStaticDir(join(import.meta.dirname, 'phone'));
  const mobile = createMobile(ctx);
  const desktop = createDesktop(ctx, core, windows);

  const apiFor = (sender: WebContents): Api => ({ ...core, ...aura, ...mobile, ...desktop(sender), ...createExtensions(ctx, () => apiFor(sender)) });

  /** Only our own windows may call in, and only `section.method` pairs that really exist. */
  const known = (sender: WebContents): boolean => sender.id === windows.main?.webContents.id || windows.pipOf(sender.id) !== undefined;

  const applyTheme = (theme: unknown) => (nativeTheme.themeSource = theme === 'light' || theme === 'dark' ? theme : 'system');

  ipcMain.handle('api', async (event, method: unknown, args: unknown) => {
    try {
      if (!known(event.sender) || typeof method !== 'string' || !Array.isArray(args)) throw new AppError('invalid_input', 'Ungültiger Aufruf');
      const [section = '', name = '', ...rest] = method.split('.');
      const fn = rest.length ? undefined : own(own(apiFor(event.sender), section), name);
      if (typeof fn !== 'function') throw new AppError('invalid_input', `Unbekannte Methode ${method}`);
      const value: unknown = await fn(...args);
      if (method === 'settings.setUi' && args[0] === 'theme') applyTheme(args[1]);
      return { ok: true, value };
    } catch (error) {
      if (error instanceof AppError) return { ok: false, error: { code: error.code, message: error.message, detail: error.detail } };
      log('error', `api ${String(method)}`, error);
      return { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } };
    }
  });

  ipcMain.handle('drag-out', async (event, ids: unknown) => {
    if (!known(event.sender) || !Array.isArray(ids)) return 0;
    const files = await existingPaths(core, ids.map(Number));
    if (!files.length) return 0;
    const [first] = await core.library.imagesByIds([Number(ids[0])]);
    const thumb = first ? await ensureThumb(ctx, first) : null;
    // nativeImage reads neither WebP nor odd formats reliably, so go through sharp.
    const { default: sharp } = await import('sharp');
    const png = thumb
      ? await sharp(thumb).resize(96, 96, { fit: 'inside' }).png().toBuffer()
      : await sharp({ create: { width: 32, height: 32, channels: 4, background: '#e8a33d' } }).png().toBuffer();
    event.sender.startDrag({ file: files[0]!, files, icon: nativeImage.createFromBuffer(png) });
    return files.length;
  });

  serveMedia({ image: async (id) => core.library.image(id), thumb: (image) => ensureThumb(ctx, image), aura: (key) => aura.imageFile(key) });
  // Copying text is all the pages may do. Everything else (camera, location ...) stays off.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'));

  app.on('second-instance', () => windows.focusMain());
  let closing = false;
  app.on('before-quit', () => windows.rememberPips());
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', (event) => {
    if (closing) return;
    closing = true;
    event.preventDefault();
    // A hanging network call must not keep the app from closing.
    const limit = new Promise((resolve) => setTimeout(resolve, 5000));
    void Promise.race([Promise.allSettled([mobile.shutdown(), aura.shutdown()]).then(() => core.shutdown()), limit])
      .catch((e) => log('error', 'shutdown', e))
      // A second app.quit() is ignored while the first one is still being handled.
      .finally(() => app.exit(0));
  });

  applyTheme((await core.settings.getUi())['theme']);
  await windows.openMain(APP_NAME, nativeTheme.shouldUseDarkColors);
  log('info', `started ${app.getVersion()}`);
  if ((await mobile.mobile.status()).auto_start) await mobile.mobile.start();
}

if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      log('error', 'start failed', error);
      dialog.showErrorBox(APP_NAME, error instanceof Error ? error.message : String(error));
      app.exit(1);
    });
