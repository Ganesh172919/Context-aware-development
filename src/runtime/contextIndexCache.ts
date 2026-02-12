/**
 * Persistent compiled-context index cache keyed by store fingerprints.
 *
 * This cache stores compact index entries that are sufficient for retrieval
 * planning and semsearch ranking without fully parsing all context unit files.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import type { ParsedContextUnit } from '../context-engine/io.js';
import {
  renderContextIndexJson,
  type ContextCompiledIndexUnit
} from '../context-engine/indexRenderer.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { resolveCachePolicy, type CachePolicy } from './cachePolicy.js';
import { resolveContextCacheKey } from './contextCache.js';
import type { FileFingerprint } from './storeCache.js';

const CONTEXT_CACHE_ROOT = '.cad/cache/context';

export const CONTEXT_INDEX_CACHE_VERSION = 'context-index.v1';

type ContextIndexCacheFile = {
  version: string;
  key: string;
  include_deprecated: boolean;
  generated_at: string;
  units_count: number;
  units: ContextCompiledIndexUnit[];
};

export type ContextIndexCacheStatus = {
  cache_path: string;
  exists: boolean;
  key: string;
  include_deprecated: boolean;
  version?: string;
  generated_at?: string;
  units_count?: number;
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

function contextIndexCachePath(
  projectRoot: string,
  key: string,
  includeDeprecated: boolean
): string {
  const scope = includeDeprecated ? 'all' : 'active';
  return path.join(
    cacheRootDir(projectRoot),
    `${CONTEXT_INDEX_CACHE_VERSION}.${scope}.${key}.json`
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isContextCompiledIndexUnit(value: unknown): value is ContextCompiledIndexUnit {
  const unit = asRecord(value);
  if (!unit) return false;
  if (typeof unit.id !== 'string' || typeof unit.type !== 'string') return false;
  if (typeof unit.statement !== 'string' || typeof unit.rationale !== 'string') return false;
  if (!isStringArray(unit.tags) || !isStringArray(unit.related)) return false;

  const scope = asRecord(unit.scope);
  if (!scope) return false;
  if (typeof scope.level !== 'string' || typeof scope.temporal !== 'string') return false;
  if (!isStringArray(scope.components) || !isStringArray(scope.applies_to)) return false;

  const validity = asRecord(unit.validity);
  if (!validity || typeof validity.state !== 'string') return false;

  const meta = asRecord(unit.meta);
  if (!meta || typeof meta.file !== 'string') return false;
  if (typeof meta.docIndex !== 'number' || !Number.isInteger(meta.docIndex) || meta.docIndex < 0)
    return false;

  const derived = asRecord(unit.derived);
  if (!derived) return false;
  if (
    typeof derived.cost_chars !== 'number' ||
    !Number.isFinite(derived.cost_chars) ||
    !isStringArray(derived.tokens) ||
    typeof derived.haystack_hash_sha256 !== 'string' ||
    typeof derived.reviewed !== 'string' ||
    typeof derived.last_reviewed !== 'string' ||
    typeof derived.review_interval_days !== 'number' ||
    !Number.isFinite(derived.review_interval_days)
  ) {
    return false;
  }
  return true;
}

function parseContextIndexCacheFile(
  raw: unknown,
  expected: { key: string; includeDeprecated: boolean }
): ContextIndexCacheFile | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;
  if (obj.version !== CONTEXT_INDEX_CACHE_VERSION) return undefined;
  if (obj.key !== expected.key) return undefined;
  if (obj.include_deprecated !== expected.includeDeprecated) return undefined;
  if (typeof obj.generated_at !== 'string') return undefined;
  if (typeof obj.units_count !== 'number' || !Number.isFinite(obj.units_count)) return undefined;
  if (!Array.isArray(obj.units) || !obj.units.every((unit) => isContextCompiledIndexUnit(unit))) {
    return undefined;
  }

  const units = obj.units.slice().sort((a, b) => {
    const aId = asRecord(a)?.id;
    const bId = asRecord(b)?.id;
    return String(aId).localeCompare(String(bId));
  });
  return {
    version: CONTEXT_INDEX_CACHE_VERSION,
    key: expected.key,
    include_deprecated: expected.includeDeprecated,
    generated_at: obj.generated_at,
    units_count: obj.units_count,
    units
  };
}

function buildContextIndexCacheFile(options: {
  key: string;
  includeDeprecated: boolean;
  units: ContextCompiledIndexUnit[];
}): ContextIndexCacheFile {
  return {
    version: CONTEXT_INDEX_CACHE_VERSION,
    key: options.key,
    include_deprecated: options.includeDeprecated,
    generated_at: new Date().toISOString(),
    units_count: options.units.length,
    units: options.units.slice().sort((a, b) => a.id.localeCompare(b.id))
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
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await atomicWriteFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8' });
}

function toCacheUnits(
  units: ParsedContextUnit[],
  options: { projectRoot: string; contextRoot?: string }
): ContextCompiledIndexUnit[] {
  const rendered = renderContextIndexJson(units, {
    rootDir: options.contextRoot ?? path.resolve(options.projectRoot, 'Context')
  });
  const unitById = new Map(units.map((unit) => [unit.id, unit]));

  return rendered.units.map((entry) => {
    const source = unitById.get(entry.id);
    if (!source) return entry;
    return {
      ...entry,
      meta: {
        file: toPosixPath(path.relative(options.projectRoot, source.__meta.file)),
        docIndex: source.__meta.docIndex
      }
    };
  });
}

export async function loadContextIndexCache(options: {
  key: string;
  includeDeprecated?: boolean;
  projectRoot?: string;
}): Promise<
  | {
      cacheHit: true;
      cachePath: string;
      units: ContextCompiledIndexUnit[];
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
  const cachePath = contextIndexCachePath(projectRoot, options.key, includeDeprecated);
  const raw = await readJson(cachePath);
  const parsed = parseContextIndexCacheFile(raw, {
    key: options.key,
    includeDeprecated
  });
  if (!parsed) {
    return { cacheHit: false, cachePath };
  }
  return {
    cacheHit: true,
    cachePath,
    units: parsed.units,
    generated_at: parsed.generated_at,
    units_count: parsed.units_count
  };
}

export async function warmContextIndexCache(options: {
  units: ParsedContextUnit[];
  fingerprints: FileFingerprint[];
  includeDeprecated?: boolean;
  projectRoot?: string;
  contextRoot?: string;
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
    throw new Error('Cache policy is read-only; refusing to write context index cache.');
  }
  const key = resolveContextCacheKey(options.fingerprints);
  const cachePath = contextIndexCachePath(projectRoot, key, includeDeprecated);
  const eligibleUnits = includeDeprecated
    ? options.units
    : options.units.filter((unit) => unit.validity.state !== 'deprecated');
  const cacheUnits = toCacheUnits(eligibleUnits, {
    projectRoot,
    ...(options.contextRoot ? { contextRoot: options.contextRoot } : {})
  });
  const payload = buildContextIndexCacheFile({
    key,
    includeDeprecated,
    units: cacheUnits
  });
  await writeJson(cachePath, payload);
  return {
    key,
    cachePath,
    units_count: payload.units_count,
    include_deprecated: includeDeprecated
  };
}

export async function getContextIndexCacheStatus(options: {
  key: string;
  includeDeprecated?: boolean;
  projectRoot?: string;
}): Promise<ContextIndexCacheStatus> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const includeDeprecated = options.includeDeprecated ?? false;
  const cachePath = contextIndexCachePath(projectRoot, options.key, includeDeprecated);
  const raw = await readJson(cachePath);
  const parsed = parseContextIndexCacheFile(raw, {
    key: options.key,
    includeDeprecated
  });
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
