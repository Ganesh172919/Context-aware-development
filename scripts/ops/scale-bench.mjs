#!/usr/bin/env node
/**
 * Scale benchmark runner.
 *
 * Generates synthetic stores at multiple sizes and runs perf/eval commands to
 * understand how retrieval/search performance scales with corpus size.
 *
 * Output is written under `.cad/scale/` and/or `docs/eval/latest/` depending on flags.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { generateSyntheticStore } from './generate-synthetic-store.mjs';

const execFileAsync = promisify(execFile);
const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;

function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token?.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args.set(token, next);
      i += 1;
      continue;
    }
    args.set(token, true);
  }
  return args;
}

function parsePositiveInt(raw, flag) {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} ${raw}; expected a positive integer`);
  }
  return value;
}

function parseSizes(raw) {
  const values = String(raw)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => parsePositiveInt(item, '--sizes'));
  if (values.length === 0) {
    throw new Error('No valid --sizes values provided.');
  }
  return values;
}

async function tryInitGitRepo(cwd) {
  try {
    await execFileAsync('git', ['init'], {
      cwd,
      env: { ...process.env },
      maxBuffer: DEFAULT_MAX_BUFFER
    });
    await execFileAsync('git', ['config', 'user.email', 'contextos@example.com'], {
      cwd,
      env: { ...process.env },
      maxBuffer: DEFAULT_MAX_BUFFER
    });
    await execFileAsync('git', ['config', 'user.name', 'ContextOS Scale Bench'], {
      cwd,
      env: { ...process.env },
      maxBuffer: DEFAULT_MAX_BUFFER
    });
    await execFileAsync('git', ['add', '-A'], {
      cwd,
      env: { ...process.env },
      maxBuffer: DEFAULT_MAX_BUFFER
    });
    await execFileAsync('git', ['commit', '-m', 'Synthetic store baseline'], {
      cwd,
      env: { ...process.env },
      maxBuffer: DEFAULT_MAX_BUFFER
    });
    return true;
  } catch {
    return false;
  }
}

async function runCadCommand(repoRoot, cwd, args) {
  const cliPath = path.resolve(repoRoot, 'dist', 'cli.js');
  const cliModule = await import(pathToFileURL(cliPath).href);
  const cadArgs = ['--project-root', '.', ...args];

  if (typeof cliModule.runCli === 'function') {
    const previousCwd = process.cwd();
    process.chdir(cwd);
    try {
      await cliModule.runCli(['node', 'cad', ...cadArgs]);
      return;
    } finally {
      process.chdir(previousCwd);
    }
  }

  try {
    await execFileAsync(process.execPath, [cliPath, ...cadArgs], {
      cwd,
      env: { ...process.env }
    });
    return;
  } catch {
    // Fall through to explicit spawn to preserve detailed stderr handling.
  }

  await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(process.execPath, [cliPath, ...cadArgs], {
      cwd,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      if (code !== 0) {
        reject(
          new Error(`cad ${args.join(' ')} failed (${String(code)}):\n${stdout}\n${stderr}`.trim())
        );
        return;
      }
      resolve(undefined);
    });
  });
}

function indexOperations(report) {
  const map = new Map();
  for (const operation of report.operations ?? []) {
    if (!operation?.name) continue;
    map.set(operation.name, operation);
  }
  return map;
}

async function runScenario(options) {
  const repoRoot = options.repoRoot;
  const size = options.size;
  const storeRoot = path.resolve(options.workdir, `store-${size}`);
  const perfOut = path.join('.cad', `perf-scale-${size}.json`);

  const generated = await generateSyntheticStore({
    repoRoot,
    outDir: storeRoot,
    units: size,
    overwrite: true,
    withFeedback: options.withFeedback === true
  });

  const measureGitTransition = options.measureGitTransition ?? false;
  if (measureGitTransition) {
    const ok = await tryInitGitRepo(storeRoot);
    if (!ok) {
      process.stderr.write(
        `Warning: unable to initialize git repo for ${path.relative(repoRoot, storeRoot)}; skipping git transition measurement.\n`
      );
    }
  }

  await runCadCommand(repoRoot, storeRoot, [
    'perf',
    'bench',
    '--iterations',
    String(options.iterations),
    '--warmup',
    String(options.warmup),
    '--measure-incremental-refresh',
    ...(measureGitTransition ? ['--measure-git-dirty-transition'] : []),
    '--out',
    perfOut
  ]);

  const perfReportRaw = await fs.readFile(path.join(storeRoot, perfOut), 'utf8');
  const perfReport = JSON.parse(perfReportRaw);

  const ops = indexOperations(perfReport);
  const selectedNames = [
    'store_snapshot_load',
    'store_snapshot_refresh',
    'store_snapshot_incremental_refresh',
    'store_snapshot_dirty_transition',
    'ctx_package_legacy',
    'ctx_package_hybrid_v2',
    'ctx_package_adaptive_v1',
    'ctx_package_adaptive_v2',
    'ctx_semsearch_rank',
    'ctx_semsearch_materialize',
    'ctx_semsearch',
    'acceptance_model_fit',
    'graph_build',
    'plan_task',
    'check'
  ];
  const selectedOperations = {};
  for (const name of selectedNames) {
    const operation = ops.get(name);
    if (!operation) continue;
    selectedOperations[name] = operation.skipped
      ? { skipped: true, skip_reason: operation.skip_reason ?? null }
      : { latency_ms: operation.stats, rss_mb: operation.rss_mb };
  }

  return {
    units: size,
    store_root: path.relative(repoRoot, storeRoot).replaceAll('\\', '/'),
    generated,
    cache_hit: Boolean(perfReport.cache_hit),
    operations: selectedOperations,
    raw_operations: perfReport.operations
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = path.resolve(String(args.get('--project-root') ?? process.cwd()));
  const sizes = parseSizes(args.get('--sizes') ?? '1000,5000,10000');
  const iterations = parsePositiveInt(String(args.get('--iterations') ?? '12'), '--iterations');
  const warmup = parsePositiveInt(String(args.get('--warmup') ?? '3'), '--warmup');
  const workdir = path.resolve(repoRoot, String(args.get('--workdir') ?? '.cad/scale'));
  const outPath = path.resolve(
    repoRoot,
    String(args.get('--out') ?? 'docs/eval/latest/scale-bench.json')
  );
  const measureGitTransition = args.has('--measure-git-transition');
  const withFeedback = args.has('--with-feedback');

  await fs.mkdir(workdir, { recursive: true });

  const scenarios = [];
  for (const size of sizes) {
    process.stdout.write(`Running scale scenario units=${size} ...\n`);
    const result = await runScenario({
      repoRoot,
      size,
      iterations,
      warmup,
      workdir,
      measureGitTransition,
      withFeedback
    });
    scenarios.push(result);
    process.stdout.write(`Completed units=${size}\n`);
  }

  const payload = {
    generated_at: new Date().toISOString(),
    sizes,
    iterations,
    warmup,
    with_feedback: withFeedback,
    scenarios
  };

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  process.stdout.write(`Wrote ${path.relative(repoRoot, outPath).replaceAll('\\', '/')}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
