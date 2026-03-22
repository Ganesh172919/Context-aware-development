import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  costPolicyPath,
  listCostProfiles,
  readCostPolicy,
  resolveCostProfile
} from '../src/runtime/costPolicy.js';

describe('cost policy', () => {
  it('returns built-in profiles when no custom policy exists', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-cost-policy-'));
    try {
      const policy = await readCostPolicy(tempDir);
      expect(policy.default_profile).toBe('balanced');
      expect(policy.profiles.safe?.hard_stop).toBe(true);
      expect(policy.profiles.lean?.model_preference).toBe('cost');

      const profiles = await listCostProfiles(tempDir);
      expect(profiles.map((profile) => profile.name)).toEqual(
        expect.arrayContaining(['safe', 'balanced', 'lean'])
      );

      const resolved = await resolveCostProfile(tempDir, 'lean');
      expect(resolved?.name).toBe('lean');
      expect(resolved?.profile.budget_tokens).toBe(8_000);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('merges custom file-backed profiles with built-ins', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-cost-policy-custom-'));
    try {
      const filePath = costPolicyPath(tempDir);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(
        filePath,
        `${JSON.stringify(
          {
            schema_version: 1,
            updated_at: '2026-03-21T12:00:00.000Z',
            default_profile: 'launch',
            profiles: {
              launch: {
                description: 'Custom launch profile',
                provider: 'openai',
                model_preference: 'quality',
                budget_tokens: 16_000,
                budget_usd: 0.22,
                max_context_units: 14,
                warn_threshold_ratio: 0.9,
                hard_stop: false
              }
            }
          },
          null,
          2
        )}\n`,
        'utf8'
      );

      const policy = await readCostPolicy(tempDir);
      expect(policy.default_profile).toBe('launch');
      expect(policy.profiles.launch?.provider).toBe('openai');
      expect(policy.profiles.balanced).toBeDefined();

      const resolvedDefault = await resolveCostProfile(tempDir);
      expect(resolvedDefault?.name).toBe('launch');
      expect(resolvedDefault?.profile.model_preference).toBe('quality');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
