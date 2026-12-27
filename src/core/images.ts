import { AppError } from '../shared/api.ts';
import type { FrameBadge, ImageItem, ImagePage, ImageQuery, LibraryStats } from '../shared/types.ts';
import { scheduleBackup } from './backup.ts';
import type { Ctx } from './context.ts';
import { all, get, hasTable, type Param, run } from './db.ts';
import { normalizePath, nowSec } from './util.ts';

export interface WhereClause { sql: string; params: Param[] }

/** The test runs once per distinct folder (hundreds), not once per image (tens of thousands). */
function folderClause(folder: string, recursive: boolean, column: string): WhereClause {
  const test = recursive ? 'path_under' : 'path_eq';
  return {
    sql: `${column} IN (WITH d AS MATERIALIZED (SELECT DISTINCT folder_path AS f FROM images) SELECT f FROM d WHERE ${test}(f, ?))`,
    params: [normalizePath(folder).toLowerCase()],
  };
}

/** Images assigned to the group by hand or lying in one of its linked folders. */
export function buildCollectionWhere(
  collection: { id: number; folders?: string[]; include_subfolders?: boolean },
  alias = 'i',
): WhereClause {
  const pfx = alias ? `${alias}.` : 'images.';
  const parts = [`EXISTS (SELECT 1 FROM collection_images ci WHERE ci.collection_id = ? AND ci.image_path = ${pfx}path)`];
  const params: Param[] = [collection.id];
  for (const folder of collection.folders ?? []) {
    const c = folderClause(folder, collection.include_subfolders ?? true, `${pfx}folder_path`);
    parts.push(c.sql);
    params.push(...c.params);
  }
  return { sql: `(${parts.join(' OR ')})`, params };
}

export function parseFolders(json: string | null | undefined): string[] {
  try {
    const v = JSON.parse(json || '[]') as unknown;
    return Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string') : [];
  } catch {
    return [];
  }
}

interface GroupRow { id: number; folders_json: string; include_subfolders: number }
const groupScope = (r: GroupRow) => ({ id: r.id, folders: parseFolders(r.folders_json), include_subfolders: !!r.include_subfolders });

export function unsortedWhere(ctx: Ctx, alias = 'i'): WhereClause {
  const parts = [`NOT EXISTS (SELECT 1 FROM collection_images cu WHERE cu.image_path = ${alias}.path)`];
  const params: Param[] = [];
  for (const row of all<GroupRow>(ctx.db, 'SELECT id, folders_json, include_subfolders FROM collections')) {
    const g = groupScope(row);
    for (const folder of g.folders) {
      const c = folderClause(folder, g.include_subfolders, `${alias}.folder_path`);
      parts.push(`NOT ${c.sql}`);
      params.push(...c.params);
    }
  }
  return { sql: parts.join(' AND '), params };
}

function queryWhere(ctx: Ctx, query: ImageQuery): WhereClause {
  const parts = ['1=1'];
  const params: Param[] = [];
  const add = (sql: string, ...p: Param[]) => {
    parts.push(sql);
    params.push(...p);
  };
  switch (query.view ?? 'all') {
    case 'favorites': add('i.is_favorite = 1'); break;
    case 'recent': add('i.last_viewed_at IS NOT NULL'); break;
    case 'folder': {
      if (query.folder) {
        const c = folderClause(query.folder, query.recursive ?? true, 'i.folder_path');
        add(c.sql, ...c.params);
      }
      break;
    }
    case 'collection': {
      const row = get<GroupRow>(ctx.db, 'SELECT id, folders_json, include_subfolders FROM collections WHERE id = ?', query.collection_id ?? -1);
      if (!row) add('0');
      else {
        const c = buildCollectionWhere(groupScope(row));
        add(c.sql, ...c.params);
      }
      break;
    }
    case 'unsorted': {
      const c = unsortedWhere(ctx);
      add(c.sql, ...c.params);
      break;
    }
  }
  const o = query.orientation;
  if (o === 'landscape') add('i.width > i.height AND i.width > 0');
  else if (o === 'portrait') add('i.height > i.width AND i.height > 0');
  else if (o === 'square') add('i.width = i.height AND i.width > 0');
  else if (o === 'gif') add("i.ext = '.gif'");
  if (query.min_edge) add('max(i.width, i.height) >= ?', query.min_edge);
  if (query.aura_filter) {
    const on = hasTable(ctx.db, 'aura_sync_ledger')
      ? "EXISTS (SELECT 1 FROM aura_sync_ledger al WHERE al.local_path = i.path AND al.state != 'removed')"
      : '0';
    add(query.aura_filter === 'on_aura' ? on : `NOT ${on}`);
  }
  const q = query.q?.trim().toLowerCase();
  if (q) add('(has_text(i.filename, ?) OR has_text(i.folder_path, ?))', q, q);
  return { sql: parts.join(' AND '), params };
}

export function orderClause(query: Pick<ImageQuery, 'view' | 'sort_by' | 'sort_order' | 'seed'>): string {
  const dir = query.sort_order === 'desc' ? 'DESC' : 'ASC';
  const by = query.sort_by ?? (query.view === 'recent' ? 'recent' : 'name');
  const tie = 'i.filename COLLATE NOCASE ASC, i.id ASC';
  switch (by) {
    case 'mtime': return `i.mtime ${dir}, ${tie}`;
    case 'ctime': return `i.ctime ${dir}, ${tie}`;
    case 'size': return `i.size_bytes ${dir}, ${tie}`;
    case 'recent': return 'i.last_viewed_at DESC, i.id DESC';
    case 'random': {
      const seed = Math.trunc(Number(query.seed ?? 42)) || 0;
      return `(((i.id * 1103515245 + ${seed}) & 2147483647) % 104729) ASC, i.id ASC`;
    }
    default: return `i.filename COLLATE NOCASE ${dir}, i.id ASC`;
  }
}

type ImageRow = Omit<ImageItem, 'collection_ids' | 'aura_frames'>;
const COLUMNS = 'i.id, i.root_id, i.path, i.folder_path, i.filename, i.ext, i.size_bytes, i.mtime, i.ctime, i.width, i.height, i.thumb_hash, i.is_favorite, i.last_viewed_at';

/** Adds group ids and frame badges. */
function hydrate(ctx: Ctx, rows: ImageRow[]): ImageItem[] {
  if (!rows.length) return [];
  const paths = JSON.stringify(rows.map((r) => r.path));
  const groups = new Map<string, number[]>();
  for (const r of all<{ image_path: string; collection_id: number }>(
    ctx.db, 'SELECT image_path, collection_id FROM collection_images WHERE image_path IN (SELECT value FROM json_each(?)) ORDER BY collection_id', paths,
  )) {
    const list = groups.get(r.image_path);
    if (list) list.push(r.collection_id);
    else groups.set(r.image_path, [r.collection_id]);
  }
  const frames = new Map<string, FrameBadge[]>();
  if (hasTable(ctx.db, 'aura_sync_ledger')) {
    const named = hasTable(ctx.db, 'aura_frames_cache');
    for (const r of all<{ local_path: string; frame_id: string; aura_asset_id: string | null; state: string; name: string | null }>(
      ctx.db,
      `SELECT al.local_path, al.frame_id, al.aura_asset_id, al.state, ${named ? 'f.name' : 'NULL'} AS name
       FROM aura_sync_ledger al ${named ? 'LEFT JOIN aura_frames_cache f ON f.frame_id = al.frame_id' : ''}
       WHERE al.state != 'removed' AND al.local_path IN (SELECT value FROM json_each(?))`,
      paths,
    )) {
      const badge: FrameBadge = {
        frame_id: r.frame_id,
        frame_name: r.name ?? r.frame_id,
        state: r.state === 'excluded' ? 'excluded' : 'selected',
        asset_id: r.aura_asset_id,
      };
      const list = frames.get(r.local_path);
      if (list) list.push(badge);
      else frames.set(r.local_path, [badge]);
    }
  }
  return rows.map((r) => ({
    ...r,
    is_favorite: r.is_favorite ? 1 : 0,
    collection_ids: groups.get(r.path) ?? [],
    aura_frames: frames.get(r.path) ?? [],
  }));
}

/** Items in the order of `ids`; unknown ids are left out. */
export function imagesByIds(ctx: Ctx, ids: number[]): ImageItem[] {
  const rows = all<ImageRow>(ctx.db, `SELECT ${COLUMNS} FROM images i WHERE i.id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids));
  const byId = new Map(hydrate(ctx, rows).map((i) => [i.id, i]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export function libraryImagesApi(ctx: Ctx) {
  const count = (where: string, ...p: Param[]) => get<{ n: number }>(ctx.db, `SELECT count(*) AS n FROM ${where}`, ...p)!.n;
  const changed = (reason: string) => ctx.emit('library-changed', { reason });
  return {
    stats(): LibraryStats {
      const unsorted = unsortedWhere(ctx);
      return {
        total_images: count('images'),
        total_favorites: count('images WHERE is_favorite = 1'),
        total_recent: count('images WHERE last_viewed_at IS NOT NULL'),
        total_roots: count('roots'),
        total_collections: count('collections'),
        total_unsorted: count(`images i WHERE ${unsorted.sql}`, ...unsorted.params),
      };
    },
    images(query: ImageQuery): ImagePage {
      const where = queryWhere(ctx, query);
      const offset = Math.max(0, Math.trunc(query.offset ?? 0));
      const limit = Math.min(2000, Math.max(1, Math.trunc(query.limit ?? 200)));
      const rows = all<ImageRow>(
        ctx.db, `SELECT ${COLUMNS} FROM images i WHERE ${where.sql} ORDER BY ${orderClause(query)} LIMIT ? OFFSET ?`,
        ...where.params, limit, offset,
      );
      return { total: count(`images i WHERE ${where.sql}`, ...where.params), offset, limit, items: hydrate(ctx, rows) };
    },
    imageIds(query: ImageQuery): number[] {
      const where = queryWhere(ctx, query);
      return all<{ id: number }>(ctx.db, `SELECT i.id FROM images i WHERE ${where.sql} ORDER BY ${orderClause(query)}`, ...where.params).map((r) => r.id);
    },
    image(imageId: number): ImageItem {
      const item = imagesByIds(ctx, [imageId])[0];
      if (!item) throw new AppError('not_found', 'Bild nicht gefunden.');
      return item;
    },
    imagesByIds: (ids: number[]) => imagesByIds(ctx, ids),
    setFavorite(ids: number[], favorite: boolean) {
      const { changes } = run(ctx.db, 'UPDATE images SET is_favorite = ? WHERE id IN (SELECT value FROM json_each(?))', favorite ? 1 : 0, JSON.stringify(ids));
      if (changes) {
        scheduleBackup(ctx);
        changed('favorite');
      }
      return { updated: changes };
    },
    markViewed(imageId: number) {
      if (!run(ctx.db, 'UPDATE images SET last_viewed_at = ? WHERE id = ?', nowSec(), imageId).changes) {
        throw new AppError('not_found', 'Bild nicht gefunden.');
      }
    },
    removeFromLibrary(ids: number[]) {
      const { changes } = run(ctx.db, 'DELETE FROM images WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
      if (changes) changed('remove');
      return { removed: changes };
    },
  };
}
