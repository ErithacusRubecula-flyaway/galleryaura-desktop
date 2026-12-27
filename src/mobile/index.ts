/** Phone access: a small read-only web server in the home network. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { buildCollectionWhere, ensurePreview, ensureThumb, getSetting, setSetting } from '../core/index.ts';
import type { Ctx } from '../core/context.ts';
import { parseFolders } from '../core/images.ts';
import type { MobileApi } from '../shared/api.ts';
import type { MobileStatus } from '../shared/types.ts';
import { createHandler } from './http.ts';
import { registerPathFunctions, type Row } from './library.ts';
import { getLanIp } from './net.ts';
import { Pairing } from './pairing.ts';

export const DEFAULT_PORT = 8771;
const AUTOSTART = 'mobile_server_autostart';
const SHOW_QR = 'mobile_server_show_qr_on_start';

let staticDirOverride: string | null = null;
/** For bundled builds, where the static files do not lie next to this module. */
export function setStaticDir(dir: string): void {
  staticDirOverride = dir;
}
const staticDir = () => staticDirOverride ?? join(dirname(fileURLToPath(import.meta.url)), 'static');

export interface MobileOptions {
  /** Bind address, only for tests (loopback). The app binds the LAN address. */
  host?: string;
  port?: number;
}

/** At most `size` pictures are generated at the same time. */
function limiter(size: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active >= size) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

export function createMobile(ctx: Ctx, options: MobileOptions = {}): MobileApi & { shutdown(): Promise<void> } {
  const configured = options.port ?? Number(process.env.GALLERYAURA_MOBILE_PORT || DEFAULT_PORT);
  const pairing = new Pairing();
  const generate = limiter(3);
  let port = Number.isInteger(configured) && configured >= 0 && configured < 65536 ? configured : DEFAULT_PORT;
  let server: Server | null = null;
  let db: DatabaseSync | null = null;
  let boundIp: string | null = null;
  let error: string | null = null;
  let qr: { url: string; svg: string } | null = null;
  /** start and stop run one after the other */
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work);
    chain = next.catch(() => {});
    return next;
  };

  const lanIp = () => boundIp ?? options.host ?? getLanIp();

  async function status(): Promise<MobileStatus> {
    const running = server !== null;
    const ip = lanIp();
    const url = running ? `http://${ip}:${port}/` : null;
    const authUrl = running ? `http://${ip}:${port}/auth?t=${pairing.token}` : null;
    if (authUrl && qr?.url !== authUrl) {
      qr = { url: authUrl, svg: await QRCode.toString(authUrl, { type: 'svg', margin: 4, errorCorrectionLevel: 'L', width: 256 }) };
    }
    return {
      running,
      lan_ip: ip,
      port,
      url,
      auth_url: authUrl,
      qr_svg: authUrl && qr ? qr.svg : null,
      auto_start: getSetting(ctx, AUTOSTART, '0') === '1',
      show_qr_on_start: getSetting(ctx, SHOW_QR, '1') === '1',
      devices: pairing.devices(),
      token_version: pairing.version,
      error
    };
  }

  async function changed(): Promise<MobileStatus> {
    const current = await status();
    ctx.emit('mobile', current);
    return current;
  }

  const handler = createHandler({
    db: () => db!,
    staticDir,
    allowedHosts: () => {
      const hosts = new Set<string>();
      for (const host of [lanIp(), '127.0.0.1', 'localhost']) hosts.add(host).add(`${host}:${port}`);
      return hosts;
    },
    pairing,
    paired: (device) => {
      ctx.emit('mobile-connected', device);
      void changed().catch(() => {});
    },
    collectionWhere: (row: Row) =>
      buildCollectionWhere({
        id: Number(row.id),
        folders: parseFolders(row.folders_json),
        include_subfolders: Boolean(row.include_subfolders)
      }),
    thumb: (row) => derived(row, ensureThumb),
    preview: (row) => derived(row, ensurePreview),
    warn: (message, detail) => ctx.log('warn', message, detail)
  });

  async function derived(row: Row, make: typeof ensureThumb): Promise<string | null> {
    const hash = String(row.thumb_hash ?? '');
    if (!/^[0-9a-f]{12,64}$/i.test(hash)) return null;
    return generate(() => make(ctx, { path: String(row.path), thumb_hash: hash }));
  }

  async function open(): Promise<void> {
    if (server) return;
    error = null;
    const ip = options.host ?? getLanIp();
    const wanted = port;
    let connection: DatabaseSync | null = null;
    try {
      connection = new DatabaseSync(ctx.dirs.db, { readOnly: true });
      connection.exec('PRAGMA busy_timeout=15000;');
      registerPathFunctions(connection);
      const created = createServer(handler);
      await new Promise<void>((resolve, reject) => {
        created.once('error', reject);
        created.listen(wanted, ip, resolve);
      });
      created.on('error', (err) => ctx.log('warn', 'Handy-Server', err.message));
      port = (created.address() as AddressInfo).port;
      db = connection;
      boundIp = ip;
      server = created;
      ctx.log('info', `Handy-Server läuft auf ${ip}:${port}`);
    } catch (err) {
      connection?.close();
      error = `Port ${wanted} auf ${ip} konnte nicht gebunden werden.`;
      ctx.log('warn', error, err instanceof Error ? err.message : err);
    }
  }

  async function close(): Promise<void> {
    const current = server;
    server = null;
    boundIp = null;
    error = null;
    qr = null;
    pairing.clear();
    if (!current) return;
    await new Promise<void>((resolve) => {
      current.close(() => resolve());
      current.closeAllConnections();
    });
    db?.close();
    db = null;
    // a token that was on screen must not survive the stop
    pairing.rotate();
  }

  return {
    mobile: {
      status,
      start: () => serial(async () => (await open(), changed())),
      stop: () => serial(async () => (await close(), changed())),
      setOptions: (opts) => {
        if (typeof opts?.auto_start === 'boolean') setSetting(ctx, AUTOSTART, opts.auto_start ? '1' : '0');
        if (typeof opts?.show_qr_on_start === 'boolean') setSetting(ctx, SHOW_QR, opts.show_qr_on_start ? '1' : '0');
        return changed();
      },
      revoke: (sessionId) => (pairing.revoke(sessionId), changed()),
      revokeAll: () => (pairing.revokeAll(), changed()),
      rotateToken: () => (pairing.rotate(), changed())
    },
    shutdown: () => serial(close)
  };
}
