/**
 * Test helper for executing CLI and Node scripts.
 *
 * Centralizes process execution so integration-style tests can capture stdout/stderr
 * consistently and produce clearer failure messages.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_EXEC_TIMEOUT_MS = 30_000;
export const DEFAULT_EXEC_MAX_BUFFER = 16 * 1024 * 1024;

export type ExecResult = { stdout: string; stderr: string };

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
    await runNode([distCli, '--version'], {
      cwd,
      timeoutMs: options?.timeoutMs,
      env: options?.env
    });
    return runNode([distCli, ...args], {
      cwd,
      timeoutMs: options?.timeoutMs,
      env: options?.env
    });
  } catch {
    return runTsxCli(args, options);
  }
}
