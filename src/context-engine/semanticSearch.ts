/**
 * Deterministic “semantic-ish” search using feature hashing.
 *
 * This module intentionally avoids external dependencies and network calls.
 * It approximates embedding-based similarity by:
 * - tokenizing text,
 * - hashing tokens into a fixed-size vector (`dims`) using FNV-1a,
 * - applying signed counts (a simple form of signed hashing),
 * - L2-normalizing vectors,
 * - computing similarity via dot product.
 *
 * Properties:
 * - deterministic (same inputs -> same results),
 * - collision-prone by design (especially for small `dims`),
 * - fast and local-first.
 *
 * References:
 * - CLI surface: `cad ctx semsearch` (see `src/cli/contextCommands.ts`)
 * - Edge cases: `docs/EDGE_CASES.md` (collisions, short queries, dims tradeoffs)
 */
import type { ParsedContextUnit } from './io.js';

export type SemanticSearchResult = {
  unit: ParsedContextUnit;
  score: number;
  summary: string;
  diagnostics?: {
    query_token_count: number;
    dims: number;
    raw_score: number;
    rank: number;
  };
};

export type SemanticEmbeddingCache = {
  dims: number;
  vectors: Map<string, Float32Array>;
};

const KNOWN_ID_TOKEN_PREFIXES = new Set([
  'ctx',
  'goal',
  'dec',
  'inv',
  'comp',
  'iter',
  'sug',
  'fdb',
  'tsk',
  'pev'
]);

function collapseWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

function summarize(text: string, maxLen: number): string {
  const line = collapseWhitespace(text);
  if (line.length <= maxLen) return line;
  return `${line.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

function tokenize(text: string): string[] {
  const parseTokenVariants = (rawToken: string): string[] => {
    const token = rawToken.trim().toLowerCase();
    if (token.length < 3) return [];

    const variants = [token];
    const hasCompositeDelimiter = token.includes('-') || token.includes('_');
    if (!hasCompositeDelimiter || isKnownIdToken(token)) return variants;

    for (const part of token.split(/[-_]+/g)) {
      const normalizedPart = part.trim();
      if (normalizedPart.length < 3) continue;
      if (/^\d+$/.test(normalizedPart)) continue;
      variants.push(normalizedPart);
    }
    return variants;
  };

  return text
    .toLowerCase()
    .split(/[^a-z0-9_-]+/g)
    .flatMap((token) => parseTokenVariants(token));
}

function isKnownIdToken(token: string): boolean {
  const match = /^([a-z]+)-[a-z0-9]+(?:-\d+)?$/.exec(token);
  if (!match) return false;
  const prefix = match[1];
  if (!prefix) return false;
  return KNOWN_ID_TOKEN_PREFIXES.has(prefix);
}

export function countSemanticSearchTokens(text: string): number {
  return tokenize(text.trim()).length;
}

// FNV-1a 32-bit (deterministic, fast, dependency-free).
function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    // hash *= 16777619 (with uint32 overflow)
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function embedHashed(tokens: string[], dims: number): Float32Array {
  const v = new Float32Array(dims);
  for (const token of tokens) {
    const h = fnv1a32(token);
    const idx = h % dims;
    const sign = ((h >>> 8) & 1) === 0 ? 1 : -1;
    v[idx] = (v[idx] ?? 0) + sign;
  }

  let norm = 0;
  for (let i = 0; i < v.length; i++) {
    const val = v[i] ?? 0;
    norm += val * val;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return v;
  for (let i = 0; i < v.length; i++) {
    const val = v[i] ?? 0;
    v[i] = val / norm;
  }
  return v;
}

function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

function unitToText(unit: ParsedContextUnit): string {
  return [
    unit.id,
    unit.type,
    unit.scope.level,
    ...unit.scope.components,
    ...unit.scope.applies_to,
    unit.statement,
    unit.rationale,
    ...unit.tags,
    ...unit.related
  ].join('\n');
}

export function precomputeSemanticEmbeddings(
  units: ParsedContextUnit[],
  dims: number
): SemanticEmbeddingCache {
  if (!Number.isFinite(dims) || dims <= 0) {
    throw new Error(`Invalid dims ${dims}`);
  }
  const vectors = new Map<string, Float32Array>();
  for (const unit of units) {
    const tokens = tokenize(unitToText(unit));
    vectors.set(unit.id, embedHashed(tokens, dims));
  }
  return { dims, vectors };
}

export function semanticSearchContextUnits(
  units: ParsedContextUnit[],
  query: string,
  options?: {
    limit?: number;
    includeDeprecated?: boolean;
    dims?: number;
    diagnostics?: boolean;
    embeddingCache?: SemanticEmbeddingCache;
  }
): SemanticSearchResult[] {
  const q = query.trim();
  if (!q) return [];

  const limit = options?.limit ?? 10;
  if (!Number.isFinite(limit) || limit <= 0) throw new Error(`Invalid limit ${limit}`);

  const dims = options?.dims ?? 512;
  if (!Number.isFinite(dims) || dims <= 0) throw new Error(`Invalid dims ${dims}`);

  const includeDeprecated = options?.includeDeprecated ?? false;
  const diagnosticsEnabled = options?.diagnostics ?? false;
  const eligible = includeDeprecated
    ? units
    : units.filter((u) => u.validity.state !== 'deprecated');

  const qTokens = tokenize(q);
  const qVec = embedHashed(qTokens, dims);
  const embeddingCache = options?.embeddingCache;
  if (embeddingCache && embeddingCache.dims !== dims) {
    throw new Error(
      `Invalid embeddingCache dims ${embeddingCache.dims}; expected ${dims} for current query`
    );
  }

  const scored: SemanticSearchResult[] = eligible.map((unit) => {
    const vec =
      embeddingCache?.vectors.get(unit.id) ?? embedHashed(tokenize(unitToText(unit)), dims);
    const score = dot(qVec, vec);
    return { unit, score, summary: summarize(unit.statement, 140) };
  });

  scored.sort((a, b) => b.score - a.score || a.unit.id.localeCompare(b.unit.id));
  const limited = scored.slice(0, limit);
  if (!diagnosticsEnabled) return limited;
  return limited.map((item, index) => ({
    ...item,
    diagnostics: {
      query_token_count: qTokens.length,
      dims,
      raw_score: item.score,
      rank: index + 1
    }
  }));
}
