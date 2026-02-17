/**
 * ContextOS Cloud local configuration (per-repo, gitignored).
 *
 * Stored under `.cad/cloud.json` to keep "cloud link" state close to the repo.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';

export const CloudConfigSchema = z
  .object({
    schema_version: z.literal(1),
    cloud_url: z.string().min(1).optional(),
    api_key: z.string().min(1).optional(),
    project_id: z.string().min(1).optional()
  })
  .strict();

export type CloudConfig = z.infer<typeof CloudConfigSchema>;

export function cloudConfigPath(projectRoot: string): string {
  return path.resolve(projectRoot, '.cad/cloud.json');
}

export async function readCloudConfig(options: {
  projectRoot: string;
}): Promise<CloudConfig | null> {
  const filePath = cloudConfigPath(options.projectRoot);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const json = JSON.parse(raw) as unknown;
    const parsed = CloudConfigSchema.safeParse(json);
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export async function writeCloudConfig(options: {
  projectRoot: string;
  config: CloudConfig;
}): Promise<void> {
  const filePath = cloudConfigPath(options.projectRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await atomicWriteFile(filePath, `${JSON.stringify(options.config, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

export function mergeCloudConfig(
  current: CloudConfig | null,
  next: Partial<CloudConfig>
): CloudConfig {
  return {
    schema_version: 1,
    ...(current ?? {}),
    ...next
  };
}

export function resolveCloudSetting(options: {
  config: CloudConfig | null;
  env: NodeJS.ProcessEnv;
  overrides?: Partial<Pick<CloudConfig, 'cloud_url' | 'api_key' | 'project_id'>>;
}): { cloudUrl: string | null; apiKey: string | null; projectId: string | null } {
  const override = options.overrides ?? {};
  const cloudUrl =
    override.cloud_url ??
    options.env.CAD_CLOUD_URL?.trim() ??
    options.config?.cloud_url?.trim() ??
    null;
  const apiKey =
    override.api_key ??
    options.env.CAD_CLOUD_API_KEY?.trim() ??
    options.config?.api_key?.trim() ??
    null;
  const projectId =
    override.project_id ??
    options.env.CAD_CLOUD_PROJECT_ID?.trim() ??
    options.config?.project_id?.trim() ??
    null;

  return {
    cloudUrl: cloudUrl && cloudUrl.length > 0 ? cloudUrl : null,
    apiKey: apiKey && apiKey.length > 0 ? apiKey : null,
    projectId: projectId && projectId.length > 0 ? projectId : null
  };
}
