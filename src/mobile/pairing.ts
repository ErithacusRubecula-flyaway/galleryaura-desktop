/** One-time QR token and device sessions. The cookie secret never leaves this module. */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { MobileDevice } from '../shared/types.ts';

const secret = () => randomBytes(24).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest();

export function deviceLabel(userAgent: string): string {
  const has = (re: RegExp) => re.test(userAgent);
  const os = has(/iPhone/) ? 'iPhone' : has(/iPad/) ? 'iPad' : has(/Android/) ? 'Android' : has(/Windows/) ? 'Windows'
    : has(/Macintosh|Mac OS/) ? 'macOS' : has(/CrOS/) ? 'ChromeOS' : has(/Linux/) ? 'Linux' : 'Gerät';
  const browser = has(/Edg\/|EdgA\/|EdgiOS\//) ? 'Edge' : has(/OPR\/|Opera/) ? 'Opera' : has(/SamsungBrowser/) ? 'Samsung Browser'
    : has(/Firefox\/|FxiOS\//) ? 'Firefox' : has(/CriOS\/|Chrome\//) ? 'Chrome' : has(/Safari\//) ? 'Safari' : 'Browser';
  return `${os} · ${browser}`;
}

interface Session extends MobileDevice {
  key: Buffer;
}

export class Pairing {
  token = secret();
  version = 1;
  private readonly sessions = new Map<string, Session>();

  rotate(): void {
    this.token = secret();
    this.version++;
  }

  /** Returns the cookie value and the new device, or null. Each token works once. */
  pair(token: string, ip: string, userAgent: string): { cookie: string; device: MobileDevice } | null {
    if (!token || !timingSafeEqual(digest(token), digest(this.token))) return null;
    this.rotate();
    const cookie = secret();
    const now = Date.now() / 1000;
    const session: Session = {
      key: digest(cookie),
      session_id: randomUUID(),
      label: deviceLabel(userAgent),
      ip,
      created_at: now,
      last_seen_at: now,
      request_count: 1
    };
    this.sessions.set(session.session_id, session);
    return { cookie, device: publicDevice(session) };
  }

  check(cookie: string): boolean {
    if (!cookie) return false;
    const key = digest(cookie);
    let found: Session | undefined;
    for (const session of this.sessions.values()) if (timingSafeEqual(session.key, key)) found = session;
    if (!found) return false;
    found.last_seen_at = Date.now() / 1000;
    found.request_count++;
    return true;
  }

  devices(): MobileDevice[] {
    return [...this.sessions.values()].map(publicDevice).sort((a, b) => b.last_seen_at - a.last_seen_at);
  }
  revoke(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
  revokeAll(): void {
    this.sessions.clear();
    this.rotate();
  }
  clear(): void {
    this.sessions.clear();
  }
}

function publicDevice({ key: _key, ...device }: Session): MobileDevice {
  return device;
}
