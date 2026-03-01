import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';

export const RunnerConfigSchema = z
  .object({
    schema_version: z.literal(1),
    cloud_url: z.string().min(1),
    project_id: z.string().uuid(),
    runner_id: z.string().uuid(),
    runner_token: z.string().min(16),
    runner_name: z.string().min(2).max(120),
    created_at: z.string().min(1),
    mode: z.enum(['worktree', 'inplace']).default('worktree'),
    apply_patch_to_root: z.boolean().default(false),
    poll_interval_ms: z.number().int().min(500).max(120_000).default(4000),
    heartbeat_interval_ms: z.number().int().min(1000).max(300_000).default(15_000),
    max_concurrent: z.number().int().min(1).max(4).default(1)
  })
  .strict();

export type RunnerConfig = z.infer<typeof RunnerConfigSchema>;

export function runnerConfigPath(projectRoot: string): string {
  return path.resolve(projectRoot, '.cad/runner.json');
}

export async function readRunnerConfig(options: {
  projectRoot: string;
}): Promise<RunnerConfig | null> {
  const filePath = runnerConfigPath(options.projectRoot);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const json = JSON.parse(raw) as unknown;
    const parsed = RunnerConfigSchema.safeParse(json);
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export async function writeRunnerConfig(options: {
  projectRoot: string;
  config: RunnerConfig;
}): Promise<void> {
  const filePath = runnerConfigPath(options.projectRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await atomicWriteFile(filePath, `${JSON.stringify(options.config, null, 2)}\n`, {
    encoding: 'utf8'
  });
}
