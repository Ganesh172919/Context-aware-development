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
import type { ContextCompiledIndexUnit } from './indexRenderer.js';
import { tokenizeOrdered } from '../shared/tokenization.js';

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

export type SemanticIndexSearchResult = {
  id: string;
  score: number;
  summary: string;
  meta: { file: string; docIndex: number };
  diagnostics?: {
    query_token_count: number;
    dims: number;
    raw_score: number;
    rank: number;
  };
};

function collapseWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

function summarize(text: string, maxLen: number): string {
  const line = collapseWhitespace(text);
  if (line.length <= maxLen) return line;
  return `${line.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

export function countSemanticSearchTokens(text: string): number {
  return tokenizeOrdered(text.trim()).length;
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
    v[idx] = v[idx]! + sign;
  }

  let norm = 0;
  for (let i = 0; i < v.length; i++) {
    const val = v[i]!;
    norm += val * val;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return v;
  for (let i = 0; i < v.length; i++) {
    const val = v[i]!;
    v[i] = val / norm;
  }
  return v;
}

function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += a[i]! * b[i]!;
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
    const tokens = tokenizeOrdered(unitToText(unit));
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

  const qTokens = tokenizeOrdered(q);
  const qVec = embedHashed(qTokens, dims);
  const embeddingCache = options?.embeddingCache;
  if (embeddingCache && embeddingCache.dims !== dims) {
    throw new Error(
      `Invalid embeddingCache dims ${embeddingCache.dims}; expected ${dims} for current query`
    );
  }

  const best: Array<{ unit: ParsedContextUnit; score: number }> = [];
  const maxResults = Math.min(limit, eligible.length);

  const isBetter = (
    aScore: number,
    aId: string,
    bScore: number,
    bId: string
  ): boolean => {
    if (aScore > bScore) return true;
    if (aScore < bScore) return false;
    return aId.localeCompare(bId) < 0;
  };

  const insertSorted = (entry: { unit: ParsedContextUnit; score: number }): void => {
    let idx = 0;
    while (idx < best.length) {
      const current = best[idx];
      if (!current) break;
      if (isBetter(entry.score, entry.unit.id, current.score, current.unit.id)) break;
      idx += 1;
    }
    best.splice(idx, 0, entry);
    if (best.length > maxResults) best.pop();
  };

  for (const unit of eligible) {
    const vec =
      embeddingCache?.vectors.get(unit.id) ?? embedHashed(tokenizeOrdered(unitToText(unit)), dims);
    const score = dot(qVec, vec);

    if (best.length < maxResults) {
      insertSorted({ unit, score });
      continue;
    }

    const worst = best[best.length - 1];
    if (!worst) continue;
    if (isBetter(score, unit.id, worst.score, worst.unit.id)) {
      insertSorted({ unit, score });
    }
  }

  const results: SemanticSearchResult[] = best.map(({ unit, score }) => ({
    unit,
    score,
    summary: summarize(unit.statement, 140)
  }));
  if (!diagnosticsEnabled) return results;
  return results.map((item, index) => ({
    ...item,
    diagnostics: {
      query_token_count: qTokens.length,
      dims,
      raw_score: item.score,
      rank: index + 1
    }
  }));
}

function toParsedUnitFromIndex(entry: ContextCompiledIndexUnit): ParsedContextUnit {
  return {
    id: entry.id,
    type: entry.type,
    scope: {
      level: entry.scope.level as ParsedContextUnit['scope']['level'],
      components: [...entry.scope.components],
      applies_to: [...entry.scope.applies_to],
      temporal: entry.scope.temporal as ParsedContextUnit['scope']['temporal']
    },
    statement: entry.statement,
    rationale: entry.rationale,
    source: { origin: 'repository', references: [] },
    evidence: { kind: 'paraphrase', details: '' },
    validity: {
      state: entry.validity.state as ParsedContextUnit['validity']['state'],
      reviewed: entry.derived.reviewed,
      review_interval_days: entry.derived.review_interval_days
    },
    confidence: 'medium',
    tags: [...entry.tags],
    related: [...entry.related],
    last_reviewed: entry.derived.last_reviewed,
    __meta: {
      file: entry.meta.file,
      docIndex: entry.meta.docIndex
    }
  };
}

export function semanticSearchContextIndexUnits(
  indexUnits: ContextCompiledIndexUnit[],
  query: string,
  options?: {
    limit?: number;
    includeDeprecated?: boolean;
    dims?: number;
    diagnostics?: boolean;
    embeddingCache?: SemanticEmbeddingCache;
  }
): SemanticIndexSearchResult[] {
  const parsed = indexUnits.map((unit) => toParsedUnitFromIndex(unit));
  return semanticSearchContextUnits(parsed, query, options).map((result) => ({
    id: result.unit.id,
    score: result.score,
    summary: result.summary,
    meta: {
      file: result.unit.__meta.file,
      docIndex: result.unit.__meta.docIndex
    },
    ...(result.diagnostics ? { diagnostics: result.diagnostics } : {})
  }));
}
