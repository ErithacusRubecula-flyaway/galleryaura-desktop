import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../shared/api.ts';
import type { DiskFile, MoveAction, MovePreflight, MoveResult, UndoResult } from '../shared/types.ts';
import { scheduleBackup } from './backup.ts';
import { type Ctx, IMAGE_EXTENSIONS } from './context.ts';
import { all, get, run, tx } from './db.ts';
import { getGroup } from './groups.ts';
import { blake2bFileHex } from './hash.ts';
import { buildCollectionWhere } from './images.ts';
import { findRootId, relocateFile, relocateFolder } from './paths.ts';
import { isEmptyFolder } from './roots.ts';
import { requireWritable } from './settings.ts';
import { readDimensions } from './thumbs.ts';
import { errText, isDir, isFile, normalizePath, nowSec, samePath, statOrNull } from './util.ts';

/** Replaceable in tests to simulate another drive. */
export const fsOps = { rename, copyFile };

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
const FORBIDDEN = /[<>:"/\\|?*\x00-\x1f]/;

export function validateName(name: string): string {
  const clean = String(name ?? '').trim();
  if (!clean || clean === '.' || clean === '..' || FORBIDDEN.test(clean) || clean.endsWith('.') || RESERVED.test(clean)) {
    throw new AppError('invalid_name', 'Ungültiger Name (nicht erlaubt: < > : " / \\ | ? *).');
  }
  return clean;
}

const OTHER_IMAGE_EXTENSIONS = new Set(['.tif', '.tiff', '.heic', '.heif', '.avif', '.jfif']);

/** A rename never changes the file type: a missing or different extension becomes the original one. */
export function keepExtension(newName: string, oldName: string): string {
  const oldExt = path.win32.extname(oldName);
  const newExt = path.win32.extname(newName);
  const lower = newExt.toLowerCase();
  if (lower === oldExt.toLowerCase()) return newName;
  const stem = IMAGE_EXTENSIONS.has(lower) || OTHER_IMAGE_EXTENSIONS.has(lower) ? newName.slice(0, -newExt.length) : newName;
  return path.win32.extname(stem).toLowerCase() === oldExt.toLowerCase() ? stem : stem + oldExt;
}

/** True when both paths reach one physical file (e.g. drive letter and UNC path). */
async function sameEntry(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]);
    return x.ino !== 0n && x.ino === y.ino && x.dev === y.dev && x.nlink === 1n;
  } catch {
    return false;
  }
}

/** Never overwrites. Across drives: copy, compare size, then recycle the source; on failure the source stays. */
export async function moveFile(ctx: Ctx, src: string, dst: string): Promise<void> {
  if (!samePath(src, dst) && (await statOrNull(dst))) throw new AppError('exists', `Ziel existiert bereits: ${dst}`);
  try {
    await fsOps.rename(src, dst);
    return;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
  }
  const tmp = `${dst}.${randomUUID().slice(0, 8)}.part`;
  let placed = false;
  try {
    const source = await stat(src);
    await fsOps.copyFile(src, tmp);
    await utimes(tmp, source.atime, source.mtime);
    if ((await stat(tmp)).size !== source.size) throw new AppError('io', 'Die Kopie ist unvollständig, die Quelle bleibt erhalten.');
    await rename(tmp, dst);
    placed = true;
    await ctx.platform.trash(src);
  } catch (e) {
    // Only our own copy is removed, and only while the source still exists.
    if (await isFile(src)) await rm(placed ? dst : tmp, { force: true }).catch(() => {});
    throw e;
  }
}

async function uniquePath(folder: string, filename: string): Promise<string> {
  const ext = path.win32.extname(filename);
  const stem = filename.slice(0, filename.length - ext.length);
  let candidate = path.win32.join(folder, filename);
  for (let n = 2; await statOrNull(candidate); n++) candidate = path.win32.join(folder, `${stem} (${n})${ext}`);
  return candidate;
}

async function identical(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([stat(a), stat(b)]);
  return x.size === y.size && (await blake2bFileHex(a)) === (await blake2bFileHex(b));
}

interface Row { id: number; path: string; folder_path: string; filename: string; width: number; height: number }

export function createFileOps(ctx: Ctx, rescan: (folder: string) => void) {
  // File operations run one after the other; safe mode is checked for each of them.
  let chain: Promise<unknown> = Promise.resolve();
  const writable = <T>(fn: () => Promise<T>): Promise<T> => {
    const task = async () => {
      requireWritable(ctx);
      return fn();
    };
    const next = chain.then(task, task);
    chain = next.catch(() => {});
    return next;
  };

  const changed = (reason: string) => {
    scheduleBackup(ctx);
    ctx.emit('library-changed', { reason });
  };
  const imageRow = (id: number) => get<Row>(ctx.db, 'SELECT id, path, folder_path, filename, width, height FROM images WHERE id = ?', id);
  const existingDir = async (folder: string): Promise<string> => {
    const norm = normalizePath(folder);
    if (!(await isDir(norm))) throw new AppError('not_found', `Ordner existiert nicht: ${norm}`);
    return norm;
  };
  const libraryFolder = async (folder: string): Promise<string> => {
    const norm = await existingDir(folder);
    if (path.win32.parse(norm).root === norm || findRootId(ctx, norm) === null) {
      throw new AppError('invalid_input', 'Nur Ordner innerhalb eines Wurzelordners können geändert werden.');
    }
    return norm;
  };
  const record = (batch: string, type: string, src: string, dst: string) =>
    run(ctx.db, 'INSERT INTO file_operations (batch_id, op_type, src_path, dst_path, created_at) VALUES (?, ?, ?, ?, ?)', batch, type, src, dst, nowSec());
  const newBatch = () => randomUUID().replaceAll('-', '').slice(0, 12);

  /** Moves one file and its index entry; if the database fails the file goes back. */
  async function moveIndexed(src: string, dst: string, batch: string, type: 'move' | 'rename', also?: () => void): Promise<void> {
    await moveFile(ctx, src, dst);
    try {
      tx(ctx.db, () => {
        relocateFile(ctx, src, dst);
        record(batch, type, src, dst);
        also?.();
      });
    } catch (e) {
      await moveFile(ctx, dst, src).catch((back) => ctx.log('error', `Datei liegt jetzt unter ${dst}, Index nicht aktualisiert`, back));
      throw e;
    }
  }

  /**
   * Puts `src` in the place of `dst`. The new photo is brought next to the old one first, so the old one
   * only goes to the recycle bin once nothing but a rename is left to do.
   */
  async function replaceIndexed(src: string, dst: string, batch: string): Promise<void> {
    const ext = path.win32.extname(dst);
    const waiting = `${dst.slice(0, dst.length - ext.length)}.${randomUUID().slice(0, 8)}${ext}`;
    await moveFile(ctx, src, waiting);
    try {
      await ctx.platform.trash(dst);
    } catch (e) {
      await moveFile(ctx, waiting, src);
      throw e;
    }
    run(ctx.db, 'DELETE FROM images WHERE path_eq(path, ?)', dst.toLowerCase());
    try {
      await moveFile(ctx, waiting, dst);
    } catch (e) {
      await moveFile(ctx, waiting, src);
      throw e;
    }
    tx(ctx.db, () => {
      relocateFile(ctx, src, dst);
      record(batch, 'move', src, dst);
    });
  }

  /** The copy that stays takes over favourite and groups of the one that goes. */
  function inherit(from: Row, to: string): void {
    const kept = get<{ path: string }>(ctx.db, 'SELECT path FROM images WHERE path_eq(path, ?)', to.toLowerCase())?.path ?? to;
    run(ctx.db, 'INSERT OR IGNORE INTO collection_images (collection_id, image_path, added_at) SELECT collection_id, ?, added_at FROM collection_images WHERE image_path = ?', kept, from.path);
    run(ctx.db, 'UPDATE images SET is_favorite = 1 WHERE path = ? AND EXISTS (SELECT 1 FROM images WHERE id = ? AND is_favorite = 1)', kept, from.id);
  }

  async function describe(file: string): Promise<DiskFile> {
    const s = await stat(file);
    const row = get<Row>(ctx.db, 'SELECT id, path, folder_path, filename, width, height FROM images WHERE path = ?', file);
    const dims = row ?? (await readDimensions(file));
    return {
      id: row?.id ?? null, path: file, filename: row?.filename ?? path.win32.basename(file),
      size_bytes: s.size, width: dims.width, height: dims.height, mtime: s.mtimeMs / 1000,
    };
  }

  return {
    preflightMove: (imageIds: number[], targetFolder: string): Promise<MovePreflight> =>
      writable(async () => {
        const target = await existingDir(targetFolder);
        const result: MovePreflight = { target_folder: target, ready: [], conflicts: [], same_folder: 0, missing: 0 };
        for (const id of imageIds) {
          const row = imageRow(id);
          if (!row || !(await isFile(row.path))) {
            result.missing++;
            continue;
          }
          const dst = path.win32.join(target, row.filename);
          if (samePath(row.path, dst) || (await sameEntry(row.path, dst))) {
            result.same_folder++;
          } else if (!(await statOrNull(dst))) {
            result.ready.push({ image_id: id, filename: row.filename, src_path: row.path, dst_path: dst });
          } else {
            const source = await describe(row.path);
            const other = await describe(dst);
            const sameSize = source.size_bytes === other.size_bytes;
            const exact = sameSize && (await identical(row.path, dst).catch(() => false));
            result.conflicts.push({ image_id: id, is_exact_duplicate: exact, same_size: sameSize, source, target: other });
          }
        }
        return result;
      }),

    executeMove: (actions: MoveAction[], targetFolder: string): Promise<MoveResult> =>
      writable(async () => {
        const target = await existingDir(targetFolder);
        const result: MoveResult = { batch_id: newBatch(), moved: 0, replaced: 0, trashed: 0, skipped: 0, errors: [] };
        const placed = new Set<string>();
        for (const action of actions) {
          if (action.resolution === 'skip') {
            result.skipped++;
            continue;
          }
          const row = imageRow(action.image_id);
          if (!row) continue;
          try {
            if (!(await isFile(row.path))) throw new AppError('not_found', 'Quelldatei fehlt.');
            let dst = path.win32.join(target, row.filename);
            if (samePath(row.path, dst) || (await sameEntry(row.path, dst))) {
              result.skipped++;
              continue;
            }
            const occupied = !!(await statOrNull(dst));
            if (action.resolution === 'trash_source') {
              if (!occupied) throw new AppError('not_found', 'Im Ziel liegt keine gleichnamige Datei mehr, die Quelle bleibt erhalten.');
              await ctx.platform.trash(row.path);
              tx(ctx.db, () => {
                inherit(row, dst);
                run(ctx.db, 'DELETE FROM images WHERE id = ?', row.id);
              });
              result.trashed++;
              continue;
            }
            if (occupied) {
              // Two photos of one move never replace each other.
              if (action.resolution === 'replace' && !placed.has(dst.toLowerCase())) {
                if (!(await isFile(dst))) throw new AppError('exists', 'Im Ziel liegt ein Ordner mit diesem Namen.');
                await replaceIndexed(row.path, dst, result.batch_id);
                placed.add(dst.toLowerCase());
                result.replaced++;
                continue;
              }
              if (action.resolution === 'rename' || action.resolution === 'replace') dst = await uniquePath(target, row.filename);
              else {
                result.skipped++;
                continue;
              }
            }
            await moveIndexed(row.path, dst, result.batch_id, 'move');
            placed.add(dst.toLowerCase());
            result.moved++;
          } catch (e) {
            result.errors.push(`${row.filename}: ${errText(e)}`);
          }
        }
        if (result.moved || result.replaced || result.trashed) changed('move');
        return result;
      }),

    trash: (imageIds: number[]) =>
      writable(async () => {
        const result = { trashed: 0, errors: [] as string[] };
        for (const id of imageIds) {
          const row = imageRow(id);
          if (!row) continue;
          try {
            if (await statOrNull(row.path)) await ctx.platform.trash(row.path);
            else {
              // Missing because the drive is disconnected: keep the entry.
              const root = get<{ path: string }>(ctx.db, 'SELECT r.path FROM roots r JOIN images i ON i.root_id = r.id WHERE i.id = ?', id);
              if (root && !(await isDir(root.path))) throw new AppError('io', 'Laufwerk nicht erreichbar.');
            }
            run(ctx.db, 'DELETE FROM images WHERE id = ?', id);
            result.trashed++;
          } catch (e) {
            result.errors.push(`${row.filename}: ${errText(e)}`);
          }
        }
        if (result.trashed) changed('trash');
        return result;
      }),

    rename: (imageId: number, newFilename: string) =>
      writable(async () => {
        const requested = validateName(newFilename);
        const row = imageRow(imageId);
        if (!row) throw new AppError('not_found', 'Bild nicht gefunden.');
        if (!(await isFile(row.path))) throw new AppError('not_found', 'Die Datei existiert nicht mehr.');
        const name = validateName(keepExtension(requested, row.filename));
        const dst = path.win32.join(row.folder_path, name);
        if (dst === row.path) return { id: imageId, path: row.path, filename: row.filename };
        if (!samePath(dst, row.path) && (await statOrNull(dst))) {
          throw new AppError('exists', `Eine Datei namens '${name}' existiert bereits.`);
        }
        await moveIndexed(row.path, dst, newBatch(), 'rename');
        changed('rename');
        return { id: imageId, path: dst, filename: name };
      }),

    undo: (): Promise<UndoResult> =>
      writable(async () => {
        const last = get<{ batch_id: string }>(ctx.db, 'SELECT batch_id FROM file_operations WHERE undone = 0 ORDER BY id DESC LIMIT 1');
        if (!last) return { undone: 0, batch_id: null, errors: [] };
        const ops = all<{ id: number; op_type: string; src_path: string; dst_path: string }>(
          ctx.db, 'SELECT * FROM file_operations WHERE batch_id = ? AND undone = 0 ORDER BY id DESC', last.batch_id,
        );
        const result: UndoResult = { undone: 0, batch_id: last.batch_id, errors: [] };
        for (const op of ops) {
          const src = op.src_path;
          const dst = op.dst_path;
          let settled = true;
          try {
            const folder = op.op_type === 'rename_folder';
            if (!(await (folder ? isDir(dst) : isFile(dst)))) throw new AppError('not_found', `Nicht mehr vorhanden: ${dst}`);
            // After a change of letter case only, the old path "exists" too.
            if (!samePath(src, dst) && (await statOrNull(src))) throw new AppError('exists', `Ursprungspfad ist belegt: ${src}`);
            if (folder) {
              await fsOps.rename(dst, src);
              try {
                relocateFolder(ctx, dst, src);
              } catch (e) {
                await fsOps.rename(src, dst);
                throw e;
              }
            } else {
              await mkdir(path.win32.dirname(src), { recursive: true });
              await moveFile(ctx, dst, src);
              try {
                relocateFile(ctx, dst, src);
              } catch (e) {
                await moveFile(ctx, src, dst);
                throw e;
              }
            }
            result.undone++;
          } catch (e) {
            result.errors.push(errText(e));
            // A file that is only locked for the moment can be brought back with the next try.
            settled = e instanceof AppError;
          }
          if (settled) run(ctx.db, 'UPDATE file_operations SET undone = 1 WHERE id = ?', op.id);
        }
        if (result.undone) {
          changed('undo');
          ctx.emit('groups-changed', null);
        }
        return result;
      }),

    createFolder: (parent: string, name: string) =>
      writable(async () => {
        const clean = validateName(name);
        const target = path.win32.join(await existingDir(parent), clean);
        if (await statOrNull(target)) throw new AppError('exists', `'${clean}' existiert bereits.`);
        await mkdir(target);
        ctx.emit('library-changed', { reason: 'folder' });
        return { path: target, name: clean };
      }),

    renameFolder: (folder: string, newName: string) =>
      writable(async () => {
        const clean = validateName(newName);
        const src = await libraryFolder(folder);
        const dst = path.win32.join(path.win32.dirname(src), clean);
        if (dst === src) return { old_path: src, new_path: dst };
        if (!samePath(src, dst) && (await statOrNull(dst))) throw new AppError('exists', `'${clean}' existiert bereits.`);
        await fsOps.rename(src, dst);
        try {
          tx(ctx.db, () => {
            relocateFolder(ctx, src, dst);
            record(newBatch(), 'rename_folder', src, dst);
          });
        } catch (e) {
          await fsOps.rename(dst, src);
          throw e;
        }
        changed('rename-folder');
        ctx.emit('groups-changed', null);
        return { old_path: src, new_path: dst };
      }),

    trashFolder: (folder: string, onlyIfEmpty = false) =>
      writable(async () => {
        const norm = await libraryFolder(folder);
        if (onlyIfEmpty && !(await isEmptyFolder(norm))) throw new AppError('exists', 'Der Ordner ist nicht mehr leer.');
        await ctx.platform.trash(norm);
        const removed = tx(ctx.db, () => {
          const n = run(ctx.db, 'DELETE FROM images WHERE path_under(folder_path, ?)', norm.toLowerCase()).changes;
          run(ctx.db, 'DELETE FROM roots WHERE path_under(path, ?)', norm.toLowerCase());
          return n;
        });
        changed('trash-folder');
        ctx.emit('groups-changed', null);
        return { images_removed: removed };
      }),

    exportGroup: (id: number, folder: string, mode: 'copy' | 'move') =>
      writable(async () => {
        const target = await existingDir(folder);
        const where = buildCollectionWhere(getGroup(ctx, id));
        const rows = all<Row>(ctx.db, `SELECT i.id, i.path, i.folder_path, i.filename FROM images i WHERE ${where.sql} ORDER BY i.path`, ...where.params);
        const result = { done: 0, errors: [] as string[] };
        const batch = newBatch();
        for (const row of rows) {
          try {
            if (!(await isFile(row.path))) throw new AppError('not_found', 'Quelldatei fehlt.');
            const plain = path.win32.join(target, row.filename);
            if (samePath(row.path, plain) || (await sameEntry(row.path, plain))) {
              result.done++;
              continue;
            }
            if (mode === 'copy') {
              const present = (await isFile(plain)) && (await identical(row.path, plain));
              if (!present) await copyFile(row.path, await uniquePath(target, row.filename), constants.COPYFILE_EXCL);
            } else {
              const dst = await uniquePath(target, row.filename);
              // Members through a linked folder stay members after leaving that folder.
              await moveIndexed(row.path, dst, batch, 'move', () => {
                run(ctx.db, 'INSERT OR IGNORE INTO collection_images (collection_id, image_path, added_at) VALUES (?, ?, ?)', id, dst, nowSec());
              });
            }
            result.done++;
          } catch (e) {
            result.errors.push(`${row.filename}: ${errText(e)}`);
          }
        }
        if (result.done) {
          changed('export');
          ctx.emit('groups-changed', null);
          if (mode === 'copy' && findRootId(ctx, target) !== null) rescan(target);
        }
        return result;
      }),
  };
}
