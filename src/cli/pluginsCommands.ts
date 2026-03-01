import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';
import { validatePluginManifest } from '@contextos/plugins';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { runLocalPlugin } from '../plugins/localPluginRunner.js';
import {
  installMarketplacePlugin,
  readPluginInstallState,
  resolveInstalledPluginEntry,
  uninstallMarketplacePlugin
} from '../plugins/marketplaceInstaller.js';

function parseManifestJson(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid --manifest JSON: ${message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('--manifest must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function parseJsonObjectFlag(
  raw: string | undefined,
  flagName: string
): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid ${flagName} JSON: ${message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${flagName} must be a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

async function readArtifactBase64(options: {
  projectRoot: string;
  artifactPath: string;
  maxBytes: number;
}): Promise<{ base64: string; absPath: string; sizeBytes: number }> {
  const absPath = path.isAbsolute(options.artifactPath)
    ? options.artifactPath
    : path.resolve(options.projectRoot, options.artifactPath);
  const bytes = await fs.readFile(absPath);
  if (bytes.byteLength <= 0) throw new Error('Plugin artifact is empty');
  if (bytes.byteLength > options.maxBytes) {
    throw new Error(`Plugin artifact too large (max_bytes=${options.maxBytes})`);
  }
  return { base64: bytes.toString('base64'), absPath, sizeBytes: bytes.byteLength };
}

export function createPluginsCommands(): Command {
  const cmd = new Command('plugins').description('Plugin registry + local install/runtime');

  cmd
    .command('list')
    .description('List available plugins')
    .option('--visibility <scope>', 'private|public|all', 'all')
    .option('--limit <n>', 'Maximum rows', (value) => Number(value), 100)
    .option('--json', 'Output as JSON')
    .action(async (options: { visibility?: string; limit: number; json?: boolean }) => {
      const { client } = await resolveCloudClient();
      const visibility = (options.visibility ?? 'all').trim();
      if (!['private', 'public', 'all'].includes(visibility)) {
        throw new Error('Invalid --visibility, expected private|public|all');
      }
      const plugins = await client.listPlugins({
        visibility: visibility as 'private' | 'public' | 'all',
        limit: options.limit
      });
      if (options.json) {
        writeJson({ plugins });
        return;
      }
      for (const plugin of plugins) {
        process.stdout.write(
          `${plugin.id}\t${plugin.visibility}\t${plugin.name}@${plugin.version}\t${plugin.status}\t${plugin.artifact_path ? 'artifact' : 'no_artifact'}\n`
        );
      }
    });

  cmd
    .command('publish')
    .description('Publish a plugin revision')
    .requiredOption('--name <name>', 'Plugin name')
    .requiredOption('--version <semver>', 'Plugin version')
    .option('--visibility <scope>', 'private|public', 'private')
    .option('--description <text>', 'Human-readable description')
    .option('--manifest <json>', 'Manifest JSON object')
    .option(
      '--artifact <path>',
      'Artifact file path to upload (single JS file for v1 distribution)'
    )
    .option(
      '--entrypoint <path>',
      'Entrypoint path inside installed plugin dir (default: artifact basename)'
    )
    .option('--capabilities <json>', 'Declared capability JSON object')
    .option('--api-version <version>', 'Cloud API version: v2|v3', 'v3')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        name: string;
        version: string;
        visibility?: string;
        description?: string;
        manifest?: string;
        artifact?: string;
        entrypoint?: string;
        capabilities?: string;
        apiVersion?: string;
        json?: boolean;
      }) => {
        const visibility = (options.visibility ?? 'private').trim();
        if (!['private', 'public'].includes(visibility)) {
          throw new Error('Invalid --visibility, expected private|public');
        }
        const rawManifest = parseManifestJson(options.manifest);
        let manifest: Record<string, unknown> | undefined = rawManifest;
        if (rawManifest) {
          const validation = validatePluginManifest(rawManifest, { maxArtifactBytes: 2_000_000 });
          if (!validation.valid) {
            throw new Error(`Invalid plugin manifest: ${validation.errors.join('; ')}`);
          }
          for (const warning of validation.warnings) {
            process.stderr.write(`manifest warning: ${warning}\n`);
          }
          manifest = validation.manifest as unknown as Record<string, unknown>;
        }
        const apiVersion = (options.apiVersion ?? 'v3').trim().toLowerCase();
        if (!['v2', 'v3'].includes(apiVersion)) {
          throw new Error('Invalid --api-version, expected v2|v3');
        }

        const layout = await resolveProjectLayout();
        const { client } = await resolveCloudClient();
        const description = options.description?.trim();
        const capabilities = parseJsonObjectFlag(options.capabilities, '--capabilities');

        let artifactBase64: string | undefined;
        let entrypoint: string | undefined;
        if (options.artifact) {
          const artifact = await readArtifactBase64({
            projectRoot: layout.projectRoot,
            artifactPath: options.artifact.trim(),
            maxBytes: 2_000_000
          });
          artifactBase64 = artifact.base64;
          entrypoint = options.entrypoint?.trim() || path.basename(artifact.absPath);
        } else if (options.entrypoint) {
          entrypoint = options.entrypoint.trim();
        }

        const plugin = await client.publishPlugin({
          name: options.name.trim(),
          version: options.version.trim(),
          visibility: visibility as 'private' | 'public',
          ...(description ? { description } : {}),
          ...(manifest ? { manifest } : {}),
          ...(artifactBase64 ? { artifactBase64 } : {}),
          ...(entrypoint ? { entrypoint } : {}),
          ...(capabilities ? { capabilities } : {}),
          apiVersion: apiVersion as 'v2' | 'v3'
        });
        if (options.json) {
          writeJson({ plugin });
          return;
        }
        process.stdout.write(
          `Published ${plugin.name}@${plugin.version} (${plugin.visibility}) id=${plugin.id}\n`
        );
      }
    );

  cmd
    .command('install')
    .description(
      'Download + install a plugin artifact locally (optionally records install in Cloud)'
    )
    .requiredOption('--id <pluginId>', 'Plugin id')
    .option('--project <id>', 'Project id (defaults to linked project)')
    .option('--no-cloud', 'Do not record install into the linked Cloud project')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; project?: string; cloud?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const { client, projectId } = await resolveCloudClient({ requireProjectId: false });
      const pluginId = options.id.trim();

      const artifact = await client.downloadPluginArtifact(pluginId);
      if (!artifact.version) {
        throw new Error('Plugin artifact did not provide version metadata.');
      }
      if (!artifact.entrypoint) {
        throw new Error('Plugin artifact did not provide entrypoint metadata.');
      }
      if (
        artifact.artifact_size_bytes !== null &&
        artifact.bytes.byteLength !== artifact.artifact_size_bytes
      ) {
        throw new Error(
          `Plugin artifact size mismatch (expected=${artifact.artifact_size_bytes} got=${artifact.bytes.byteLength}).`
        );
      }

      try {
        const plugins = await client.listPlugins({ visibility: 'all', limit: 200 });
        const plugin = plugins.find((p) => p.id === pluginId) ?? null;
        const manifest = plugin?.manifest;
        const hasManifest =
          manifest &&
          typeof manifest === 'object' &&
          !Array.isArray(manifest) &&
          Object.keys(manifest).length > 0;
        if (hasManifest) {
          const validation = validatePluginManifest(manifest);
          if (!validation.valid) {
            process.stderr.write(
              `Warning: Cloud plugin manifest failed validation; continuing install: ${validation.errors.join('; ')}\n`
            );
          }
          for (const warning of validation.warnings) {
            process.stderr.write(`manifest warning: ${warning}\n`);
          }
        }
      } catch {
        // Do not block local installs on metadata fetch/validation failures.
      }

      const installed = await installMarketplacePlugin({
        projectRoot: layout.projectRoot,
        pluginId,
        version: artifact.version,
        entrypoint: artifact.entrypoint,
        artifactBytes: artifact.bytes,
        expectedSha256: artifact.artifact_sha256,
        artifactSignature:
          artifact.artifact_signature && artifact.artifact_signing_public_key
            ? {
                signature: artifact.artifact_signature,
                publicKey: artifact.artifact_signing_public_key,
                algorithm: artifact.artifact_signing_algorithm ?? 'ed25519'
              }
            : null,
        requireSignature: process.env.CAD_PLUGIN_REQUIRE_SIGNATURE === '1',
        trustedSigningPublicKey: process.env.CAD_PLUGIN_TRUSTED_SIGNING_PUBKEY ?? null
      });

      let cloudInstall: {
        ok: boolean;
        install_id: number;
        installed_at: string;
        project_id: string;
      } | null = null;
      const cloudEnabled = options.cloud ?? true;
      if (cloudEnabled) {
        const resolvedProject = options.project?.trim() || projectId;
        if (resolvedProject) {
          const result = await client.installPlugin({ pluginId, projectId: resolvedProject });
          cloudInstall = { ...result, project_id: resolvedProject };
        }
      }

      const payload = {
        ok: true,
        plugin_id: pluginId,
        version: artifact.version,
        entrypoint: artifact.entrypoint,
        artifact_sha256: installed.sha256,
        entry_abs_path: installed.entryAbsPath,
        ...(cloudInstall ? { cloud_install: cloudInstall } : {})
      };

      if (options.json) {
        writeJson(payload);
        return;
      }

      process.stdout.write(`Installed plugin ${pluginId} (${artifact.version})\n`);
      process.stdout.write(`entry: ${path.relative(layout.projectRoot, installed.entryAbsPath)}\n`);
      if (!cloudEnabled) return;
      if (!cloudInstall) {
        process.stdout.write('cloud: skipped (no linked project)\n');
      } else {
        process.stdout.write(
          `cloud: install_id=${cloudInstall.install_id} project_id=${cloudInstall.project_id}\n`
        );
      }
    });

  cmd
    .command('uninstall')
    .description('Remove a locally installed marketplace plugin')
    .requiredOption('--id <pluginId>', 'Plugin id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const result = await uninstallMarketplacePlugin({
        projectRoot: layout.projectRoot,
        pluginId: options.id.trim()
      });

      if (options.json) {
        writeJson({ ok: true, ...result });
        return;
      }

      process.stdout.write(
        `${result.removed ? 'Removed' : 'Not installed'}\t${options.id.trim()}\n`
      );
      if (!result.removed) process.exitCode = 1;
    });

  cmd
    .command('info')
    .description('Show local install status for a plugin')
    .requiredOption('--id <pluginId>', 'Plugin id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const state = await readPluginInstallState({ projectRoot: layout.projectRoot });
      const record = state.plugins.find((p) => p.plugin_id === options.id.trim()) ?? null;

      if (options.json) {
        writeJson({ ok: true, installed: record });
        if (!record) process.exitCode = 1;
        return;
      }

      if (!record) {
        process.stdout.write(`Not installed\t${options.id.trim()}\n`);
        process.exitCode = 1;
        return;
      }

      const entryAbsPath = path.join(
        layout.projectRoot,
        '.cad',
        'plugins',
        record.plugin_id,
        record.version,
        record.entrypoint
      );
      process.stdout.write(`plugin_id: ${record.plugin_id}\n`);
      process.stdout.write(`version: ${record.version}\n`);
      process.stdout.write(`entrypoint: ${record.entrypoint}\n`);
      process.stdout.write(`artifact_sha256: ${record.artifact_sha256}\n`);
      process.stdout.write(`entry_abs_path: ${entryAbsPath}\n`);
    });

  cmd
    .command('run')
    .description('Run a local plugin entrypoint (Node permission sandbox)')
    .option('--entry <path>', 'Plugin entry file (project-relative or absolute)')
    .option('--id <pluginId>', 'Installed marketplace plugin id (resolves entry from .cad/plugins)')
    .option('--input <json>', 'JSON input payload (default: {})')
    .option('--allow-read <path...>', 'Allowed fs read paths (defaults include project root)', [])
    .option('--allow-write <path...>', 'Allowed fs write paths', [])
    .option('--allow-child-process', 'Allow child process usage', false)
    .option('--timeout-ms <n>', 'Timeout in milliseconds', (value) => Number(value), 60_000)
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        entry?: string;
        id?: string;
        input?: string;
        allowRead: string[];
        allowWrite: string[];
        allowChildProcess?: boolean;
        timeoutMs: number;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const pluginId = options.id?.trim();
        const entryRaw = options.entry?.trim();
        if (!pluginId && !entryRaw) {
          throw new Error('Missing required option: --entry <path> or --id <pluginId>');
        }
        if (pluginId && entryRaw) {
          throw new Error('Pass only one of --entry or --id');
        }

        let entry = entryRaw ?? '';
        if (pluginId) {
          const installed = await resolveInstalledPluginEntry({
            projectRoot: layout.projectRoot,
            pluginId
          });
          if (!installed) {
            throw new Error(`Plugin is not installed locally: ${pluginId}`);
          }
          entry = installed.entryAbsPath;
        }

        let input: unknown = {};
        if (options.input) {
          try {
            input = JSON.parse(options.input);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`Invalid --input JSON: ${message}`);
          }
        }

        const result = await runLocalPlugin({
          projectRoot: layout.projectRoot,
          entry,
          input,
          allowRead: options.allowRead,
          allowWrite: options.allowWrite,
          allowChildProcess: options.allowChildProcess ?? false,
          timeoutMs: options.timeoutMs
        });

        if (options.json) {
          writeJson(result);
          if (!result.ok) process.exitCode = 1;
          return;
        }

        if (result.ok) {
          process.stdout.write(`OK\t${result.elapsed_ms}ms\n`);
          if (result.stdout.trim().length > 0) process.stdout.write(result.stdout);
          return;
        }

        process.stderr.write(`FAIL\t${result.elapsed_ms}ms\t${result.error}\n`);
        if (result.stderr.trim().length > 0) process.stderr.write(result.stderr);
        process.exitCode = 1;
      }
    );

  return cmd;
}
