#!/usr/bin/env node
import process from 'node:process';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(command, args, label) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    process.stdout.write(`\n==> ${label}\n`);
    const child = spawn(command, args, {
      cwd: process.cwd(),
      stdio: 'inherit',
      shell:
        process.platform === 'win32' &&
        (command.toLowerCase() === 'npm' || command.toLowerCase() === 'npm.cmd'),
      env: { ...process.env, CI: '1' }
    });
    child.on('error', reject);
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
  const started = performance.now();

  await runParallel([
    { command: npmCmd, args: ['run', 'format:check'], label: 'format:check' },
    { command: npmCmd, args: ['run', 'lint'], label: 'lint' }
  ]);

  await run(npmCmd, ['run', 'typecheck'], 'typecheck');
  await run(npmCmd, ['run', 'build'], 'build');
  await run(npmCmd, ['run', 'docs:verify'], 'docs:verify');
  await run(npmCmd, ['test'], 'test');
  await run(npmCmd, ['run', 'test:coverage'], 'test:coverage');
  await runParallel([
    { command: npmCmd, args: ['run', 'cloud:openapi:v2:check'], label: 'cloud:openapi:v2:check' },
    { command: npmCmd, args: ['run', 'cloud:openapi:v3:check'], label: 'cloud:openapi:v3:check' },
    { command: npmCmd, args: ['run', 'website:typecheck'], label: 'website:typecheck' },
    { command: npmCmd, args: ['run', 'vscode:build'], label: 'vscode:build' }
  ]);
  await runParallel([
    { command: npmCmd, args: ['run', 'website:build'], label: 'website:build' },
    { command: npmCmd, args: ['run', 'labs:python:smoke'], label: 'labs:python:smoke' }
  ]);
  await run(npmCmd, ['run', 'vscode:package'], 'vscode:package');
  await run(npmCmd, ['run', 'pack:verify'], 'pack:verify');
  await run(npmCmd, ['run', 'licenses:check'], 'licenses:check');
  await run(npmCmd, ['run', 'audit:prod'], 'audit:prod');

  const durationMs = Math.round(performance.now() - started);
  process.stdout.write(`\nrelease:verify completed (${durationMs}ms)\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
