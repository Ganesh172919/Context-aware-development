import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ContextProvider } from '../cad-sdk/contextProvider.js';
import { execShell } from '../local/exec.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import {
  DEFAULT_AGENT_POLICY,
  isAllowedCommand,
  isProtectedPath,
  resolveProjectPath,
  type AgentPolicy
} from './policy.js';
import { PatchPlanSchema, type PatchPlan } from './patchSchema.js';
import { callLlm, type LlmProvider } from './llmClient.js';
import type { AgentRunSummary } from './runSchema.js';
import {
  appendRunEvent,
  createRunId,
  ensureRunDir,
  isRunCanceled,
  listLocalRuns,
  readRunSummary,
  writeRunEvidence,
  writeRunPatchDiff,
  writeRunSummary
} from './runStore.js';

type FileSnapshot = {
  path: string;
  sha256: string;
  content: string;
  prompt_excerpt: string;
};

type CommandEvidence = {
  command: string;
  ok: boolean;
  exit_code: number;
  elapsed_ms: number;
  stdout: string;
  stderr: string;
};

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function nowIso(): string {
  return new Date().toISOString();
}

function toPosixPath(p: string): string {
  return p.replaceAll('\\', '/').replace(/^\.\//, '');
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readTextFile(projectRoot: string, relPath: string): Promise<FileSnapshot> {
  const fullPath = resolveProjectPath(projectRoot, relPath);
  const content = await fs.readFile(fullPath, 'utf8');
  const excerpt =
    content.length > 60_000 ? `${content.slice(0, 60_000)}\n/* truncated */\n` : content;
  return {
    path: toPosixPath(relPath),
    sha256: sha256Hex(content),
    content,
    prompt_excerpt: excerpt
  };
}

async function writeTextFile(
  projectRoot: string,
  relPath: string,
  content: string
): Promise<number> {
  const fullPath = resolveProjectPath(projectRoot, relPath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await atomicWriteFile(fullPath, content, { encoding: 'utf8' });
  return Buffer.byteLength(content, 'utf8');
}

async function deleteFile(projectRoot: string, relPath: string): Promise<void> {
  const fullPath = resolveProjectPath(projectRoot, relPath);
  await fs.rm(fullPath, { force: true });
}

async function tryCreateGitBranch(projectRoot: string, runId: string): Promise<string | null> {
  const branch = `cad-local/${runId.slice(0, 12)}`;
  const result = await execShell(`git checkout -b ${branch}`, {
    cwd: projectRoot,
    timeoutMs: 20_000
  });
  if (result.ok) return branch;
  return null;
}

async function gitDiff(projectRoot: string): Promise<string> {
  const result = await execShell('git diff --no-color', { cwd: projectRoot, timeoutMs: 30_000 });
  return result.ok ? result.stdout : '';
}

async function runCommand(
  projectRoot: string,
  command: string,
  policy: AgentPolicy
): Promise<CommandEvidence> {
  if (!isAllowedCommand(command, policy)) {
    return {
      command,
      ok: false,
      exit_code: 1,
      elapsed_ms: 0,
      stdout: '',
      stderr: `Command is not allowed by policy: ${command}`
    };
  }
  const res = await execShell(command, { cwd: projectRoot, timeoutMs: 30 * 60 * 1000 });
  return {
    command,
    ok: res.ok,
    exit_code: res.exitCode,
    elapsed_ms: res.elapsedMs,
    stdout: res.stdout,
    stderr: res.stderr
  };
}

async function defaultValidationCommands(projectRoot: string): Promise<string[]> {
  const commands: string[] = [];
  if (await fileExists(path.join(projectRoot, 'package.json'))) commands.push('npm test');
  if (await fileExists(path.join(projectRoot, 'dist', 'cli.js')))
    commands.push('node dist/cli.js check');
  return commands.length > 0 ? commands : ['npm test'];
}

function buildSystemPrompt(): string {
  return [
    'You are ContextOS Local Agent.',
    'Return ONLY valid JSON.',
    'You may request file reads or propose a patch plan.',
    '',
    'Allowed actions:',
    '1) {"action":"read_files","paths":["path/to/file.ts",...],"reason":"..."}',
    '2) {"action":"propose_patch","patch":{...},"reason":"..."}',
    '3) {"action":"done","reason":"..."}',
    '',
    'PatchPlan schema:',
    '- summary: string',
    '- justification: string',
    '- operations: [{op:"create",path,content} | {op:"update",path,original_sha256,content} | {op:"delete",path,original_sha256}]',
    '',
    'Rules:',
    '- Use forward slashes in paths.',
    '- Never modify protected paths.',
    '- For update/delete include original_sha256 exactly as provided.',
    '- Keep changes minimal, production-grade, and testable.',
    '- Prefer adding/adjusting tests to prove correctness.'
  ].join('\n');
}

function buildUserPrompt(options: {
  requirement: string;
  contextSummary: string;
  fileSnapshots: FileSnapshot[];
  policy: AgentPolicy;
  phase: 'implement' | 'repair';
  attempt: number;
  lastError?: string;
}): string {
  const files = options.fileSnapshots
    .map((f) => [`FILE: ${f.path}`, `SHA256: ${f.sha256}`, 'CONTENT:', f.prompt_excerpt].join('\n'))
    .join('\n\n');

  const policyText = [
    `max_files_changed=${options.policy.maxFilesChanged}`,
    `max_total_bytes_written=${options.policy.maxTotalBytesWritten}`,
    `max_repairs=${options.policy.maxRepairs}`,
    `protected_paths=${options.policy.protectedPaths.join(', ')}`
  ].join('\n');

  return [
    `PHASE: ${options.phase}`,
    `ATTEMPT: ${options.attempt}`,
    '',
    `REQUIREMENT:\n${options.requirement}`,
    '',
    `CONTEXT_PACKAGE_SUMMARY:\n${options.contextSummary}`,
    '',
    `POLICY:\n${policyText}`,
    ...(options.lastError ? ['', `LAST_ERROR:\n${options.lastError}`] : []),
    '',
    'KNOWN_FILES:',
    files.length > 0 ? files : '(none yet)',
    '',
    'Return next action JSON now.'
  ].join('\n');
}

type AgentAction =
  | { action: 'read_files'; paths: string[]; reason: string }
  | { action: 'propose_patch'; patch: PatchPlan; reason: string }
  | { action: 'done'; reason: string };

function parseAgentAction(raw: string): AgentAction {
  const parsed = safeJsonParse(raw);
  if (!parsed || typeof parsed !== 'object') throw new Error('Model did not return JSON.');
  const obj = parsed as Record<string, unknown>;
  const action = obj.action;
  if (action === 'read_files') {
    const paths = Array.isArray(obj.paths) ? obj.paths.map((p) => String(p)) : [];
    const reason = typeof obj.reason === 'string' ? obj.reason : '';
    if (paths.length === 0) throw new Error('read_files requires non-empty paths.');
    return { action: 'read_files', paths, reason };
  }
  if (action === 'propose_patch') {
    const reason = typeof obj.reason === 'string' ? obj.reason : '';
    const patch = PatchPlanSchema.parse(obj.patch);
    return { action: 'propose_patch', patch, reason };
  }
  if (action === 'done') {
    const reason = typeof obj.reason === 'string' ? obj.reason : '';
    return { action: 'done', reason };
  }
  throw new Error(`Unknown action: ${String(action)}`);
}

async function applyPatchPlan(options: {
  projectRoot: string;
  policy: AgentPolicy;
  patch: PatchPlan;
  snapshots: Map<string, FileSnapshot>;
}): Promise<{ filesChanged: number; bytesWritten: number }> {
  const touched = new Set<string>();
  let bytesWritten = 0;

  for (const op of options.patch.operations) {
    const relPath = toPosixPath(op.path);
    if (isProtectedPath(relPath, options.policy)) {
      throw new Error(`Refusing to modify protected path: ${relPath}`);
    }

    if (op.op === 'create') {
      const full = resolveProjectPath(options.projectRoot, relPath);
      if (await fileExists(full)) throw new Error(`File already exists: ${relPath}`);
      const written = await writeTextFile(options.projectRoot, relPath, op.content);
      bytesWritten += written;
      touched.add(relPath);
      const snap = {
        path: relPath,
        sha256: sha256Hex(op.content),
        content: op.content,
        prompt_excerpt:
          op.content.length > 60_000
            ? `${op.content.slice(0, 60_000)}\n/* truncated */\n`
            : op.content
      };
      options.snapshots.set(relPath, snap);
      continue;
    }

    const prior = options.snapshots.get(relPath);
    if (!prior) throw new Error(`Refusing to ${op.op} without prior read/write: ${relPath}`);
    if (prior.sha256 !== op.original_sha256) {
      throw new Error(
        `SHA mismatch for ${relPath}; expected ${prior.sha256} got ${op.original_sha256}`
      );
    }

    if (op.op === 'update') {
      const written = await writeTextFile(options.projectRoot, relPath, op.content);
      bytesWritten += written;
      touched.add(relPath);
      const next = {
        path: relPath,
        sha256: sha256Hex(op.content),
        content: op.content,
        prompt_excerpt:
          op.content.length > 60_000
            ? `${op.content.slice(0, 60_000)}\n/* truncated */\n`
            : op.content
      };
      options.snapshots.set(relPath, next);
      continue;
    }

    if (op.op === 'delete') {
      await deleteFile(options.projectRoot, relPath);
      touched.add(relPath);
      options.snapshots.delete(relPath);
      continue;
    }
  }

  if (touched.size > options.policy.maxFilesChanged) {
    throw new Error(
      `Patch touches too many files (${touched.size}); policy max is ${options.policy.maxFilesChanged}`
    );
  }
  if (bytesWritten > options.policy.maxTotalBytesWritten) {
    throw new Error(
      `Patch writes too many bytes (${bytesWritten}); policy max is ${options.policy.maxTotalBytesWritten}`
    );
  }

  return { filesChanged: touched.size, bytesWritten };
}

function summarizeCommandFailure(command: CommandEvidence): string {
  const lines = `${command.stderr}\n${command.stdout}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return (
    `Command failed: ${command.command}\nExit: ${command.exit_code}\n` +
    lines.slice(0, 30).join('\n')
  );
}

export type LocalAgentRunOptions = {
  projectRoot: string;
  requirement: string;
  runId?: string;
  createBranch?: boolean;
  provider?: LlmProvider;
  model?: string;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  policy?: Partial<AgentPolicy>;
  maxModelSteps?: number;
};

export async function runLocalAgent(options: LocalAgentRunOptions): Promise<{
  ok: boolean;
  runId: string;
  runDir: string;
  summary: AgentRunSummary;
}> {
  const policy: AgentPolicy = { ...DEFAULT_AGENT_POLICY, ...(options.policy ?? {}) };
  const runIdRaw = options.runId?.trim() ?? '';
  const runId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    runIdRaw
  )
    ? runIdRaw
    : createRunId();
  const dir = await ensureRunDir(options.projectRoot, runId);
  const createdAt = nowIso();

  const baseSummary: AgentRunSummary = {
    schema_version: 1,
    id: runId,
    requirement: options.requirement,
    status: 'running',
    created_at: createdAt,
    updated_at: createdAt,
    started_at: createdAt
  };
  await writeRunSummary(options.projectRoot, baseSummary);
  await appendRunEvent(options.projectRoot, runId, {
    type: 'run_started',
    requirement: options.requirement
  });

  const contextProvider = new ContextProvider({ projectRoot: options.projectRoot });
  const contextSummary = await contextProvider.buildPackageText({
    task: options.requirement,
    format: 'summary',
    strategy: 'adaptive-v2',
    budgetChars: 6000,
    diagnostics: true
  });

  const branch =
    options.createBranch === false ? null : await tryCreateGitBranch(options.projectRoot, runId);

  const snapshots = new Map<string, FileSnapshot>();
  const evidenceSteps: Array<Record<string, unknown>> = [];

  let llmProvider: string | undefined;
  let llmModel: string | undefined;
  let totalIn: number | undefined;
  let totalOut: number | undefined;

  let repairCount = 0;
  let phase: 'implement' | 'repair' = 'implement';
  let lastError: string | undefined;

  const systemPrompt = buildSystemPrompt();
  const maxSteps = Math.max(2, Math.min(24, options.maxModelSteps ?? 10));
  let step = 0;

  let patchStats: { filesChanged: number; bytesWritten: number } | null = null;

  while (true) {
    if (await isRunCanceled(options.projectRoot, runId)) {
      const canceled: AgentRunSummary = {
        ...baseSummary,
        status: 'canceled',
        updated_at: nowIso(),
        completed_at: nowIso(),
        ...(branch ? { branch } : {}),
        error: 'Canceled'
      };
      await writeRunSummary(options.projectRoot, canceled);
      await writeRunEvidence(options.projectRoot, runId, { steps: evidenceSteps });
      await writeRunPatchDiff(options.projectRoot, runId, await gitDiff(options.projectRoot));
      await appendRunEvent(options.projectRoot, runId, { type: 'run_canceled' });
      return { ok: false, runId, runDir: dir, summary: canceled };
    }

    if (step >= maxSteps) {
      const failed: AgentRunSummary = {
        ...baseSummary,
        status: 'failed',
        updated_at: nowIso(),
        completed_at: nowIso(),
        ...(branch ? { branch } : {}),
        ...(llmProvider && llmModel
          ? {
              llm: {
                provider: llmProvider,
                model: llmModel,
                ...(totalIn !== undefined ? { input_tokens: totalIn } : {}),
                ...(totalOut !== undefined ? { output_tokens: totalOut } : {})
              }
            }
          : {}),
        error: lastError ?? 'Exceeded model step budget.'
      };
      await writeRunSummary(options.projectRoot, failed);
      await writeRunEvidence(options.projectRoot, runId, { steps: evidenceSteps });
      await writeRunPatchDiff(options.projectRoot, runId, await gitDiff(options.projectRoot));
      await appendRunEvent(options.projectRoot, runId, { type: 'run_failed', error: failed.error });
      return { ok: false, runId, runDir: dir, summary: failed };
    }

    const userPrompt = buildUserPrompt({
      requirement: options.requirement,
      contextSummary,
      fileSnapshots: [...snapshots.values()],
      policy,
      phase,
      attempt: step + 1,
      ...(lastError ? { lastError } : {})
    });

    const llmStarted = Date.now();
    const response = await callLlm({
      ...(options.provider ? { provider: options.provider } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(options.modelPreference ? { modelPreference: options.modelPreference } : {}),
      jsonOnly: true,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    });
    evidenceSteps.push({
      kind: 'llm',
      name: 'call_llm',
      ok: response.ok,
      started_at: new Date(llmStarted).toISOString(),
      elapsed_ms: Date.now() - llmStarted,
      details: {
        provider: response.provider,
        model: response.model,
        request_id: response.requestId,
        input_tokens: response.inputTokens,
        output_tokens: response.outputTokens,
        phase
      }
    });

    if (!response.ok) {
      lastError = response.error ?? 'LLM call failed';
      step += 1;
      continue;
    }

    llmProvider = response.provider;
    llmModel = response.model;
    if (typeof response.inputTokens === 'number') totalIn = (totalIn ?? 0) + response.inputTokens;
    if (typeof response.outputTokens === 'number')
      totalOut = (totalOut ?? 0) + response.outputTokens;

    let action: AgentAction;
    try {
      action = parseAgentAction(response.content);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      step += 1;
      continue;
    }

    if (action.action === 'read_files') {
      for (const p of action.paths) {
        const rel = toPosixPath(p);
        if (isProtectedPath(rel, policy)) {
          lastError = `Refusing to read protected path: ${rel}`;
          break;
        }
        try {
          const snap = await readTextFile(options.projectRoot, rel);
          snapshots.set(rel, snap);
          await appendRunEvent(options.projectRoot, runId, {
            type: 'file_read',
            path: rel,
            sha256: snap.sha256
          });
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
          break;
        }
      }
      step += 1;
      continue;
    }

    if (action.action === 'done') {
      lastError = 'Model ended without proposing a patch.';
      step += 1;
      continue;
    }

    // propose_patch
    try {
      patchStats = await applyPatchPlan({
        projectRoot: options.projectRoot,
        policy,
        patch: action.patch,
        snapshots
      });
      await appendRunEvent(options.projectRoot, runId, {
        type: 'patch_applied',
        summary: action.patch.summary,
        files_changed: patchStats.filesChanged,
        bytes_written: patchStats.bytesWritten,
        phase
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      step += 1;
      continue;
    }

    const diffText = await gitDiff(options.projectRoot);
    await writeRunPatchDiff(options.projectRoot, runId, diffText);

    const validationCommands = await defaultValidationCommands(options.projectRoot);
    const commandEvidence: CommandEvidence[] = [];
    let validationOk = true;
    let failedCommand: CommandEvidence | null = null;
    for (const command of validationCommands) {
      const started = Date.now();
      const res = await runCommand(options.projectRoot, command, policy);
      commandEvidence.push(res);
      evidenceSteps.push({
        kind: 'command',
        name: command,
        ok: res.ok,
        started_at: new Date(started).toISOString(),
        elapsed_ms: Date.now() - started,
        details: { exit_code: res.exit_code }
      });
      await appendRunEvent(options.projectRoot, runId, {
        type: 'command_executed',
        command,
        ok: res.ok,
        exit_code: res.exit_code,
        elapsed_ms: res.elapsed_ms
      });
      if (!res.ok) {
        validationOk = false;
        failedCommand = res;
        break;
      }
    }

    if (validationOk) {
      const finalSummary: AgentRunSummary = {
        ...baseSummary,
        status: 'completed',
        updated_at: nowIso(),
        completed_at: nowIso(),
        ...(branch ? { branch } : {}),
        ...(llmProvider && llmModel
          ? {
              llm: {
                provider: llmProvider,
                model: llmModel,
                ...(totalIn !== undefined ? { input_tokens: totalIn } : {}),
                ...(totalOut !== undefined ? { output_tokens: totalOut } : {})
              }
            }
          : {}),
        changes: patchStats
          ? { files: patchStats.filesChanged, bytes_written: patchStats.bytesWritten }
          : undefined,
        validation: {
          ok: true,
          commands: validationCommands
        }
      };
      await writeRunEvidence(options.projectRoot, runId, {
        steps: evidenceSteps,
        commands: commandEvidence
      });
      await writeRunSummary(options.projectRoot, finalSummary);
      await appendRunEvent(options.projectRoot, runId, {
        type: 'run_completed',
        validation_ok: true
      });
      return { ok: true, runId, runDir: dir, summary: finalSummary };
    }

    if (repairCount >= policy.maxRepairs) {
      const finalSummary: AgentRunSummary = {
        ...baseSummary,
        status: 'failed',
        updated_at: nowIso(),
        completed_at: nowIso(),
        ...(branch ? { branch } : {}),
        ...(llmProvider && llmModel
          ? {
              llm: {
                provider: llmProvider,
                model: llmModel,
                ...(totalIn !== undefined ? { input_tokens: totalIn } : {}),
                ...(totalOut !== undefined ? { output_tokens: totalOut } : {})
              }
            }
          : {}),
        changes: patchStats
          ? { files: patchStats.filesChanged, bytes_written: patchStats.bytesWritten }
          : undefined,
        validation: {
          ok: false,
          commands: validationCommands
        },
        error: failedCommand ? summarizeCommandFailure(failedCommand) : 'Validation failed'
      };
      await writeRunEvidence(options.projectRoot, runId, {
        steps: evidenceSteps,
        commands: commandEvidence
      });
      await writeRunSummary(options.projectRoot, finalSummary);
      await appendRunEvent(options.projectRoot, runId, {
        type: 'run_failed',
        validation_ok: false
      });
      return { ok: false, runId, runDir: dir, summary: finalSummary };
    }

    // Repair cycle.
    repairCount += 1;
    phase = 'repair';
    lastError = failedCommand ? summarizeCommandFailure(failedCommand) : 'Validation failed';
    step += 1;
  }
}

export { listLocalRuns, readRunSummary };
