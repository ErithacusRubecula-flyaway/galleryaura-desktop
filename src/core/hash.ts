import { createReadStream } from 'node:fs';
import { blake2b, createBLAKE2b } from 'hash-wasm';

export async function blake2bFileHex(file: string, bytes = 32): Promise<string> {
  const hasher = await createBLAKE2b(bytes * 8);
  hasher.init();
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 18 })) hasher.update(chunk as Buffer);
  return hasher.digest('hex');
}

/** A string is hashed as UTF-8 text; pass `{ file }` to hash a file's content. */
export function blake2bHex(input: Uint8Array | string | { file: string }, bytes = 32): Promise<string> {
  if (typeof input === 'string' || input instanceof Uint8Array) return blake2b(input, bytes * 8);
  return blake2bFileHex(input.file, bytes);
}

/** Same value as the Python version: blake2b-96 of `path|int(mtime)|size` (mtime in seconds). */
export function computeThumbHash(path: string, mtime: number, sizeBytes: number): Promise<string> {
  // Python encodes with errors="ignore": lone surrogates are dropped.
  const raw = `${path}|${Math.trunc(mtime)}|${sizeBytes}`.replace(/\p{Surrogate}/gu, '');
  return blake2b(raw, 96);
}
