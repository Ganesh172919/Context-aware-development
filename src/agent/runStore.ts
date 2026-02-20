import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { AgentRunSummarySchema, type AgentRunSummary } from './runSchema.js';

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
  const dir = await ensureRunDir(projectRoot, runId);
  await atomicWriteFile(path.join(dir, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`, {
    encoding: 'utf8'
  });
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

export async function isRunCanceled(projectRoot: string, runId: string): Promise<boolean> {
  const dir = runDir(projectRoot, runId);
  try {
    await fs.access(path.join(dir, 'cancel'));
    return true;
  } catch {
    return false;
  }
}

export async function listLocalRuns(projectRoot: string): Promise<AgentRunSummary[]> {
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
