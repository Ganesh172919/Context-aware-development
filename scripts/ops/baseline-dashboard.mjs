#!/usr/bin/env node
/**
 * Baseline dashboard generator (ops artifact).
 *
 * Aggregates the latest evaluation artifacts (retrieval, perf, docs health,
 * adoption checks) into a single JSON + Markdown "dashboard" for quick review.
 *
 * Typical output:
 * - `docs/eval/latest/baseline-dashboard.json`
 * - `docs/eval/latest/baseline-dashboard.md`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function parseArgs(argv) {
  const out = {
    outJson: 'docs/eval/latest/baseline-dashboard.json',
    outMd: 'docs/eval/latest/baseline-dashboard.md'
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--out-json') {
      out.outJson = argv[i + 1] ?? out.outJson;
      i += 1;
      continue;
    }
    if (token === '--out-md') {
      out.outMd = argv[i + 1] ?? out.outMd;
      i += 1;
      continue;
    }
  }

  return out;
}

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

async function runNode(args, options = {}) {
  return execFileAsync(process.execPath, args, {
    cwd: process.cwd(),
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      CI: '1'
    },
    ...options
  });
}

async function runGit(args) {
  try {
    const res = await execFileAsync('git', args, {
      cwd: process.cwd(),
      maxBuffer: 8 * 1024 * 1024
    });
    return res.stdout.trim();
  } catch {
    return '';
  }
}

function formatNum(value) {
  return Number.isFinite(value) ? Number(value).toFixed(6) : String(value);
}

function summarizeScorecard(scorecard) {
  const methods = scorecard?.methods ?? {};
  const out = {};
  for (const methodName of ['package', 'semsearch']) {
    const method = methods?.[methodName];
    if (!method) continue;
    const macro = method.macro ?? {};
    const tags = method.tags ?? {};
    const tagSummaries = {};
    for (const [tagName, tag] of Object.entries(tags)) {
      const recall = tag?.metrics?.recall_at_k;
      if (!recall) continue;
      tagSummaries[tagName] = {
        case_count: tag.case_count,
        recall_at_k: {
          baseline: recall.baseline,
          current: recall.current,
          drop: recall.drop
        }
      };
    }

    out[methodName] = {
      macro: {
        precision_at_k: macro?.precision_at_k ?? undefined,
        recall_at_k: macro?.recall_at_k ?? undefined,
        mrr_at_k: macro?.mrr_at_k ?? undefined
      },
      tags: tagSummaries
    };
  }
  return out;
}

function markdown(payload) {
  const lines = [];
  lines.push('# Baseline Dashboard');
  lines.push('');
  lines.push(`Generated at: ${payload.generated_at}`);
  if (payload.git?.head) {
    lines.push(`Git HEAD: \`${payload.git.head}\`${payload.git.dirty ? ' (dirty)' : ''}`);
  }
  lines.push('');

  if (payload.adoption) {
    lines.push('## Adoption');
    lines.push('');
    lines.push(`- ok: \`${payload.adoption.ok ? 'PASS' : 'FAIL'}\``);
    lines.push(`- iterations total: \`${payload.adoption.metrics.iterations_total}\``);
    lines.push(`- retrieval feedback events: \`${payload.adoption.metrics.feedback_events}\``);
    lines.push(`- task sessions total: \`${payload.adoption.metrics.task_sessions_total}\``);
    lines.push(`- task completion rate: \`${formatNum(payload.adoption.metrics.task_completion_rate)}\``);
    lines.push('');
  }

  lines.push('## Local Verify');
  lines.push('');
  if (payload.local_verify?.bench) {
    const s = payload.local_verify.bench.summary ?? {};
    lines.push(
      `- bench: median \`${Math.round(s.median_ms)}ms\`, p95 \`${Math.round(s.p95_ms)}ms\`, failures \`${s.fail_runs}/${payload.local_verify.bench.runs}\``
    );
  } else {
    lines.push('- bench: (missing) run `node scripts/ops/bench-local-verify.mjs`');
  }
  lines.push('');

  if (payload.stability) {
    lines.push('## Stability');
    lines.push('');
    const s = payload.stability.summary ?? {};
    lines.push(
      `- runs: \`${payload.stability.runs}\`, failures: \`${s.fail_runs}/${payload.stability.runs}\`, median: \`${Math.round(s.median_ms)}ms\`, p95: \`${Math.round(s.p95_ms)}ms\``
    );
    lines.push('');
  }

  if (payload.retrieval?.suites) {
    lines.push('## Retrieval');
    lines.push('');
    lines.push('| Suite | Package Recall@k (current) | Semsearch Recall@k (current) | Tags (package) | Tags (semsearch) |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const [suiteName, suite] of Object.entries(payload.retrieval.suites)) {
      const pkgRecall = suite?.methods?.package?.macro?.recall_at_k?.current;
      const semRecall = suite?.methods?.semsearch?.macro?.recall_at_k?.current;
      const pkgTags = suite?.methods?.package?.tags ? Object.keys(suite.methods.package.tags).length : 0;
      const semTags = suite?.methods?.semsearch?.tags ? Object.keys(suite.methods.semsearch.tags).length : 0;
      lines.push(
        `| ${suiteName} | ${formatNum(pkgRecall)} | ${formatNum(semRecall)} | ${pkgTags} | ${semTags} |`
      );
    }
    lines.push('');
  }

  lines.push('## Docs');
  lines.push('');
  lines.push(`- frontmatter findings: \`${payload.docs.frontmatter_findings}\``);
  lines.push('');

  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();

  const outJsonPath = path.resolve(repoRoot, args.outJson);
  const outMdPath = path.resolve(repoRoot, args.outMd);
  await fs.mkdir(path.dirname(outJsonPath), { recursive: true });
  await fs.mkdir(path.dirname(outMdPath), { recursive: true });

  const head = await runGit(['rev-parse', 'HEAD']);
  const status = await runGit(['status', '--porcelain']);

  let adoption;
  try {
    const res = await runNode([
      'scripts/ops/check-adoption-signals.mjs',
      '--json',
      '--snapshot',
      'docs/eval/adoption/adoption-snapshot.v1.json'
    ]);
    adoption = JSON.parse(res.stdout);
  } catch (error) {
    adoption = {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }

  let frontmatterFindings = -1;
  try {
    const res = await runNode(['scripts/docs/check-frontmatter.mjs', '--json']);
    const payload = JSON.parse(res.stdout);
    frontmatterFindings = Array.isArray(payload.findings) ? payload.findings.length : -1;
  } catch {
    frontmatterFindings = -1;
  }

  const stability =
    (await readJsonIfExists(path.resolve(repoRoot, 'docs/eval/latest/stability-baseline.json'))) ??
    (await readJsonIfExists(path.resolve(repoRoot, 'docs/eval/baselines/stability-baseline.json')));

  const localVerifyBench = await readJsonIfExists(
    path.resolve(repoRoot, 'docs/eval/latest/bench-local-verify.json')
  );

  const suiteScorecards = {
    core: 'docs/eval/latest/retrieval-scorecard.core.json',
    solo: 'docs/eval/latest/retrieval-scorecard.solo.json',
    productivity: 'docs/eval/latest/retrieval-scorecard.productivity.json',
    failure: 'docs/eval/latest/retrieval-scorecard.failure.json'
  };
  const retrievalSuites = {};
  for (const [suiteName, scorecardPath] of Object.entries(suiteScorecards)) {
    const full = path.resolve(repoRoot, scorecardPath);
    const scorecard = await readJsonIfExists(full);
    if (!scorecard) continue;
    retrievalSuites[suiteName] = {
      scorecard_file: scorecardPath.replaceAll('\\', '/'),
      methods: summarizeScorecard(scorecard)
    };
  }

  const payload = {
    generated_at: new Date().toISOString(),
    git: head
      ? {
          head,
          dirty: Boolean(status)
        }
      : undefined,
    adoption,
    local_verify: {
      bench: localVerifyBench
    },
    stability,
    retrieval: {
      suites: retrievalSuites
    },
    docs: {
      frontmatter_findings: frontmatterFindings
    }
  };

  await fs.writeFile(outJsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await fs.writeFile(outMdPath, markdown(payload), 'utf8');
  process.stdout.write(`Wrote ${path.relative(repoRoot, outJsonPath).replaceAll('\\', '/')}\n`);
  process.stdout.write(`Wrote ${path.relative(repoRoot, outMdPath).replaceAll('\\', '/')}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
