import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { runLocalAgent } from '../localAgent.js';

const AgentEvalExpectedSchema = z
  .object({
    status: z.enum(['completed', 'failed', 'canceled']),
    expected_patch_contains: z.array(z.string().min(1)).optional(),
    expected_files_changed_max: z.number().int().positive().optional()
  })
  .strict();

const AgentEvalCaseSchema = z
  .object({
    id: z.string().min(1).max(120),
    requirement: z.string().min(8).max(4000),
    provider: z.literal('mock'),
    expected: AgentEvalExpectedSchema.optional()
  })
  .strict();

export const AgentEvalSuiteSchema = z
  .object({
    suite_id: z.string().min(1).max(200),
    cases: z.array(AgentEvalCaseSchema).min(1).max(200)
  })
  .strict();

export type AgentEvalSuite = z.infer<typeof AgentEvalSuiteSchema>;

export type AgentEvalCaseResult = {
  id: string;
  ok: boolean;
  run_id: string;
  status: string;
  artifacts_dir: string;
  checks: Record<string, unknown>;
  error?: string;
  elapsed_ms: number;
};

export type AgentEvalReport = {
  version: 'agent-eval-report.v1';
  generated_at: string;
  suite_id: string;
  project_root: string;
  ok: boolean;
  cases: AgentEvalCaseResult[];
};

export async function readAgentEvalSuite(suitePath: string): Promise<AgentEvalSuite> {
  const abs = path.resolve(suitePath);
  const raw = await fs.readFile(abs, 'utf8');
  const parsed = YAML.parse(raw) as unknown;
  return AgentEvalSuiteSchema.parse(parsed);
}

export async function runAgentEvalSuite(options: {
  projectRoot: string;
  suitePath: string;
}): Promise<AgentEvalReport> {
  const suite = await readAgentEvalSuite(options.suitePath);
  const results: AgentEvalCaseResult[] = [];

  for (const testCase of suite.cases) {
    const started = Date.now();

    if (testCase.provider !== 'mock') {
      results.push({
        id: testCase.id,
        ok: false,
        run_id: '',
        status: 'failed',
        artifacts_dir: '',
        checks: { provider: { ok: false, error: `Unsupported provider: ${testCase.provider}` } },
        error: `Unsupported provider: ${testCase.provider}`,
        elapsed_ms: Date.now() - started
      });
      continue;
    }

    const run = await runLocalAgent({
      projectRoot: options.projectRoot,
      requirement: testCase.requirement,
      mode: 'staged',
      validate: true,
      provider: 'mock',
      maxModelSteps: 10
    });

    const checks: Record<string, unknown> = {};
    const expected = testCase.expected;
    if (expected) {
      checks.status = { ok: run.summary.status === expected.status, expected: expected.status };
      if (expected.expected_files_changed_max !== undefined) {
        const files = run.summary.changes?.files ?? 0;
        checks.files_changed_max = {
          ok: files <= expected.expected_files_changed_max,
          max: expected.expected_files_changed_max,
          actual: files
        };
      }
      if (expected.expected_patch_contains && expected.expected_patch_contains.length > 0) {
        const patchDiff = await fs
          .readFile(path.join(run.runDir, 'patch.diff'), 'utf8')
          .catch(() => '');
        const missing = expected.expected_patch_contains.filter(
          (needle) => !patchDiff.includes(needle)
        );
        checks.expected_patch_contains = { ok: missing.length === 0, missing };
      }
    }

    const ok =
      run.ok &&
      Object.values(checks).every((value) => {
        if (!value || typeof value !== 'object') return true;
        const rec = value as Record<string, unknown>;
        if (typeof rec.ok === 'boolean') return rec.ok;
        return true;
      });

    results.push({
      id: testCase.id,
      ok,
      run_id: run.runId,
      status: run.summary.status,
      artifacts_dir: run.runDir,
      checks,
      ...(run.ok ? {} : { error: run.summary.error ?? 'run_failed' }),
      elapsed_ms: Date.now() - started
    });
  }

  const allOk = results.every((r) => r.ok);
  return {
    version: 'agent-eval-report.v1',
    generated_at: new Date().toISOString(),
    suite_id: suite.suite_id,
    project_root: options.projectRoot,
    ok: allOk,
    cases: results
  };
}
