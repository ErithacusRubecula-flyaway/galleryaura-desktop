import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { app, dialog, shell, type WebContents } from 'electron';
import { AppError, type CoreApi, type DesktopApi } from '../shared/api.ts';
import type { ImageItem, PipConfig } from '../shared/types.ts';
import type { Ctx } from '../core/context.ts';
import { copyFilesToClipboard } from './clipboard.ts';
import type { Windows } from './windows.ts';

const PIP_LIMIT = 20_000;

/** The current order of a slideshow: explicit selection, group, or the view it was started from. */
export async function pipItems(core: CoreApi, config: PipConfig): Promise<ImageItem[]> {
  let ids: number[];
  if (config.image_ids?.length) ids = config.image_ids;
  else {
    const sort = { sort_by: config.sort_by ?? 'name', sort_order: config.sort_order ?? 'asc' } as const;
    ids = await core.library.imageIds(
      config.collection_id != null ? { view: 'collection', collection_id: config.collection_id, ...sort } : { ...config.query, ...sort }
    );
  }
  ids = [...ids];
  if (config.mode === 'shuffle') {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    }
  }
  return core.library.imagesByIds(ids.slice(0, PIP_LIMIT));
}

export async function existingPaths(core: CoreApi, ids: number[]): Promise<string[]> {
  const items = await core.library.imagesByIds(ids);
  return [...new Set(items.map((i) => i.path))].filter((p) => existsSync(p));
}

export function createDesktop(ctx: Ctx, core: CoreApi, windows: Windows): (sender: WebContents) => DesktopApi {
  const openPip = async (config: PipConfig): Promise<string> => {
    let start = config;
    if (config.collection_id != null && config.x == null) {
      const group = (await core.groups.list()).find((g) => g.id === config.collection_id);
      if (group) start = { ...config, x: group.pip_x, y: group.pip_y, width: group.pip_width, height: group.pip_height };
    }
    return windows.openPip(start, await pipItems(core, start));
  };

  const openFolder = async (folder: string): Promise<void> => {
    const info = await stat(folder).catch(() => null);
    if (!info?.isDirectory()) throw new AppError('not_found', 'Ordner existiert nicht', folder);
    const problem = await shell.openPath(folder);
    if (problem) throw new AppError('io', problem);
  };

  return (sender) => {
    const pip = () => {
      const hit = windows.pipOf(sender.id);
      if (!hit) throw new AppError('not_found', 'Kein Diashow-Fenster');
      return hit;
    };
    const mainWindow = () => {
      if (!windows.main) throw new AppError('not_found', 'Hauptfenster nicht verfügbar');
      return windows.main;
    };

    return {
      desktop: {
        async pickFolder(title) {
          const result = await dialog.showOpenDialog(mainWindow(), { ...(title ? { title } : {}), properties: ['openDirectory', 'createDirectory'] });
          return result.filePaths[0] ?? null;
        },
        async pickFile(kind) {
          const backup = kind === 'backup';
          const result = await dialog.showOpenDialog(mainWindow(), {
            ...(backup ? { defaultPath: ctx.dirs.backups } : {}),
            filters: [backup ? { name: 'Backup', extensions: ['json'] } : { name: 'gallery_index.db', extensions: ['db'] }],
            properties: ['openFile']
          });
          return result.filePaths[0] ?? null;
        },
        async readBackupFile(path) {
          if (!path.toLowerCase().endsWith('.json')) throw new AppError('invalid_input', 'Keine JSON-Datei');
          if ((await stat(path)).size > 200 * 1024 * 1024) throw new AppError('invalid_input', 'Datei ist zu groß');
          try {
            return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as unknown;
          } catch {
            throw new AppError('invalid_input', 'Datei ist kein gültiges Backup');
          }
        },
        openBackupFolder: () => openFolder(ctx.dirs.backups),
        async reveal(imageId) {
          const { path } = await core.library.image(imageId);
          if (!existsSync(path)) throw new AppError('not_found', 'Datei existiert nicht', path);
          shell.showItemInFolder(path);
        },
        revealFolder: openFolder,
        openPath: openFolder,
        async copyFiles(imageIds) {
          const paths = await existingPaths(core, imageIds);
          if (!paths.length) throw new AppError('not_found', 'Keine vorhandenen Dateien gefunden');
          await copyFilesToClipboard(paths);
          return { count: paths.length };
        },
        async openExternal(url) {
          if (!/^(https:\/\/|mailto:)/i.test(url)) throw new AppError('invalid_input', 'Nur https und mailto');
          await shell.openExternal(url);
        },
        toggleFullscreen() {
          const next = !mainWindow().isFullScreen();
          mainWindow().setFullScreen(next);
          return next;
        },
        exitFullscreen() {
          const was = mainWindow().isFullScreen();
          mainWindow().setFullScreen(false);
          return was;
        },
        openPip: async (config) => ({ window_id: await openPip(config) }),
        listPips: () => [...windows.pips.keys()],
        async restorePips() {
          const { saved_pips } = await core.settings.session();
          for (const config of saved_pips) await openPip(config);
          await core.settings.savePips([]);
          return saved_pips.length;
        },
        clearSavedPips: () => core.settings.savePips([]),
        logError: (message) => ctx.log('error', 'renderer', String(message).slice(0, 4000)),
        appInfo: () => ({ version: app.getVersion(), dataDir: ctx.dirs.data, electron: process.versions.electron })
      },
      pip: {
        config: () => ({ ...pip().config, items: pip().items }),
        toggleOnTop() {
          const { window } = pip();
          const next = !window.isAlwaysOnTop();
          window.setAlwaysOnTop(next, 'screen-saver');
          return next;
        },
        position() {
          const [x = 0, y = 0] = pip().window.getPosition();
          return { x, y };
        },
        moveTo(x, y) {
          const { window } = pip();
          // Passing the size too avoids the creeping growth Windows shows with display scaling.
          const { width, height } = window.getBounds();
          window.setBounds({ x: Math.round(x), y: Math.round(y), width, height });
        },
        setInterval(seconds) {
          pip().config.interval_seconds = Math.min(3600, Math.max(0.5, seconds));
        },
        openInMain(imageId) {
          windows.focusMain();
          windows.main?.webContents.send('event', 'open-image', { image_id: imageId });
        },
        close: () => pip().window.close()
      }
    };
  };
}
