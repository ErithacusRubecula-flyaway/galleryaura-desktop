import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAura, type Aura } from '../../src/aura/index.ts';
import { exifCaptureDate, prepareJpeg } from '../../src/aura/image-prep.ts';
import { createWorld, waitFor, type World } from './helpers.ts';

let world: World;
let aura: Aura;
const network = vi.fn(async () => new Response('', { status: 500 }));
const ids: number[] = [];

beforeAll(async () => {
  world = await createWorld();
  for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) ids.push((await world.addImage(name)).id);
  aura = createAura(world.ctx, { fetch: network, demoDelayMs: 5 });
});
afterAll(async () => {
  await aura.shutdown();
  await world.cleanup();
});

const attempt = async (call: () => unknown) => call();
const idle = () => waitFor(async () => (await aura.aura.queue()).pending + (await aura.aura.queue()).uploading === 0);

describe('switched off', () => {
  it('is off by default and every real action is refused without network', async () => {
    const status = await aura.aura.status();
    expect(status).toMatchObject({ direct_enabled: false, authenticated: false, mock_mode: false });
    for (const call of [
      () => aura.aura.login('a@example.com', 'x'),
      () => aura.aura.frame('frame-1'),
      () => aura.aura.upload({ frame_id: 'frame-1', image_ids: ids }),
      () => aura.aura.resumeQueue(),
      () => aura.aura.syncGroup(1, 'frame-1', 'additive')
    ]) {
      await expect(attempt(call)).rejects.toMatchObject({ code: 'aura_disabled' });
    }
    expect(await aura.aura.frames(true)).toEqual({ frames: [] });
    expect(await aura.imageFile('0'.repeat(32))).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('exports still work and never overwrite', async () => {
    const out = path.join(world.dir, 'export');
    await aura.aura.exportForWebUploader([ids[0]!], out);
    await writeFile(path.join(out, 'b.jpg'), 'vorhanden');
    const result = await aura.aura.exportForWebUploader([ids[0]!, ids[1]!, 9999], out);
    expect(result.written).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect((await readdir(out)).sort()).toEqual(['a (2).jpg', 'a.jpg', 'b (2).jpg', 'b.jpg']);
    expect(await readFile(path.join(out, 'b.jpg'), 'utf8')).toBe('vorhanden');
  });

  it('writes one unsent mail draft per photo and rejects header injection', async () => {
    const out = path.join(world.dir, 'mail');
    for (const bad of ['rahmen@example.com\r\nBcc: x@example.com', 'rahmen@example.com\n', 'a@b.de, c@d.de', 'x']) {
      await expect(Promise.resolve().then(() => aura.aura.exportMailDrafts(ids, out, bad))).rejects.toMatchObject({ code: 'invalid_input' });
    }
    const result = await aura.aura.exportMailDrafts(ids, out, 'rahmen@example.com');
    expect(result).toMatchObject({ written: 3, errors: [] });
    const mail = await readFile(path.join(out, 'a.eml'), 'utf8');
    expect(mail).toContain('To: rahmen@example.com\r\n');
    expect(mail).toContain('X-Unsent: 1\r\n');
    expect(network).not.toHaveBeenCalled();
  });
});

describe('image preparation', () => {
  it('applies EXIF orientation, rotation, crop and size limit, keeps the capture date', async () => {
    const file = path.join(world.dir, 'rotated.jpg');
    await sharp({ create: { width: 4000, height: 2000, channels: 3, background: '#336699' } })
      .withExif({ IFD2: { DateTimeOriginal: '2020:05:06 07:08:09' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toFile(file);
    const upright = await prepareJpeg(file, { profile: 'compact', hash: 'h', keepCaptureDate: true });
    expect([upright.width, upright.height]).toEqual([960, 1920]);
    expect(upright.takenAt).toBe('2020-05-06T07:08:09.000Z');
    expect(exifCaptureDate((await sharp(upright.jpeg).metadata()).exif!)).toBe('2020:05:06 07:08:09');
    const edited = await prepareJpeg(file, { profile: 'high', hash: 'h', rotationCw: 90, crop: { x: 0, y: 0, w: 0.5, h: 1 } });
    expect([edited.width, edited.height]).toEqual([2000, 2000]);
    expect(edited.jpeg.length).toBeLessThanOrEqual(9_200_000);
  });
});

describe('demo mode', () => {
  it('runs the whole flow without network', async () => {
    const status = await aura.aura.enableDemo();
    expect(status).toMatchObject({ authenticated: true, mock_mode: true, user_name: 'Alex (Demo-Modus)', direct_enabled: false });
    const { frames } = await aura.aura.frames();
    expect(frames).toHaveLength(2);
    const frame = frames.find((f) => f.id === 'demo-frame-livingroom') as any;
    expect(frame.wifi_network).toBe('Demo-WLAN');
    expect(frame.last_impression.asset.thumb_url).toMatch(/^media:\/\/thumb\/\d+$/);
    expect(frame.last_impression.asset.full_url).toMatch(/^media:\/\/image\/\d+$/);
    expect(JSON.stringify(frames)).not.toMatch(/auraframes\.com|best_thumb_url/);

    const before = await aura.aura.assets(frame.id);
    const preflight = await aura.aura.preflight(frame.id, ids);
    expect(preflight).toMatchObject({ total: 3, new_count: 3, frame_orientation: 'landscape' });

    const sent = await aura.aura.upload({ frame_id: frame.id, image_ids: ids, caption: 'Hallo', beam_immediately: true });
    expect(sent).toMatchObject({ queued: 3, beamed_directly: false });
    await idle();
    const queue = await aura.aura.queue();
    expect(queue).toMatchObject({ done: 3, failed: 0, skipped: 0, last_error: null });
    expect(queue.jobs[0]).toMatchObject({ status: 'done', progress: 100, filename: 'c.jpg', frame_name: frame.name, error: null });
    const after = await aura.aura.assets(frame.id);
    expect(after.counts.selected).toBe(before.counts.selected + 3);
    expect(after.items.some((a) => a.local_image_id === ids[0] && a.caption === 'Hallo')).toBe(true);
    await waitFor(() => world.events.some((e) => e.name === 'library-changed'));
    expect(world.events.some((e) => e.name === 'aura-queue')).toBe(true);
    expect(world.events.some((e) => e.name === 'aura-changed')).toBe(true);

    const first = after.items[0]!.id;
    await aura.aura.hideAssets(frame.id, [first]);
    expect((await aura.aura.assets(frame.id, { filter: 'excluded' })).items.map((a) => a.id)).toContain(first);
    await aura.aura.showAssets(frame.id, [first]);
    await aura.aura.setCaption(frame.id, first, 'Neu');
    await aura.aura.rotateAsset(frame.id, first, -90);
    expect((await aura.aura.assets(frame.id)).items.find((a) => a.id === first)).toMatchObject({ caption: 'Neu', rotation_cw: 270 });
    await aura.aura.goto(frame.id, { direction: 1 });
    await aura.aura.updateFrame(frame.id, { brightness: 40 });
    await expect(Promise.resolve().then(() => aura.aura.updateFrame(frame.id, { brightness: 400 }))).rejects.toMatchObject({ code: 'invalid_input' });
    const activity = (await aura.aura.activities(frame.id))[0]!;
    await aura.aura.comment(String(activity.id), 'Schön');

    await expect(Promise.resolve().then(() => aura.aura.removeAssets(frame.id, [first]))).rejects.toMatchObject({ code: 'safe_mode' });
    expect((await aura.aura.assets(frame.id)).items.map((a) => a.id)).toContain(first);
    const recalled = await aura.aura.recallImages(frame.id, [ids[0]!]);
    expect(recalled.removed_image_ids).toEqual([ids[0]]);
    expect((await aura.aura.preflight(frame.id, ids)).new_count).toBe(1);

    await aura.aura.logout();
    expect((await aura.aura.status()).authenticated).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });
});
