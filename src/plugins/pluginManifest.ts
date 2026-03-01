/**
 * Plugin manifest (canonical schema).
 *
 * @deprecated Prefer importing from `@contextos/plugins` directly.
 */

import fs from 'node:fs/promises';
import {
  PluginAuthorSchema,
  PluginManifestSchema,
  type PluginAuthor as CanonicalPluginAuthor,
  type PluginManifest as CanonicalPluginManifest
} from '@contextos/plugins';

export const pluginAuthorSchema = PluginAuthorSchema;
export const pluginManifestSchema = PluginManifestSchema;

export type PluginAuthor = CanonicalPluginAuthor;
export type PluginManifest = CanonicalPluginManifest;

export function parsePluginManifest(input: unknown): PluginManifest {
  const parsed = pluginManifestSchema.safeParse(input);
  if (parsed.success) return parsed.data;

  const issues = parsed.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid plugin manifest: ${issues}`);
}

export async function loadPluginManifest(filePath: string): Promise<PluginManifest> {
  const raw = await fs.readFile(filePath, 'utf8');
  const json = JSON.parse(raw) as unknown;
  return parsePluginManifest(json);
}
