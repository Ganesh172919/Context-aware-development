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
    outMd: 'docs/eval/latest/baseline-dashboard.md',
    artifactOnly: false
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
    if (token === '--artifact-only') {
      out.artifactOnly = true;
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
  const sanitized = raw.replace(/^\uFEFF/, '');
  return JSON.parse(sanitized);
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

function toPosixPath(input) {
  return input.replaceAll('\\', '/');
}

function asErrorMessage(error) {
  if (!error) return 'Unknown error';
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'object' && typeof error.message === 'string') return error.message;
  return String(error);
}

function makeMissingArtifact(relPath, hint, details) {
  return {
    path: toPosixPath(relPath),
    hint,
    ...(details ? { details } : {})
  };
}

function formatNum(value) {
  return Number.isFinite(value) ? Number(value).toFixed(6) : String(value);
}

function formatMs(value) {
  return Number.isFinite(value) ? `${Math.round(Number(value))}ms` : '(missing)';
}

function formatMb(value) {
  return Number.isFinite(value) ? `${Math.round(Number(value))}MB` : '(missing)';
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

function summarizeScaleReport(report) {
  const scenarios = [];
  for (const scenario of report?.scenarios ?? []) {
    if (!scenario || typeof scenario !== 'object') continue;
    const units = Number(scenario.units);
    if (!Number.isFinite(units)) continue;
    const operations = {};
    for (const [name, op] of Object.entries(scenario.operations ?? {})) {
      operations[name] = {
        latency_p95_ms: op?.latency_ms?.p95_ms ?? undefined,
        rss_p95_mb: op?.rss_mb?.p95_mb ?? undefined
      };
    }
    scenarios.push({
      units,
      ...(typeof scenario.cache_hit === 'boolean' ? { cache_hit: scenario.cache_hit } : {}),
      operations
    });
  }

  return {
    sizes: Array.isArray(report?.sizes) ? report.sizes : undefined,
    iterations: report?.iterations ?? undefined,
    warmup: report?.warmup ?? undefined,
    scenarios: scenarios.sort((a, b) => a.units - b.units)
  };
}

function summarizePerfReport(report) {
  if (!report || !Array.isArray(report.operations)) return undefined;
  const operations = {};
  for (const op of report.operations) {
    if (!op || typeof op !== 'object' || typeof op.name !== 'string') continue;
    operations[op.name] = {
      latency_p95_ms: op?.stats?.p95_ms ?? undefined,
      rss_p95_mb: op?.rss_mb?.p95_mb ?? undefined
    };
  }
  return {
    iterations: report.iterations ?? undefined,
    warmup: report.warmup ?? undefined,
    operations
  };
}

function summarizeGoalDoctor(report) {
  if (!report || typeof report !== 'object') return undefined;
  const summary = report.summary ?? {};
  return {
    generated_at: typeof report.generated_at === 'string' ? report.generated_at : undefined,
    summary: {
      active_goals_total: summary.active_goals_total ?? undefined,
      active_missing_related_context: summary.active_missing_related_context ?? undefined,
      active_broken_related_context_links: summary.active_broken_related_context_links ?? undefined,
      active_linked_context_overdue: summary.active_linked_context_overdue ?? undefined
    }
  };
}

function summarizeCognitionGraphStats(report) {
  if (!report || typeof report !== 'object') return undefined;
  const graph = report.graph ?? {};
  const metrics = report.metrics ?? {};
  const coverage = metrics.coverage ?? {};
  const hotspots = Array.isArray(metrics.hotspots)
    ? metrics.hotspots.slice(0, 5).map((entry) => ({
        id: entry?.id,
        type: entry?.type,
        total_degree: entry?.total_degree
      }))
    : [];
  return {
    nodes: graph.nodes ?? undefined,
    edges: graph.edges ?? undefined,
    orphan_context_count: Array.isArray(metrics.orphan_context_ids)
      ? metrics.orphan_context_ids.length
      : undefined,
    coverage: {
      components_with_context: coverage.components_with_context ?? undefined,
      components_total: coverage.components_total ?? undefined,
      active_goals_with_context: coverage.active_goals_with_context ?? undefined,
      active_goals_total: coverage.active_goals_total ?? undefined
    },
    edge_counts: metrics.edge_counts ?? {},
    hotspots
  };
}

function summarizeFeedbackCalibration(report) {
  if (!report || typeof report !== 'object') return undefined;
  const metrics = report.metrics ?? {};
  return {
    events: report.events ?? undefined,
    auc_accepted_outranks_rejected: metrics.auc_accepted_outranks_rejected ?? undefined,
    brier_score: metrics.brier_score ?? undefined
  };
}

function summarizeTaskPlanSample(report) {
  if (!report || typeof report !== 'object') return undefined;
  const summary = report.summary ?? {};
  return {
    family: report.family ?? undefined,
    steps: Array.isArray(report.steps) ? report.steps.length : undefined,
    summary: {
      pre_steps: summary.pre_steps ?? undefined,
      action_steps: summary.action_steps ?? undefined,
      post_steps: summary.post_steps ?? undefined,
      checklist_items: summary.checklist_items ?? undefined,
      evidence_hooks: summary.evidence_hooks ?? undefined
    }
  };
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
    if (payload.adoption.missing_artifact) {
      lines.push(`- status: \`MISSING\``);
      lines.push(`- artifact: \`${payload.adoption.missing_artifact}\``);
      if (payload.adoption.hint) {
        lines.push(`- hint: \`${payload.adoption.hint}\``);
      }
      if (payload.adoption.error) {
        lines.push(`- note: \`${payload.adoption.error}\``);
      }
    } else {
      lines.push(`- ok: \`${payload.adoption.ok ? 'PASS' : 'FAIL'}\``);
    }
    if (payload.adoption.metrics) {
      lines.push(`- iterations total: \`${payload.adoption.metrics.iterations_total}\``);
      lines.push(`- retrieval feedback events: \`${payload.adoption.metrics.feedback_events}\``);
      lines.push(`- task sessions total: \`${payload.adoption.metrics.task_sessions_total}\``);
      lines.push(
        `- task completion rate: \`${formatNum(payload.adoption.metrics.task_completion_rate)}\``
      );
    } else if (payload.adoption.error) {
      lines.push(`- error: \`${payload.adoption.error}\``);
    }
    lines.push('');
  }

  lines.push('## Local Verify');
  lines.push('');
  if (payload.local_verify?.bench) {
    const s = payload.local_verify.bench.summary ?? {};
    lines.push(
      `- bench: median \`${Math.round(s.median_ms)}ms\`, p95 \`${Math.round(s.p95_ms)}ms\`, failures \`${s.fail_runs}/${payload.local_verify.bench.runs}\``
    );
  } else if (payload.local_verify?.perf) {
    const ops = payload.local_verify.perf.operations ?? {};
    const semsearchRank =
      ops.ctx_semsearch_rank?.latency_p95_ms ?? ops.ctx_semsearch?.latency_p95_ms;
    const semsearchMaterialize =
      ops.ctx_semsearch_materialize?.latency_p95_ms ?? ops.ctx_semsearch?.latency_p95_ms;
    lines.push(
      `- perf bench: hybrid-v2 p95 \`${formatMs(ops.ctx_package_hybrid_v2?.latency_p95_ms)}\`, semsearch rank p95 \`${formatMs(semsearchRank)}\`, semsearch materialize p95 \`${formatMs(semsearchMaterialize)}\`, check p95 \`${formatMs(ops.check?.latency_p95_ms)}\``
    );
  } else {
    lines.push(
      '- bench: (missing) run `node scripts/ops/bench-local-verify.mjs` or `npm run perf:bench`'
    );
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

  lines.push('## Goal Doctor');
  lines.push('');
  if (payload.goal_doctor) {
    lines.push(`- report: \`${payload.goal_doctor.report_file}\``);
    const s = payload.goal_doctor.summary ?? {};
    lines.push(`- active goals: \`${s.active_goals_total}\``);
    lines.push(`- missing related_context: \`${s.active_missing_related_context}\``);
    lines.push(`- broken related_context links: \`${s.active_broken_related_context_links}\``);
    lines.push(`- overdue linked context: \`${s.active_linked_context_overdue}\``);
  } else {
    lines.push(
      '- goal doctor: (missing) run `node dist/cli.js goal doctor --json --out docs/eval/latest/goal-doctor.json`'
    );
  }
  lines.push('');

  lines.push('## Cognition');
  lines.push('');
  if (payload.cognition) {
    lines.push(`- graph nodes: \`${payload.cognition.nodes}\``);
    lines.push(`- graph edges: \`${payload.cognition.edges}\``);
    lines.push(`- orphan context: \`${payload.cognition.orphan_context_count}\``);
    lines.push(
      `- component coverage: \`${payload.cognition.coverage.components_with_context}/${payload.cognition.coverage.components_total}\``
    );
    lines.push(
      `- suggestion related edges: \`${payload.cognition.edge_counts?.SUG_DRAFT_RELATED ?? 0}\``
    );
  } else {
    lines.push(
      '- cognition graph stats: (missing) run `node dist/cli.js graph stats --json > docs/eval/latest/cognition-graph.stats.json`'
    );
  }
  if (payload.feedback_calibration) {
    lines.push(
      `- feedback calibration: auc=\`${formatNum(payload.feedback_calibration.auc_accepted_outranks_rejected)}\`, brier=\`${formatNum(payload.feedback_calibration.brier_score)}\`, events=\`${payload.feedback_calibration.events}\``
    );
  } else {
    lines.push(
      '- feedback calibration: (missing) run `node dist/cli.js ctx feedback eval --json --out docs/eval/latest/feedback-calibration.json`'
    );
  }
  if (payload.task_plan_sample) {
    lines.push(
      `- task plan sample: family=\`${payload.task_plan_sample.family}\`, steps=\`${payload.task_plan_sample.steps}\`, pre/action/post=\`${payload.task_plan_sample.summary.pre_steps}/${payload.task_plan_sample.summary.action_steps}/${payload.task_plan_sample.summary.post_steps}\``
    );
  } else {
    lines.push(
      '- task plan sample: (missing) run `node dist/cli.js plan task --task "Refresh evidence validation pipeline" --json --out docs/eval/latest/task-plan.sample.json`'
    );
  }
  lines.push('');

  lines.push('## Scale (if present)');
  lines.push('');
  if (payload.scale) {
    lines.push(`- report: \`${payload.scale.report_file}\``);
    if (payload.scale_regression) {
      lines.push(
        `- regression: \`${payload.scale_regression.ok ? 'PASS' : 'FAIL'}\`, failures: \`${payload.scale_regression.failures}\`, thresholds: latency<=\`${payload.scale_regression.thresholds.latency_multiplier}x\`, rss<=\`${payload.scale_regression.thresholds.rss_multiplier}x\``
      );
    }
    lines.push('');
    lines.push(
      '| Units | Package (hybrid-v2) p95 | Semsearch Rank p95 | Semsearch Materialize p95 | Check p95 | Semsearch Rank RSS p95 |'
    );
    lines.push('| ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const scenario of payload.scale.scenarios ?? []) {
      const ops = scenario.operations ?? {};
      const semsearchRankLatency =
        ops.ctx_semsearch_rank?.latency_p95_ms ?? ops.ctx_semsearch?.latency_p95_ms;
      const semsearchMaterializeLatency =
        ops.ctx_semsearch_materialize?.latency_p95_ms ?? ops.ctx_semsearch?.latency_p95_ms;
      const semsearchRankRss = ops.ctx_semsearch_rank?.rss_p95_mb ?? ops.ctx_semsearch?.rss_p95_mb;
      lines.push(
        `| ${scenario.units} | ${formatMs(ops.ctx_package_hybrid_v2?.latency_p95_ms)} | ${formatMs(semsearchRankLatency)} | ${formatMs(semsearchMaterializeLatency)} | ${formatMs(ops.check?.latency_p95_ms)} | ${formatMb(semsearchRankRss)} |`
      );
    }
  } else {
    lines.push('- scale: (missing) run `npm run perf:scale:smoke`');
  }
  lines.push('');

  if (payload.retrieval?.suites) {
    lines.push('## Retrieval');
    lines.push('');
    lines.push(
      '| Suite | Package Recall@k (current) | Semsearch Recall@k (current) | Tags (package) | Tags (semsearch) |'
    );
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const [suiteName, suite] of Object.entries(payload.retrieval.suites)) {
      const pkgRecall = suite?.methods?.package?.macro?.recall_at_k?.current;
      const semRecall = suite?.methods?.semsearch?.macro?.recall_at_k?.current;
      const pkgTags = suite?.methods?.package?.tags
        ? Object.keys(suite.methods.package.tags).length
        : 0;
      const semTags = suite?.methods?.semsearch?.tags
        ? Object.keys(suite.methods.semsearch.tags).length
        : 0;
      lines.push(
        `| ${suiteName} | ${formatNum(pkgRecall)} | ${formatNum(semRecall)} | ${pkgTags} | ${semTags} |`
      );
    }
    lines.push('');
  }

  lines.push('## Docs');
  lines.push('');
  const findings =
    payload.docs.frontmatter_findings === null || payload.docs.frontmatter_findings === undefined
      ? '(missing)'
      : String(payload.docs.frontmatter_findings);
  lines.push(`- frontmatter findings: \`${findings}\``);
  if (payload.docs.frontmatter_error) {
    lines.push(`- frontmatter error: \`${payload.docs.frontmatter_error}\``);
  }
  lines.push('');

  if (Array.isArray(payload.missing_artifacts) && payload.missing_artifacts.length > 0) {
    lines.push('## Missing Artifacts');
    lines.push('');
    for (const missing of payload.missing_artifacts) {
      lines.push(`- \`${missing.path}\`: ${missing.hint}`);
    }
    lines.push('');
  }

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

  const missingArtifacts = [];

  const adoptionArtifact = 'docs/eval/latest/adoption-check.json';
  let adoption;
  const adoptionFromArtifact = await readJsonIfExists(path.resolve(repoRoot, adoptionArtifact));
  if (adoptionFromArtifact) {
    adoption = adoptionFromArtifact;
  } else if (args.artifactOnly) {
    missingArtifacts.push(
      makeMissingArtifact(adoptionArtifact, 'Run `npm run adoption:check` to generate it.')
    );
    adoption = {
      ok: false,
      missing_artifact: adoptionArtifact,
      hint: 'Run `npm run adoption:check` to generate it.'
    };
  } else {
    try {
      const res = await runNode([
        'scripts/ops/check-adoption-signals.mjs',
        '--json',
        '--snapshot',
        'docs/eval/adoption/adoption-snapshot.v1.json'
      ]);
      adoption = JSON.parse(res.stdout);
    } catch (error) {
      const details = asErrorMessage(error);
      missingArtifacts.push(
        makeMissingArtifact(
          adoptionArtifact,
          'Run `npm run adoption:check` to generate it.',
          details
        )
      );
      adoption = {
        ok: false,
        missing_artifact: adoptionArtifact,
        hint: 'Run `npm run adoption:check` to generate it.',
        error: details
      };
    }
  }

  const docsFrontmatterArtifact = 'docs/eval/latest/docs-frontmatter.json';
  const docsFrontmatter = await readJsonIfExists(path.resolve(repoRoot, docsFrontmatterArtifact));
  let frontmatterFindings = null;
  let frontmatterError;
  if (docsFrontmatter) {
    frontmatterFindings = Array.isArray(docsFrontmatter.findings)
      ? docsFrontmatter.findings.length
      : null;
  } else if (args.artifactOnly) {
    missingArtifacts.push(
      makeMissingArtifact(
        docsFrontmatterArtifact,
        'Run `npm run evidence:refresh` to generate docs-frontmatter artifact.'
      )
    );
  } else {
    try {
      const res = await runNode(['scripts/docs/check-frontmatter.mjs', '--json']);
      const payload = JSON.parse(res.stdout);
      frontmatterFindings = Array.isArray(payload.findings) ? payload.findings.length : null;
    } catch (error) {
      const details = asErrorMessage(error);
      frontmatterError = details;
      missingArtifacts.push(
        makeMissingArtifact(
          docsFrontmatterArtifact,
          'Run `npm run evidence:refresh` to generate docs-frontmatter artifact.',
          details
        )
      );
      frontmatterFindings = null;
    }
  }

  const stability =
    (await readJsonIfExists(path.resolve(repoRoot, 'docs/eval/latest/stability-baseline.json'))) ??
    (await readJsonIfExists(path.resolve(repoRoot, 'docs/eval/baselines/stability-baseline.json')));

  const perfArtifact = 'docs/eval/latest/perf-bench.json';
  const perfBenchRaw = await readJsonIfExists(path.resolve(repoRoot, perfArtifact));
  if (!perfBenchRaw) {
    missingArtifacts.push(
      makeMissingArtifact(perfArtifact, 'Run `npm run perf:bench` to generate it.')
    );
  }
  const perfBench = summarizePerfReport(perfBenchRaw);

  const goalDoctorArtifact = 'docs/eval/latest/goal-doctor.json';
  const goalDoctorRaw = await readJsonIfExists(path.resolve(repoRoot, goalDoctorArtifact));
  if (!goalDoctorRaw) {
    missingArtifacts.push(
      makeMissingArtifact(
        goalDoctorArtifact,
        'Run `node dist/cli.js goal doctor --json --out docs/eval/latest/goal-doctor.json` to generate it.'
      )
    );
  }
  const goalDoctor = summarizeGoalDoctor(goalDoctorRaw);

  const cognitionGraphStatsArtifact = 'docs/eval/latest/cognition-graph.stats.json';
  const cognitionGraphStatsRaw = await readJsonIfExists(
    path.resolve(repoRoot, cognitionGraphStatsArtifact)
  );
  if (!cognitionGraphStatsRaw) {
    missingArtifacts.push(
      makeMissingArtifact(
        cognitionGraphStatsArtifact,
        'Run `node dist/cli.js graph stats --json > docs/eval/latest/cognition-graph.stats.json` to generate it.'
      )
    );
  }
  const cognitionGraphStats = summarizeCognitionGraphStats(cognitionGraphStatsRaw);

  const feedbackCalibrationArtifact = 'docs/eval/latest/feedback-calibration.json';
  const feedbackCalibrationRaw = await readJsonIfExists(
    path.resolve(repoRoot, feedbackCalibrationArtifact)
  );
  if (!feedbackCalibrationRaw) {
    missingArtifacts.push(
      makeMissingArtifact(
        feedbackCalibrationArtifact,
        'Run `node dist/cli.js ctx feedback eval --json --out docs/eval/latest/feedback-calibration.json` to generate it.'
      )
    );
  }
  const feedbackCalibration = summarizeFeedbackCalibration(feedbackCalibrationRaw);

  const taskPlanSampleArtifact = 'docs/eval/latest/task-plan.sample.json';
  const taskPlanSampleRaw = await readJsonIfExists(path.resolve(repoRoot, taskPlanSampleArtifact));
  if (!taskPlanSampleRaw) {
    missingArtifacts.push(
      makeMissingArtifact(
        taskPlanSampleArtifact,
        'Run `node dist/cli.js plan task --task "Refresh evidence validation pipeline" --json --out docs/eval/latest/task-plan.sample.json` to generate it.'
      )
    );
  }
  const taskPlanSample = summarizeTaskPlanSample(taskPlanSampleRaw);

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
    if (!scorecard) {
      missingArtifacts.push(
        makeMissingArtifact(
          scorecardPath,
          'Run `npm run retrieval:gate:recall` to generate scorecards.'
        )
      );
      continue;
    }
    retrievalSuites[suiteName] = {
      scorecard_file: scorecardPath.replaceAll('\\', '/'),
      methods: summarizeScorecard(scorecard)
    };
  }

  const scaleCandidates = [
    'docs/eval/latest/scale-bench.smoke.json',
    'docs/eval/latest/scale-bench.json',
    'docs/eval/latest/scale-bench.nightly.json'
  ];
  let scaleReport;
  let scaleReportFile;
  for (const relPath of scaleCandidates) {
    const json = await readJsonIfExists(path.resolve(repoRoot, relPath));
    if (!json) continue;
    scaleReport = json;
    scaleReportFile = relPath.replaceAll('\\', '/');
    break;
  }
  if (!scaleReport) {
    missingArtifacts.push(
      makeMissingArtifact(
        'docs/eval/latest/scale-bench.smoke.json',
        'Run `npm run perf:scale:smoke` to generate a scale artifact.'
      )
    );
  }

  const scaleRegressionRaw = await readJsonIfExists(
    path.resolve(repoRoot, 'docs/eval/latest/scale-regression-check.nightly.json')
  );
  const scaleRegression = scaleRegressionRaw
    ? {
        ok: Boolean(scaleRegressionRaw.ok),
        thresholds: scaleRegressionRaw.thresholds ?? {
          latency_multiplier: null,
          rss_multiplier: null
        },
        failures: Array.isArray(scaleRegressionRaw.checks)
          ? scaleRegressionRaw.checks.filter((check) => !check.ok).length
          : 0
      }
    : undefined;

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
      bench: localVerifyBench,
      perf: perfBench
    },
    stability,
    ...(goalDoctor
      ? {
          goal_doctor: {
            report_file: goalDoctorArtifact.replaceAll('\\', '/'),
            ...goalDoctor
          }
        }
      : {}),
    ...(cognitionGraphStats
      ? {
          cognition: {
            report_file: cognitionGraphStatsArtifact.replaceAll('\\', '/'),
            ...cognitionGraphStats
          }
        }
      : {}),
    ...(feedbackCalibration
      ? {
          feedback_calibration: {
            report_file: feedbackCalibrationArtifact.replaceAll('\\', '/'),
            ...feedbackCalibration
          }
        }
      : {}),
    ...(taskPlanSample
      ? {
          task_plan_sample: {
            report_file: taskPlanSampleArtifact.replaceAll('\\', '/'),
            ...taskPlanSample
          }
        }
      : {}),
    ...(scaleReport && scaleReportFile
      ? {
          scale: {
            report_file: scaleReportFile,
            ...summarizeScaleReport(scaleReport)
          },
          ...(scaleRegression ? { scale_regression: scaleRegression } : {})
        }
      : {}),
    retrieval: {
      suites: retrievalSuites
    },
    docs: {
      frontmatter_findings: frontmatterFindings,
      ...(frontmatterError ? { frontmatter_error: frontmatterError } : {})
    },
    ...(missingArtifacts.length > 0 ? { missing_artifacts: missingArtifacts } : {})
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
