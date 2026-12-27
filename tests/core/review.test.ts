import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { fsOps } from '../../src/core/fileops.ts';
import { type Env, makeEnv } from './helpers.ts';
import sharp from 'sharp';

let env: Env;
const rename = fsOps.rename;
const pic = async (file: string, color: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  await sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).jpeg().toFile(file);
};
const at = (...p: string[]) => path.join(env.lib, ...p);
const scan = async () => { await env.core.library.addRoot(env.lib); await env.scan(); };
beforeEach(async () => { env = await makeEnv(); });
afterEach(async () => { fsOps.rename = rename; await env.close(); });

it('follows junctions once and never in circles', async () => {
  const outside = path.join(env.dir, 'anderswo');
  await pic(at('a.jpg'), 'red');
  await pic(path.join(outside, 'fav.jpg'), 'blue');
  symlinkSync(outside, at('verknuepft'), 'junction');
  symlinkSync(env.lib, path.join(outside, 'zurueck'), 'junction');
  symlinkSync(env.lib, at('kreis'), 'junction');
  await scan();
  expect(await env.names()).toEqual(['a.jpg', 'fav.jpg']);
  await env.core.library.setFavorite([await env.id('fav.jpg')], true);
  await env.core.scan.start();
  await env.scan();
  expect(await env.names({ view: 'favorites' })).toEqual(['fav.jpg']);
});

it('backs up groups with names that objects already know', async () => {
  await pic(at('a.jpg'), 'red');
  await scan();
  for (const name of ['constructor', '__proto__']) {
    const g = await env.core.groups.create({ name });
    await env.core.groups.assign(g.id, await env.ids(), 'add');
  }
  const saved = JSON.parse(readFileSync((await env.core.backup.save()).path, 'utf8')) as { collection_images: Record<string, string[]> };
  expect(Object.keys(saved.collection_images)).toEqual(['constructor', '__proto__']);
});

it('replace keeps the old file when the new one is locked', async () => {
  await pic(at('A', 'foto.jpg'), 'red');
  await pic(at('Z', 'foto.jpg'), 'blue');
  await scan();
  const before = readFileSync(at('Z', 'foto.jpg'));
  const [item] = (await env.core.library.images({ folder: at('A'), view: 'folder' })).items;
  fsOps.rename = async () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); };
  const r = await env.core.files.executeMove([{ image_id: item!.id, resolution: 'replace' }], at('Z'));
  expect(r).toMatchObject({ replaced: 0, errors: [expect.stringContaining('EBUSY')] });
  expect(env.trashed).toEqual([]);
  expect(readFileSync(at('Z', 'foto.jpg')).equals(before)).toBe(true);
  expect(readdirSync(at('Z'))).toEqual(['foto.jpg']);
});

it('two photos of one move never replace each other', async () => {
  await pic(at('A', 'foto.jpg'), 'red');
  await pic(at('B', 'foto.jpg'), 'green');
  await pic(at('Z', 'foto.jpg'), 'blue');
  await scan();
  const ids: number[] = [];
  for (const f of ['A', 'B']) ids.push((await env.core.library.images({ folder: at(f), view: 'folder' })).items[0]!.id);
  await env.core.library.setFavorite([ids[0]!], true);
  const r = await env.core.files.executeMove(ids.map((image_id) => ({ image_id, resolution: 'replace' as const })), at('Z'));
  expect(r).toMatchObject({ replaced: 1, moved: 1, errors: [] });
  expect(env.trashed).toHaveLength(1);
  expect(readdirSync(at('Z')).sort()).toEqual(['foto (2).jpg', 'foto.jpg']);
  expect(await env.names({ view: 'favorites' })).toEqual(['foto.jpg']);
  expect((await env.core.files.undo()).undone).toBe(2);
});

it('undo can be repeated after a file was locked', async () => {
  await pic(at('A', 'foto.jpg'), 'red');
  mkdirSync(at('Z'));
  await scan();
  await env.core.files.executeMove([{ image_id: (await env.ids())[0]!, resolution: 'move' }], at('Z'));
  fsOps.rename = async () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); };
  expect((await env.core.files.undo()).undone).toBe(0);
  fsOps.rename = rename;
  expect((await env.core.files.undo()).undone).toBe(1);
  expect(existsSync(at('A', 'foto.jpg'))).toBe(true);
});

it('the copy that stays takes over favourite and groups', async () => {
  await pic(at('A', 'foto.jpg'), 'red');
  mkdirSync(at('Z'));
  copyFileSync(at('A', 'foto.jpg'), at('Z', 'foto.jpg'));
  await scan();
  const [item] = (await env.core.library.images({ folder: at('A'), view: 'folder' })).items;
  const g = await env.core.groups.create({ name: 'G' });
  await env.core.groups.assign(g.id, [item!.id], 'add');
  await env.core.library.setFavorite([item!.id], true);
  await env.core.files.executeMove([{ image_id: item!.id, resolution: 'trash_source' }], at('Z'));
  const left = (await env.core.library.images({ view: 'favorites' })).items;
  expect(left).toMatchObject([{ path: at('Z', 'foto.jpg'), collection_ids: [g.id] }]);
});

it('empty folders are checked again, quick targets follow a rename, missing files are counted', async () => {
  await pic(at('A', 'foto.jpg'), 'red');
  mkdirSync(at('leer', 'tief'), { recursive: true });
  await scan();
  expect(await env.core.files.emptyFolders()).toEqual([at('leer')]);
  writeFileSync(at('leer', 'tief', 'wichtig.docx'), 'x');
  await expect(env.core.files.trashFolder(at('leer'), true)).rejects.toMatchObject({ code: 'exists' });
  await env.core.settings.setQuickTarget('1', at('leer', 'tief'));
  await env.core.files.renameFolder(at('leer'), 'voll');
  expect(await env.core.settings.quickTargets()).toEqual({ '1': at('voll', 'tief') });
  const id = await env.id('foto.jpg');
  await env.ctx.platform.trash(at('A', 'foto.jpg'));
  expect(await env.core.files.preflightMove([id], at('voll'))).toMatchObject({ missing: 1, ready: [] });
});
