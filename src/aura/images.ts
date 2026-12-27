/** Remote preview pictures: the UI only sees media://aura/<key>, the download happens here. */
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const EXACT_HOSTS = new Set(['imgproxy.pushd.com', 'images.senseapp.co', 's3.amazonaws.com', 'd1a2y8pfnfh44t.cloudfront.net']);
const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

export function isAllowedImageUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return EXACT_HOSTS.has(host) || host.endsWith('.pushd.com') || host.endsWith('.auraframes.com');
}

export interface CachedImage {
  path: string;
  mime: string;
}

export async function cachedImage(dir: string, key: string): Promise<CachedImage | null> {
  for (const [mime, ext] of Object.entries(TYPES)) {
    const path = join(dir, `${key}.${ext}`);
    if (await stat(path).then((s) => s.isFile(), () => false)) return { path, mime };
  }
  return null;
}

export async function downloadImage(fetchImpl: typeof fetch, dir: string, key: string, source: string): Promise<CachedImage | null> {
  let url = source;
  const signal = AbortSignal.timeout(20_000);
  for (let hop = 0; hop <= 4; hop++) {
    if (!isAllowedImageUrl(url)) return null;
    const response = await fetchImpl(url, { redirect: 'manual', headers: { 'User-Agent': 'GalleryAura/1.0' }, signal });
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get('location');
      await response.body?.cancel();
      if (!next) return null;
      url = new URL(next, url).href;
      continue;
    }
    const mime = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const ext = TYPES[mime];
    if (!response.ok || !ext || Number(response.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES || !response.body) {
      await response.body?.cancel();
      return null;
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) return null;
      parts.push(chunk);
    }
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${key}.${ext}`);
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, Buffer.concat(parts));
    await rename(temp, path);
    return { path, mime };
  }
  return null;
}
