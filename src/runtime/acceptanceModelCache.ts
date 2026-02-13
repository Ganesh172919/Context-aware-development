import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import type { Dirent } from 'node:fs';
import {
  fitAcceptanceModel,
  type AcceptanceFeedbackEvent,
  type AcceptanceModel,
  type AcceptanceModelUnit,
  type FitAcceptanceModelOptions
} from '../cognition/acceptanceModel.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';
import { resolveCachePolicy, type CachePolicy } from './cachePolicy.js';

const COGNITION_CACHE_ROOT = '.cad/cache/cognition';
const DEFAULT_FEEDBACK_FILE = '.cad/feedback/events.jsonl';

export const ACCEPTANCE_MODEL_CACHE_VERSION = 'acceptance-model.v1';

export type FeedbackFileFingerprint = {
  path: string;
  size: number;
  mtime_ms: number;
};

type AcceptanceModelCacheFile = {
  version: 'acceptance-model-cache.v1';
  key: string;
  generated_at: string;
  model: AcceptanceModel;
};

export type AcceptanceModelCacheStatus = {
  cache_path: string;
  exists: boolean;
  key: string;
  version?: string;
  generated_at?: string;
  model_version?: string;
  feedback_events?: number;
};

export type AcceptanceModelCacheGcResult = {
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

function acceptanceModelCachePath(projectRoot: string, key: string): string {
  return path.join(cacheRootDir(projectRoot), `${ACCEPTANCE_MODEL_CACHE_VERSION}.${key}.json`);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function isAcceptanceModel(value: unknown): value is AcceptanceModel {
  const model = asRecord(value);
  if (!model) return false;
  if (model.version !== 'acceptance-model.v1') return false;
  if (typeof model.generated_at !== 'string') return false;
  if (typeof model.inputs_sha256 !== 'string') return false;
  if (!asRecord(model.priors)) return false;
  if (!asRecord(model.totals)) return false;
  if (!asRecord(model.global)) return false;
  if (!asRecord(model.by_unit)) return false;
  if (!asRecord(model.by_type)) return false;
  if (!asRecord(model.by_component)) return false;
  if (!asRecord(model.by_tag)) return false;
  return true;
}

function parseAcceptanceModelCacheFile(
  raw: unknown,
  key: string
): AcceptanceModelCacheFile | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;
  if (obj.version !== 'acceptance-model-cache.v1') return undefined;
  if (obj.key !== key) return undefined;
  if (typeof obj.generated_at !== 'string') return undefined;
  if (!isAcceptanceModel(obj.model)) return undefined;
  return {
    version: 'acceptance-model-cache.v1',
    key,
    generated_at: obj.generated_at,
    model: obj.model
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

export async function computeFeedbackFileFingerprint(options?: {
  projectRoot?: string;
  filePath?: string;
}): Promise<FeedbackFileFingerprint> {
  const projectRoot = resolveProjectRoot(options?.projectRoot);
  const absolutePath = path.resolve(projectRoot, options?.filePath ?? DEFAULT_FEEDBACK_FILE);
  const relativePath = toPosixPath(path.relative(projectRoot, absolutePath));
  try {
    const stat = await fs.stat(absolutePath);
    return {
      path: relativePath,
      size: stat.size,
      mtime_ms: Number(stat.mtimeMs.toFixed(3))
    };
  } catch {
    return {
      path: relativePath,
      size: -1,
      mtime_ms: -1
    };
  }
}

export function resolveAcceptanceModelCacheKey(input: {
  store_fingerprint_key: string;
  feedback_fingerprint: FeedbackFileFingerprint;
  feedback_min_events?: number;
  model_options?: FitAcceptanceModelOptions;
}): string {
  return hashSha256(
    stableStringify({
      version: ACCEPTANCE_MODEL_CACHE_VERSION,
      store_fingerprint_key: input.store_fingerprint_key,
      feedback_fingerprint: input.feedback_fingerprint,
      feedback_min_events: input.feedback_min_events ?? 0,
      model_options: input.model_options ?? {}
    })
  );
}

export async function loadAcceptanceModelCache(options: {
  key: string;
  projectRoot?: string;
}): Promise<
  | { cacheHit: true; cachePath: string; model: AcceptanceModel }
  | { cacheHit: false; cachePath: string }
> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePath = acceptanceModelCachePath(projectRoot, options.key);
  const raw = await readJson(cachePath);
  const parsed = parseAcceptanceModelCacheFile(raw, options.key);
  if (!parsed) {
    return { cacheHit: false, cachePath };
  }
  return {
    cacheHit: true,
    cachePath,
    model: parsed.model
  };
}

function sortFeedbackEvents(events: AcceptanceFeedbackEvent[]): AcceptanceFeedbackEvent[] {
  return events
    .map((event) => ({
      id: event.id,
      accepted_ids: [...event.accepted_ids].sort((a, b) => a.localeCompare(b)),
      rejected_ids: [...event.rejected_ids].sort((a, b) => a.localeCompare(b))
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function sortModelUnits(units: AcceptanceModelUnit[]): AcceptanceModelUnit[] {
  return units
    .map((unit) => ({
      id: unit.id,
      type: unit.type,
      components: [...unit.components].sort((a, b) => a.localeCompare(b)),
      tags: [...unit.tags].sort((a, b) => a.localeCompare(b))
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export async function getOrCreateAcceptanceModelCache(options: {
  key: string;
  events: AcceptanceFeedbackEvent[];
  units: AcceptanceModelUnit[];
  fitOptions?: FitAcceptanceModelOptions;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<{ cacheHit: boolean; cachePath: string; model: AcceptanceModel }> {
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  const loaded = await loadAcceptanceModelCache({
    key: options.key,
    ...(options.projectRoot ? { projectRoot: options.projectRoot } : {})
  });
  if (loaded.cacheHit) {
    return {
      cacheHit: true,
      cachePath: loaded.cachePath,
      model: loaded.model
    };
  }

  const model = fitAcceptanceModel(
    sortFeedbackEvents(options.events),
    sortModelUnits(options.units),
    options.fitOptions
  );
  if (cachePolicy === 'read-write') {
    try {
      await writeJson(loaded.cachePath, {
        version: 'acceptance-model-cache.v1',
        key: options.key,
        generated_at: new Date().toISOString(),
        model
      } satisfies AcceptanceModelCacheFile);
    } catch {
      // Non-fatal: callers still receive computed model.
    }
  }
  return {
    cacheHit: false,
    cachePath: loaded.cachePath,
    model
  };
}

export async function warmAcceptanceModelCache(options: {
  key: string;
  events: AcceptanceFeedbackEvent[];
  units: AcceptanceModelUnit[];
  fitOptions?: FitAcceptanceModelOptions;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<{ key: string; cachePath: string; feedback_events: number }> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error('Cache policy is read-only; refusing to write acceptance model cache.');
  }
  const cachePath = acceptanceModelCachePath(projectRoot, options.key);
  const model = fitAcceptanceModel(
    sortFeedbackEvents(options.events),
    sortModelUnits(options.units),
    options.fitOptions
  );
  await writeJson(cachePath, {
    version: 'acceptance-model-cache.v1',
    key: options.key,
    generated_at: new Date().toISOString(),
    model
  } satisfies AcceptanceModelCacheFile);
  return {
    key: options.key,
    cachePath,
    feedback_events: options.events.length
  };
}

export async function getAcceptanceModelCacheStatus(options: {
  key: string;
  projectRoot?: string;
}): Promise<AcceptanceModelCacheStatus> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePath = acceptanceModelCachePath(projectRoot, options.key);
  const raw = await readJson(cachePath);
  const parsed = parseAcceptanceModelCacheFile(raw, options.key);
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
    model_version: parsed.model.version,
    feedback_events: parsed.model.totals.events
  };
}

export async function clearAcceptanceModelCachesForKey(options: {
  key: string;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<string[]> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error(
      'Cache policy is read-only; refusing to remove acceptance model cache artifacts.'
    );
  }
  const cachePath = acceptanceModelCachePath(projectRoot, options.key);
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

function extractAcceptanceModelCacheKey(fileName: string): string | undefined {
  const prefix = `${ACCEPTANCE_MODEL_CACHE_VERSION}.`;
  const suffix = '.json';
  if (!fileName.startsWith(prefix) || !fileName.endsWith(suffix)) return undefined;
  const key = fileName.slice(prefix.length, -suffix.length).trim();
  return key.length > 0 ? key : undefined;
}

export async function gcAcceptanceModelCaches(options: {
  key: string;
  keepDays?: number;
  projectRoot?: string;
  nowMs?: number;
  cachePolicy?: CachePolicy;
}): Promise<AcceptanceModelCacheGcResult> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error(
      'Cache policy is read-only; refusing to garbage-collect acceptance model cache artifacts.'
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
        const artifactKey = extractAcceptanceModelCacheKey(entry.name);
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
