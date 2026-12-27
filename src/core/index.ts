import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { CoreApi, Emit } from '../shared/api.ts';
import { flushBackup, importBackupPayload, listBackups, startupBackup, writeBackupFile } from './backup.ts';
import type { Ctx, Dirs, Platform } from './context.ts';
import { openDatabase, run } from './db.ts';
import { createDuplicates } from './duplicates.ts';
import { createFileOps } from './fileops.ts';
import { groupsApi } from './groups.ts';
import { libraryImagesApi } from './images.ts';
import { createIndexer } from './indexer.ts';
import { importLegacyDb } from './legacy.ts';
import { emptyFolders, folderTree, getRoot, insertRoot, listRoots, resolveNewRoot } from './roots.ts';
import { settingsApi } from './settings.ts';
import { toAppError } from './util.ts';

export { buildBackupPayload } from './backup.ts';
export { blake2bFileHex, blake2bHex, computeThumbHash } from './hash.ts';
export { buildCollectionWhere, type WhereClause } from './images.ts';
export { getSetting, isSafeMode, setSetting } from './settings.ts';
export { ensurePreview, ensureThumb, type ThumbSource } from './thumbs.ts';

export function openContext(opts: { dataDir: string; platform: Platform; emit?: Emit; log?: Ctx['log'] }): Ctx {
  const data = path.resolve(opts.dataDir);
  const dirs: Dirs = {
    data,
    db: path.join(data, 'gallery.db'),
    thumbs: path.join(data, 'thumbs'),
    mobilePreviews: path.join(data, 'mobile-previews'),
    auraThumbs: path.join(data, 'aura-thumbs'),
    backups: path.join(data, 'backups'),
  };
  for (const dir of [data, dirs.thumbs, dirs.mobilePreviews, dirs.auraThumbs, dirs.backups]) mkdirSync(dir, { recursive: true });
  return {
    db: openDatabase(dirs.db),
    dirs,
    platform: opts.platform,
    emit: opts.emit ?? (() => {}),
    log: opts.log ?? ((level, message, detail) => console[level](message, detail ?? '')),
  };
}

/** Every error leaving the core is an AppError. Methods stay own properties of their section. */
function guard<T extends object>(api: T): T {
  const out: Record<string, unknown> = {};
  for (const [section, methods] of Object.entries(api as Record<string, Record<string, (...a: unknown[]) => unknown>>)) {
    out[section] = Object.fromEntries(
      Object.entries(methods).map(([name, fn]) => [name, (...args: unknown[]) => {
        try {
          const result = fn(...args);
          return result instanceof Promise ? result.catch((e) => Promise.reject(toAppError(e))) : result;
        } catch (e) {
          throw toAppError(e);
        }
      }]),
    );
  }
  return out as T;
}

export function createCore(ctx: Ctx): CoreApi & { shutdown(): Promise<void> } {
  const indexer = createIndexer(ctx);
  const duplicates = createDuplicates(ctx);
  const { exportGroup, ...files } = createFileOps(ctx, (folder) => {
    void indexer.startFolder(folder).catch((e) => ctx.log('warn', `Scan nach Export fehlgeschlagen: ${folder}`, e));
  });
  const startup = setImmediate(() => {
    try {
      startupBackup(ctx);
    } catch (e) {
      ctx.log('warn', 'Sicherung beim Start fehlgeschlagen', e);
    }
  });

  const api: CoreApi = {
    library: {
      ...libraryImagesApi(ctx),
      roots: () => listRoots(ctx),
      tree: () => folderTree(ctx),
      async addRoot(raw, opts) {
        const folder = await resolveNewRoot(raw);
        const { id } = insertRoot(ctx, folder, opts?.label);
        ctx.emit('library-changed', { reason: 'root-added' });
        if (opts?.autoScan !== false) indexer.start([id]);
        return getRoot(ctx, id);
      },
      removeRoot(rootId) {
        getRoot(ctx, rootId);
        run(ctx.db, 'DELETE FROM roots WHERE id = ?', rootId);
        ctx.emit('library-changed', { reason: 'root-removed' });
      },
    },
    scan: {
      start: (rootIds) => indexer.start(rootIds),
      startFolder: (folder, recursive) => indexer.startFolder(folder, recursive),
      stop: () => indexer.stop(),
      status: () => indexer.status(),
    },
    groups: { ...groupsApi(ctx), exportTo: exportGroup },
    files: { ...files, emptyFolders: () => emptyFolders(ctx) },
    duplicates: {
      start: (o) => duplicates.start(o),
      stop: () => duplicates.stop(),
      status: () => duplicates.status(),
    },
    settings: settingsApi(ctx),
    backup: {
      save: () => ({ path: writeBackupFile(ctx, 'manual') }),
      list: () => listBackups(ctx),
      importPayload: (payload) => importBackupPayload(ctx, payload),
      importLegacyDb: (dbPath) => importLegacyDb(ctx, dbPath),
    },
  };

  let closed: Promise<void> | null = null;
  return {
    ...guard(api),
    shutdown() {
      closed ??= (async () => {
        clearImmediate(startup);
        await Promise.all([indexer.shutdown(), duplicates.shutdown()]);
        flushBackup(ctx);
        ctx.db.close();
      })();
      return closed;
    },
  };
}
