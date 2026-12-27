/** The read-only HTTP side: checks first, then a fixed set of routes. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { DatabaseSync } from 'node:sqlite';
import * as library from './library.ts';
import { isPrivateAddress } from './net.ts';
import type { Pairing } from './pairing.ts';
import type { MobileDevice } from '../shared/types.ts';

const COOKIE = 'gm_handy_sid';
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; " +
  "manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin'
};
const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
};
const STATIC: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.json': ['manifest.json', 'application/manifest+json'],
  '/static/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/static/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/static/icon.svg': ['icon.svg', 'image/svg+xml']
};

export interface HandlerDeps {
  db(): DatabaseSync;
  staticDir(): string;
  allowedHosts(): Set<string>;
  pairing: Pairing;
  paired(device: MobileDevice): void;
  collectionWhere: library.CollectionWhere;
  /** Path of a generated picture file, or null to fall back to the original. */
  thumb(row: library.Row): Promise<string | null>;
  preview(row: library.Row): Promise<string | null>;
  warn(message: string, detail?: unknown): void;
}

function send(res: ServerResponse, status: number, body: string | Buffer, type: string, headers: Record<string, string> = {}): void {
  const data = Buffer.from(body);
  res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Content-Length': data.length, ...headers });
  res.end(res.req.method === 'HEAD' ? undefined : data);
}

const json = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) =>
  send(res, status, JSON.stringify(value), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store', ...headers });

const ERROR_CSS = `*{box-sizing:border-box;margin:0;padding:0}
:root{--bg:#f7f7f5;--card:#fff;--text:#1a1c1f;--muted:#5f656d;--accent:#a86508}
@media (prefers-color-scheme:dark){:root{--bg:#0f1114;--card:#181b20;--text:#e9eaec;--muted:#9aa0a8;--accent:#e8a33d}}
body{font:16px/1.55 system-ui,sans-serif;background:var(--bg);color:var(--text);min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
main{max-width:400px;width:100%;background:var(--card);border-radius:20px;padding:28px 24px;text-align:center}
svg{color:var(--accent);margin-bottom:16px}h1{font-size:20px;margin-bottom:10px}p{color:var(--muted)}p+p{margin-top:18px;font-size:14px}`;
const ERROR_CSP = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(ERROR_CSS).digest('base64')}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

function authPage(req: IncomingMessage, res: ServerResponse, expired: boolean): void {
  const de = /^\s*de/i.test(req.headers['accept-language'] ?? 'de');
  const title = expired
    ? de ? 'QR-Code ungültig oder abgelaufen' : 'QR code invalid or expired'
    : de ? 'Verbindung erforderlich' : 'Connection required';
  const message = expired
    ? de ? 'Jeder QR-Code ist aus Sicherheitsgründen nur einmal gültig.' : 'For security, each QR code works only once.'
    : de ? 'Dieses Gerät ist noch nicht freigegeben oder wurde getrennt.' : 'This device is not paired yet or was disconnected.';
  const hint = de
    ? 'GalleryAura am PC öffnen, Handy-Server wählen und den aktuellen QR-Code mit der Kamera scannen.'
    : 'Open GalleryAura on the PC, choose the phone server and scan the current QR code with the camera.';
  const lock =
    '<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  const html = `<!DOCTYPE html><html lang="${de ? 'de' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} – GalleryAura</title><style>${ERROR_CSS}</style></head><body><main>${lock}<h1>${title}</h1><p>${message}</p><p>${hint}</p></main></body></html>`;
  send(res, 401, html, 'text/html; charset=utf-8', { 'Cache-Control': 'no-store', 'Content-Security-Policy': ERROR_CSP });
}

function cookieValue(req: IncomingMessage): string {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === COOKIE) return value.join('=');
  }
  return '';
}

async function sendFile(res: ServerResponse, path: string, type: string, headers: Record<string, string>): Promise<void> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return json(res, 404, { detail: 'Nicht gefunden' });
  res.writeHead(200, { ...HEADERS, 'Content-Type': type, 'Content-Length': info.size, ...headers });
  if (res.req.method === 'HEAD') return void res.end();
  // a client closing the connection is normal while swiping
  await pipeline(createReadStream(path), res).catch(() => res.destroy());
}

const disposition = (filename: string) => {
  const clean = (filename.split(/[\\/]/).pop() ?? '').replace(/[\x00-\x1f\x7f"\\]/g, '_').trim() || 'bild';
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_');
  const utf8 = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `inline; filename="${ascii}"; filename*=UTF-8''${utf8}`;
};

const integer = (value: string | null, fallback: number, min: number, max: number) => {
  const n = value === null || value === '' ? NaN : Number(value);
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : fallback;
};
const flag = (value: string | null, fallback: boolean) => (value === null ? fallback : value === 'true' || value === '1');

async function api(deps: HandlerDeps, res: ServerResponse, url: URL): Promise<void> {
  const db = deps.db();
  const query = url.searchParams;
  const route = url.pathname.slice('/api/mobile/'.length);
  const filter = (includeSubfolders: boolean): library.Filter => ({
    folderId: (query.get('folder_id') ?? '').trim(),
    includeSubfolders: flag(query.get('include_subfolders'), includeSubfolders),
    collectionId: query.has('collection_id') ? integer(query.get('collection_id'), -1, -1, Number.MAX_SAFE_INTEGER) : null,
    favoritesOnly: flag(query.get('favorites_only'), false),
    q: (query.get('q') ?? '').trim().slice(0, 200)
  });

  if (route === 'info') return json(res, 200, library.info(db));
  if (route === 'folders') {
    const result = library.folders(db, (query.get('parent_id') ?? '').trim());
    return result ? json(res, 200, result) : json(res, 404, { detail: 'Ordner nicht gefunden' });
  }
  if (route === 'collections') return json(res, 200, library.collections(db, deps.collectionWhere));
  if (route === 'images') {
    const page = {
      sort: query.get('sort') ?? 'mtime',
      order: query.get('order') ?? 'desc',
      offset: integer(query.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER),
      limit: integer(query.get('limit'), 80, 1, 500)
    };
    return json(res, 200, library.images(db, filter(false), page, deps.collectionWhere));
  }
  if (route === 'slideshow') {
    const limit = integer(query.get('limit'), 1000, 1, 5000);
    return json(res, 200, library.slideshow(db, { ...filter(true), q: '' }, flag(query.get('shuffle'), true), limit, deps.collectionWhere));
  }

  const match = /^(images|thumb|preview|media)\/(\d{1,15})$/.exec(route);
  if (!match) return json(res, 404, { detail: 'Nicht gefunden' });
  const [, kind, id] = match;
  if (kind === 'images') {
    const found = library.image(db, Number(id));
    return found ? json(res, 200, found) : json(res, 404, { detail: 'Bild nicht gefunden' });
  }
  const row = db.prepare('SELECT * FROM images WHERE id = ?').get(Number(id)) as library.Row | undefined;
  if (!row) return json(res, 404, { detail: 'Bild nicht gefunden' });
  const path = String(row.path);
  const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream';
  const cache = { 'Cache-Control': 'private, max-age=86400' };
  if (kind === 'media') {
    return sendFile(res, path, type, { 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': disposition(String(row.filename)) });
  }
  if (!(await stat(path).catch(() => null))?.isFile()) return json(res, 404, { detail: 'Originaldatei nicht gefunden' });
  const animated = kind === 'preview' && extname(path).toLowerCase() === '.gif';
  const made = animated ? null : await (kind === 'thumb' ? deps.thumb(row) : deps.preview(row)).catch(() => null);
  return made ? sendFile(res, made, 'image/webp', cache) : sendFile(res, path, type, cache);
}

export function createHandler(deps: HandlerDeps) {
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { detail: 'Method Not Allowed: read-only' }, { Allow: 'GET, HEAD', Connection: 'close' });
    }
    const ip = req.socket.remoteAddress;
    if (!isPrivateAddress(ip)) return json(res, 403, { detail: 'Forbidden: private LAN access only' });
    // DNS rebinding protection
    if (!deps.allowedHosts().has((req.headers.host ?? '').trim().toLowerCase())) {
      return json(res, 403, { detail: 'Forbidden: invalid Host header' });
    }
    if (!req.url?.startsWith('/')) return json(res, 400, { detail: 'Bad request' });
    const url = new URL(`http://local${req.url}`);
    const path = url.pathname;
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      const mode = req.headers['sec-fetch-mode'] ?? '';
      if (!(path === '/auth' && (mode === 'navigate' || mode === ''))) {
        return json(res, 403, { detail: 'Forbidden: cross-site request blocked' });
      }
    }

    if (path === '/auth') {
      // HEAD (link previews) must not use up the one-time token
      if (req.method !== 'GET') return authPage(req, res, false);
      const paired = deps.pairing.pair(url.searchParams.get('t') ?? '', ip ?? 'unknown', req.headers['user-agent'] ?? '');
      if (!paired) return authPage(req, res, true);
      res.writeHead(303, {
        ...HEADERS,
        Location: '/',
        'Cache-Control': 'no-store',
        'Set-Cookie': `${COOKIE}=${paired.cookie}; Path=/; HttpOnly; SameSite=Strict`
      });
      res.end();
      deps.paired(paired.device);
      return;
    }

    if (!deps.pairing.check(cookieValue(req))) {
      if (path.startsWith('/api/')) return json(res, 401, { detail: 'Nicht autorisiert. Bitte den QR-Code am PC neu scannen.' });
      return authPage(req, res, false);
    }

    if (path.startsWith('/api/mobile/')) return api(deps, res, url);
    const file = Object.hasOwn(STATIC, path) ? STATIC[path] : undefined;
    if (file) return sendFile(res, join(deps.staticDir(), file[0]), file[1], { 'Cache-Control': 'no-cache' });
    return json(res, 404, { detail: 'Nicht gefunden' });
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    handle(req, res).catch((err) => {
      deps.warn('Handy-Server: Anfrage fehlgeschlagen', err instanceof Error ? err.message : err);
      if (res.headersSent) res.destroy();
      else json(res, 500, { detail: 'Interner Fehler' });
    });
  };
}
