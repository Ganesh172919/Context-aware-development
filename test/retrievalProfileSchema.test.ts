/**
 * Tests for retrieval profile schema parsing and validation.
 */
import { describe, expect, it } from 'vitest';
import {
  RetrievalProfilesDocumentSchema,
  findRetrievalProfile,
  profileWeightsToRetrievalWeights
} from '../src/context-engine/retrievalProfileSchema.js';

describe('retrievalProfileSchema', () => {
  it('parses valid profile documents and resolves profiles by name', () => {
    const doc = RetrievalProfilesDocumentSchema.parse({
      version: 1,
      profiles: [
        {
          name: 'Default',
          package: {
            layer: 3,
            budget_chars: 4000,
            max_units: 20,
            strategy: 'hybrid-v2',
            hybrid_v2: {
              lexical_rarity_boost: 1.8,
              related_proximity_boost: 1.2
            },
            weights: { task_token: 11 }
          },
          semsearch: { limit: 10, dims: 512 }
        },
        {
          name: 'Adaptive',
          package: {
            strategy: 'adaptive-v1',
            layer: 4
          }
        },
        {
          name: 'AdaptiveV2',
          package: {
            strategy: 'adaptive-v2',
            layer: 4,
            acceptance_weight: 120
          }
        }
      ]
    });

    const found = findRetrievalProfile(doc, 'default');
    expect(found?.name).toBe('Default');
    expect(found?.package?.strategy).toBe('hybrid-v2');
    expect(found?.package?.hybrid_v2?.lexical_rarity_boost).toBe(1.8);
    expect(profileWeightsToRetrievalWeights(found!)).toEqual({ task_token: 11 });

    const adaptive = findRetrievalProfile(doc, 'adaptive');
    expect(adaptive?.package?.strategy).toBe('adaptive-v1');
    const adaptiveV2 = findRetrievalProfile(doc, 'adaptivev2');
    expect(adaptiveV2?.package?.strategy).toBe('adaptive-v2');
    expect(adaptiveV2?.package?.acceptance_weight).toBe(120);
  });

  it('rejects duplicate profile names case-insensitively', () => {
    const parsed = RetrievalProfilesDocumentSchema.safeParse({
      version: 1,
      profiles: [
        { name: 'default', package: { layer: 3 } },
        { name: 'Default', semsearch: { dims: 512 } }
      ]
    });

    expect(parsed.success).toBe(false);
  });
});
