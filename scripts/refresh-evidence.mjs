#!/usr/bin/env node
/**
 * Evidence refresh orchestrator.
 *
 * Runs the release-evidence command chain in a single workflow and writes
 * `docs/eval/latest/evidence-manifest.json` linking artifacts to one git HEAD.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const npmExecPathFromEnv = process.env.npm_execpath;

function parseArgs(argv) {
  const out = {
    out: 'docs/eval/latest/evidence-manifest.json',
    topK: 10,
    perfIterations: 15,
    perfWarmup: 5,
    includeChangelogCheck: false,
    includeScale: false,
    includeBudgetCurve: false,
    quick: false
  };
  let perfIterationsProvided = false;
  let perfWarmupProvided = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--out') {
      out.out = argv[i + 1] ?? out.out;
      i += 1;
      continue;
    }
    if (token === '--top-k') {
      out.topK = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
      continue;
    }
    if (token === '--perf-iterations') {
      out.perfIterations = Number.parseInt(argv[i + 1] ?? '', 10);
      perfIterationsProvided = true;
      i += 1;
      continue;
    }
    if (token === '--perf-warmup') {
      out.perfWarmup = Number.parseInt(argv[i + 1] ?? '', 10);
      perfWarmupProvided = true;
      i += 1;
      continue;
    }
    if (token === '--include-changelog-check') {
      out.includeChangelogCheck = true;
      continue;
    }
    if (token === '--include-scale') {
      out.includeScale = true;
      continue;
    }
    if (token === '--include-budget-curve') {
      out.includeBudgetCurve = true;
      continue;
    }
    if (token === '--quick') {
      out.quick = true;
      continue;
    }
  }
  if (out.quick) {
    if (!perfIterationsProvided) out.perfIterations = 3;
    if (!perfWarmupProvided) out.perfWarmup = 1;
  }
  if (!Number.isFinite(out.topK) || out.topK <= 0) {
    throw new Error(`Invalid --top-k ${String(out.topK)}; expected a positive integer`);
  }
  if (!Number.isFinite(out.perfIterations) || out.perfIterations <= 0) {
    throw new Error(
      `Invalid --perf-iterations ${String(out.perfIterations)}; expected a positive integer`
    );
  }
  if (!Number.isFinite(out.perfWarmup) || out.perfWarmup < 0) {
    throw new Error(
      `Invalid --perf-warmup ${String(out.perfWarmup)}; expected a non-negative integer`
    );
  }
  return out;
}

async function runNpm(args) {
  const cwd = process.cwd();
  const maxBuffer = 64 * 1024 * 1024;
  const env = { ...process.env, CI: '1' };

  let result;
  if (npmExecPathFromEnv) {
    try {
      await fs.access(npmExecPathFromEnv);
      result = await execFileAsync(process.execPath, [npmExecPathFromEnv, ...args], {
        cwd,
        maxBuffer,
        env
      });
    } catch {
      // Fall back below.
    }
  }

  if (!result) {
    if (process.platform === 'win32') {
      result = await execFileAsync('cmd.exe', ['/d', '/s', '/c', 'npm', ...args], {
        cwd,
        maxBuffer,
        env
      });
    } else {
      result = await execFileAsync('npm', args, {
        cwd,
        maxBuffer,
        env
      });
    }
  }

  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

async function runNode(args, options = {}) {
  const result = await execFileAsync(process.execPath, args, {
    cwd: process.cwd(),
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: '1' },
    ...options
  });
  if (!options.silent) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  return result;
}

async function runCad(args, options = {}) {
  return runNode(['dist/cli.js', ...args], options);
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

async function readGeneratedAtIfAny(absolutePath) {
  if (!absolutePath.toLowerCase().endsWith('.json')) return undefined;
  try {
    const raw = await fs.readFile(absolutePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.generated_at === 'string') {
      return parsed.generated_at;
    }
  } catch {
    // Ignore parse issues.
  }
  return undefined;
}

async function collectArtifactMetadata(repoRoot, relPath) {
  const abs = path.resolve(repoRoot, relPath);
  const stat = await fs.stat(abs);
  const generatedAt = await readGeneratedAtIfAny(abs);
  return {
    path: relPath.replaceAll('\\', '/'),
    ...(generatedAt ? { generated_at: generatedAt } : {}),
    modified_at: stat.mtime.toISOString(),
    size_bytes: stat.size
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const checkOut = 'docs/eval/latest/check-summary.json';
  const docsFrontmatterOut = 'docs/eval/latest/docs-frontmatter.json';
  const goalDoctorOut = 'docs/eval/latest/goal-doctor.json';
  const graphOut = 'docs/eval/latest/cognition-graph.json';
  const graphStatsOut = 'docs/eval/latest/cognition-graph.stats.json';
  const feedbackCalibrationOut = 'docs/eval/latest/feedback-calibration.json';
  const planOut = 'docs/eval/latest/task-plan.sample.json';
  const commandLog = [];

  const pushCommand = (entry) => {
    commandLog.push({
      id: entry.id,
      command: entry.command,
      args: entry.args,
      artifacts: entry.artifacts
    });
  };

  process.stdout.write('==> npm run build\n');
  await runNpm(['run', 'build']);
  pushCommand({
    id: 'build',
    command: 'npm run build',
    args: {},
    artifacts: []
  });

  process.stdout.write('==> node dist/cli.js check --json\n');
  const checkResult = await runNode(['dist/cli.js', 'check', '--json'], { silent: true });
  await fs.mkdir(path.resolve(repoRoot, 'docs/eval/latest'), { recursive: true });
  await fs.writeFile(path.resolve(repoRoot, checkOut), `${checkResult.stdout.trim()}\n`, 'utf8');
  pushCommand({
    id: 'check',
    command: 'node dist/cli.js check --json',
    args: {},
    artifacts: [checkOut]
  });

  process.stdout.write('==> npm run docs:verify\n');
  await runNpm(['run', 'docs:verify']);
  pushCommand({
    id: 'docs_verify',
    command: 'npm run docs:verify',
    args: {},
    artifacts: []
  });

  process.stdout.write(
    `==> node scripts/docs/check-frontmatter.mjs --json > ${docsFrontmatterOut.replaceAll('\\', '/')}\n`
  );
  const docsFrontmatterResult = await runNode(['scripts/docs/check-frontmatter.mjs', '--json'], {
    silent: true
  });
  await fs.writeFile(
    path.resolve(repoRoot, docsFrontmatterOut),
    `${docsFrontmatterResult.stdout.trim()}\n`,
    'utf8'
  );
  pushCommand({
    id: 'docs_frontmatter',
    command: 'node scripts/docs/check-frontmatter.mjs --json',
    args: {},
    artifacts: [docsFrontmatterOut]
  });

  process.stdout.write(
    `==> node dist/cli.js goal doctor --json --out ${goalDoctorOut.replaceAll('\\', '/')}\n`
  );
  await runCad(['goal', 'doctor', '--json', '--out', goalDoctorOut], { silent: true });
  pushCommand({
    id: 'goal_doctor',
    command: `node dist/cli.js goal doctor --json --out ${goalDoctorOut.replaceAll('\\', '/')}`,
    args: {},
    artifacts: [goalDoctorOut]
  });

  process.stdout.write(
    `==> node dist/cli.js graph build --out ${graphOut.replaceAll('\\', '/')}\n`
  );
  await runCad(['graph', 'build', '--out', graphOut], { silent: true });
  pushCommand({
    id: 'graph_build',
    command: `node dist/cli.js graph build --out ${graphOut.replaceAll('\\', '/')}`,
    args: {},
    artifacts: [graphOut]
  });

  process.stdout.write('==> node dist/cli.js graph stats --json\n');
  const graphStatsResult = await runNode(['dist/cli.js', 'graph', 'stats', '--json'], {
    silent: true
  });
  await fs.writeFile(path.resolve(repoRoot, graphStatsOut), `${graphStatsResult.stdout.trim()}\n`, 'utf8');
  pushCommand({
    id: 'graph_stats',
    command: 'node dist/cli.js graph stats --json',
    args: {},
    artifacts: [graphStatsOut]
  });

  process.stdout.write(
    `==> node dist/cli.js ctx feedback eval --json --out ${feedbackCalibrationOut.replaceAll('\\', '/')}\n`
  );
  await runCad(
    ['ctx', 'feedback', 'eval', '--json', '--out', feedbackCalibrationOut],
    { silent: true }
  );
  pushCommand({
    id: 'feedback_calibration_eval',
    command: `node dist/cli.js ctx feedback eval --json --out ${feedbackCalibrationOut.replaceAll('\\', '/')}`,
    args: {},
    artifacts: [feedbackCalibrationOut]
  });

  process.stdout.write(
    `==> node dist/cli.js plan task --task \"Refresh evidence validation pipeline\" --json --out ${planOut.replaceAll('\\', '/')}\n`
  );
  await runCad(
    [
      'plan',
      'task',
      '--task',
      'Refresh evidence validation pipeline',
      '--json',
      '--out',
      planOut
    ],
    { silent: true }
  );
  pushCommand({
    id: 'plan_task_sample',
    command: `node dist/cli.js plan task --task "Refresh evidence validation pipeline" --json --out ${planOut.replaceAll('\\', '/')}`,
    args: {},
    artifacts: [planOut]
  });

  if (!args.quick) {
    process.stdout.write(
      `==> node scripts/run-retrieval-evals.mjs --mode both --top-k ${args.topK}\n`
    );
    await runNode([
      'scripts/run-retrieval-evals.mjs',
      '--mode',
      'both',
      '--top-k',
      String(args.topK)
    ]);
    pushCommand({
      id: 'ctx_eval_all',
      command: `node scripts/run-retrieval-evals.mjs --mode both --top-k ${args.topK}`,
      args: {
        mode: 'both',
        top_k: args.topK
      },
      artifacts: [
        'docs/eval/latest/retrieval-report.json',
        'docs/eval/latest/retrieval-report.solo.json',
        'docs/eval/latest/retrieval-report.productivity.json',
        'docs/eval/latest/retrieval-report.failure.json'
      ]
    });

    process.stdout.write('==> npm run retrieval:gate:recall\n');
    await runNpm(['run', 'retrieval:gate:recall']);
    pushCommand({
      id: 'retrieval_gate_recall',
      command: 'npm run retrieval:gate:recall',
      args: {
        max_drop: 0.03,
        min_package_recall: 0.8
      },
      artifacts: [
        'docs/eval/latest/retrieval-scorecard.core.json',
        'docs/eval/latest/retrieval-scorecard.solo.json',
        'docs/eval/latest/retrieval-scorecard.productivity.json',
        'docs/eval/latest/retrieval-scorecard.failure.json'
      ]
    });
  }

  process.stdout.write(
    `==> node dist/cli.js perf bench --iterations ${args.perfIterations} --warmup ${args.perfWarmup} --assert-p95 300 --json --out docs/eval/latest/perf-bench.json\n`
  );
  await runCad([
    'perf',
    'bench',
    '--iterations',
    String(args.perfIterations),
    '--warmup',
    String(args.perfWarmup),
    '--assert-p95',
    '300',
    '--json',
    '--out',
    'docs/eval/latest/perf-bench.json'
  ]);
  pushCommand({
    id: 'perf_bench',
    command: `node dist/cli.js perf bench --iterations ${args.perfIterations} --warmup ${args.perfWarmup} --assert-p95 300 --json --out docs/eval/latest/perf-bench.json`,
    args: {
      iterations: args.perfIterations,
      warmup: args.perfWarmup,
      assert_p95: 300
    },
    artifacts: ['docs/eval/latest/perf-bench.json']
  });

  if (!args.quick) {
    process.stdout.write('==> npm run adoption:snapshot\n');
    await runNpm(['run', 'adoption:snapshot']);
    pushCommand({
      id: 'adoption_snapshot',
      command: 'npm run adoption:snapshot',
      args: {},
      artifacts: ['docs/eval/latest/adoption-snapshot.v1.json']
    });
  }

  if (args.includeScale) {
    process.stdout.write('==> npm run perf:scale:smoke\n');
    await runNpm(['run', 'perf:scale:smoke']);
    pushCommand({
      id: 'scale_bench_smoke',
      command: 'npm run perf:scale:smoke',
      args: {},
      artifacts: ['docs/eval/latest/scale-bench.smoke.json']
    });
  }

  if (args.includeBudgetCurve) {
    const budgets = args.quick ? '1000,2000' : '1000,2000,4000,6000,8000';
    const budgetCurveOut = 'docs/eval/latest/context-budget-curve.json';
    process.stdout.write(
      `==> node scripts/ops/context-budget-curve.mjs --suite docs/eval/suites/retrieval-core.yml --budgets ${budgets} --strategy hybrid-v2 --top-k ${args.topK} --out ${budgetCurveOut}\n`
    );
    await runNode([
      'scripts/ops/context-budget-curve.mjs',
      '--suite',
      'docs/eval/suites/retrieval-core.yml',
      '--budgets',
      budgets,
      '--strategy',
      'hybrid-v2',
      '--top-k',
      String(args.topK),
      '--out',
      budgetCurveOut
    ]);
    pushCommand({
      id: 'context_budget_curve',
      command: `node scripts/ops/context-budget-curve.mjs --suite docs/eval/suites/retrieval-core.yml --budgets ${budgets} --strategy hybrid-v2 --top-k ${args.topK} --out ${budgetCurveOut}`,
      args: {
        suite: ['docs/eval/suites/retrieval-core.yml'],
        budgets,
        strategy: 'hybrid-v2',
        top_k: args.topK
      },
      artifacts: [budgetCurveOut]
    });
  }

  process.stdout.write('==> node scripts/ops/baseline-dashboard.mjs --artifact-only\n');
  await runNode(['scripts/ops/baseline-dashboard.mjs', '--artifact-only']);
  pushCommand({
    id: 'baseline_dashboard',
    command: 'node scripts/ops/baseline-dashboard.mjs --artifact-only',
    args: {},
    artifacts: [
      'docs/eval/latest/baseline-dashboard.json',
      'docs/eval/latest/baseline-dashboard.md'
    ]
  });

  if (!args.quick) {
    process.stdout.write(`==> node scripts/release-evidence.mjs --top-k ${args.topK}\n`);
    await runNode(['scripts/release-evidence.mjs', '--top-k', String(args.topK)]);
    pushCommand({
      id: 'release_evidence',
      command: `node scripts/release-evidence.mjs --top-k ${args.topK}`,
      args: {
        top_k: args.topK
      },
      artifacts: ['docs/eval/latest/release-evidence.json', 'docs/eval/latest/release-evidence.md']
    });
  } else {
    process.stdout.write('==> quick mode: skipping release-evidence aggregation\n');
  }

  if (args.includeChangelogCheck) {
    process.stdout.write('==> npm run changelog:evidence:check\n');
    await runNpm(['run', 'changelog:evidence:check']);
    pushCommand({
      id: 'changelog_evidence_check',
      command: 'npm run changelog:evidence:check',
      args: {},
      artifacts: []
    });
  }

  const head = await runGit(['rev-parse', 'HEAD']);
  const dirty = Boolean(await runGit(['status', '--porcelain']));
  if (!head) {
    throw new Error('Unable to resolve git HEAD for evidence manifest.');
  }

  const artifactPaths = Array.from(new Set(commandLog.flatMap((entry) => entry.artifacts))).sort(
    (a, b) => a.localeCompare(b)
  );
  const artifacts = [];
  for (const relPath of artifactPaths) {
    artifacts.push(await collectArtifactMetadata(repoRoot, relPath));
  }

  const manifest = {
    version: 'evidence-manifest.v1',
    generated_at: new Date().toISOString(),
    git: {
      head,
      dirty
    },
    environment: {
      node: process.version,
      platform: process.platform,
      release: os.release(),
      arch: process.arch
    },
    commands: commandLog,
    artifacts
  };

  const outPath = path.resolve(repoRoot, args.out);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  const manifestRel = path.relative(repoRoot, outPath).replaceAll('\\', '/');
  process.stdout.write(`Wrote ${manifestRel}\n`);
  process.stdout.write(`==> node dist/cli.js ops evidence verify --manifest ${manifestRel}\n`);
  await runCad(['ops', 'evidence', 'verify', '--manifest', manifestRel]);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
