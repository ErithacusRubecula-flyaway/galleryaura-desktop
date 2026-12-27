import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAura, type Aura } from '../../src/aura/index.ts';
import { isAllowedImageUrl } from '../../src/aura/images.ts';
import { setSetting } from '../../src/core/index.ts';
import { fakeService } from './fake-service.ts';
import { createWorld, waitFor, type World } from './helpers.ts';

let world: World;
let aura: Aura;
let service: ReturnType<typeof fakeService>;
let ids: number[];
const FRAME = 'frame-1';

beforeEach(async () => {
  world = await createWorld();
  ids = [];
  for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) ids.push((await world.addImage(name)).id);
  service = fakeService();
  aura = createAura(world.ctx, { fetch: service.fetch, sleep: async () => {} });
  await aura.aura.setDirectEnabled(true);
  await aura.aura.login('alex@example.com', 'nur-ein-test');
});
afterEach(async () => {
  await aura.shutdown();
  await world.cleanup();
});

const attempt = async (call: () => unknown) => call();
const queue = () => aura.aura.queue();
const settled = () => waitFor(async () => {
  const q = await queue();
  return q.uploading === 0 && (q.pending === 0 || q.paused);
});
const send = async (image_ids: number[], extra = {}) => {
  await aura.aura.upload({ frame_id: FRAME, image_ids, ...extra });
  await settled();
};

describe('queue', () => {
  it('uploads, stores the token encrypted and never the password', async () => {
    await send(ids);
    expect(await queue()).toMatchObject({ done: 3, failed: 0, paused: false });
    expect(service.uploads()).toBe(3);
    const stored = JSON.stringify(world.ctx.db.prepare('SELECT * FROM aura_config').all());
    expect(stored).not.toContain('geheimes-token');
    expect(stored).not.toContain('nur-ein-test');
    const put = service.calls.find((c) => c.method === 'PUT' && c.url.host === 's3.amazonaws.com')!;
    expect(put.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AK\//);
  });

  it('retries after 429', async () => {
    service.failNext('batch_update', 429);
    await send([ids[0]!]);
    expect(await queue()).toMatchObject({ done: 1, failed: 0 });
    expect(service.paths().filter((p) => p.includes('batch_update'))).toHaveLength(2);
  });

  it('records a lasting error and retries it on request', async () => {
    service.failNext('batch_update', 500, 3);
    await send([ids[0]!]);
    expect((await queue()).jobs[0]).toMatchObject({ status: 'error', error: 'Fehler vom Testdienst' });
    await aura.aura.retryFailed();
    await settled();
    expect(await queue()).toMatchObject({ done: 1, failed: 0 });
  });

  it('pauses on 401 and keeps the job', async () => {
    service.failNext('batch_update', 401);
    await send([ids[0]!]);
    const q = await queue();
    expect(q).toMatchObject({ paused: true, pending: 1, failed: 0 });
    expect(q.last_error).toContain('abgelaufen');
    expect((await aura.aura.status()).session_expired).toBe(true);
  });

  it('cancels pending and running jobs', async () => {
    await aura.aura.pauseQueue();
    await aura.aura.upload({ frame_id: FRAME, image_ids: ids });
    expect(await aura.aura.cancelUploads()).toMatchObject({ canceled: 3, pending: 0 });
    await aura.aura.clearFinished();
    const release = service.hold('batch_update');
    await aura.aura.resumeQueue();
    await aura.aura.upload({ frame_id: FRAME, image_ids: [ids[0]!] });
    await waitFor(() => service.paths().some((p) => p.includes('batch_update')));
    await aura.aura.cancelUploads((await queue()).jobs[0]!.id);
    release();
    await waitFor(() => service.paths().some((p) => p.endsWith('/select_asset')));
    expect((await queue()).jobs[0]!.status).toBe('canceled');
  });

  it('switching off pauses the queue and stops all network calls', async () => {
    await aura.aura.setDirectEnabled(false);
    expect((await queue()).paused).toBe(true);
    const before = service.calls.length;
    for (const call of [() => aura.aura.upload({ frame_id: FRAME, image_ids: ids }), () => aura.aura.frames(true), () => aura.aura.retryFailed()]) {
      await expect(attempt(call)).rejects.toMatchObject({ code: 'aura_disabled' });
    }
    expect((await aura.aura.frames()).frames).toHaveLength(1);
    await aura.aura.logout();
    expect(service.calls.length).toBe(before);
  });
});

describe('duplicates', () => {
  it('skip, reselect a hidden photo, reupload by policy or on request', async () => {
    await send([ids[0]!]);
    await send([ids[0]!]);
    expect(await queue()).toMatchObject({ done: 1, skipped: 1 });
    expect(service.uploads()).toBe(1);
    await aura.aura.assets(FRAME, { refresh: true });
    await aura.aura.hideAssets(FRAME, ['remote-1']);
    await send([ids[0]!]);
    expect(service.assets[0].selected).toBe(true);
    expect(service.uploads()).toBe(1);
    await send([ids[0]!], { force_reupload: true });
    expect(service.uploads()).toBe(2);
    await aura.aura.setPreferences({ duplicate_policy: 'reupload' });
    await send([ids[0]!]);
    expect(service.uploads()).toBe(3);
  });

  it('the same picture queued twice at once is uploaded once', async () => {
    await send([ids[0]!, ids[0]!]);
    await aura.aura.upload({ frame_id: FRAME, image_ids: [ids[1]!] });
    await aura.aura.upload({ frame_id: FRAME, image_ids: [ids[1]!] });
    await settled();
    expect(service.uploads()).toBe(2);
  });
});

describe('group sync, recall, safe mode', () => {
  const group = () => {
    world.ctx.db.prepare("INSERT INTO collections (name, created_at, updated_at) VALUES ('Urlaub', 1, 1)").run();
    const add = world.ctx.db.prepare('INSERT INTO collection_images (collection_id, image_path, added_at) SELECT 1, path, 1 FROM images WHERE id = ?');
    add.run(ids[0]!);
    add.run(ids[1]!);
  };

  it('additive adds, exclusive hides the rest', async () => {
    group();
    await send([ids[2]!]);
    expect(await aura.aura.syncGroup(1, FRAME, 'additive')).toEqual({ total_group_images: 2, reselected: 0, queued_uploads: 2, excluded_others: 0 });
    await settled();
    expect(service.assets.filter((a) => a.selected)).toHaveLength(3);
    const exclusive = await aura.aura.syncGroup(1, FRAME, 'exclusive_scene');
    expect(exclusive).toMatchObject({ queued_uploads: 0, excluded_others: 1 });
    expect(service.assets.filter((a) => a.selected)).toHaveLength(2);
    expect((await aura.aura.status()).group_links).toMatchObject([{ collection_id: 1, sync_mode: 'exclusive_scene' }]);
  });

  it('recall removes from the frame only; safe mode blocks removing', async () => {
    await send([ids[0]!, ids[1]!]);
    await expect(Promise.resolve().then(() => aura.aura.removeAssets(FRAME, ['remote-1']))).rejects.toMatchObject({ code: 'safe_mode' });
    expect(service.assets).toHaveLength(2);
    expect((await aura.aura.recallImages(FRAME, [ids[0]!])).removed_image_ids).toEqual([ids[0]]);
    expect(service.assets).toHaveLength(1);
    setSetting(world.ctx, 'safe_mode', '0');
    await aura.aura.removeAssets(FRAME, [service.assets[0].id]);
    expect(service.assets).toHaveLength(0);
  });

  it('reconcile links remote photos to local files', async () => {
    service.assets.push({ id: 'old-1', original_file_name: 'b.jpg', width: 320, height: 200 });
    expect(await aura.aura.reconcile(FRAME)).toEqual({ remote_total: 1, matched: 1 });
    expect((await aura.aura.assets(FRAME)).items[0]!.local_image_id).toBe(ids[1]);
  });
});

describe('remote pictures', () => {
  it('only the listed hosts over https', () => {
    for (const url of ['https://imgproxy.pushd.com/a', 'https://x.auraframes.com/a', 'https://s3.amazonaws.com/a', 'https://images.senseapp.co/a', 'https://d1a2y8pfnfh44t.cloudfront.net/a']) {
      expect(isAllowedImageUrl(url), url).toBe(true);
    }
    for (const url of ['http://imgproxy.pushd.com/a', 'https://evil.amazonaws.com/a', 'https://x.cloudfront.net/a', 'https://pushd.com.evil.de/a', 'https://imgproxy.pushd.com:8443/a', 'https://u@imgproxy.pushd.com/a', 'file:///c:/a']) {
      expect(isAllowedImageUrl(url), url).toBe(false);
    }
  });

  it('serves media://aura keys, follows redirects only to allowed hosts, images only', async () => {
    let target = 'https://s3.amazonaws.com/final.jpg';
    let type = 'image/jpeg';
    const seen: string[] = [];
    await aura.shutdown();
    aura = createAura(world.ctx, {
      fetch: async (input, init) => {
        const url = String(input);
        if (url.includes('api.pushd.com')) return service.fetch(input, init);
        seen.push(url);
        if (url.includes('imgproxy')) return new Response(null, { status: 302, headers: { location: target } });
        return new Response('bild', { headers: { 'content-type': type } });
      }
    });
    service.assets.push({ id: 'x1', thumbnail_url: 'https://imgproxy.pushd.com/1.jpg' }, { id: 'x2', thumbnail_url: 'https://imgproxy.pushd.com/2.jpg' });
    const { items } = await aura.aura.assets(FRAME, { refresh: true });
    const keys = items.map((a) => a.thumb_url!.replace('media://aura/', ''));
    expect(items[0]!.thumb_url).toMatch(/^media:\/\/aura\/[0-9a-f]{32}$/);
    const file = await aura.imageFile(keys[0]!);
    expect(file).toMatchObject({ mime: 'image/jpeg' });
    expect(file!.path.startsWith(world.ctx.dirs.auraThumbs)).toBe(true);
    target = 'https://evil.example.com/x.jpg';
    expect(await aura.imageFile(keys[1]!)).toBeNull();
    expect(seen.some((u) => u.includes('evil'))).toBe(false);
    target = 'https://s3.amazonaws.com/page';
    type = 'text/html';
    expect(await aura.imageFile(keys[1]!)).toBeNull();
    expect(await aura.imageFile('../../x')).toBeNull();
  });
});
