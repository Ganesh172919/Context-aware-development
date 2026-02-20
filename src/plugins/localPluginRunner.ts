import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export type LocalPluginRunResult =
  | {
      ok: true;
      exit_code: number;
      elapsed_ms: number;
      output: unknown;
      stdout: string;
      stderr: string;
    }
  | {
      ok: false;
      exit_code: number;
      elapsed_ms: number;
      error: string;
      stdout: string;
      stderr: string;
    };

function nowMs(): number {
  return Date.now();
}

function nodeCommand(): string {
  return process.execPath;
}

async function assertExists(filePath: string): Promise<void> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) throw new Error('not a file');
  } catch {
    throw new Error(`File not found: ${filePath}`);
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveHostInvocation(projectRoot: string): Promise<string[]> {
  const jsPath = fileURLToPath(new URL('./pluginHost.js', import.meta.url));
  if (await pathExists(jsPath)) return [jsPath];

  const tsPath = fileURLToPath(new URL('./pluginHost.ts', import.meta.url));
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  await assertExists(tsxCli);
  await assertExists(tsPath);
  return [tsxCli, tsPath];
}

function normalizePaths(paths: string[]): string[] {
  const out: string[] = [];
  for (const p of paths) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    out.push(trimmed);
  }
  return [...new Set(out)];
}

export async function runLocalPlugin(options: {
  projectRoot: string;
  entry: string;
  input: unknown;
  allowRead?: string[];
  allowWrite?: string[];
  allowChildProcess?: boolean;
  timeoutMs?: number;
}): Promise<LocalPluginRunResult> {
  const startedAt = nowMs();
  const entryAbs = path.isAbsolute(options.entry)
    ? options.entry
    : path.resolve(options.projectRoot, options.entry);
  await assertExists(entryAbs);

  const hostInvocation = await resolveHostInvocation(options.projectRoot);
  const timeoutMs = Math.max(1_000, Math.floor(options.timeoutMs ?? 60_000));

  const allowRead = normalizePaths([
    ...(options.allowRead ?? []),
    options.projectRoot,
    path.dirname(entryAbs),
    ...hostInvocation.map((p) => path.dirname(p))
  ]);
  const allowWrite = normalizePaths(options.allowWrite ?? []);

  const args: string[] = ['--permission'];
  for (const p of allowRead) args.push(`--allow-fs-read=${p}`);
  for (const p of allowWrite) args.push(`--allow-fs-write=${p}`);
  if (options.allowChildProcess) args.push('--allow-child-process');
  args.push(...hostInvocation);

  const child = spawn(nodeCommand(), args, {
    cwd: options.projectRoot,
    windowsHide: true,
    env: {
      ...process.env,
      CAD_PLUGIN_ENTRY: entryAbs,
      CAD_PLUGIN_PROJECT_ROOT: options.projectRoot
    },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  const inputText = JSON.stringify(options.input ?? {});
  child.stdin.write(inputText);
  child.stdin.end();

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer | string) => {
    stdout += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk: Buffer | string) => {
    stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  });

  const exitCode = await new Promise<number>((resolve) => {
    const timeout = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timeout);
      resolve(typeof code === 'number' ? code : 1);
    });
  });

  const elapsedMs = nowMs() - startedAt;
  const trimmed = stdout.trim();
  let parsed: unknown = null;
  try {
    parsed = trimmed.length > 0 ? JSON.parse(trimmed) : null;
  } catch {
    parsed = null;
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (obj.ok === true) {
      return {
        ok: true,
        exit_code: exitCode,
        elapsed_ms: elapsedMs,
        output: obj.output,
        stdout,
        stderr
      };
    }
    if (obj.ok === false) {
      return {
        ok: false,
        exit_code: exitCode,
        elapsed_ms: elapsedMs,
        error: typeof obj.error === 'string' ? obj.error : 'Plugin failed',
        stdout,
        stderr
      };
    }
  }

  if (exitCode === 0) {
    return { ok: true, exit_code: exitCode, elapsed_ms: elapsedMs, output: parsed, stdout, stderr };
  }
  return {
    ok: false,
    exit_code: exitCode,
    elapsed_ms: elapsedMs,
    error: 'Plugin execution failed',
    stdout,
    stderr
  };
}
