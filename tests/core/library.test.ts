import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blake2bHex, buildCollectionWhere, computeThumbHash, ensurePreview, ensureThumb } from '../../src/core/index.ts';
import { type Env, exists, makeEnv, makeImage, path, wait } from './helpers.ts';

let env: Env;
beforeEach(async () => {
  env = await makeEnv();
});
afterEach(async () => {
  await env.close();
});

describe('scan', () => {
  it('indexes, updates and removes; hashes like Python; makes thumbnails', async () => {
    const x = await makeImage(path.join(env.lib, 'x.jpg'), { width: 2000, height: 1000 });
    await makeImage(path.join(env.lib, 'sub', 'y.png'));
    writeFileSync(path.join(env.lib, 'notiz.txt'), 'x');
    utimesSync(x, new Date(1_700_000_000_900), new Date(1_700_000_000_900));
    const root = await env.core.library.addRoot(x);
    expect(root.path).toBe(env.lib);
    await env.scan();
    expect(await env.core.scan.status()).toMatchObject({ phase: 'done', files_added: 2, thumbs_done: 2 });
    const item = await env.core.library.image(await env.id('x.jpg'));
    expect(item).toMatchObject({ width: 2000, height: 1000, ext: '.jpg' });
    expect(item.thumb_hash).toBe(await computeThumbHash(x, 1_700_000_000.9, statSync(x).size));
    // hashlib.blake2b(b"C:\\a|1|2", digest_size=12)
    expect(await computeThumbHash('C:\\a', 1.9, 2)).toBe(await blake2bHex('C:\\a|1|2', 12));
    const thumb = (await ensureThumb(env.ctx, item))!;
    expect((await sharp(readFileSync(thumb)).metadata()).width).toBe(480);
    const preview = (await ensurePreview(env.ctx, item))!;
    expect((await sharp(readFileSync(preview)).metadata()).width).toBe(1600);
    expect(await ensureThumb(env.ctx, { path: path.join(env.lib, 'weg.jpg'), thumb_hash: 'aa11' })).toBeNull();

    await makeImage(x, { width: 100, height: 300 });
    rmSync(path.join(env.lib, 'sub', 'y.png'));
    await env.core.scan.start();
    await env.scan();
    expect(await env.core.scan.status()).toMatchObject({ files_added: 0, files_updated: 1, files_removed: 1 });
    expect((await env.core.library.image(item.id)).height).toBe(300);
    const times = env.events.filter((e) => e.event === 'scan').map((e) => e.at);
    expect(times.slice(1).every((t, i) => t - times[i]! >= 190)).toBe(true);
  });

  it('queues a root added while a scan is running (bug 1)', async () => {
    for (let i = 0; i < 30; i++) await makeImage(path.join(env.lib, `a${i}.jpg`));
    const other = path.join(env.dir, 'zweite');
    await makeImage(path.join(other, 'b.jpg'));
    await env.core.library.addRoot(env.lib);
    expect((await env.core.scan.status()).running).toBe(true);
    await env.core.library.addRoot(other);
    await env.scan();
    expect((await env.core.library.stats()).total_images).toBe(31);
    expect((await env.core.scan.status()).roots_done).toBe(2);
  });

  it('keeps the index when a root is unreachable (bug 8)', async () => {
    await makeImage(path.join(env.lib, 'x.jpg'));
    await env.core.library.addRoot(env.lib);
    await env.scan();
    renameSync(env.lib, `${env.lib}-weg`);
    await env.core.scan.start();
    await env.scan();
    expect((await env.core.library.stats()).total_images).toBe(1);
    const res = await env.core.files.trash(await env.ids());
    expect(res.trashed).toBe(0);
    renameSync(`${env.lib}-weg`, env.lib);
  });

  it('scans one folder, merges nested roots and can be stopped', async () => {
    const sub = path.join(env.lib, 'sub');
    await makeImage(path.join(sub, 'x.jpg'));
    const child = await env.core.library.addRoot(sub);
    await env.scan();
    const id = await env.id('x.jpg');
    const parent = await env.core.library.addRoot(env.lib, { autoScan: false });
    expect(parent.id).not.toBe(child.id);
    expect(await env.core.library.roots()).toHaveLength(1);
    expect((await env.core.library.image(id)).root_id).toBe(parent.id);
    expect((await env.core.library.addRoot(sub)).id).toBe(parent.id);
    await env.scan();
    await makeImage(path.join(sub, 'y.jpg'));
    await env.core.scan.startFolder(sub);
    await env.scan();
    expect((await env.core.library.stats()).total_images).toBe(2);
    await env.core.scan.start();
    expect((await env.core.scan.stop()).queued).toBe(0);
    await env.scan();
    expect((await env.core.scan.status()).phase).toBe('cancelled');
    await expect(env.core.scan.startFolder(env.bin)).rejects.toMatchObject({ code: 'invalid_input' });
    await env.core.library.removeRoot(parent.id);
    expect((await env.core.library.stats()).total_images).toBe(0);
  });

  it('reads BMP files', async () => {
    const bmp = Buffer.alloc(54 + 16 * 2);
    bmp.write('BM');
    bmp.writeUInt32LE(54, 10);
    bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(5, 18);
    bmp.writeInt32LE(2, 22);
    bmp.writeUInt16LE(24, 28);
    writeFileSync(path.join(env.lib, 'x.bmp'), bmp);
    await env.core.library.addRoot(env.lib);
    await env.scan();
    const item = await env.core.library.image(await env.id('x.bmp'));
    expect(item).toMatchObject({ width: 5, height: 2 });
    expect(await ensureThumb(env.ctx, item)).not.toBeNull();
  });
});

describe('queries', () => {
  async function fixture() {
    await makeImage(path.join(env.lib, 'b.jpg'), { width: 4000, height: 2000 });
    await makeImage(path.join(env.lib, 'A.png'), { width: 20, height: 40 });
    await makeImage(path.join(env.lib, 'sub', 'c.gif'), { width: 30, height: 30 });
    utimesSync(path.join(env.lib, 'b.jpg'), new Date(3000_000), new Date(3000_000));
    utimesSync(path.join(env.lib, 'A.png'), new Date(2000_000), new Date(2000_000));
    utimesSync(path.join(env.lib, 'sub', 'c.gif'), new Date(1000_000), new Date(1000_000));
    await env.core.library.addRoot(env.lib);
    await env.scan();
  }

  it('sorts and filters', async () => {
    await fixture();
    expect(await env.names()).toEqual(['A.png', 'b.jpg', 'c.gif']);
    expect(await env.names({ sort_order: 'desc' })).toEqual(['c.gif', 'b.jpg', 'A.png']);
    expect(await env.names({ sort_by: 'mtime' })).toEqual(['c.gif', 'A.png', 'b.jpg']);
    expect((await env.names({ sort_by: 'size', sort_order: 'desc' }))[0]).toBe('b.jpg');
    expect(await env.names({ sort_by: 'ctime' })).toHaveLength(3);
    expect(await env.ids({ sort_by: 'random', seed: 7 })).toEqual(await env.ids({ sort_by: 'random', seed: 7 }));
    expect(await env.names({ orientation: 'landscape' })).toEqual(['b.jpg']);
    expect(await env.names({ orientation: 'portrait' })).toEqual(['A.png']);
    expect(await env.names({ orientation: 'square' })).toEqual(['c.gif']);
    expect(await env.names({ orientation: 'gif' })).toEqual(['c.gif']);
    expect(await env.names({ min_edge: 3840 })).toEqual(['b.jpg']);
    expect(await env.names({ q: 'SUB' })).toEqual(['c.gif']);
    expect(await env.names({ view: 'folder', folder: env.lib, recursive: false })).toEqual(['A.png', 'b.jpg']);
    expect(await env.names({ view: 'folder', folder: env.lib.toUpperCase() })).toHaveLength(3);
    expect(await env.names({ aura_filter: 'on_aura' })).toEqual([]);
    expect(await env.names({ aura_filter: 'not_on_aura' })).toHaveLength(3);
    const page = await env.core.library.images({ offset: 1, limit: 1 });
    expect([page.total, page.items[0]!.filename]).toEqual([3, 'b.jpg']);
  });

  it('favorites, recent, unsorted and order of imagesByIds', async () => {
    await fixture();
    const [a, b, c] = await env.ids();
    expect(await env.core.library.setFavorite([a!, b!], true)).toEqual({ updated: 2 });
    expect(await env.names({ view: 'favorites' })).toEqual(['A.png', 'b.jpg']);
    await env.core.library.markViewed(a!);
    await wait(20);
    await env.core.library.markViewed(c!);
    expect(await env.names({ view: 'recent' })).toEqual(['c.gif', 'A.png']);
    const group = await env.core.groups.create({ name: 'G', folders: [path.join(env.lib, 'sub')] });
    await env.core.groups.assign(group.id, [a!], 'add');
    expect(await env.names({ view: 'unsorted' })).toEqual(['b.jpg']);
    expect(await env.core.library.stats()).toMatchObject({ total_unsorted: 1, total_favorites: 2, total_recent: 2, total_collections: 1 });
    expect((await env.core.library.imagesByIds([c!, 999, a!])).map((i) => i.id)).toEqual([c, a]);
    const where = buildCollectionWhere({ id: group.id, folders: [path.join(env.lib, 'sub')] });
    expect(env.ctx.db.prepare(`SELECT count(*) AS n FROM images i WHERE ${where.sql}`).get(...where.params)!.n).toBe(2);
    expect(await env.core.library.removeFromLibrary([a!])).toEqual({ removed: 1 });
    expect(exists(path.join(env.lib, 'A.png'))).toBe(true);
  });
});

describe('groups and settings', () => {
  it('moves the hotkey, toggles membership and validates', async () => {
    await makeImage(path.join(env.lib, 'x.jpg'));
    await env.core.library.addRoot(env.lib);
    await env.scan();
    const id = await env.id('x.jpg');
    const one = await env.core.groups.create({ name: 'Eins', hotkey: '1', interval_seconds: 0.1 });
    expect(one.interval_seconds).toBe(0.5);
    const two = await env.core.groups.create({ name: 'Zwei', hotkey: '1' });
    expect((await env.core.groups.list()).map((g) => [g.name, g.hotkey])).toEqual([['Zwei', '1'], ['Eins', null]]);
    await env.core.groups.update(one.id, { hotkey: '1' });
    expect((await env.core.groups.list()).map((g) => [g.name, g.hotkey])).toEqual([['Eins', '1'], ['Zwei', null]]);
    expect((await env.core.groups.update(one.id, { hotkey: null, color: '#000000' })).hotkey).toBeNull();
    await expect(Promise.resolve().then(() => env.core.groups.create({ name: 'Zwei' }))).rejects.toMatchObject({ code: 'name_taken' });
    await expect(Promise.resolve().then(() => env.core.groups.update(two.id, { name: 'Eins' }))).rejects.toMatchObject({ code: 'name_taken' });
    expect(await env.core.groups.assign(one.id, [id], 'toggle')).toMatchObject({ action: 'add', added: 1 });
    expect(await env.core.groups.assign(one.id, [id], 'toggle')).toMatchObject({ action: 'remove', removed: 1 });
    expect((await env.core.groups.addFolder(one.id, env.lib)).image_count).toBe(1);
    expect((await env.core.groups.removeFolder(one.id, env.lib.toUpperCase())).folders).toEqual([]);
    await env.core.groups.remove(two.id);
    await expect(Promise.resolve().then(() => env.core.groups.remove(two.id))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('remembers the slideshow window without events or backup', async () => {
    const group = await env.core.groups.create({ name: 'G' });
    const events = env.events.length;
    await env.core.groups.setPipBounds(group.id, { x: -10.4, y: 20.6, width: 100, height: 90.2 });
    expect((await env.core.groups.list())[0]).toMatchObject({ pip_x: -10, pip_y: 21, pip_width: 220, pip_height: 150, updated_at: group.updated_at });
    expect(env.events).toHaveLength(events);
    await expect(Promise.resolve().then(() => env.core.groups.setPipBounds(99, { x: 0, y: 0, width: 300, height: 300 }))).rejects.toMatchObject({ code: 'not_found' });
    expect(Object.hasOwn(env.core.groups, 'setPipBounds')).toBe(true);
  });

  it('stores preferences', async () => {
    const s = env.core.settings;
    expect(await s.session()).toEqual({ tabs: [], active_index: 0, saved_pips: [] });
    await s.saveTabs([{ title: 't', view: 'all' }], 0);
    expect((await s.session()).tabs).toHaveLength(1);
    expect(await s.conflictDefaults()).toEqual({ exact: 'trash_source', diff: 'skip' });
    expect(await s.setConflictDefaults({ diff: 'rename' })).toEqual({ exact: 'trash_source', diff: 'rename' });
    expect(await s.setQuickTarget('3', env.lib + '\\')).toEqual({ '3': env.lib });
    expect(await s.setQuickTarget('3', null)).toEqual({});
    await s.setUi('size', 200);
    expect(await s.getUi()).toEqual({ size: 200 });
  });
});

describe('duplicates', () => {
  const pattern = async (file: string, width: number, seed: number) => {
    const raw = Buffer.alloc(9 * 8 * 3);
    for (let i = 0; i < 72; i++) raw.fill(((i * seed * 7919) >> 3) % 256, i * 3, i * 3 + 3);
    mkdirSync(path.dirname(file), { recursive: true });
    await sharp(raw, { raw: { width: 9, height: 8, channels: 3 } }).resize(width, width, { kernel: 'cubic' }).jpeg({ quality: 90 }).toFile(file);
  };

  it('finds exact and similar images, best first, and can be cancelled', async () => {
    await pattern(path.join(env.lib, 'gross.jpg'), 400, 11);
    await pattern(path.join(env.lib, 'klein.jpg'), 200, 11);
    await pattern(path.join(env.lib, 'anders.jpg'), 300, 5);
    writeFileSync(path.join(env.lib, 'kopie.jpg'), readFileSync(path.join(env.lib, 'anders.jpg')));
    await env.core.library.addRoot(env.lib);
    await env.scan();
    const res = await env.duplicates(true);
    expect(res.error).toBeNull();
    const view = res.groups.map((g) => [g.kind, g.items.map((i) => i.filename).sort()]);
    expect(view).toEqual([['exact', ['anders.jpg', 'kopie.jpg']], ['similar', ['gross.jpg', 'klein.jpg']]]);
    expect(res.groups[1]!.items[0]!.filename).toBe('gross.jpg');
    expect((await env.duplicates(false)).groups).toHaveLength(1);
    await env.core.duplicates.start({ similar: true });
    await env.core.duplicates.stop();
    while ((await env.core.duplicates.status()).running) await wait(5);
    expect((await env.core.duplicates.status()).groups).toEqual([]);
  });

  it('groups 50000 hashes without comparing all pairs', async () => {
    const { groupSimilar } = await import('../../src/core/duplicates.ts');
    const items = Array.from({ length: 50_000 }, (_, i) => ({ id: i, dhash: createHash('sha1').update(String(i)).digest('hex').slice(0, 16) }));
    items.push({ id: -1, dhash: (BigInt(`0x${items[0]!.dhash}`) ^ 0b111111n).toString(16).padStart(16, '0') });
    const groups = await groupSimilar(items);
    expect(groups.map((g) => g.map((e) => e.id))).toEqual([[0, -1]]);
  });
});
