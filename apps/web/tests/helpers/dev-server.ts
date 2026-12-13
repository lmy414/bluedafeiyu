import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { dev } from 'astro';

const projectRoot = new URL('../../', import.meta.url);

// Each test file runs in its own process, and files that need a dev server run
// concurrently. Give every server a private Vite cache so parallel instances
// never swap partially written dependency bundles in node_modules/.vite.
// These tests only render server HTML, so dependency discovery and browser
// prebundling are unnecessary work; skipping them also shortens startup.
export async function startDevServer(t: TestContext) {
  process.env.ASTRO_TELEMETRY_DISABLED = '1';
  process.env.ASTRO_DISABLE_UPDATE_CHECK = 'true';

  const cacheDir = await mkdtemp(join(tmpdir(), 'dafeiyu-web-vite-'));
  const clearCache = () => rm(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  const server = await dev({
    root: projectRoot,
    logLevel: 'silent',
    devToolbar: { enabled: false },
    server: { host: '127.0.0.1', port: 0 },
    vite: {
      cacheDir,
      optimizeDeps: { noDiscovery: true, include: [] },
    },
  }).catch(async (error) => {
    await clearCache();
    throw error;
  });
  t.after(async () => {
    try {
      await server.stop();
    } finally {
      await clearCache();
    }
  });
  return server;
}
