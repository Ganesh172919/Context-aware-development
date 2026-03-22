/**
 * Agent Kernel — single internal engine interface for all agent runs.
 *
 * Design goals:
 * - One codepath for staged runs (no separate "advanced" class)
 * - Inputs: requirement + projectRoot + mode + budgets + validation commands
 * - Outputs: run summary + artifacts + patch plan + evidence
 * - "Advanced" mode becomes a config profile, not a separate class
 *
 * The kernel orchestrates:
 *   1. Context retrieval (ContextProvider.buildPackage)
 *   2. Plan generation (HTN planner)
 *   3. LLM-driven implementation
 *   4. Validation (tests, invariants, architecture guards)
 *   5. Evidence collection
 *   6. Patch generation
 */
import path from 'node:path';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface KernelRunConfig {
  /** Project root directory */
  projectRoot: string;
  /** High-level requirement text */
  requirement: string;
  /** Workspace mode: staged (git worktree) or inplace */
  mode: 'staged' | 'inplace';
  /** Validation commands to run after changes */
  validationCommands?: string[];
  /** Maximum tokens for the context package */
  budgetTokens?: number;
  /** Maximum context units */
  budgetUnits?: number;
  /** LLM provider */
  provider?: string;
  /** Model name */
  model?: string;
  /** Model preference: balanced | quality | cost */
  modelPreference?: 'balanced' | 'quality' | 'cost';
  /** Agent profile — replaces the old "advanced" mode flag */
  profile?: 'default' | 'thorough' | 'quick';
  /** Whether to validate after changes */
  validate?: boolean;
  /** Progress callback */
  progress?: (update: KernelProgress) => void;
}

export interface KernelProgress {
  phase: KernelPhase;
  pct: number;
  message: string;
  elapsed_ms?: number;
}

export type KernelPhase =
  | 'init'
  | 'context_retrieval'
  | 'planning'
  | 'implementation'
  | 'validation'
  | 'evidence'
  | 'complete'
  | 'failed';

export interface KernelRunResult {
  ok: boolean;
  runId: string;
  artifactsDir: string;
  summary: KernelRunSummary;
  evidence?: KernelEvidence;
  patch?: KernelPatch;
}

export interface KernelRunSummary {
  id: string;
  status: 'completed' | 'failed' | 'canceled';
  requirement: string;
  created_at: string;
  completed_at: string;
  elapsed_ms: number;
  mode: 'staged' | 'inplace';
  profile: string;
  provider?: string;
  model?: string;
  context_units_used: number;
  plan_steps: number;
  changes?: {
    files: number;
    insertions: number;
    deletions: number;
  };
  validation?: {
    commands: string[];
    passed: boolean;
    results: Array<{
      command: string;
      ok: boolean;
      exit_code: number;
      elapsed_ms: number;
    }>;
  };
  error?: string;
}

export interface KernelEvidence {
  context_package_summary: string;
  plan_summary: string;
  implementation_summary: string;
  validation_results: Array<{
    command: string;
    ok: boolean;
    exit_code: number;
  }>;
  invariant_check?: {
    ok: boolean;
    violations: string[];
  };
}

export interface KernelPatch {
  patch_diff: string;
  files_changed: string[];
  patch_path: string;
}

// ---------------------------------------------------------------------------
// Profile resolution
// ---------------------------------------------------------------------------

interface ResolvedProfile {
  maxContextUnits: number;
  maxPlanSteps: number;
  maxLlmCalls: number;
  contextStrategy: string;
  validateAfterEachStep: boolean;
}

const PROFILES: Record<string, ResolvedProfile> = {
  default: {
    maxContextUnits: 50,
    maxPlanSteps: 10,
    maxLlmCalls: 5,
    contextStrategy: 'adaptive-v2',
    validateAfterEachStep: false,
  },
  thorough: {
    maxContextUnits: 100,
    maxPlanSteps: 25,
    maxLlmCalls: 15,
    contextStrategy: 'adaptive-v2',
    validateAfterEachStep: true,
  },
  quick: {
    maxContextUnits: 20,
    maxPlanSteps: 5,
    maxLlmCalls: 3,
    contextStrategy: 'hybrid-v2',
    validateAfterEachStep: false,
  },
};

export function resolveProfile(name?: string): ResolvedProfile {
  return PROFILES[name ?? 'default'] ?? PROFILES['default']!;
}

// ---------------------------------------------------------------------------
// Kernel (stub — orchestration hooks for implementation)
// ---------------------------------------------------------------------------

/**
 * Generate a unique run ID.
 */
function generateRunId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${ts}-${rand}`;
}

/**
 * Run the agent kernel. This is a transitional experimental entry point while
 * the stable local-agent flow remains the canonical v1 execution path.
 *
 * The current implementation delegates to the existing `runLocalAgent()` under
 * the hood. Future iterations will inline the stages (context → plan → impl →
 * validate → evidence → patch) directly in the kernel for better control.
 */
export async function runKernel(config: KernelRunConfig): Promise<KernelRunResult> {
  const runId = generateRunId();
  const createdAt = new Date().toISOString();
  const startMs = performance.now();
  const profile = resolveProfile(config.profile);
  const artifactsDir = path.join(config.projectRoot, '.cad', 'runs', runId);

  config.progress?.({
    phase: 'init',
    pct: 0,
    message: `Starting agent kernel (profile=${config.profile ?? 'default'}, mode=${config.mode})`,
  });

  try {
    // For now, delegate to the existing localAgent.  The kernel will
    // progressively absorb the stages in subsequent iterations.
    const { runLocalAgent } = await import('../localAgent.js');

    const result = await runLocalAgent({
      projectRoot: config.projectRoot,
      requirement: config.requirement,
      mode: config.mode,
      validate: config.validate ?? true,
      ...(config.validationCommands && config.validationCommands.length > 0
        ? { validation: config.validationCommands }
        : {}),
      ...(config.provider ? { provider: config.provider as any } : {}),
      ...(config.model ? { model: config.model } : {}),
      modelPreference: config.modelPreference ?? 'balanced',
    });

    const elapsedMs = Math.round(performance.now() - startMs);

    config.progress?.({
      phase: result.ok ? 'complete' : 'failed',
      pct: 100,
      message: result.ok ? 'Agent run completed' : 'Agent run failed',
      elapsed_ms: elapsedMs,
    });

    return {
      ok: result.ok,
      runId: result.runId,
      artifactsDir: result.runDir,
      summary: {
        id: result.runId,
        status: result.ok ? 'completed' : 'failed',
        requirement: config.requirement,
        created_at: createdAt,
        completed_at: new Date().toISOString(),
        elapsed_ms: elapsedMs,
        mode: config.mode,
        profile: config.profile ?? 'default',
        provider: config.provider,
        model: config.model,
        context_units_used: result.summary.context_units_used ?? 0,
        plan_steps: result.summary.plan_steps ?? 0,
        changes: result.summary.changes,
        validation: result.summary.validation,
        error: result.summary.error,
      },
    };
  } catch (error) {
    const elapsedMs = Math.round(performance.now() - startMs);
    const errMsg = error instanceof Error ? error.message : String(error);

    config.progress?.({
      phase: 'failed',
      pct: 100,
      message: errMsg,
      elapsed_ms: elapsedMs,
    });

    return {
      ok: false,
      runId,
      artifactsDir,
      summary: {
        id: runId,
        status: 'failed',
        requirement: config.requirement,
        created_at: createdAt,
        completed_at: new Date().toISOString(),
        elapsed_ms: elapsedMs,
        mode: config.mode,
        profile: config.profile ?? 'default',
        provider: config.provider,
        model: config.model,
        context_units_used: 0,
        plan_steps: 0,
        error: errMsg,
      },
    };
  }
}
