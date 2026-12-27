import { AppError } from '../shared/api.ts';
import type { AssignResult, Collection, CollectionInput } from '../shared/types.ts';
import { scheduleBackup } from './backup.ts';
import { cleanFolders, cleanHotkey, cleanInterval, cleanMode, cleanSortBy, cleanSortOrder } from './clean.ts';
import type { Ctx } from './context.ts';
import { all, get, type Param, run, tx } from './db.ts';
import { buildCollectionWhere, parseFolders } from './images.ts';
import { normalizePath, nowSec } from './util.ts';

type Row = Omit<Collection, 'folders' | 'include_subfolders' | 'image_count'> & { folders_json: string; include_subfolders: number };

function hydrate(ctx: Ctx, row: Row): Collection {
  const { folders_json, include_subfolders, ...rest } = row;
  const base = { ...rest, folders: parseFolders(folders_json), include_subfolders: !!include_subfolders };
  const where = buildCollectionWhere(base);
  const count = get<{ n: number }>(ctx.db, `SELECT count(*) AS n FROM images i WHERE ${where.sql}`, ...where.params)!.n;
  return { ...base, image_count: count };
}

export function getGroup(ctx: Ctx, id: number): Collection {
  const row = get<Row>(ctx.db, 'SELECT * FROM collections WHERE id = ?', id);
  if (!row) throw new AppError('not_found', 'Gruppe nicht gefunden.');
  return hydrate(ctx, row);
}

export function groupsApi(ctx: Ctx) {
  const changed = () => {
    scheduleBackup(ctx);
    ctx.emit('groups-changed', null);
  };
  const assertNameFree = (name: string, ownId: number) => {
    if (get(ctx.db, 'SELECT 1 AS x FROM collections WHERE name = ? AND id != ?', name, ownId)) {
      throw new AppError('name_taken', 'Eine Gruppe mit diesem Namen existiert bereits.');
    }
  };
  /** A hotkey belongs to one group only; it moves to the new owner. */
  const freeHotkey = (hotkey: string | null, ownId: number) => {
    if (hotkey) run(ctx.db, 'UPDATE collections SET hotkey = NULL, updated_at = ? WHERE hotkey = ? AND id != ?', nowSec(), hotkey, ownId);
  };
  const requireName = (name: unknown): string => {
    const s = String(name ?? '').trim();
    if (!s || s.length > 80) throw new AppError('invalid_input', 'Der Gruppenname muss 1 bis 80 Zeichen lang sein.');
    return s;
  };

  function update(id: number, patch: Partial<CollectionInput>): Collection {
    getGroup(ctx, id);
    const sets: string[] = [];
    const params: Param[] = [];
    const set = (column: string, value: Param) => {
      sets.push(`${column} = ?`);
      params.push(value);
    };
    tx(ctx.db, () => {
      if (patch.name !== undefined) {
        const name = requireName(patch.name);
        assertNameFree(name, id);
        set('name', name);
      }
      if (patch.color) set('color', patch.color);
      if (patch.hotkey !== undefined) {
        const hotkey = cleanHotkey(patch.hotkey);
        freeHotkey(hotkey, id);
        set('hotkey', hotkey);
      }
      if (patch.folders !== undefined) set('folders_json', JSON.stringify(cleanFolders(patch.folders)));
      if (patch.include_subfolders !== undefined) set('include_subfolders', patch.include_subfolders ? 1 : 0);
      if (patch.interval_seconds !== undefined) set('interval_seconds', cleanInterval(patch.interval_seconds));
      if (patch.mode !== undefined) set('mode', cleanMode(patch.mode));
      if (patch.sort_by !== undefined) set('sort_by', cleanSortBy(patch.sort_by));
      if (patch.sort_order !== undefined) set('sort_order', cleanSortOrder(patch.sort_order));
      set('updated_at', nowSec());
      run(ctx.db, `UPDATE collections SET ${sets.join(', ')} WHERE id = ?`, ...params, id);
    });
    changed();
    return getGroup(ctx, id);
  }

  return {
    list(): Collection[] {
      return all<Row>(
        ctx.db,
        `SELECT * FROM collections ORDER BY hotkey IS NULL,
         CASE WHEN hotkey = '0' THEN 10 ELSE CAST(hotkey AS INTEGER) END, name COLLATE NOCASE`,
      ).map((r) => hydrate(ctx, r));
    },
    create(input: CollectionInput): Collection {
      const name = requireName(input.name);
      const hotkey = cleanHotkey(input.hotkey);
      const now = nowSec();
      const id = tx(ctx.db, () => {
        assertNameFree(name, -1);
        freeHotkey(hotkey, -1);
        return run(
          ctx.db,
          `INSERT INTO collections (name, color, hotkey, folders_json, include_subfolders, interval_seconds, mode, sort_by, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          name, input.color || '#3b82f6', hotkey, JSON.stringify(cleanFolders(input.folders)), input.include_subfolders === false ? 0 : 1,
          cleanInterval(input.interval_seconds), cleanMode(input.mode), cleanSortBy(input.sort_by), cleanSortOrder(input.sort_order), now, now,
        ).id;
      });
      changed();
      return getGroup(ctx, id);
    },
    update,
    remove(id: number): void {
      if (!run(ctx.db, 'DELETE FROM collections WHERE id = ?', id).changes) throw new AppError('not_found', 'Gruppe nicht gefunden.');
      changed();
    },
    assign(id: number, imageIds: number[], mode: 'add' | 'remove' | 'toggle'): AssignResult {
      const group = getGroup(ctx, id);
      const result: AssignResult = { collection_id: id, collection_name: group.name, added: 0, removed: 0, action: 'noop' };
      const paths = all<{ path: string }>(ctx.db, 'SELECT path FROM images WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(imageIds)).map((r) => r.path);
      if (!paths.length) return result;
      tx(ctx.db, () => {
        const json = JSON.stringify(paths);
        const existing = get<{ n: number }>(ctx.db, 'SELECT count(*) AS n FROM collection_images WHERE collection_id = ? AND image_path IN (SELECT value FROM json_each(?))', id, json)!.n;
        result.action = mode === 'toggle' ? (existing === paths.length ? 'remove' : 'add') : mode;
        if (result.action === 'add') {
          const insert = ctx.db.prepare('INSERT OR IGNORE INTO collection_images (collection_id, image_path, added_at) VALUES (?, ?, ?)');
          for (const p of paths) result.added += Number(insert.run(id, p, nowSec()).changes);
        } else {
          result.removed = run(ctx.db, 'DELETE FROM collection_images WHERE collection_id = ? AND image_path IN (SELECT value FROM json_each(?))', id, json).changes;
        }
        run(ctx.db, 'UPDATE collections SET updated_at = ? WHERE id = ?', nowSec(), id);
      });
      changed();
      return result;
    },
    addFolder(id: number, folder: string): Collection {
      return update(id, { folders: [...getGroup(ctx, id).folders, folder] });
    },
    removeFolder(id: number, folder: string): Collection {
      const gone = normalizePath(folder).toLowerCase();
      return update(id, { folders: getGroup(ctx, id).folders.filter((f) => f.toLowerCase() !== gone) });
    },
    /** Window position only: no events, no backup, `updated_at` untouched. */
    setPipBounds(id: number, bounds: { x: number; y: number; width: number; height: number }): void {
      const values = [bounds.x, bounds.y, bounds.width, bounds.height].map((v) => Math.round(Number(v)));
      if (!values.every(Number.isFinite)) throw new AppError('invalid_input', 'Ungültige Fensterposition.');
      const [x, y, width, height] = values as [number, number, number, number];
      const { changes } = run(
        ctx.db, 'UPDATE collections SET pip_x = ?, pip_y = ?, pip_width = ?, pip_height = ? WHERE id = ?',
        x, y, Math.max(220, width), Math.max(150, height), id,
      );
      if (!changes) throw new AppError('not_found', 'Gruppe nicht gefunden.');
    },
  };
}
