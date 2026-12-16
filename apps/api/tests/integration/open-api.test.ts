import assert from 'node:assert/strict';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { createHarness } from './harness.js';

test('OpenAPI revalidates counters and follows committed visibility, metadata and membership changes', async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());
  const { db, config } = harness;
  const app = createApp({ db, config });
  const root = '/open-api/v1/';
  const detail = root + 'works/fixture.json';
  const read = (tag?: string) => app.request(detail, { headers: tag ? { 'If-None-Match': tag } : {} });
  const load = async (tag?: string) => {
    const response = await read(tag);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    assert.match(response.headers.get('Cache-Control') ?? '', /s-maxage=180/);
    const etag = response.headers.get('etag');
    assert.ok(etag && etag !== tag);
    return { etag, work: (await response.json()).work };
  };
  assert.equal((await read()).status, 404);
  await db.execute(sql`insert into works (id,slug,name,sha256,primary_character_id,category_id,r2_original_key,r2_thumb_key,
    r2_display_key,format,mime_type,width,height,file_size,thumb_width,thumb_height,display_width,display_height,status,revision)
    values ('fixture','fixture','测试',repeat('a',64),'it-alpha','meme','originals/a.png','thumbs/a.webp','display/a.webp',
    'png','image/png',640,640,1024,480,480,640,640,'published','initial')`);
  const requests = await Promise.all(Array.from({ length: 6 }, () => load()));
  assert.equal(new Set(requests.map((x) => x.etag)).size, 1);
  const first = requests[0]!;
  await db.execute(sql`update works set view_count=view_count+1,download_count=download_count+1`);
  const unchanged = await read(`W/${first.etag}`);
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  assert.equal(unchanged.headers.get('etag'), first.etag);
  // An external writer need not update revision or updated_at. Data still must change.
  await db.execute(sql`update works set name='变更',i18n='{"en":{"name":"Changed"},"ja":{"name":"変更"}}'`);
  const changed = await load(first.etag);
  assert.equal(changed.work.i18n.ja.name, '変更');
  await db.execute(sql`insert into work_characters values ('fixture','it-beta')`);
  const related = await load(changed.etag);
  assert.deepEqual(related.work.characterIds, ['it-alpha', 'it-beta']);
  await db.execute(sql`insert into topics(id,name,status) values ('sample-topic','专题','active')`);
  await db.execute(sql`insert into topic_works(topic_id,work_id) values ('sample-topic','fixture')`);
  const grouped = await load(related.etag);
  assert.deepEqual(grouped.work.topicIds, ['sample-topic']);
  await db.execute(sql`update topics set status='draft'`);
  assert.deepEqual((await load(grouped.etag)).work.topicIds, []);
  const taxonomy = async () => await (await app.request(root + 'taxonomy.json')).json();
  await db.execute(sql`update categories set name='改名' where id='meme'`);
  assert.equal((await taxonomy()).categories[0].name, '改名');
  await db.execute(sql`update characters set name='新名' where id='it-alpha'`);
  assert.equal((await taxonomy()).characters[0].name, '新名');
  await db.execute(sql`update works set status='hidden'`);
  assert.equal((await read(related.etag)).status, 404);
  assert.equal((await (await app.request(root + 'works.json')).json()).total, 0);
  await db.execute(sql`update works set status='published'`);
  assert.equal((await read()).status, 200);
  await db.execute(sql`delete from topic_works where work_id='fixture'`);
  await db.execute(sql`delete from works where id='fixture'`);
  assert.equal((await read('*')).status, 404);
});
