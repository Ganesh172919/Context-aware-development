import { spawn } from 'node:child_process';

export type ExecResult = {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  elapsedMs: number;
};

export async function execShell(
  command: string,
  options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
  }
): Promise<ExecResult> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 0;

  return await new Promise((resolve) => {
    const child = spawn(command, {
      cwd: options.cwd,
      env: options.env,
      shell: true,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    let timeout: NodeJS.Timeout | undefined;
    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, timeoutMs);
    }

    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    child.on('close', (code) => {
      if (timeout) clearTimeout(timeout);
      const exitCode = typeof code === 'number' ? code : 1;
      resolve({
        ok: exitCode === 0,
        exitCode,
        stdout,
        stderr,
        elapsedMs: Date.now() - startedAt
      });
    });
  });
}
