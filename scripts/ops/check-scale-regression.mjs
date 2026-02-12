#!/usr/bin/env node
/**
 * Scale benchmark regression checker.
 *
 * Compares a scale benchmark report against a committed baseline and fails when
 * p95 latency or p95 RSS exceeds multiplier thresholds.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

function parseArgs(argv) {
  const out = {
    baseline: '',
    report: '',
    latencyMultiplier: 1.5,
    rssMultiplier: 1.3,
    json: false,
    outPath: ''
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--baseline') {
      out.baseline = argv[i + 1] ?? '';
      i += 1;
      continue;
    }
    if (token === '--report') {
      out.report = argv[i + 1] ?? '';
      i += 1;
      continue;
    }
    if (token === '--latency-multiplier') {
      out.latencyMultiplier = Number.parseFloat(argv[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (token === '--rss-multiplier') {
      out.rssMultiplier = Number.parseFloat(argv[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (token === '--json') {
      out.json = true;
      continue;
    }
    if (token === '--out') {
      out.outPath = argv[i + 1] ?? '';
      i += 1;
    }
  }

  if (!out.baseline) throw new Error('Missing --baseline <file>');
  if (!out.report) throw new Error('Missing --report <file>');
  if (!Number.isFinite(out.latencyMultiplier) || out.latencyMultiplier <= 0) {
    throw new Error(
      `Invalid --latency-multiplier ${String(out.latencyMultiplier)}; expected a positive number`
    );
  }
  if (!Number.isFinite(out.rssMultiplier) || out.rssMultiplier <= 0) {
    throw new Error(
      `Invalid --rss-multiplier ${String(out.rssMultiplier)}; expected a positive number`
    );
  }
  return out;
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

function indexScenarios(payload) {
  const map = new Map();
  for (const scenario of payload?.scenarios ?? []) {
    if (!scenario || typeof scenario !== 'object') continue;
    const units = Number(scenario.units);
    if (!Number.isFinite(units)) continue;
    map.set(units, scenario);
  }
  return map;
}

function compareMetric(options) {
  const baseline = Number(options.baseline);
  const current = Number(options.current);
  if (!Number.isFinite(baseline) || baseline <= 0) {
    return {
      ok: false,
      reason: `invalid baseline value ${String(options.baseline)}`
    };
  }
  if (!Number.isFinite(current) || current < 0) {
    return {
      ok: false,
      reason: `invalid current value ${String(options.current)}`
    };
  }
  const threshold = baseline * options.multiplier;
  return {
    ok: current <= threshold,
    threshold
  };
}

function buildChecks(options) {
  const checks = [];
  const baselineByUnits = indexScenarios(options.baseline);
  const reportByUnits = indexScenarios(options.report);

  for (const [units, baselineScenario] of baselineByUnits.entries()) {
    const reportScenario = reportByUnits.get(units);
    if (!reportScenario) {
      checks.push({
        ok: false,
        units,
        operation: '(scenario)',
        metric: 'presence',
        message: `Missing scenario for units=${units}`
      });
      continue;
    }

    const baselineOps = baselineScenario.operations ?? {};
    const reportOps = reportScenario.operations ?? {};
    for (const operationName of Object.keys(baselineOps).sort((a, b) => a.localeCompare(b))) {
      const baselineOp = baselineOps[operationName];
      const reportOp = reportOps[operationName];
      if (!reportOp) {
        checks.push({
          ok: false,
          units,
          operation: operationName,
          metric: 'presence',
          message: `Missing operation ${operationName} for units=${units}`
        });
        continue;
      }

      const latency = compareMetric({
        baseline: baselineOp?.latency_ms?.p95_ms,
        current: reportOp?.latency_ms?.p95_ms,
        multiplier: options.latencyMultiplier
      });
      checks.push({
        ok: latency.ok,
        units,
        operation: operationName,
        metric: 'latency_p95_ms',
        baseline: baselineOp?.latency_ms?.p95_ms ?? null,
        current: reportOp?.latency_ms?.p95_ms ?? null,
        threshold: latency.threshold ?? null,
        multiplier: options.latencyMultiplier,
        ...(latency.reason ? { message: latency.reason } : {})
      });

      const rss = compareMetric({
        baseline: baselineOp?.rss_mb?.p95_mb,
        current: reportOp?.rss_mb?.p95_mb,
        multiplier: options.rssMultiplier
      });
      checks.push({
        ok: rss.ok,
        units,
        operation: operationName,
        metric: 'rss_p95_mb',
        baseline: baselineOp?.rss_mb?.p95_mb ?? null,
        current: reportOp?.rss_mb?.p95_mb ?? null,
        threshold: rss.threshold ?? null,
        multiplier: options.rssMultiplier,
        ...(rss.reason ? { message: rss.reason } : {})
      });
    }
  }

  return checks;
}

function renderText(payload) {
  const lines = [];
  lines.push(`Scale regression: ${payload.ok ? 'PASS' : 'FAIL'}`);
  lines.push(
    `Multipliers: latency<=${payload.thresholds.latency_multiplier}x, rss<=${payload.thresholds.rss_multiplier}x`
  );
  const failures = payload.checks.filter((check) => !check.ok);
  if (failures.length === 0) {
    lines.push(`Checks: ${payload.checks.length} passed`);
    return `${lines.join('\n')}\n`;
  }
  lines.push(`Failures: ${failures.length}/${payload.checks.length}`);
  for (const failure of failures) {
    lines.push(
      `- units=${failure.units}, op=${failure.operation}, metric=${failure.metric}, baseline=${String(failure.baseline)}, current=${String(failure.current)}, threshold=${String(failure.threshold)}${failure.message ? ` (${failure.message})` : ''}`
    );
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const baselinePath = path.resolve(process.cwd(), args.baseline);
  const reportPath = path.resolve(process.cwd(), args.report);

  const baseline = await readJson(baselinePath);
  const report = await readJson(reportPath);
  const checks = buildChecks({
    baseline,
    report,
    latencyMultiplier: args.latencyMultiplier,
    rssMultiplier: args.rssMultiplier
  });

  const payload = {
    generated_at: new Date().toISOString(),
    baseline: path.relative(process.cwd(), baselinePath).replaceAll('\\', '/'),
    report: path.relative(process.cwd(), reportPath).replaceAll('\\', '/'),
    thresholds: {
      latency_multiplier: args.latencyMultiplier,
      rss_multiplier: args.rssMultiplier
    },
    checks,
    ok: checks.every((check) => check.ok)
  };

  if (args.outPath) {
    const outFile = path.resolve(process.cwd(), args.outPath);
    await fs.mkdir(path.dirname(outFile), { recursive: true });
    await fs.writeFile(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  if (args.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(renderText(payload));
  }

  if (!payload.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
