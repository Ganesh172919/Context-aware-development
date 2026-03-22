import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { AgentRunSummarySchema, type AgentRunSummary } from './runSchema.js';
import type { AgentOptimizationReport, AgentRunTrace } from './efficiency/index.js';

export const LOCAL_RUN_ARTIFACT_KINDS = [
  'patch.diff',
  'evidence.json',
  'run.json',
  'trace.json',
  'budget.json',
  'retrieval.json',
  'cache.json',
  'optimization.json'
] as const;

export type LocalRunArtifactKind = (typeof LOCAL_RUN_ARTIFACT_KINDS)[number];

const DEFAULT_STALE_AFTER_MS = 20 * 60 * 1000;

function runsRoot(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'runs');
}

export function runDir(projectRoot: string, runId: string): string {
  return path.join(runsRoot(projectRoot), runId);
}

export function createRunId(): string {
  return randomUUID();
}

export async function ensureRunDir(projectRoot: string, runId: string): Promise<string> {
  const dir = runDir(projectRoot, runId);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function writeRunSummary(
  projectRoot: string,
  summary: AgentRunSummary
): Promise<void> {
  const parsed = AgentRunSummarySchema.parse(summary);
  const dir = await ensureRunDir(projectRoot, parsed.id);
  await atomicWriteFile(path.join(dir, 'run.json'), `${JSON.stringify(parsed, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

export async function updateRunSummary(
  projectRoot: string,
  runId: string,
  updater: (current: AgentRunSummary) => AgentRunSummary
): Promise<AgentRunSummary | null> {
  const current = await readRunSummary(projectRoot, runId);
  if (!current) return null;
  const updated = updater(current);
  await writeRunSummary(projectRoot, updated);
  return updated;
}

export async function readRunSummary(
  projectRoot: string,
  runId: string
): Promise<AgentRunSummary | null> {
  const dir = runDir(projectRoot, runId);
  try {
    const raw = await fs.readFile(path.join(dir, 'run.json'), 'utf8');
    const json = JSON.parse(raw) as unknown;
    const parsed = AgentRunSummarySchema.safeParse(json);
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export async function appendRunEvent(
  projectRoot: string,
  runId: string,
  event: Record<string, unknown>
): Promise<void> {
  const dir = await ensureRunDir(projectRoot, runId);
  const line = `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`;
  await fs.appendFile(path.join(dir, 'events.jsonl'), line, 'utf8');
}

export async function writeRunEvidence(
  projectRoot: string,
  runId: string,
  evidence: unknown
): Promise<void> {
  await writeRunJsonArtifact(projectRoot, runId, 'evidence.json', evidence);
}

export async function writeRunJsonArtifact(
  projectRoot: string,
  runId: string,
  fileName: Exclude<LocalRunArtifactKind, 'patch.diff'>,
  payload: unknown
): Promise<void> {
  const dir = await ensureRunDir(projectRoot, runId);
  await atomicWriteFile(path.join(dir, fileName), `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

export async function readRunJsonArtifact<T>(
  projectRoot: string,
  runId: string,
  fileName: Exclude<LocalRunArtifactKind, 'patch.diff'>
): Promise<T | null> {
  const dir = runDir(projectRoot, runId);
  try {
    const raw = await fs.readFile(path.join(dir, fileName), 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function writeRunPatchDiff(
  projectRoot: string,
  runId: string,
  diffText: string
): Promise<void> {
  const dir = await ensureRunDir(projectRoot, runId);
  await atomicWriteFile(path.join(dir, 'patch.diff'), diffText.length > 0 ? diffText : '', {
    encoding: 'utf8'
  });
}

export async function writeRunCancelToken(projectRoot: string, runId: string): Promise<void> {
  const dir = await ensureRunDir(projectRoot, runId);
  await atomicWriteFile(path.join(dir, 'cancel'), `${new Date().toISOString()}\n`, {
    encoding: 'utf8'
  });
}

export async function clearRunCancelToken(projectRoot: string, runId: string): Promise<void> {
  const dir = runDir(projectRoot, runId);
  await fs.rm(path.join(dir, 'cancel'), { force: true });
}

export async function readRunCancelRequestedAt(
  projectRoot: string,
  runId: string
): Promise<string | null> {
  const dir = runDir(projectRoot, runId);
  try {
    return (await fs.readFile(path.join(dir, 'cancel'), 'utf8')).trim() || null;
  } catch {
    return null;
  }
}

export async function isRunCanceled(projectRoot: string, runId: string): Promise<boolean> {
  const dir = runDir(projectRoot, runId);
  try {
    await fs.access(path.join(dir, 'cancel'));
    return true;
  } catch {
    return false;
  }
}

export async function requestRunCancel(
  projectRoot: string,
  runId: string
): Promise<AgentRunSummary | null> {
  const requestedAt = new Date().toISOString();
  await writeRunCancelToken(projectRoot, runId);
  return updateRunSummary(projectRoot, runId, (current) => ({
    ...current,
    updated_at: requestedAt,
    execution: {
      ...(current.execution ?? {}),
      cancel_requested_at: requestedAt
    }
  }));
}

export async function touchRunHeartbeat(
  projectRoot: string,
  runId: string
): Promise<AgentRunSummary | null> {
  const heartbeatAt = new Date().toISOString();
  return updateRunSummary(projectRoot, runId, (current) => ({
    ...current,
    updated_at: heartbeatAt,
    execution: {
      ...(current.execution ?? {}),
      last_heartbeat_at: heartbeatAt
    }
  }));
}

export async function refreshRunLifecycle(
  projectRoot: string,
  runId: string,
  options?: { staleAfterMs?: number }
): Promise<AgentRunSummary | null> {
  const summary = await readRunSummary(projectRoot, runId);
  if (!summary) return null;
  if (summary.status !== 'queued' && summary.status !== 'running') return summary;

  const staleAfterMs =
    options?.staleAfterMs ??
    (summary.execution?.stale_after_seconds
      ? summary.execution.stale_after_seconds * 1000
      : DEFAULT_STALE_AFTER_MS);
  const heartbeatAt =
    summary.execution?.last_heartbeat_at ??
    summary.updated_at ??
    summary.started_at ??
    summary.created_at;
  const heartbeatMs = Date.parse(heartbeatAt);
  if (!Number.isFinite(heartbeatMs)) return summary;
  if (Date.now() - heartbeatMs < staleAfterMs) return summary;

  const refreshed = {
    ...summary,
    status: 'stale' as const,
    updated_at: new Date().toISOString(),
    completed_at: summary.completed_at ?? new Date().toISOString(),
    execution: {
      ...(summary.execution ?? {}),
      interruption_reason: summary.execution?.interruption_reason ?? 'stale_timeout'
    },
    error: summary.error ?? 'Run became stale before completion.'
  };
  await writeRunSummary(projectRoot, refreshed);
  await appendRunEvent(projectRoot, runId, {
    type: 'run_stale',
    heartbeat_at: heartbeatAt,
    stale_after_ms: staleAfterMs
  }).catch(() => undefined);
  return refreshed;
}

export async function refreshLocalRunStates(
  projectRoot: string,
  options?: { staleAfterMs?: number }
): Promise<void> {
  const root = runsRoot(projectRoot);
  let entries: Array<{ name: string; isDirectory: boolean }>;
  try {
    entries = (await fs.readdir(root, { withFileTypes: true })).map((d) => ({
      name: d.name,
      isDirectory: d.isDirectory()
    }));
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory) continue;
    await refreshRunLifecycle(projectRoot, entry.name, options);
  }
}

export async function writeRunTrace(
  projectRoot: string,
  runId: string,
  trace: AgentRunTrace
): Promise<void> {
  await writeRunJsonArtifact(projectRoot, runId, 'trace.json', trace);
}

export async function readRunTrace(
  projectRoot: string,
  runId: string
): Promise<AgentRunTrace | null> {
  return readRunJsonArtifact<AgentRunTrace>(projectRoot, runId, 'trace.json');
}

export async function writeRunBudgetArtifact(
  projectRoot: string,
  runId: string,
  budget: unknown
): Promise<void> {
  await writeRunJsonArtifact(projectRoot, runId, 'budget.json', budget);
}

export async function writeRunRetrievalArtifact(
  projectRoot: string,
  runId: string,
  retrieval: unknown
): Promise<void> {
  await writeRunJsonArtifact(projectRoot, runId, 'retrieval.json', retrieval);
}

export async function writeRunCacheArtifact(
  projectRoot: string,
  runId: string,
  cache: unknown
): Promise<void> {
  await writeRunJsonArtifact(projectRoot, runId, 'cache.json', cache);
}

export async function writeRunOptimizationReport(
  projectRoot: string,
  runId: string,
  optimization: AgentOptimizationReport
): Promise<void> {
  await writeRunJsonArtifact(projectRoot, runId, 'optimization.json', optimization);
}

export async function readRunOptimizationReport(
  projectRoot: string,
  runId: string
): Promise<AgentOptimizationReport | null> {
  return readRunJsonArtifact<AgentOptimizationReport>(projectRoot, runId, 'optimization.json');
}

export async function listLocalRuns(projectRoot: string): Promise<AgentRunSummary[]> {
  await refreshLocalRunStates(projectRoot);
  const root = runsRoot(projectRoot);
  let entries: Array<{ name: string; isDirectory: boolean }>;
  try {
    entries = (await fs.readdir(root, { withFileTypes: true })).map((d) => ({
      name: d.name,
      isDirectory: d.isDirectory()
    }));
  } catch {
    return [];
  }

  const runs: AgentRunSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory) continue;
    const summary = await readRunSummary(projectRoot, entry.name);
    if (summary) runs.push(summary);
  }

  return runs.sort((a, b) => b.created_at.localeCompare(a.created_at));
}
