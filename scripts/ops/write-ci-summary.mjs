#!/usr/bin/env node
/**
 * CI summary writer (GitHub Actions friendly).
 *
 * Reads key artifacts from `docs/eval/latest/` and prints a concise Markdown
 * summary for CI logs and/or for writing to `$GITHUB_STEP_SUMMARY`.
 *
 * Intended for use in `.github/workflows/*`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJsonIfExists(filePath) {
  if (!(await fileExists(filePath))) return undefined;
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

async function runNodeJson(args) {
  const res = await execFileAsync(process.execPath, args, {
    cwd: process.cwd(),
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      CI: '1'
    }
  });
  return JSON.parse(res.stdout);
}

function formatNum(value) {
  return Number.isFinite(value) ? Number(value).toFixed(6) : 'n/a';
}

function extractMacroRecall(scorecard, methodName) {
  const recall = scorecard?.methods?.[methodName]?.macro?.recall_at_k;
  if (!recall) return undefined;
  return recall.current;
}

function extractWorstTagRecallDrop(scorecard, methodName) {
  const tags = scorecard?.methods?.[methodName]?.tags ?? {};
  let worst = undefined;
  for (const [tagName, tag] of Object.entries(tags)) {
    const drop = tag?.metrics?.recall_at_k?.drop;
    if (!Number.isFinite(drop)) continue;
    if (!worst || drop > worst.drop) {
      worst = { tag: tagName, drop };
    }
  }
  return worst;
}

async function main() {
  const repoRoot = process.cwd();
  const latestDir = path.resolve(repoRoot, 'docs/eval/latest');
  const summaryPath = process.env.GITHUB_STEP_SUMMARY ?? '';

  const adoption = await readJsonIfExists(path.join(latestDir, 'adoption-check.json'));

  const suiteScorecards = {
    core: await readJsonIfExists(path.join(latestDir, 'retrieval-scorecard.core.json')),
    solo: await readJsonIfExists(path.join(latestDir, 'retrieval-scorecard.solo.json')),
    productivity: await readJsonIfExists(
      path.join(latestDir, 'retrieval-scorecard.productivity.json')
    ),
    failure: await readJsonIfExists(path.join(latestDir, 'retrieval-scorecard.failure.json'))
  };

  const perf = await readJsonIfExists(path.join(latestDir, 'perf-bench.json'));

  let frontmatterFindings = undefined;
  try {
    const frontmatter = await runNodeJson(['scripts/docs/check-frontmatter.mjs', '--json']);
    frontmatterFindings = Array.isArray(frontmatter.findings)
      ? frontmatter.findings.length
      : undefined;
  } catch {
    frontmatterFindings = undefined;
  }

  const lines = [];
  lines.push('## CI Evidence Summary');
  lines.push('');

  lines.push('### Adoption');
  if (adoption?.metrics) {
    lines.push(`- ok: \`${adoption.ok ? 'PASS' : 'FAIL'}\``);
    lines.push(`- iterations total: \`${adoption.metrics.iterations_total}\``);
    lines.push(`- retrieval feedback events: \`${adoption.metrics.feedback_events}\``);
    lines.push(`- task sessions total: \`${adoption.metrics.task_sessions_total}\``);
    lines.push(`- task completion rate: \`${formatNum(adoption.metrics.task_completion_rate)}\``);
  } else {
    lines.push('- (missing) `docs/eval/latest/adoption-check.json`');
  }
  lines.push('');

  lines.push('### Retrieval (Macro Recall@k)');
  lines.push('');
  lines.push('| Suite | Package | Semsearch |');
  lines.push('| --- | ---: | ---: |');
  for (const [suiteName, scorecard] of Object.entries(suiteScorecards)) {
    if (!scorecard) continue;
    const pkg = extractMacroRecall(scorecard, 'package');
    const sem = extractMacroRecall(scorecard, 'semsearch');
    lines.push(`| ${suiteName} | ${formatNum(pkg)} | ${formatNum(sem)} |`);
  }
  lines.push('');

  lines.push('### Retrieval (Worst Per-Tag Recall Drop)');
  lines.push('');
  lines.push('| Suite | Package (tag, drop) | Semsearch (tag, drop) |');
  lines.push('| --- | --- | --- |');
  for (const [suiteName, scorecard] of Object.entries(suiteScorecards)) {
    if (!scorecard) continue;
    const pkg = extractWorstTagRecallDrop(scorecard, 'package');
    const sem = extractWorstTagRecallDrop(scorecard, 'semsearch');
    const pkgText = pkg ? `\`${pkg.tag}\` (${formatNum(pkg.drop)})` : 'n/a';
    const semText = sem ? `\`${sem.tag}\` (${formatNum(sem.drop)})` : 'n/a';
    lines.push(`| ${suiteName} | ${pkgText} | ${semText} |`);
  }
  lines.push('');

  lines.push('### Docs');
  lines.push('');
  lines.push(
    `- frontmatter findings: \`${frontmatterFindings !== undefined ? String(frontmatterFindings) : 'n/a'}\``
  );
  lines.push('');

  if (Array.isArray(perf?.operations)) {
    const opByName = Object.fromEntries(perf.operations.map((op) => [op?.name, op]));
    const check = opByName.check?.stats?.p95_ms;
    const pkg = opByName.ctx_package_hybrid_v2?.stats?.p95_ms;
    const adaptivePkg = opByName.ctx_package_adaptive_v1?.stats?.p95_ms;
    const adaptiveV2Pkg = opByName.ctx_package_adaptive_v2?.stats?.p95_ms;
    const semsearchRank =
      opByName.ctx_semsearch_rank?.stats?.p95_ms ?? opByName.ctx_semsearch?.stats?.p95_ms;
    const semsearchMaterialize =
      opByName.ctx_semsearch_materialize?.stats?.p95_ms ?? opByName.ctx_semsearch?.stats?.p95_ms;
    lines.push('### Perf Bench (p95)');
    lines.push('');
    lines.push(`- check: \`${formatNum(check)}ms\``);
    lines.push(`- ctx_package_hybrid_v2: \`${formatNum(pkg)}ms\``);
    lines.push(`- ctx_package_adaptive_v1: \`${formatNum(adaptivePkg)}ms\``);
    lines.push(`- ctx_package_adaptive_v2: \`${formatNum(adaptiveV2Pkg)}ms\``);
    lines.push(`- ctx_semsearch_rank: \`${formatNum(semsearchRank)}ms\``);
    lines.push(`- ctx_semsearch_materialize: \`${formatNum(semsearchMaterialize)}ms\``);
    lines.push('');
  }

  const payload = `${lines.join('\n')}\n`;
  if (summaryPath) {
    await fs.appendFile(summaryPath, payload, 'utf8');
  } else {
    process.stdout.write(payload);
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
