import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { verifyArtifactSignature } from './artifactSignature.js';

const InstalledPluginSchema = z
  .object({
    plugin_id: z.string().uuid(),
    version: z.string().min(1).max(32),
    entrypoint: z.string().min(1).max(200),
    artifact_sha256: z.string().min(64).max(64),
    artifact_signature: z.string().min(1).max(8192).optional(),
    artifact_signing_public_key: z.string().min(1).max(8192).optional(),
    artifact_signing_algorithm: z.string().min(1).max(32).optional(),
    installed_at: z.string().min(1)
  })
  .strict();

const PluginInstallStateSchema = z
  .object({
    schema_version: z.literal(1),
    plugins: z.array(InstalledPluginSchema)
  })
  .strict();

export type InstalledPlugin = z.infer<typeof InstalledPluginSchema>;
export type PluginInstallState = z.infer<typeof PluginInstallStateSchema>;

export type PluginArtifactSignature = {
  signature: string;
  publicKey: string;
  algorithm: string;
};

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function installStatePath(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'plugins', 'installed.json');
}

function normalizeRelPath(raw: string): string {
  const value = raw.trim();
  if (value.length === 0) return '';
  if (value.includes('\0')) return '';
  if (/^[a-zA-Z]:/.test(value)) return '';
  if (path.isAbsolute(value)) return '';

  const posix = value.replace(/\\/g, '/');
  const normalized = path.posix.normalize(posix);
  if (normalized === '.' || normalized.startsWith('./')) return normalized.slice(2);
  if (normalized === '..' || normalized.startsWith('../')) return '';
  if (normalized.includes('/../')) return '';
  if (normalized.startsWith('/')) return '';
  return normalized;
}

export async function readPluginInstallState(options: {
  projectRoot: string;
}): Promise<PluginInstallState> {
  const filePath = installStatePath(options.projectRoot);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const json = JSON.parse(raw) as unknown;
    const parsed = PluginInstallStateSchema.safeParse(json);
    if (!parsed.success) return { schema_version: 1, plugins: [] };
    return parsed.data;
  } catch {
    return { schema_version: 1, plugins: [] };
  }
}

export async function writePluginInstallState(options: {
  projectRoot: string;
  state: PluginInstallState;
}): Promise<void> {
  const filePath = installStatePath(options.projectRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const ordered: PluginInstallState = {
    schema_version: 1,
    plugins: options.state.plugins
      .slice()
      .sort((a, b) => a.plugin_id.localeCompare(b.plugin_id) || a.version.localeCompare(b.version))
  };
  await atomicWriteFile(filePath, `${JSON.stringify(ordered, null, 2)}\n`, { encoding: 'utf8' });
}

export async function installMarketplacePlugin(options: {
  projectRoot: string;
  pluginId: string;
  version: string;
  entrypoint: string;
  artifactBytes: Buffer;
  expectedSha256?: string | null;
  artifactSignature?: PluginArtifactSignature | null;
  requireSignature?: boolean;
  trustedSigningPublicKey?: string | null;
}): Promise<{ entryAbsPath: string; sha256: string }> {
  const pluginId = options.pluginId.trim();
  const version = options.version.trim();
  const entrypoint = normalizeRelPath(options.entrypoint);
  if (!pluginId) throw new Error('pluginId is required');
  if (!version) throw new Error('version is required');
  if (!entrypoint) throw new Error('entrypoint is required');

  const sha = sha256Hex(options.artifactBytes);
  if (options.expectedSha256 && options.expectedSha256.trim().length > 0) {
    const expected = options.expectedSha256.trim().toLowerCase();
    if (sha !== expected) {
      throw new Error(`Artifact sha256 mismatch (expected=${expected} got=${sha})`);
    }
  }

  const requireSignature = options.requireSignature ?? false;
  const signature = options.artifactSignature ?? null;
  if (requireSignature) {
    if (!signature?.signature || !signature.publicKey) {
      throw new Error('Signed plugin artifact required but signature headers are missing');
    }
  }

  if (signature && signature.signature.trim().length > 0 && signature.publicKey.trim().length > 0) {
    const trusted = options.trustedSigningPublicKey?.trim() ?? '';
    if (trusted.length > 0 && signature.publicKey.trim() !== trusted) {
      throw new Error('Plugin artifact signing public key does not match trusted public key');
    }

    const verified = verifyArtifactSignature({
      artifactBytes: options.artifactBytes,
      algorithm: signature.algorithm,
      signatureBase64: signature.signature,
      publicKeyBase64: signature.publicKey
    });
    if (!verified.valid) {
      throw new Error(verified.error ?? 'Plugin artifact signature verification failed');
    }
  }

  const pluginDir = path.join(options.projectRoot, '.cad', 'plugins', pluginId, version);
  await fs.mkdir(pluginDir, { recursive: true });
  const entryAbsPath = path.join(pluginDir, entrypoint);
  await atomicWriteFile(entryAbsPath, options.artifactBytes);

  const state = await readPluginInstallState({ projectRoot: options.projectRoot });
  const nextPlugins = state.plugins.filter((p) => p.plugin_id !== pluginId);
  nextPlugins.push({
    plugin_id: pluginId,
    version,
    entrypoint,
    artifact_sha256: sha,
    ...(signature && signature.signature.trim() && signature.publicKey.trim()
      ? {
          artifact_signature: signature.signature.trim(),
          artifact_signing_public_key: signature.publicKey.trim(),
          artifact_signing_algorithm: signature.algorithm?.trim() || 'ed25519'
        }
      : {}),
    installed_at: new Date().toISOString()
  });
  await writePluginInstallState({
    projectRoot: options.projectRoot,
    state: { schema_version: 1, plugins: nextPlugins }
  });

  return { entryAbsPath, sha256: sha };
}

export async function resolveInstalledPluginEntry(options: {
  projectRoot: string;
  pluginId: string;
}): Promise<{ entryAbsPath: string; version: string } | null> {
  const pluginId = options.pluginId.trim();
  if (!pluginId) return null;
  const state = await readPluginInstallState({ projectRoot: options.projectRoot });
  const record = state.plugins.find((p) => p.plugin_id === pluginId) ?? null;
  if (!record) return null;
  const entryAbsPath = path.join(
    options.projectRoot,
    '.cad',
    'plugins',
    record.plugin_id,
    record.version,
    record.entrypoint
  );
  return { entryAbsPath, version: record.version };
}

export async function uninstallMarketplacePlugin(options: {
  projectRoot: string;
  pluginId: string;
}): Promise<{ removed: boolean }> {
  const pluginId = options.pluginId.trim();
  if (!pluginId) return { removed: false };
  const state = await readPluginInstallState({ projectRoot: options.projectRoot });
  const record = state.plugins.find((p) => p.plugin_id === pluginId) ?? null;
  if (!record) return { removed: false };

  const pluginDir = path.join(options.projectRoot, '.cad', 'plugins', record.plugin_id);
  await fs.rm(pluginDir, { recursive: true, force: true }).catch(() => undefined);

  const nextPlugins = state.plugins.filter((p) => p.plugin_id !== pluginId);
  await writePluginInstallState({
    projectRoot: options.projectRoot,
    state: { schema_version: 1, plugins: nextPlugins }
  });
  return { removed: true };
}
