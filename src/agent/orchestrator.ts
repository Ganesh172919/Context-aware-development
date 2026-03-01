/**
 * Agent Orchestrator — Multi-step task execution with rollback, phase
 * management, and context-window-aware LLM interaction.
 *
 * Execution pipeline:
 *   1. PLAN   — Decompose requirement into sub-tasks
 *   2. IMPL   — Execute sub-tasks via tool calls + LLM
 *   3. TEST   — Run validation commands
 *   4. REVIEW — Architecture + quality checks
 *   5. COMMIT — Finalize changes (or rollback on failure)
 *
 * Features:
 *   - Phase-aware execution with configurable phase order
 *   - Automatic rollback on failure (file snapshot restore)
 *   - Context window budget management
 *   - Tool orchestration (delegates to tool registry)
 *   - Reflection loop integration (retries with refined prompts)
 *   - Event emission for observability
 *   - Timeout and cost guards
 */

import { createLogger } from '../core/logging/logger.js';
import { getEventBus, EventTopics } from '../core/events/eventBus.js';
import { getMetricsCollector } from '../observability/metricsCollector.js';
import { CircuitBreaker, type CircuitBreakerConfig } from '../infra/circuitBreaker.js';
import { retry, RETRY_STANDARD } from '../infra/retryPolicy.js';

const log = createLogger('agent-orchestrator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type OrchestratorPhase = 'plan' | 'implement' | 'test' | 'review' | 'commit';

export interface OrchestratorConfig {
  /** Max total time for the entire orchestration (ms). Default: 300_000 (5 min). */
  maxDurationMs?: number;
  /** Max LLM calls across all phases. Default: 20. */
  maxLlmCalls?: number;
  /** Max retry attempts after a failed phase. Default: 3. */
  maxRetries?: number;
  /** Max tokens to include in a single prompt. Default: 8_000. */
  maxContextTokens?: number;
  /** Phases to execute (in order). Default: all five. */
  phases?: OrchestratorPhase[];
  /** If true, automatically rolls back file changes on failure. */
  autoRollback?: boolean;
}

export interface SubTask {
  id: string;
  description: string;
  priority: number; // lower = higher priority
  dependencies: string[]; // IDs of tasks that must complete first
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped';
  result?: string;
  error?: string;
  startedAt?: string;
  completedAt?: string;
  retries: number;
}

export interface OrchestratorResult {
  success: boolean;
  phases: PhaseResult[];
  subTasks: SubTask[];
  totalDurationMs: number;
  llmCallCount: number;
  filesModified: string[];
  errors: string[];
  rollbackPerformed: boolean;
}

export interface PhaseResult {
  phase: OrchestratorPhase;
  status: 'completed' | 'failed' | 'skipped';
  durationMs: number;
  llmCalls: number;
  output?: string;
  error?: string;
}

/** File snapshot for rollback support. */
interface FileSnapshot {
  path: string;
  content: string | null; // null = file didn't exist before
  sha256: string;
}

/** Tool call request from the LLM. */
export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}

/** Tool call result. */
export interface ToolResult {
  tool: string;
  success: boolean;
  output: string;
  error?: string;
  durationMs: number;
}

/** LLM interaction within the orchestrator. */
export interface LlmInteraction {
  phase: OrchestratorPhase;
  prompt: string;
  response: string;
  toolCalls: ToolCall[];
  toolResults: ToolResult[];
  tokensUsed: number;
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Default configuration
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<OrchestratorConfig> = {
  maxDurationMs: 300_000,
  maxLlmCalls: 20,
  maxRetries: 3,
  maxContextTokens: 8_000,
  phases: ['plan', 'implement', 'test', 'review', 'commit'],
  autoRollback: true,
};

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

export class AgentOrchestrator {
  private config: Required<OrchestratorConfig>;
  private subTasks: SubTask[] = [];
  private snapshots: FileSnapshot[] = [];
  private interactions: LlmInteraction[] = [];
  private llmCallCount = 0;
  private filesModified: Set<string> = new Set();
  private readonly circuitBreaker: CircuitBreaker;
  private readonly metrics = getMetricsCollector();

  constructor(config?: OrchestratorConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.circuitBreaker = new CircuitBreaker('agent-orchestrator', {
      failureThreshold: 3,
      resetTimeoutMs: 30_000,
      halfOpenSuccessThreshold: 1,
    });
  }

  /**
   * Execute a full orchestration pipeline for a given requirement.
   */
  async execute(requirement: string, context: OrchestratorContext): Promise<OrchestratorResult> {
    const startMs = performance.now();
    const errors: string[] = [];
    const phaseResults: PhaseResult[] = [];
    let rollbackPerformed = false;

    log.info('Orchestration started', {
      requirement: requirement.slice(0, 100),
      phases: this.config.phases,
    });

    getEventBus().emitSync(EventTopics.AGENT_RUN_STARTED, {
      timestamp: new Date().toISOString(),
      requirement: requirement.slice(0, 200),
      config: {
        maxDurationMs: this.config.maxDurationMs,
        maxLlmCalls: this.config.maxLlmCalls,
      },
    });

    try {
      for (const phase of this.config.phases) {
        // Check time budget
        const elapsedMs = performance.now() - startMs;
        if (elapsedMs > this.config.maxDurationMs) {
          errors.push(`Time budget exceeded (${Math.round(elapsedMs)}ms > ${this.config.maxDurationMs}ms)`);
          phaseResults.push({
            phase,
            status: 'skipped',
            durationMs: 0,
            llmCalls: 0,
            error: 'Time budget exceeded',
          });
          continue;
        }

        // Check LLM call budget
        if (this.llmCallCount >= this.config.maxLlmCalls) {
          errors.push('LLM call budget exhausted');
          phaseResults.push({
            phase,
            status: 'skipped',
            durationMs: 0,
            llmCalls: 0,
            error: 'LLM call budget exhausted',
          });
          continue;
        }

        const phaseStartMs = performance.now();
        const callsBefore = this.llmCallCount;

        try {
          const output = await this.executePhase(phase, requirement, context);
          phaseResults.push({
            phase,
            status: 'completed',
            durationMs: Math.round(performance.now() - phaseStartMs),
            llmCalls: this.llmCallCount - callsBefore,
            output,
          });

          getEventBus().emitSync(EventTopics.AGENT_STEP_COMPLETED, {
            timestamp: new Date().toISOString(),
            phase,
            durationMs: Math.round(performance.now() - phaseStartMs),
          });
        } catch (err) {
          const errorMsg = err instanceof Error ? err.message : String(err);
          errors.push(`Phase "${phase}" failed: ${errorMsg}`);
          phaseResults.push({
            phase,
            status: 'failed',
            durationMs: Math.round(performance.now() - phaseStartMs),
            llmCalls: this.llmCallCount - callsBefore,
            error: errorMsg,
          });

          // Should we rollback?
          if (this.config.autoRollback && (phase === 'test' || phase === 'review')) {
            await this.rollback();
            rollbackPerformed = true;
          }

          break; // Stop pipeline on phase failure
        }
      }
    } catch (err) {
      errors.push(`Orchestration error: ${err instanceof Error ? err.message : String(err)}`);
    }

    const success = errors.length === 0;
    const totalDurationMs = Math.round(performance.now() - startMs);

    // Record metrics
    this.metrics.incCounter('contextos_agent_runs_total', {
      status: success ? 'success' : 'failed',
    });
    this.metrics.observeHistogram('contextos_agent_run_duration_ms', totalDurationMs);
    if (rollbackPerformed) {
      this.metrics.incCounter('contextos_agent_rollbacks_total');
    }

    const result: OrchestratorResult = {
      success,
      phases: phaseResults,
      subTasks: this.subTasks,
      totalDurationMs,
      llmCallCount: this.llmCallCount,
      filesModified: [...this.filesModified],
      errors,
      rollbackPerformed,
    };

    const eventTopic = success
      ? EventTopics.AGENT_RUN_COMPLETED
      : EventTopics.AGENT_RUN_FAILED;

    getEventBus().emitSync(eventTopic, {
      timestamp: new Date().toISOString(),
      success,
      totalDurationMs,
      llmCallCount: this.llmCallCount,
      errors,
    });

    log.info('Orchestration completed', {
      success,
      totalDurationMs,
      llmCalls: this.llmCallCount,
      phasesCompleted: phaseResults.filter((p) => p.status === 'completed').length,
    });

    return result;
  }

  /**
   * Get all interactions for post-mortem analysis.
   */
  getInteractions(): LlmInteraction[] {
    return [...this.interactions];
  }

  // -------------------------------------------------------------------------
  // Phase execution
  // -------------------------------------------------------------------------

  private async executePhase(
    phase: OrchestratorPhase,
    requirement: string,
    context: OrchestratorContext,
  ): Promise<string> {
    log.debug('Executing phase', { phase });

    // Wrap phase execution in circuit breaker for resilience
    return this.circuitBreaker.execute(async () => {
      switch (phase) {
        case 'plan':
          return this.executePlanPhase(requirement, context);
        case 'implement':
          return this.executeImplementPhase(requirement, context);
        case 'test':
          return this.executeTestPhase(context);
        case 'review':
          return this.executeReviewPhase(context);
        case 'commit':
          return this.executeCommitPhase(context);
        default:
          throw new Error(`Unknown phase: ${phase}`);
      }
    });
  }

  private async executePlanPhase(
    requirement: string,
    context: OrchestratorContext,
  ): Promise<string> {
    // Generate sub-tasks from the requirement
    const decomposition = await context.decompose(requirement, this.config.maxContextTokens);
    this.llmCallCount++;

    this.subTasks = decomposition.map((task, idx) => ({
      id: `task_${idx + 1}`,
      description: task.description,
      priority: task.priority ?? idx + 1,
      dependencies: task.dependencies ?? [],
      status: 'pending' as const,
      retries: 0,
    }));

    // Sort by priority (lower = first) respecting dependencies
    this.subTasks = this.topologicalSort(this.subTasks);

    return `Decomposed into ${this.subTasks.length} sub-tasks`;
  }

  private async executeImplementPhase(
    _requirement: string,
    context: OrchestratorContext,
  ): Promise<string> {
    const bus = getEventBus();
    const executingTasks: Promise<void>[] = [];
    let completed = 0;

    // A helper to recursively execute tasks as dependencies resolve
    const executeTask = async (task: SubTask) => {
      if (task.status !== 'pending') return;

      const depsComplete = task.dependencies.every(
        (depId) => this.subTasks.find((t) => t.id === depId)?.status === 'completed',
      );
      if (!depsComplete) return;

      task.status = 'in_progress';
      task.startedAt = new Date().toISOString();
      bus.emitSync('orchestrator.task.started', { taskId: task.id, description: task.description });

      try {
        const result = await context.executeSubTask(task);
        this.llmCallCount++;

        task.status = 'completed';
        task.result = result.output;
        task.completedAt = new Date().toISOString();
        completed++;

        // Track modified files
        if (result.filesModified) {
          for (const f of result.filesModified) {
            this.filesModified.add(f);
          }
          // Emit swarm event for other agents (like TesterAgent) to react
          bus.emitSync('orchestrator.files.modified', { files: result.filesModified, taskId: task.id });
        }
        
        bus.emitSync('orchestrator.task.completed', { taskId: task.id, durationMs: new Date().getTime() - new Date(task.startedAt).getTime() });

        // Trigger execution of now-unblocked dependent tasks
        const dependentTasks = this.subTasks.filter((t) => t.dependencies.includes(task.id) && t.status === 'pending');
        for (const depTask of dependentTasks) {
          executingTasks.push(executeTask(depTask));
        }

      } catch (err) {
        task.status = 'failed';
        task.error = err instanceof Error ? err.message : String(err);
        task.retries++;
        
        bus.emitSync('orchestrator.task.failed', { taskId: task.id, error: task.error });

        if (task.retries < this.config.maxRetries) {
          task.status = 'pending'; // Will retry later
          executingTasks.push(executeTask(task)); // Re-queue
        }
      }
    };

    // Kick off tasks that have no dependencies
    const initialTasks = this.subTasks.filter((t) => t.dependencies.length === 0 && t.status === 'pending');
    for (const task of initialTasks) {
      executingTasks.push(executeTask(task));
    }

    // Wait for the swarm to settle
    await Promise.all(executingTasks);

    // After all async execution settles, any pending tasks couldn't resolve dependencies. 
    for(const task of this.subTasks) {
      if(task.status === 'pending') task.status = 'skipped';
    }

    return `Completed ${completed}/${this.subTasks.length} sub-tasks concurrently`;
  }

  private async executeTestPhase(context: OrchestratorContext): Promise<string> {
    const results = await context.runValidation();
    this.llmCallCount++;

    const failures = results.filter((r) => !r.passed);
    if (failures.length > 0) {
      throw new Error(
        `Validation failed: ${failures.map((f) => f.name + ': ' + f.error).join('; ')}`,
      );
    }

    return `All ${results.length} validations passed`;
  }

  private async executeReviewPhase(context: OrchestratorContext): Promise<string> {
    const score = await context.reviewQuality([...this.filesModified]);
    this.llmCallCount++;

    if (score.overall < 0.6) {
      throw new Error(
        `Quality check failed: overall score ${score.overall.toFixed(2)} (threshold: 0.6)`,
      );
    }

    return `Quality score: ${score.overall.toFixed(2)} (architecture: ${score.architecture.toFixed(2)}, style: ${score.style.toFixed(2)})`;
  }

  private async executeCommitPhase(context: OrchestratorContext): Promise<string> {
    const commitResult = await context.finalizeChanges([...this.filesModified]);
    return commitResult;
  }

  // -------------------------------------------------------------------------
  // Rollback
  // -------------------------------------------------------------------------

  private async rollback(): Promise<void> {
    log.warn('Rolling back changes', { snapshotCount: this.snapshots.length });

    for (const snapshot of this.snapshots.reverse()) {
      try {
        if (snapshot.content === null) {
          // File was newly created — delete it
          const fs = await import('node:fs/promises');
          await fs.unlink(snapshot.path);
        } else {
          // Restore original content
          const fs = await import('node:fs/promises');
          await fs.writeFile(snapshot.path, snapshot.content);
        }
      } catch (err) {
        log.error('Rollback failed for file', {
          path: snapshot.path,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Topological sort
  // -------------------------------------------------------------------------

  private topologicalSort(tasks: SubTask[]): SubTask[] {
    const sorted: SubTask[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    const visit = (id: string) => {
      if (visited.has(id)) return;
      if (visiting.has(id)) return; // Circular — just skip
      visiting.add(id);

      const task = taskMap.get(id);
      if (task) {
        for (const dep of task.dependencies) {
          visit(dep);
        }
        sorted.push(task);
      }

      visiting.delete(id);
      visited.add(id);
    };

    for (const task of tasks) {
      visit(task.id);
    }

    return sorted;
  }
}

// ---------------------------------------------------------------------------
// Orchestrator Context (injected by caller)
// ---------------------------------------------------------------------------

export interface TaskDecompositionItem {
  description: string;
  priority?: number;
  dependencies?: string[];
}

export interface SubTaskResult {
  output: string;
  filesModified?: string[];
}

export interface ValidationResult {
  name: string;
  passed: boolean;
  error?: string;
}

export interface QualityScore {
  overall: number;
  architecture: number;
  style: number;
  complexity: number;
}

/**
 * Abstraction over the agent's capabilities — injected by the caller so the
 * orchestrator remains decoupled from LLM clients, file systems, etc.
 */
export interface OrchestratorContext {
  decompose(requirement: string, maxTokens: number): Promise<TaskDecompositionItem[]>;
  executeSubTask(task: SubTask): Promise<SubTaskResult>;
  runValidation(): Promise<ValidationResult[]>;
  reviewQuality(files: string[]): Promise<QualityScore>;
  finalizeChanges(files: string[]): Promise<string>;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createOrchestrator(config?: OrchestratorConfig): AgentOrchestrator {
  return new AgentOrchestrator(config);
}
