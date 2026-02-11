#!/usr/bin/env node
/**
 * Test stability runner.
 *
 * Runs one or more tests repeatedly and records timing + pass/fail rates,
 * then compares against a baseline to catch flaky tests or runtime regressions.
 *
 * Used by: `npm run test:stability`
 */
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
    timeoutMs: 120000,
    baseline: '',
    enforceTrend: false,
    maxFailRate: 0,
    maxMedianMultiplier: 1.2,
    maxP95Multiplier: 1.25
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
    if (token === '--baseline') {
      out.baseline = argv[i + 1] ?? '';
      i++;
      continue;
    }
    if (token === '--enforce-trend') {
      out.enforceTrend = true;
      continue;
    }
    if (token === '--max-fail-rate') {
      out.maxFailRate = Number.parseFloat(argv[i + 1] ?? '');
      i++;
      continue;
    }
    if (token === '--max-median-multiplier') {
      out.maxMedianMultiplier = Number.parseFloat(argv[i + 1] ?? '');
      i++;
      continue;
    }
    if (token === '--max-p95-multiplier') {
      out.maxP95Multiplier = Number.parseFloat(argv[i + 1] ?? '');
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

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!Number.isFinite(args.runs) || args.runs <= 0) {
    throw new Error(`Invalid --runs ${String(args.runs)}; expected a positive integer`);
  }
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0) {
    throw new Error(`Invalid --timeout-ms ${String(args.timeoutMs)}; expected a positive integer`);
  }
  if (!Number.isFinite(args.maxFailRate) || args.maxFailRate < 0 || args.maxFailRate > 1) {
    throw new Error(`Invalid --max-fail-rate ${String(args.maxFailRate)}; expected 0..1`);
  }
  if (!Number.isFinite(args.maxMedianMultiplier) || args.maxMedianMultiplier <= 0) {
    throw new Error(
      `Invalid --max-median-multiplier ${String(args.maxMedianMultiplier)}; expected a positive number`
    );
  }
  if (!Number.isFinite(args.maxP95Multiplier) || args.maxP95Multiplier <= 0) {
    throw new Error(
      `Invalid --max-p95-multiplier ${String(args.maxP95Multiplier)}; expected a positive number`
    );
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

  if (args.baseline) {
    const baselinePath = path.resolve(repoRoot, args.baseline);
    let baseline;
    try {
      baseline = await readJson(baselinePath);
    } catch (error) {
      if (args.enforceTrend) {
        throw new Error(
          `Unable to read baseline ${path.relative(repoRoot, baselinePath).replaceAll('\\', '/')}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      baseline = undefined;
    }
    if (baseline && typeof baseline === 'object') {
      const baselineSummary = baseline.summary ?? {};
      const failRate = args.runs === 0 ? 0 : failed.length / args.runs;
      const baselineFailRate =
        Number.isFinite(baselineSummary.fail_runs) &&
        Number.isFinite(baseline.runs) &&
        baseline.runs > 0
          ? baselineSummary.fail_runs / baseline.runs
          : 0;
      const medianThreshold =
        Number.isFinite(baselineSummary.median_ms) && baselineSummary.median_ms > 0
          ? baselineSummary.median_ms * args.maxMedianMultiplier
          : undefined;
      const p95Threshold =
        Number.isFinite(baselineSummary.p95_ms) && baselineSummary.p95_ms > 0
          ? baselineSummary.p95_ms * args.maxP95Multiplier
          : undefined;

      const trendFailures = [];
      if (failRate > args.maxFailRate) {
        trendFailures.push(
          `fail_rate=${failRate.toFixed(4)} exceeds max_fail_rate=${args.maxFailRate.toFixed(4)}`
        );
      }
      if (failRate > baselineFailRate) {
        trendFailures.push(
          `fail_rate worsened from baseline (${baselineFailRate.toFixed(4)} -> ${failRate.toFixed(4)})`
        );
      }
      if (medianThreshold !== undefined && payload.summary.median_ms > medianThreshold) {
        trendFailures.push(
          `median_ms=${payload.summary.median_ms} exceeds threshold=${medianThreshold.toFixed(2)}`
        );
      }
      if (p95Threshold !== undefined && payload.summary.p95_ms > p95Threshold) {
        trendFailures.push(
          `p95_ms=${payload.summary.p95_ms} exceeds threshold=${p95Threshold.toFixed(2)}`
        );
      }

      payload.trend = {
        baseline_file: path.relative(repoRoot, baselinePath).replaceAll('\\', '/'),
        baseline_fail_rate: baselineFailRate,
        current_fail_rate: failRate,
        max_fail_rate: args.maxFailRate,
        max_median_multiplier: args.maxMedianMultiplier,
        max_p95_multiplier: args.maxP95Multiplier,
        failures: trendFailures
      };
    }
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  process.stdout.write(`Wrote ${path.relative(repoRoot, outputPath)}\n`);

  if (failed.length > 0) {
    process.exitCode = 1;
    return;
  }
  if (args.enforceTrend && payload.trend && payload.trend.failures.length > 0) {
    process.stderr.write('Stability trend check failed:\n');
    for (const failure of payload.trend.failures) {
      process.stderr.write(`- ${failure}\n`);
    }
    process.exitCode = 1;
    return;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
