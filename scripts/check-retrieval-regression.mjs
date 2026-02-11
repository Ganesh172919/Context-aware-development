#!/usr/bin/env node
/**
 * Retrieval regression gate (baseline comparison).
 *
 * Compares a retrieval evaluation report against a baseline and fails if key
 * metrics regress beyond configured thresholds. Optionally writes a compact
 * JSON scorecard for CI dashboards.
 *
 * Used by: `npm run retrieval:regression*`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

function parseArgs(argv) {
  const result = {
    baseline: 'docs/eval/baselines/retrieval-baseline.json',
    report: '',
    maxDrop: 0.03,
    tagMaxDrop: undefined,
    enforceTagMacro: false,
    scorecardOut: '',
    minPackageRecall: undefined,
    minSemsearchRecall: undefined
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
    if (token === '--tag-max-drop') {
      const parsed = Number.parseFloat(argv[i + 1] ?? '');
      result.tagMaxDrop = parsed;
      i++;
      continue;
    }
    if (token === '--enforce-tag-macro') {
      result.enforceTagMacro = true;
      continue;
    }
    if (token === '--scorecard-out') {
      result.scorecardOut = argv[i + 1] ?? '';
      i++;
      continue;
    }
    if (token === '--min-package-recall') {
      const parsed = Number.parseFloat(argv[i + 1] ?? '');
      result.minPackageRecall = parsed;
      i++;
      continue;
    }
    if (token === '--min-semsearch-recall') {
      const parsed = Number.parseFloat(argv[i + 1] ?? '');
      result.minSemsearchRecall = parsed;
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

async function writeJson(filePath, payload) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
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
  const tagMaxDrop = args.tagMaxDrop ?? args.maxDrop;
  if (!Number.isFinite(tagMaxDrop) || tagMaxDrop < 0) {
    throw new Error(`Invalid --tag-max-drop ${String(tagMaxDrop)}; expected a non-negative number`);
  }
  if (args.minPackageRecall !== undefined) {
    if (
      !Number.isFinite(args.minPackageRecall) ||
      args.minPackageRecall < 0 ||
      args.minPackageRecall > 1
    ) {
      throw new Error(
        `Invalid --min-package-recall ${String(args.minPackageRecall)}; expected 0..1`
      );
    }
  }
  if (args.minSemsearchRecall !== undefined) {
    if (
      !Number.isFinite(args.minSemsearchRecall) ||
      args.minSemsearchRecall < 0 ||
      args.minSemsearchRecall > 1
    ) {
      throw new Error(
        `Invalid --min-semsearch-recall ${String(args.minSemsearchRecall)}; expected 0..1`
      );
    }
  }

  const baselinePath = path.resolve(process.cwd(), args.baseline);
  const reportPath = path.resolve(process.cwd(), args.report);

  const baseline = await readJson(baselinePath);
  const report = await readJson(reportPath);

  const methods = ['package', 'semsearch'];
  const metrics = ['precision_at_k', 'recall_at_k', 'mrr_at_k'];
  const failures = [];
  const scorecard = {
    generated_at: new Date().toISOString(),
    baseline: path.relative(process.cwd(), baselinePath).replaceAll('\\', '/'),
    report: path.relative(process.cwd(), reportPath).replaceAll('\\', '/'),
    max_drop: args.maxDrop,
    tag_max_drop: tagMaxDrop,
    methods: {}
  };

  for (const method of methods) {
    const baselineMethod = baseline?.[method];
    if (!baselineMethod) continue;

    const reportMethod = report?.[method];
    if (!reportMethod) {
      failures.push(`Missing method "${method}" in report`);
      continue;
    }
    const methodScorecard = {
      macro: {},
      tags: {}
    };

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
      methodScorecard.macro[metric] = {
        baseline: baseValue,
        current: currentValue,
        drop
      };
    }

    if (args.enforceTagMacro) {
      const baselineTags = baselineMethod?.per_tag_macro ?? {};
      const reportTags = reportMethod?.per_tag_macro ?? {};
      for (const [tag, baselineTagMetrics] of Object.entries(baselineTags)) {
        const reportTagMetrics = reportTags?.[tag];
        if (!reportTagMetrics) {
          failures.push(`Missing per-tag macro "${method}.${tag}" in report`);
          continue;
        }
        for (const metric of metrics) {
          const baseValue = baselineTagMetrics?.[metric];
          const currentValue = reportTagMetrics?.[metric];
          try {
            ensureFiniteMetric(`${method}.${tag}`, metric, baseValue);
            ensureFiniteMetric(`${method}.${tag}`, metric, currentValue);
          } catch (err) {
            failures.push(err instanceof Error ? err.message : String(err));
            continue;
          }

          const drop = baseValue - currentValue;
          if (drop > tagMaxDrop) {
            failures.push(
              `${method}.${tag}.${metric} regressed by ${drop.toFixed(6)} (baseline=${formatMetric(baseValue)}, current=${formatMetric(currentValue)}, max_drop=${tagMaxDrop.toFixed(6)})`
            );
          } else {
            process.stdout.write(
              `OK ${method}.${tag}.${metric}: baseline=${formatMetric(baseValue)} current=${formatMetric(currentValue)} drop=${drop.toFixed(6)}\n`
            );
          }
          if (!methodScorecard.tags[tag]) {
            methodScorecard.tags[tag] = { metrics: {}, case_count: reportTagMetrics.case_count };
          }
          methodScorecard.tags[tag].metrics[metric] = {
            baseline: baseValue,
            current: currentValue,
            drop
          };
        }
      }
    }

    scorecard.methods[method] = methodScorecard;
  }

  if (args.minPackageRecall !== undefined) {
    const packageRecall = report?.package?.macro?.recall_at_k;
    try {
      ensureFiniteMetric('package', 'recall_at_k', packageRecall);
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err));
    }
    if (Number.isFinite(packageRecall)) {
      if (packageRecall < args.minPackageRecall) {
        failures.push(
          `package.recall_at_k below threshold (current=${formatMetric(packageRecall)}, min_required=${args.minPackageRecall.toFixed(6)})`
        );
      } else {
        process.stdout.write(
          `OK package.recall_at_k threshold: current=${formatMetric(packageRecall)} min_required=${args.minPackageRecall.toFixed(6)}\n`
        );
      }
    }
  }

  if (args.minSemsearchRecall !== undefined) {
    const semsearchRecall = report?.semsearch?.macro?.recall_at_k;
    try {
      ensureFiniteMetric('semsearch', 'recall_at_k', semsearchRecall);
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err));
    }
    if (Number.isFinite(semsearchRecall)) {
      if (semsearchRecall < args.minSemsearchRecall) {
        failures.push(
          `semsearch.recall_at_k below threshold (current=${formatMetric(semsearchRecall)}, min_required=${args.minSemsearchRecall.toFixed(6)})`
        );
      } else {
        process.stdout.write(
          `OK semsearch.recall_at_k threshold: current=${formatMetric(semsearchRecall)} min_required=${args.minSemsearchRecall.toFixed(6)}\n`
        );
      }
    }
  }

  if (failures.length > 0) {
    process.stderr.write('Retrieval regression check failed:\n');
    for (const failure of failures) {
      process.stderr.write(`- ${failure}\n`);
    }
    if (args.scorecardOut) {
      const scorecardOutPath = path.resolve(process.cwd(), args.scorecardOut);
      await writeJson(scorecardOutPath, scorecard);
      process.stderr.write(
        `Wrote scorecard ${path.relative(process.cwd(), scorecardOutPath).replaceAll('\\', '/')}\n`
      );
    }
    process.exitCode = 1;
    return;
  }

  const thresholdSummary = [
    args.minPackageRecall !== undefined
      ? `min package recall: ${args.minPackageRecall.toFixed(6)}`
      : null,
    args.minSemsearchRecall !== undefined
      ? `min semsearch recall: ${args.minSemsearchRecall.toFixed(6)}`
      : null
  ]
    .filter((item) => item !== null)
    .join(', ');
  process.stdout.write(
    `Retrieval regression check passed (max allowed drop: ${args.maxDrop.toFixed(6)}${args.enforceTagMacro ? `; tag max drop: ${tagMaxDrop.toFixed(6)}` : ''}${thresholdSummary ? `; ${thresholdSummary}` : ''}).\n`
  );
  if (args.scorecardOut) {
    const scorecardOutPath = path.resolve(process.cwd(), args.scorecardOut);
    await writeJson(scorecardOutPath, scorecard);
    process.stdout.write(
      `Wrote scorecard ${path.relative(process.cwd(), scorecardOutPath).replaceAll('\\', '/')}\n`
    );
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
