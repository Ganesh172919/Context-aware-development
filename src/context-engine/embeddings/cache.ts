import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { atomicWriteFile } from '../../shared/atomicWrite.js';
import { withFileLock } from '../../shared/fileLock.js';
import { resolveCachePolicy, type CachePolicy } from '../../runtime/cachePolicy.js';

const EMBEDDINGS_CACHE_ROOT = '.cad/cache/embeddings';
const EMBEDDING_CACHE_VERSION = 'embedding-cache.v1';

type EmbeddingCacheFile = {
  version: typeof EMBEDDING_CACHE_VERSION;
  fingerprint: string;
  provider: string;
  model: string;
  dims: number;
  generated_at: string;
  units_count: number;
  vectors_by_id: Record<string, string>;
};

function toPosixPath(p: string): string {
  return p.replaceAll('\\', '/');
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function sanitizePathSegment(input: string): string {
  const trimmed = input.trim();
  const safe = trimmed.replaceAll(/[^a-zA-Z0-9._-]+/g, '_');
  return safe.length > 0 ? safe.slice(0, 120) : 'unknown';
}

function cachePath(options: {
  projectRoot: string;
  fingerprint: string;
  provider: string;
  model: string;
}): string {
  return path.join(
    path.resolve(options.projectRoot, EMBEDDINGS_CACHE_ROOT),
    sanitizePathSegment(options.fingerprint),
    sanitizePathSegment(options.provider),
    `${sanitizePathSegment(options.model)}.json`
  );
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

function parseEmbeddingCacheFile(
  raw: unknown,
  expected: {
    fingerprint: string;
    provider: string;
    model: string;
  }
): EmbeddingCacheFile | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;
  if (obj.version !== EMBEDDING_CACHE_VERSION) return undefined;
  if (obj.fingerprint !== expected.fingerprint) return undefined;
  if (obj.provider !== expected.provider) return undefined;
  if (obj.model !== expected.model) return undefined;
  if (typeof obj.generated_at !== 'string') return undefined;
  if (typeof obj.dims !== 'number' || !Number.isFinite(obj.dims) || obj.dims <= 0) return undefined;
  if (
    typeof obj.units_count !== 'number' ||
    !Number.isFinite(obj.units_count) ||
    obj.units_count < 0
  )
    return undefined;
  const vectors = asRecord(obj.vectors_by_id);
  if (!vectors) return undefined;
  for (const value of Object.values(vectors)) {
    if (typeof value !== 'string') return undefined;
  }
  return {
    version: EMBEDDING_CACHE_VERSION,
    fingerprint: expected.fingerprint,
    provider: expected.provider,
    model: expected.model,
    dims: obj.dims,
    generated_at: obj.generated_at,
    units_count: obj.units_count,
    vectors_by_id: vectors as Record<string, string>
  };
}

async function readJson(filePath: string): Promise<unknown> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function resolveProjectRoot(projectRoot?: string): string {
  return path.resolve(projectRoot ?? process.cwd());
}

export async function loadEmbeddingCache(options: {
  fingerprint: string;
  provider: string;
  model: string;
  projectRoot?: string;
}): Promise<
  | {
      cacheHit: true;
      cachePath: string;
      dims: number;
      vectors: Map<string, Float32Array>;
      generated_at: string;
      units_count: number;
    }
  | {
      cacheHit: false;
      cachePath: string;
    }
> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const filePath = cachePath({
    projectRoot,
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model
  });
  const raw = await readJson(filePath);
  const parsed = parseEmbeddingCacheFile(raw, {
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model
  });
  if (!parsed) return { cacheHit: false, cachePath: filePath };

  const vectors = new Map<string, Float32Array>();
  for (const id of Object.keys(parsed.vectors_by_id).sort((a, b) => a.localeCompare(b))) {
    const encoded = parsed.vectors_by_id[id];
    if (encoded === undefined) return { cacheHit: false, cachePath: filePath };
    const decoded = decodeVectorFromBase64(encoded, parsed.dims);
    if (!decoded) return { cacheHit: false, cachePath: filePath };
    vectors.set(id, decoded);
  }

  return {
    cacheHit: true,
    cachePath: filePath,
    dims: parsed.dims,
    vectors,
    generated_at: parsed.generated_at,
    units_count: parsed.units_count
  };
}

export async function warmEmbeddingCache(options: {
  fingerprint: string;
  provider: string;
  model: string;
  vectors: Map<string, Float32Array>;
  projectRoot?: string;
  cachePolicy?: CachePolicy;
}): Promise<{
  fingerprint: string;
  provider: string;
  model: string;
  dims: number;
  units_count: number;
  cachePath: string;
}> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const cachePolicy = resolveCachePolicy(options.cachePolicy);
  if (cachePolicy === 'read-only') {
    throw new Error('Cache policy is read-only; refusing to write embedding cache.');
  }

  const dims = (() => {
    const first = options.vectors.values().next().value as Float32Array | undefined;
    if (!first) throw new Error('No vectors provided.');
    return first.length;
  })();

  for (const [id, vector] of options.vectors.entries()) {
    if (vector.length !== dims) {
      throw new Error(`Embedding dims mismatch for ${id}: expected ${dims} got ${vector.length}`);
    }
  }

  const filePath = cachePath({
    projectRoot,
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model
  });

  const vectorsById: Record<string, string> = {};
  for (const id of [...options.vectors.keys()].sort((a, b) => a.localeCompare(b))) {
    const vector = options.vectors.get(id);
    if (!vector) continue;
    vectorsById[id] = encodeVectorToBase64(vector);
  }

  const payload: EmbeddingCacheFile = {
    version: EMBEDDING_CACHE_VERSION,
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model,
    dims,
    generated_at: new Date().toISOString(),
    units_count: options.vectors.size,
    vectors_by_id: vectorsById
  };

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

  return {
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model,
    dims,
    units_count: options.vectors.size,
    cachePath: filePath
  };
}

export async function getEmbeddingCacheStatus(options: {
  fingerprint: string;
  provider: string;
  model: string;
  projectRoot?: string;
}): Promise<{
  cache_path: string;
  exists: boolean;
  fingerprint: string;
  provider: string;
  model: string;
  dims?: number;
  generated_at?: string;
  units_count?: number;
}> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  const filePath = cachePath({
    projectRoot,
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model
  });
  const raw = await readJson(filePath);
  const parsed = parseEmbeddingCacheFile(raw, {
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model
  });
  if (!parsed) {
    return {
      cache_path: toPosixPath(path.relative(projectRoot, filePath)),
      exists: false,
      fingerprint: options.fingerprint,
      provider: options.provider,
      model: options.model
    };
  }
  return {
    cache_path: toPosixPath(path.relative(projectRoot, filePath)),
    exists: true,
    fingerprint: options.fingerprint,
    provider: options.provider,
    model: options.model,
    dims: parsed.dims,
    generated_at: parsed.generated_at,
    units_count: parsed.units_count
  };
}
