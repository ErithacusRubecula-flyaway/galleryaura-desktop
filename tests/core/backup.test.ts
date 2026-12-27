import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv, makeImage, path } from './helpers.ts';

const envs: Env[] = [];
const env = async () => {
  const e = await makeEnv();
  envs.push(e);
  return e;
};
afterEach(async () => {
  for (const e of envs.splice(0)) await e.close();
});

describe('backup', () => {
  it('round-trips groups, links and favorites', async () => {
    const one = await env();
    const file = await makeImage(path.join(one.lib, 'x.jpg'));
    await one.core.library.addRoot(one.lib);
    await one.scan();
    const id = await one.id('x.jpg');
    const group = await one.core.groups.create({ name: 'G', hotkey: '2', folders: [one.lib], mode: 'sorted' });
    await one.core.groups.assign(group.id, [id], 'add');
    await one.core.library.setFavorite([id], true);
    const { path: saved } = await one.core.backup.save();
    const payload = JSON.parse(readFileSync(saved, 'utf8'));
    expect(payload).toMatchObject({ schema_version: 2, favorites: [file], collection_images: { G: [file] } });
    expect((await one.core.backup.list()).some((b) => b.path === saved)).toBe(true);

    await one.core.groups.remove(group.id);
    await one.core.library.setFavorite([id], false);
    expect(await one.core.backup.importPayload(payload)).toEqual({ collections: 1, links: 1, favorites: 1 });
    expect(await one.core.backup.importPayload(payload)).toEqual({ collections: 0, links: 0, favorites: 0 });
    expect((await one.core.groups.list())[0]).toMatchObject({ name: 'G', hotkey: '2', mode: 'sorted', folders: [one.lib] });
    await expect(Promise.resolve().then(() => one.core.backup.importPayload({ a: 1 }))).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('legacy import', () => {
  it('takes over a Python database twice without duplicates and only reads it', async () => {
    const e = await env();
    const sub = path.join(e.lib, 'sub');
    mkdirSync(sub);
    const file = await makeImage(path.join(sub, 'x.jpg'));
    const dbPath = path.join(e.dir, 'gallery_index.db');
    const old = new DatabaseSync(dbPath);
    old.exec(`
      CREATE TABLE roots (id INTEGER PRIMARY KEY, path TEXT, label TEXT, added_at REAL, last_scanned_at REAL);
      CREATE TABLE images (id INTEGER PRIMARY KEY, root_id INTEGER, path TEXT, folder_path TEXT, filename TEXT, ext TEXT,
        size_bytes INTEGER, mtime REAL, ctime REAL, width INTEGER, height INTEGER, thumb_hash TEXT, is_favorite INTEGER, last_viewed_at REAL);
      CREATE TABLE collections (id INTEGER PRIMARY KEY, name TEXT, color TEXT, hotkey TEXT, folders_json TEXT, include_subfolders INTEGER,
        interval_seconds REAL, mode TEXT, sort_by TEXT, sort_order TEXT, pip_x INTEGER, pip_y INTEGER, pip_width INTEGER, pip_height INTEGER,
        created_at REAL, updated_at REAL);
      CREATE TABLE collection_images (collection_id INTEGER, image_path TEXT, added_at REAL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE slideshows (id INTEGER PRIMARY KEY, name TEXT, folders_json TEXT, include_subfolders INTEGER, interval_seconds REAL,
        mode TEXT, sort_by TEXT, sort_order TEXT, created_at REAL, updated_at REAL);
      CREATE TABLE aura_sync_ledger (id INTEGER PRIMARY KEY, frame_id TEXT, content_hash TEXT, local_path TEXT, local_image_id INTEGER,
        aura_asset_id TEXT, local_identifier TEXT, md5_hash TEXT, state TEXT, caption TEXT, uploaded_at REAL, updated_at REAL);
    `);
    const insert = (sql: string, ...v: (string | number | null)[]) => old.prepare(sql).run(...v);
    insert('INSERT INTO roots VALUES (5, ?, ?, 100, 200)', e.lib, 'Meine Bilder');
    insert("INSERT INTO images VALUES (9, 5, ?, ?, 'x.jpg', '.jpg', 10, 1, 1, 40, 30, 'abcdef', 1, 555)", file, sub);
    insert("INSERT INTO collections VALUES (3, 'Alt', '#111111', '4', ?, 1, 7, 'sorted', 'size', 'desc', 1, 2, 300, 200, 1, 2)", JSON.stringify([sub]));
    insert('INSERT INTO collection_images VALUES (3, ?, 1)', file);
    insert("INSERT INTO settings VALUES ('conflict_default_diff', 'replace')");
    insert("INSERT INTO settings VALUES ('safe_mode', '0')");
    insert("INSERT INTO slideshows VALUES (1, 'Schau', '[]', 1, 5, 'shuffle', 'name', 'asc', 1, 1)");
    insert("INSERT INTO aura_sync_ledger VALUES (1, 'f1', 'h', ?, 9, 'asset', NULL, NULL, 'selected', NULL, 1, 1)", file);
    old.close();
    const before = readFileSync(dbPath);
    await e.core.settings.setSafeMode(true);

    expect(await e.core.backup.importLegacyDb(dbPath)).toEqual({ roots: 1, images: 1, collections: 2, favorites: 1 });
    expect(await e.core.backup.importLegacyDb(dbPath)).toEqual({ roots: 0, images: 0, collections: 0, favorites: 0 });
    expect(readFileSync(dbPath)).toEqual(before);

    expect((await e.core.library.roots())[0]).toMatchObject({ label: 'Meine Bilder', image_count: 1, last_scanned_at: 200 });
    const item = (await e.core.library.images({})).items[0]!;
    expect(item).toMatchObject({ is_favorite: 1, last_viewed_at: 555, thumb_hash: 'abcdef' });
    expect(item.collection_ids).toHaveLength(1);
    expect(item.aura_frames[0]).toMatchObject({ frame_id: 'f1', asset_id: 'asset' });
    expect(e.ctx.db.prepare('SELECT local_image_id, count(*) AS n FROM aura_sync_ledger').get()).toMatchObject({ local_image_id: item.id, n: 1 });
    expect((await e.core.groups.list()).map((g) => [g.name, g.hotkey, g.pip_width])).toEqual([['Alt', '4', 300], ['Schau', null, null]]);
    expect((await e.core.settings.conflictDefaults()).diff).toBe('replace');
    expect(await e.core.settings.safeMode()).toBe(true);
    await expect(e.core.backup.importLegacyDb(file)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(e.core.backup.importLegacyDb(path.join(e.dir, 'nix.db'))).rejects.toMatchObject({ code: 'not_found' });
  });
});
