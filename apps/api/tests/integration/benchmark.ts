// Opt-in, synthetic load only. The integration harness refuses any non-test database.
import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { sql } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { createHarness } from './harness.js';

const size = 2500;
const harness = await createHarness();
const { db, config } = harness;
const index = '/open-api/v1/index.json';
const full = '/open-api/v1/works.json';
const detail = '/open-api/v1/works/sample-42.json';
const search = '/api/v1/works?q=example&pageSize=24';

async function seed() {
  await db.execute(sql`insert into works (
    id, slug, name, description, commentary, sha256, primary_character_id, category_id, tags,
    r2_original_key, r2_thumb_key, r2_display_key, format, mime_type, width, height, file_size,
    thumb_width, thumb_height, display_width, display_height, status, revision, i18n, published_at, created_at, updated_at
  ) select 'sample-'||i, 'sample-'||i, 'Example '||i, repeat('样例描述', 20), repeat('图像说明', 20),
    encode(sha256(i::text::bytea), 'hex'), 'it-alpha', 'illustration', array['art','demo','sample','tag-'||(i%128)],
    'originals/'||i||'.png','thumbs/'||i||'.webp','display/'||i||'.webp','png','image/png',
    1024, 1024, 8192, 480, 480, 1024, 1024, 'published', 'r'||i,
    jsonb_build_object('en',jsonb_build_object('name','Example '||i,'description',repeat(md5(i::text),32)),
      'ja',jsonb_build_object('name','サンプル '||i,'description',repeat(md5((i+1)::text),32))),
    '2026-01-01','2026-01-01','2026-01-01' from generate_series(1,${size}::int) i`);
  await db.execute(sql`insert into work_characters select id,'it-alpha' from works`);
  // Flush pending GIN entries before timing search. Otherwise only the slower
  // variant may have finished an automatic cleanup during the catalog load.
  await db.execute(sql`vacuum (analyze) works`);
  await db.execute(sql`analyze work_characters`);
}

async function benchmark() {
  await seed();
  const app = createApp({ db, config });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback listener');
    const base = `http://127.0.0.1:${address.port}`;
    let errors = 0;
    async function measure(
      label: string,
      path: string,
      rounds: number,
      concurrency = 1,
      counter = false,
      tag?: string,
    ) {
      const samples: number[] = [];
      const status: Record<number, number> = {};
      const cpu = process.cpuUsage();
      let peak = process.memoryUsage.rss();
      let bytes = 0;
      const track = setInterval(() => {
        peak = Math.max(peak, process.memoryUsage.rss());
      }, 20);
      try {
        for (let i = 0; i < rounds; i++) {
          if (counter) await db.execute(sql`update works set view_count=view_count+1 where id='sample-42'`);
          await Promise.all(
            Array.from({ length: concurrency }, async () => {
              const start = performance.now();
              const response = await fetch(base + path, {
                headers: tag ? { 'If-None-Match': tag } : {},
                signal: AbortSignal.timeout(30_000),
              });
              bytes += (await response.arrayBuffer()).byteLength;
              samples.push(performance.now() - start);
              status[response.status] = (status[response.status] ?? 0) + 1;
              if (response.status !== (tag ? 304 : 200)) errors++;
            }),
          );
        }
      } finally {
        clearInterval(track);
      }
      const cost = process.cpuUsage(cpu);
      samples.sort((a, b) => a - b);
      const pct = (p: number) => Number(samples[Math.max(0, Math.ceil(samples.length * p) - 1)]!.toFixed(2));
      console.log(
        JSON.stringify({
          label,
          n: samples.length,
          status,
          ms: { min: pct(0), p50: pct(0.5), p95: pct(0.95), max: pct(1) },
          cpuMs: Math.round((cost.user + cost.system) / 1000),
          rssMiB: Math.round(Math.max(peak, process.memoryUsage.rss()) / 1048576),
          bytes,
        }),
      );
    }
    // Controls run both before and after the catalog traffic. Neither endpoint
    // builds the OpenAPI catalog, so the first catalog burst is still cold.
    await measure('search-control', search, 8);
    await measure('detail-control', '/api/v1/works/sample-42', 8);
    await measure('cold-burst', index, 1, 6);
    await measure('hot-index', index, 12);
    await measure('hot-work', detail, 12);
    const first = await fetch(base + full);
    await first.arrayBuffer();
    const tag = first.headers.get('etag');
    if (!tag) throw new Error('Missing ETag');
    await measure('conditional-full', full, 8, 1, false, tag);
    await measure('counter-burst', detail, 4, 4, true);
    await measure('counter-index', index, 6, 1, true);
    await measure('search', search, 8);
    await measure('work-detail', '/api/v1/works/sample-42', 8);
    console.log(JSON.stringify({ size, errors }));
    if (errors) process.exitCode = 1;
  } finally {
    server.close();
    await once(server, 'close');
  }
}

try {
  await benchmark();
} finally {
  await harness.close();
}
