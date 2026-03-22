import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const CostProviderSchema = z.enum(['openai', 'anthropic', 'gemini', 'ollama', 'mock']);
const CostModelPreferenceSchema = z.enum(['balanced', 'quality', 'cost']);

export const CostProfileSchema = z
  .object({
    description: z.string().min(1),
    provider: CostProviderSchema.optional(),
    model_preference: CostModelPreferenceSchema.default('balanced'),
    budget_tokens: z.number().int().positive().optional(),
    budget_usd: z.number().positive().optional(),
    max_context_units: z.number().int().positive().optional(),
    warn_threshold_ratio: z.number().min(0.5).max(1).default(0.85),
    hard_stop: z.boolean().default(false)
  })
  .strict();

export type CostProfile = z.infer<typeof CostProfileSchema>;

export const CostPolicyFileSchema = z
  .object({
    schema_version: z.literal(1),
    updated_at: z.string().min(1),
    default_profile: z.string().min(1).default('balanced'),
    profiles: z.record(z.string(), CostProfileSchema).default({})
  })
  .strict();

export type CostPolicyFile = z.infer<typeof CostPolicyFileSchema>;

export type ResolvedCostPolicy = CostPolicyFile & {
  profiles: Record<string, CostProfile>;
};

export type ResolvedCostProfile = {
  name: string;
  profile: CostProfile;
  is_default: boolean;
};

function builtInProfiles(): Record<string, CostProfile> {
  return {
    safe: CostProfileSchema.parse({
      description: 'Stops early when the estimated run exceeds a conservative budget.',
      model_preference: 'balanced',
      budget_tokens: 6_000,
      budget_usd: 0.05,
      max_context_units: 8,
      warn_threshold_ratio: 0.75,
      hard_stop: true
    }),
    balanced: CostProfileSchema.parse({
      description: 'Default solo-developer profile for routine local agent work.',
      model_preference: 'balanced',
      budget_tokens: 12_000,
      budget_usd: 0.12,
      max_context_units: 12,
      warn_threshold_ratio: 0.85,
      hard_stop: false
    }),
    lean: CostProfileSchema.parse({
      description: 'Routes toward cheaper execution and tighter context limits.',
      model_preference: 'cost',
      budget_tokens: 8_000,
      budget_usd: 0.06,
      max_context_units: 8,
      warn_threshold_ratio: 0.8,
      hard_stop: true
    })
  };
}

export function costPolicyPath(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'cost-policy.json');
}

export async function readCostPolicy(projectRoot: string): Promise<ResolvedCostPolicy> {
  const defaults = builtInProfiles();
  try {
    const raw = await fs.readFile(costPolicyPath(projectRoot), 'utf8');
    const parsed = CostPolicyFileSchema.parse(JSON.parse(raw) as unknown);
    return {
      ...parsed,
      profiles: {
        ...defaults,
        ...parsed.profiles
      }
    };
  } catch {
    return {
      schema_version: 1,
      updated_at: new Date().toISOString(),
      default_profile: 'balanced',
      profiles: defaults
    };
  }
}

export async function listCostProfiles(projectRoot: string): Promise<ResolvedCostProfile[]> {
  const policy = await readCostPolicy(projectRoot);
  return Object.entries(policy.profiles)
    .map(([name, profile]) => ({
      name,
      profile,
      is_default: name === policy.default_profile
    }))
    .sort(
      (left, right) =>
        Number(right.is_default) - Number(left.is_default) || left.name.localeCompare(right.name)
    );
}

export async function resolveCostProfile(
  projectRoot: string,
  profileName?: string
): Promise<ResolvedCostProfile | null> {
  const policy = await readCostPolicy(projectRoot);
  const name = profileName?.trim() || policy.default_profile;
  const profile = policy.profiles[name];
  if (!profile) return null;
  return {
    name,
    profile,
    is_default: name === policy.default_profile
  };
}
