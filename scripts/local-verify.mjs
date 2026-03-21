#!/usr/bin/env node
/**
 * Local "full verification" runner.
 *
 * Runs the repository's local quality gates in a CI-like sequence and reports
 * timing per stage. This is the implementation behind `npm run local:verify`.
 *
 * Flags:
 * - `--no-cache`: disable caching for steps that support it (slower but cleaner).
 */
import process from 'node:process';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function parseArgs(argv) {
  return {
    noCache: argv.includes('--no-cache')
  };
}

function run(command, args, label, options = {}) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    process.stdout.write(`\n==> ${label}\n`);
    const useShell =
      options.shell ??
      (process.platform === 'win32' &&
        (command.toLowerCase() === 'npm' || command.toLowerCase() === 'npm.cmd'));
    const child = spawn(command, args, {
      cwd: process.cwd(),
      stdio: 'inherit',
      shell: useShell,
      env: { ...process.env, CI: '1' }
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      const durationMs = Math.round(performance.now() - started);
      if (code === 0) {
        process.stdout.write(`OK ${label} (${durationMs}ms)\n`);
        resolve();
        return;
      }
      reject(new Error(`${label} failed with exit code ${String(code)} (${durationMs}ms)`));
    });
  });
}

async function runParallel(tasks) {
  await Promise.all(tasks.map((task) => run(task.command, task.args, task.label)));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const started = performance.now();

  await runParallel([
    { command: npmCmd, args: ['run', 'format:check'], label: 'format:check' },
    { command: npmCmd, args: ['run', 'lint'], label: 'lint' }
  ]);

  await run(npmCmd, ['run', 'build'], 'build');

  await runParallel([
    { command: npmCmd, args: ['run', 'docs:verify'], label: 'docs:verify' },
    { command: npmCmd, args: ['run', 'adoption:check'], label: 'adoption:check' },
    { command: process.execPath, args: ['dist/cli.js', 'check'], label: 'cad check' },
    { command: npmCmd, args: ['run', 'vscode:build'], label: 'vscode:build' },
    { command: npmCmd, args: ['run', 'cloud:web:typecheck'], label: 'cloud:web:typecheck' },
    { command: npmCmd, args: ['run', 'cloud:worker:typecheck'], label: 'cloud:worker:typecheck' },
    { command: npmCmd, args: ['run', 'website:typecheck'], label: 'website:typecheck' }
  ]);

  await run(npmCmd, ['test'], 'test');
  await runParallel([
    { command: npmCmd, args: ['run', 'cloud:web:test'], label: 'cloud:web:test' },
    { command: npmCmd, args: ['run', 'cloud:worker:test'], label: 'cloud:worker:test' },
    { command: npmCmd, args: ['run', 'website:build'], label: 'website:build' },
    { command: npmCmd, args: ['run', 'labs:python:smoke'], label: 'labs:python:smoke' }
  ]);
  await run(npmCmd, ['run', 'test:stability'], 'test:stability');
  await run(npmCmd, ['run', 'test:coverage'], 'test:coverage');

  await run(
    npmCmd,
    args.noCache ? ['run', 'ctx:eval:all', '--', '--no-cache'] : ['run', 'ctx:eval:all'],
    'ctx:eval:all'
  );
  await run(npmCmd, ['run', 'retrieval:gate:recall'], 'retrieval:gate:recall');

  await runParallel([
    { command: npmCmd, args: ['run', 'ctx:eval:profile'], label: 'ctx:eval:profile' },
    { command: npmCmd, args: ['run', 'ctx:tune'], label: 'ctx:tune' },
    { command: npmCmd, args: ['run', 'ctx:tune:all'], label: 'ctx:tune:all' }
  ]);

  await run(npmCmd, ['run', 'perf:bench'], 'perf:bench');
  await run(npmCmd, ['run', 'vscode:package'], 'vscode:package');
  await run(npmCmd, ['run', 'pack:verify'], 'pack:verify');

  const durationMs = Math.round(performance.now() - started);
  process.stdout.write(`\nlocal:verify completed (${durationMs}ms)\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
