#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';

const execFileAsync = promisify(execFile);

function parseArgs(argv) {
  const out = {
    runs: 20,
    output: 'docs/eval/latest/stability-baseline.json',
    tests: [],
    timeoutMs: 120000
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--runs') {
      out.runs = Number.parseInt(argv[i + 1] ?? '', 10);
      i++;
      continue;
    }
    if (token === '--output') {
      out.output = argv[i + 1] ?? '';
      i++;
      continue;
    }
    if (token === '--test') {
      const testFile = argv[i + 1];
      if (testFile) out.tests.push(testFile);
      i++;
      continue;
    }
    if (token === '--timeout-ms') {
      out.timeoutMs = Number.parseInt(argv[i + 1] ?? '', 10);
      i++;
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

async function runVitest(repoRoot, tests, timeoutMs) {
  const vitestBin = path.resolve(repoRoot, 'node_modules', 'vitest', 'vitest.mjs');
  const args = [vitestBin, 'run', ...tests, '--silent'];
  await execFileAsync(process.execPath, args, {
    cwd: repoRoot,
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      CI: '1'
    }
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!Number.isFinite(args.runs) || args.runs <= 0) {
    throw new Error(`Invalid --runs ${String(args.runs)}; expected a positive integer`);
  }
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0) {
    throw new Error(`Invalid --timeout-ms ${String(args.timeoutMs)}; expected a positive integer`);
  }

  const repoRoot = process.cwd();
  const tests = args.tests.length > 0 ? args.tests : ['test/contextSuggestion.test.ts'];
  const outputPath = path.resolve(repoRoot, args.output);
  const results = [];

  for (let run = 1; run <= args.runs; run++) {
    const started = performance.now();
    try {
      await runVitest(repoRoot, tests, args.timeoutMs);
      const durationMs = Math.round(performance.now() - started);
      results.push({ run, ok: true, duration_ms: durationMs });
      process.stdout.write(`PASS run ${run}/${args.runs} (${durationMs}ms)\n`);
    } catch (error) {
      const durationMs = Math.round(performance.now() - started);
      const err = error;
      const stderr =
        err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string'
          ? err.stderr
          : '';
      const stdout =
        err && typeof err === 'object' && 'stdout' in err && typeof err.stdout === 'string'
          ? err.stdout
          : '';
      const message = stderr.trim() || stdout.trim() || String(error);
      results.push({ run, ok: false, duration_ms: durationMs, error: message });
      process.stderr.write(`FAIL run ${run}/${args.runs} (${durationMs}ms)\n`);
      process.stderr.write(`${message}\n`);
    }
  }

  const durations = results.map((result) => result.duration_ms);
  const failed = results.filter((result) => !result.ok);
  const payload = {
    generated_at: new Date().toISOString(),
    runs: args.runs,
    tests,
    timeout_ms: args.timeoutMs,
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

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  process.stdout.write(`Wrote ${path.relative(repoRoot, outputPath)}\n`);

  if (failed.length > 0) {
    process.exitCode = 1;
    return;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
