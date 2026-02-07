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

export async function tryGetGitHead(cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd });
    const head = stdout.trim();
    return head.length > 0 ? head : undefined;
  } catch {
    return undefined;
  }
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
