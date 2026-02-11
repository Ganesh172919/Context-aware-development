#!/usr/bin/env node
/**
 * Run retrieval evaluation suites (offline, deterministic).
 *
 * Executes one or more `cad ctx eval` suites (core/solo/productivity/failure-modes),
 * optionally caching intermediate results to speed up repeated runs.
 *
 * Used by: `npm run ctx:eval:all`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);

function isSpawnPermissionError(error) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'EPERM'
  );
}

async function resolveCliExecution(repoRoot) {
  const cliPath = path.resolve(repoRoot, 'dist/cli.js');
  const cliModule = await import(pathToFileURL(cliPath).href);
  const runCli = typeof cliModule.runCli === 'function' ? cliModule.runCli : undefined;
  return { cliPath, runCli };
}

function parseArgs(argv) {
  const out = {
    mode: 'both',
    topK: 10,
    cache: true,
    cacheFile: '.cad/cache/retrieval-eval-cache.json',
    outDir: 'docs/eval/latest'
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--mode') {
      out.mode = argv[i + 1] ?? out.mode;
      i += 1;
      continue;
    }
    if (token === '--top-k') {
      out.topK = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
      continue;
    }
    if (token === '--cache-file') {
      out.cacheFile = argv[i + 1] ?? out.cacheFile;
      i += 1;
      continue;
    }
    if (token === '--out-dir') {
      out.outDir = argv[i + 1] ?? out.outDir;
      i += 1;
      continue;
    }
    if (token === '--no-cache') {
      out.cache = false;
      continue;
    }
  }
  return out;
}

async function readJson(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

async function collectFiles(targetPath) {
  let stat;
  try {
    stat = await fs.stat(targetPath);
  } catch {
    return [];
  }

  if (stat.isFile()) {
    return [targetPath];
  }
  if (!stat.isDirectory()) return [];

  const entries = await fs.readdir(targetPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full)));
      continue;
    }
    if (!entry.isFile()) continue;
    files.push(full);
  }
  return files;
}

async function fingerprint(repoRoot, filesOrDirs) {
  const allFiles = [];
  for (const entry of filesOrDirs) {
    const resolved = path.resolve(repoRoot, entry);
    allFiles.push(...(await collectFiles(resolved)));
  }
  const normalized = Array.from(new Set(allFiles))
    .map((filePath) => ({
      abs: filePath,
      rel: path.relative(repoRoot, filePath).replaceAll('\\', '/')
    }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
  const hash = createHash('sha256');
  for (const entry of normalized) {
    const content = await fs.readFile(entry.abs);
    hash.update(entry.rel);
    hash.update('\0');
    hash.update(content);
    hash.update('\0');
  }
  return hash.digest('hex');
}

async function runEvalSuiteViaSubprocess(repoRoot, cliPath, options) {
  const outPath = path.resolve(repoRoot, options.outPath);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await execFileAsync(
    process.execPath,
    [
      cliPath,
      'ctx',
      'eval',
      '--suite',
      options.suiteFile,
      '--mode',
      options.mode,
      '--top-k',
      String(options.topK),
      '--json',
      '--out',
      options.outPath
    ],
    {
      cwd: repoRoot,
      maxBuffer: 32 * 1024 * 1024
    }
  );
  return outPath;
}

async function runEvalSuiteInProcess(repoRoot, runCli, options) {
  const outPath = path.resolve(repoRoot, options.outPath);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await runCli([
    'node',
    'cad',
    'ctx',
    'eval',
    '--suite',
    options.suiteFile,
    '--mode',
    options.mode,
    '--top-k',
    String(options.topK),
    '--json',
    '--out',
    options.outPath
  ]);
  return outPath;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode !== 'package' && args.mode !== 'semsearch' && args.mode !== 'both') {
    throw new Error(`Invalid --mode ${args.mode}; expected package|semsearch|both`);
  }
  if (!Number.isFinite(args.topK) || args.topK <= 0) {
    throw new Error(`Invalid --top-k ${String(args.topK)}; expected a positive integer`);
  }

  const repoRoot = process.cwd();
  const suites = [
    {
      name: 'core',
      suiteFile: 'docs/eval/suites/retrieval-core.yml',
      outPath: path.join(args.outDir, 'retrieval-report.json')
    },
    {
      name: 'solo',
      suiteFile: 'docs/eval/suites/retrieval-solo-workflows.yml',
      outPath: path.join(args.outDir, 'retrieval-report.solo.json')
    },
    {
      name: 'productivity',
      suiteFile: 'docs/eval/suites/retrieval-productivity.yml',
      outPath: path.join(args.outDir, 'retrieval-report.productivity.json')
    },
    {
      name: 'failure',
      suiteFile: 'docs/eval/suites/retrieval-failure-modes.yml',
      outPath: path.join(args.outDir, 'retrieval-report.failure.json')
    }
  ];

  const { cliPath, runCli } = await resolveCliExecution(repoRoot);
  await fs.access(cliPath);

  const cacheFile = path.resolve(repoRoot, args.cacheFile);
  const currentFingerprint = await fingerprint(repoRoot, [
    'dist/cli.js',
    'Context',
    'agent-cognition-research/registries/goals_registry.md',
    ...suites.map((item) => item.suiteFile)
  ]);
  const cached = args.cache ? await readJson(cacheFile) : undefined;
  const cacheHit = Boolean(
    cached &&
      cached.fingerprint === currentFingerprint &&
      cached.mode === args.mode &&
      cached.top_k === args.topK
  );

  const toRun = [];
  for (const suite of suites) {
    const outExists = await fs
      .access(path.resolve(repoRoot, suite.outPath))
      .then(() => true)
      .catch(() => false);
    const cachedSuite = cached?.suites?.[suite.name];
    if (cacheHit && outExists && cachedSuite?.outPath === suite.outPath) {
      process.stdout.write(`SKIP ${suite.name} (cache hit)\n`);
      continue;
    }
    toRun.push(suite);
  }

  for (const suite of toRun) {
    try {
      if (runCli) {
        await runEvalSuiteInProcess(repoRoot, runCli, {
          suiteFile: suite.suiteFile,
          outPath: suite.outPath,
          mode: args.mode,
          topK: args.topK
        });
      } else {
        await runEvalSuiteViaSubprocess(repoRoot, cliPath, {
          suiteFile: suite.suiteFile,
          outPath: suite.outPath,
          mode: args.mode,
          topK: args.topK
        });
      }
    } catch (error) {
      if (runCli || !isSpawnPermissionError(error)) {
        throw error;
      }
      const fallbackCli = (await resolveCliExecution(repoRoot)).runCli;
      if (!fallbackCli) {
        throw new Error(
          'Unable to run retrieval eval suites in-process after subprocess EPERM; rebuild dist/cli.js.'
        );
      }
      await runEvalSuiteInProcess(repoRoot, fallbackCli, {
        suiteFile: suite.suiteFile,
        outPath: suite.outPath,
        mode: args.mode,
        topK: args.topK
      });
    }
    process.stdout.write(`OK ${suite.name} -> ${suite.outPath.replaceAll('\\', '/')}\n`);
  }

  if (args.cache) {
    await fs.mkdir(path.dirname(cacheFile), { recursive: true });
    const payload = {
      generated_at: new Date().toISOString(),
      mode: args.mode,
      top_k: args.topK,
      fingerprint: currentFingerprint,
      suites: Object.fromEntries(
        suites.map((suite) => [suite.name, { outPath: suite.outPath.replaceAll('\\', '/') }])
      )
    };
    await fs.writeFile(cacheFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    process.stdout.write(
      `Wrote cache ${path.relative(repoRoot, cacheFile).replaceAll('\\', '/')}\n`
    );
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
