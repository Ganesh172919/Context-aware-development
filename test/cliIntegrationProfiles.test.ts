/**
 * CLI integration tests for profiled retrieval workflows.
 *
 * Covers profile file parsing + passing profile flags through the CLI surface.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCadCli, runNodeExpectFailure } from './helpers/exec.js';

async function runCli(
  args: string[],
  options?: { env?: Record<string, string> }
): Promise<{ stdout: string; stderr: string }> {
  const env = {
    ...process.env,
    ...(options?.env ?? {})
  };
  return runCadCli(args, { env, timeoutMs: 40_000 });
}

async function runCliExpectFailure(
  args: string[],
  options?: { env?: Record<string, string> }
): Promise<{ stdout: string; stderr: string }> {
  const env = {
    ...process.env,
    ...(options?.env ?? {})
  };
  const cliPath = path.resolve(process.cwd(), 'dist', 'cli.js');
  try {
    await fs.access(cliPath);
    return runNodeExpectFailure([cliPath, ...args], { env, timeoutMs: 40_000 });
  } catch {
    const tsxCli = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    return runNodeExpectFailure([tsxCli, 'src/cli.ts', ...args], { env, timeoutMs: 40_000 });
  }
}

describe('CLI profile/perf integration', () => {
  it('supports profile-aware ctx package and semsearch', async () => {
    const packageRes = await runCli([
      'ctx',
      'package',
      '--task',
      'goal alignment',
      '--profile',
      'default',
      '--profile-file',
      'docs/eval/profiles/retrieval-profiles.yml',
      '--json'
    ]);
    const packageJson = JSON.parse(packageRes.stdout) as { profile?: string; units: unknown[] };
    expect(packageJson.profile).toBe('default');
    expect(Array.isArray(packageJson.units)).toBe(true);

    const semRes = await runCli([
      'ctx',
      'semsearch',
      'goal alignment',
      '--profile',
      'default',
      '--profile-file',
      'docs/eval/profiles/retrieval-profiles.yml',
      '--json',
      '--diagnostics'
    ]);
    const semJson = JSON.parse(semRes.stdout) as { profile?: string; results: unknown[] };
    expect(semJson.profile).toBe('default');
    expect(Array.isArray(semJson.results)).toBe(true);
  }, 30_000);

  it('runs perf bench and returns operation stats', async () => {
    const res = await runCli([
      'perf',
      'bench',
      '--iterations',
      '1',
      '--warmup',
      '1',
      '--assert-p95',
      '100000',
      '--json'
    ]);
    const json = JSON.parse(res.stdout) as {
      fingerprint_strategy: string;
      cache_policy: string;
      cache: {
        derived_cache_write_attempts: number;
        derived_cache_write_successes: number;
        derived_cache_write_failures: number;
      };
      operations: Array<{ name: string; stats: { p95_ms: number } }>;
    };
    expect(json.fingerprint_strategy === 'stat' || json.fingerprint_strategy === 'git-tree').toBe(
      true
    );
    expect(json.cache_policy === 'read-write' || json.cache_policy === 'read-only').toBe(true);
    expect(typeof json.cache.derived_cache_write_attempts).toBe('number');
    expect(json.operations.length).toBeGreaterThan(0);
    expect(json.operations.some((item) => item.name === 'ctx_package_hybrid_v2')).toBe(true);
  }, 20_000);

  it('supports ctx cache lifecycle and compiled index output', async () => {
    const warm = await runCli(['ctx', 'cache', 'warm', '--json']);
    const warmJson = JSON.parse(warm.stdout) as {
      key: string;
      retrieval: { cache_path: string };
    };
    expect(typeof warmJson.key).toBe('string');
    expect(warmJson.retrieval.cache_path).toContain('retrieval-corpus.v3');

    const status = await runCli(['ctx', 'cache', 'status', '--json']);
    const statusJson = JSON.parse(status.stdout) as {
      key: string;
      retrieval: { exists: boolean };
    };
    expect(statusJson.key).toBe(warmJson.key);
    expect(statusJson.retrieval.exists).toBe(true);

    const clear = await runCli(['ctx', 'cache', 'clear', '--json']);
    const clearJson = JSON.parse(clear.stdout) as { key: string; removed: string[] };
    expect(clearJson.key).toBe(warmJson.key);
    expect(Array.isArray(clearJson.removed)).toBe(true);

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-index-both-'));
    try {
      const contextRoot = path.join(tempDir, 'Context');
      await fs.cp(path.resolve(process.cwd(), 'Context'), contextRoot, { recursive: true });
      await runCli(['ctx', 'index', '--mode', 'both', '--root', contextRoot]);

      const compiledIndexPath = path.join(contextRoot, 'context-index.v1.json');
      const raw = await fs.readFile(compiledIndexPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        version: string;
        unit_count: number;
        units: Array<{ derived: { cost_chars: number; tokens: string[] } }>;
      };
      expect(parsed.version).toBe('context-index.v1');
      expect(parsed.unit_count).toBeGreaterThan(0);
      expect(parsed.units[0]?.derived.cost_chars).toBeGreaterThan(0);
      expect(Array.isArray(parsed.units[0]?.derived.tokens)).toBe(true);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 35_000);

  it('supports multi-suite tuning with worst-suite objective', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-cli-tune-multi-'));
    try {
      const outPath = path.join(tempDir, 'tune-multi.json');
      const res = await runCli([
        'ctx',
        'tune',
        '--suite',
        'docs/eval/suites/retrieval-core.yml',
        'docs/eval/suites/retrieval-productivity.yml',
        '--mode',
        'package',
        '--objective',
        'worst_suite_recall',
        '--top-k',
        '10',
        '--out',
        outPath,
        '--json'
      ]);
      const json = JSON.parse(res.stdout) as {
        objective: string;
        suite_count: number;
        best: { suite_scores: Record<string, { recall_at_k: number }> };
      };
      expect(json.objective).toBe('worst_suite_recall');
      expect(json.suite_count).toBe(2);
      expect(Object.keys(json.best.suite_scores).length).toBe(2);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('supports adaptive-v2 eval feedback controls and package_run metadata', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-cli-eval-adaptive-v2-'));
    try {
      const profilePath = path.join(tempDir, 'profiles.yml');
      await fs.writeFile(
        profilePath,
        [
          'version: 1',
          'profiles:',
          '  - name: adaptive-v2-eval',
          '    package:',
          '      strategy: adaptive-v2',
          '      layer: 4',
          '      acceptance_weight: 110'
        ].join('\n'),
        'utf8'
      );

      const res = await runCli([
        'ctx',
        'eval',
        '--suite',
        'docs/eval/suites/retrieval-core.yml',
        '--mode',
        'package',
        '--top-k',
        '10',
        '--package-profile',
        'adaptive-v2-eval',
        '--profile-file',
        profilePath,
        '--feedback-file',
        'docs/eval/fixtures/feedback/events.sample.jsonl',
        '--feedback-min-events',
        '1',
        '--acceptance-weight',
        '125',
        '--json'
      ]);
      const json = JSON.parse(res.stdout) as {
        package_run?: {
          requested_strategy: string;
          effective_strategy: string;
          feedback_events: number;
          feedback_model_applied: boolean;
          acceptance_weight: number;
        };
      };
      expect(json.package_run?.requested_strategy).toBe('adaptive-v2');
      expect(json.package_run?.effective_strategy).toBe('adaptive-v2');
      expect(json.package_run?.feedback_events).toBeGreaterThan(0);
      expect(json.package_run?.feedback_model_applied).toBe(true);
      expect(json.package_run?.acceptance_weight).toBe(125);

      const fallbackRes = await runCli([
        'ctx',
        'eval',
        '--suite',
        'docs/eval/suites/retrieval-core.yml',
        '--mode',
        'package',
        '--top-k',
        '10',
        '--package-profile',
        'adaptive-v2-eval',
        '--profile-file',
        profilePath,
        '--feedback-file',
        'docs/eval/fixtures/feedback/events.sample.jsonl',
        '--feedback-min-events',
        '100000',
        '--json'
      ]);
      const fallbackJson = JSON.parse(fallbackRes.stdout) as {
        package_run?: {
          effective_strategy: string;
          feedback_model_applied: boolean;
          fallback_reason?: string;
        };
      };
      expect(fallbackJson.package_run?.effective_strategy).toBe('hybrid-v2');
      expect(fallbackJson.package_run?.feedback_model_applied).toBe(false);
      expect(fallbackJson.package_run?.fallback_reason).toContain('insufficient_feedback_events');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('emits structured JSON errors for invalid profile/suite inputs', async () => {
    const profileErr = await runCliExpectFailure(
      ['ctx', 'package', '--task', 'goal alignment', '--profile', 'missing-profile', '--json'],
      { env: { CAD_ERROR_FORMAT: 'json' } }
    );
    const parsedProfileErr = JSON.parse(profileErr.stderr) as {
      ok: false;
      error: { code: string; message: string };
    };
    expect(parsedProfileErr.ok).toBe(false);
    expect(parsedProfileErr.error.code).toBe('CAD_NOT_FOUND');
    expect(parsedProfileErr.error.message).toContain('Retrieval profile not found');

    const suiteErr = await runCliExpectFailure(
      ['ctx', 'eval', '--suite', 'docs/eval/suites/does-not-exist.yml', '--mode', 'both'],
      { env: { CAD_ERROR_FORMAT: 'json' } }
    );
    const parsedSuiteErr = JSON.parse(suiteErr.stderr) as {
      ok: false;
      error: { code: string; message: string };
    };
    expect(parsedSuiteErr.ok).toBe(false);
    expect(parsedSuiteErr.error.code).toBe('CAD_IO_ERROR');
    expect(parsedSuiteErr.error.message.toLowerCase()).toContain('enoent');
  }, 20_000);

  it('supports suggest, feedback, and doctor command surfaces', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-cli-feedback-'));
    try {
      const packageRes = await runCli([
        'ctx',
        'package',
        '--task',
        'sdk runtime provider integration',
        '--strategy',
        'adaptive-v1',
        '--explain',
        '--json'
      ]);
      const packageJson = JSON.parse(packageRes.stdout) as {
        strategy: string;
        explanation?: { selected_units: unknown[] };
      };
      expect(packageJson.strategy).toBe('adaptive-v1');
      expect(Array.isArray(packageJson.explanation?.selected_units)).toBe(true);

      const suggestRes = await runCli([
        'ctx',
        'suggest',
        '--from-diff',
        '--dir',
        path.join(tempDir, 'suggestions'),
        '--json'
      ]);
      const suggestJson = JSON.parse(suggestRes.stdout) as { suggestions: unknown[] };
      expect(Array.isArray(suggestJson.suggestions)).toBe(true);

      const feedbackRes = await runCli([
        'ctx',
        'feedback',
        'add',
        '--task',
        'cli integration feedback',
        '--accepted',
        'CTX-012',
        '--strategy',
        'legacy',
        '--file',
        path.join(tempDir, 'events.jsonl'),
        '--json'
      ]);
      const feedbackJson = JSON.parse(feedbackRes.stdout) as { id: string };
      expect(feedbackJson.id).toMatch(/^FDB-/);

      const feedbackEvalRes = await runCli([
        'ctx',
        'feedback',
        'eval',
        '--file',
        path.join(tempDir, 'events.jsonl'),
        '--json'
      ]);
      const feedbackEvalJson = JSON.parse(feedbackEvalRes.stdout) as {
        metrics: {
          auc_accepted_outranks_rejected: number;
          brier_score: number;
        };
      };
      expect(feedbackEvalJson.metrics.auc_accepted_outranks_rejected).toBeGreaterThanOrEqual(0);
      expect(feedbackEvalJson.metrics.brier_score).toBeGreaterThanOrEqual(0);

      const doctorRes = await runCli(['ctx', 'doctor', '--json', '--max-findings', '5']);
      const doctorJson = JSON.parse(doctorRes.stdout) as { summary: { total: number } };
      expect(typeof doctorJson.summary.total).toBe('number');

      const doctorPath = path.join(tempDir, 'doctor.md');
      const doctorOutRes = await runCli([
        'ctx',
        'doctor',
        '--format',
        'markdown',
        '--max-findings',
        '5',
        '--out',
        doctorPath
      ]);
      expect(doctorOutRes.stdout).toContain('Wrote');
      const doctorMarkdown = await fs.readFile(doctorPath, 'utf8');
      expect(doctorMarkdown).toContain('# Context Doctor Report');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 20_000);
});
