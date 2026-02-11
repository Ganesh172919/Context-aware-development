/**
 * Tests for retrieval evaluation schemas.
 */
import { describe, expect, it } from 'vitest';
import { RetrievalEvalSuiteSchema } from '../src/context-engine/evalSchema.js';

describe('RetrievalEvalSuiteSchema', () => {
  it('requires each case to have task or semsearch_query', () => {
    const result = RetrievalEvalSuiteSchema.safeParse({
      version: 1,
      metadata: { name: 'invalid-suite' },
      cases: [
        {
          id: 'CASE-001',
          expected_ids: ['CTX-001'],
          goal_ids: []
        }
      ]
    });

    expect(result.success).toBe(false);
  });

  it('rejects duplicate case ids', () => {
    const result = RetrievalEvalSuiteSchema.safeParse({
      version: 1,
      metadata: { name: 'duplicate-id-suite' },
      cases: [
        {
          id: 'CASE-001',
          task: 'alpha',
          expected_ids: ['CTX-001'],
          goal_ids: []
        },
        {
          id: 'CASE-001',
          task: 'beta',
          expected_ids: ['CTX-002'],
          goal_ids: []
        }
      ]
    });

    expect(result.success).toBe(false);
  });

  it('accepts optional case metadata and rejects duplicate tags', () => {
    const ok = RetrievalEvalSuiteSchema.safeParse({
      version: 1,
      metadata: { name: 'metadata-suite' },
      cases: [
        {
          id: 'CASE-010',
          task: 'alpha',
          expected_ids: ['CTX-001'],
          goal_ids: [],
          tags: ['core', 'retrieval'],
          family: 'positive',
          difficulty: 'medium'
        }
      ]
    });
    expect(ok.success).toBe(true);

    const bad = RetrievalEvalSuiteSchema.safeParse({
      version: 1,
      metadata: { name: 'bad-metadata-suite' },
      cases: [
        {
          id: 'CASE-011',
          task: 'alpha',
          expected_ids: ['CTX-001'],
          goal_ids: [],
          tags: ['core', 'Core']
        }
      ]
    });
    expect(bad.success).toBe(false);
  });
});
