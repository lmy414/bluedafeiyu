import { parseArgs } from 'node:util';
import { createIndexNow, indexNowKeyPattern, indexNowUrls } from '../apps/api/src/services/indexnow.ts';

const site = 'https://xn--pssy23gqgbz2d718b.com';
const xmlEntities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };

async function main() {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, apply: { type: 'boolean' } } });
  if (values.apply && values['dry-run']) throw new Error('Choose either --apply or --dry-run.');
  const key = process.env.INDEXNOW_KEY;
  if (values.apply) {
    if (!key || !indexNowKeyPattern.test(key)) throw new Error('Set a valid INDEXNOW_KEY before using --apply.');
    const verification = await fetch(`${site}/${key}.txt`, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    if (verification.status !== 200 || await verification.text() !== key) {
      throw new Error(`IndexNow key file verification failed (HTTP ${verification.status}).`);
    }
    console.log('IndexNow key file verified (HTTP 200).');
  }

  const sitemap = await fetch(`${site}/sitemap.xml`, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  if (!sitemap.ok) throw new Error(`Sitemap request failed (HTTP ${sitemap.status}).`);
  const xml = await sitemap.text();
  const paths = [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>/g)].map(([, value]) =>
    value!.replace(/&(amp|quot|apos|lt|gt);/g, (_, entity: string) => xmlEntities[entity]!));
  const urls = indexNowUrls(paths, site);
  if (!urls.length) throw new Error('No same-origin URLs found in sitemap.xml.');
  console.log(`${values.apply ? 'Submitting' : 'Dry run'}: ${urls.length} unique URLs`);
  console.log(urls.slice(0, 12).join('\n'));
  if (!values.apply) return;

  const client = createIndexNow({ SITE_PUBLIC_URL: site, INDEXNOW_KEY: key });
  const results = await client.submitPaths(urls);
  for (const [index, result] of results.entries()) console.log(`Batch ${index + 1}: ${result.count} URLs, ${result.status === null ? 'network error' : `HTTP ${result.status}`}`);
  if (client.status().state !== 'configured') process.exitCode = 1;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'IndexNow submission failed.');
  process.exitCode = 1;
});
