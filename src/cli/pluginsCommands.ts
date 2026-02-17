import { Command } from 'commander';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';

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

export function createPluginsCommands(): Command {
  const cmd = new Command('plugins').description('Cloud plugin registry workflows (v2)');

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
          `${plugin.id}\t${plugin.visibility}\t${plugin.name}@${plugin.version}\t${plugin.status}\n`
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
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        name: string;
        version: string;
        visibility?: string;
        description?: string;
        manifest?: string;
        json?: boolean;
      }) => {
        const visibility = (options.visibility ?? 'private').trim();
        if (!['private', 'public'].includes(visibility)) {
          throw new Error('Invalid --visibility, expected private|public');
        }
        const manifest = parseManifestJson(options.manifest);
        const { client } = await resolveCloudClient();
        const description = options.description?.trim();
        const plugin = await client.publishPlugin({
          name: options.name.trim(),
          version: options.version.trim(),
          visibility: visibility as 'private' | 'public',
          ...(description ? { description } : {}),
          ...(manifest ? { manifest } : {})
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
    .description('Install a plugin into a project')
    .requiredOption('--id <pluginId>', 'Plugin id')
    .option('--project <id>', 'Project id (defaults to linked project)')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; project?: string; json?: boolean }) => {
      const { client, projectId } = await resolveCloudClient({ requireProjectId: false });
      const resolvedProject = options.project?.trim() || projectId;
      if (!resolvedProject) {
        throw new Error(
          'Project id is required. Pass --project <id> or link one with `cad cloud link --project <id>`.'
        );
      }

      const result = await client.installPlugin({
        pluginId: options.id.trim(),
        projectId: resolvedProject
      });
      if (options.json) {
        writeJson(result);
        return;
      }
      process.stdout.write(`Installed plugin ${options.id.trim()} into project ${resolvedProject}\n`);
    });

  return cmd;
}
