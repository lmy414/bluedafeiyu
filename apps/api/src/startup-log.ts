import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

interface BuildInfo {
  version?: string;
  commit?: string;
}

const packageDir = new URL('../', import.meta.url);

function readPackageVersion() {
  try {
    const manifest = JSON.parse(readFileSync(new URL('package.json', packageDir), 'utf8'));
    return typeof manifest.version === 'string' ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

function readGitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: packageDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1000,
    });
  } catch {
    return undefined;
  }
}

export function readBuildInfo(): BuildInfo {
  return { version: readPackageVersion(), commit: readGitCommit() };
}

export function formatStartupLog(address: string, port: number, { version, commit }: BuildInfo = {}) {
  return `dafeiyu API listening at http://${address}:${port} version=${version?.trim() || 'unknown'} commit=${commit?.trim() || 'unknown'}`;
}
