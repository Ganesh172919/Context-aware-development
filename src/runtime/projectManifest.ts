/**
 * Project manifest (workspace layout marker).
 *
 * This manifest allows ContextOS to run correctly from subdirectories by
 * defining a stable "project root" and store locations relative to it.
 *
 * File: `.cad/project.json`
 *
 * Resolution is implemented in `src/runtime/projectLayout.ts`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';

export const DEFAULT_PROJECT_MANIFEST_RELATIVE_PATH = '.cad/project.json';

export const ProjectManifestSchemaV1 = z
  .object({
    schema_version: z.literal(1),
    stores: z
      .object({
        context: z.string().min(1),
        iterations: z.string().min(1),
        registries: z.string().min(1)
      })
      .strict()
  })
  .strict();

export type ProjectManifestV1 = z.infer<typeof ProjectManifestSchemaV1>;

export function defaultProjectManifest(): ProjectManifestV1 {
  return {
    schema_version: 1,
    stores: {
      context: 'Context',
      iterations: 'Iterations',
      registries: 'agent-cognition-research/registries'
    }
  };
}

export function resolveProjectManifestPath(projectRoot: string): string {
  return path.resolve(projectRoot, ...DEFAULT_PROJECT_MANIFEST_RELATIVE_PATH.split('/'));
}

export async function readProjectManifest(options: {
  projectRoot: string;
}): Promise<ProjectManifestV1 | undefined> {
  const manifestPath = resolveProjectManifestPath(options.projectRoot);
  let raw: string;
  try {
    raw = await fs.readFile(manifestPath, 'utf8');
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'ENOENT'
    ) {
      return undefined;
    }
    throw error;
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Invalid JSON in ${path.relative(process.cwd(), manifestPath)}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const parsed = ProjectManifestSchemaV1.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `Invalid project manifest ${path.relative(process.cwd(), manifestPath)}: ${parsed.error.message}`
    );
  }
  return parsed.data;
}

export async function writeProjectManifest(
  projectRoot: string,
  manifest: ProjectManifestV1
): Promise<void> {
  const manifestPath = resolveProjectManifestPath(projectRoot);
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  await atomicWriteFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

export async function writeProjectManifestIfMissing(options: {
  projectRoot: string;
  manifest?: ProjectManifestV1;
}): Promise<{ created: boolean; manifestPath: string }> {
  const manifestPath = resolveProjectManifestPath(options.projectRoot);
  try {
    await fs.access(manifestPath);
    return { created: false, manifestPath };
  } catch {
    await writeProjectManifest(options.projectRoot, options.manifest ?? defaultProjectManifest());
    return { created: true, manifestPath };
  }
}

