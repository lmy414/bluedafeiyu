import type { Config } from '../config.js';

export const indexNowKeyPattern = /^[a-zA-Z0-9-]{8,128}$/;
const batchLimit = 10_000;

export function indexNowUrls(paths: Iterable<string>, site: string) {
  const origin = new URL(site).origin;
  const urls = new Set<string>();
  for (const path of paths) {
    if (!path.trim() || path.trimStart().startsWith('#')) continue;
    const url = URL.parse(path, origin);
    if (!url || url.origin !== origin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
    url.hash = '';
    urls.add(url.href);
  }
  return [...urls];
}

export function localizedIndexPaths(paths: readonly string[]) {
  return ['', '/zh-hant', '/en', '/ja'].flatMap(prefix => paths.map(path => prefix + path));
}

type SubmissionBatch = { count: number; status: number | null };

export function createIndexNow(config: Pick<Config, 'SITE_PUBLIC_URL' | 'INDEXNOW_KEY'>, request: typeof fetch = fetch) {
  const key = config.INDEXNOW_KEY;
  const site = new URL(config.SITE_PUBLIC_URL);
  const keyLocation = key ? new URL(`/${key}.txt`, site).href : undefined;
  let lastFailure: (SubmissionBatch & { at: string }) | null = null;

  return {
    status: () => ({ state: !key ? 'unavailable' : lastFailure ? 'failed' : 'configured', lastFailure }),
    async submitPaths(paths: Iterable<string>): Promise<SubmissionBatch[]> {
      if (!key) return [];
      const urls = indexNowUrls(paths, site.origin);
      const batches: SubmissionBatch[] = [];
      for (let i = 0; i < urls.length; i += batchLimit) {
        const urlList = urls.slice(i, i + batchLimit);
        const batch: SubmissionBatch = { count: urlList.length, status: null };
        try {
          const response = await request('https://api.indexnow.org/indexnow', {
            method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ host: site.hostname, key, keyLocation, urlList }),
            signal: AbortSignal.timeout(8000), redirect: 'error',
          });
          batch.status = response.status;
          void response.body?.cancel().catch(() => {});
        } catch { /* Record network failures without logging request details. */ }
        batches.push(batch);
        if (batch.status !== 200 && batch.status !== 202) {
          lastFailure = { ...batch, at: new Date().toISOString() };
          console.warn('IndexNow submission failed', lastFailure);
        }
      }
      if (batches.length && batches.every(batch => batch.status === 200 || batch.status === 202)) lastFailure = null;
      return batches;
    },
  };
}
