import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fsOps } from '../../src/core/fileops.ts';
import { type Env, exists, makeEnv, makeImage, path } from './helpers.ts';

let env: Env;
let a: string;
let b: string;
beforeEach(async () => {
  env = await makeEnv();
  a = path.join(env.lib, 'a');
  b = path.join(env.lib, 'b');
  mkdirSync(a);
  mkdirSync(b);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await env.close();
});

const index = async () => {
  await env.core.library.addRoot(env.lib);
  await env.core.scan.start();
  await env.scan();
};
const ledger = () => {
  env.ctx.db.exec(`CREATE TABLE IF NOT EXISTS aura_sync_ledger (id INTEGER PRIMARY KEY, frame_id TEXT, content_hash TEXT,
    local_path TEXT, local_image_id INTEGER, aura_asset_id TEXT, state TEXT)`);
  return {
    add: (file: string) => env.ctx.db.prepare("INSERT INTO aura_sync_ledger (frame_id, content_hash, local_path, aura_asset_id, state) VALUES ('f1', ?, ?, 'x', 'selected')").run(file, file),
    paths: () => env.ctx.db.prepare('SELECT local_path FROM aura_sync_ledger ORDER BY id').all().map((r) => r.local_path),
  };
};

describe('move conflicts', () => {
  it('reports exact and differing duplicates and applies every resolution', async () => {
    for (const n of ['frei', 'ersetzen', 'ueberspringen', 'weg', 'umbenennen']) await makeImage(path.join(a, `${n}.jpg`));
    for (const n of ['ersetzen', 'ueberspringen', 'umbenennen']) await makeImage(path.join(b, `${n}.jpg`));
    copyFileSync(path.join(a, 'weg.jpg'), path.join(b, 'weg.jpg'));
    await index();
    const inA = (await env.core.library.images({ view: 'folder', folder: a })).items;
    const id = (n: string) => inA.find((i) => i.filename === `${n}.jpg`)!.id;

    const pre = await env.core.files.preflightMove(inA.map((i) => i.id), b);
    expect(pre.ready.map((r) => r.filename)).toEqual(['frei.jpg']);
    expect(pre.conflicts.map((c) => [c.source.filename, c.is_exact_duplicate]).sort()).toEqual(
      [['ersetzen.jpg', false], ['ueberspringen.jpg', false], ['umbenennen.jpg', false], ['weg.jpg', true]],
    );
    const group = await env.core.groups.create({ name: 'G' });
    await env.core.groups.assign(group.id, [id('frei')], 'add');
    const newContent = readFileSync(path.join(a, 'ersetzen.jpg'));

    const res = await env.core.files.executeMove([
      { image_id: id('frei'), resolution: 'move' },
      { image_id: id('ersetzen'), resolution: 'replace' },
      { image_id: id('ueberspringen'), resolution: 'skip' },
      { image_id: id('weg'), resolution: 'trash_source' },
      { image_id: id('umbenennen'), resolution: 'rename' },
    ], b);
    expect(res).toMatchObject({ moved: 2, replaced: 1, trashed: 1, skipped: 1, errors: [] });
    expect(readFileSync(path.join(b, 'ersetzen.jpg'))).toEqual(newContent);
    expect(exists(path.join(b, 'umbenennen (2).jpg'))).toBe(true);
    expect(exists(path.join(a, 'ueberspringen.jpg'))).toBe(true);
    expect(exists(path.join(a, 'weg.jpg'))).toBe(false);
    expect(env.trashed.sort()).toEqual([path.join(a, 'weg.jpg'), path.join(b, 'ersetzen.jpg')]);
    expect(await env.names({ view: 'collection', collection_id: group.id })).toEqual(['frei.jpg']);
    expect((await env.core.library.stats()).total_images).toBe(7);

    const undo = await env.core.files.undo();
    expect(undo).toMatchObject({ undone: 3, errors: [] });
    expect(exists(path.join(a, 'frei.jpg')) && exists(path.join(a, 'umbenennen.jpg')) && exists(path.join(a, 'ersetzen.jpg'))).toBe(true);
    expect((await env.core.library.image(id('frei'))).collection_ids).toEqual([group.id]);
    expect((await env.core.files.undo()).undone).toBe(0);
  });

  it('keeps the source when the duplicate to keep has vanished', async () => {
    await makeImage(path.join(a, 'x.jpg'));
    await index();
    const res = await env.core.files.executeMove([{ image_id: await env.id('x.jpg'), resolution: 'trash_source' }], b);
    expect(res.errors).toHaveLength(1);
    expect(exists(path.join(a, 'x.jpg'))).toBe(true);
  });
});

describe('frame ledger follows files (bug 4)', () => {
  it('updates local_path on move, rename, folder rename and undo', async () => {
    const file = await makeImage(path.join(a, 'f.jpg'));
    await index();
    const l = ledger();
    l.add(file);
    const id = await env.id('f.jpg');
    await env.core.files.executeMove([{ image_id: id, resolution: 'move' }], b);
    expect(l.paths()).toEqual([path.join(b, 'f.jpg')]);
    await env.core.files.rename(id, 'g.jpg');
    expect(l.paths()).toEqual([path.join(b, 'g.jpg')]);
    await env.core.files.renameFolder(b, 'c');
    expect(l.paths()).toEqual([path.join(env.lib, 'c', 'g.jpg')]);
    expect((await env.core.library.image(id)).aura_frames).toEqual([{ frame_id: 'f1', frame_name: 'f1', state: 'selected', asset_id: 'x' }]);
    expect(await env.names({ aura_filter: 'on_aura' })).toEqual(['g.jpg']);
    await env.core.files.undo();
    expect(l.paths()).toEqual([path.join(b, 'g.jpg')]);
  });
});

describe('rename', () => {
  it('applies a change of letter case only and undoes it (bug 5)', async () => {
    await makeImage(path.join(a, 'Foto.jpg'));
    await index();
    const id = await env.id('Foto.jpg');
    const res = await env.core.files.rename(id, 'foto.jpg');
    expect(res.filename).toBe('foto.jpg');
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(a)).toEqual(['foto.jpg']);
    expect((await env.core.library.image(id)).filename).toBe('foto.jpg');
    expect((await env.core.files.undo()).undone).toBe(1);
    expect(readdirSync(a)).toEqual(['Foto.jpg']);
  });

  it('renames a folder in letter case only and keeps links', async () => {
    await makeImage(path.join(a, 'x.jpg'));
    await index();
    const group = await env.core.groups.create({ name: 'G', folders: [a] });
    await env.core.files.renameFolder(a, 'A');
    expect((await env.core.groups.list())[0]).toMatchObject({ folders: [path.join(env.lib, 'A')], image_count: 1 });
    expect((await env.core.files.undo()).undone).toBe(1);
    expect((await env.core.groups.list())[0]).toMatchObject({ id: group.id, folders: [a], image_count: 1 });
  });

  it('never changes the extension and rejects bad names', async () => {
    await makeImage(path.join(a, 'x.jpg'));
    await makeImage(path.join(a, 'belegt.jpg'));
    await index();
    const id = await env.id('x.jpg');
    expect((await env.core.files.rename(id, 'ohne')).filename).toBe('ohne.jpg');
    expect((await env.core.files.rename(id, 'andere.png')).filename).toBe('andere.jpg');
    expect((await env.core.files.rename(id, 'Stand 3.5')).filename).toBe('Stand 3.5.jpg');
    await expect(env.core.files.rename(id, 'a:b')).rejects.toMatchObject({ code: 'invalid_name' });
    await expect(env.core.files.rename(id, 'CON')).rejects.toMatchObject({ code: 'invalid_name' });
    await expect(env.core.files.rename(id, 'belegt')).rejects.toMatchObject({ code: 'exists' });
    await expect(env.core.files.rename(999, 'y')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('folders', () => {
  it('treats _ and % literally on rename, trash and search (bug 2)', async () => {
    for (const f of ['a_1', 'ab1', 'p%', 'pxy']) await makeImage(path.join(env.lib, f, 'sub', `${f}.jpg`));
    await index();
    await env.core.files.renameFolder(path.join(env.lib, 'a_1'), 'neu');
    expect((await env.names({ view: 'folder', folder: path.join(env.lib, 'ab1') }))).toEqual(['ab1.jpg']);
    expect(await env.names({ view: 'folder', folder: path.join(env.lib, 'neu') })).toEqual(['a_1.jpg']);
    expect(await env.names({ q: 'P%' })).toEqual(['p%.jpg']);
    expect(await env.names({ q: 'a_1' })).toEqual(['a_1.jpg']);
    expect(await env.core.files.trashFolder(path.join(env.lib, 'p%'))).toEqual({ images_removed: 1 });
    expect((await env.names()).sort()).toEqual(['a_1.jpg', 'ab1.jpg', 'pxy.jpg']);
  });

  it('restores roots and linked group folders on undo (bug 3)', async () => {
    const root = path.join(env.dir, 'Wurzel');
    await makeImage(path.join(root, 'sub', 's.jpg'));
    await env.core.library.addRoot(root);
    await env.scan();
    const outer = path.join(env.dir, 'Wurzel', 'sub');
    const group = await env.core.groups.create({ name: 'G', folders: [root, outer] });
    const before = (await env.core.library.roots())[0]!;
    await env.core.files.renameFolder(root, 'Neu');
    const renamed = path.join(env.dir, 'Neu');
    expect((await env.core.library.roots())[0]).toMatchObject({ path: renamed, label: 'Neu' });
    expect((await env.core.groups.list())[0]!.folders).toEqual([renamed, path.join(renamed, 'sub')]);
    await env.core.files.undo();
    expect((await env.core.library.roots())[0]).toMatchObject({ path: before.path, label: 'Wurzel' });
    expect((await env.core.groups.list())[0]).toMatchObject({ id: group.id, folders: [root, outer], image_count: 1 });
  });

  it('only changes folders inside the library; create and empty folders', async () => {
    await makeImage(path.join(a, 'x.jpg'));
    await index();
    mkdirSync(path.join(a, 'leer', 'tiefer'), { recursive: true });
    await env.core.files.createFolder(b, 'neu');
    expect(await env.core.files.emptyFolders()).toEqual([path.join(a, 'leer'), b]);
    const tree = await env.core.library.tree();
    expect(tree[0]!.total_count).toBe(1);
    expect(tree[0]!.children.map((c) => c.name)).toEqual(['a', 'b']);
    await expect(env.core.files.trashFolder(env.bin)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(env.core.files.createFolder(b, 'neu')).rejects.toMatchObject({ code: 'exists' });
  });
});

describe('other drive (bug 6)', () => {
  const exdev = () => vi.spyOn(fsOps, 'rename').mockRejectedValue(Object.assign(new Error('cross-device'), { code: 'EXDEV' }));

  it('copies, verifies and then recycles the source', async () => {
    const file = await makeImage(path.join(a, 'x.jpg'));
    const content = readFileSync(file);
    await index();
    exdev();
    const res = await env.core.files.executeMove([{ image_id: await env.id('x.jpg'), resolution: 'move' }], b);
    expect(res).toMatchObject({ moved: 1, errors: [] });
    expect(exists(file)).toBe(false);
    expect(readFileSync(path.join(b, 'x.jpg'))).toEqual(content);
    expect(env.trashed).toEqual([file]);
  });

  it('keeps the source when the copy is incomplete', async () => {
    const file = await makeImage(path.join(a, 'x.jpg'));
    await index();
    exdev();
    vi.spyOn(fsOps, 'copyFile').mockImplementation(async (_s, d) => writeFileSync(d as string, 'half'));
    const id = await env.id('x.jpg');
    const res = await env.core.files.executeMove([{ image_id: id, resolution: 'move' }], b);
    expect(res.moved).toBe(0);
    expect(res.errors).toHaveLength(1);
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(b)).toEqual([]);
    expect(exists(file)).toBe(true);
    expect((await env.core.library.image(id)).path).toBe(file);
  });
});

describe('per file consistency (bug 7)', () => {
  it('moves the file back when the database fails and keeps the rest of the batch', async () => {
    await makeImage(path.join(a, 'gut.jpg'));
    await makeImage(path.join(a, 'kaputt.jpg'));
    await index();
    env.ctx.db.exec("CREATE TRIGGER boom BEFORE UPDATE OF path ON images WHEN old.filename = 'kaputt.jpg' BEGIN SELECT RAISE(ABORT, 'boom'); END");
    const actions = [await env.id('gut.jpg'), await env.id('kaputt.jpg')].map((image_id) => ({ image_id, resolution: 'move' as const }));
    const res = await env.core.files.executeMove(actions, b);
    expect(res.moved).toBe(1);
    expect(res.errors).toHaveLength(1);
    expect(exists(path.join(a, 'kaputt.jpg'))).toBe(true);
    expect(exists(path.join(b, 'kaputt.jpg'))).toBe(false);
    expect((await env.core.library.image(actions[1]!.image_id)).folder_path).toBe(a);
    expect((await env.core.library.image(actions[0]!.image_id)).folder_path).toBe(b);
  });

  it('reports a failing recycle bin per file', async () => {
    await makeImage(path.join(a, 'x.jpg'));
    await makeImage(path.join(a, 'y.jpg'));
    await index();
    const real = env.ctx.platform.trash;
    env.ctx.platform.trash = async (p) => {
      if (p.endsWith('x.jpg')) throw new Error('locked');
      return real(p);
    };
    const res = await env.core.files.trash(await env.ids());
    expect(res.trashed).toBe(1);
    expect(res.errors).toHaveLength(1);
    expect(await env.names()).toEqual(['x.jpg']);
  });
});

describe('group export', () => {
  it('copies or moves all images into a folder, keeping membership', async () => {
    await makeImage(path.join(a, 'x.jpg'));
    await index();
    const group = await env.core.groups.create({ name: 'G', folders: [a] });
    const target = path.join(env.dir, 'export');
    mkdirSync(target);
    expect(await env.core.groups.exportTo(group.id, target, 'copy')).toEqual({ done: 1, errors: [] });
    expect(await env.core.groups.exportTo(group.id, target, 'copy')).toEqual({ done: 1, errors: [] });
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(target)).toEqual(['x.jpg']);
    expect(await env.core.groups.exportTo(group.id, b, 'move')).toEqual({ done: 1, errors: [] });
    expect(exists(path.join(a, 'x.jpg'))).toBe(false);
    expect(await env.names({ view: 'collection', collection_id: group.id })).toEqual(['x.jpg']);
  });
});

describe('safe mode', () => {
  it('blocks every writing file action', async () => {
    await makeImage(path.join(a, 'x.jpg'));
    await index();
    const id = await env.id('x.jpg');
    const group = await env.core.groups.create({ name: 'G' });
    await env.core.settings.setSafeMode(true);
    const calls: (() => unknown)[] = [
      () => env.core.files.preflightMove([id], b),
      () => env.core.files.executeMove([{ image_id: id, resolution: 'move' }], b),
      () => env.core.files.trash([id]),
      () => env.core.files.rename(id, 'y'),
      () => env.core.files.undo(),
      () => env.core.files.createFolder(a, 'n'),
      () => env.core.files.renameFolder(a, 'n'),
      () => env.core.files.trashFolder(a),
      () => env.core.groups.exportTo(group.id, b, 'copy'),
    ];
    for (const call of calls) await expect(Promise.resolve().then(call)).rejects.toMatchObject({ name: 'AppError', code: 'safe_mode' });
    expect(exists(path.join(a, 'x.jpg'))).toBe(true);
    expect(env.trashed).toEqual([]);
  });

  it('is on by default', async () => {
    const fresh = await makeEnv({ safeMode: true });
    expect(await fresh.core.settings.safeMode()).toBe(true);
    await fresh.close();
  });
});
