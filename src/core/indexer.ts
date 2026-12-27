import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../shared/api.ts';
import type { ScanStatus } from '../shared/types.ts';
import { type Ctx, IMAGE_EXTENSIONS } from './context.ts';
import { all, get, run, tx } from './db.ts';
import { computeThumbHash } from './hash.ts';
import { findRootId, relocateFile } from './paths.ts';
import { SKIP_DIRS } from './roots.ts';
import { ensureThumb, readDimensions, type ThumbSource } from './thumbs.ts';
import { errText, isDir, isWithin, mapLimit, normalizePath, nowSec, samePath, throttle, toAppError, yieldLoop } from './util.ts';

type Job = { kind: 'root'; rootId: number } | { kind: 'folder'; folder: string; recursive: boolean };

const CONCURRENCY = 6;
const BATCH = 200;

interface Known { id: number; path: string; mtime: number; size_bytes: number }
interface Found {
  known: Known | undefined;
  path: string; folder: string; name: string; ext: string;
  size: number; mtime: number; ctime: number; width: number; height: number; hash: string;
}

/** Same float as Python's st_mtime, so the thumbnail hash matches. */
const seconds = (ns: bigint): number => Number(ns / 1_000_000_000n) + Number(ns % 1_000_000_000n) * 1e-9;

export function createIndexer(ctx: Ctx) {
  const idle = (): ScanStatus => ({
    running: false, phase: 'idle', queued: 0, roots_total: 0, roots_done: 0, files_scanned: 0, files_added: 0,
    files_updated: 0, files_removed: 0, thumbs_total: 0, thumbs_done: 0, current_folder: '', error: null,
    started_at: null, finished_at: null,
  });
  let status = idle();
  let queue: Job[] = [];
  let thumbs: ThumbSource[] = [];
  let cancelled = false;
  let loop: Promise<void> = Promise.resolve();

  const snapshot = (): ScanStatus => ({ ...status, queued: queue.length });
  const notify = throttle(() => ctx.emit('scan', snapshot()));

  function enqueue(jobs: Job[]): ScanStatus {
    const fresh = jobs.filter((j) => !queue.some((q) => JSON.stringify(q) === JSON.stringify(j)));
    queue.push(...fresh);
    const begin = !status.running && queue.length > 0;
    if (begin) {
      status = { ...idle(), running: true, phase: 'scanning', started_at: nowSec() };
      cancelled = false;
    }
    status.roots_total += fresh.length;
    if (begin) loop = work();
    notify.poke();
    return snapshot();
  }

  async function work(): Promise<void> {
    await yieldLoop();
    try {
      while (!cancelled && (queue.length || thumbs.length)) {
        const job = queue.shift();
        if (job) {
          status.phase = 'scanning';
          await scanJob(job);
          status.roots_done++;
        } else {
          status.phase = 'thumbnails';
          await thumbStage();
        }
        notify.poke();
      }
      status.phase = cancelled ? 'cancelled' : 'done';
    } catch (e) {
      ctx.log('error', 'Scan abgebrochen', e);
      status.phase = 'error';
      status.error = `${toAppError(e).message} ${errText(e)}`;
      queue = [];
    }
    thumbs = [];
    status.running = false;
    status.current_folder = '';
    status.finished_at = nowSec();
    notify.poke();
    // Requests that arrived while a cancelled run was winding down.
    if (queue.length) enqueue(queue.splice(0));
  }

  /** Generates thumbnails until new scan requests arrive. */
  async function thumbStage(): Promise<void> {
    const worker = async () => {
      while (!cancelled && !queue.length) {
        const next = thumbs.shift();
        if (!next) return;
        await ensureThumb(ctx, next);
        status.thumbs_done++;
        notify.poke();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }

  async function scanJob(job: Job): Promise<void> {
    let rootId: number;
    let start: string;
    let recursive = true;
    if (job.kind === 'root') {
      const root = get<{ path: string }>(ctx.db, 'SELECT path FROM roots WHERE id = ?', job.rootId);
      if (!root) return;
      rootId = job.rootId;
      start = root.path;
    } else {
      const id = findRootId(ctx, job.folder);
      if (id === null) return;
      rootId = id;
      start = job.folder;
      recursive = job.recursive;
    }
    // An unreachable drive must never empty the index.
    let top: Dirent[];
    try {
      top = await readdir(start, { withFileTypes: true });
    } catch {
      ctx.log('warn', `Ordner nicht erreichbar, Index bleibt unverändert: ${start}`);
      return;
    }

    const rows = job.kind === 'root'
      ? all<Known>(ctx.db, 'SELECT id, path, mtime, size_bytes FROM images WHERE root_id = ?', rootId)
      : all<Known>(ctx.db, `SELECT id, path, mtime, size_bytes FROM images WHERE ${recursive ? 'path_under' : 'path_eq'}(folder_path, ?)`, start.toLowerCase());
    const unseen = new Map(rows.map((r) => [r.path.toLowerCase(), r]));
    const unreadable: string[] = [];
    let pending: Found[] = [];
    let changes = 0;

    const flush = () => {
      const batch = pending;
      pending = [];
      if (!batch.length || !get(ctx.db, 'SELECT 1 AS x FROM roots WHERE id = ?', rootId)) return;
      tx(ctx.db, () => {
        for (const f of batch) {
          if (f.known) {
            // Renamed outside the app in letter case only.
            if (f.known.path !== f.path) relocateFile(ctx, f.known.path, f.path);
            status.files_updated += run(
              ctx.db, 'UPDATE images SET size_bytes = ?, mtime = ?, ctime = ?, width = ?, height = ?, thumb_hash = ? WHERE id = ? AND path = ?',
              f.size, f.mtime, f.ctime, f.width, f.height, f.hash, f.known.id, f.path,
            ).changes;
          } else {
            status.files_added += run(
              ctx.db,
              `INSERT OR IGNORE INTO images (root_id, path, folder_path, filename, ext, size_bytes, mtime, ctime, width, height, thumb_hash)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              rootId, f.path, f.folder, f.name, f.ext, f.size, f.mtime, f.ctime, f.width, f.height, f.hash,
            ).changes;
          }
          changes++;
          thumbs.push({ path: f.path, thumb_hash: f.hash });
          status.thumbs_total++;
        }
      });
    };

    // Junctions, links and cloud placeholders: node reports them all as links, so look at what they lead to.
    // `via` holds the real folders a link was followed from; a link back into one of them would never end.
    const follow = async (dir: string, name: string, via: string[]): Promise<{ kind: 'file' } | { kind: 'dir'; via: string[] } | null> => {
      try {
        const full = path.win32.join(dir, name);
        const s = await stat(full);
        if (s.isFile()) return { kind: 'file' };
        if (!s.isDirectory()) return null;
        const [here, target] = await Promise.all([realpath(dir), realpath(full)]);
        const chain = [...via, here];
        return chain.some((c) => isWithin(c, target)) ? null : { kind: 'dir', via: chain };
      } catch {
        return null;
      }
    };
    const stack: { dir: string; entries?: Dirent[]; via: string[] }[] = [{ dir: start, entries: top, via: [] }];
    while (stack.length && !cancelled) {
      const next = stack.pop()!;
      const dir = next.dir;
      status.current_folder = dir;
      let entries = next.entries;
      if (!entries) {
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          unreadable.push(dir);
          continue;
        }
      }
      const files: Dirent[] = [];
      for (const e of entries) {
        const image = IMAGE_EXTENSIONS.has(path.win32.extname(e.name).toLowerCase());
        const link = e.isSymbolicLink() ? await follow(dir, e.name, next.via) : null;
        if (e.isDirectory() || link?.kind === 'dir') {
          if (recursive && !SKIP_DIRS.has(e.name.toLowerCase())) stack.push({ dir: path.win32.join(dir, e.name), via: link?.kind === 'dir' ? link.via : next.via });
        } else if ((e.isFile() || link) && image) files.push(e);
      }
      await mapLimit(files, CONCURRENCY, async (e) => {
        if (cancelled) return;
        const full = path.win32.join(dir, e.name);
        const key = full.toLowerCase();
        const known = unseen.get(key);
        unseen.delete(key);
        try {
          const s = await stat(full, { bigint: true });
          const size = Number(s.size);
          const mtime = seconds(s.mtimeNs);
          status.files_scanned++;
          notify.poke();
          if (known && known.path === full && Math.abs(known.mtime - mtime) < 1e-3 && known.size_bytes === size) return;
          const { width, height } = await readDimensions(full);
          pending.push({
            known, path: full, folder: dir, name: e.name, ext: path.win32.extname(e.name).toLowerCase(),
            size, mtime, ctime: seconds(s.birthtimeNs), width, height, hash: await computeThumbHash(full, mtime, size),
          });
          if (pending.length >= BATCH) flush();
        } catch (err) {
          ctx.log('warn', `Datei übersprungen: ${full}`, err);
        }
      });
      notify.poke();
    }
    flush();

    if (!cancelled && (await isDir(start))) {
      const gone: Known[] = [];
      await mapLimit([...unseen.values()], CONCURRENCY, async (r) => {
        if (unreadable.some((d) => isWithin(r.path, d))) return;
        try {
          await stat(r.path);
          // Still there: drop it only if it lies inside the scanned folder (e.g. in a skipped directory).
          if (isWithin(r.path, start)) gone.push(r);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') gone.push(r);
        }
      });
      for (let i = 0; i < gone.length; i += BATCH) {
        tx(ctx.db, () => {
          // The path check protects rows a file operation moved while we were scanning.
          for (const r of gone.slice(i, i + BATCH)) {
            const n = run(ctx.db, 'DELETE FROM images WHERE id = ? AND path = ?', r.id, r.path).changes;
            status.files_removed += n;
            changes += n;
          }
        });
        await yieldLoop();
      }
      if (job.kind === 'root') run(ctx.db, 'UPDATE roots SET last_scanned_at = ? WHERE id = ?', nowSec(), rootId);
    }
    if (changes) ctx.emit('library-changed', { reason: 'scan' });
  }

  function stop(): ScanStatus {
    cancelled = status.running;
    queue = [];
    thumbs = [];
    return snapshot();
  }
  /** Resolves when the queue is drained. */
  async function whenIdle(): Promise<void> {
    while (status.running) await loop;
  }

  return {
    start(rootIds?: number[]): ScanStatus {
      const known = all<{ id: number }>(ctx.db, 'SELECT id FROM roots ORDER BY id').map((r) => r.id);
      const ids = rootIds?.length ? known.filter((id) => rootIds.includes(id)) : known;
      return enqueue(ids.map((rootId) => ({ kind: 'root' as const, rootId })));
    },
    async startFolder(folder: string, recursive = true): Promise<ScanStatus> {
      const norm = normalizePath(folder);
      if (!(await isDir(norm))) throw new AppError('not_found', `Ordner existiert nicht: ${norm}`);
      const rootId = findRootId(ctx, norm);
      if (rootId === null) throw new AppError('invalid_input', 'Der Ordner gehört zu keinem Wurzelordner.');
      const root = get<{ path: string }>(ctx.db, 'SELECT path FROM roots WHERE id = ?', rootId)!;
      return enqueue([recursive && samePath(root.path, norm) ? { kind: 'root', rootId } : { kind: 'folder', folder: norm, recursive }]);
    },
    stop,
    status: snapshot,
    whenIdle,
    async shutdown(): Promise<void> {
      stop();
      await whenIdle();
      notify.flush();
    },
  };
}
