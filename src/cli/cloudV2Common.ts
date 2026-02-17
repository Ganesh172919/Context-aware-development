import { createCloudClient, type CloudClient } from '../cloud/cloudClient.js';
import process from 'node:process';
import { readCloudConfig, resolveCloudSetting } from '../runtime/cloudConfig.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';

export type ResolvedCloudClient = {
  client: CloudClient;
  projectId: string | null;
};

export async function resolveCloudClient(options?: {
  requireProjectId?: boolean;
}): Promise<ResolvedCloudClient> {
  const layout = await resolveProjectLayout();
  const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
  const resolved = resolveCloudSetting({ config: cfg, env: process.env });
  if (!resolved.cloudUrl || !resolved.apiKey) {
    throw new Error('Missing Cloud config. Run `cad cloud login` first.');
  }
  if (options?.requireProjectId && !resolved.projectId) {
    throw new Error('Missing Cloud project id. Run `cad cloud link --project <id>`.');
  }

  return {
    client: createCloudClient({ baseUrl: resolved.cloudUrl, apiKey: resolved.apiKey }),
    projectId: resolved.projectId ?? null
  };
}

export function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
