import type { Config } from '../config.js';

export function createCloudflare(config: Config, request: typeof fetch = fetch) {
  const missing = [!config.CF_ZONE_ID && 'CF_ZONE_ID', !config.CF_API_TOKEN && 'CF_API_TOKEN'].filter(Boolean);
  let lastFailure: { at: string; status?: number; codes?: number[] } | null = null;
  let warned = false;
  async function purge(body: { files: string[] } | { prefixes: string[] }) {
    if (!config.CF_ZONE_ID || !config.CF_API_TOKEN) {
      if (!warned) console.warn('Cloudflare cache purge unavailable', { missing });
      warned = true;
      return;
    }
    let status: number | undefined;
    let codes: number[] | undefined;
    try {
      const response = await request(
        `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(config.CF_ZONE_ID)}/purge_cache`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(8000),
        },
      );
      status = response.status;
      const result = (await response.json()) as { success?: boolean; errors?: { code: number }[] };
      codes = Array.isArray(result.errors)
        ? result.errors.map((error) => error.code).filter(Number.isInteger)
        : undefined;
      if (!response.ok || result.success !== true) throw new Error(`Cloudflare returned HTTP ${response.status}`);
    } catch {
      lastFailure = { at: new Date().toISOString(), status, codes };
      console.error('Cloudflare cache purge failed', { ...lastFailure, kind: 'files' in body ? 'files' : 'prefixes' });
    }
  }

  return {
    status: () => ({
      state: missing.length ? 'unavailable' : lastFailure ? 'failed' : 'configured',
      missing,
      lastFailure,
    }),
    async purgePaths(paths: Iterable<string>) {
      const files = [...new Set(Array.from(paths, (path) => new URL(path, config.SITE_PUBLIC_URL).href))];
      for (let i = 0; i < files.length; i += 30) await purge({ files: files.slice(i, i + 30) });
    },
    async purgePrefixes(paths: Iterable<string>) {
      const targets = new Set(paths);
      // A successful file purge can miss a cache rule restricted to GET/HEAD.
      // Include only the two sitemap paths in the existing catalog purge batch.
      if (targets.has('/open-api/v1/')) {
        targets.add('/sitemap.xml');
        targets.add('/sitemap-zh.xml');
      }
      const prefixes = [
        ...new Set(
          Array.from(targets, (path) => new URL(path, config.SITE_PUBLIC_URL).href.replace(/^https?:\/\//, '')),
        ),
      ];
      for (let i = 0; i < prefixes.length; i += 30) await purge({ prefixes: prefixes.slice(i, i + 30) });
    },
  };
}
