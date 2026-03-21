#!/usr/bin/env node
/**
 * Deterministic retrieval regression runner for a single suite.
 *
 * Refreshes the suite report via `cad ctx eval`, then runs the baseline check
 * against the freshly generated artifact so scorecards never depend on stale
 * reports already present in `docs/eval/latest`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

const SUITE_CONFIG = {
  core: {
    evalSuite: 'docs/eval/suites/retrieval-core.yml',
    report: 'docs/eval/latest/retrieval-report.json',
    baseline: 'docs/eval/baselines/retrieval-baseline.json',
    scorecard: 'docs/eval/latest/retrieval-scorecard.core.json',
    enforceTagMacro: false
  },
  solo: {
    evalSuite: 'docs/eval/suites/retrieval-solo-workflows.yml',
    report: 'docs/eval/latest/retrieval-report.solo.json',
    baseline: 'docs/eval/baselines/retrieval-solo-baseline.json',
    scorecard: 'docs/eval/latest/retrieval-scorecard.solo.json',
    enforceTagMacro: true
  },
  productivity: {
    evalSuite: 'docs/eval/suites/retrieval-productivity.yml',
    report: 'docs/eval/latest/retrieval-report.productivity.json',
    baseline: 'docs/eval/baselines/retrieval-productivity-baseline.json',
    scorecard: 'docs/eval/latest/retrieval-scorecard.productivity.json',
    enforceTagMacro: true
  },
  failure: {
    evalSuite: 'docs/eval/suites/retrieval-failure-modes.yml',
    report: 'docs/eval/latest/retrieval-report.failure.json',
    baseline: 'docs/eval/baselines/retrieval-failure-baseline.json',
    scorecard: 'docs/eval/latest/retrieval-scorecard.failure.json',
    enforceTagMacro: true
  }
};

function parseArgs(argv) {
  const out = {
    suite: 'core',
    mode: 'both',
    topK: 10,
    minPackageRecall: undefined,
    minSemsearchRecall: undefined
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--suite') {
      out.suite = argv[i + 1] ?? out.suite;
      i += 1;
      continue;
    }
    if (token === '--mode') {
      out.mode = argv[i + 1] ?? out.mode;
      i += 1;
      continue;
    }
    if (token === '--top-k') {
      out.topK = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
      continue;
    }
    if (token === '--min-package-recall') {
      out.minPackageRecall = Number.parseFloat(argv[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (token === '--min-semsearch-recall') {
      out.minSemsearchRecall = Number.parseFloat(argv[i + 1] ?? '');
      i += 1;
      continue;
    }

    const numericToken = Number.parseFloat(token);
    if (Number.isFinite(numericToken) && out.minPackageRecall === undefined) {
      out.minPackageRecall = numericToken;
    }
  }

  return out;
}

function runNodeScript(scriptPath, args, cwd) {
  execFileSync(process.execPath, [scriptPath, ...args], {
    cwd,
    stdio: 'inherit'
  });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!(args.suite in SUITE_CONFIG)) {
    throw new Error(
      `Invalid --suite ${args.suite}; expected ${Object.keys(SUITE_CONFIG).join('|')}`
    );
  }
  if (!['package', 'semsearch', 'both'].includes(args.mode)) {
    throw new Error(`Invalid --mode ${args.mode}; expected package|semsearch|both`);
  }
  if (!Number.isFinite(args.topK) || args.topK <= 0) {
    throw new Error(`Invalid --top-k ${String(args.topK)}; expected a positive integer`);
  }
  if (
    args.minPackageRecall !== undefined &&
    (!Number.isFinite(args.minPackageRecall) ||
      args.minPackageRecall < 0 ||
      args.minPackageRecall > 1)
  ) {
    throw new Error(
      `Invalid --min-package-recall ${String(args.minPackageRecall)}; expected 0..1`
    );
  }
  if (
    args.minSemsearchRecall !== undefined &&
    (!Number.isFinite(args.minSemsearchRecall) ||
      args.minSemsearchRecall < 0 ||
      args.minSemsearchRecall > 1)
  ) {
    throw new Error(
      `Invalid --min-semsearch-recall ${String(args.minSemsearchRecall)}; expected 0..1`
    );
  }

  const repoRoot = process.cwd();
  const config = SUITE_CONFIG[args.suite];

  runNodeScript(path.resolve(repoRoot, 'dist/cli.js'), [
    'ctx',
    'eval',
    '--suite',
    config.evalSuite,
    '--mode',
    args.mode,
    '--top-k',
    String(args.topK),
    '--json',
    '--out',
    config.report
  ], repoRoot);

  const checkArgs = [
    '--baseline',
    config.baseline,
    '--report',
    config.report,
    '--max-drop',
    '0.03',
    '--scorecard-out',
    config.scorecard
  ];
  if (config.enforceTagMacro) {
    checkArgs.push('--enforce-tag-macro');
  }
  if (args.minPackageRecall !== undefined) {
    checkArgs.push('--min-package-recall', String(args.minPackageRecall));
  }
  if (args.minSemsearchRecall !== undefined) {
    checkArgs.push('--min-semsearch-recall', String(args.minSemsearchRecall));
  }

  runNodeScript(path.resolve(repoRoot, 'scripts/check-retrieval-regression.mjs'), checkArgs, repoRoot);
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
