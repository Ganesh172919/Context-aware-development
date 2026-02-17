/**
 * Persistent retrieval/search caches keyed by store fingerprints.
 *
 * Cache artifacts are derived, disposable accelerators under `.cad/cache/context`.
 * They are safe to delete and will be recomputed on demand.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import type { Dirent } from 'node:fs';
import type { ParsedContextUnit } from '../context-engine/io.js';
import {
  precomputeRetrievalCorpusCaches,
  type RetrievalCorpusIndex,
  type RetrievalCorpusCaches
} from '../context-engine/retrieval.js';
import {
  precomputeSemanticEmbeddings,
  type SemanticEmbeddingCache
} from '../context-engine/semanticSearch.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';
import { resolveCachePolicy, type CachePolicy } from './cachePolicy.js';
import { hashStoreFingerprints, type FileFingerprint } from './storeCache.js';

const CONTEXT_CACHE_ROOT = '.cad/cache/context';

export const RETRIEVAL_CORPUS_CACHE_VERSION = 'retrieval-corpus.v3';
export const SEMSEARCH_EMBEDDING_CACHE_VERSION = 'semsearch-embeddings.v1';

type RetrievalCorpusCacheFile = {
  version: string;
  key: string;
  include_deprecated: boolean;
  generated_at: string;
  units_count: number;
  haystack_by_id: Record<string, string>;
  token_df: Record<string, number>;
  related_graph: Record<string, string[]>;
  cost_chars_by_id: Record<string, number>;
  doc_len_by_id: Record<string, number>;
  token_postings: Record<string, string[]>;
  component_postings: Record<string, string[]>;
  core_type_ids: Record<string, string[]>;
  broad_applies_ids: string[];
};

type SemsearchEmbeddingCacheFile = {
  version: string;
  key: string;
  include_deprecated: boolean;
  dims: number;
  generated_at: string;
  units_count: number;
  vectors_by_id: Record<string, string>;
};

export type RetrievalCorpusCacheStatus = {
  cache_path: string;
  exists: boolean;
  key: string;
  include_deprecated: boolean;
  version?: string;
  generated_at?: string;
  units_count?: number;
};

export type SemsearchEmbeddingCacheStatus = {
  cache_path: string;
  exists: boolean;
  key: string;
  include_deprecated: boolean;
  dims: number;
  version?: string;
  generated_at?: string;
  units_count?: number;
};

export type ContextCacheGcResult = {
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
  return path.resolve(projectRoot, CONTEXT_CACHE_ROOT);
}

function cacheRootLockPath(projectRoot: string): string {
  return path.join(cacheRootDir(projectRoot), '.cache-root.lock');
}

function retrievalCachePath(projectRoot: string, key: string, includeDeprecated: boolean): string {
  const scope = includeDeprecated ? 'all' : 'active';
  return path.join(
    cacheRootDir(projectRoot),
    `${RETRIEVAL_CORPUS_CACHE_VERSION}.${scope}.${key}.json`
  );
}

function semsearchCachePath(
  projectRoot: string,
  key: string,
  dims: number,
  includeDeprecated: boolean
): string {
  const scope = includeDeprecated ? 'all' : 'active';
  return path.join(
    cacheRootDir(projectRoot),
    `${SEMSEARCH_EMBEDDING_CACHE_VERSION}.${dims}.${scope}.${key}.json`
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function toSortedRecordString(map: Map<string, string>): Record<string, string> {
  return Object.fromEntries([...map.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

function toSortedRecordNumber(map: Map<string, number>): Record<string, number> {
  return Object.fromEntries([...map.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

function toSortedRecordStringArray(map: Map<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(
    [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([id, values]) => [id, values.slice().sort((a, b) => a.localeCompare(b))])
  );
}

function fromRecordString(record: Record<string, unknown>): Map<string, string> | undefined {
  const entries: Array<[string, string]> = [];
  for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
    const value = record[key];
    if (typeof value !== 'string') return undefined;
    entries.push([key, value]);
  }
  return new Map(entries);
}

function fromRecordNumber(record: Record<string, unknown>): Map<string, number> | undefined {
  const entries: Array<[string, number]> = [];
  for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
    const value = record[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    entries.push([key, value]);
  }
  return new Map(entries);
}

function fromRecordStringArray(record: Record<string, unknown>): Map<string, string[]> | undefined {
  const entries: Array<[string, string[]]> = [];
  for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
    const value = record[key];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return undefined;
    entries.push([key, [...value].sort((a, b) => a.localeCompare(b))]);
  }
  return new Map(entries);
}

function encodeVectorToBase64(vector: Float32Array): string {
  const bytes = Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
  return bytes.toString('base64');
}

function decodeVectorFromBase64(raw: string, dims: number): Float32Array | undefined {
  const decoded = Buffer.from(raw, 'base64');
  if (decoded.byteLength !== dims * 4) return undefined;
  const view = new Float32Array(decoded.buffer, decoded.byteOffset, dims);
  return new Float32Array(view);
}

async function readJson(filePath: string): Promise<unknown> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function buildRetrievalCacheFile(
  key: string,
  includeDeprecated: boolean,
  caches: RetrievalCorpusCaches,
  unitsCount: number
): RetrievalCorpusCacheFile {
  return {
    version: RETRIEVAL_CORPUS_CACHE_VERSION,
    key,
    include_deprecated: includeDeprecated,
    generated_at: new Date().toISOString(),
    units_count: unitsCount,
    haystack_by_id: toSortedRecordString(caches.haystackCache),
    token_df: toSortedRecordNumber(caches.token_df),
    related_graph: toSortedRecordStringArray(caches.related_graph),
    cost_chars_by_id: toSortedRecordNumber(caches.cost_chars_by_id),
    doc_len_by_id: toSortedRecordNumber(caches.doc_len_by_id),
    token_postings: toSortedRecordStringArray(caches.index.token_postings),
    component_postings: toSortedRecordStringArray(caches.index.component_postings),
    core_type_ids: toSortedRecordStringArray(caches.index.core_type_ids),
    broad_applies_ids: caches.index.broad_applies_ids.slice().sort((a, b) => a.localeCompare(b))
  };
}

function parseRetrievalCacheFile(
  raw: unknown,
  expected: { key: string; includeDeprecated: boolean }
): RetrievalCorpusCacheFile | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;
  if (obj.version !== RETRIEVAL_CORPUS_CACHE_VERSION) return undefined;
  if (obj.key !== expected.key) return undefined;
  if (obj.include_deprecated !== expected.includeDeprecated) return undefined;
  if (typeof obj.generated_at !== 'string') return undefined;
  if (typeof obj.units_count !== 'number' || !Number.isFinite(obj.units_count)) return undefined;
  const haystackById = asRecord(obj.haystack_by_id);
  const tokenDf = asRecord(obj.token_df);
  const relatedGraph = asRecord(obj.related_graph);
  const costCharsById = asRecord(obj.cost_chars_by_id);
  const docLenById = asRecord(obj.doc_len_by_id);
  const tokenPostings = asRecord(obj.token_postings);
  const componentPostings = asRecord(obj.component_postings);
  const coreTypeIds = asRecord(obj.core_type_ids);
  const broadAppliesIdsRaw = obj.broad_applies_ids;
  if (
    !haystackById ||
    !tokenDf ||
    !relatedGraph ||
    !costCharsById ||
    !docLenById ||
    !tokenPostings ||
    !componentPostings ||
    !coreTypeIds ||
    !Array.isArray(broadAppliesIdsRaw) ||
    !broadAppliesIdsRaw.every((item) => typeof item === 'string')
  ) {
    return undefined;
  }

  const parsedHaystack = fromRecordString(haystackById);
  const parsedTokenDf = fromRecordNumber(tokenDf);
  const parsedRelatedGraph = fromRecordStringArray(relatedGraph);
  const parsedCostChars = fromRecordNumber(costCharsById);
  const parsedDocLen = fromRecordNumber(docLenById);
  const parsedTokenPostings = fromRecordStringArray(tokenPostings);
  const parsedComponentPostings = fromRecordStringArray(componentPostings);
  const parsedCoreTypeIds = fromRecordStringArray(coreTypeIds);
  if (
    !parsedHaystack ||
    !parsedTokenDf ||
    !parsedRelatedGraph ||
    !parsedCostChars ||
    !parsedDocLen ||
    !parsedTokenPostings ||
    !parsedComponentPostings ||
    !parsedCoreTypeIds
  ) {
    return undefined;
  }
  const broadAppliesIds = [...new Set(broadAppliesIdsRaw)].sort((a, b) => a.localeCompare(b));
  return {
    version: RETRIEVAL_CORPUS_CACHE_VERSION,
    key: expected.key,
    include_deprecated: expected.includeDeprecated,
    generated_at: obj.generated_at,
    units_count: obj.units_count,
    haystack_by_id: toSortedRecordString(parsedHaystack),
    token_df: toSortedRecordNumber(parsedTokenDf),
    related_graph: toSortedRecordStringArray(parsedRelatedGraph),
    cost_chars_by_id: toSortedRecordNumber(parsedCostChars),
    doc_len_by_id: toSortedRecordNumber(parsedDocLen),
    token_postings: toSortedRecordStringArray(parsedTokenPostings),
    component_postings: toSortedRecordStringArray(parsedComponentPostings),
    core_type_ids: toSortedRecordStringArray(parsedCoreTypeIds),
    broad_applies_ids: broadAppliesIds
  };
}

function buildSemsearchCacheFile(
  key: string,
  includeDeprecated: boolean,
  dims: number,
  embeddings: SemanticEmbeddingCache,
  unitsCount: number
): SemsearchEmbeddingCacheFile {
  const vectorsById = Object.fromEntries(
    [...embeddings.vectors.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([id, vector]) => [id, encodeVectorToBase64(vector)])
  );
  return {
    version: SEMSEARCH_EMBEDDING_CACHE_VERSION,
    key,
    include_deprecated: includeDeprecated,
    dims,
    generated_at: new Date().toISOString(),
    units_count: unitsCount,
    vectors_by_id: vectorsById
  };
}

function parseSemsearchCacheFile(
  raw: unknown,
  expected: { key: string; includeDeprecated: boolean; dims: number }
): SemsearchEmbeddingCacheFile | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;
  if (obj.version !== SEMSEARCH_EMBEDDING_CACHE_VERSION) return undefined;
  if (obj.key !== expected.key) return undefined;
  if (obj.include_deprecated !== expected.includeDeprecated) return undefined;
  if (obj.dims !== expected.dims) return undefined;
  if (typeof obj.generated_at !== 'string') return undefined;
  if (typeof obj.units_count !== 'number' || !Number.isFinite(obj.units_count)) return undefined;
  const vectorsById = asRecord(obj.vectors_by_id);
  if (!vectorsById) return undefined;
  for (const value of Object.values(vectorsById)) {
    if (typeof value !== 'string') return undefined;
  }
  return {
    version: SEMSEARCH_EMBEDDING_CACHE_VERSION,
    key: expected.key,
    include_deprecated: expected.includeDeprecated,
    dims: expected.dims,
    generated_at: obj.generated_at,
    units_count: obj.units_count,
    vectors_by_id: Object.fromEntries(
      Object.keys(vectorsById)
        .sort((a, b) => a.localeCompare(b))
        .map((id) => [id, String(vectorsById[id])])
    )
  };
}

async function writeJson(cachePath: string, payload: unknown): Promise<void> {
  await withFileLock(
    cachePath,
    async () => {
      await fs.mkdir(path.dirname(cachePath), { recursive: true });
      await atomicWriteFile(cachePath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8'
      });
    },
    { lockPath: `${cachePath}.lock` }
  );
}

export function resolveContextCacheKey(fingerprints: FileFingerprint[]): string {
  const sorted = fingerprints.slice().sort((a, b) => a.path.localeCompare(b.path));
  return hashStoreFingerprints(sorted);
}

export async function loadRetrievalCorpusCache(options: {
  key: string;
  includeDeprecated?: boolean;
  projectRoot?: string;
}): Promise<
  | {
      cacheHit: true;
      cachePath: string;
      caches: RetrievalCorpusCaches;
      generated_at: string;
      units_count: number;
    }
  | {
      cacheHit: false;
      cachePath: string;
    }
> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePath = retrievalCachePath(projectRoot, options.key, includeDeprecated);
  const raw = await readJson(cachePath);
  const parsed = parseRetrievalCacheFile(raw, { key: options.key, includeDeprecated });
  if (!parsed) {
    return { cacheHit: false, cachePath };
  }

  const haystackCache = fromRecordString(parsed.haystack_by_id);
  const tokenDf = fromRecordNumber(parsed.token_df);
  const relatedGraph = fromRecordStringArray(parsed.related_graph);
  const costCharsById = fromRecordNumber(parsed.cost_chars_by_id);
  const docLenById = fromRecordNumber(parsed.doc_len_by_id);
  const tokenPostings = fromRecordStringArray(parsed.token_postings);
  const componentPostings = fromRecordStringArray(parsed.component_postings);
  const coreTypeIds = fromRecordStringArray(parsed.core_type_ids);
  if (
    !haystackCache ||
    !tokenDf ||
    !relatedGraph ||
    !costCharsById ||
    !docLenById ||
    !tokenPostings ||
    !componentPostings ||
    !coreTypeIds
  ) {
    return { cacheHit: false, cachePath };
  }
  const index: RetrievalCorpusIndex = {
    token_postings: tokenPostings,
    component_postings: componentPostings,
    core_type_ids: coreTypeIds,
    broad_applies_ids: parsed.broad_applies_ids.slice().sort((a, b) => a.localeCompare(b))
  };

  return {
    cacheHit: true,
    cachePath,
    caches: {
      haystackCache,
      token_df: tokenDf,
      related_graph: relatedGraph,
      cost_chars_by_id: costCharsById,
      doc_len_by_id: docLenById,
      index
    },
    generated_at: parsed.generated_at,
    units_count: parsed.units_count
  };
}

export async function getOrCreateRetrievalCorpusCache(options: {
  units: ParsedContextUnit[];
  key: string;
  includeDeprecated?: boolean;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<{
  cacheHit: boolean;
  cachePath: string;
  caches: RetrievalCorpusCaches;
  units_count: number;
}> {
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  const loaded = await loadRetrievalCorpusCache({
    key: options.key,
    includeDeprecated,
    ...(options.projectRoot ? { projectRoot: options.projectRoot } : {})
  });
  if (loaded.cacheHit) {
    return {
      cacheHit: true,
      cachePath: loaded.cachePath,
      caches: loaded.caches,
      units_count: loaded.units_count
    };
  }

  const computed = precomputeRetrievalCorpusCaches(options.units, { includeDeprecated });
  const unitsCount = computed.cost_chars_by_id.size;
  const filePayload = buildRetrievalCacheFile(options.key, includeDeprecated, computed, unitsCount);
  if (cachePolicy === 'read-write') {
    try {
      await writeJson(loaded.cachePath, filePayload);
    } catch {
      // Non-fatal: callers still get computed caches.
    }
  }
  return {
    cacheHit: false,
    cachePath: loaded.cachePath,
    caches: computed,
    units_count: unitsCount
  };
}

export async function warmRetrievalCorpusCache(options: {
  units: ParsedContextUnit[];
  fingerprints: FileFingerprint[];
  includeDeprecated?: boolean;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<{
  key: string;
  cachePath: string;
  units_count: number;
  include_deprecated: boolean;
}> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error('Cache policy is read-only; refusing to write retrieval corpus cache.');
  }
  const key = resolveContextCacheKey(options.fingerprints);
  const cachePath = retrievalCachePath(projectRoot, key, includeDeprecated);
  const computed = precomputeRetrievalCorpusCaches(options.units, { includeDeprecated });
  const unitsCount = computed.cost_chars_by_id.size;
  const payload = buildRetrievalCacheFile(key, includeDeprecated, computed, unitsCount);
  await writeJson(cachePath, payload);
  return {
    key,
    cachePath,
    units_count: unitsCount,
    include_deprecated: includeDeprecated
  };
}

export async function loadSemsearchEmbeddingCache(options: {
  key: string;
  dims: number;
  includeDeprecated?: boolean;
  projectRoot?: string;
}): Promise<
  | {
      cacheHit: true;
      cachePath: string;
      cache: SemanticEmbeddingCache;
      generated_at: string;
      units_count: number;
    }
  | {
      cacheHit: false;
      cachePath: string;
    }
> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePath = semsearchCachePath(projectRoot, options.key, options.dims, includeDeprecated);
  const raw = await readJson(cachePath);
  const parsed = parseSemsearchCacheFile(raw, {
    key: options.key,
    dims: options.dims,
    includeDeprecated
  });
  if (!parsed) {
    return { cacheHit: false, cachePath };
  }

  const vectors = new Map<string, Float32Array>();
  for (const id of Object.keys(parsed.vectors_by_id).sort((a, b) => a.localeCompare(b))) {
    const encoded = parsed.vectors_by_id[id];
    if (encoded === undefined) return { cacheHit: false, cachePath };
    const decoded = decodeVectorFromBase64(encoded, parsed.dims);
    if (!decoded) return { cacheHit: false, cachePath };
    vectors.set(id, decoded);
  }

  return {
    cacheHit: true,
    cachePath,
    cache: { dims: parsed.dims, vectors },
    generated_at: parsed.generated_at,
    units_count: parsed.units_count
  };
}

export async function warmSemsearchEmbeddingCache(options: {
  units: ParsedContextUnit[];
  fingerprints: FileFingerprint[];
  dims: number;
  includeDeprecated?: boolean;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<{
  key: string;
  cachePath: string;
  dims: number;
  units_count: number;
  include_deprecated: boolean;
}> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error('Cache policy is read-only; refusing to write semsearch embedding cache.');
  }
  const key = resolveContextCacheKey(options.fingerprints);
  const cachePath = semsearchCachePath(projectRoot, key, options.dims, includeDeprecated);
  const eligibleUnits = includeDeprecated
    ? options.units
    : options.units.filter((unit) => unit.validity.state !== 'deprecated');
  const embeddings = precomputeSemanticEmbeddings(eligibleUnits, options.dims);
  const payload = buildSemsearchCacheFile(
    key,
    includeDeprecated,
    options.dims,
    embeddings,
    eligibleUnits.length
  );
  await writeJson(cachePath, payload);
  return {
    key,
    cachePath,
    dims: options.dims,
    units_count: eligibleUnits.length,
    include_deprecated: includeDeprecated
  };
}

export async function getRetrievalCorpusCacheStatus(options: {
  key: string;
  includeDeprecated?: boolean;
  projectRoot?: string;
}): Promise<RetrievalCorpusCacheStatus> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePath = retrievalCachePath(projectRoot, options.key, includeDeprecated);
  const raw = await readJson(cachePath);
  const parsed = parseRetrievalCacheFile(raw, { key: options.key, includeDeprecated });
  if (!parsed) {
    return {
      cache_path: toPosixPath(path.relative(projectRoot, cachePath)),
      exists: false,
      key: options.key,
      include_deprecated: includeDeprecated
    };
  }
  return {
    cache_path: toPosixPath(path.relative(projectRoot, cachePath)),
    exists: true,
    key: options.key,
    include_deprecated: includeDeprecated,
    version: parsed.version,
    generated_at: parsed.generated_at,
    units_count: parsed.units_count
  };
}

export async function getSemsearchEmbeddingCacheStatus(options: {
  key: string;
  dims: number;
  includeDeprecated?: boolean;
  projectRoot?: string;
}): Promise<SemsearchEmbeddingCacheStatus> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePath = semsearchCachePath(projectRoot, options.key, options.dims, includeDeprecated);
  const raw = await readJson(cachePath);
  const parsed = parseSemsearchCacheFile(raw, {
    key: options.key,
    dims: options.dims,
    includeDeprecated
  });
  if (!parsed) {
    return {
      cache_path: toPosixPath(path.relative(projectRoot, cachePath)),
      exists: false,
      key: options.key,
      dims: options.dims,
      include_deprecated: includeDeprecated
    };
  }
  return {
    cache_path: toPosixPath(path.relative(projectRoot, cachePath)),
    exists: true,
    key: options.key,
    dims: options.dims,
    include_deprecated: includeDeprecated,
    version: parsed.version,
    generated_at: parsed.generated_at,
    units_count: parsed.units_count
  };
}

export async function clearContextCachesForKey(options: {
  key: string;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<string[]> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error('Cache policy is read-only; refusing to remove context cache artifacts.');
  }
  const root = cacheRootDir(projectRoot);
  return withFileLock(
    root,
    async () => {
      let entries: Dirent[] = [];
      try {
        entries = await fs.readdir(root, { withFileTypes: true });
      } catch {
        return [];
      }
      const removed: string[] = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (!entry.name.endsWith(`.${options.key}.json`)) continue;
        const fullPath = path.join(root, entry.name);
        await fs.rm(fullPath, { force: true });
        removed.push(toPosixPath(path.relative(projectRoot, fullPath)));
      }
      return removed.sort((a, b) => a.localeCompare(b));
    },
    { lockPath: cacheRootLockPath(projectRoot) }
  );
}

function extractCacheKeyFromArtifactName(fileName: string): string | undefined {
  if (!fileName.toLowerCase().endsWith('.json')) return undefined;
  const parts = fileName.split('.');
  if (parts.length < 3) return undefined;
  const key = parts.at(-2);
  if (!key || key.trim().length === 0) return undefined;
  return key.trim();
}

export async function gcContextCaches(options: {
  key: string;
  keepDays?: number;
  projectRoot?: string;
  nowMs?: number;
  cachePolicy?: CachePolicy;
}): Promise<ContextCacheGcResult> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error(
      'Cache policy is read-only; refusing to garbage-collect context cache artifacts.'
    );
  }
  const root = cacheRootDir(projectRoot);
  const keepDays = options.keepDays ?? 14;
  if (!Number.isFinite(keepDays) || keepDays < 0) {
    throw new Error(
      `Invalid --keep-days ${String(options.keepDays)}; expected non-negative number`
    );
  }
  const nowMs = options.nowMs ?? Date.now();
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
        const artifactKey = extractCacheKeyFromArtifactName(entry.name);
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
