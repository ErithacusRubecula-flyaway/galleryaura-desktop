import { request, type IncomingHttpHeaders } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMobile } from '../../src/mobile/index.ts';
import { getLanIp, isPrivateAddress } from '../../src/mobile/net.ts';
import { createWorld, type World } from '../aura/helpers.ts';

let world: World;
let mobile: ReturnType<typeof createMobile>;
let port: number;
let cookie = '';
let firstId: number;

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: any;
}

function call(url: string, options: { method?: string; host?: string; headers?: Record<string, string>; cookie?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: options.host ?? `127.0.0.1:${port}`, connection: 'close', ...options.headers };
    const jar = options.cookie ?? cookie;
    if (jar) headers.cookie = jar;
    const req = request({ host: '127.0.0.1', port, path: url, method: options.method ?? 'GET', headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (chunk: Buffer) => parts.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString();
        const type = String(res.headers['content-type']);
        resolve({ status: res.statusCode!, headers: res.headers, text, json: type.startsWith('application/json') && text ? JSON.parse(text) : null });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

const authPath = async () => new URL((await mobile.mobile.status()).auth_url!).pathname + new URL((await mobile.mobile.status()).auth_url!).search;
async function pair(): Promise<string> {
  const reply = await call(await authPath(), { cookie: '', headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari/1' } });
  return String(reply.headers['set-cookie']).split(';')[0]!;
}

beforeAll(async () => {
  world = await createWorld();
  firstId = (await world.addImage('strand.jpg', 2000, 1200)).id;
  await world.addImage('berg_1.jpg', 320, 200, path.join(world.photos, 'Urlaub'));
  await world.addImage('see.jpg', 320, 200, path.join(world.photos, 'Urlaub', 'See'));
  world.ctx.db.prepare("INSERT INTO collections (name, folders_json, created_at, updated_at) VALUES ('Reise', ?, 1, 1)").run(JSON.stringify([path.join(world.photos, 'Urlaub')]));
  mobile = createMobile(world.ctx, { host: '127.0.0.1', port: 0 });
  const status = await mobile.mobile.start();
  expect(status).toMatchObject({ running: true, lan_ip: '127.0.0.1', error: null });
  expect(status.qr_svg).toContain('<svg');
  port = status.port;
});
afterAll(async () => {
  await mobile.shutdown();
  await world.cleanup();
});

describe('access', () => {
  it('refuses everything without pairing', async () => {
    for (const url of ['/api/mobile/info', `/api/mobile/media/${firstId}`]) expect((await call(url)).status).toBe(401);
    for (const url of ['/', '/static/app.js']) {
      const reply = await call(url);
      expect(reply.status).toBe(401);
      expect(reply.headers['content-security-policy']).toContain("style-src 'sha256-");
    }
  });

  it('accepts a token only once and sets a strict cookie', async () => {
    const url = await authPath();
    expect((await call(url, { method: 'HEAD' })).status).toBe(401);
    const first = await call(url);
    expect(first.status).toBe(303);
    expect(String(first.headers['set-cookie'])).toContain('HttpOnly; SameSite=Strict');
    expect((await call(url)).status).toBe(401);
    cookie = String(first.headers['set-cookie']).split(';')[0]!;
    const status = await mobile.mobile.status();
    expect(status.devices).toHaveLength(1);
    expect(cookie).not.toContain(status.devices[0]!.session_id);
    expect(world.events.some((e) => e.name === 'mobile-connected')).toBe(true);
  });

  it('checks host, method and cross-site requests', async () => {
    expect((await call('/api/mobile/info', { host: 'evil.example.com' })).status).toBe(403);
    const post = await call('/api/mobile/info', { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.allow).toBe('GET, HEAD');
    expect((await call('/api/mobile/info', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('::ffff:192.168.1.5')).toBe(true);
    const adapter = (address: string) => [{ address, family: 'IPv4', internal: false }] as any;
    expect(getLanIp({ 'vEthernet (WSL)': adapter('192.168.56.1'), WLAN: adapter('10.0.0.7'), x: adapter('8.8.8.8') })).toBe('10.0.0.7');
  });
});

describe('content', () => {
  it('serves the app with security headers', async () => {
    for (const url of ['/', '/manifest.json', '/static/app.js', '/static/app.css', '/static/icon.svg']) {
      const reply = await call(url);
      expect(reply.status, url).toBe(200);
      expect(reply.headers['content-security-policy']).toContain("default-src 'none'");
      expect(reply.headers['content-security-policy']).not.toContain('unsafe');
      expect(reply.headers['x-content-type-options']).toBe('nosniff');
    }
    for (const url of ['/static/../index.ts', '/static/%2e%2e/index.ts', '/static/index.ts']) expect((await call(url)).status).toBe(404);
  });

  it('delivers folders, groups and photos without any path in JSON', async () => {
    const top = (await call('/api/mobile/folders')).json;
    expect(top.folders.map((f: any) => f.name)).toEqual(['Urlaub']);
    const inside = (await call(`/api/mobile/folders?parent_id=${top.folders[0].id}`)).json;
    expect(inside.parent.trail).toHaveLength(1);
    expect(inside.folders[0]).toMatchObject({ name: 'See', total_count: 1 });
    const folderId = top.folders[0].id;
    expect((await call(`/api/mobile/images?folder_id=${folderId}`)).json.total).toBe(1);
    expect((await call(`/api/mobile/images?folder_id=${folderId}&include_subfolders=true`)).json.total).toBe(2);
    expect((await call('/api/mobile/collections')).json.collections[0]).toMatchObject({ name: 'Reise', image_count: 2 });
    expect((await call('/api/mobile/images?collection_id=1')).json.total).toBe(2);
    expect((await call('/api/mobile/images?q=berg_')).json.total).toBe(1);
    expect((await call('/api/mobile/images?q=ga-test')).json.total).toBe(0);
    expect((await call('/api/mobile/slideshow?favorites_only=true')).json.total).toBe(0);
    for (const url of ['info', 'folders', 'collections', 'images', `images/${firstId}`, 'slideshow']) {
      const reply = await call(`/api/mobile/${url}`);
      expect(reply.status, url).toBe(200);
      expect(reply.text).not.toMatch(/[A-Za-z]:\\|\\\\|ga-test-|AppData/);
    }
  });

  it('delivers thumbnail, preview and original', async () => {
    expect((await call(`/api/mobile/thumb/${firstId}`)).headers['content-type']).toBe('image/webp');
    expect((await call(`/api/mobile/preview/${firstId}`)).headers['content-type']).toBe('image/webp');
    const media = await call(`/api/mobile/media/${firstId}`);
    expect(media.headers['content-disposition']).toContain('filename="strand.jpg"');
    expect((await call('/api/mobile/thumb/999')).status).toBe(404);
  });
});

describe('disconnecting', () => {
  it('works at once, for one and for all', async () => {
    const [device] = (await mobile.mobile.status()).devices;
    await mobile.mobile.revoke(device!.session_id);
    expect((await call('/api/mobile/info')).status).toBe(401);
    const a = await pair();
    const b = await pair();
    expect((await call('/api/mobile/info', { cookie: a })).status).toBe(200);
    const before = (await mobile.mobile.status()).token_version;
    expect((await mobile.mobile.revokeAll()).devices).toEqual([]);
    expect((await mobile.mobile.status()).token_version).toBeGreaterThan(before);
    expect((await call('/api/mobile/info', { cookie: b })).status).toBe(401);
  });

  it('keeps options and stops', async () => {
    expect(await mobile.mobile.setOptions({ auto_start: false })).toMatchObject({ auto_start: false, show_qr_on_start: true });
    const stopped = await mobile.mobile.stop();
    expect(stopped).toMatchObject({ running: false, url: null, auth_url: null, qr_svg: null });
    await expect(call('/')).rejects.toThrow();
  });
});
