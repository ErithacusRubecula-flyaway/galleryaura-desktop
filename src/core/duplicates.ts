import { stat } from 'node:fs/promises';
import type { DuplicateGroup, DuplicateStatus } from '../shared/types.ts';
import type { Ctx } from './context.ts';
import { all, get, run } from './db.ts';
import { blake2bFileHex } from './hash.ts';
import { imagesByIds } from './images.ts';
import { openImage } from './thumbs.ts';
import { errText, mapLimit, nowSec, throttle, yieldLoop } from './util.ts';

export const SIMILAR_DISTANCE = 6;

/** 64 bit difference hash: brightness gradient of a 9x8 grayscale image, as 16 hex digits. */
export async function dHash(file: string): Promise<string> {
  const img = await openImage(file);
  const { data, info } = await img.flatten({ background: '#ffffff' }).toColourspace('b-w').resize(9, 8, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i = (y * 9 + x) * info.channels;
      bits = (bits << 1n) | (data[i]! > data[i + info.channels]! ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

function popcount(v: number): number {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/**
 * Groups entries whose hashes differ in at most `distance` bits from the first (best) one.
 * With distance d the hashes agree in at least one of d+1 bit bands, so only those buckets are compared.
 */
export async function groupSimilar<T extends { dhash: string }>(sorted: T[], distance = SIMILAR_DISTANCE): Promise<T[][]> {
  const bands = distance + 1;
  const width = Math.floor(64 / bands);
  const hi = sorted.map((e) => parseInt(e.dhash.slice(0, 8), 16));
  const lo = sorted.map((e) => parseInt(e.dhash.slice(8), 16));
  const mask = (1n << BigInt(width)) - 1n;
  const keys = sorted.map((e) => {
    const v = BigInt(`0x${e.dhash}`);
    return Array.from({ length: bands }, (_, b) => {
      const part = v >> BigInt(b * width);
      return Number(b === bands - 1 ? part : part & mask);
    });
  });
  const buckets = Array.from({ length: bands }, () => new Map<number, number[]>());
  keys.forEach((k, i) => k.forEach((key, b) => {
    const list = buckets[b]!.get(key);
    if (list) list.push(i);
    else buckets[b]!.set(key, [i]);
  }));
  const taken = new Uint8Array(sorted.length);
  const groups: T[][] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i % 500 === 499) await yieldLoop();
    if (taken[i]) continue;
    taken[i] = 1;
    const members = [i];
    keys[i]!.forEach((key, b) => {
      for (const j of buckets[b]!.get(key)!) {
        if (j <= i || taken[j] || popcount(hi[i]! ^ hi[j]!) + popcount(lo[i]! ^ lo[j]!) > distance) continue;
        taken[j] = 1;
        members.push(j);
      }
    });
    if (members.length > 1) groups.push(members.sort((a, b) => a - b).map((j) => sorted[j]!));
  }
  return groups;
}

interface Entry { id: number; path: string; size_bytes: number }
interface Cached { size_bytes: number; mtime: number; blake: string | null; dhash: string | null }

export function createDuplicates(ctx: Ctx) {
  let state = { running: false, done: 0, total: 0, finished_at: null as number | null, error: null as string | null };
  let found: { kind: 'exact' | 'similar'; ids: number[] }[] = [];
  let cancelled = false;
  let loop: Promise<void> = Promise.resolve();

  function status(): DuplicateStatus {
    const byId = new Map(imagesByIds(ctx, found.flatMap((g) => g.ids)).map((i) => [i.id, i]));
    const groups: DuplicateGroup[] = found
      .map((g) => ({ kind: g.kind, items: g.ids.flatMap((id) => byId.get(id) ?? []) }))
      .filter((g) => g.items.length > 1);
    return { ...state, groups };
  }
  const notify = throttle(() => ctx.emit('duplicates', status()));

  /** Value from the cache, or computed and stored; null when the file is unreadable. */
  async function cached(e: Entry, column: 'blake' | 'dhash'): Promise<string | null> {
    try {
      const s = await stat(e.path);
      const mtime = s.mtimeMs / 1000;
      const row = get<Cached>(ctx.db, 'SELECT size_bytes, mtime, blake, dhash FROM duplicate_hashes WHERE path = ?', e.path);
      const fresh = row && row.size_bytes === s.size && Math.abs(row.mtime - mtime) < 1e-3 ? row : null;
      if (fresh?.[column]) return fresh[column];
      const value = column === 'blake' ? await blake2bFileHex(e.path) : await dHash(e.path);
      if (cancelled) return value;
      run(
        ctx.db, 'INSERT OR REPLACE INTO duplicate_hashes (path, size_bytes, mtime, blake, dhash) VALUES (?, ?, ?, ?, ?)',
        e.path, s.size, mtime, column === 'blake' ? value : (fresh?.blake ?? null), column === 'dhash' ? value : (fresh?.dhash ?? null),
      );
      return value;
    } catch (err) {
      ctx.log('warn', `Duplikatsuche überspringt ${e.path}`, err);
      return null;
    }
  }

  async function search(similar: boolean): Promise<void> {
    // Best candidate to keep first: largest resolution, then largest file.
    const entries = all<Entry>(ctx.db, 'SELECT id, path, size_bytes FROM images ORDER BY width * height DESC, size_bytes DESC, id');
    const sizes = new Map<number, number>();
    for (const e of entries) sizes.set(e.size_bytes, (sizes.get(e.size_bytes) ?? 0) + 1);
    const candidates = entries.filter((e) => sizes.get(e.size_bytes)! > 1);
    state.total = candidates.length + (similar ? entries.length : 0);
    const step = () => {
      state.done++;
      notify.poke();
    };

    const blakes = new Map<number, string>();
    await mapLimit(candidates, 4, async (e) => {
      if (cancelled) return;
      const hash = await cached(e, 'blake');
      if (hash) blakes.set(e.id, `${e.size_bytes}:${hash}`);
      step();
    });
    const exact = new Map<string, number[]>();
    for (const e of candidates) {
      const key = blakes.get(e.id);
      if (!key) continue;
      const list = exact.get(key);
      if (list) list.push(e.id);
      else exact.set(key, [e.id]);
    }
    const result: typeof found = [...exact.values()].filter((ids) => ids.length > 1).map((ids) => ({ kind: 'exact' as const, ids }));

    if (similar && !cancelled) {
      const dhashes = new Map<number, string>();
      await mapLimit(entries, 4, async (e) => {
        if (cancelled) return;
        const hash = await cached(e, 'dhash');
        // A hash of 0 means no structure at all (plain areas); those are not comparable.
        if (hash && hash !== '0000000000000000') dhashes.set(e.id, hash);
        step();
      });
      if (!cancelled) {
        const sorted = entries.flatMap((e) => {
          const dhash = dhashes.get(e.id);
          return dhash ? [{ id: e.id, dhash }] : [];
        });
        for (const group of await groupSimilar(sorted)) {
          // Skip groups that only repeat an exact group.
          if (new Set(group.map((g) => blakes.get(g.id) ?? `id:${g.id}`)).size > 1) result.push({ kind: 'similar', ids: group.map((g) => g.id) });
        }
      }
    }
    if (!cancelled) found = result;
  }

  return {
    start(opts: { similar: boolean }): DuplicateStatus {
      if (!state.running) {
        state = { running: true, done: 0, total: 0, finished_at: null, error: null };
        found = [];
        cancelled = false;
        loop = yieldLoop()
          .then(() => search(opts.similar))
          .catch((e) => {
            state.error = errText(e);
            ctx.log('error', 'Duplikatsuche fehlgeschlagen', e);
          })
          .then(() => {
            state.running = false;
            state.finished_at = nowSec();
            notify.poke();
          });
        notify.poke();
      }
      return status();
    },
    stop(): DuplicateStatus {
      cancelled = true;
      return status();
    },
    status,
    whenIdle: () => loop,
    async shutdown(): Promise<void> {
      cancelled = true;
      await loop;
      notify.flush();
    },
  };
}
