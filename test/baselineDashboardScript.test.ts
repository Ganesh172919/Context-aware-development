import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-baseline-dashboard-'));
  tempDirs.push(root);
  return root;
}

describe('baseline-dashboard script', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('uses adoption artifact-first when docs/eval/latest/adoption-check.json exists', async () => {
    const repoRoot = process.cwd();
    const scriptPath = path.resolve(repoRoot, 'scripts/ops/baseline-dashboard.mjs');
    const root = await makeTempRoot();

    const latestDir = path.join(root, 'docs', 'eval', 'latest');
    await fs.mkdir(latestDir, { recursive: true });
    await fs.writeFile(
      path.join(latestDir, 'adoption-check.json'),
      `${JSON.stringify({ ok: true, metrics: { iterations_total: 1, feedback_events: 0, task_sessions_total: 1, task_completion_rate: 1 } })}\n`,
      'utf8'
    );

    await runNode([scriptPath], { cwd: root, timeoutMs: 40_000 });
    const dashboardRaw = await fs.readFile(path.join(latestDir, 'baseline-dashboard.json'), 'utf8');
    const dashboard = JSON.parse(dashboardRaw) as {
      adoption?: { ok?: boolean; missing_artifact?: string };
    };
    expect(dashboard.adoption?.ok).toBe(true);
    expect(dashboard.adoption?.missing_artifact).toBeUndefined();
  });

  it('supports artifact-only mode with partial output and missing artifact guidance', async () => {
    const repoRoot = process.cwd();
    const scriptPath = path.resolve(repoRoot, 'scripts/ops/baseline-dashboard.mjs');
    const root = await makeTempRoot();

    await runNode([scriptPath, '--artifact-only'], { cwd: root, timeoutMs: 40_000 });
    const outPath = path.join(root, 'docs', 'eval', 'latest', 'baseline-dashboard.json');
    const dashboardRaw = await fs.readFile(outPath, 'utf8');
    const dashboard = JSON.parse(dashboardRaw) as {
      missing_artifacts?: Array<{ path: string }>;
      adoption?: { missing_artifact?: string };
    };

    expect(Array.isArray(dashboard.missing_artifacts)).toBe(true);
    expect(
      dashboard.missing_artifacts?.some(
        (item) => item.path === 'docs/eval/latest/adoption-check.json'
      )
    ).toBe(true);
    expect(dashboard.adoption?.missing_artifact).toBe('docs/eval/latest/adoption-check.json');
  });

  it('reads docs frontmatter findings from artifact in artifact-only mode', async () => {
    const repoRoot = process.cwd();
    const scriptPath = path.resolve(repoRoot, 'scripts/ops/baseline-dashboard.mjs');
    const root = await makeTempRoot();
    const latestDir = path.join(root, 'docs', 'eval', 'latest');
    await fs.mkdir(latestDir, { recursive: true });
    await fs.writeFile(
      path.join(latestDir, 'docs-frontmatter.json'),
      `${JSON.stringify({ required_fields: ['doc_id'], findings: [{ a: 1 }, { b: 2 }] }, null, 2)}\n`,
      'utf8'
    );

    await runNode([scriptPath, '--artifact-only'], { cwd: root, timeoutMs: 40_000 });
    const dashboardRaw = await fs.readFile(path.join(latestDir, 'baseline-dashboard.json'), 'utf8');
    const dashboard = JSON.parse(dashboardRaw) as {
      docs?: { frontmatter_findings?: number };
      missing_artifacts?: Array<{ path: string }>;
    };

    expect(dashboard.docs?.frontmatter_findings).toBe(2);
    expect(
      dashboard.missing_artifacts?.some(
        (item) => item.path === 'docs/eval/latest/docs-frontmatter.json'
      )
    ).toBe(false);
  });

  it('reads goal doctor report from artifact in artifact-only mode', async () => {
    const repoRoot = process.cwd();
    const scriptPath = path.resolve(repoRoot, 'scripts/ops/baseline-dashboard.mjs');
    const root = await makeTempRoot();
    const latestDir = path.join(root, 'docs', 'eval', 'latest');
    await fs.mkdir(latestDir, { recursive: true });

    await fs.writeFile(
      path.join(latestDir, 'docs-frontmatter.json'),
      `${JSON.stringify({ required_fields: ['doc_id'], findings: [] }, null, 2)}\n`,
      'utf8'
    );
    await fs.writeFile(
      path.join(latestDir, 'goal-doctor.json'),
      `${JSON.stringify(
        {
          generated_at: '2026-02-12T00:00:00.000Z',
          summary: {
            active_goals_total: 1,
            active_missing_related_context: 0,
            active_broken_related_context_links: 0,
            active_linked_context_overdue: 0
          },
          goals: [],
          findings: []
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    await runNode([scriptPath, '--artifact-only'], { cwd: root, timeoutMs: 40_000 });
    const dashboardRaw = await fs.readFile(path.join(latestDir, 'baseline-dashboard.json'), 'utf8');
    const dashboard = JSON.parse(dashboardRaw) as {
      goal_doctor?: { report_file?: string };
      missing_artifacts?: Array<{ path: string }>;
    };

    expect(dashboard.goal_doctor?.report_file).toBe('docs/eval/latest/goal-doctor.json');
    expect(
      dashboard.missing_artifacts?.some((item) => item.path === 'docs/eval/latest/goal-doctor.json')
    ).toBe(false);
  });

  it('captures docs frontmatter fallback failures (no -1, includes missing artifact + error)', async () => {
    const repoRoot = process.cwd();
    const scriptPath = path.resolve(repoRoot, 'scripts/ops/baseline-dashboard.mjs');
    const root = await makeTempRoot();

    await runNode([scriptPath], { cwd: root, timeoutMs: 40_000 });
    const outPath = path.join(root, 'docs', 'eval', 'latest', 'baseline-dashboard.json');
    const dashboardRaw = await fs.readFile(outPath, 'utf8');
    const dashboard = JSON.parse(dashboardRaw) as {
      docs?: { frontmatter_findings?: number | null; frontmatter_error?: string };
      missing_artifacts?: Array<{ path: string }>;
    };

    expect(dashboard.docs?.frontmatter_findings ?? null).toBeNull();
    expect(typeof dashboard.docs?.frontmatter_error).toBe('string');
    expect(
      dashboard.missing_artifacts?.some(
        (item) => item.path === 'docs/eval/latest/docs-frontmatter.json'
      )
    ).toBe(true);
  });
});
