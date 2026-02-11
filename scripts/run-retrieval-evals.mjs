#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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

async function runEvalSuite(repoRoot, options) {
  const outPath = path.resolve(repoRoot, options.outPath);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const cliPath = path.resolve(repoRoot, 'dist/cli.js');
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

  const cliPath = path.resolve(repoRoot, 'dist/cli.js');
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

  await Promise.all(
    toRun.map(async (suite) => {
      await runEvalSuite(repoRoot, {
        suiteFile: suite.suiteFile,
        outPath: suite.outPath,
        mode: args.mode,
        topK: args.topK
      });
      process.stdout.write(`OK ${suite.name} -> ${suite.outPath.replaceAll('\\', '/')}\n`);
    })
  );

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
