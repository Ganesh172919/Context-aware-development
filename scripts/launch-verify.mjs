#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function parseArgs(argv) {
  const args = {
    port: 3210
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--port') {
      const value = argv[i + 1];
      if (!value) throw new Error('Missing value for --port <number>.');
      args.port = Number(value);
      i += 1;
      continue;
    }
    if (token.startsWith('--port=')) {
      args.port = Number(token.slice('--port='.length));
    }
  }

  if (!Number.isInteger(args.port) || args.port <= 0) {
    throw new Error('Port must be a positive integer.');
  }

  return args;
}

function formatDuration(startedAt) {
  return `${Math.round(performance.now() - startedAt)}ms`;
}

function run(command, args, label, options = {}) {
  return new Promise((resolve, reject) => {
    const startedAt = performance.now();
    process.stdout.write(`\n==> ${label}\n`);
    const child = spawn(command, args, {
      cwd: options.cwd ?? process.cwd(),
      stdio: 'inherit',
      shell:
        options.shell ??
        (process.platform === 'win32' &&
          (command.toLowerCase() === 'npm' || command.toLowerCase() === 'npm.cmd')),
      env: {
        ...process.env,
        CI: '1',
        ...(options.env ?? {})
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        process.stdout.write(`OK ${label} (${formatDuration(startedAt)})\n`);
        resolve();
        return;
      }
      reject(new Error(`${label} failed with exit code ${String(code)} (${formatDuration(startedAt)})`));
    });
  });
}

function runCapture(command, args, label, options = {}) {
  return new Promise((resolve, reject) => {
    const startedAt = performance.now();
    process.stdout.write(`\n==> ${label}\n`);
    const child = spawn(command, args, {
      cwd: options.cwd ?? process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      shell:
        options.shell ??
        (process.platform === 'win32' &&
          (command.toLowerCase() === 'npm' || command.toLowerCase() === 'npm.cmd')),
      env: {
        ...process.env,
        CI: '1',
        ...(options.env ?? {})
      }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        process.stdout.write(`OK ${label} (${formatDuration(startedAt)})\n`);
        resolve({ stdout, stderr });
        return;
      }
      reject(
        new Error(
          `${label} failed with exit code ${String(code)} (${formatDuration(startedAt)})\n${stderr || stdout}`
        )
      );
    });
  });
}

async function assertWorkspacePackageTruth(projectRoot) {
  const packageJsonPath = path.join(projectRoot, 'package.json');
  const parsed = JSON.parse(await fs.readFile(packageJsonPath, 'utf8'));
  const workspaces = parsed.workspaces ?? [];

  for (const workspace of workspaces) {
    if (workspace.endsWith('/*')) {
      const baseDir = path.join(projectRoot, workspace.slice(0, -2));
      const entries = await fs.readdir(baseDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const manifest = path.join(baseDir, entry.name, 'package.json');
        await fs.access(manifest);
      }
      continue;
    }
    await fs.access(path.join(projectRoot, workspace, 'package.json'));
  }
}

function parseJsonCommand(stdout, label) {
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`${label} did not return valid JSON.\n${stdout}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = performance.now();
  const projectRoot = process.cwd();

  await assertWorkspacePackageTruth(projectRoot);
  await run(npmCmd, ['run', 'build'], 'build');
  await run(npmCmd, ['test'], 'test');

  const doctor = parseJsonCommand(
    (await runCapture(process.execPath, ['dist/cli.js', 'doctor', '--json'], 'cad doctor --json'))
      .stdout,
    'cad doctor --json'
  );
  if (!doctor.ok) throw new Error('cad doctor --json reported failures.');

  const check = parseJsonCommand(
    (await runCapture(process.execPath, ['dist/cli.js', 'check', '--json'], 'cad check --json'))
      .stdout,
    'cad check --json'
  );
  if (!check.ok) throw new Error('cad check --json reported failures.');

  parseJsonCommand(
    (await runCapture(process.execPath, ['dist/cli.js', 'demo', 'seed', '--json'], 'cad demo seed --json'))
      .stdout,
    'cad demo seed --json'
  );

  await run(process.execPath, ['dist/cli.js', 'ui', '--once'], 'cad ui --once');

  let localUpOk = false;
  try {
    const localUp = parseJsonCommand(
      (
        await runCapture(
          process.execPath,
          [
            'dist/cli.js',
            'local',
            'up',
            '--lite',
            '--demo',
            '--json',
            '--port',
            String(args.port)
          ],
          'cad local up --lite --demo --json'
        )
      ).stdout,
      'cad local up --lite --demo --json'
    );
    if (!localUp.ok) {
      throw new Error('cad local up --lite --demo --json reported failure.');
    }
    localUpOk = true;

    const localStatus = parseJsonCommand(
      (
        await runCapture(
          process.execPath,
          ['dist/cli.js', 'local', 'status', '--json'],
          'cad local status --json'
        )
      ).stdout,
      'cad local status --json'
    );
    if (!localStatus.ok) {
      throw new Error('cad local status --json reported failure.');
    }
  } finally {
    if (localUpOk) {
      await runCapture(
        process.execPath,
        ['dist/cli.js', 'local', 'down', '--json'],
        'cad local down --json'
      ).catch(() => undefined);
    }
  }

  parseJsonCommand(
    (
      await runCapture(
        process.execPath,
        [
          'dist/cli.js',
          'agent',
          'local',
          'profile',
          '--requirement',
          'Launch verification smoke task',
          '--validation-profile',
          'fast',
          '--provider',
          'mock',
          '--json'
        ],
        'cad agent local profile --provider mock --json'
      )
    ).stdout,
    'cad agent local profile --provider mock --json'
  );

  await run(npmCmd, ['run', 'cloud:web:typecheck'], 'cloud:web:typecheck');
  await run(npmCmd, ['run', 'cloud:worker:typecheck'], 'cloud:worker:typecheck');
  await run(npmCmd, ['run', 'cloud:worker:test'], 'cloud:worker:test');
  await run(npmCmd, ['run', 'website:typecheck'], 'website:typecheck');
  await run(npmCmd, ['run', 'website:build'], 'website:build');
  await run(npmCmd, ['run', 'labs:python:smoke'], 'labs:python:smoke');

  process.stdout.write(`\nlaunch:verify completed (${formatDuration(startedAt)})\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
