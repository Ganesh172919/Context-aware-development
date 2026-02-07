import fs from 'node:fs/promises';
import path from 'node:path';

function randomSuffix(): string {
  return `${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
}

function tmpPathFor(filePath: string): string {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  return path.join(dir, `.${base}.${randomSuffix()}.tmp`);
}

function backupPathFor(filePath: string): string {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  return path.join(dir, `.${base}.${randomSuffix()}.bak`);
}

function isMissingFileError(err: unknown): boolean {
  return (
    err instanceof Error &&
    // Node on Windows often uses messages that contain ENOENT; prefer code when present.
    ('code' in err
      ? (err as NodeJS.ErrnoException).code === 'ENOENT'
      : err.message.includes('ENOENT'))
  );
}

/**
 * Atomically write a file by writing to a temp file in the same directory, then
 * renaming into place.
 *
 * Why this exists:
 * - Registry and store files are machine-parsed “source of truth”.
 * - Partial writes (process crash, interruption) can corrupt the store.
 *
 * Implementation notes:
 * - On Windows, `rename(tmp, target)` may fail if the target exists. We use a
 *   best-effort “rename target to backup, then rename tmp to target” strategy.
 * - `fsync` is best-effort and defaults to enabled for text writes.
 */
export async function atomicWriteFile(
  filePath: string,
  data: string | Uint8Array,
  options?: { encoding?: BufferEncoding; fsync?: boolean; mode?: number }
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const tmpPath = tmpPathFor(filePath);
  const encoding = typeof data === 'string' ? (options?.encoding ?? 'utf8') : undefined;
  const fsync = options?.fsync ?? true;

  const handle = await fs.open(tmpPath, 'w', options?.mode);
  try {
    if (typeof data === 'string') {
      await handle.writeFile(data, { encoding });
    } else {
      await handle.writeFile(data);
    }
    if (fsync) {
      try {
        await handle.sync();
      } catch {
        // Best-effort; some environments/filesystems may not support fsync.
      }
    }
  } finally {
    await handle.close();
  }

  // Prefer direct rename first (works on POSIX and in many cases on Windows).
  try {
    await fs.rename(tmpPath, filePath);
    return;
  } catch (err) {
    // Fall through to Windows-friendly replacement strategy.
    if (!(err instanceof Error)) throw err;
  }

  const backupPath = backupPathFor(filePath);
  let backedUp = false;

  try {
    try {
      await fs.rename(filePath, backupPath);
      backedUp = true;
    } catch (err) {
      if (!isMissingFileError(err)) {
        // If we couldn't rename for some reason (permissions), try removing and continue.
        try {
          await fs.unlink(filePath);
        } catch (unlinkErr) {
          if (!isMissingFileError(unlinkErr)) throw unlinkErr;
        }
      }
    }

    await fs.rename(tmpPath, filePath);
  } catch (err) {
    // Restore the original file if we managed to back it up.
    if (backedUp) {
      try {
        await fs.rename(backupPath, filePath);
      } catch {
        // Ignore: best-effort restore.
      }
    }
    // If rename failed, ensure tmp is not left behind.
    try {
      await fs.unlink(tmpPath);
    } catch {
      // Ignore.
    }
    throw err;
  } finally {
    if (backedUp) {
      try {
        await fs.unlink(backupPath);
      } catch {
        // Ignore: backup cleanup best-effort.
      }
    }
  }
}
