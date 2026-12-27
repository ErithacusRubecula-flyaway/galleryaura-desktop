/** Read-only queries for the phone. No file system paths ever leave this module's JSON results. */
import { createHash } from 'node:crypto';
import { basename, join, normalize, parse, relative, sep } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { dirPrefix } from '../core/util.ts';

export type Row = Record<string, any>;
export type CollectionWhere = (row: Row) => { sql: string; params: SQLInputValue[] };

/** The SQL functions the core's collection filter needs, for the phone server's own connection. */
export function registerPathFunctions(db: DatabaseSync): void {
  const low = (value: unknown) => String(value ?? '').toLowerCase();
  db.function('path_eq', { deterministic: true }, (path, dir) => (low(path) === dir ? 1 : 0));
  db.function('path_under', { deterministic: true }, (path, dir) => {
    const text = low(path);
    return text === dir || text.startsWith(dirPrefix(String(dir))) ? 1 : 0;
  });
}

export function normalizeFolder(path: string): string {
  let norm = normalize(path);
  if (/^[A-Za-z]:$/.test(norm)) norm += '\\';
  while (norm.length > parse(norm).root.length && (norm.endsWith('\\') || norm.endsWith('/'))) norm = norm.slice(0, -1);
  return norm;
}

export const folderId = (path: string): string =>
  createHash('sha256').update(normalizeFolder(path).toLowerCase()).digest('hex').slice(0, 12);

const looksLikePath = (text: string) => /:[\\/]|^\\\\|^\//.test(text);
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

function folderName(path: string, rootLabels: Map<string, string>): string {
  const norm = normalizeFolder(path);
  const label = rootLabels.get(norm.toLowerCase());
  if (label && !looksLikePath(label)) return label;
  const base = basename(norm);
  return base && !base.endsWith(':') && !looksLikePath(base) ? base : 'Ordner';
}

interface Node {
  id: string;
  name: string;
  path: string;
  parentId: string | null;
  direct: number;
  total: number;
  cover: number | null;
  children: Map<string, Node>;
}

interface Index {
  roots: Node[];
  byId: Map<string, Node>;
  labels: Map<string, string>;
}

/** The folder tree purely from the database, without reading directories. */
function folderIndex(db: DatabaseSync): Index {
  const roots = db.prepare('SELECT id, path, label FROM roots ORDER BY label COLLATE NOCASE').all() as Row[];
  const folders = db
    .prepare('SELECT root_id, folder_path, COUNT(*) AS cnt, id AS cover_id, MAX(mtime) FROM images GROUP BY root_id, folder_path')
    .all() as Row[];
  const byId = new Map<string, Node>();
  const labels = new Map<string, string>();
  const node = (name: string, path: string, parentId: string | null): Node => {
    const created: Node = { id: folderId(path), name, path, parentId, direct: 0, total: 0, cover: null, children: new Map() };
    byId.set(created.id, created);
    return created;
  };

  const rootNodes = roots.map((root) => {
    const path = normalizeFolder(String(root.path));
    let label = String(root.label ?? '').trim();
    if (!label || looksLikePath(label)) label = folderName(path, new Map());
    labels.set(path.toLowerCase(), label);
    const top = node(label, path, null);
    for (const folder of folders.filter((f) => f.root_id === root.id)) {
      const count = Number(folder.cnt);
      const cover = Number(folder.cover_id);
      const rel = relative(path, normalizeFolder(String(folder.folder_path)));
      let current = top;
      current.total += count;
      current.cover ??= cover;
      if (rel && !rel.startsWith('..') && !parse(rel).root) {
        let acc = path;
        for (const part of rel.split(sep).filter(Boolean)) {
          acc = join(acc, part);
          let child = current.children.get(part.toLowerCase());
          if (!child) {
            child = node(part, acc, current.id);
            current.children.set(part.toLowerCase(), child);
          }
          current = child;
          current.total += count;
          current.cover ??= cover;
        }
        current.cover = cover;
      }
      current.direct += count;
    }
    return top;
  });
  return { roots: rootNodes, byId, labels };
}

const sortedChildren = (n: Node) =>
  [...n.children.values()].sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));

const card = (n: Node) => ({
  id: n.id,
  name: n.name,
  image_count: n.direct,
  total_count: n.total,
  subfolder_count: n.children.size,
  cover_image_id: n.cover
});

const count = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
  Number((db.prepare(sql).get(...params) as Row).n);

export function info(db: DatabaseSync) {
  return {
    total_images: count(db, 'SELECT COUNT(*) AS n FROM images'),
    total_folders: count(db, 'SELECT COUNT(DISTINCT folder_path) AS n FROM images'),
    total_favorites: count(db, 'SELECT COUNT(*) AS n FROM images WHERE is_favorite = 1'),
    total_collections: count(db, 'SELECT COUNT(*) AS n FROM collections'),
    read_only: true
  };
}

/** Returns null for an unknown folder. */
export function folders(db: DatabaseSync, parentId: string) {
  const { roots, byId } = folderIndex(db);
  // a single root with subfolders is not shown as a level of its own
  const unwrapped = roots.length === 1 && roots[0]!.children.size > 0 ? roots[0]! : null;
  if (!parentId) return { parent: null, folders: (unwrapped ? sortedChildren(unwrapped) : roots).map(card) };
  const found = byId.get(parentId);
  if (!found) return null;
  const trail: { id: string; name: string }[] = [];
  for (let n: Node | undefined = found; n && n !== unwrapped; n = n.parentId ? byId.get(n.parentId) : undefined) {
    trail.unshift({ id: n.id, name: n.name });
  }
  return {
    parent: { id: found.id, name: found.name, parent_id: found.parentId === unwrapped?.id ? null : found.parentId, trail },
    folders: sortedChildren(found).map(card)
  };
}

export function collections(db: DatabaseSync, where: CollectionWhere) {
  const rows = db
    .prepare(
      `SELECT * FROM collections ORDER BY CASE WHEN hotkey IS NULL THEN 1 ELSE 0 END,
         CASE WHEN hotkey = '0' THEN 10 ELSE CAST(hotkey AS INTEGER) END, name COLLATE NOCASE`
    )
    .all() as Row[];
  return {
    collections: rows.map((row) => {
      const { sql, params } = where(row);
      const cover = db.prepare(`SELECT i.id FROM images i WHERE ${sql} ORDER BY i.mtime DESC, i.id DESC LIMIT 1`).get(...params) as
        | Row
        | undefined;
      return {
        id: Number(row.id),
        name: String(row.name),
        color: String(row.color || '#e8a33d'),
        image_count: count(db, `SELECT COUNT(*) AS n FROM images i WHERE ${sql}`, ...params),
        cover_image_id: cover ? Number(cover.id) : null
      };
    })
  };
}

export interface Filter {
  folderId: string;
  includeSubfolders: boolean;
  collectionId: number | null;
  favoritesOnly: boolean;
  q: string;
}

/** Returns null when the filter names something that does not exist. */
function buildWhere(db: DatabaseSync, filter: Filter, index: Index, where: CollectionWhere) {
  const parts = ['1=1'];
  const params: SQLInputValue[] = [];
  if (filter.favoritesOnly) parts.push('i.is_favorite = 1');
  if (filter.collectionId !== null) {
    const row = db.prepare('SELECT * FROM collections WHERE id = ?').get(filter.collectionId) as Row | undefined;
    if (!row) return null;
    const own = where(row);
    parts.push(`(${own.sql})`);
    params.push(...own.params);
  }
  if (filter.folderId) {
    const found = index.byId.get(filter.folderId);
    if (!found) return null;
    parts.push(`${filter.includeSubfolders ? 'path_under' : 'path_eq'}(i.folder_path, ?)`);
    params.push(found.path.toLowerCase());
  }
  if (filter.q) {
    const like = `%${escapeLike(filter.q)}%`;
    // the folder part is matched below the root only, so the search cannot probe parent directories
    parts.push(
      `(i.filename LIKE ? ESCAPE '\\' OR substr(i.folder_path, (SELECT length(r.path) + 1 FROM roots r WHERE r.id = i.root_id)) LIKE ? ESCAPE '\\')`
    );
    params.push(like, like);
  }
  return { sql: parts.join(' AND '), params };
}

function orderBy(sort: string, order: string): string {
  const direction = order.toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const column = { mtime: 'i.mtime', ctime: 'i.ctime', size: 'i.size_bytes' }[sort];
  if (column) return `${column} ${direction}, i.filename COLLATE NOCASE`;
  if (sort === 'random') return 'RANDOM()';
  return `i.filename COLLATE NOCASE ${direction}, i.id`;
}

const COLUMNS = 'i.id, i.filename, i.folder_path, i.width, i.height, i.size_bytes, i.mtime, i.ext, i.is_favorite';

const item = (row: Row, labels: Map<string, string>) => ({
  id: Number(row.id),
  filename: String(row.filename),
  folder_name: folderName(String(row.folder_path), labels),
  folder_id: folderId(String(row.folder_path)),
  width: Number(row.width),
  height: Number(row.height),
  size_bytes: Number(row.size_bytes),
  mtime: Number(row.mtime),
  ext: String(row.ext),
  is_favorite: Boolean(row.is_favorite)
});

export function images(
  db: DatabaseSync,
  filter: Filter,
  page: { sort: string; order: string; offset: number; limit: number },
  where: CollectionWhere
) {
  const index = folderIndex(db);
  const built = buildWhere(db, filter, index, where);
  const { offset, limit } = page;
  if (!built) return { items: [], total: 0, offset, limit };
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM images i WHERE ${built.sql} ORDER BY ${orderBy(page.sort, page.order)} LIMIT ? OFFSET ?`)
    .all(...built.params, limit, offset) as Row[];
  return {
    items: rows.map((r) => item(r, index.labels)),
    total: count(db, `SELECT COUNT(*) AS n FROM images i WHERE ${built.sql}`, ...built.params),
    offset,
    limit
  };
}

export function image(db: DatabaseSync, id: number) {
  const row = db.prepare(`SELECT ${COLUMNS} FROM images i WHERE i.id = ?`).get(id) as Row | undefined;
  return row ? item(row, folderIndex(db).labels) : null;
}

export function slideshow(db: DatabaseSync, filter: Filter, shuffle: boolean, limit: number, where: CollectionWhere) {
  const index = folderIndex(db);
  const built = buildWhere(db, filter, index, where);
  if (!built) return { items: [], total: 0 };
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM images i WHERE ${built.sql} ORDER BY i.mtime DESC, i.filename COLLATE NOCASE`)
    .all(...built.params) as Row[];
  if (shuffle) {
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rows[i], rows[j]] = [rows[j]!, rows[i]!];
    }
  }
  const items = rows.slice(0, limit).map((r) => item(r, index.labels));
  return { items, total: items.length };
}
