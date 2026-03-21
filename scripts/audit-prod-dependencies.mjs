#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function exec(command, args, options) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    ...options,
    shell:
      options?.shell ??
      (process.platform === 'win32' &&
        (command.toLowerCase() === 'npm' || command.toLowerCase() === 'npm.cmd'))
  });
}

async function main() {
  let tarballPath;
  let tmpDir;

  try {
    process.stdout.write('Packing shipped CLI/SDK artifact for production audit...\n');
    const packOut = exec(npmCmd, ['pack', '--silent'], { cwd: repoRoot }).trim();
    const tarballName = packOut.split(/\r?\n/u).pop();
    if (!tarballName) {
      throw new Error('npm pack did not produce a tarball name on stdout.');
    }
    tarballPath = path.resolve(repoRoot, tarballName);
    process.stdout.write(`Created: ${tarballPath}\n`);

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'contextos-audit-'));
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'contextos-audit', private: true }, null, 2) + '\n',
      'utf8'
    );

    process.stdout.write('Installing packaged production dependencies into a temp project...\n');
    exec(npmCmd, ['install', '--silent', '--omit=dev', '--no-fund', '--no-audit', tarballPath], {
      cwd: tmpDir,
      stdio: 'inherit'
    });

    process.stdout.write('Running npm audit against the packaged production dependency graph...\n');
    exec(npmCmd, ['audit', '--omit=dev', '--audit-level=high'], {
      cwd: tmpDir,
      stdio: 'inherit'
    });

    process.stdout.write('Production dependency audit OK.\n');
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
    if (tarballPath) {
      await fs.rm(tarballPath, { force: true });
    }
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
