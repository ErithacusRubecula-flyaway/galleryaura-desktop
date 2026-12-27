import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { dirPrefix, isWithin, normalizePath } from './util.ts';

export type Param = SQLInputValue;

export function all<T>(db: DatabaseSync, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params).map((r) => ({ ...r }) as T);
}
export function get<T>(db: DatabaseSync, sql: string, ...params: Param[]): T | undefined {
  const r = db.prepare(sql).get(...params);
  return r ? ({ ...r } as T) : undefined;
}
export function run(db: DatabaseSync, sql: string, ...params: Param[]): { changes: number; id: number } {
  const r = db.prepare(sql).run(...params);
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
}

/** Synchronous transaction (nestable). Never await inside: there is only one connection. */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('SAVEPOINT core_tx');
  try {
    const result = fn();
    db.exec('RELEASE core_tx');
    return result;
  } catch (e) {
    db.exec('ROLLBACK TO core_tx; RELEASE core_tx');
    throw e;
  }
}

export function hasTable(db: DatabaseSync, name: string): boolean {
  return !!get(db, "SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", name);
}

function ensureColumn(db: DatabaseSync, table: string, column: string, ddl: string): void {
  const cols = all<{ name: string }>(db, `PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS roots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
  added_at REAL NOT NULL, last_scanned_at REAL);
CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY AUTOINCREMENT, root_id INTEGER NOT NULL, path TEXT NOT NULL UNIQUE,
  folder_path TEXT NOT NULL, filename TEXT NOT NULL, ext TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0, mtime REAL NOT NULL DEFAULT 0, ctime REAL NOT NULL DEFAULT 0,
  width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, thumb_hash TEXT NOT NULL,
  is_favorite INTEGER NOT NULL DEFAULT 0, last_viewed_at REAL,
  FOREIGN KEY (root_id) REFERENCES roots(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_images_folder ON images(folder_path);
CREATE INDEX IF NOT EXISTS idx_images_root ON images(root_id);
CREATE INDEX IF NOT EXISTS idx_images_filename ON images(filename COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_images_mtime ON images(mtime);
CREATE INDEX IF NOT EXISTS idx_images_ctime ON images(ctime);
CREATE INDEX IF NOT EXISTS idx_images_size ON images(size_bytes);
CREATE INDEX IF NOT EXISTS idx_images_favorite ON images(is_favorite) WHERE is_favorite = 1;
CREATE INDEX IF NOT EXISTS idx_images_recent ON images(last_viewed_at) WHERE last_viewed_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL DEFAULT '#3b82f6',
  hotkey TEXT UNIQUE, folders_json TEXT NOT NULL DEFAULT '[]', include_subfolders INTEGER NOT NULL DEFAULT 1,
  interval_seconds REAL NOT NULL DEFAULT 5.0, mode TEXT NOT NULL DEFAULT 'shuffle',
  sort_by TEXT NOT NULL DEFAULT 'name', sort_order TEXT NOT NULL DEFAULT 'asc',
  pip_x INTEGER, pip_y INTEGER, pip_width INTEGER, pip_height INTEGER,
  created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS collection_images (
  collection_id INTEGER NOT NULL, image_path TEXT NOT NULL, added_at REAL NOT NULL,
  PRIMARY KEY (collection_id, image_path),
  FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_col_img_path ON collection_images(image_path);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS file_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL, op_type TEXT NOT NULL,
  src_path TEXT NOT NULL, dst_path TEXT NOT NULL, created_at REAL NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_file_ops_batch ON file_operations(batch_id);
CREATE TABLE IF NOT EXISTS duplicate_hashes (
  path TEXT PRIMARY KEY, size_bytes INTEGER NOT NULL, mtime REAL NOT NULL, blake TEXT, dhash TEXT);
`;

export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA busy_timeout=30000;');
  // Literal, Unicode-aware and case-insensitive path tests (LIKE would treat _ and % as wildcards).
  const low = (v: unknown) => String(v ?? '').toLowerCase();
  db.function('path_eq', { deterministic: true }, (p, dirLc) => (low(p) === dirLc ? 1 : 0));
  db.function('path_under', { deterministic: true }, (p, dirLc) => {
    const s = low(p);
    return s === dirLc || s.startsWith(dirPrefix(String(dirLc))) ? 1 : 0;
  });
  db.function('has_text', { deterministic: true }, (hay, needleLc) => (low(hay).includes(String(needleLc)) ? 1 : 0));
  db.exec(SCHEMA);
  for (const [column, ddl] of [
    ['folders_json', "TEXT NOT NULL DEFAULT '[]'"], ['include_subfolders', 'INTEGER NOT NULL DEFAULT 1'],
    ['interval_seconds', 'REAL NOT NULL DEFAULT 5.0'], ['mode', "TEXT NOT NULL DEFAULT 'shuffle'"],
    ['sort_by', "TEXT NOT NULL DEFAULT 'name'"], ['sort_order', "TEXT NOT NULL DEFAULT 'asc'"],
    ['pip_x', 'INTEGER'], ['pip_y', 'INTEGER'], ['pip_width', 'INTEGER'], ['pip_height', 'INTEGER'],
  ] as const) ensureColumn(db, 'collections', column, ddl);
  consolidateRoots(db);
  return db;
}

/** Merges nested root entries into their highest parent; image ids, favourites and groups stay. */
function consolidateRoots(db: DatabaseSync): void {
  tx(db, () => {
    const kept: { id: number; path: string }[] = [];
    for (const r of all<{ id: number; path: string }>(db, 'SELECT id, path FROM roots ORDER BY length(path), id')) {
      const path = normalizePath(r.path);
      const parent = kept.find((k) => isWithin(path, k.path));
      if (!parent) kept.push({ id: r.id, path });
      else {
        run(db, 'UPDATE images SET root_id = ? WHERE root_id = ?', parent.id, r.id);
        run(db, 'DELETE FROM roots WHERE id = ?', r.id);
      }
    }
  });
}
