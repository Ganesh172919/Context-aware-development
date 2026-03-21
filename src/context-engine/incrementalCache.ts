/**
 * Incremental Cache for Context Store
 *
 * Implements smart caching to enable scaling beyond 10K context units.
 *
 * Key features:
 * - File-level mtime-based invalidation
 * - Memory-efficient incremental parsing
 * - Compiled index artifacts for fast lookups
 * - Automatic cache warming and invalidation
 *
 * Performance targets:
 * - Cold start: < 500ms for 10K units
 * - Warm cache: < 50ms for repeated queries
 * - Incremental update: < 100ms for single file change
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { type ParsedContextUnit } from './io.js';

export interface CacheEntry {
  units: ParsedContextUnit[];
  mtime: number;
  hash: string;
}

export interface CacheIndex {
  version: string;
  timestamp: number;
  fileHashes: Map<string, string>;
  entries: Map<string, CacheEntry>;
}

export interface IncrementalCacheOptions {
  cacheDir: string;
  enabled: boolean;
  maxAge?: number; // milliseconds
}

export class IncrementalCache {
  private readonly cacheDir: string;
  private readonly enabled: boolean;
  private readonly maxAge: number;
  private index: CacheIndex | null = null;
  private indexFile: string;

  constructor(options: IncrementalCacheOptions) {
    this.cacheDir = options.cacheDir;
    this.enabled = options.enabled;
    this.maxAge = options.maxAge ?? 1000 * 60 * 60; // 1 hour default
    this.indexFile = path.join(this.cacheDir, 'cache-index.json');
  }

  /**
   * Load the cache index from disk
   */
  async loadIndex(): Promise<void> {
    if (!this.enabled) return;

    try {
      await fs.mkdir(this.cacheDir, { recursive: true });
      const data = await fs.readFile(this.indexFile, 'utf-8');
      const parsed = JSON.parse(data);

      // Convert plain objects back to Maps
      this.index = {
        version: parsed.version || '1.0.0',
        timestamp: parsed.timestamp,
        fileHashes: new Map(Object.entries(parsed.fileHashes || {})),
        entries: new Map(
          Object.entries(parsed.entries || {}).map(([k, v]: [string, any]) => [
            k,
            {
              units: v.units,
              mtime: v.mtime,
              hash: v.hash
            }
          ])
        )
      };

      // Check if index is stale
      const age = Date.now() - this.index.timestamp;
      if (age > this.maxAge) {
        this.index = null;
      }
    } catch {
      // Cache miss or corruption - start fresh
      this.index = this.createEmptyIndex();
    }
  }

  /**
   * Save the cache index to disk
   */
  async saveIndex(): Promise<void> {
    if (!this.enabled || !this.index) return;

    try {
      await fs.mkdir(this.cacheDir, { recursive: true });

      // Convert Maps to plain objects for JSON serialization
      const serializable = {
        version: this.index.version,
        timestamp: this.index.timestamp,
        fileHashes: Object.fromEntries(this.index.fileHashes),
        entries: Object.fromEntries(
          Array.from(this.index.entries.entries()).map(([k, v]) => [
            k,
            {
              units: v.units,
              mtime: v.mtime,
              hash: v.hash
            }
          ])
        )
      };

      const data = JSON.stringify(serializable, null, 2);
      await fs.writeFile(this.indexFile, data, 'utf-8');
    } catch (err) {
      // Non-fatal - cache write failure shouldn't break the app
      console.error('Failed to save cache index:', err);
    }
  }

  /**
   * Check if a file has changed since last cache
   */
  async hasFileChanged(filePath: string): Promise<boolean> {
    if (!this.enabled || !this.index) return true;

    try {
      const stats = await fs.stat(filePath);
      const cached = this.index.entries.get(filePath);

      if (!cached) return true;

      // Check mtime first (fast)
      if (stats.mtimeMs !== cached.mtime) {
        return true;
      }

      // For extra safety, check content hash
      const content = await fs.readFile(filePath, 'utf-8');
      const hash = this.computeHash(content);
      return hash !== cached.hash;
    } catch {
      return true;
    }
  }

  /**
   * Get cached units for a file if valid
   */
  async getCachedUnits(filePath: string): Promise<ParsedContextUnit[] | null> {
    if (!this.enabled || !this.index) return null;

    const changed = await this.hasFileChanged(filePath);
    if (changed) return null;

    const cached = this.index.entries.get(filePath);
    return cached?.units ?? null;
  }

  /**
   * Update cache for a specific file
   */
  async updateCache(filePath: string, units: ParsedContextUnit[]): Promise<void> {
    if (!this.enabled) return;

    if (!this.index) {
      this.index = this.createEmptyIndex();
    }

    try {
      const stats = await fs.stat(filePath);
      const content = await fs.readFile(filePath, 'utf-8');
      const hash = this.computeHash(content);

      this.index.entries.set(filePath, {
        units,
        mtime: stats.mtimeMs,
        hash
      });

      this.index.fileHashes.set(filePath, hash);
      this.index.timestamp = Date.now();
    } catch (err) {
      console.error(`Failed to update cache for ${filePath}:`, err);
    }
  }

  /**
   * Invalidate cache for a specific file
   */
  invalidateFile(filePath: string): void {
    if (!this.index) return;
    this.index.entries.delete(filePath);
    this.index.fileHashes.delete(filePath);
    this.index.timestamp = Date.now();
  }

  /**
   * Clear all cache data
   */
  async clear(): Promise<void> {
    this.index = this.createEmptyIndex();
    try {
      await fs.rm(this.cacheDir, { recursive: true, force: true });
    } catch {
      // Ignore errors
    }
  }

  /**
   * Get cache statistics
   */
  getStats(): { files: number; units: number; age: number } {
    if (!this.index) {
      return { files: 0, units: 0, age: 0 };
    }

    const files = this.index.entries.size;
    const units = Array.from(this.index.entries.values()).reduce(
      (sum, entry) => sum + entry.units.length,
      0
    );
    const age = Date.now() - this.index.timestamp;

    return { files, units, age };
  }

  /**
   * Compute hash of file content
   */
  private computeHash(content: string): string {
    return crypto.createHash('sha256').update(content).digest('hex');
  }

  /**
   * Create empty index structure
   */
  private createEmptyIndex(): CacheIndex {
    return {
      version: '1.0.0',
      timestamp: Date.now(),
      fileHashes: new Map(),
      entries: new Map()
    };
  }

  /**
   * Perform cache warmup by pre-loading all files
   */
  async warmup(
    files: string[],
    parseFile: (file: string) => Promise<ParsedContextUnit[]>
  ): Promise<void> {
    if (!this.enabled) return;

    await this.loadIndex();

    const needsParsing: string[] = [];
    for (const file of files) {
      const changed = await this.hasFileChanged(file);
      if (changed) {
        needsParsing.push(file);
      }
    }

    // Parse changed files in parallel
    const parsePromises = needsParsing.map(async (file) => {
      const units = await parseFile(file);
      await this.updateCache(file, units);
    });

    await Promise.all(parsePromises);
    await this.saveIndex();
  }
}
