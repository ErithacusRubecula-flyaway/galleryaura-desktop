/** Extensions: every .mjs file in <data>/extensions becomes an entry in the photo menu. */
import { existsSync } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { shell } from 'electron';
import type { Ctx } from '../core/context.ts';
import { type Api, AppError, type ExtensionsApi } from '../shared/api.ts';
import type { ExtensionInfo, ImageItem } from '../shared/types.ts';
import example from '../../examples/extensions/copy-for-usb-frame.mjs?raw';

/** What an extension gets when the user picks it from the menu. */
export interface ExtensionInput {
  /** The clicked or selected photos: path, filename, width, height, ... */
  photos: ImageItem[];
  /** Asks for a folder. Null when the user cancels. */
  pickFolder(title?: string): Promise<string | null>;
  /** Image library, see https://sharp.pixelplumbing.com */
  sharp: typeof import('sharp').default;
  /** Everything the interface itself can do, see src/shared/api.ts. */
  api: Api;
}

export interface Extension {
  name: string;
  /** A returned text is shown when the work is done. */
  run(input: ExtensionInput): unknown;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createExtensions(ctx: Ctx, apiOf: () => Api): ExtensionsApi {
  const folder = join(ctx.dirs.data, 'extensions');

  /** The time stamp in the address makes a saved change count at once, without a restart. */
  async function load(file: string): Promise<Extension> {
    const path = join(folder, file);
    const loaded = (await import(/* @vite-ignore */ `${pathToFileURL(path).href}?v=${(await stat(path)).mtimeMs}`)) as { default?: Partial<Extension> };
    const { name, run } = loaded.default ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof run !== 'function') throw new Error('export default { name, run } fehlt');
    return loaded.default as Extension;
  }

  async function files(): Promise<string[]> {
    if (!existsSync(folder)) return [];
    return (await readdir(folder)).filter((f) => f.toLowerCase().endsWith('.mjs')).sort((a, b) => a.localeCompare(b));
  }

  return {
    extensions: {
      list: async () =>
        Promise.all(
          (await files()).map(async (file): Promise<ExtensionInfo> => {
            try {
              return { file, name: (await load(file)).name, error: null };
            } catch (error) {
              ctx.log('warn', `Erweiterung ${file}`, error);
              return { file, name: file, error: messageOf(error) };
            }
          })
        ),
      async run(file, imageIds) {
        if (!(await files()).includes(file)) throw new AppError('not_found', 'Erweiterung nicht gefunden', file);
        const api = apiOf();
        const { default: sharp } = await import('sharp');
        try {
          const extension = await load(file);
          const result = await extension.run({ photos: await api.library.imagesByIds(imageIds), pickFolder: async (title) => api.desktop.pickFolder(title), sharp, api });
          return { message: typeof result === 'string' ? result : null };
        } catch (error) {
          ctx.log('error', `Erweiterung ${file}`, error);
          throw error instanceof AppError ? error : new AppError('extension', messageOf(error), file);
        }
      },
      async openFolder() {
        await mkdir(folder, { recursive: true });
        const problem = await shell.openPath(folder);
        if (problem) throw new AppError('io', problem);
      },
      async addExample() {
        await mkdir(folder, { recursive: true });
        // Never overwrites: the file may already carry the user's own changes.
        await writeFile(join(folder, 'copy-for-usb-frame.mjs'), example, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
        });
      }
    }
  };
}
