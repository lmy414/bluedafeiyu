import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const verifyScript = join(repoRoot, 'ops', 'verify-deploy-target.sh');
const deployScript = join(repoRoot, 'ops', 'deploy-v2.sh');

// Git Bash sees drive paths, native bash does not. Prefer an explicit BASH,
// then Git Bash on Windows so a WSL bash on PATH does not receive C:/ paths.
function resolveBash() {
  const candidates = process.env.BASH
    ? [process.env.BASH]
    : process.platform === 'win32'
      ? ['bash', join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe')]
      : ['bash'];
  for (const command of candidates) {
    const probe = spawnSync(command, ['-c', 'uname -s'], { encoding: 'utf8', windowsHide: true });
    if (probe.status !== 0) continue;
    if (process.platform === 'win32' && !/mingw|msys|cygwin/i.test(probe.stdout)) continue;
    return command;
  }
  return null;
}

const bash = resolveBash();
const bashPath = (value) => value.replaceAll('\\', '/');

const gitIdentity = {
  GIT_AUTHOR_NAME: 'Deploy Test',
  GIT_AUTHOR_EMAIL: 'deploy@example.test',
  GIT_COMMITTER_NAME: 'Deploy Test',
  GIT_COMMITTER_EMAIL: 'deploy@example.test',
  GIT_CONFIG_NOSYSTEM: '1',
};

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    ...options,
    env: { ...process.env, ...gitIdentity, ...options.env },
  });
  if (result.error) throw result.error;
  return result;
}

function git(cwd, ...args) {
  const result = run('git', ['-c', 'commit.gpgsign=false', '-C', cwd, ...args]);
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

async function createFixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'dafeiyu-deploy-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const remote = join(base, 'remote.git');
  const seed = join(base, 'seed');
  const checkout = join(base, 'checkout');

  await mkdir(seed);
  git(seed, 'init', '--initial-branch=main');
  await writeFile(join(seed, 'release.txt'), 'first\n');
  git(seed, 'add', '--all');
  git(seed, 'commit', '-m', 'first');
  const first = git(seed, 'rev-parse', 'HEAD');

  git(base, 'init', '--bare', '--initial-branch=main', remote);
  git(seed, 'remote', 'add', 'origin', remote);
  git(seed, 'push', 'origin', 'main');

  await writeFile(join(seed, 'release.txt'), 'second\n');
  git(seed, 'commit', '-am', 'second');
  const second = git(seed, 'rev-parse', 'HEAD');
  git(seed, 'push', 'origin', 'main');

  git(base, 'clone', '--quiet', remote, checkout);
  return { remote, seed, checkout, first, second };
}

function verify(checkout, sha, ...options) {
  return run(bash, [bashPath(verifyScript), bashPath(checkout), sha, ...options]);
}

test('verification accepts a clean checkout behind origin/main and leaves HEAD in place', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const fixture = await createFixture(t);
  git(fixture.checkout, 'reset', '--hard', fixture.first);

  const result = verify(fixture.checkout, fixture.second);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), fixture.second);
  assert.equal(git(fixture.checkout, 'rev-parse', 'HEAD'), fixture.first);
});

test('--apply fast-forwards exactly to the verified SHA', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const fixture = await createFixture(t);
  git(fixture.checkout, 'reset', '--hard', fixture.first);

  const result = verify(fixture.checkout, fixture.second, '--apply');

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), fixture.second);
  assert.equal(git(fixture.checkout, 'rev-parse', 'HEAD'), fixture.second);

  const again = verify(fixture.checkout, fixture.second, '--apply');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout.trim(), fixture.second);
});

test('verification rejects a checkout that is not on main', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const fixture = await createFixture(t);
  git(fixture.checkout, 'checkout', '-b', 'v2');

  const result = verify(fixture.checkout, fixture.second);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /main/);
  assert.equal(git(fixture.checkout, 'rev-parse', 'HEAD'), fixture.second);
});

test('verification rejects untracked, modified and staged files', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const fixture = await createFixture(t);

  await writeFile(join(fixture.checkout, 'notes.txt'), 'draft\n');
  const untracked = verify(fixture.checkout, fixture.second);
  assert.notEqual(untracked.status, 0);
  assert.match(untracked.stderr, /not clean/);
  assert.match(untracked.stderr, /notes\.txt/);

  await rm(join(fixture.checkout, 'notes.txt'));
  await writeFile(join(fixture.checkout, 'release.txt'), 'edited\n');
  const modified = verify(fixture.checkout, fixture.second, '--apply');
  assert.notEqual(modified.status, 0);
  assert.match(modified.stderr, /not clean/);
  assert.equal(git(fixture.checkout, 'rev-parse', 'HEAD'), fixture.second);

  git(fixture.checkout, 'add', 'release.txt');
  const staged = verify(fixture.checkout, fixture.second, '--apply');
  assert.notEqual(staged.status, 0);
  assert.match(staged.stderr, /not clean/);
  assert.equal(git(fixture.checkout, 'rev-parse', 'HEAD'), fixture.second);
});

test('verification rejects a SHA that differs from the fetched origin/main', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const fixture = await createFixture(t);

  const result = verify(fixture.checkout, fixture.first, '--apply');

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /origin\/main/);
  assert.match(result.stderr, new RegExp(fixture.first));
  assert.equal(git(fixture.checkout, 'rev-parse', 'HEAD'), fixture.second);
});

test('verification rejects a checkout that cannot fast-forward', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const fixture = await createFixture(t);
  git(fixture.checkout, 'reset', '--hard', fixture.first);
  await writeFile(join(fixture.checkout, 'local.txt'), 'local work\n');
  git(fixture.checkout, 'add', '--all');
  git(fixture.checkout, 'commit', '-m', 'local only');
  const local = git(fixture.checkout, 'rev-parse', 'HEAD');

  const result = verify(fixture.checkout, fixture.second, '--apply');

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /cannot fast-forward/);
  assert.equal(git(fixture.checkout, 'rev-parse', 'HEAD'), local);
});

test('verification rejects malformed SHA values', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const fixture = await createFixture(t);

  for (const value of [fixture.second.slice(0, 39), fixture.second.toUpperCase(), '', 'main']) {
    const result = verify(fixture.checkout, value);
    assert.notEqual(result.status, 0, value);
    assert.match(result.stderr, /40-character/, value);
  }
});

test('deployment requires EXPECTED_SHA before it touches the host', async (t) => {
  if (!bash) return t.skip('a POSIX bash is not available');
  const result = run(bash, [bashPath(deployScript)], {
    env: { EXPECTED_SHA: '' },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /EXPECTED_SHA/);
  assert.equal(result.stdout, '');
});

test('deployment script verifies the reviewed SHA before installing, migrating or restarting', async () => {
  const deploy = await readFile(deployScript, 'utf8');

  assert.match(deploy, /^branch=main$/m);
  assert.doesNotMatch(deploy, /DEPLOY_BRANCH|git pull/);
  assert.match(deploy, /verify-deploy-target\.sh" "\$root" "\$expected" --apply/);
  assert.match(deploy, /flock -n 9/);
  assert.match(deploy, /systemd-run/);

  const verifiedAt = deploy.indexOf('verify-deploy-target.sh');
  for (const step of ['install --frozen-lockfile', 'db:migrate', 'systemctl restart dafeiyu-v2-api.service']) {
    assert.ok(verifiedAt > 0 && verifiedAt < deploy.indexOf(step), `${step} must run after target verification`);
  }
});

test('deployment reports success only after installs, migrations and health checks', async () => {
  const deploy = await readFile(deployScript, 'utf8');

  const successAt = deploy.indexOf('Deployed $branch@$final');
  assert.ok(successAt > 0, 'the final success log must be present');
  assert.equal((deploy.match(/Deployed \$branch@/g) ?? []).length, 1);

  for (const step of [
    'install --frozen-lockfile',
    'db:migrate',
    'systemctl restart dafeiyu-v2-api.service',
    'wait_for_200 http://127.0.0.1:4331/api/v1/health',
    'systemctl restart dafeiyu-v2-web.service',
    'wait_for_200 http://127.0.0.1:4330/',
    'install-review.sh',
  ]) {
    const at = deploy.indexOf(step);
    assert.ok(at > 0, `${step} must exist`);
    assert.ok(at < successAt, `${step} must finish before the success report`);
  }

  const headRecheckAt = deploy.indexOf('final=$(as_service_user git rev-parse');
  assert.ok(headRecheckAt > 0, 'HEAD must be re-read at the end of the deployment');
  assert.ok(headRecheckAt < successAt, 'HEAD must be rechecked before the success report');
  assert.ok(deploy.indexOf('install-review.sh') < headRecheckAt);
});

test('deployment reports the expected and previous SHAs when a step fails', async () => {
  const deploy = await readFile(deployScript, 'utf8');

  assert.match(deploy, /trap report_failure EXIT/);

  const reporterAt = deploy.indexOf('report_failure() {');
  assert.ok(reporterAt > 0, 'a failure reporter must be defined');
  const reporterEnd = deploy.indexOf('\n}', reporterAt);
  assert.ok(reporterEnd > reporterAt, 'the failure reporter must be a function');
  const reporter = deploy.slice(reporterAt, reporterEnd);

  assert.match(reporter, /not verified/);
  assert.match(reporter, /\$\{expected:-unknown\}/);
  assert.match(reporter, /\$\{previous:-unknown\}/);
  assert.doesNotMatch(reporter, /env_dir|EnvironmentFile/);
  assert.ok(deploy.indexOf('trap report_failure EXIT') < deploy.indexOf('verify-deploy-target.sh'));
});

test('deployment retains the previous hashed assets across the Web build', async () => {
  const deploy = await readFile(deployScript, 'utf8');
  const handover = await readFile(join(repoRoot, 'ops', 'web-handover.sh'), 'utf8');

  // Snapshot the outgoing build before the build that empties dist replaces it.
  const snapshotAt = deploy.indexOf('retain_astro_assets');
  assert.ok(snapshotAt > 0, 'retain_astro_assets must run during deployment');
  assert.ok(deploy.indexOf('prepare_handover') < snapshotAt);
  assert.ok(snapshotAt < deploy.indexOf('--filter @dafeiyu/web run build'));

  // Restore before Web starts serving the new build.
  const restoreAt = deploy.indexOf('restore_astro_assets');
  assert.ok(restoreAt > snapshotAt, 'restore_astro_assets must run after the Web build');
  assert.ok(deploy.indexOf('--filter @dafeiyu/web run build') < restoreAt);
  assert.ok(restoreAt < deploy.indexOf('systemctl restart dafeiyu-v2-web.service'));
  assert.ok(restoreAt < deploy.indexOf('db:migrate'));

  for (const name of ['retain_astro_assets', 'restore_astro_assets']) {
    assert.match(handover, new RegExp(`^${name}\\(\\) \\{`, 'm'), `${name} must live in web-handover.sh`);
    assert.match(deploy, new RegExp(`^${name}$`, 'm'), `${name} must be called by deploy-v2.sh`);
  }
  // Never fail the deployment: both steps return success on every degrade path.
  const retain = handover.slice(handover.indexOf('retain_astro_assets() {'));
  assert.match(retain, /^\s+return 0$/m);
  assert.doesNotMatch(retain.slice(0, retain.indexOf('\n}\n')), /die |^\s+exit /m);
});
