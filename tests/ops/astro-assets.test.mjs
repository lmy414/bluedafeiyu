import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// The retention helpers are sourced by ops/deploy-v2.sh under `set -euo pipefail`.
// These tests source the same file and drive the same two deployment steps:
// retain before the build that empties apps/web/dist, restore after it.
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const handover = join(repoRoot, 'ops', 'web-handover.sh');
const bash = process.env.BASH || 'bash';

function available() {
  return spawnSync(bash, ['-c', 'uname -s'], { encoding: 'utf8' }).status === 0;
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dafeiyu-assets-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'apps/web/dist/client/_astro'), { recursive: true });
  return root;
}

function assets(root) {
  return join(root, 'apps/web/dist/client/_astro');
}

function retained(root) {
  return join(root, 'apps/web/.build/assets');
}

function write(file, content) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function read(file) {
  return readFileSync(file, 'utf8');
}

// Replace the build output the way `astro build` does, then assert on files only.
function rebuild(root, files) {
  rmSync(assets(root), { recursive: true, force: true });
  mkdirSync(assets(root), { recursive: true });
  for (const [name, content] of Object.entries(files)) write(join(assets(root), name), content);
}

function run(root, script, env = {}) {
  return spawnSync(
    bash,
    [
      '-c',
      `set -euo pipefail
root=${JSON.stringify(root)}
as_service_user() {
  if [[ \${FAIL_AS_SERVICE_USER:-0} == 1 ]]; then return 1; fi
  "$@"
}
die() { printf '%s\\n' "$*" >&2; exit 1; }
log() { printf 'LOG %s\\n' "$*"; }
source ${JSON.stringify(handover)}
${script}
`,
    ],
    { encoding: 'utf8', env: { ...process.env, ...env } },
  );
}

function dump(root) {
  const result = spawnSync(
    bash,
    [
      '-c',
      `cd ${JSON.stringify(join(root, 'apps/web'))}
for file in $(find .build/assets dist/client/_astro -type f 2>/dev/null | LC_ALL=C sort); do
  printf '%s=%s\\n' "$file" "$(cat "$file")"
done
`,
    ],
    { encoding: 'utf8' },
  );
  const files = {};
  for (const line of result.stdout.split('\n').filter(Boolean)) {
    const [name, ...rest] = line.split('=');
    files[name] = rest.join('=');
  }
  return files;
}

test('a simulated deployment keeps the hashed assets of the previous build', async (t) => {
  if (!available()) return t.skip('a POSIX bash is not available');
  const root = fixture(t);
  rebuild(root, { 'old.111.css': 'old-css', 'shared.js': 'old-shared', 'map.222.js.map': 'old-map' });

  const retainedStep = run(root, 'retain_astro_assets');
  assert.equal(retainedStep.status, 0, retainedStep.stderr);

  rebuild(root, { 'new.333.css': 'new-css', 'shared.js': 'new-shared' });
  const restored = run(root, 'restore_astro_assets');
  assert.equal(restored.status, 0, restored.stderr);
  // shared.js still exists in the new build, so only the two replaced names are restored.
  assert.match(restored.stdout, /restored 2 file\(s\)/);

  assert.equal(read(join(assets(root), 'old.111.css')), 'old-css');
  assert.equal(read(join(assets(root), 'map.222.js.map')), 'old-map');
  assert.equal(read(join(assets(root), 'new.333.css')), 'new-css');
  // A name used by both builds must stay with this build, never the archive.
  assert.equal(read(join(assets(root), 'shared.js')), 'new-shared');
});

test('retention is bounded and keeps whole generations newest first', async (t) => {
  if (!available()) return t.skip('a POSIX bash is not available');
  const root = fixture(t);

  for (const [index, name] of ['a.css', 'b.css', 'c.css'].entries()) {
    rebuild(root, { [name]: `gen-${index}` });
    const retain = run(root, 'retain_astro_assets');
    assert.equal(retain.status, 0, retain.stderr);
  }

  const files = dump(root);
  assert.equal(files['.build/assets/gen-000002/b.css'], 'gen-1');
  assert.equal(files['.build/assets/gen-000003/c.css'], 'gen-2');
  assert.ok(!Object.keys(files).some((name) => name.startsWith('.build/assets/gen-000001/')), files);
  // After the build empties dist, both retained generations are served again.
  rebuild(root, { 'd.css': 'gen-3' });
  const restore = run(root, 'restore_astro_assets');
  assert.equal(restore.status, 0, restore.stderr);
  assert.deepEqual(
    Object.keys(dump(root))
      .filter((name) => name.startsWith('dist/'))
      .sort(),
    ['dist/client/_astro/b.css', 'dist/client/_astro/c.css', 'dist/client/_astro/d.css'],
  );
});

test('an unchanged asset is archived once and does not spend a generation', async (t) => {
  if (!available()) return t.skip('a POSIX bash is not available');
  const root = fixture(t);
  rebuild(root, { 'stable.css': 'stable', 'first.js': 'first' });
  assert.equal(run(root, 'retain_astro_assets').status, 0);

  rebuild(root, { 'stable.css': 'stable' });
  const retain = run(root, 'retain_astro_assets');
  assert.equal(retain.status, 0, retain.stderr);

  const files = dump(root);
  assert.deepEqual(
    Object.keys(files)
      .filter((name) => name.startsWith('.build/assets/'))
      .sort(),
    ['.build/assets/gen-000001/first.js', '.build/assets/gen-000001/stable.css'],
    files,
  );
});

test('retention and restore never fail the deployment when the snapshot is absent', async (t) => {
  if (!available()) return t.skip('a POSIX bash is not available');
  const root = mkdtempSync(join(tmpdir(), 'dafeiyu-assets-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const first = run(root, 'retain_astro_assets\nrestore_astro_assets');
  assert.equal(first.status, 0, first.stderr);
  assert.doesNotMatch(first.stderr, /Cannot|No /);

  mkdirSync(join(root, 'apps/web/dist'), { recursive: true });
  const partial = run(root, 'retain_astro_assets');
  assert.equal(partial.status, 0, partial.stderr);
  assert.match(partial.stderr, /No .*_astro.* to retain/);
});

test('a failing snapshot step degrades instead of aborting the deployment', async (t) => {
  if (!available()) return t.skip('a POSIX bash is not available');
  const root = fixture(t);
  rebuild(root, { 'old.css': 'old' });

  const result = run(root, 'retain_astro_assets\necho CONTINUE', { FAIL_AS_SERVICE_USER: '1' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /CONTINUE/);
  assert.match(result.stderr, /old hashed assets will not outlive this deployment/);
  assert.ok(!existsSync(retained(root)) || !readdirCount(retained(root)));
});

function readdirCount(dir) {
  const result = spawnSync(bash, ['-c', `find ${JSON.stringify(dir)} -mindepth 1 | wc -l`], {
    encoding: 'utf8',
  });
  return Number(result.stdout.trim());
}

test('the generation limit is configurable and falls back to the default', async (t) => {
  if (!available()) return t.skip('a POSIX bash is not available');
  const root = fixture(t);

  for (const name of ['a.css', 'b.css', 'c.css']) {
    rebuild(root, { [name]: name });
    assert.equal(run(root, 'retain_astro_assets', { DAFEIYU_V2_ASTRO_GENERATIONS: '1' }).status, 0);
  }
  assert.deepEqual(
    Object.keys(dump(root)).filter((name) => name.startsWith('.build/assets/')),
    ['.build/assets/gen-000003/c.css'],
  );

  for (const name of ['d.css', 'e.css']) {
    rebuild(root, { [name]: name });
    // Invalid values must not fail the deployment: they use the documented default of 2.
    const retain = run(root, 'retain_astro_assets', { DAFEIYU_V2_ASTRO_GENERATIONS: 'many' });
    assert.equal(retain.status, 0, retain.stderr);
  }
  assert.deepEqual(
    Object.keys(dump(root))
      .filter((name) => name.startsWith('.build/assets/'))
      .sort(),
    ['.build/assets/gen-000004/d.css', '.build/assets/gen-000005/e.css'],
  );
});

test('a zero limit disables retention and clears the archive', async (t) => {
  if (!available()) return t.skip('a POSIX bash is not available');
  const root = fixture(t);
  rebuild(root, { 'old.css': 'old' });
  assert.equal(run(root, 'retain_astro_assets').status, 0);
  assert.ok(existsSync(retained(root)));

  rebuild(root, { 'next.css': 'next' });
  const disabled = run(root, 'retain_astro_assets', { DAFEIYU_V2_ASTRO_GENERATIONS: '0' });
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.ok(!existsSync(retained(root)));

  // Restore is a no-op without an archive, so the previous behaviour is unchanged.
  const restore = run(root, 'restore_astro_assets');
  assert.equal(restore.status, 0, restore.stderr);
  assert.deepEqual(
    Object.keys(dump(root)).filter((name) => name.startsWith('dist/')),
    ['dist/client/_astro/next.css'],
  );
});
