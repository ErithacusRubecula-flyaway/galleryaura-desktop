import { defineConfig } from '@playwright/test';

/** Drives the built app (`npm run build` first). Every test has its own data folder and photos. */
export default defineConfig({ testDir: 'tests/e2e', fullyParallel: true, workers: 4, timeout: 45_000, expect: { timeout: 6_000 }, reporter: 'list', outputDir: 'test-results' });
