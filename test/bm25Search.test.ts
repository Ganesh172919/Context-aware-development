import { describe, expect, it } from 'vitest';
import { bm25Search } from '../src/context-engine/bm25Search.js';

describe('bm25Search', () => {
  it('drops high-df stopwords deterministically', () => {
    const haystackById = new Map<string, string>([
      ['DOC-001', 'alpha beta beta'],
      ['DOC-002', 'alpha gamma'],
      ['DOC-003', 'alpha delta delta']
    ]);
    const tokenDf = new Map<string, number>([
      ['alpha', 3],
      ['beta', 1],
      ['gamma', 1],
      ['delta', 1]
    ]);
    const tokenPostings = new Map<string, string[]>([
      ['alpha', ['DOC-001', 'DOC-002', 'DOC-003']],
      ['beta', ['DOC-001']],
      ['gamma', ['DOC-002']],
      ['delta', ['DOC-003']]
    ]);
    const docLenById = new Map<string, number>([
      ['DOC-001', 3],
      ['DOC-002', 2],
      ['DOC-003', 3]
    ]);

    const res = bm25Search(
      { haystackById, tokenDf, tokenPostings, docLenById },
      'alpha beta',
      { limit: 10, diagnostics: true }
    );

    expect(res.diagnostics?.dropped_stopwords).toEqual(['alpha']);
    expect(res.results.map((r) => r.id)).toEqual(['DOC-001']);
  });

  it('tie-breaks deterministically by id', () => {
    const haystackById = new Map<string, string>([
      ['DOC-001', 'beta beta'],
      ['DOC-002', 'beta beta']
    ]);
    const tokenDf = new Map<string, number>([['beta', 2]]);
    const tokenPostings = new Map<string, string[]>([['beta', ['DOC-001', 'DOC-002']]]);
    const docLenById = new Map<string, number>([
      ['DOC-001', 2],
      ['DOC-002', 2]
    ]);

    const res = bm25Search(
      { haystackById, tokenDf, tokenPostings, docLenById },
      'beta',
      { limit: 10 }
    );

    expect(res.results.map((r) => r.id)).toEqual(['DOC-001', 'DOC-002']);
  });
});

