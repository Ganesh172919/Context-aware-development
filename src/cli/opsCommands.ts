/**
 * `cad ops` command surface for maintainer workflows.
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { validateEvidenceManifest } from '../runtime/evidenceManifest.js';

type VerifyOutput = {
  ok: boolean;
  manifest_path: string;
  project_root: string;
  elapsed_ms: number;
  command_count?: number;
  artifact_count?: number;
  errors?: string[];
};

function roundMs(value: number): number {
  return Number(value.toFixed(3));
}

export function createOpsCommands(): Command {
  const cmd = new Command('ops').description('Maintainer operations and evidence tooling');
  const evidence = cmd.command('evidence').description('Evidence manifest workflows');

  evidence
    .command('verify')
    .description('Verify evidence manifest schema and artifact references')
    .requiredOption('--manifest <path>', 'Path to evidence manifest JSON file')
    .option(
      '--project-root <path>',
      'Project root for artifact path resolution (default: current working directory)'
    )
    .option('--no-artifact-check', 'Skip on-disk artifact existence checks')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        manifest: string;
        projectRoot?: string;
        artifactCheck?: boolean;
        json?: boolean;
      }) => {
        const startedAt = performance.now();
        const repoRoot = process.cwd();
        const manifestPath = path.resolve(repoRoot, options.manifest);
        const projectRoot = path.resolve(repoRoot, options.projectRoot ?? repoRoot);

        let input: unknown;
        try {
          const raw = await fs.readFile(manifestPath, 'utf8');
          input = JSON.parse(raw);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const output: VerifyOutput = {
            ok: false,
            manifest_path: path.relative(repoRoot, manifestPath).replaceAll('\\', '/'),
            project_root: path.relative(repoRoot, projectRoot).replaceAll('\\', '/') || '.',
            elapsed_ms: roundMs(performance.now() - startedAt),
            errors: [`Unable to load manifest: ${message}`]
          };
          if (options.json) {
            process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
          } else {
            process.stderr.write(`${output.errors?.[0] ?? 'Unable to load manifest'}\n`);
          }
          process.exitCode = 1;
          return;
        }

        const result = await validateEvidenceManifest(input, {
          projectRoot,
          requireExistingArtifacts: options.artifactCheck !== false
        });
        const output: VerifyOutput = {
          ok: result.ok,
          manifest_path: path.relative(repoRoot, manifestPath).replaceAll('\\', '/'),
          project_root: path.relative(repoRoot, projectRoot).replaceAll('\\', '/') || '.',
          elapsed_ms: roundMs(performance.now() - startedAt),
          ...(result.manifest
            ? {
                command_count: result.manifest.commands.length,
                artifact_count: result.manifest.artifacts.length
              }
            : {}),
          ...(result.ok ? {} : { errors: result.errors })
        };

        if (options.json) {
          process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
        } else if (output.ok) {
          process.stdout.write(
            `Evidence manifest OK (${output.command_count ?? 0} commands, ${output.artifact_count ?? 0} artifacts, ${output.elapsed_ms}ms)\n`
          );
        } else {
          process.stderr.write('Evidence manifest verification failed:\n');
          for (const error of output.errors ?? []) {
            process.stderr.write(`- ${error}\n`);
          }
        }

        if (!output.ok) {
          process.exitCode = 1;
        }
      }
    );

  return cmd;
}
