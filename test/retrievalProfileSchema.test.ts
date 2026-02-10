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
            weights: { task_token: 11 }
          },
          semsearch: { limit: 10, dims: 512 }
        }
      ]
    });

    const found = findRetrievalProfile(doc, 'default');
    expect(found?.name).toBe('Default');
    expect(profileWeightsToRetrievalWeights(found!)).toEqual({ task_token: 11 });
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
