#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeBin = process.execPath;
const tscBin = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const eslintBin = path.join(repoRoot, 'node_modules', 'eslint', 'bin', 'eslint.js');
const prettierBin = path.join(repoRoot, 'node_modules', 'prettier', 'bin', 'prettier.cjs');

const typeScriptProjects = [
  'tsconfig.json',
  'context-ide/vscode/tsconfig.json',
  'packages/contracts/tsconfig.json',
  'packages/core-engine/tsconfig.json',
  'packages/orchestration/tsconfig.json',
  'packages/plugins/tsconfig.json',
  'packages/adapters/langchain/tsconfig.json',
  'packages/adapters/crewai/tsconfig.json',
  'packages/adapters/autogen/tsconfig.json'
];

const lintExtensions = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const prettierExtensions = new Set([
  ...lintExtensions,
  '.json',
  '.md',
  '.mdx',
  '.yml',
  '.yaml'
]);

const rootPrettierFiles = [
  'package.json',
  'tsconfig.json',
  'tsconfig.eslint.json',
  '.prettierrc.json',
  'eslint.config.js',
  'vitest.config.ts',
  'README.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  'SECURITY.md',
  'docker-compose.yml',
  'context-ide/vscode/package.json',
  'context-ide/vscode/tsconfig.json'
];

const prettierDirectories = ['.github/workflows', 'docs', 'agent-cognition-research'];
const packageManifestRoots = ['packages'];
const walkIgnoreDirectories = new Set(['node_modules', 'dist', 'out', 'coverage', '.cad', 'registries']);
const repoRootLower = `${repoRoot.toLowerCase()}${path.sep}`;

function main() {
  const [tool, ...toolArgs] = process.argv.slice(2);
  if (tool !== 'eslint' && tool !== 'prettier') {
    process.stderr.write('Usage: node scripts/run-quality.mjs <eslint|prettier> [...args]\n');
    process.exitCode = 1;
    return;
  }

  const files = tool === 'eslint' ? getLintTargets() : getPrettierTargets();
  if (files.length === 0) {
    process.stderr.write('No quality targets resolved.\n');
    process.exitCode = 1;
    return;
  }

  const executable = tool === 'eslint' ? eslintBin : prettierBin;
  const extraArgs =
    tool === 'prettier' ? ['--ignore-unknown'] : ['--no-warn-ignored'];
  const batchSize = tool === 'eslint' ? 40 : 80;
  const failed = runInBatches(executable, [...extraArgs, ...toolArgs], files, batchSize);
  if (failed) {
    process.exitCode = 1;
  }
}

function getLintTargets() {
  const files = new Set();

  for (const project of typeScriptProjects) {
    for (const file of listProjectFiles(project)) {
      if (isLintFile(file)) {
        files.add(file);
      }
    }
  }

  for (const file of walkFiles('test', lintExtensions)) {
    files.add(file);
  }

  if (fs.existsSync(path.join(repoRoot, 'vitest.config.ts'))) {
    files.add('vitest.config.ts');
  }

  return [...files].sort();
}

function getPrettierTargets() {
  const files = new Set(getLintTargets());

  for (const file of rootPrettierFiles) {
    if (fs.existsSync(path.join(repoRoot, file))) {
      files.add(toPortablePath(file));
    }
  }

  for (const directory of prettierDirectories) {
    for (const file of walkFiles(directory, prettierExtensions)) {
      files.add(file);
    }
  }

  for (const root of packageManifestRoots) {
    for (const file of walkFiles(root, prettierExtensions, (entry) => {
      return entry === 'src' ? 'skip-children' : 'continue';
    })) {
      files.add(file);
    }
  }

  return [...files].sort();
}

function listProjectFiles(projectPath) {
  const projectArg = path.join(repoRoot, projectPath);
  const result = spawnSync(nodeBin, [tscBin, '-p', projectArg, '--listFilesOnly'], {
    cwd: repoRoot,
    encoding: 'utf8'
  });

  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error(`Failed to resolve files for ${projectPath}`);
  }

  return result.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(toRepoRelative)
    .filter((file) => file !== null);
}

function toRepoRelative(filePath) {
  const absolute = path.resolve(filePath);
  const absoluteLower = absolute.toLowerCase();
  if (!absoluteLower.startsWith(repoRootLower)) {
    return null;
  }
  return toPortablePath(path.relative(repoRoot, absolute));
}

function isLintFile(filePath) {
  return (
    lintExtensions.has(path.extname(filePath)) &&
    !filePath.endsWith('.d.ts') &&
    !filePath.startsWith('node_modules/') &&
    !filePath.startsWith('dist/') &&
    !filePath.startsWith('out/') &&
    !filePath.includes('/dist/') &&
    !filePath.includes('/out/') &&
    !filePath.includes('/node_modules/')
  );
}

function walkFiles(startRelativePath, extensions, onDirectory = () => 'continue') {
  const startPath = path.join(repoRoot, startRelativePath);
  if (!fs.existsSync(startPath)) {
    return [];
  }

  const results = [];
  const stack = [startPath];

  while (stack.length > 0) {
    const currentPath = stack.pop();
    if (!currentPath) {
      continue;
    }
    const entries = fs.readdirSync(currentPath, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        if (walkIgnoreDirectories.has(entry.name)) {
          continue;
        }
        const directoryAction = onDirectory(entry.name, toPortablePath(path.relative(repoRoot, entryPath)));
        if (directoryAction === 'skip-children') {
          continue;
        }
        stack.push(entryPath);
        continue;
      }

      if (!extensions.has(path.extname(entry.name))) {
        continue;
      }

      results.push(toPortablePath(path.relative(repoRoot, entryPath)));
    }
  }

  return results;
}

function runInBatches(executable, baseArgs, files, batchSize) {
  let failed = false;

  for (let index = 0; index < files.length; index += batchSize) {
    const batch = files.slice(index, index + batchSize);
    const result = spawnSync(nodeBin, [executable, ...baseArgs, ...batch], {
      cwd: repoRoot,
      stdio: 'inherit'
    });
    if (result.status !== 0) {
      failed = true;
    }
  }

  return failed;
}

function toPortablePath(value) {
  return value.split(path.sep).join('/');
}

main();
