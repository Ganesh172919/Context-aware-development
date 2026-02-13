import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { randomUUID } from 'node:crypto';

export type FileLockOptions = {
  lockPath?: string;
  timeoutMs?: number;
  staleMs?: number;
  pollMs?: number;
};

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_STALE_MS = 60_000;
const DEFAULT_POLL_MS = 25;

type LockMetadata = {
  token: string;
  pid: number;
  created_at: string;
};

function toLockPath(targetPath: string, override?: string): string {
  if (override && override.trim().length > 0) return override;
  return `${targetPath}.lock`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function tryAcquire(lockPath: string, token: string): Promise<boolean> {
  const handle = await fs.open(lockPath, 'wx').catch((error) => {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST' || code === 'EPERM' || code === 'EACCES') return undefined;
    throw error;
  });
  if (!handle) return false;
  const payload: LockMetadata = {
    token,
    pid: process.pid,
    created_at: new Date().toISOString()
  };
  try {
    await handle.writeFile(`${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } finally {
    await handle.close();
  }
  return true;
}

async function isOwnLock(lockPath: string, token: string): Promise<boolean> {
  try {
    const raw = await fs.readFile(lockPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return false;
    return (parsed as Record<string, unknown>).token === token;
  } catch {
    return false;
  }
}

async function removeIfStale(lockPath: string, staleMs: number): Promise<boolean> {
  try {
    const stat = await fs.stat(lockPath);
    const ageMs = Date.now() - stat.mtimeMs;
    if (ageMs <= staleMs) return false;
    await fs.rm(lockPath, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function withFileLock<T>(
  targetPath: string,
  fn: () => Promise<T>,
  options?: FileLockOptions
): Promise<T> {
  const lockPath = toLockPath(targetPath, options?.lockPath);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const staleMs = options?.staleMs ?? DEFAULT_STALE_MS;
  const pollMs = options?.pollMs ?? DEFAULT_POLL_MS;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`Invalid timeoutMs ${String(timeoutMs)}; expected positive number`);
  }
  if (!Number.isFinite(staleMs) || staleMs <= 0) {
    throw new Error(`Invalid staleMs ${String(staleMs)}; expected positive number`);
  }
  if (!Number.isFinite(pollMs) || pollMs <= 0) {
    throw new Error(`Invalid pollMs ${String(pollMs)}; expected positive number`);
  }

  await fs.mkdir(path.dirname(lockPath), { recursive: true });
  const token = randomUUID();
  const start = Date.now();

  while (true) {
    const acquired = await tryAcquire(lockPath, token);
    if (acquired) break;
    const removedStale = await removeIfStale(lockPath, staleMs);
    if (!removedStale) {
      if (Date.now() - start > timeoutMs) {
        throw new Error(`Timeout acquiring file lock: ${lockPath}`);
      }
      await sleep(pollMs);
    }
  }

  try {
    return await fn();
  } finally {
    try {
      if (await isOwnLock(lockPath, token)) {
        await fs.rm(lockPath, { force: true });
      }
    } catch {
      // Non-fatal lock release failure.
    }
  }
}
