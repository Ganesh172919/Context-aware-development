#!/usr/bin/env node
/**
 * Benchmark `npm run local:verify` (ops artifact).
 *
 * Runs the full local verification workflow multiple times and records timing
 * samples to establish a baseline for CI/regression monitoring.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

function parseArgs(argv) {
  const out = {
    runs: 3,
    warmupRuns: 0,
    noCache: false,
    outFile: 'docs/eval/latest/bench-local-verify.json'
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--runs') {
      out.runs = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
      continue;
    }
    if (token === '--warmup') {
      out.warmupRuns = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
      continue;
    }
    if (token === '--no-cache') {
      out.noCache = true;
      continue;
    }
    if (token === '--out') {
      out.outFile = argv[i + 1] ?? out.outFile;
      i += 1;
      continue;
    }
  }

  return out;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const index = Math.max(0, Math.min(sorted.length - 1, rank));
  return sorted[index];
}

function runLocalVerify(noCache) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const args = [path.resolve(process.cwd(), 'scripts', 'local-verify.mjs')];
    if (noCache) args.push('--no-cache');

    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: {
        ...process.env,
        CI: '1'
      }
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      const durationMs = Math.round(performance.now() - started);
      resolve({ code: code ?? 1, durationMs });
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!Number.isFinite(args.runs) || args.runs <= 0) {
    throw new Error(`Invalid --runs ${String(args.runs)}; expected a positive integer`);
  }
  if (!Number.isFinite(args.warmupRuns) || args.warmupRuns < 0) {
    throw new Error(`Invalid --warmup ${String(args.warmupRuns)}; expected a non-negative integer`);
  }

  const repoRoot = process.cwd();
  const results = [];

  for (let i = 1; i <= args.warmupRuns; i += 1) {
    process.stdout.write(`\nWarmup ${i}/${args.warmupRuns}\n`);
    const { code, durationMs } = await runLocalVerify(args.noCache);
    results.push({ run: `warmup-${i}`, ok: code === 0, duration_ms: durationMs });
    if (code !== 0) {
      process.stderr.write(`Warmup failed (exit code ${String(code)}). Continuing.\n`);
    }
  }

  for (let i = 1; i <= args.runs; i += 1) {
    process.stdout.write(`\nBenchmark run ${i}/${args.runs}\n`);
    const { code, durationMs } = await runLocalVerify(args.noCache);
    results.push({ run: i, ok: code === 0, duration_ms: durationMs });
    process.stdout.write(
      `${code === 0 ? 'PASS' : 'FAIL'} run ${i}/${args.runs} (${durationMs}ms)\n`
    );
  }

  const measured = results.filter((item) => typeof item.run === 'number');
  const durations = measured.map((item) => item.duration_ms);
  const failed = measured.filter((item) => !item.ok);

  const payload = {
    generated_at: new Date().toISOString(),
    command: `node scripts/local-verify.mjs${args.noCache ? ' --no-cache' : ''}`,
    runs: args.runs,
    warmup_runs: args.warmupRuns,
    no_cache: args.noCache,
    summary: {
      pass_runs: args.runs - failed.length,
      fail_runs: failed.length,
      min_ms: durations.length > 0 ? Math.min(...durations) : 0,
      median_ms: median(durations),
      p95_ms: percentile(durations, 95),
      max_ms: durations.length > 0 ? Math.max(...durations) : 0
    },
    results
  };

  const outPath = path.resolve(repoRoot, args.outFile);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  process.stdout.write(`Wrote ${path.relative(repoRoot, outPath).replaceAll('\\', '/')}\n`);

  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
