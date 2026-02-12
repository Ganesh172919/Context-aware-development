/**
 * Deterministic ranked lexical search (BM25).
 *
 * This module is dependency-free and local-first. It operates on a precomputed
 * corpus:
 * - token document frequency (df)
 * - token postings (doc ids containing token)
 * - optional doc lengths
 *
 * References:
 * - CLI: `cad ctx search --mode bm25` (see `src/cli/contextCommands.ts`)
 * - Tokenization: `src/shared/tokenization.ts`
 */
import { tokenizeOrdered } from '../shared/tokenization.js';

export type Bm25SearchOptions = {
  limit: number;
  stopword_df_ratio?: number;
  k1?: number;
  b?: number;
  diagnostics?: boolean;
};

export type Bm25SearchCorpus = {
  haystackById: ReadonlyMap<string, string>;
  tokenDf: ReadonlyMap<string, number>;
  tokenPostings: ReadonlyMap<string, string[]>;
  docLenById?: ReadonlyMap<string, number>;
};

export type Bm25SearchResult = {
  id: string;
  score: number;
  diagnostics?: {
    doc_len: number;
    term_contributions: Record<string, number>;
  };
};

export type Bm25SearchDiagnostics = {
  query_terms: string[];
  kept_terms: string[];
  dropped_stopwords: string[];
  candidate_count: number;
  corpus_docs: number;
  avg_doc_len: number;
  term_stats: Array<{ term: string; df: number; df_ratio: number; idf: number }>;
};

export type Bm25SearchResponse = {
  results: Bm25SearchResult[];
  diagnostics?: Bm25SearchDiagnostics;
};

function uniqPreserveOrder(tokens: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

function clampStopwordRatio(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 || raw >= 1) return fallback;
  return raw;
}

function idf(n: number, df: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  const safeDf = Math.max(0, Math.min(n, df));
  return Math.log(1 + (n - safeDf + 0.5) / (safeDf + 0.5));
}

function avgDocLenFromMap(
  haystackById: ReadonlyMap<string, string>,
  docLenById: ReadonlyMap<string, number>
): number {
  if (haystackById.size === 0) return 0;
  let sum = 0;
  let count = 0;
  for (const id of haystackById.keys()) {
    const len = docLenById.get(id);
    if (typeof len !== 'number' || !Number.isFinite(len) || len < 0) continue;
    sum += len;
    count += 1;
  }
  if (count === 0) return 0;
  return sum / count;
}

export function bm25Search(
  corpus: Bm25SearchCorpus,
  query: string,
  options: Bm25SearchOptions
): Bm25SearchResponse {
  const limit =
    Number.isFinite(options.limit) && options.limit > 0 ? Math.floor(options.limit) : 10;
  const stopwordDfRatio = clampStopwordRatio(options.stopword_df_ratio, 0.5);
  const k1 =
    typeof options.k1 === 'number' && Number.isFinite(options.k1) && options.k1 > 0
      ? options.k1
      : 1.2;
  const b =
    typeof options.b === 'number' && Number.isFinite(options.b) && options.b >= 0 && options.b <= 1
      ? options.b
      : 0.75;

  const queryTerms = uniqPreserveOrder(tokenizeOrdered(query ?? ''));
  const n = corpus.haystackById.size;
  const termStats = queryTerms.map((term) => {
    const df = corpus.tokenDf.get(term) ?? 0;
    const ratio = n > 0 ? df / n : 0;
    return { term, df, df_ratio: ratio, idf: idf(n, df) };
  });

  const droppedStopwords: string[] = [];
  let keptTerms = queryTerms.slice();
  if (queryTerms.length > 1) {
    keptTerms = [];
    for (const entry of termStats) {
      if (entry.df_ratio > stopwordDfRatio) {
        droppedStopwords.push(entry.term);
        continue;
      }
      keptTerms.push(entry.term);
    }
    if (keptTerms.length === 0) {
      keptTerms = queryTerms.slice();
      droppedStopwords.length = 0;
    }
  }

  const keptSet = new Set(keptTerms);
  const idfByTerm = new Map<string, number>(termStats.map((t) => [t.term, t.idf]));

  const candidateIds = new Set<string>();
  for (const term of keptTerms) {
    const postings = corpus.tokenPostings.get(term) ?? [];
    for (const id of postings) candidateIds.add(id);
  }

  const avgDocLen =
    corpus.docLenById && corpus.docLenById.size > 0
      ? avgDocLenFromMap(corpus.haystackById, corpus.docLenById)
      : 0;
  const avgLen = avgDocLen > 0 ? avgDocLen : 1;

  const results: Bm25SearchResult[] = [];
  for (const id of candidateIds) {
    const haystack = corpus.haystackById.get(id);
    if (!haystack) continue;

    const tokens = tokenizeOrdered(haystack);
    const cachedLen = corpus.docLenById?.get(id);
    const docLen =
      typeof cachedLen === 'number' && Number.isFinite(cachedLen) && cachedLen >= 0
        ? cachedLen
        : tokens.length;
    const tfByTerm = new Map<string, number>();
    for (const token of tokens) {
      if (!keptSet.has(token)) continue;
      tfByTerm.set(token, (tfByTerm.get(token) ?? 0) + 1);
    }

    let score = 0;
    const contributions: Array<[string, number]> = [];
    for (const term of keptTerms) {
      const tf = tfByTerm.get(term) ?? 0;
      if (tf <= 0) continue;
      const termIdf = idfByTerm.get(term) ?? idf(n, corpus.tokenDf.get(term) ?? 0);
      const denom = tf + k1 * (1 - b + b * (docLen / avgLen));
      const termScore = denom === 0 ? 0 : (termIdf * (tf * (k1 + 1))) / denom;
      score += termScore;
      if (options.diagnostics) contributions.push([term, termScore]);
    }

    results.push({
      id,
      score,
      ...(options.diagnostics
        ? {
            diagnostics: {
              doc_len: docLen,
              term_contributions: Object.fromEntries(contributions)
            }
          }
        : {})
    });
  }

  results.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const sliced = results.slice(0, Math.max(0, limit));

  return {
    results: sliced,
    ...(options.diagnostics
      ? {
          diagnostics: {
            query_terms: queryTerms,
            kept_terms: keptTerms,
            dropped_stopwords: droppedStopwords,
            candidate_count: candidateIds.size,
            corpus_docs: n,
            avg_doc_len: avgLen,
            term_stats: termStats
          }
        }
      : {})
  };
}
