import { loadConfig } from '../config.js';
import { createDb } from '../db/client.js';
import { createCloudflare } from '../services/cloudflare.js';
import { createFeishu } from '../services/feishu.js';
import { retryPublications } from '../services/publication-queue.js';
import { createPublisher } from '../services/publish.js';
import { createR2 } from '../services/r2.js';
import { runCli } from './runtime.js';

runCli(import.meta.url, async () => {
  const config = loadConfig();
  const connection = createDb(config.DATABASE_URL);
  const { db } = connection;
  try {
    return await retryPublications(db, createPublisher({ db, config, r2: createR2(config), cloudflare: createCloudflare(config), feishu: createFeishu(db, config) }));
  } finally { await connection.close(); }
});
