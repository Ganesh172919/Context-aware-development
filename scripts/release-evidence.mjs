#!/usr/bin/env node
/**
 * Release evidence generator (ops artifact).
 *
 * Aggregates the latest "quality gate" outputs (docs checks, adoption checks,
 * retrieval eval scorecards, perf benchmarks, pack verification, etc.) into a
 * structured JSON + Markdown report used during release review.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runNode(args, options = {}) {
  return execFileAsync(process.execPath, args, {
    cwd: process.cwd(),
    maxBuffer: 64 * 1024 * 1024,
    ...options
  });
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

function parseArgs(argv) {
  const out = {
    outJson: 'docs/eval/latest/release-evidence.json',
    outMd: 'docs/eval/latest/release-evidence.md',
    topK: 10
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
    if (token === '--top-k') {
      out.topK = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
      continue;
    }
  }
  if (!Number.isFinite(out.topK) || out.topK <= 0) {
    throw new Error(`Invalid --top-k ${String(out.topK)}; expected a positive integer`);
  }
  return out;
}

function formatNum(value) {
  return Number.isFinite(value) ? Number(value).toFixed(6) : String(value);
}

function markdown(payload) {
  const lines = [];
  lines.push('# Release Evidence Bundle');
  lines.push('');
  lines.push(`Generated at: ${payload.generated_at}`);
  lines.push(`Package version: ${payload.package_version}`);
  lines.push('');
  lines.push('## Adoption');
  lines.push('');
  lines.push(`- snapshot: \`${payload.adoption.snapshot_file}\``);
  lines.push(`- iterations total: \`${payload.adoption.metrics.iterations_total}\``);
  lines.push(`- retrieval feedback events: \`${payload.adoption.metrics.feedback_events}\``);
  lines.push(`- task sessions total: \`${payload.adoption.metrics.task_sessions_total}\``);
  lines.push(
    `- task completion rate: \`${formatNum(payload.adoption.metrics.task_completion_rate)}\``
  );
  lines.push('');
  lines.push('## Retrieval');
  lines.push('');
  lines.push('| Suite | Package Recall@k | Semsearch Recall@k | Package Zero-Hit Cases |');
  lines.push('| --- | ---: | ---: | ---: |');
  for (const [suiteName, suite] of Object.entries(payload.retrieval.suites)) {
    lines.push(
      `| ${suiteName} | ${formatNum(suite.package_recall_at_k)} | ${formatNum(suite.semsearch_recall_at_k)} | ${suite.package_zero_hit_cases} |`
    );
  }
  lines.push('');
  lines.push('## Docs');
  lines.push('');
  lines.push(`- frontmatter findings: \`${payload.docs.frontmatter_findings}\``);
  lines.push('');
  lines.push('## Pack');
  lines.push('');
  lines.push(`- pack verify: \`${payload.pack.ok ? 'PASS' : 'FAIL'}\``);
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

  await runNode(['dist/cli.js', '--version']).catch(async () => {
    throw new Error('Missing dist/cli.js. Run `npm run build` before `npm run release:evidence`.');
  });
  const adoptionCheck = await runNode([
    'scripts/ops/check-adoption-signals.mjs',
    '--json',
    '--snapshot',
    'docs/eval/adoption/adoption-snapshot.v1.json'
  ]);
  const adoption = JSON.parse(adoptionCheck.stdout);

  await runNode([
    'scripts/run-retrieval-evals.mjs',
    '--mode',
    'both',
    '--top-k',
    String(args.topK)
  ]);
  await runNode([
    'scripts/check-retrieval-regression.mjs',
    '--baseline',
    'docs/eval/baselines/retrieval-baseline.json',
    '--report',
    'docs/eval/latest/retrieval-report.json',
    '--max-drop',
    '0.03',
    '--min-package-recall',
    '0.8'
  ]);
  await runNode([
    'scripts/check-retrieval-regression.mjs',
    '--baseline',
    'docs/eval/baselines/retrieval-solo-baseline.json',
    '--report',
    'docs/eval/latest/retrieval-report.solo.json',
    '--max-drop',
    '0.03',
    '--min-package-recall',
    '0.8',
    '--enforce-tag-macro'
  ]);
  await runNode([
    'scripts/check-retrieval-regression.mjs',
    '--baseline',
    'docs/eval/baselines/retrieval-productivity-baseline.json',
    '--report',
    'docs/eval/latest/retrieval-report.productivity.json',
    '--max-drop',
    '0.03',
    '--min-package-recall',
    '0.8',
    '--enforce-tag-macro'
  ]);
  await runNode([
    'scripts/check-retrieval-regression.mjs',
    '--baseline',
    'docs/eval/baselines/retrieval-failure-baseline.json',
    '--report',
    'docs/eval/latest/retrieval-report.failure.json',
    '--max-drop',
    '0.03',
    '--min-package-recall',
    '0.8',
    '--enforce-tag-macro'
  ]);

  const frontmatterCheck = await runNode(['scripts/docs/check-frontmatter.mjs', '--json']);
  const frontmatter = JSON.parse(frontmatterCheck.stdout);

  await runNode(['scripts/verify-pack.mjs']);

  const packageJson = await readJson(path.resolve(repoRoot, 'package.json'));
  const coreReport = await readJson(
    path.resolve(repoRoot, 'docs/eval/latest/retrieval-report.json')
  );
  const soloReport = await readJson(
    path.resolve(repoRoot, 'docs/eval/latest/retrieval-report.solo.json')
  );
  const productivityReport = await readJson(
    path.resolve(repoRoot, 'docs/eval/latest/retrieval-report.productivity.json')
  );
  const failureReport = await readJson(
    path.resolve(repoRoot, 'docs/eval/latest/retrieval-report.failure.json')
  );

  const payload = {
    generated_at: new Date().toISOString(),
    package_version: packageJson.version,
    adoption: {
      snapshot_file: 'docs/eval/adoption/adoption-snapshot.v1.json',
      metrics: adoption.metrics,
      thresholds: adoption.thresholds,
      ok: adoption.ok
    },
    retrieval: {
      suites: {
        core: {
          package_recall_at_k: coreReport?.package?.macro?.recall_at_k ?? 0,
          semsearch_recall_at_k: coreReport?.semsearch?.macro?.recall_at_k ?? 0,
          package_zero_hit_cases: (coreReport?.package?.zero_hit_case_ids ?? []).length
        },
        solo: {
          package_recall_at_k: soloReport?.package?.macro?.recall_at_k ?? 0,
          semsearch_recall_at_k: soloReport?.semsearch?.macro?.recall_at_k ?? 0,
          package_zero_hit_cases: (soloReport?.package?.zero_hit_case_ids ?? []).length
        },
        productivity: {
          package_recall_at_k: productivityReport?.package?.macro?.recall_at_k ?? 0,
          semsearch_recall_at_k: productivityReport?.semsearch?.macro?.recall_at_k ?? 0,
          package_zero_hit_cases: (productivityReport?.package?.zero_hit_case_ids ?? []).length
        },
        failure_modes: {
          package_recall_at_k: failureReport?.package?.macro?.recall_at_k ?? 0,
          semsearch_recall_at_k: failureReport?.semsearch?.macro?.recall_at_k ?? 0,
          package_zero_hit_cases: (failureReport?.package?.zero_hit_case_ids ?? []).length
        }
      },
      max_drop: 0.03,
      min_package_recall: 0.8,
      top_k: args.topK
    },
    docs: {
      frontmatter_findings: Array.isArray(frontmatter.findings) ? frontmatter.findings.length : -1
    },
    pack: {
      ok: true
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
