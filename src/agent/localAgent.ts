import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ContextProvider } from '../cad-sdk/contextProvider.js';
import { buildCognitionState } from '../cognition/kernel.js';
import { execShell } from '../local/exec.js';
import { planTask } from '../planning/htnPlanner.js';
import { resolveCachePolicy } from '../runtime/cachePolicy.js';
import { loadGraphCache, warmGraphCache } from '../runtime/graphCache.js';
import { loadStoreSnapshot } from '../runtime/storeCache.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { gitDiffWithUntracked } from '../shared/gitDiff.js';
import { createGitWorktree, removeGitWorktree } from '../shared/gitWorktree.js';
import {
  DEFAULT_AGENT_POLICY,
  isAllowedCommand,
  isProtectedPath,
  resolveProjectPath,
  type AgentPolicy
} from './policy.js';
import { PatchPlanSchema, type PatchPlan } from './patchSchema.js';
import { callLlm, type LlmProvider } from './llmClient.js';
import { getSafetyPipeline } from './safety/safetyPipeline.js';
import { MemoryManager } from './memory/memoryManager.js';
import type { AgentRunSummary } from './runSchema.js';
import {
  appendRunEvent,
  createRunId,
  ensureRunDir,
  isRunCanceled,
  listLocalRuns,
  readRunSummary,
  writeRunBudgetArtifact,
  writeRunCacheArtifact,
  writeRunEvidence,
  writeRunOptimizationReport,
  writeRunPatchDiff,
  writeRunRetrievalArtifact,
  writeRunTrace,
  writeRunSummary
} from './runStore.js';
import { getFeedbackLoop } from './feedbackLoop.js';
import {
  buildAgentRunTrace,
  type AgentCacheEffectiveness,
  type AgentRunTrace
} from './efficiency/index.js';
import {
  closeTaskSession,
  recordProductivityEvent,
  startTaskSession,
  toTaskSessionStrategy,
  type ProtocolEventType
} from '../runtime/taskSession.js';
import type { ContextPackage } from '../context-engine/retrieval.js';
import { syncAgentSessionFromLocalRun } from '../telemetry/agentSession.js';

type AgentWorkspace = {
  repoRoot: string;
  workspaceRoot: string;
  mode: 'staged' | 'inplace';
  kind: 'git_worktree' | 'inplace';
  branch?: string;
};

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

async function isGitWorktreeCapableRepo(projectRoot: string): Promise<boolean> {
  const res = await execShell('git rev-parse --is-inside-work-tree', {
    cwd: projectRoot,
    timeoutMs: 10_000
  });
  if (!res.ok) return false;
  const inside = res.stdout.trim().toLowerCase() === 'true';
  if (!inside) return false;
  const worktree = await execShell('git worktree list', { cwd: projectRoot, timeoutMs: 10_000 });
  return worktree.ok;
}

function agentWorktreeRootDir(repoRoot: string): string {
  return path.join(repoRoot, '.cad', 'agent', 'worktrees');
}

async function resolveAgentWorkspace(options: {
  repoRoot: string;
  runId: string;
  mode: 'staged' | 'inplace';
  keepWorktree: boolean;
}): Promise<
  | { ok: true; workspace: AgentWorkspace; cleanup?: () => Promise<void> }
  | { ok: false; error: string }
> {
  if (options.mode === 'inplace') {
    return {
      ok: true,
      workspace: {
        repoRoot: options.repoRoot,
        workspaceRoot: options.repoRoot,
        mode: 'inplace',
        kind: 'inplace'
      }
    };
  }

  const capable = await isGitWorktreeCapableRepo(options.repoRoot);
  if (!capable) {
    return {
      ok: false,
      error:
        'Staged mode requires a git repository with worktrees enabled. Initialize git (git init) or run with --mode inplace.'
    };
  }

  const workspaceRoot = path.join(agentWorktreeRootDir(options.repoRoot), options.runId);
  const short = options.runId.replace(/-/g, '').slice(0, 12);
  const branch = `cad-agent/${short}`;
  const created = await createGitWorktree({
    projectRoot: options.repoRoot,
    workspaceRoot,
    branch
  });
  if (!created.ok) {
    return { ok: false, error: created.error };
  }

  const cleanup = options.keepWorktree
    ? undefined
    : async () => {
        await removeGitWorktree({
          projectRoot: options.repoRoot,
          workspaceRoot: created.workspaceRoot,
          branch: created.branch
        });
      };

  return {
    ok: true,
    workspace: {
      repoRoot: options.repoRoot,
      workspaceRoot: created.workspaceRoot,
      mode: 'staged',
      kind: 'git_worktree',
      branch: created.branch
    },
    ...(cleanup ? { cleanup } : {})
  };
}

async function tryLinkNodeModules(repoRoot: string, workspaceRoot: string): Promise<void> {
  if (repoRoot === workspaceRoot) return;
  const src = path.join(repoRoot, 'node_modules');
  const dest = path.join(workspaceRoot, 'node_modules');
  try {
    const srcStat = await fs.stat(src);
    if (!srcStat.isDirectory()) return;
  } catch {
    return;
  }
  try {
    await fs.lstat(dest);
    return;
  } catch {
    // continue
  }
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  await fs.symlink(src, dest, type).catch(() => undefined);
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
  if (await fileExists(path.join(projectRoot, 'dist', 'cli.js'))) {
    commands.push('node dist/cli.js check');
    commands.push('node dist/cli.js inv check');
  }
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

function renderDeterministicPlanForPrompt(plan: ReturnType<typeof planTask>): string {
  const maxSteps = 12;
  const steps = plan.steps.slice(0, maxSteps).map((step) => `- [${step.phase}] ${step.title}`);
  if (plan.steps.length > maxSteps) {
    steps.push(`- ... (${plan.steps.length - maxSteps} more steps)`);
  }
  const goals = plan.goal_ids.length > 0 ? plan.goal_ids.join(', ') : '(none)';
  const invariants = plan.invariant_ids.length > 0 ? plan.invariant_ids.join(', ') : '(none)';
  return [
    `version=${plan.version}`,
    `family=${plan.family}`,
    `goals=${goals}`,
    `invariants=${invariants}`,
    'steps:',
    ...steps
  ].join('\n');
}

function buildUserPrompt(options: {
  requirement: string;
  contextSummary: string;
  fileSnapshots: FileSnapshot[];
  policy: AgentPolicy;
  phase: 'implement' | 'repair';
  attempt: number;
  plan?: ReturnType<typeof planTask> | null;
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
    ...(options.plan
      ? ['', `DETERMINISTIC_PLAN:\n${renderDeterministicPlanForPrompt(options.plan)}`]
      : []),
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

function renderContextPackageSummary(pkg: ContextPackage): string {
  const lines: string[] = [];
  if (pkg.task) lines.push(`Task: ${pkg.task}`);
  if (pkg.goals.length > 0) lines.push(`Goals: ${pkg.goals.map((goal) => goal.id).join(', ')}`);
  if (pkg.components.length > 0) lines.push(`Components: ${pkg.components.join(', ')}`);
  lines.push(
    `Budget: ${pkg.budget.used}/${pkg.budget.chars} chars (YAML), ${pkg.budget.tokens?.used ?? 0}/${pkg.budget.tokens?.requested ?? 0} tokens, Units: ${pkg.units.length}${pkg.truncated ? ' (truncated)' : ''}`
  );
  if (pkg.cache) {
    const cacheValues = [pkg.cache.retrieval_corpus_cache_hit, pkg.cache.context_index_cache_hit]
      .filter((value) => value !== undefined)
      .map((value) => value === true);
    const reuseRatio =
      cacheValues.length === 0
        ? 0
        : cacheValues.filter((value) => value).length / cacheValues.length;
    lines.push(
      `Cache: mode=${pkg.cache.load_mode}, enabled=${String(pkg.cache.cache_enabled)}, reuse=${(reuseRatio * 100).toFixed(0)}%`
    );
  }
  if (pkg.diagnostics) {
    const weights = pkg.diagnostics.weights;
    lines.push(
      `Weights: core_type=${weights.core_type}, core_applies=${weights.core_applies}, goal=${weights.goal}, component=${weights.component}, task_token=${weights.task_token}, related=${weights.related}`
    );
  }
  lines.push('Return:');
  for (const entry of pkg.units) {
    const why = entry.why.length > 0 ? entry.why.join('; ') : 'matched';
    lines.push(`- ${entry.unit.id}: ${entry.summary} (${entry.unit.type}) - ${why}`);
  }
  if ((pkg.supplemental_sources?.length ?? 0) > 0) {
    lines.push('Supplemental sources:');
    for (const source of pkg.supplemental_sources ?? []) {
      lines.push(
        `- ${source.title}: ${source.summary}${source.path ? ` [${source.path}]` : ''}`
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function toCacheEffectiveness(pkg: ContextPackage): AgentCacheEffectiveness {
  const cacheValues = [
    pkg.cache?.retrieval_corpus_cache_hit,
    pkg.cache?.context_index_cache_hit
  ].filter((value) => value !== undefined);
  return {
    cache_enabled: pkg.cache?.cache_enabled ?? true,
    retrieval_corpus_hit: pkg.cache?.retrieval_corpus_cache_hit ?? null,
    context_index_hit: pkg.cache?.context_index_cache_hit ?? null,
    reuse_ratio:
      cacheValues.length === 0
        ? 0
        : cacheValues.filter((value) => value === true).length / cacheValues.length
  };
}

function summarizeOptimization(trace: AgentRunTrace | undefined):
  | {
      recommended_profile: 'safe' | 'balanced' | 'lean';
      risk_level: 'low' | 'medium' | 'high';
      recommendation_count: number;
      savings_tokens: number;
      savings_usd: number;
    }
  | undefined {
  if (!trace) return undefined;
  return {
    recommended_profile: trace.optimization.recommended_profile,
    risk_level: trace.optimization.risk_level,
    recommendation_count: trace.optimization.recommendations.length,
    savings_tokens: trace.optimization.savings_opportunity.tokens,
    savings_usd: trace.optimization.savings_opportunity.usd
  };
}

async function writeRunIntelligenceArtifacts(options: {
  projectRoot: string;
  runId: string;
  trace?: AgentRunTrace;
  contextPackage?: ContextPackage;
  summary?: AgentRunSummary;
}): Promise<void> {
  if (!options.trace || !options.contextPackage) return;
  await Promise.all([
    writeRunTrace(options.projectRoot, options.runId, options.trace),
    writeRunBudgetArtifact(options.projectRoot, options.runId, options.trace.budget),
    writeRunRetrievalArtifact(options.projectRoot, options.runId, options.trace.retrieval),
    writeRunCacheArtifact(options.projectRoot, options.runId, options.trace.retrieval.cache),
    writeRunOptimizationReport(options.projectRoot, options.runId, options.trace.optimization)
  ]);
  if (options.summary) {
    await syncAgentSessionFromLocalRun({
      projectRoot: options.projectRoot,
      summary: options.summary,
      trace: options.trace
    }).catch(() => undefined);
  }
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
  mode?: 'staged' | 'inplace';
  keepWorktree?: boolean;
  validate?: boolean;
  validation?: string[];
  analytics?: boolean;
  budgetTokens?: number;
  budgetUsd?: number;
  maxContextUnits?: number;
  emitTrace?: boolean;
  progress?: (update: { phase: string; pct: number; message: string }) => void | Promise<void>;
  provider?: LlmProvider;
  model?: string;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  policy?: Partial<AgentPolicy>;
  maxModelSteps?: number;
};

function safeReportProgress(
  reporter: LocalAgentRunOptions['progress'],
  update: { phase: string; pct: number; message: string }
): void {
  if (!reporter) return;
  try {
    const result = reporter(update);
    if (result && typeof (result as Promise<void>).then === 'function') {
      void (result as Promise<void>).catch(() => undefined);
    }
  } catch {
    // ignore progress reporter failures
  }
}

export async function runLocalAgent(options: LocalAgentRunOptions): Promise<{
  ok: boolean;
  runId: string;
  runDir: string;
  summary: AgentRunSummary;
  trace?: AgentRunTrace;
}> {
  const policy: AgentPolicy = { ...DEFAULT_AGENT_POLICY, ...(options.policy ?? {}) };
  const repoRoot = options.projectRoot;
  const runIdRaw = options.runId?.trim() ?? '';
  const runId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    runIdRaw
  )
    ? runIdRaw
    : createRunId();
  const dir = await ensureRunDir(repoRoot, runId);
  const createdAt = nowIso();
  const mode = options.mode ?? 'staged';
  const keepWorktree = options.keepWorktree ?? false;
  const validationEnabled = options.validate ?? true;
  const analyticsEnabled = options.analytics ?? true;
  const validationOverrides = options.validation?.map((cmd) => cmd.trim()).filter(Boolean) ?? [];

  const workspaceResult = await resolveAgentWorkspace({
    repoRoot,
    runId,
    mode,
    keepWorktree
  });
  if (!workspaceResult.ok) {
    const failed: AgentRunSummary = {
      schema_version: 1,
      id: runId,
      requirement: options.requirement,
      status: 'failed',
      created_at: createdAt,
      updated_at: createdAt,
      started_at: createdAt,
      completed_at: createdAt,
      error: workspaceResult.error
    };
    await writeRunSummary(repoRoot, failed);
    await writeRunEvidence(repoRoot, runId, {
      workspace: { repoRoot, workspaceRoot: repoRoot, mode, kind: 'inplace' },
      steps: [
        {
          kind: 'workspace',
          name: 'resolve_workspace',
          ok: false,
          started_at: createdAt,
          elapsed_ms: 0,
          details: { error: workspaceResult.error, mode }
        }
      ]
    });
    await writeRunPatchDiff(repoRoot, runId, '');
    return { ok: false, runId, runDir: dir, summary: failed };
  }

  const workspace = workspaceResult.workspace;
  const workspaceCleanup = workspaceResult.cleanup;

  const baseSummary: AgentRunSummary = {
    schema_version: 1,
    id: runId,
    requirement: options.requirement,
    status: 'running',
    created_at: createdAt,
    updated_at: createdAt,
    started_at: createdAt,
    ...(workspace.branch ? { branch: workspace.branch } : {})
  };
  await writeRunSummary(repoRoot, baseSummary);
  await appendRunEvent(repoRoot, runId, {
    type: 'run_started',
    requirement: options.requirement,
    workspace: {
      mode: workspace.mode,
      kind: workspace.kind,
      workspace_root: toPosixPath(path.relative(repoRoot, workspace.workspaceRoot) || '.')
    }
  });
  safeReportProgress(options.progress, { phase: 'init', pct: 0, message: 'run started' });
  safeReportProgress(options.progress, {
    phase: 'workspace',
    pct: 3,
    message: `mode=${workspace.mode} kind=${workspace.kind}`
  });

  await tryLinkNodeModules(repoRoot, workspace.workspaceRoot);

  const contextProvider = new ContextProvider({ projectRoot: repoRoot });
  const contextPackage = await contextProvider.buildPackage({
    task: options.requirement,
    strategy: 'adaptive-v2',
    ...(options.budgetTokens !== undefined
      ? { budgetTokens: options.budgetTokens }
      : { budgetChars: 6000 }),
    ...(options.maxContextUnits !== undefined ? { maxUnits: options.maxContextUnits } : {}),
    diagnostics: true,
    explain: true
  });
  let contextSummary = renderContextPackageSummary(contextPackage);
  safeReportProgress(options.progress, { phase: 'context', pct: 10, message: 'context ready' });
  const validationCommands = validationEnabled
    ? validationOverrides.length > 0
      ? validationOverrides
      : await defaultValidationCommands(workspace.workspaceRoot)
    : [];

  const snapshots = new Map<string, FileSnapshot>();
  const evidenceSteps: Array<Record<string, unknown>> = [];
  evidenceSteps.push({
    kind: 'workspace',
    name: 'workspace_resolved',
    ok: true,
    started_at: createdAt,
    elapsed_ms: 0,
    details: {
      repo_root: toPosixPath(repoRoot),
      workspace_root: toPosixPath(path.relative(repoRoot, workspace.workspaceRoot) || '.'),
      mode: workspace.mode,
      kind: workspace.kind,
      ...(workspace.branch ? { branch: workspace.branch } : {})
    }
  });

  let deterministicPlan: ReturnType<typeof planTask> | null = null;
  let activeGoalsStr: string[] = [];
  let activeInvariantsStr: string[] = [];
  let taskSessionId: string | undefined;

  try {
    const snapshotResult = await loadStoreSnapshot({ projectRoot: repoRoot });
    const snapshot = snapshotResult.snapshot;
    const payload = snapshot.payload;

    const selectedGoals = payload.goals
      .filter((goal) => goal.status === 'active')
      .map((goal) => ({ id: goal.id, statement: goal.statement }));

    activeGoalsStr = selectedGoals.map((g) => `[${g.id}] ${g.statement}`);

    const selectedComponents = payload.components.map((component) => ({
      id: component.id,
      status: component.status,
      dependencies: component.relationships.dependencies
    }));

    activeInvariantsStr = payload.invariants.map(
      (inv) => `[${inv.id}] (${inv.category} - ${inv.violation.severity}) ${inv.statement.informal}`
    );

    let graphMetrics: ReturnType<typeof buildCognitionState>['metrics'];
    const graphCache = await loadGraphCache({
      key: snapshot.fingerprint_key,
      projectRoot: repoRoot
    });
    if (graphCache.cacheHit) {
      graphMetrics = graphCache.metrics;
    } else {
      const state = buildCognitionState({
        snapshot: {
          fingerprint_key: snapshot.fingerprint_key,
          payload
        },
        options: { includeRuntimeInGraph: false }
      });
      graphMetrics = state.metrics;
      if (resolveCachePolicy() === 'read-write') {
        await warmGraphCache({
          key: snapshot.fingerprint_key,
          graph: state.graph,
          metrics: state.metrics,
          projectRoot: repoRoot
        }).catch(() => undefined);
      }
    }

    deterministicPlan = planTask({
      task: options.requirement,
      goals: selectedGoals,
      invariants: payload.invariants.map((invariant) => ({
        id: invariant.id,
        category: invariant.category,
        severity: invariant.violation.severity,
        statement: invariant.statement.informal
      })),
      components: selectedComponents,
      graphMetrics: {
        orphan_context_ids: graphMetrics.orphan_context_ids,
        hotspots: graphMetrics.hotspots.map((hotspot) => ({
          id: hotspot.id,
          total_degree: hotspot.total_degree
        }))
      }
    });

    evidenceSteps.push({
      kind: 'plan',
      name: 'htn_plan',
      ok: true,
      started_at: nowIso(),
      elapsed_ms: 0,
      details: { version: deterministicPlan.version, family: deterministicPlan.family }
    });
  } catch (error) {
    evidenceSteps.push({
      kind: 'plan',
      name: 'htn_plan',
      ok: false,
      started_at: nowIso(),
      elapsed_ms: 0,
      details: { error: error instanceof Error ? error.message : String(error) }
    });
  }

  // --- Memory Manager pre-load ---
  const memoryManager = new MemoryManager({ projectRoot: repoRoot });
  const memPrep = await memoryManager.prepareForTask({
    requirement: options.requirement,
    contextSummary,
    activatedGoals: activeGoalsStr,
    activatedInvariants: activeInvariantsStr
  });
  safeReportProgress(options.progress, {
    phase: 'memory',
    pct: 12,
    message: `lessons=${memPrep.lessonsLoaded} similar_tasks=${memPrep.similarEpisodesFound}`
  });
  contextSummary = memoryManager.buildContextWindow();
  const planningText = deterministicPlan ? renderDeterministicPlanForPrompt(deterministicPlan) : '';

  try {
    const taskSession = await startTaskSession(
      {
        task: options.requirement,
        strategy: toTaskSessionStrategy(contextPackage.strategy),
        active_goal_ids: contextPackage.goals.map((goal) => goal.id),
        context_package_ids: contextPackage.units.map((entry) => entry.unit.id),
        ...(deterministicPlan ? { plan_summary: deterministicPlan.summary } : {}),
        protocol_events: ['invariants_checked', 'success_criteria_defined']
      },
      { projectRoot: repoRoot }
    );
    taskSessionId = taskSession.id;
    await recordProductivityEvent(
      {
        type: 'task_start',
        session_id: taskSession.id,
        task: options.requirement,
        ...(validationCommands.length > 0 ? { command_count: validationCommands.length } : {}),
        metadata: {
          run_id: runId,
          mode: workspace.mode,
          strategy: contextPackage.strategy
        }
      },
      { projectRoot: repoRoot, enabled: analyticsEnabled }
    );
  } catch {
    // Local telemetry is additive and must not block the run.
  }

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
  const buildTrace = (): AgentRunTrace =>
    buildAgentRunTrace({
      mode: 'run',
      runId,
      requirement: options.requirement,
      contextPackage,
      strategy: contextPackage.strategy,
      ...((llmProvider ?? options.provider)
        ? { provider: (llmProvider ?? options.provider)! }
        : {}),
      ...((llmModel ?? options.model) ? { model: llmModel ?? options.model } : {}),
      ...(options.modelPreference ? { modelPreference: options.modelPreference } : {}),
      ...(options.budgetTokens !== undefined ? { budgetTokens: options.budgetTokens } : {}),
      ...(options.budgetUsd !== undefined ? { budgetUsd: options.budgetUsd } : {}),
      ...(options.maxContextUnits !== undefined
        ? { maxContextUnits: options.maxContextUnits }
        : {}),
      subagentCount: 0,
      importSource: 'contextos-local-run',
      systemPrompt,
      planningText,
      validationCommands,
      ...(totalIn !== undefined ? { actualInputTokens: totalIn } : {}),
      ...(totalOut !== undefined ? { actualOutputTokens: totalOut } : {}),
      cache: toCacheEffectiveness(contextPackage)
    });

  try {
    while (true) {
      if (await isRunCanceled(repoRoot, runId)) {
        const trace = buildTrace();
        const canceled: AgentRunSummary = {
          ...baseSummary,
          status: 'canceled',
          updated_at: nowIso(),
          completed_at: nowIso(),
          ...(workspace.branch ? { branch: workspace.branch } : {}),
          ...(taskSessionId ? { task_session_id: taskSessionId } : {}),
          retrieval: {
            strategy: trace.retrieval.strategy,
            selected_units: trace.retrieval.selected_units,
            skipped_units: trace.retrieval.skipped_units,
            truncated: trace.retrieval.truncated
          },
          token_budget: trace.budget,
          token_usage: trace.prompt.token_usage,
          ...(trace.cost.estimated ? { cost_estimate: trace.cost.estimated } : {}),
          cache_effectiveness: trace.retrieval.cache,
          waste_drivers: trace.optimization.waste_drivers,
          optimization: summarizeOptimization(trace),
          error: 'Canceled'
        };
        await writeRunSummary(repoRoot, canceled);
        await writeRunEvidence(repoRoot, runId, {
          workspace,
          ...(deterministicPlan ? { plan: deterministicPlan } : {}),
          steps: evidenceSteps
        });
        await writeRunIntelligenceArtifacts({
          projectRoot: repoRoot,
          runId,
          trace,
          contextPackage,
          summary: canceled
        });
        await writeRunPatchDiff(
          repoRoot,
          runId,
          await gitDiffWithUntracked(workspace.workspaceRoot)
        );
        if (taskSessionId) {
          await closeTaskSession(
            {
              id: taskSessionId,
              success: false,
              protocol_events: ['changes_executed'],
              notes: 'Canceled local agent run.'
            },
            { projectRoot: repoRoot }
          ).catch(() => undefined);
          await recordProductivityEvent(
            {
              type: 'task_close',
              session_id: taskSessionId,
              task: options.requirement,
              ...(validationCommands.length > 0
                ? { command_count: validationCommands.length }
                : {}),
              metadata: {
                run_id: runId,
                status: 'canceled'
              }
            },
            { projectRoot: repoRoot, enabled: analyticsEnabled }
          ).catch(() => undefined);
        }
        await appendRunEvent(repoRoot, runId, { type: 'run_canceled' });
        safeReportProgress(options.progress, { phase: 'canceled', pct: 100, message: 'canceled' });
        return { ok: false, runId, runDir: dir, summary: canceled, trace };
      }

      if (step >= maxSteps) {
        const trace = buildTrace();
        const failed: AgentRunSummary = {
          ...baseSummary,
          status: 'failed',
          updated_at: nowIso(),
          completed_at: nowIso(),
          ...(workspace.branch ? { branch: workspace.branch } : {}),
          ...(taskSessionId ? { task_session_id: taskSessionId } : {}),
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
          retrieval: {
            strategy: trace.retrieval.strategy,
            selected_units: trace.retrieval.selected_units,
            skipped_units: trace.retrieval.skipped_units,
            truncated: trace.retrieval.truncated
          },
          token_budget: trace.budget,
          token_usage: trace.prompt.token_usage,
          ...(trace.cost.estimated ? { cost_estimate: trace.cost.estimated } : {}),
          ...(trace.cost.actual ? { cost_actual: trace.cost.actual } : {}),
          cache_effectiveness: trace.retrieval.cache,
          waste_drivers: trace.optimization.waste_drivers,
          optimization: summarizeOptimization(trace),
          error: lastError ?? 'Exceeded model step budget.'
        };
        await memoryManager.recordOutcome({
          requirement: options.requirement,
          ok: false,
          summary: 'Failed to complete task within step limits.',
          filesModified: patchStats ? [...snapshots.keys()] : [],
          llmCalls: step,
          durationMs: Date.now() - Date.parse(createdAt),
          errors: [failed.error!],
          lessons: ['Agent got stuck in a loop or exceeded budget.']
        });
        await writeRunSummary(repoRoot, failed);
        await writeRunEvidence(repoRoot, runId, {
          workspace,
          ...(deterministicPlan ? { plan: deterministicPlan } : {}),
          steps: evidenceSteps
        });
        await writeRunIntelligenceArtifacts({
          projectRoot: repoRoot,
          runId,
          trace,
          contextPackage,
          summary: failed
        });
        await writeRunPatchDiff(
          repoRoot,
          runId,
          await gitDiffWithUntracked(workspace.workspaceRoot)
        );
        if (taskSessionId) {
          await closeTaskSession(
            {
              id: taskSessionId,
              success: false,
              protocol_events: ['changes_executed'],
              notes: failed.error
            },
            { projectRoot: repoRoot }
          ).catch(() => undefined);
          await recordProductivityEvent(
            {
              type: 'task_close',
              session_id: taskSessionId,
              task: options.requirement,
              ...(validationCommands.length > 0
                ? { command_count: validationCommands.length }
                : {}),
              metadata: {
                run_id: runId,
                status: 'failed'
              }
            },
            { projectRoot: repoRoot, enabled: analyticsEnabled }
          ).catch(() => undefined);
        }
        await appendRunEvent(repoRoot, runId, { type: 'run_failed', error: failed.error });
        safeReportProgress(options.progress, {
          phase: 'failed',
          pct: 100,
          message: failed.error ?? 'failed'
        });
        return { ok: false, runId, runDir: dir, summary: failed, trace };
      }

      const stepPct = 10 + Math.floor(((step + 1) / maxSteps) * 40);
      safeReportProgress(options.progress, {
        phase: phase === 'implement' ? 'planning' : 'repair_planning',
        pct: Math.min(50, Math.max(10, stepPct)),
        message: `model_step=${step + 1}/${maxSteps}`
      });

      const userPrompt = buildUserPrompt({
        requirement: options.requirement,
        contextSummary,
        fileSnapshots: [...snapshots.values()],
        policy,
        phase,
        attempt: step + 1,
        ...(deterministicPlan ? { plan: deterministicPlan } : {}),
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
        safeReportProgress(options.progress, {
          phase: 'read_files',
          pct: 55,
          message: action.reason ?? 'reading files'
        });
        for (const p of action.paths) {
          const rel = toPosixPath(p);
          if (isProtectedPath(rel, policy)) {
            lastError = `Refusing to read protected path: ${rel}`;
            break;
          }
          try {
            const snap = await readTextFile(workspace.workspaceRoot, rel);
            snapshots.set(rel, snap);
            await appendRunEvent(repoRoot, runId, {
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
        safeReportProgress(options.progress, {
          phase: 'apply_patch',
          pct: 60,
          message: action.patch.summary
        });
        patchStats = await applyPatchPlan({
          projectRoot: workspace.workspaceRoot,
          policy,
          patch: action.patch,
          snapshots
        });
        await appendRunEvent(repoRoot, runId, {
          type: 'patch_applied',
          summary: action.patch.summary,
          files_changed: patchStats.filesChanged,
          bytes_written: patchStats.bytesWritten,
          phase
        });
        safeReportProgress(options.progress, {
          phase: 'patch_applied',
          pct: 70,
          message: `files_changed=${patchStats.filesChanged} bytes_written=${patchStats.bytesWritten}`
        });
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        step += 1;
        continue;
      }

      const diffText = await gitDiffWithUntracked(workspace.workspaceRoot);
      await writeRunPatchDiff(repoRoot, runId, diffText);

      // --- Safety pipeline check (post-patch, pre-validation) ---
      const safetyPipeline = getSafetyPipeline();
      const patchedFilesList = action.patch.operations.map((op) => toPosixPath(op.path));
      const patchedContents = action.patch.operations
        .filter((op) => op.op === 'create' || op.op === 'update')
        .map((op) => (op as { content?: string }).content ?? '')
        .join('\n');
      const safetyResult = await safetyPipeline.check({
        output: patchedContents,
        guardrailContext: {
          projectRoot: workspace.workspaceRoot,
          requirement: options.requirement,
          iteration: step,
          totalTokensUsed: totalIn ?? 0,
          tokenBudget: 100_000,
          elapsedMs: Date.now() - Date.parse(createdAt),
          timeBudgetMs: 30 * 60 * 1000,
          filesModified: patchedFilesList,
          linesAdded: patchStats.bytesWritten,
          linesRemoved: 0
        },
        validationContext: {
          knownFiles: [...snapshots.keys()]
        }
      });
      await appendRunEvent(repoRoot, runId, {
        type: 'safety_check',
        safe: safetyResult.safe,
        duration_ms: safetyResult.durationMs,
        summary: safetyResult.summary
      });
      safeReportProgress(options.progress, {
        phase: 'safety_check',
        pct: 72,
        message: safetyResult.safe ? 'safety checks passed' : 'safety issue detected'
      });
      if (!safetyResult.safe) {
        lastError = `Safety check failed:\n${safetyResult.summary}`;
        step += 1;
        continue;
      }

      const commandEvidence: CommandEvidence[] = [];
      let validationOk = true;
      let failedCommand: CommandEvidence | null = null;
      if (validationEnabled) {
        safeReportProgress(options.progress, {
          phase: 'validation',
          pct: 75,
          message: `commands=${validationCommands.length}`
        });
        for (const command of validationCommands) {
          const started = Date.now();
          safeReportProgress(options.progress, {
            phase: 'validation_command',
            pct: 80,
            message: command
          });
          const res = await runCommand(workspace.workspaceRoot, command, policy);
          commandEvidence.push(res);
          evidenceSteps.push({
            kind: 'command',
            name: command,
            ok: res.ok,
            started_at: new Date(started).toISOString(),
            elapsed_ms: Date.now() - started,
            details: { exit_code: res.exit_code }
          });
          await appendRunEvent(repoRoot, runId, {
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
      }

      if (validationOk) {
        const trace = buildTrace();
        const finalSummary: AgentRunSummary = {
          ...baseSummary,
          status: 'completed',
          updated_at: nowIso(),
          completed_at: nowIso(),
          ...(workspace.branch ? { branch: workspace.branch } : {}),
          ...(taskSessionId ? { task_session_id: taskSessionId } : {}),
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
          retrieval: {
            strategy: trace.retrieval.strategy,
            selected_units: trace.retrieval.selected_units,
            skipped_units: trace.retrieval.skipped_units,
            truncated: trace.retrieval.truncated
          },
          token_budget: trace.budget,
          token_usage: trace.prompt.token_usage,
          ...(trace.cost.estimated ? { cost_estimate: trace.cost.estimated } : {}),
          ...(trace.cost.actual ? { cost_actual: trace.cost.actual } : {}),
          cache_effectiveness: trace.retrieval.cache,
          waste_drivers: trace.optimization.waste_drivers,
          optimization: summarizeOptimization(trace),
          changes: patchStats
            ? { files: patchStats.filesChanged, bytes_written: patchStats.bytesWritten }
            : undefined,
          ...(validationEnabled
            ? {
                validation: {
                  ok: true,
                  commands: validationCommands
                }
              }
            : {})
        };
        await writeRunEvidence(repoRoot, runId, {
          workspace,
          ...(deterministicPlan ? { plan: deterministicPlan } : {}),
          steps: evidenceSteps,
          commands: commandEvidence
        });
        await writeRunIntelligenceArtifacts({
          projectRoot: repoRoot,
          runId,
          trace,
          contextPackage,
          summary: finalSummary
        });
        await writeRunSummary(repoRoot, finalSummary);
        await appendRunEvent(repoRoot, runId, {
          type: 'run_completed',
          ...(validationEnabled ? { validation_ok: true } : { validation_skipped: true })
        });
        if (taskSessionId) {
          const successProtocolEvents: ProtocolEventType[] = ['changes_executed'];
          if (validationEnabled) successProtocolEvents.push('tests_run');
          successProtocolEvents.push('docs_updated');
          await closeTaskSession(
            {
              id: taskSessionId,
              success: true,
              context_ids: contextPackage.units.map((entry) => entry.unit.id),
              protocol_events: successProtocolEvents,
              notes: `Local agent run ${runId} completed successfully.`
            },
            { projectRoot: repoRoot }
          ).catch(() => undefined);
          await recordProductivityEvent(
            {
              type: 'task_close',
              session_id: taskSessionId,
              task: options.requirement,
              ...(validationCommands.length > 0
                ? { command_count: validationCommands.length }
                : {}),
              metadata: {
                run_id: runId,
                status: 'completed',
                model: llmModel ?? options.model ?? 'unknown'
              }
            },
            { projectRoot: repoRoot, enabled: analyticsEnabled }
          ).catch(() => undefined);
        }
        getFeedbackLoop().recordOutcome({
          generationId: runId,
          taskTitle: options.requirement.slice(0, 100),
          strategy: 'other',
          moduleKind: 'other',
          status: 'success',
          qualityScore: 100,
          revisionCount: repairCount,
          totalTokensUsed: (totalIn || 0) + (totalOut || 0),
          durationMs: Date.now() - Date.parse(createdAt),
          violations: [],
          errorPatterns: [],
          successfulPatterns: [],
          timestamp: nowIso()
        });
        await memoryManager.recordOutcome({
          requirement: options.requirement,
          ok: true,
          summary: `Successfully completed task in ${step + 1} steps.`,
          filesModified: patchStats ? [...snapshots.keys()] : [],
          llmCalls: step + 1,
          durationMs: Date.now() - Date.parse(createdAt),
          errors: [],
          lessons: ['Task completed successfully without unrecoverable errors.']
        });
        safeReportProgress(options.progress, {
          phase: 'completed',
          pct: 100,
          message: 'completed'
        });
        return { ok: true, runId, runDir: dir, summary: finalSummary, trace };
      }

      if (repairCount >= policy.maxRepairs) {
        const trace = buildTrace();
        const finalSummary: AgentRunSummary = {
          ...baseSummary,
          status: 'failed',
          updated_at: nowIso(),
          completed_at: nowIso(),
          ...(workspace.branch ? { branch: workspace.branch } : {}),
          ...(taskSessionId ? { task_session_id: taskSessionId } : {}),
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
          retrieval: {
            strategy: trace.retrieval.strategy,
            selected_units: trace.retrieval.selected_units,
            skipped_units: trace.retrieval.skipped_units,
            truncated: trace.retrieval.truncated
          },
          token_budget: trace.budget,
          token_usage: trace.prompt.token_usage,
          ...(trace.cost.estimated ? { cost_estimate: trace.cost.estimated } : {}),
          ...(trace.cost.actual ? { cost_actual: trace.cost.actual } : {}),
          cache_effectiveness: trace.retrieval.cache,
          waste_drivers: trace.optimization.waste_drivers,
          optimization: summarizeOptimization(trace),
          changes: patchStats
            ? { files: patchStats.filesChanged, bytes_written: patchStats.bytesWritten }
            : undefined,
          ...(validationEnabled
            ? {
                validation: {
                  ok: false,
                  commands: validationCommands
                }
              }
            : {}),
          error: failedCommand ? summarizeCommandFailure(failedCommand) : 'Validation failed'
        };
        await writeRunEvidence(repoRoot, runId, {
          workspace,
          ...(deterministicPlan ? { plan: deterministicPlan } : {}),
          steps: evidenceSteps,
          commands: commandEvidence
        });
        await writeRunIntelligenceArtifacts({
          projectRoot: repoRoot,
          runId,
          trace,
          contextPackage,
          summary: finalSummary
        });
        await writeRunSummary(repoRoot, finalSummary);
        await appendRunEvent(repoRoot, runId, {
          type: 'run_failed',
          ...(validationEnabled ? { validation_ok: false } : { validation_skipped: true })
        });
        if (taskSessionId) {
          const failureProtocolEvents: ProtocolEventType[] = ['changes_executed'];
          if (validationEnabled) failureProtocolEvents.push('tests_run');
          await closeTaskSession(
            {
              id: taskSessionId,
              success: false,
              context_ids: contextPackage.units.map((entry) => entry.unit.id),
              protocol_events: failureProtocolEvents,
              notes: finalSummary.error
            },
            { projectRoot: repoRoot }
          ).catch(() => undefined);
          await recordProductivityEvent(
            {
              type: 'task_close',
              session_id: taskSessionId,
              task: options.requirement,
              ...(validationCommands.length > 0
                ? { command_count: validationCommands.length }
                : {}),
              metadata: {
                run_id: runId,
                status: 'failed',
                model: llmModel ?? options.model ?? 'unknown'
              }
            },
            { projectRoot: repoRoot, enabled: analyticsEnabled }
          ).catch(() => undefined);
        }
        getFeedbackLoop().recordOutcome({
          generationId: runId,
          taskTitle: options.requirement.slice(0, 100),
          strategy: 'other',
          moduleKind: 'other',
          status: 'failure',
          qualityScore: 0,
          revisionCount: repairCount,
          totalTokensUsed: (totalIn || 0) + (totalOut || 0),
          durationMs: Date.now() - Date.parse(createdAt),
          violations: [],
          errorPatterns: [failedCommand?.command || 'Unknown error'],
          successfulPatterns: [],
          timestamp: nowIso()
        });
        await memoryManager.recordOutcome({
          requirement: options.requirement,
          ok: false,
          summary: 'Failed validation steps, exceeded max repairs.',
          filesModified: patchStats ? [...snapshots.keys()] : [],
          llmCalls: step + 1,
          durationMs: Date.now() - Date.parse(createdAt),
          errors: [failedCommand ? summarizeCommandFailure(failedCommand) : 'Validation failed'],
          lessons: ['Agent patch failed validation commands.']
        });
        safeReportProgress(options.progress, {
          phase: 'failed',
          pct: 100,
          message: finalSummary.error ?? 'failed'
        });
        return { ok: false, runId, runDir: dir, summary: finalSummary, trace };
      }

      // Repair cycle.
      repairCount += 1;
      phase = 'repair';
      lastError = failedCommand ? summarizeCommandFailure(failedCommand) : 'Validation failed';
      step += 1;
    }
  } finally {
    if (workspaceCleanup) {
      safeReportProgress(options.progress, {
        phase: 'workspace_cleanup',
        pct: 99,
        message: workspace.kind === 'git_worktree' ? 'removing worktree' : 'cleanup'
      });
      await workspaceCleanup().catch(() => undefined);
    }
  }
}

export { listLocalRuns, readRunSummary };
