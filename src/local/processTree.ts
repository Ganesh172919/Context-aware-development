import process from 'node:process';
import { execShell } from './exec.js';

export function isProcessAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function killProcessTree(
  pid: number,
  options?: { cwd?: string; timeoutMs?: number }
): Promise<boolean> {
  if (!Number.isFinite(pid) || pid <= 0) return false;

  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // ignore
  }

  const timeoutMs = options?.timeoutMs ?? 4000;
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (!isProcessAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  if (process.platform === 'win32') {
    const result = await execShell(`taskkill /PID ${pid} /T /F`, {
      cwd: options?.cwd ?? process.cwd(),
      timeoutMs: 5000
    }).catch(() => null);
    if (result?.ok) return true;
  }

  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // ignore
  }
  return !isProcessAlive(pid);
}
