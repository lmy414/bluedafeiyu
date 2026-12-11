import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { formatStartupLog, readBuildInfo } from './startup-log.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
const missingCacheConfig = [!config.CF_ZONE_ID && 'CF_ZONE_ID', !config.CF_API_TOKEN && 'CF_API_TOKEN'].filter(Boolean);
if (missingCacheConfig.length) console.warn('Cloudflare cache purge not configured', { missing: missingCacheConfig });
const { db, close } = createDb(config.DATABASE_URL);
const app = createApp({ db, config });
const buildInfo = readBuildInfo();
const server = serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, ({ address, port }) => {
  console.log(formatStartupLog(address, port, buildInfo));
});

function stop() {
  server.close(() => { void close().catch(error => { console.error('Database close failed', error); process.exitCode = 1; }); });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
