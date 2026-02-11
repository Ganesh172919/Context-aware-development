import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

async function runCli(
  args: string[],
  options?: { env?: Record<string, string> }
): Promise<{ stdout: string; stderr: string }> {
  const cliPath = path.resolve(process.cwd(), 'dist', 'cli.js');
  const env = {
    ...process.env,
    ...(options?.env ?? {})
  };
  try {
    await fs.access(cliPath);
    return execFileAsync(process.execPath, [cliPath, ...args], { cwd: process.cwd(), env });
  } catch {
    const tsxCli = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    return execFileAsync(process.execPath, [tsxCli, 'src/cli.ts', ...args], {
      cwd: process.cwd(),
      env
    });
  }
}

async function runCliExpectFailure(
  args: string[],
  options?: { env?: Record<string, string> }
): Promise<{ stdout: string; stderr: string }> {
  try {
    await runCli(args, options);
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string };
    return {
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? ''
    };
  }
  throw new Error('Expected command to fail');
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
      operations: Array<{ name: string; stats: { p95_ms: number } }>;
    };
    expect(json.operations.length).toBeGreaterThan(0);
    expect(json.operations.some((item) => item.name === 'ctx_package')).toBe(true);
  }, 20_000);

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

      const suggestRes = await runCli(['ctx', 'suggest', '--from-diff', '--json']);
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
