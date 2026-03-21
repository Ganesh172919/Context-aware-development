import { Command } from 'commander';
import os from 'node:os';
import process from 'node:process';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { readCloudConfig, resolveCloudSetting } from '../runtime/cloudConfig.js';
import { createRunnerClient } from '../runner/runnerClient.js';
import { readRunnerConfig, writeRunnerConfig, type RunnerConfig } from '../runner/runnerConfig.js';
import { runRunnerLoop } from '../runner/runnerLoop.js';
import { writeJson } from './cloudV2Common.js';

function defaultRunnerName(): string {
  const host = os.hostname().trim();
  const suffix = host.length > 0 ? host : 'local';
  return `local-runner-${suffix}`;
}

export function createRunnerCommands(): Command {
  const cmd = new Command('runner').description(
    '[experimental] Local runner daemon for Cloud agent runs (v3)'
  );

  cmd
    .command('init')
    .description('Register a runner for this linked Cloud project and persist local credentials')
    .option('--name <name>', 'Runner name (default: local-runner-<hostname>)')
    .option('--project <id>', 'Cloud project id override (default: linked project)')
    .option('--mode <mode>', 'Workspace mode: worktree|inplace', 'worktree')
    .option('--apply', 'Auto-apply runner patch to root project', false)
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        name?: string;
        project?: string;
        mode?: string;
        apply?: boolean;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
        const resolved = resolveCloudSetting({ config: cfg, env: process.env });
        if (!resolved.cloudUrl || !resolved.apiKey) {
          throw new Error('Missing Cloud config. Run `cad cloud login` first.');
        }

        const projectId = options.project?.trim() || resolved.projectId;
        if (!projectId) {
          throw new Error(
            'Missing Cloud project id. Pass --project <id> or link one with `cad cloud link --project <id>`.'
          );
        }

        const mode = (options.mode ?? 'worktree').trim().toLowerCase();
        if (!['worktree', 'inplace'].includes(mode)) {
          throw new Error('Invalid --mode, expected worktree|inplace');
        }

        const name = options.name?.trim() || defaultRunnerName();
        const runnerClient = createRunnerClient({
          baseUrl: resolved.cloudUrl,
          apiKey: resolved.apiKey
        });
        const registered = await runnerClient.register({
          name,
          projectId,
          capabilities: {
            platform: process.platform,
            arch: process.arch,
            node: process.version
          }
        });

        const config: RunnerConfig = {
          schema_version: 1,
          cloud_url: resolved.cloudUrl,
          project_id: projectId,
          runner_id: registered.runner.id,
          runner_token: registered.runner_token.token,
          runner_name: name,
          created_at: new Date().toISOString(),
          mode: mode as 'worktree' | 'inplace',
          apply_patch_to_root: options.apply ?? false,
          poll_interval_ms: 4000,
          heartbeat_interval_ms: 15_000,
          max_concurrent: 1
        };
        await writeRunnerConfig({ projectRoot: layout.projectRoot, config });

        const payload = {
          ok: true,
          runner_id: config.runner_id,
          project_id: config.project_id,
          cloud_url: config.cloud_url,
          runner_name: config.runner_name,
          mode: config.mode
        };

        if (options.json) {
          writeJson(payload);
          return;
        }

        process.stdout.write(
          `runner_id: ${payload.runner_id}\nproject_id: ${payload.project_id}\n`
        );
        process.stdout.write(`mode: ${payload.mode}\ncloud_url: ${payload.cloud_url}\n`);
      }
    );

  cmd
    .command('start')
    .description('Start the local runner loop (polls for assignments and reports results)')
    .option('--once', 'Process one poll cycle and exit', false)
    .option('--json', 'Output config as JSON at start')
    .action(async (options: { once?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const config = await readRunnerConfig({ projectRoot: layout.projectRoot });
      if (!config) {
        throw new Error('Runner is not initialized. Run `cad runner init` first.');
      }

      if (options.json) {
        writeJson({ ok: true, runner_id: config.runner_id, project_id: config.project_id });
      }

      await runRunnerLoop({
        projectRoot: layout.projectRoot,
        config,
        once: options.once ?? false
      });
    });

  cmd
    .command('status')
    .description('Show local runner configuration')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const config = await readRunnerConfig({ projectRoot: layout.projectRoot });
      if (!config) {
        if (options.json) {
          writeJson({ ok: false, error: 'runner_not_initialized' });
          return;
        }
        process.stdout.write('Runner not initialized. Run `cad runner init`.\n');
        process.exitCode = 1;
        return;
      }

      if (options.json) {
        writeJson({ ok: true, config });
        return;
      }

      process.stdout.write(`runner_id: ${config.runner_id}\n`);
      process.stdout.write(`project_id: ${config.project_id}\n`);
      process.stdout.write(`cloud_url: ${config.cloud_url}\n`);
      process.stdout.write(`mode: ${config.mode}\n`);
      process.stdout.write(`apply_patch_to_root: ${String(config.apply_patch_to_root)}\n`);
    });

  return cmd;
}
