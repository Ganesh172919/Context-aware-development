import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runLocalAgent } from '../agent/localAgent.js';
import type { AgentRunSummary } from '../agent/runSchema.js';
import { execShell } from '../local/exec.js';
import { createRunnerClient } from './runnerClient.js';
import { createRunnerWorktree, removeRunnerWorktree } from './worktree.js';
import type { RunnerConfig } from './runnerConfig.js';

function nowIso(): string {
  return new Date().toISOString();
}

function toNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function toString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function copyRunArtifacts(options: {
  fromRoot: string;
  toRoot: string;
  runId: string;
}): Promise<void> {
  const src = path.join(options.fromRoot, '.cad', 'runs', options.runId);
  const dest = path.join(options.toRoot, '.cad', 'runs', options.runId);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  // Node 20+: fs.cp exists.
  await fs.cp(src, dest, { recursive: true, force: true });
}

async function gitStatusPorcelain(projectRoot: string): Promise<string> {
  const res = await execShell('git status --porcelain', { cwd: projectRoot, timeoutMs: 20_000 });
  return res.ok ? res.stdout : '';
}

async function applyPatchToRoot(options: {
  projectRoot: string;
  patchDiff: string;
}): Promise<{ ok: boolean; error?: string }> {
  const dirty = (await gitStatusPorcelain(options.projectRoot)).trim().length > 0;
  if (dirty) {
    return { ok: false, error: 'Project has uncommitted changes; refusing to apply runner patch.' };
  }

  const patchDir = path.join(options.projectRoot, '.cad', 'runner', 'patches');
  await fs.mkdir(patchDir, { recursive: true });
  const patchPath = path.join(patchDir, `runner-${Date.now()}.diff`);
  await fs.writeFile(patchPath, options.patchDiff, 'utf8');

  const res = await execShell(`git apply --3way "${patchPath}"`, {
    cwd: options.projectRoot,
    timeoutMs: 90_000
  });
  if (!res.ok) {
    return { ok: false, error: res.stderr.trim() || res.stdout.trim() || 'git apply failed' };
  }
  return { ok: true };
}

type ClaimedAssignment = {
  id: number;
  run_id: string;
  attempt: number;
  payload: Record<string, unknown>;
};

function asClaimedAssignment(row: Record<string, unknown>): ClaimedAssignment | null {
  const id = Number(row.id ?? 0);
  const runId = toString(row.run_id).trim();
  const attempt = Number(row.attempt ?? 0);
  const payload =
    row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {};
  if (!Number.isFinite(id) || id <= 0) return null;
  if (!runId) return null;
  if (!Number.isFinite(attempt) || attempt <= 0) return null;
  return { id, run_id: runId, attempt, payload };
}

function usageFromSummary(summary: AgentRunSummary): {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  computeMillis: number;
  storageBytes: number;
  pluginExecutions: number;
} {
  const started = summary.started_at
    ? Date.parse(summary.started_at)
    : Date.parse(summary.created_at);
  const completed = summary.completed_at ? Date.parse(summary.completed_at) : Date.now();
  const elapsed =
    Number.isFinite(started) && Number.isFinite(completed) ? Math.max(0, completed - started) : 0;
  return {
    requestCount: 1,
    inputTokens: toNumber(summary.llm?.input_tokens, 0),
    outputTokens: toNumber(summary.llm?.output_tokens, 0),
    computeMillis: Math.min(elapsed, 86_400_000),
    storageBytes: toNumber(summary.changes?.bytes_written, 0),
    pluginExecutions: 0
  };
}

async function runAssignment(options: {
  projectRoot: string;
  config: RunnerConfig;
  assignment: ClaimedAssignment;
}): Promise<void> {
  const requirement = toString(options.assignment.payload.requirement).trim();
  if (!requirement) {
    throw new Error('Assignment payload missing requirement');
  }

  const runnerClient = createRunnerClient({
    baseUrl: options.config.cloud_url,
    runnerToken: options.config.runner_token
  });

  const runId = options.assignment.run_id;
  const attempt = options.assignment.attempt;

  const mode = options.config.mode ?? 'worktree';
  const applyPatch = options.config.apply_patch_to_root ?? true;

  let workspaceRoot = options.projectRoot;
  let worktree: { workspaceRoot: string; branch: string } | null = null;

  if (mode === 'worktree') {
    const created = await createRunnerWorktree({ projectRoot: options.projectRoot, runId });
    if (created.ok) {
      workspaceRoot = created.workspaceRoot;
      worktree = { workspaceRoot: created.workspaceRoot, branch: created.branch };
    }
  }

  let agentOk = false;
  let summary: AgentRunSummary | null = null;
  let patchDiff = '';
  let evidence: Record<string, unknown> | undefined;
  let applyError: string | undefined;
  let appliedToProject = false;

  try {
    const result = await runLocalAgent({
      projectRoot: workspaceRoot,
      requirement,
      runId,
      createBranch: mode === 'inplace',
      maxModelSteps: 10
    });
    agentOk = result.ok;

    const runDir = path.join(workspaceRoot, '.cad', 'runs', runId);
    summary = await readJsonFile<AgentRunSummary>(path.join(runDir, 'run.json'));
    patchDiff = (await fs.readFile(path.join(runDir, 'patch.diff'), 'utf8').catch(() => '')) ?? '';
    const evidenceJson = await readJsonFile<{ steps?: unknown }>(
      path.join(runDir, 'evidence.json')
    );
    if (evidenceJson && typeof evidenceJson === 'object') {
      evidence = evidenceJson as unknown as Record<string, unknown>;
    }

    if (workspaceRoot !== options.projectRoot) {
      await copyRunArtifacts({ fromRoot: workspaceRoot, toRoot: options.projectRoot, runId }).catch(
        () => undefined
      );
    }

    if (workspaceRoot !== options.projectRoot && applyPatch && patchDiff.trim().length > 0) {
      const applied = await applyPatchToRoot({ projectRoot: options.projectRoot, patchDiff });
      if (applied.ok) {
        appliedToProject = true;
      } else {
        applyError = applied.error ?? 'Failed to apply patch to root project';
      }
    }
  } finally {
    if (worktree) {
      await removeRunnerWorktree({
        projectRoot: options.projectRoot,
        workspaceRoot: worktree.workspaceRoot,
        branch: worktree.branch
      });
    }
  }

  const effectiveSummary = summary ?? {
    schema_version: 1,
    id: runId,
    requirement,
    status: agentOk ? 'completed' : 'failed',
    created_at: nowIso(),
    updated_at: nowIso(),
    started_at: nowIso(),
    completed_at: nowIso()
  };

  const status: 'completed' | 'failed' = agentOk ? 'completed' : 'failed';
  const errorText = agentOk ? undefined : (effectiveSummary.error ?? 'Runner execution failed');

  await runnerClient.report({
    assignmentId: options.assignment.id,
    runId,
    attempt,
    status,
    localRunId: runId,
    ...(errorText ? { error: errorText } : {}),
    result: {
      validation: effectiveSummary.validation ?? null,
      branch: effectiveSummary.branch ?? null
    },
    ...(patchDiff.trim().length > 0 ? { patchDiff } : {}),
    ...(evidence ? { evidence } : {}),
    usage: usageFromSummary(effectiveSummary),
    appliedToProject,
    ...(applyError !== undefined ? { applyError } : {})
  });
}

export async function runRunnerLoop(options: {
  projectRoot: string;
  config: RunnerConfig;
  once?: boolean;
}): Promise<void> {
  const runnerClient = createRunnerClient({
    baseUrl: options.config.cloud_url,
    runnerToken: options.config.runner_token
  });

  let lastHeartbeatAt = 0;
  while (true) {
    const now = Date.now();
    if (now - lastHeartbeatAt >= options.config.heartbeat_interval_ms) {
      await runnerClient.heartbeat().catch(() => undefined);
      lastHeartbeatAt = now;
    }

    const claimed = await runnerClient
      .claim({ limit: options.config.max_concurrent })
      .catch(() => null);
    const rows = claimed?.claimed ?? [];

    for (const row of rows) {
      const assignment = asClaimedAssignment(row);
      if (!assignment) continue;
      await runAssignment({
        projectRoot: options.projectRoot,
        config: options.config,
        assignment
      }).catch(async (error) => {
        const message = error instanceof Error ? error.message : String(error);
        await runnerClient
          .report({
            assignmentId: assignment.id,
            runId: assignment.run_id,
            attempt: assignment.attempt,
            status: 'failed',
            localRunId: assignment.run_id,
            error: message.slice(0, 8000),
            result: { runner_error: message }
          })
          .catch(() => undefined);
      });
    }

    if (options.once) return;
    await sleep(options.config.poll_interval_ms);
  }
}
