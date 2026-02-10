#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

function parseArgs(argv) {
  const result = {
    baseline: 'docs/eval/baselines/retrieval-baseline.json',
    report: '',
    maxDrop: 0.03
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--baseline') {
      result.baseline = argv[i + 1] ?? '';
      i++;
      continue;
    }
    if (token === '--report') {
      result.report = argv[i + 1] ?? '';
      i++;
      continue;
    }
    if (token === '--max-drop') {
      const parsed = Number.parseFloat(argv[i + 1] ?? '');
      result.maxDrop = parsed;
      i++;
      continue;
    }
  }
  return result;
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

function formatMetric(value) {
  return Number.isFinite(value) ? value.toFixed(6) : String(value);
}

function ensureFiniteMetric(methodName, metricName, value) {
  if (!Number.isFinite(value)) {
    throw new Error(
      `Invalid metric ${methodName}.${metricName}: ${String(value)} (expected finite number)`
    );
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.report) {
    throw new Error('Missing --report <path>');
  }
  if (!Number.isFinite(args.maxDrop) || args.maxDrop < 0) {
    throw new Error(`Invalid --max-drop ${String(args.maxDrop)}; expected a non-negative number`);
  }

  const baselinePath = path.resolve(process.cwd(), args.baseline);
  const reportPath = path.resolve(process.cwd(), args.report);

  const baseline = await readJson(baselinePath);
  const report = await readJson(reportPath);

  const methods = ['package', 'semsearch'];
  const metrics = ['precision_at_k', 'recall_at_k', 'mrr_at_k'];
  const failures = [];

  for (const method of methods) {
    const baselineMethod = baseline?.[method];
    if (!baselineMethod) continue;

    const reportMethod = report?.[method];
    if (!reportMethod) {
      failures.push(`Missing method "${method}" in report`);
      continue;
    }

    for (const metric of metrics) {
      const baseValue = baselineMethod?.macro?.[metric];
      const currentValue = reportMethod?.macro?.[metric];
      try {
        ensureFiniteMetric(method, metric, baseValue);
        ensureFiniteMetric(method, metric, currentValue);
      } catch (err) {
        failures.push(err instanceof Error ? err.message : String(err));
        continue;
      }

      const drop = baseValue - currentValue;
      if (drop > args.maxDrop) {
        failures.push(
          `${method}.${metric} regressed by ${drop.toFixed(6)} (baseline=${formatMetric(baseValue)}, current=${formatMetric(currentValue)}, max_drop=${args.maxDrop.toFixed(6)})`
        );
      } else {
        process.stdout.write(
          `OK ${method}.${metric}: baseline=${formatMetric(baseValue)} current=${formatMetric(currentValue)} drop=${drop.toFixed(6)}\n`
        );
      }
    }
  }

  if (failures.length > 0) {
    process.stderr.write('Retrieval regression check failed:\n');
    for (const failure of failures) {
      process.stderr.write(`- ${failure}\n`);
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(
    `Retrieval regression check passed (max allowed drop: ${args.maxDrop.toFixed(6)}).\n`
  );
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
