/**
 * Test helper for executing CLI and Node scripts.
 *
 * Centralizes process execution so integration-style tests can capture stdout/stderr
 * consistently and produce clearer failure messages.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_EXEC_TIMEOUT_MS = 30_000;
export const DEFAULT_EXEC_MAX_BUFFER = 16 * 1024 * 1024;

export type ExecResult = { stdout: string; stderr: string };

const latestSrcMtimeByCwd = new Map<string, Promise<number>>();

async function maxMtimeMsRecursively(dir: string): Promise<number> {
  const stat = await fs.stat(dir);
  let latest = stat.mtimeMs;
  if (!stat.isDirectory()) return latest;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const childLatest = await maxMtimeMsRecursively(full);
      if (childLatest > latest) latest = childLatest;
      continue;
    }
    if (!entry.isFile()) continue;
    const childStat = await fs.stat(full);
    if (childStat.mtimeMs > latest) latest = childStat.mtimeMs;
  }
  return latest;
}

function getLatestSrcMtime(cwd: string): Promise<number> {
  const cached = latestSrcMtimeByCwd.get(cwd);
  if (cached) return cached;
  const computed = maxMtimeMsRecursively(path.resolve(cwd, 'src'));
  latestSrcMtimeByCwd.set(cwd, computed);
  return computed;
}

export async function runNode(
  args: string[],
  options?: {
    cwd?: string;
    timeoutMs?: number;
    maxBuffer?: number;
    env?: NodeJS.ProcessEnv;
  }
): Promise<ExecResult> {
  const cwd = options?.cwd ?? process.cwd();
  return execFileAsync(process.execPath, args, {
    cwd,
    timeout: options?.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS,
    maxBuffer: options?.maxBuffer ?? DEFAULT_EXEC_MAX_BUFFER,
    env: options?.env ?? process.env
  });
}

export async function runNodeExpectFailure(
  args: string[],
  options?: {
    cwd?: string;
    timeoutMs?: number;
    maxBuffer?: number;
    env?: NodeJS.ProcessEnv;
  }
): Promise<ExecResult> {
  try {
    await runNode(args, options);
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string };
    return {
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? ''
    };
  }
  throw new Error('Expected command to fail');
}

export async function runTsxCli(
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }
): Promise<ExecResult> {
  const cwd = options?.cwd ?? process.cwd();
  const tsxCli = path.resolve(cwd, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  return runNode([tsxCli, 'src/cli.ts', ...args], {
    cwd,
    timeoutMs: options?.timeoutMs,
    env: options?.env
  });
}

export async function runCadCli(
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }
): Promise<ExecResult> {
  const cwd = options?.cwd ?? process.cwd();
  const distCli = path.resolve(cwd, 'dist', 'cli.js');
  try {
    const [distStat, latestSrcMtime] = await Promise.all([
      fs.stat(distCli),
      getLatestSrcMtime(cwd)
    ]);
    if (distStat.mtimeMs >= latestSrcMtime) {
      return runNode([distCli, ...args], {
        cwd,
        timeoutMs: options?.timeoutMs,
        env: options?.env
      });
    }
  } catch {
    // Fall back to tsx execution.
  }
  return runTsxCli(args, options);
}
