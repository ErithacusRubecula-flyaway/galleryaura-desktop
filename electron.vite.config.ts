import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'electron-vite';

const shared = resolve('src/shared');

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts') }, external: ['electron', 'sharp'] } },
    plugins: [
      {
        name: 'copy-phone-ui',
        closeBundle() {
          cpSync(resolve('src/mobile/static'), resolve('out/main/phone'), { recursive: true, force: true });
        }
      }
    ]
  },
  preload: {
    build: {
      rollupOptions: { input: { index: resolve('src/preload/index.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } }
    }
  },
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias: { '@shared': shared, '@': resolve('src/renderer/src') } },
    plugins: [svelte()],
    build: { rollupOptions: { input: { index: resolve('src/renderer/index.html'), pip: resolve('src/renderer/pip.html') } } }
  }
});
