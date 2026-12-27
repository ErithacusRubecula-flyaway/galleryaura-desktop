import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import { IMAGE_EXTENSIONS } from '../core/context.ts';
import type { ImageItem } from '../shared/types.ts';

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
};

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, stream: true } }]);
}

async function file(path: string, cache: string, mime = MIME[extname(path).toLowerCase()]): Promise<Response> {
  if (!mime) return new Response(null, { status: 415 });
  const info = await stat(path);
  if (!info.isFile()) return new Response(null, { status: 404 });
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
    headers: { 'content-type': mime, 'content-length': String(info.size), 'cache-control': cache, 'x-content-type-options': 'nosniff' }
  });
}

/**
 * media://thumb/<id>?v=<hash>  media://image/<id>  media://aura/<key>  media://disk/<encoded path>
 * Only our own windows can load these.
 */
export function serveMedia(source: {
  image(id: number): Promise<ImageItem>;
  thumb(image: ImageItem): Promise<string | null>;
  aura(key: string): Promise<{ path: string; mime: string } | null>;
}): void {
  protocol.handle('media', async (request) => {
    const url = new URL(request.url);
    const key = decodeURIComponent(url.pathname.slice(1));
    try {
      switch (url.hostname) {
        case 'thumb': {
          const image = await source.image(Number(key));
          const thumb = await source.thumb(image);
          return await file(thumb ?? image.path, thumb && url.searchParams.has('v') ? 'max-age=31536000, immutable' : 'no-cache');
        }
        case 'image':
          return await file((await source.image(Number(key))).path, 'no-cache');
        case 'aura': {
          const hit = await source.aura(key);
          return hit ? await file(hit.path, 'max-age=86400', hit.mime) : new Response(null, { status: 404 });
        }
        case 'disk':
          return IMAGE_EXTENSIONS.has(extname(key).toLowerCase()) ? await file(key, 'no-cache') : new Response(null, { status: 415 });
        default:
          return new Response(null, { status: 404 });
      }
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
