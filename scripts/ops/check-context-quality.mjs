#!/usr/bin/env node
/**
 * Advisory context-quality gate.
 *
 * Reads `cad metrics --json` and compares quality signals against thresholds.
 * By default this is non-blocking (warnings only). Use `--enforce` to fail.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function parsePositiveInt(raw, flag) {
  const value = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${flag} ${String(raw)}; expected a non-negative integer`);
  }
  return value;
}

function parseArgs(argv) {
  const out = {
    maxOverdue: 0,
    maxGoalBrokenLinks: 0,
    maxDuplicateClusters: 0,
    json: false,
    outFile: undefined,
    enforce: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--max-overdue') {
      out.maxOverdue = parsePositiveInt(argv[i + 1], '--max-overdue');
      i += 1;
      continue;
    }
    if (token === '--max-goal-broken-links') {
      out.maxGoalBrokenLinks = parsePositiveInt(argv[i + 1], '--max-goal-broken-links');
      i += 1;
      continue;
    }
    if (token === '--max-duplicate-clusters') {
      out.maxDuplicateClusters = parsePositiveInt(argv[i + 1], '--max-duplicate-clusters');
      i += 1;
      continue;
    }
    if (token === '--json') {
      out.json = true;
      continue;
    }
    if (token === '--out') {
      out.outFile = argv[i + 1];
      i += 1;
      continue;
    }
    if (token === '--enforce') {
      out.enforce = true;
      continue;
    }
  }
  return out;
}

async function runNode(args, options = {}) {
  const result = await execFileAsync(process.execPath, args, {
    cwd: process.cwd(),
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      CAD_ERROR_FORMAT: 'json',
      ...(options.env ?? {})
    }
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? '')
  };
}

async function runCadMetricsJson() {
  const repoRoot = process.cwd();
  const distCli = path.resolve(repoRoot, 'dist', 'cli.js');
  try {
    await fs.access(distCli);
    return runNode([distCli, 'metrics', '--json']);
  } catch {
    const tsxCli = path.resolve(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    return runNode([tsxCli, 'src/cli.ts', 'metrics', '--json']);
  }
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function pickMetric(metricsJson, paths) {
  for (const pathList of paths) {
    let cursor = metricsJson;
    for (const key of pathList) {
      if (!cursor || typeof cursor !== 'object') {
        cursor = undefined;
        break;
      }
      cursor = cursor[key];
    }
    const num = numberOrNull(cursor);
    if (num !== null) return num;
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const res = await runCadMetricsJson();
  if (res.stderr.trim().length > 0 && !args.json) {
    process.stderr.write(res.stderr.trimEnd() + '\n');
  }

  let metricsJson;
  try {
    metricsJson = JSON.parse(res.stdout);
  } catch {
    throw new Error('Failed to parse `cad metrics --json` output.');
  }

  const overdue = pickMetric(metricsJson, [
    ['quality', 'review_backlog', 'overdue'],
    ['context', 'overdue_reviews', 'count']
  ]);
  const goalBroken = pickMetric(metricsJson, [
    ['quality', 'goal_doctor', 'active_broken_related_context_links'],
    ['goals', 'broken_related_context_links']
  ]);
  const duplicateClusters = pickMetric(metricsJson, [['quality', 'duplicates', 'cluster_count']]);

  const observed = {
    overdue_reviews: overdue,
    goal_broken_links: goalBroken,
    duplicate_clusters: duplicateClusters
  };

  const violations = [];
  if (overdue !== null && overdue > args.maxOverdue) {
    violations.push({
      metric: 'overdue_reviews',
      observed: overdue,
      max: args.maxOverdue
    });
  }
  if (goalBroken !== null && goalBroken > args.maxGoalBrokenLinks) {
    violations.push({
      metric: 'goal_broken_links',
      observed: goalBroken,
      max: args.maxGoalBrokenLinks
    });
  }
  if (duplicateClusters !== null && duplicateClusters > args.maxDuplicateClusters) {
    violations.push({
      metric: 'duplicate_clusters',
      observed: duplicateClusters,
      max: args.maxDuplicateClusters
    });
  }

  const ok = violations.length === 0;
  const payload = {
    version: 'context-quality-check.v1',
    generated_at: new Date().toISOString(),
    enforce: args.enforce,
    thresholds: {
      max_overdue: args.maxOverdue,
      max_goal_broken_links: args.maxGoalBrokenLinks,
      max_duplicate_clusters: args.maxDuplicateClusters
    },
    observed,
    ok,
    violations
  };

  if (args.outFile) {
    const outPath = path.resolve(process.cwd(), args.outFile);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  if (args.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`Context quality: ${ok ? 'OK' : args.enforce ? 'FAIL' : 'WARN'}\n`);
    process.stdout.write(
      `Observed: overdue=${observed.overdue_reviews ?? 'missing'}, goal_broken_links=${observed.goal_broken_links ?? 'missing'}, duplicate_clusters=${observed.duplicate_clusters ?? 'missing'}\n`
    );
    if (!ok) {
      process.stdout.write('Violations:\n');
      for (const v of violations) {
        process.stdout.write(`- ${v.metric}: observed=${v.observed}, max=${v.max}\n`);
      }
    }
    if (args.outFile) {
      process.stdout.write(`Wrote ${args.outFile.replaceAll('\\', '/')}\n`);
    }
  }

  if (args.enforce && !ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
