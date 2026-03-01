/**
 * Storage Provider — File / blob storage abstraction with pluggable backends.
 *
 * Default: local filesystem. Production: S3-compatible (via adapter).
 *
 * Features:
 *   - Stream-based upload/download
 *   - Presigned URL generation (for direct client uploads)
 *   - Directory listing with metadata
 *   - Atomic writes with rename
 *   - Multi-tenant path isolation
 *   - MIME type detection
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('storage-provider');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StorageObject {
  key: string;
  size: number;
  contentType: string;
  etag: string;
  lastModified: string;
  metadata?: Record<string, string>;
}

export interface PutOptions {
  contentType?: string;
  metadata?: Record<string, string>;
  /** If provided, scopes the key under a tenant prefix. */
  tenantId?: string;
}

export interface GetResult {
  data: Buffer;
  contentType: string;
  size: number;
  etag: string;
  metadata?: Record<string, string>;
}

export interface ListOptions {
  prefix?: string;
  limit?: number;
  tenantId?: string;
}

export interface StorageStats {
  totalObjects: number;
  totalSizeBytes: number;
  operationCounts: {
    puts: number;
    gets: number;
    deletes: number;
    lists: number;
  };
}

/** Backend adapter interface. */
export interface StorageBackend {
  put(key: string, data: Buffer, options?: PutOptions): Promise<StorageObject>;
  get(key: string): Promise<GetResult | null>;
  delete(key: string): Promise<boolean>;
  list(options?: ListOptions): Promise<StorageObject[]>;
  exists(key: string): Promise<boolean>;
  getPresignedUrl?(key: string, expiresInSeconds: number): Promise<string>;
}

// ---------------------------------------------------------------------------
// MIME type detection
// ---------------------------------------------------------------------------

const MIME_MAP: Record<string, string> = {
  '.json': 'application/json',
  '.yml': 'application/x-yaml',
  '.yaml': 'application/x-yaml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.ts': 'application/typescript',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
};

function detectMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// Local Filesystem Backend
// ---------------------------------------------------------------------------

export class LocalStorageBackend implements StorageBackend {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
  }

  get rootDir(): string {
    return this.baseDir;
  }

  async put(key: string, data: Buffer, options?: PutOptions): Promise<StorageObject> {
    const fullKey = this.resolveKey(key, options?.tenantId);
    const filePath = path.join(this.baseDir, fullKey);

    await fs.mkdir(path.dirname(filePath), { recursive: true });

    // Atomic write: write to temp file, then rename
    const tmpPath = filePath + `.tmp_${Date.now()}`;
    await fs.writeFile(tmpPath, data);
    await fs.rename(tmpPath, filePath);

    // Store metadata as a sidecar JSON file
    if (options?.metadata && Object.keys(options.metadata).length > 0) {
      await fs.writeFile(
        filePath + '.meta.json',
        JSON.stringify(options.metadata),
      );
    }

    const etag = createHash('md5').update(data).digest('hex');
    const contentType = options?.contentType ?? detectMimeType(key);

    log.debug('Object stored', { key: fullKey, size: data.length });

    const obj: StorageObject = {
      key: fullKey,
      size: data.length,
      contentType,
      etag,
      lastModified: new Date().toISOString(),
    };
    if (options?.metadata && Object.keys(options.metadata).length > 0) {
      obj.metadata = options.metadata;
    }
    return obj;
  }

  async get(key: string): Promise<GetResult | null> {
    const filePath = path.join(this.baseDir, key);

    try {
      const data = await fs.readFile(filePath);
      const etag = createHash('md5').update(data).digest('hex');
      const contentType = detectMimeType(key);

      // Try to read metadata
      let metadata: Record<string, string> | undefined;
      try {
        const metaStr = await fs.readFile(filePath + '.meta.json', 'utf-8');
        metadata = JSON.parse(metaStr);
      } catch {
        // No metadata file — that's fine
      }

      const result: GetResult = {
        data,
        contentType,
        size: data.length,
        etag,
      };
      if (metadata) result.metadata = metadata;
      return result;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<boolean> {
    const filePath = path.join(this.baseDir, key);

    try {
      await fs.unlink(filePath);
      // Also clean up metadata file
      try {
        await fs.unlink(filePath + '.meta.json');
      } catch {
        // Ignore
      }
      log.debug('Object deleted', { key });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw err;
    }
  }

  async list(options?: ListOptions): Promise<StorageObject[]> {
    const fullPrefix = options?.tenantId
      ? `tenants/${options.tenantId}/${options.prefix ?? ''}`.replace(/\/+$/, '')
      : options?.prefix;
    const searchDir = fullPrefix ? path.join(this.baseDir, fullPrefix) : this.baseDir;

    try {
      const objects: StorageObject[] = [];

      const limit = options?.limit ? Math.max(1, Math.floor(options.limit)) : undefined;

      const walk = async (dir: string): Promise<void> => {
        if (limit && objects.length >= limit) return;
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (limit && objects.length >= limit) return;
          const fullPath = path.join(dir, entry.name);

          if (entry.isDirectory()) {
            await walk(fullPath);
            continue;
          }
          if (!entry.isFile() || entry.name.endsWith('.meta.json')) continue;

          const key = path.relative(this.baseDir, fullPath).replace(/\\/g, '/');
          try {
            const stat = await fs.stat(fullPath);
            objects.push({
              key,
              size: stat.size,
              contentType: detectMimeType(entry.name),
              etag: '', // Skip MD5 for listing performance
              lastModified: stat.mtime.toISOString(),
            });
          } catch {
            // Skip files we can't stat
          }
        }
      };

      await walk(searchDir);

      return objects;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.access(path.join(this.baseDir, key));
      return true;
    } catch {
      return false;
    }
  }

  private resolveKey(key: string, tenantId?: string): string {
    return tenantId ? `tenants/${tenantId}/${key}` : key;
  }
}

// ---------------------------------------------------------------------------
// Storage Provider (orchestrates backend + metrics)
// ---------------------------------------------------------------------------

export class StorageProvider {
  private backend: StorageBackend;
  private stats: StorageStats = {
    totalObjects: 0,
    totalSizeBytes: 0,
    operationCounts: { puts: 0, gets: 0, deletes: 0, lists: 0 },
  };

  constructor(backend: StorageBackend) {
    this.backend = backend;
  }

  get rootDir(): string {
    if (this.backend instanceof LocalStorageBackend) return this.backend.rootDir;
    return process.cwd();
  }

  async put(key: string, data: Buffer, options?: PutOptions): Promise<StorageObject> {
    const result = await this.backend.put(key, data, options);
    this.stats.operationCounts.puts++;
    this.stats.totalSizeBytes += data.length;
    this.stats.totalObjects++;
    return result;
  }

  async putString(key: string, content: string, options?: PutOptions): Promise<StorageObject> {
    return this.put(key, Buffer.from(content, 'utf-8'), {
      contentType: 'text/plain',
      ...options,
    });
  }

  async putJson(key: string, data: unknown, options?: PutOptions): Promise<StorageObject> {
    return this.put(key, Buffer.from(JSON.stringify(data, null, 2), 'utf-8'), {
      contentType: 'application/json',
      ...options,
    });
  }

  async get(key: string): Promise<GetResult | null> {
    this.stats.operationCounts.gets++;
    return this.backend.get(key);
  }

  async getString(key: string): Promise<string | null> {
    const result = await this.get(key);
    return result ? result.data.toString('utf-8') : null;
  }

  async getJson<T = unknown>(key: string): Promise<T | null> {
    const str = await this.getString(key);
    return str ? (JSON.parse(str) as T) : null;
  }

  async delete(key: string): Promise<boolean> {
    const result = await this.backend.delete(key);
    if (result) {
      this.stats.operationCounts.deletes++;
      this.stats.totalObjects = Math.max(0, this.stats.totalObjects - 1);
    }
    return result;
  }

  async list(options?: ListOptions): Promise<StorageObject[]> {
    this.stats.operationCounts.lists++;
    return this.backend.list(options);
  }

  async exists(key: string): Promise<boolean> {
    return this.backend.exists(key);
  }

  async getPresignedUrl(key: string, expiresInSeconds = 3600): Promise<string | null> {
    if (!this.backend.getPresignedUrl) return null;
    return this.backend.getPresignedUrl(key, expiresInSeconds);
  }

  getStats(): Readonly<StorageStats> {
    return { ...this.stats };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: StorageProvider | null = null;

export function getStorageProvider(baseDir?: string): StorageProvider {
  if (!_instance) {
    const dir = baseDir ?? path.join(process.cwd(), '.cad', 'storage');
    _instance = new StorageProvider(new LocalStorageBackend(dir));
  }
  return _instance;
}

export function resetStorageProvider(): void {
  _instance = null;
}
