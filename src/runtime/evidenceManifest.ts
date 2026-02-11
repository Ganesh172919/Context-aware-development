/**
 * Evidence manifest schema + validation helpers.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { z } from 'zod';

const EvidenceArtifactSchema = z.object({
  path: z.string().min(1),
  generated_at: z.string().optional(),
  modified_at: z.string().optional(),
  size_bytes: z.number().int().nonnegative().optional()
});

const EvidenceCommandSchema = z.object({
  id: z.string().min(1),
  command: z.string().min(1),
  args: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])),
  artifacts: z.array(z.string())
});

export const EvidenceManifestSchema = z.object({
  version: z.literal('evidence-manifest.v1'),
  generated_at: z.string(),
  git: z.object({
    head: z.string().min(1),
    dirty: z.boolean()
  }),
  environment: z.object({
    node: z.string().min(1),
    platform: z.string().min(1),
    release: z.string().min(1),
    arch: z.string().min(1)
  }),
  commands: z.array(EvidenceCommandSchema),
  artifacts: z.array(EvidenceArtifactSchema)
});

export type EvidenceManifest = z.infer<typeof EvidenceManifestSchema>;

export async function validateEvidenceManifest(
  input: unknown,
  options?: { projectRoot?: string; requireExistingArtifacts?: boolean }
): Promise<{ ok: boolean; errors: string[]; manifest?: EvidenceManifest }> {
  const parsed = EvidenceManifestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: [parsed.error.message] };
  }

  const manifest = parsed.data;
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const artifact of manifest.artifacts) {
    const normalized = artifact.path.replaceAll('\\', '/');
    if (seen.has(normalized)) {
      errors.push(`Duplicate artifact path: ${normalized}`);
      continue;
    }
    seen.add(normalized);
  }

  const commandIds = new Set<string>();
  for (const command of manifest.commands) {
    if (commandIds.has(command.id)) {
      errors.push(`Duplicate command id: ${command.id}`);
      continue;
    }
    commandIds.add(command.id);

    for (const artifactPath of command.artifacts) {
      const normalized = artifactPath.replaceAll('\\', '/');
      if (!seen.has(normalized)) {
        errors.push(`Command ${command.id} references undeclared artifact: ${normalized}`);
      }
    }
  }

  if (options?.requireExistingArtifacts !== false) {
    const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
    for (const artifact of manifest.artifacts) {
      const absolute = path.resolve(projectRoot, artifact.path);
      try {
        await fs.access(absolute);
      } catch {
        errors.push(`Missing artifact file: ${artifact.path}`);
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, errors: [], manifest };
}
