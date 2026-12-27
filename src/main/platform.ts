import { existsSync } from 'node:fs';
import { safeStorage, shell } from 'electron';
import type { Platform } from '../core/context.ts';

export const platform: Platform = {
  async trash(path) {
    await shell.trashItem(path);
    if (existsSync(path)) throw new Error(`Still present after trashing: ${path}`);
  },
  async encrypt(text) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows encryption is unavailable');
    return (await safeStorage.encryptStringAsync(text)).toString('base64');
  },
  async decrypt(blob) {
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(blob, 'base64'));
    return result;
  }
};
