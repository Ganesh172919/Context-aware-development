import { z } from 'zod';

export const PLUGIN_CAPABILITIES = [
  'file_read',
  'file_write',
  'network_http',
  'network_ws',
  'command_execute',
  'env_read',
  'storage_local',
  'storage_cloud'
] as const;

export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];

const SEMVER_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function normalizeManifestInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = { ...obj };

  const cad = out.cad;
  if (cad && typeof cad === 'object' && !Array.isArray(cad)) {
    const cadObj = cad as Record<string, unknown>;
    if (out.minContextOSVersion === undefined && typeof cadObj.minVersion === 'string') {
      out.minContextOSVersion = cadObj.minVersion;
    }
    if (out.capabilities === undefined && Array.isArray(cadObj.capabilities)) {
      out.capabilities = cadObj.capabilities;
    }
  }

  if (typeof out.author === 'string') {
    out.author = { name: out.author };
  }

  if (Array.isArray(out.permissions)) {
    out.permissions = { scopes: out.permissions };
  }

  return out;
}

export const PluginAuthorSchema = z
  .object({
    name: z.string().min(1).max(200),
    email: z.string().email().optional(),
    url: z.string().url().optional()
  })
  .strict();

export type PluginAuthor = z.infer<typeof PluginAuthorSchema>;

export const PluginPermissionsSchema = z
  .object({
    filePatterns: z.array(z.string().max(200)).max(50).default([]),
    networkHosts: z.array(z.string().max(200)).max(20).default([]),
    commands: z.array(z.string().max(200)).max(20).default([]),
    envVars: z.array(z.string().max(100)).max(20).default([]),
    scopes: z.array(z.string().min(1).max(200)).max(100).default([])
  })
  .default(() => ({ filePatterns: [], networkHosts: [], commands: [], envVars: [], scopes: [] }));

export type PluginPermissions = z.infer<typeof PluginPermissionsSchema>;

export const PluginManifestSchema = z.preprocess(
  normalizeManifestInput,
  z.object({
    name: z
      .string()
      .min(2)
      .max(80)
      .regex(
        /^[a-z0-9][a-z0-9\-_.]*$/,
        'Must be lowercase alphanumeric with hyphens, dots, underscores'
      ),
    version: z.string().max(64).regex(SEMVER_REGEX, 'Must be semver (e.g., 1.0.0 or 1.0.0-beta.1)'),
    displayName: z.string().min(1).max(200).optional(),
    description: z.string().min(10).max(4000),
    author: PluginAuthorSchema,
    license: z.string().max(50).default('MIT'),
    entrypoint: z
      .string()
      .min(1)
      .max(200)
      .regex(/\.(js|ts|mjs|cjs)$/, 'Must be a JS/TS file'),
    capabilities: z.array(z.enum(PLUGIN_CAPABILITIES)).default([]),
    permissions: PluginPermissionsSchema,
    config: z.record(z.string(), z.unknown()).default({}),
    keywords: z.array(z.string().max(50)).max(32).default([]),
    homepage: z.string().max(500).optional(),
    repository: z.string().max(500).optional(),
    minContextOSVersion: z.string().max(20).optional()
  })
);

export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  manifest?: PluginManifest;
}

const MAX_ARTIFACT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_MANIFEST_SIZE_BYTES = 64 * 1024; // 64 KB

export function validatePluginManifest(
  rawManifest: unknown,
  options?: { maxArtifactBytes?: number }
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsed: unknown = rawManifest;
  if (typeof rawManifest === 'string') {
    if (rawManifest.length > MAX_MANIFEST_SIZE_BYTES) {
      return {
        valid: false,
        errors: [`Manifest exceeds ${MAX_MANIFEST_SIZE_BYTES} bytes`],
        warnings: []
      };
    }
    try {
      parsed = JSON.parse(rawManifest);
    } catch {
      return {
        valid: false,
        errors: ['Invalid JSON in manifest'],
        warnings: []
      };
    }
  }

  const result = PluginManifestSchema.safeParse(parsed);
  if (!result.success) {
    return {
      valid: false,
      errors: result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      warnings: []
    };
  }

  const manifest = result.data;

  if (
    manifest.capabilities.includes('network_http') &&
    manifest.permissions.networkHosts.length === 0
  ) {
    warnings.push('Plugin declares network_http capability but no networkHosts in permissions');
  }
  if (
    manifest.capabilities.includes('command_execute') &&
    manifest.permissions.commands.length === 0
  ) {
    warnings.push('Plugin declares command_execute capability but no commands in permissions');
  }
  if (
    manifest.capabilities.includes('file_write') &&
    manifest.permissions.filePatterns.length === 0
  ) {
    warnings.push('Plugin declares file_write capability but no filePatterns in permissions');
  }

  const maxBytes = options?.maxArtifactBytes ?? MAX_ARTIFACT_SIZE_BYTES;
  if (maxBytes > 0) {
    // Actual artifact size is checked at upload time.
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    manifest
  };
}

export function checkCapabilityPolicy(
  requestedCapabilities: PluginCapability[],
  allowedCapabilities: PluginCapability[]
): { allowed: boolean; denied: PluginCapability[] } {
  if (allowedCapabilities.length === 0) {
    return { allowed: true, denied: [] };
  }

  const denied = requestedCapabilities.filter((cap) => !allowedCapabilities.includes(cap));
  return { allowed: denied.length === 0, denied };
}
