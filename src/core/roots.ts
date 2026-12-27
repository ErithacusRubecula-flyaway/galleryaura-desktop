import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../shared/api.ts';
import type { FolderNode, Root } from '../shared/types.ts';
import type { Ctx } from './context.ts';
import { all, get, run, tx } from './db.ts';
import { baseName, isDir, isFile, isWithin, mapLimit, normalizePath, nowSec, samePath } from './util.ts';

export const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', '.cache', '.git', 'node_modules']);

const ROOT_SQL = `SELECT r.id, r.path, r.label, r.added_at, r.last_scanned_at,
  (SELECT count(*) FROM images i WHERE i.root_id = r.id) AS image_count FROM roots r`;

export const listRoots = (ctx: Ctx): Root[] => all<Root>(ctx.db, `${ROOT_SQL} ORDER BY r.label COLLATE NOCASE, r.id`);

export function getRoot(ctx: Ctx, id: number): Root {
  const root = get<Root>(ctx.db, `${ROOT_SQL} WHERE r.id = ?`, id);
  if (!root) throw new AppError('not_found', 'Wurzelordner nicht gefunden.');
  return root;
}

/** Index entry only. A covered path returns the parent root; a parent absorbs its child roots. */
export function insertRoot(ctx: Ctx, folder: string, label?: string): { id: number; created: boolean } {
  return tx(ctx.db, () => {
    const roots = all<{ id: number; path: string }>(ctx.db, 'SELECT id, path FROM roots ORDER BY length(path)');
    const covering = roots.find((r) => isWithin(folder, r.path));
    if (covering) return { id: covering.id, created: false };
    const id = run(ctx.db, 'INSERT INTO roots (path, label, added_at) VALUES (?, ?, ?)', folder, label || baseName(folder), nowSec()).id;
    for (const r of roots) {
      if (!isWithin(r.path, folder)) continue;
      run(ctx.db, 'UPDATE images SET root_id = ? WHERE root_id = ?', id, r.id);
      run(ctx.db, 'DELETE FROM roots WHERE id = ?', r.id);
    }
    return { id, created: true };
  });
}

export async function resolveNewRoot(raw: string): Promise<string> {
  let p = String(raw).trim().replace(/^"+|"+$/g, '');
  if (!p || !path.win32.isAbsolute(p)) throw new AppError('invalid_input', 'Bitte einen vollständigen Pfad angeben.');
  if (await isFile(p)) p = path.win32.dirname(p);
  const norm = normalizePath(p);
  if (!(await isDir(norm))) throw new AppError('not_found', `Ordner existiert nicht: ${norm}`);
  return norm;
}

interface MutableNode { name: string; path: string; direct: number; total: number; children: Map<string, MutableNode> }

async function diskFolders(root: string, limit = 4000): Promise<string[]> {
  const found: string[] = [];
  let level = [root];
  while (level.length && found.length < limit) {
    const next: string[] = [];
    await mapLimit(level, 6, async (dir) => {
      try {
        for (const e of await readdir(dir, { withFileTypes: true })) {
          if (e.isDirectory() && !SKIP_DIRS.has(e.name.toLowerCase())) next.push(path.win32.join(dir, e.name));
        }
      } catch { /* unreadable or offline */ }
    });
    found.push(...next);
    level = next;
  }
  return found;
}

export async function folderTree(ctx: Ctx): Promise<FolderNode[]> {
  const counts = all<{ root_id: number; folder_path: string; n: number }>(
    ctx.db, 'SELECT root_id, folder_path, count(*) AS n FROM images GROUP BY root_id, folder_path',
  );
  const out: FolderNode[] = [];
  for (const root of listRoots(ctx)) {
    const top: MutableNode = { name: root.label, path: root.path, direct: 0, total: 0, children: new Map() };
    const add = (folder: string, n: number) => {
      const rel = samePath(folder, root.path) || !isWithin(folder, root.path) ? '' : path.win32.relative(root.path, folder);
      let node = top;
      node.total += n;
      for (const part of rel.split('\\').filter(Boolean)) {
        let child = node.children.get(part.toLowerCase());
        if (!child) {
          child = { name: part, path: path.win32.join(node.path, part), direct: 0, total: 0, children: new Map() };
          node.children.set(part.toLowerCase(), child);
        }
        node = child;
        node.total += n;
      }
      node.direct += n;
    };
    // Empty folders on disk are listed too, so a newly created folder appears at once.
    for (const folder of await diskFolders(root.path)) add(folder, 0);
    for (const c of counts) if (c.root_id === root.id) add(c.folder_path, c.n);
    const finish = (n: MutableNode): FolderNode => ({
      name: n.name, path: n.path, root_id: root.id, direct_count: n.direct, total_count: n.total,
      children: [...n.children.values()].map(finish).sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' })),
    });
    out.push(finish(top));
  }
  return out;
}

/** Topmost folders below the roots that contain no files. */
const LEFTOVERS = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);

/** Nothing inside but empty folders and the leftovers Explorer creates by itself. */
export async function isEmptyFolder(dir: string): Promise<boolean> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory() ? !(await isEmptyFolder(path.win32.join(dir, e.name))) : !LEFTOVERS.has(e.name.toLowerCase())) return false;
  }
  return true;
}

export async function emptyFolders(ctx: Ctx): Promise<string[]> {
  const result: string[] = [];
  async function walk(dir: string, isRoot: boolean): Promise<boolean> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    let empty = true;
    const emptyChildren: string[] = [];
    for (const e of entries) {
      const full = path.win32.join(dir, e.name);
      if (e.isDirectory() && !SKIP_DIRS.has(e.name.toLowerCase())) {
        if (await walk(full, false)) emptyChildren.push(full);
        else empty = false;
      } else if (!LEFTOVERS.has(e.name.toLowerCase())) empty = false;
    }
    // The root itself is never offered.
    if (!empty || isRoot) result.push(...emptyChildren);
    return empty;
  }
  for (const root of listRoots(ctx)) await walk(root.path, true);
  return result.sort((a, b) => a.localeCompare(b, 'de'));
}
