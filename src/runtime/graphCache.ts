import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import type { Dirent } from 'node:fs';
import type { CognitionGraph, CognitionGraphMetrics } from '../cognition/graph.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';
import { resolveCachePolicy, type CachePolicy } from './cachePolicy.js';

const COGNITION_CACHE_ROOT = '.cad/cache/cognition';

export const GRAPH_CACHE_VERSION = 'cognition-graph.v1';

type GraphCacheFile = {
  version: 'cognition-graph-cache.v1';
  key: string;
  generated_at: string;
  graph: CognitionGraph;
  metrics: CognitionGraphMetrics;
};

export type GraphCacheStatus = {
  cache_path: string;
  exists: boolean;
  key: string;
  version?: string;
  generated_at?: string;
  nodes_count?: number;
  edges_count?: number;
};

export type GraphCacheGcResult = {
  key: string;
  keep_days: number;
  inspected: number;
  removed: number;
  removed_for_key_mismatch: number;
  removed_for_age: number;
  removed_paths: string[];
};

function resolveProjectRoot(projectRoot?: string): string {
  return path.resolve(projectRoot ?? process.cwd());
}

function toPosixPath(input: string): string {
  return input.replaceAll('\\', '/');
}

function cacheRootDir(projectRoot: string): string {
  return path.resolve(projectRoot, COGNITION_CACHE_ROOT);
}

function cacheRootLockPath(projectRoot: string): string {
  return path.join(cacheRootDir(projectRoot), '.cache-root.lock');
}

function graphCachePath(projectRoot: string, key: string): string {
  return path.join(cacheRootDir(projectRoot), `${GRAPH_CACHE_VERSION}.${key}.json`);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function isCognitionGraph(value: unknown): value is CognitionGraph {
  const obj = asRecord(value);
  if (!obj) return false;
  if (obj.version !== 'cognition-graph.v1') return false;
  if (typeof obj.generated_at !== 'string') return false;
  if (!Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) return false;
  return true;
}

function isGraphMetrics(value: unknown): value is CognitionGraphMetrics {
  const obj = asRecord(value);
  if (!obj) return false;
  if (!asRecord(obj.node_counts)) return false;
  if (!asRecord(obj.edge_counts)) return false;
  if (!Array.isArray(obj.orphan_context_ids)) return false;
  if (!asRecord(obj.coverage)) return false;
  if (!Array.isArray(obj.hotspots)) return false;
  return true;
}

function parseGraphCacheFile(raw: unknown, key: string): GraphCacheFile | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;
  if (obj.version !== 'cognition-graph-cache.v1') return undefined;
  if (obj.key !== key) return undefined;
  if (typeof obj.generated_at !== 'string') return undefined;
  if (!isCognitionGraph(obj.graph)) return undefined;
  if (!isGraphMetrics(obj.metrics)) return undefined;
  return {
    version: 'cognition-graph-cache.v1',
    key,
    generated_at: obj.generated_at,
    graph: obj.graph,
    metrics: obj.metrics
  };
}

async function readJson(filePath: string): Promise<unknown> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

async function writeJson(filePath: string, payload: unknown): Promise<void> {
  await withFileLock(
    filePath,
    async () => {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await atomicWriteFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8'
      });
    },
    { lockPath: `${filePath}.lock` }
  );
}

export async function loadGraphCache(options: {
  key: string;
  projectRoot?: string;
}): Promise<
  | { cacheHit: true; cachePath: string; graph: CognitionGraph; metrics: CognitionGraphMetrics }
  | { cacheHit: false; cachePath: string }
> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePath = graphCachePath(projectRoot, options.key);
  const raw = await readJson(cachePath);
  const parsed = parseGraphCacheFile(raw, options.key);
  if (!parsed) {
    return { cacheHit: false, cachePath };
  }
  return {
    cacheHit: true,
    cachePath,
    graph: parsed.graph,
    metrics: parsed.metrics
  };
}

export async function warmGraphCache(options: {
  key: string;
  graph: CognitionGraph;
  metrics: CognitionGraphMetrics;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<{ key: string; cachePath: string; nodes_count: number; edges_count: number }> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error('Cache policy is read-only; refusing to write cognition graph cache.');
  }
  const cachePath = graphCachePath(projectRoot, options.key);
  const payload: GraphCacheFile = {
    version: 'cognition-graph-cache.v1',
    key: options.key,
    generated_at: new Date().toISOString(),
    graph: options.graph,
    metrics: options.metrics
  };
  await writeJson(cachePath, payload);
  return {
    key: options.key,
    cachePath,
    nodes_count: options.graph.nodes.length,
    edges_count: options.graph.edges.length
  };
}

export async function getGraphCacheStatus(options: {
  key: string;
  projectRoot?: string;
}): Promise<GraphCacheStatus> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePath = graphCachePath(projectRoot, options.key);
  const raw = await readJson(cachePath);
  const parsed = parseGraphCacheFile(raw, options.key);
  if (!parsed) {
    return {
      cache_path: toPosixPath(path.relative(projectRoot, cachePath)),
      exists: false,
      key: options.key
    };
  }
  return {
    cache_path: toPosixPath(path.relative(projectRoot, cachePath)),
    exists: true,
    key: options.key,
    version: parsed.version,
    generated_at: parsed.generated_at,
    nodes_count: parsed.graph.nodes.length,
    edges_count: parsed.graph.edges.length
  };
}

export async function clearGraphCachesForKey(options: {
  key: string;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<string[]> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error(
      'Cache policy is read-only; refusing to remove cognition graph cache artifacts.'
    );
  }
  const cachePath = graphCachePath(projectRoot, options.key);
  return withFileLock(
    cachePath,
    async () => {
      const existed = await fs
        .stat(cachePath)
        .then(() => true)
        .catch(() => false);
      await fs.rm(cachePath, { force: true });
      if (!existed) return [];
      return [toPosixPath(path.relative(projectRoot, cachePath))];
    },
    { lockPath: `${cachePath}.lock` }
  );
}

function extractGraphCacheKey(fileName: string): string | undefined {
  const prefix = `${GRAPH_CACHE_VERSION}.`;
  const suffix = '.json';
  if (!fileName.startsWith(prefix) || !fileName.endsWith(suffix)) return undefined;
  const key = fileName.slice(prefix.length, -suffix.length).trim();
  return key.length > 0 ? key : undefined;
}

export async function gcGraphCaches(options: {
  key: string;
  keepDays?: number;
  projectRoot?: string;
  nowMs?: number;
  cachePolicy?: CachePolicy;
}): Promise<GraphCacheGcResult> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error(
      'Cache policy is read-only; refusing to garbage-collect cognition graph cache artifacts.'
    );
  }
  const keepDays = options.keepDays ?? 14;
  if (!Number.isFinite(keepDays) || keepDays < 0) {
    throw new Error(
      `Invalid --keep-days ${String(options.keepDays)}; expected non-negative number`
    );
  }
  const nowMs = options.nowMs ?? Date.now();
  const root = cacheRootDir(projectRoot);

  return withFileLock(
    root,
    async () => {
      let entries: Dirent[] = [];
      try {
        entries = await fs.readdir(root, { withFileTypes: true });
      } catch {
        return {
          key: options.key,
          keep_days: keepDays,
          inspected: 0,
          removed: 0,
          removed_for_key_mismatch: 0,
          removed_for_age: 0,
          removed_paths: []
        };
      }

      let inspected = 0;
      let removedForKeyMismatch = 0;
      let removedForAge = 0;
      const removedPaths: string[] = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const artifactKey = extractGraphCacheKey(entry.name);
        if (!artifactKey) continue;
        inspected += 1;
        const fullPath = path.join(root, entry.name);
        const stat = await fs.stat(fullPath).catch(() => undefined);
        const ageDays =
          stat && Number.isFinite(stat.mtimeMs)
            ? (nowMs - stat.mtimeMs) / (1000 * 60 * 60 * 24)
            : 0;
        const removeForKeyMismatch = artifactKey !== options.key;
        const removeForAge = ageDays > keepDays;
        if (!removeForKeyMismatch && !removeForAge) continue;
        await fs.rm(fullPath, { force: true });
        if (removeForKeyMismatch) removedForKeyMismatch += 1;
        if (removeForAge) removedForAge += 1;
        removedPaths.push(toPosixPath(path.relative(projectRoot, fullPath)));
      }

      const uniqueRemoved = [...new Set(removedPaths)].sort((a, b) => a.localeCompare(b));
      return {
        key: options.key,
        keep_days: keepDays,
        inspected,
        removed: uniqueRemoved.length,
        removed_for_key_mismatch: removedForKeyMismatch,
        removed_for_age: removedForAge,
        removed_paths: uniqueRemoved
      };
    },
    { lockPath: cacheRootLockPath(projectRoot) }
  );
}
