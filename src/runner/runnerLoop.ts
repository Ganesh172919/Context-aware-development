import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runLocalAgent } from '../agent/localAgent.js';
import type { AgentRunSummary } from '../agent/runSchema.js';
import { execShell } from '../local/exec.js';
import { runLocalPlugin } from '../plugins/localPluginRunner.js';
import { installMarketplacePlugin } from '../plugins/marketplaceInstaller.js';
import { applyPatchToGitRoot } from '../shared/gitApplyPatch.js';
import { gitDiffWithUntracked } from '../shared/gitDiff.js';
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

function toBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toStringArray(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= limit) break;
    const s = typeof item === 'string' ? item.trim() : '';
    if (!s) continue;
    out.push(s);
  }
  return out;
}

class AsyncMutex {
  private locked = false;
  private waiting: Array<() => void> = [];

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private async acquire(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.locked = true;
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) {
      next();
      return;
    }
    this.locked = false;
  }
}

const worktreeMutex = new AsyncMutex();
const applyMutex = new AsyncMutex();

type PluginExecuteConfig = {
  pluginId: string;
  input: unknown;
  allowWritePaths: string[];
  allowWriteProjectRoot: boolean;
  allowChildProcess: boolean;
  timeoutMs: number;
};

function extractPluginExecuteConfig(payload: Record<string, unknown>): PluginExecuteConfig | null {
  const direct = payload.plugin_execute;
  const plan = payload.plan;
  const meta = isRecord(plan) && isRecord(plan.metadata) ? plan.metadata : null;
  const nested = meta ? (meta as Record<string, unknown>).plugin_execute : null;

  const config = (isRecord(direct) ? direct : null) ?? (isRecord(nested) ? nested : null);
  if (!config) return null;

  const pluginId = toString(
    (config as Record<string, unknown>).plugin_id ?? (config as any).pluginId
  ).trim();
  if (!pluginId) return null;

  const input = (config as Record<string, unknown>).input ?? (config as any).payload ?? {};
  const allowWritePaths = toStringArray((config as any).allow_write_paths, 32);
  const allowWriteProjectRoot = toBoolean((config as any).allow_write_project_root, false);
  const allowChildProcess = toBoolean((config as any).allow_child_process, false);

  const timeoutRaw = (config as any).timeout_ms;
  const timeoutParsed =
    typeof timeoutRaw === 'number'
      ? timeoutRaw
      : typeof timeoutRaw === 'string'
        ? Number(timeoutRaw)
        : 60_000;
  const timeoutMs = Math.max(
    1000,
    Math.min(300_000, Number.isFinite(timeoutParsed) ? Math.floor(timeoutParsed) : 60_000)
  );

  return {
    pluginId,
    input,
    allowWritePaths,
    allowWriteProjectRoot,
    allowChildProcess,
    timeoutMs
  };
}

function resolveAllowedWritePaths(options: {
  projectRoot: string;
  allowWritePaths: string[];
  allowWriteProjectRoot: boolean;
}): { allowWrite: string[]; rejected: string[] } {
  const allowWrite: string[] = [];
  const rejected: string[] = [];

  const cadDir = path.join(options.projectRoot, '.cad');
  allowWrite.push(cadDir);

  if (options.allowWriteProjectRoot) {
    allowWrite.push(options.projectRoot);
  }

  for (const rel of options.allowWritePaths) {
    const abs = path.resolve(options.projectRoot, rel);
    const relative = path.relative(options.projectRoot, abs);
    if (!relative || relative === '.' || relative.startsWith('..') || path.isAbsolute(relative)) {
      rejected.push(rel);
      continue;
    }
    allowWrite.push(abs);
  }

  return { allowWrite: [...new Set(allowWrite)], rejected: [...new Set(rejected)] };
}

type RunnerPolicyEvidence = {
  mode: { configured: 'worktree' | 'inplace'; effective: 'worktree' | 'inplace' };
  apply_to_root: {
    enabled: boolean;
    method: 'none' | 'inplace' | 'git_apply';
    applied: boolean;
    error: string | null;
  };
  allow_write_paths?: {
    requested: string[];
    allow_write_project_root: boolean;
    resolved: string[];
    rejected: string[];
    allow_child_process: boolean;
  } | null;
  signature?: {
    required: boolean;
    provided: boolean;
    verified: boolean | null;
    trusted_public_key_configured: boolean;
    algorithm: string | null;
  } | null;
};

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function mergeEvidenceWithRunnerPolicy(
  evidence: Record<string, unknown> | undefined,
  runnerPolicy: RunnerPolicyEvidence
): Record<string, unknown> {
  const base = evidence ?? {};
  const existingPolicy = asPlainRecord(base.policy) ?? {};
  return {
    ...base,
    policy: {
      ...existingPolicy,
      runner: runnerPolicy
    }
  };
}

async function writeRunnerRunArtifacts(options: {
  projectRoot: string;
  runId: string;
  summary: AgentRunSummary;
  patchDiff: string;
  evidence: Record<string, unknown>;
}): Promise<void> {
  const runDir = path.join(options.projectRoot, '.cad', 'runs', options.runId);
  await fs.mkdir(runDir, { recursive: true });
  await fs.writeFile(
    path.join(runDir, 'run.json'),
    `${JSON.stringify(options.summary, null, 2)}\n`,
    'utf8'
  );
  await fs.writeFile(path.join(runDir, 'patch.diff'), options.patchDiff ?? '', 'utf8');
  await fs.writeFile(
    path.join(runDir, 'evidence.json'),
    `${JSON.stringify(options.evidence, null, 2)}\n`,
    'utf8'
  );
}

async function writeRunnerEvidenceArtifact(options: {
  projectRoot: string;
  runId: string;
  evidence: Record<string, unknown>;
}): Promise<void> {
  const runDir = path.join(options.projectRoot, '.cad', 'runs', options.runId);
  await fs.mkdir(runDir, { recursive: true });
  await fs.writeFile(
    path.join(runDir, 'evidence.json'),
    `${JSON.stringify(options.evidence, null, 2)}\n`,
    'utf8'
  );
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
  const res = await applyPatchToGitRoot({
    projectRoot: options.projectRoot,
    patchDiff: options.patchDiff,
    patchDir: path.join(options.projectRoot, '.cad', 'runner', 'patches'),
    patchNamePrefix: 'runner',
    requireClean: true
  });
  if (!res.ok) return { ok: false, error: res.error };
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
  runnerClient: ReturnType<typeof createRunnerClient>;
}): Promise<void> {
  const requirement = toString(options.assignment.payload.requirement).trim();
  if (!requirement) {
    throw new Error('Assignment payload missing requirement');
  }

  const runnerClient = options.runnerClient;

  const runId = options.assignment.run_id;
  const attempt = options.assignment.attempt;

  const reportProgress = (() => {
    let lastSentAt = 0;
    let lastKey = '';

    return (update: { phase: string; pct: number; message: string }): void => {
      const now = Date.now();
      const pct = Math.max(0, Math.min(100, Math.floor(update.pct)));
      const phase = update.phase.trim().slice(0, 100) || 'progress';
      const message = update.message.slice(0, 4000);
      const key = `${phase}:${pct}`;

      // Always emit on key change; otherwise throttle to avoid spamming.
      if (key === lastKey && now - lastSentAt < 1500) return;
      lastKey = key;
      lastSentAt = now;

      void runnerClient.progress({ runId, attempt, phase, pct, message }).catch(() => undefined);
    };
  })();

  const configuredMode = options.config.mode ?? 'worktree';
  const applyPatch = options.config.apply_patch_to_root ?? false;

  let workspaceRoot = options.projectRoot;
  let worktree: { workspaceRoot: string; branch: string } | null = null;

  if (configuredMode === 'worktree') {
    reportProgress({ phase: 'worktree', pct: 2, message: 'creating worktree' });
    const created = await worktreeMutex.runExclusive(async () => {
      return await createRunnerWorktree({ projectRoot: options.projectRoot, runId });
    });
    if (created.ok) {
      workspaceRoot = created.workspaceRoot;
      worktree = { workspaceRoot: created.workspaceRoot, branch: created.branch };
      reportProgress({ phase: 'worktree', pct: 5, message: 'worktree ready' });
    } else {
      reportProgress({
        phase: 'worktree',
        pct: 5,
        message: `worktree unavailable; falling back to inplace: ${created.error}`
      });
    }
  }

  const effectiveMode: 'worktree' | 'inplace' = worktree ? 'worktree' : 'inplace';
  const runnerPolicy: RunnerPolicyEvidence = {
    mode: { configured: configuredMode, effective: effectiveMode },
    apply_to_root: {
      enabled: applyPatch,
      method: effectiveMode === 'inplace' ? 'inplace' : applyPatch ? 'git_apply' : 'none',
      applied: false,
      error: null
    },
    allow_write_paths: null,
    signature: null
  };

  let agentOk = false;
  let summary: AgentRunSummary | null = null;
  let patchDiff = '';
  let evidence: Record<string, unknown> | undefined;
  let applyError: string | undefined;
  let appliedToProject = false;
  let usageOverride:
    | {
        requestCount: number;
        inputTokens: number;
        outputTokens: number;
        computeMillis: number;
        storageBytes: number;
        pluginExecutions: number;
      }
    | undefined;
  let reportExtraResult: Record<string, unknown> | undefined;

  try {
    const pluginExecute = extractPluginExecuteConfig(options.assignment.payload);

    if (pluginExecute) {
      const startedAt = nowIso();

      reportProgress({
        phase: 'plugin_download',
        pct: 10,
        message: `downloading plugin ${pluginExecute.pluginId}`
      });

      const artifact = await runnerClient.downloadPluginArtifact({
        pluginId: pluginExecute.pluginId
      });
      if (!artifact.version || !artifact.entrypoint) {
        throw new Error('Plugin artifact response missing version/entrypoint headers.');
      }

      reportProgress({
        phase: 'plugin_install',
        pct: 25,
        message: `installing plugin ${pluginExecute.pluginId}@${artifact.version}`
      });

      const writePolicy = resolveAllowedWritePaths({
        projectRoot: workspaceRoot,
        allowWritePaths: pluginExecute.allowWritePaths,
        allowWriteProjectRoot: pluginExecute.allowWriteProjectRoot
      });

      runnerPolicy.allow_write_paths = {
        requested: pluginExecute.allowWritePaths,
        allow_write_project_root: pluginExecute.allowWriteProjectRoot,
        resolved: writePolicy.allowWrite,
        rejected: writePolicy.rejected,
        allow_child_process: pluginExecute.allowChildProcess
      };

      const requireSignature = process.env.CAD_RUNNER_REQUIRE_SIGNED_PLUGINS === '1';
      const trustedSigningPublicKey = process.env.CAD_PLUGIN_TRUSTED_SIGNING_PUBKEY ?? null;
      const signatureProvided = Boolean(
        artifact.artifact_signature && artifact.artifact_signing_public_key
      );

      const installed = await installMarketplacePlugin({
        projectRoot: workspaceRoot,
        pluginId: pluginExecute.pluginId,
        version: artifact.version,
        entrypoint: artifact.entrypoint,
        artifactBytes: artifact.bytes,
        expectedSha256: artifact.artifact_sha256,
        artifactSignature:
          artifact.artifact_signature && artifact.artifact_signing_public_key
            ? {
                signature: artifact.artifact_signature,
                publicKey: artifact.artifact_signing_public_key,
                algorithm: artifact.artifact_signing_algorithm ?? 'ed25519'
              }
            : null,
        requireSignature,
        trustedSigningPublicKey
      });

      runnerPolicy.signature = {
        required: requireSignature,
        provided: signatureProvided,
        verified: signatureProvided ? true : null,
        trusted_public_key_configured: Boolean(trustedSigningPublicKey?.trim()),
        algorithm: signatureProvided ? (artifact.artifact_signing_algorithm ?? 'ed25519') : null
      };

      reportProgress({
        phase: 'plugin_execute',
        pct: 60,
        message: `executing plugin ${pluginExecute.pluginId}`
      });

      const pluginRun = await runLocalPlugin({
        projectRoot: workspaceRoot,
        entry: installed.entryAbsPath,
        input: pluginExecute.input,
        allowWrite: writePolicy.allowWrite,
        allowChildProcess: pluginExecute.allowChildProcess,
        timeoutMs: pluginExecute.timeoutMs
      });

      reportProgress({ phase: 'git_diff', pct: 80, message: 'capturing patch diff' });
      patchDiff = await gitDiffWithUntracked(workspaceRoot);

      const statusText = (await gitStatusPorcelain(workspaceRoot)).trim();
      const filesChanged =
        statusText.length > 0 ? statusText.split(/\r?\n/).filter(Boolean).length : 0;
      const bytesWritten = Buffer.byteLength(patchDiff, 'utf8');

      if (workspaceRoot === options.projectRoot && patchDiff.trim().length > 0) {
        appliedToProject = true;
        runnerPolicy.apply_to_root.applied = true;
      }

      agentOk = pluginRun.ok;
      const completedAt = nowIso();

      const pluginSummary: AgentRunSummary = {
        schema_version: 1,
        id: runId,
        requirement,
        status: pluginRun.ok ? 'completed' : 'failed',
        created_at: startedAt,
        updated_at: completedAt,
        started_at: startedAt,
        completed_at: completedAt,
        changes: { files: filesChanged, bytes_written: bytesWritten },
        ...(pluginRun.ok ? {} : { error: pluginRun.error ?? 'Plugin execution failed' })
      };

      const pluginEvidence: Record<string, unknown> = {
        kind: 'plugin_execute',
        plugin: {
          id: pluginExecute.pluginId,
          version: artifact.version,
          entrypoint: artifact.entrypoint,
          artifact_sha256: artifact.artifact_sha256,
          artifact_size_bytes: artifact.artifact_size_bytes
        },
        permissions: {
          allow_write: writePolicy.allowWrite,
          rejected_write_paths: writePolicy.rejected,
          allow_child_process: pluginExecute.allowChildProcess
        },
        run: {
          ok: pluginRun.ok,
          exit_code: pluginRun.exit_code,
          elapsed_ms: pluginRun.elapsed_ms,
          stdout: pluginRun.stdout,
          stderr: pluginRun.stderr,
          ...(pluginRun.ok ? { output: pluginRun.output } : { error: pluginRun.error })
        }
      };

      const mergedEvidence = mergeEvidenceWithRunnerPolicy(pluginEvidence, runnerPolicy);
      summary = pluginSummary;
      evidence = mergedEvidence;

      await writeRunnerRunArtifacts({
        projectRoot: workspaceRoot,
        runId,
        summary: pluginSummary,
        patchDiff,
        evidence: mergedEvidence
      });

      usageOverride = {
        requestCount: 1,
        inputTokens: 0,
        outputTokens: 0,
        computeMillis: pluginRun.elapsed_ms,
        storageBytes: bytesWritten,
        pluginExecutions: 1
      };

      reportExtraResult = {
        plugin_execute: {
          plugin_id: pluginExecute.pluginId,
          version: artifact.version,
          entrypoint: artifact.entrypoint,
          ok: pluginRun.ok,
          exit_code: pluginRun.exit_code,
          elapsed_ms: pluginRun.elapsed_ms
        }
      };
    } else {
      const result = await runLocalAgent({
        projectRoot: workspaceRoot,
        requirement,
        runId,
        mode: 'inplace',
        maxModelSteps: 10,
        progress: reportProgress
      });
      agentOk = result.ok;

      const runDir = path.join(workspaceRoot, '.cad', 'runs', runId);
      summary = await readJsonFile<AgentRunSummary>(path.join(runDir, 'run.json'));
      patchDiff =
        (await fs.readFile(path.join(runDir, 'patch.diff'), 'utf8').catch(() => '')) ?? '';
      const evidenceJson = await readJsonFile<{ steps?: unknown }>(
        path.join(runDir, 'evidence.json')
      );
      if (evidenceJson && typeof evidenceJson === 'object') {
        evidence = evidenceJson as unknown as Record<string, unknown>;
      }

      if (workspaceRoot === options.projectRoot && patchDiff.trim().length > 0) {
        appliedToProject = true;
        runnerPolicy.apply_to_root.applied = true;
      }

      const mergedEvidence = mergeEvidenceWithRunnerPolicy(evidence, runnerPolicy);
      evidence = mergedEvidence;
      await writeRunnerEvidenceArtifact({
        projectRoot: workspaceRoot,
        runId,
        evidence: mergedEvidence
      }).catch(() => undefined);
    }

    if (workspaceRoot !== options.projectRoot) {
      await copyRunArtifacts({ fromRoot: workspaceRoot, toRoot: options.projectRoot, runId }).catch(
        () => undefined
      );
    }

    if (workspaceRoot !== options.projectRoot && applyPatch && patchDiff.trim().length > 0) {
      reportProgress({
        phase: 'apply_to_root',
        pct: 92,
        message: 'applying patch to project root'
      });
      const applied = await applyMutex.runExclusive(async () => {
        return await applyPatchToRoot({ projectRoot: options.projectRoot, patchDiff });
      });
      if (applied.ok) {
        appliedToProject = true;
        runnerPolicy.apply_to_root.applied = true;
        reportProgress({ phase: 'apply_to_root', pct: 95, message: 'patch applied to root' });
      } else {
        applyError = applied.error ?? 'Failed to apply patch to root project';
        runnerPolicy.apply_to_root.error = applyError;
        reportProgress({
          phase: 'apply_to_root',
          pct: 95,
          message: `patch apply failed: ${applyError}`
        });
      }

      if (evidence) {
        await writeRunnerEvidenceArtifact({
          projectRoot: options.projectRoot,
          runId,
          evidence
        }).catch(() => undefined);
      }
    }
  } finally {
    if (worktree) {
      await worktreeMutex.runExclusive(async () => {
        await removeRunnerWorktree({
          projectRoot: options.projectRoot,
          workspaceRoot: worktree.workspaceRoot,
          branch: worktree.branch
        });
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
      branch: effectiveSummary.branch ?? null,
      ...(reportExtraResult ?? {})
    },
    ...(patchDiff.trim().length > 0 ? { patchDiff } : {}),
    ...(evidence ? { evidence } : {}),
    usage: usageOverride ?? usageFromSummary(effectiveSummary),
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

  const effectiveMaxConcurrent =
    (options.config.mode ?? 'worktree') === 'inplace' ? 1 : options.config.max_concurrent;

  let stopHeartbeat = false;
  const heartbeatTask = (async () => {
    while (!stopHeartbeat) {
      await runnerClient.heartbeat().catch(() => undefined);
      await sleep(options.config.heartbeat_interval_ms);
    }
  })();

  const inFlight = new Set<Promise<void>>();

  function track(promise: Promise<void>): void {
    inFlight.add(promise);
    void promise.finally(() => {
      inFlight.delete(promise);
    });
  }

  while (true) {
    while (inFlight.size >= effectiveMaxConcurrent) {
      // Wait for any in-flight assignment to finish.
      await Promise.race(inFlight);
    }

    const available = Math.max(1, effectiveMaxConcurrent - inFlight.size);
    const claimed = await runnerClient.claim({ limit: available }).catch(() => null);
    const rows = claimed?.claimed ?? [];

    if (rows.length === 0) {
      if (options.once) break;
      await sleep(options.config.poll_interval_ms);
      continue;
    }

    for (const row of rows) {
      const assignment = asClaimedAssignment(row);
      if (!assignment) continue;

      const task = runAssignment({
        projectRoot: options.projectRoot,
        config: options.config,
        assignment,
        runnerClient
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

      track(task);
    }

    if (options.once) break;
  }

  if (inFlight.size > 0) {
    await Promise.allSettled(Array.from(inFlight));
  }

  stopHeartbeat = true;
  await heartbeatTask.catch(() => undefined);
}
