/**
 * `cad gate` command surface for CI governance checks.
 */
import { Command } from 'commander';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { collectInvariantCheckResults } from './invariantCommands.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';

type GateStepResult = {
  name: string;
  ok: boolean;
  elapsed_ms: number;
  details?: string;
};

function roundMs(value: number): number {
  return Number(value.toFixed(3));
}

async function runShellCommand(
  command: string,
  cwd: string
): Promise<{
  ok: boolean;
  stdout: string;
  stderr: string;
  exit_code: number;
}> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    child.on('close', (code) => {
      const exitCode = typeof code === 'number' ? code : 1;
      resolve({
        ok: exitCode === 0,
        stdout,
        stderr,
        exit_code: exitCode
      });
    });
  });
}

function summarizeFailureLines(value: string, maxLines = 6): string {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return 'Command failed with no output';
  return lines.slice(0, maxLines).join(' | ');
}

export function createGateCommand(): Command {
  return new Command('gate')
    .description('Run repository governance checks for CI (invariants + optional docs drift)')
    .option('--docs', 'Run docs drift checks via a shell command')
    .option(
      '--docs-command <command>',
      'Docs drift check command (default: CAD_GATE_DOCS_COMMAND or "npm run docs:check")'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { docs?: boolean; docsCommand?: string; json?: boolean }) => {
      const gateStarted = performance.now();
      const steps: GateStepResult[] = [];
      const layout = await resolveProjectLayout();
      const projectRoot = layout.projectRoot;

      const invariantsStarted = performance.now();
      const invariants = await collectInvariantCheckResults();
      const failedInvariantCount = invariants.results.filter((entry) => !entry.ok).length;
      steps.push({
        name: 'invariant_check',
        ok: invariants.ok,
        elapsed_ms: roundMs(performance.now() - invariantsStarted),
        ...(invariants.ok ? {} : { details: `${failedInvariantCount} failing checks in cad check` })
      });

      let docsResult:
        | {
            command: string;
            ok: boolean;
            exit_code: number;
            stdout: string;
            stderr: string;
          }
        | undefined;
      if (options.docs) {
        const docsCommand =
          options.docsCommand?.trim() || process.env.CAD_GATE_DOCS_COMMAND || 'npm run docs:check';
        const docsStarted = performance.now();
        const commandResult = await runShellCommand(docsCommand, projectRoot);
        docsResult = {
          command: docsCommand,
          ...commandResult
        };
        steps.push({
          name: 'docs_drift_check',
          ok: commandResult.ok,
          elapsed_ms: roundMs(performance.now() - docsStarted),
          ...(commandResult.ok
            ? {}
            : {
                details: summarizeFailureLines(`${commandResult.stderr}\n${commandResult.stdout}`)
              })
        });
      }

      const ok = steps.every((step) => step.ok);

      if (options.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              ok,
              elapsed_ms: roundMs(performance.now() - gateStarted),
              project_root: projectRoot,
              checks: steps,
              invariants: {
                cache_hit: invariants.cache_hit,
                results: invariants.results
              },
              ...(docsResult
                ? {
                    docs: {
                      command: docsResult.command,
                      ok: docsResult.ok,
                      exit_code: docsResult.exit_code
                    }
                  }
                : {})
            },
            null,
            2
          )}\n`
        );
        if (!ok) process.exitCode = 1;
        return;
      }

      for (const step of steps) {
        process.stdout.write(
          `${step.ok ? 'OK' : 'FAIL'}\t${step.name}\t${step.elapsed_ms}ms${
            step.details ? ` - ${step.details}` : ''
          }\n`
        );
      }
      if (!ok) process.exitCode = 1;
    });
}
