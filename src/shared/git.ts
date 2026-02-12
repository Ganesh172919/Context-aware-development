/**
 * Optional git metadata helpers.
 *
 * Iteration records can capture lightweight repository snapshots (HEAD and
 * `git status --porcelain`) for reproducibility and later auditing.
 *
 * These helpers are intentionally best-effort:
 * - if `git` is unavailable or subprocess execution is blocked, they return `undefined`.
 *
 * Note: some sandboxed environments restrict process spawning, so callers must
 * treat “no git info” as a valid outcome.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function normalizeRepoRelativePath(value: string): string {
  return value
    .replaceAll('\\', '/')
    .trim()
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
}

async function execGit(cwd: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd });
    const trimmed = stdout.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

export async function tryGetGitHead(cwd: string): Promise<string | undefined> {
  return execGit(cwd, ['rev-parse', 'HEAD']);
}

export async function tryGetGitStatusPorcelain(cwd: string): Promise<string[] | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    return lines;
  } catch {
    return undefined;
  }
}

export function parseGitStatusPorcelainPaths(lines: string[]): string[] {
  const out = new Set<string>();
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.length < 4) continue;
    // Format: XY<space>path
    const rest = line.slice(3).trim();
    if (!rest) continue;

    const arrow = rest.indexOf(' -> ');
    if (arrow >= 0) {
      const left = rest.slice(0, arrow).trim();
      const right = rest.slice(arrow + 4).trim();
      if (left.length > 0) out.add(normalizeRepoRelativePath(stripPorcelainQuotes(left)));
      if (right.length > 0) out.add(normalizeRepoRelativePath(stripPorcelainQuotes(right)));
      continue;
    }

    out.add(normalizeRepoRelativePath(stripPorcelainQuotes(rest)));
  }

  return [...out].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

function stripPorcelainQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export async function tryGetGitDiffNameOnly(
  cwd: string,
  fromRef: string,
  toRef: string,
  pathspecs?: string[]
): Promise<string[] | undefined> {
  try {
    const args = ['diff', '--name-only', fromRef, toRef, '--'];
    for (const pathspec of pathspecs ?? []) {
      const normalized = normalizeRepoRelativePath(pathspec);
      if (normalized.length > 0) args.push(normalized);
    }
    const { stdout } = await execFileAsync('git', args, { cwd });
    const paths = stdout
      .split(/\r?\n/)
      .map((line) => normalizeRepoRelativePath(line))
      .filter((line) => line.length > 0);
    return [...new Set(paths)].sort((a, b) => a.localeCompare(b));
  } catch {
    return undefined;
  }
}

export async function tryGetGitTreeHash(
  cwd: string,
  repoRelativePath: string
): Promise<string | undefined> {
  const normalized = normalizeRepoRelativePath(repoRelativePath);
  if (normalized === '' || normalized === '.') {
    return execGit(cwd, ['rev-parse', 'HEAD^{tree}']);
  }
  return execGit(cwd, ['rev-parse', `HEAD:${normalized}`]);
}
