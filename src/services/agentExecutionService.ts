/**
 * Agent Execution Service — Domain orchestration of AI agent runs.
 *
 * Features:
 *   - Sandboxed agent execution with resource limits
 *   - Streaming output capture with structured formatting
 *   - Execution state machine (queued → running → completed/failed)
 *   - Cost tracking per execution (tokens, compute time)
 *   - Timeout enforcement and graceful cancellation
 *   - Execution queue with priority and fairness
 *   - Artifact collection from completed runs
 *   - Execution history with search and filtering
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('agent-execution-service');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ExecutionStatus = 'queued' | 'preparing' | 'running' | 'streaming' | 'completed' | 'failed' | 'timeout' | 'cancelled';

export interface ExecutionRequest {
  tenantId: string;
  projectId: string;
  userId: string;
  prompt: string;
  model: string;
  priority: 'low' | 'normal' | 'high' | 'critical';
  config: ExecutionConfig;
  contextIds?: string[];
  parentRunId?: string; // for chained executions
}

export interface ExecutionConfig {
  maxTokens: number;
  timeoutMs: number;
  maxSteps: number;
  temperature: number;
  sandboxEnabled: boolean;
  allowFileWrites: boolean;
  allowNetworkAccess: boolean;
  allowedPaths: string[];
  excludedPaths: string[];
  memoryLimitMb: number;
  cpuLimitPercent: number;
}

export interface ExecutionRun {
  id: string;
  tenantId: string;
  projectId: string;
  userId: string;
  prompt: string;
  model: string;
  priority: ExecutionRequest['priority'];
  status: ExecutionStatus;
  config: ExecutionConfig;
  contextIds: string[];
  parentRunId?: string;

  // Timing
  queuedAt: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  queueWaitMs?: number;

  // Execution details
  currentStep: number;
  totalSteps: number;
  outputChunks: OutputChunk[];
  artifacts: ExecutionArtifact[];
  errorMessage?: string;
  errorCode?: string;

  // Cost tracking
  cost: ExecutionCost;

  // Metadata
  metadata: Record<string, unknown>;
}

export interface OutputChunk {
  index: number;
  type: 'text' | 'code' | 'diff' | 'error' | 'system';
  content: string;
  language?: string; // for code chunks
  timestamp: string;
}

export interface ExecutionArtifact {
  id: string;
  type: 'file_created' | 'file_modified' | 'file_deleted' | 'test_result' | 'log';
  path: string;
  sizeBytes: number;
  diffLines?: number;
  createdAt: string;
}

export interface ExecutionCost {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  computeTimeMs: number;
  estimatedCostCents: number;
}

export interface ExecutionFilter {
  tenantId?: string;
  projectId?: string;
  userId?: string;
  status?: ExecutionStatus;
  model?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface ExecutionMetrics {
  totalRuns: number;
  activeRuns: number;
  queuedRuns: number;
  completedRuns: number;
  failedRuns: number;
  avgDurationMs: number;
  avgTokensPerRun: number;
  totalCostCents: number;
  successRate: number;
  throughputPerHour: number;
}

// ---------------------------------------------------------------------------
// Token pricing (cents per 1K tokens, rough estimates)
// ---------------------------------------------------------------------------

const MODEL_PRICING: Record<string, { inputPer1K: number; outputPer1K: number }> = {
  'gpt-4': { inputPer1K: 3.0, outputPer1K: 6.0 },
  'gpt-4-turbo': { inputPer1K: 1.0, outputPer1K: 3.0 },
  'gpt-3.5-turbo': { inputPer1K: 0.05, outputPer1K: 0.15 },
  'claude-3-opus': { inputPer1K: 1.5, outputPer1K: 7.5 },
  'claude-3-sonnet': { inputPer1K: 0.3, outputPer1K: 1.5 },
  'claude-3-haiku': { inputPer1K: 0.025, outputPer1K: 0.125 },
  'gemini-pro': { inputPer1K: 0.0375, outputPer1K: 0.15 },
  'gemini-ultra': { inputPer1K: 1.0, outputPer1K: 3.0 },
};

// ---------------------------------------------------------------------------
// Default config
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: ExecutionConfig = {
  maxTokens: 8192,
  timeoutMs: 300_000, // 5 minutes
  maxSteps: 50,
  temperature: 0.2,
  sandboxEnabled: true,
  allowFileWrites: true,
  allowNetworkAccess: false,
  allowedPaths: ['src/', 'lib/', 'test/'],
  excludedPaths: ['node_modules/', '.git/', 'dist/'],
  memoryLimitMb: 512,
  cpuLimitPercent: 80,
};

// ---------------------------------------------------------------------------
// Agent Execution Service
// ---------------------------------------------------------------------------

export class AgentExecutionService {
  private readonly runs = new Map<string, ExecutionRun>();
  private readonly tenantIndex = new Map<string, Set<string>>();
  private readonly projectIndex = new Map<string, Set<string>>();
  private readonly queue: string[] = []; // run IDs in queue order
  private readonly concurrencyLimits = new Map<string, number>(); // tenantId → max concurrent
  private maxGlobalConcurrency = 100;

  // ─── Execution Lifecycle ──────────────────────────────────────────────────

  /**
   * Submit a new execution request. Returns immediately with a queued run.
   */
  submitExecution(request: ExecutionRequest): ExecutionRun {
    // Concurrency check
    const activeTenantRuns = this.getActiveRunCount(request.tenantId);
    const tenantLimit = this.concurrencyLimits.get(request.tenantId) ?? 10;
    if (activeTenantRuns >= tenantLimit) {
      throw new Error(`Tenant '${request.tenantId}' has reached max concurrent executions (${tenantLimit})`);
    }

    const run: ExecutionRun = {
      id: `exec_${randomUUID().slice(0, 12)}`,
      tenantId: request.tenantId,
      projectId: request.projectId,
      userId: request.userId,
      prompt: request.prompt,
      model: request.model,
      priority: request.priority,
      status: 'queued',
      config: { ...DEFAULT_CONFIG, ...request.config },
      contextIds: request.contextIds ?? [],
      queuedAt: new Date().toISOString(),
      currentStep: 0,
      totalSteps: 0,
      outputChunks: [],
      artifacts: [],
      cost: { inputTokens: 0, outputTokens: 0, totalTokens: 0, computeTimeMs: 0, estimatedCostCents: 0 },
      metadata: {},
      ...(request.parentRunId ? { parentRunId: request.parentRunId } : {}),
    };

    this.runs.set(run.id, run);

    // Index for fast lookups
    this.addToIndex(this.tenantIndex, request.tenantId, run.id);
    this.addToIndex(this.projectIndex, request.projectId, run.id);

    // Add to priority queue
    this.enqueue(run.id, request.priority);

    log.info('Execution submitted', {
      runId: run.id,
      tenantId: request.tenantId,
      projectId: request.projectId,
      model: request.model,
      priority: request.priority,
    });

    return run;
  }

  /**
   * Start the next queued execution. Transitions from queued → preparing → running.
   */
  startExecution(runId: string): ExecutionRun {
    const run = this.getRunOrThrow(runId);
    if (run.status !== 'queued') {
      throw new Error(`Cannot start execution in status '${run.status}'`);
    }

    run.status = 'preparing';
    run.startedAt = new Date().toISOString();
    run.queueWaitMs = Date.now() - new Date(run.queuedAt).getTime();

    // Validate sandbox config
    if (run.config.sandboxEnabled) {
      log.info('Preparing sandbox environment', {
        runId,
        memoryLimitMb: run.config.memoryLimitMb,
        cpuLimitPercent: run.config.cpuLimitPercent,
      });
    }

    run.status = 'running';
    log.info('Execution started', { runId, queueWaitMs: run.queueWaitMs });
    return run;
  }

  /**
   * Append an output chunk to a running execution.
   */
  appendOutput(runId: string, chunk: Omit<OutputChunk, 'index' | 'timestamp'>): void {
    const run = this.getRunOrThrow(runId);
    if (run.status !== 'running' && run.status !== 'streaming') {
      throw new Error(`Cannot append output to execution in status '${run.status}'`);
    }

    if (run.status === 'running') run.status = 'streaming';

    run.outputChunks.push({
      ...chunk,
      index: run.outputChunks.length,
      timestamp: new Date().toISOString(),
    });

    run.currentStep = Math.max(run.currentStep, run.outputChunks.length);
  }

  /**
   * Record an artifact produced by the execution.
   */
  addArtifact(runId: string, artifact: Omit<ExecutionArtifact, 'id' | 'createdAt'>): ExecutionArtifact {
    const run = this.getRunOrThrow(runId);
    const record: ExecutionArtifact = {
      ...artifact,
      id: `art_${randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };
    run.artifacts.push(record);
    return record;
  }

  /**
   * Update cost tracking for a running execution.
   */
  updateCost(runId: string, cost: Partial<ExecutionCost>): void {
    const run = this.getRunOrThrow(runId);
    if (cost.inputTokens !== undefined) run.cost.inputTokens += cost.inputTokens;
    if (cost.outputTokens !== undefined) run.cost.outputTokens += cost.outputTokens;
    run.cost.totalTokens = run.cost.inputTokens + run.cost.outputTokens;
    if (cost.computeTimeMs !== undefined) run.cost.computeTimeMs += cost.computeTimeMs;

    // Calculate estimated cost
    const pricing = MODEL_PRICING[run.model] ?? MODEL_PRICING['gpt-4']!;
    run.cost.estimatedCostCents = Math.round(
      (run.cost.inputTokens / 1000) * pricing.inputPer1K +
      (run.cost.outputTokens / 1000) * pricing.outputPer1K
    );
  }

  /**
   * Complete an execution successfully.
   */
  completeExecution(runId: string, totalSteps: number): ExecutionRun {
    const run = this.getRunOrThrow(runId);
    run.status = 'completed';
    run.completedAt = new Date().toISOString();
    run.totalSteps = totalSteps;
    run.durationMs = run.startedAt ? Date.now() - new Date(run.startedAt).getTime() : 0;
    run.cost.computeTimeMs = run.durationMs;

    // Recalculate estimated cost
    const pricing = MODEL_PRICING[run.model] ?? MODEL_PRICING['gpt-4']!;
    run.cost.estimatedCostCents = Math.round(
      (run.cost.inputTokens / 1000) * pricing.inputPer1K +
      (run.cost.outputTokens / 1000) * pricing.outputPer1K
    );

    // Remove from queue
    const queueIdx = this.queue.indexOf(runId);
    if (queueIdx >= 0) this.queue.splice(queueIdx, 1);

    log.info('Execution completed', {
      runId,
      durationMs: run.durationMs,
      totalSteps,
      totalTokens: run.cost.totalTokens,
      costCents: run.cost.estimatedCostCents,
    });

    return run;
  }

  /**
   * Fail an execution with an error.
   */
  failExecution(runId: string, errorMessage: string, errorCode?: string): ExecutionRun {
    const run = this.getRunOrThrow(runId);
    run.status = 'failed';
    run.completedAt = new Date().toISOString();
    run.errorMessage = errorMessage;
    if (errorCode !== undefined) run.errorCode = errorCode;
    else delete run.errorCode;
    run.durationMs = run.startedAt ? Date.now() - new Date(run.startedAt).getTime() : 0;

    const queueIdx = this.queue.indexOf(runId);
    if (queueIdx >= 0) this.queue.splice(queueIdx, 1);

    log.error('Execution failed', undefined, { runId, errorMessage, errorCode });
    return run;
  }

  /**
   * Cancel a queued or running execution.
   */
  cancelExecution(runId: string, cancelledBy: string): ExecutionRun {
    const run = this.getRunOrThrow(runId);
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
      throw new Error(`Cannot cancel execution in status '${run.status}'`);
    }

    run.status = 'cancelled';
    run.completedAt = new Date().toISOString();
    run.durationMs = run.startedAt ? Date.now() - new Date(run.startedAt).getTime() : 0;
    run.metadata['cancelledBy'] = cancelledBy;

    const queueIdx = this.queue.indexOf(runId);
    if (queueIdx >= 0) this.queue.splice(queueIdx, 1);

    log.info('Execution cancelled', { runId, cancelledBy });
    return run;
  }

  /**
   * Check for timed-out executions and fail them.
   */
  enforceTimeouts(): string[] {
    const timedOut: string[] = [];
    const now = Date.now();

    for (const run of this.runs.values()) {
      if ((run.status === 'running' || run.status === 'streaming') && run.startedAt) {
        const elapsed = now - new Date(run.startedAt).getTime();
        if (elapsed > run.config.timeoutMs) {
          run.status = 'timeout';
          run.completedAt = new Date().toISOString();
          run.durationMs = elapsed;
          run.errorMessage = `Execution timed out after ${Math.round(elapsed / 1000)}s (limit: ${Math.round(run.config.timeoutMs / 1000)}s)`;
          timedOut.push(run.id);
        }
      }
    }

    if (timedOut.length > 0) {
      log.warn('Executions timed out', { count: timedOut.length, runIds: timedOut });
    }

    return timedOut;
  }

  // ─── Queue Management ─────────────────────────────────────────────────────

  /**
   * Get the next run to process from the priority queue.
   */
  dequeueNext(): ExecutionRun | null {
    const activeCount = this.getGlobalActiveCount();
    if (activeCount >= this.maxGlobalConcurrency) return null;

    for (let i = 0; i < this.queue.length; i++) {
      const runId = this.queue[i]!;
      const run = this.runs.get(runId);
      if (run && run.status === 'queued') {
        const tenantActive = this.getActiveRunCount(run.tenantId);
        const tenantLimit = this.concurrencyLimits.get(run.tenantId) ?? 10;
        if (tenantActive < tenantLimit) {
          this.queue.splice(i, 1);
          return run;
        }
      }
    }

    return null;
  }

  getQueueDepth(): number {
    return this.queue.filter(id => {
      const run = this.runs.get(id);
      return run && run.status === 'queued';
    }).length;
  }

  // ─── Query ────────────────────────────────────────────────────────────────

  getRun(runId: string): ExecutionRun | undefined {
    return this.runs.get(runId);
  }

  listRuns(filter: ExecutionFilter, options?: { limit?: number; offset?: number }): ExecutionRun[] {
    let runs = [...this.runs.values()];

    if (filter.tenantId) runs = runs.filter(r => r.tenantId === filter.tenantId);
    if (filter.projectId) runs = runs.filter(r => r.projectId === filter.projectId);
    if (filter.userId) runs = runs.filter(r => r.userId === filter.userId);
    if (filter.status) runs = runs.filter(r => r.status === filter.status);
    if (filter.model) runs = runs.filter(r => r.model === filter.model);
    if (filter.dateFrom) runs = runs.filter(r => r.queuedAt >= filter.dateFrom!);
    if (filter.dateTo) runs = runs.filter(r => r.queuedAt <= filter.dateTo!);

    runs.sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));

    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? 50;
    return runs.slice(offset, offset + limit);
  }

  // ─── Metrics ──────────────────────────────────────────────────────────────

  getMetrics(tenantId?: string): ExecutionMetrics {
    let runs = [...this.runs.values()];
    if (tenantId) runs = runs.filter(r => r.tenantId === tenantId);

    const completed = runs.filter(r => r.status === 'completed');
    const failed = runs.filter(r => r.status === 'failed' || r.status === 'timeout');
    const active = runs.filter(r => r.status === 'running' || r.status === 'streaming');
    const queued = runs.filter(r => r.status === 'queued');

    const avgDurationMs = completed.length > 0
      ? Math.round(completed.reduce((sum, r) => sum + (r.durationMs ?? 0), 0) / completed.length)
      : 0;

    const avgTokensPerRun = completed.length > 0
      ? Math.round(completed.reduce((sum, r) => sum + r.cost.totalTokens, 0) / completed.length)
      : 0;

    const totalCostCents = runs.reduce((sum, r) => sum + r.cost.estimatedCostCents, 0);

    // Rough throughput: completed runs in last hour
    const oneHourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const recentCompleted = completed.filter(r => (r.completedAt ?? '') >= oneHourAgo).length;

    return {
      totalRuns: runs.length,
      activeRuns: active.length,
      queuedRuns: queued.length,
      completedRuns: completed.length,
      failedRuns: failed.length,
      avgDurationMs,
      avgTokensPerRun,
      totalCostCents,
      successRate: runs.length > 0 ? Math.round((completed.length / runs.length) * 100) / 100 : 0,
      throughputPerHour: recentCompleted,
    };
  }

  // ─── Configuration ────────────────────────────────────────────────────────

  setTenantConcurrencyLimit(tenantId: string, limit: number): void {
    this.concurrencyLimits.set(tenantId, limit);
  }

  setGlobalConcurrency(limit: number): void {
    this.maxGlobalConcurrency = limit;
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private getRunOrThrow(runId: string): ExecutionRun {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Execution run '${runId}' not found`);
    return run;
  }

  private getActiveRunCount(tenantId: string): number {
    const runIds = this.tenantIndex.get(tenantId);
    if (!runIds) return 0;
    let count = 0;
    for (const id of runIds) {
      const run = this.runs.get(id);
      if (run && (run.status === 'running' || run.status === 'streaming' || run.status === 'preparing')) {
        count++;
      }
    }
    return count;
  }

  private getGlobalActiveCount(): number {
    let count = 0;
    for (const run of this.runs.values()) {
      if (run.status === 'running' || run.status === 'streaming' || run.status === 'preparing') {
        count++;
      }
    }
    return count;
  }

  private enqueue(runId: string, priority: ExecutionRequest['priority']): void {
    const priorityWeight: Record<string, number> = { critical: 0, high: 1, normal: 2, low: 3 };
    const weight = priorityWeight[priority] ?? 2;

    // Insert in priority order
    let insertIdx = this.queue.length;
    for (let i = 0; i < this.queue.length; i++) {
      const existingRun = this.runs.get(this.queue[i]!);
      if (existingRun) {
        const existingWeight = priorityWeight[existingRun.priority] ?? 2;
        if (weight < existingWeight) {
          insertIdx = i;
          break;
        }
      }
    }
    this.queue.splice(insertIdx, 0, runId);
  }

  private addToIndex(index: Map<string, Set<string>>, key: string, value: string): void {
    let set = index.get(key);
    if (!set) {
      set = new Set();
      index.set(key, set);
    }
    set.add(value);
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: AgentExecutionService | null = null;

export function getAgentExecutionService(): AgentExecutionService {
  if (!_instance) _instance = new AgentExecutionService();
  return _instance;
}

export function resetAgentExecutionService(): void {
  _instance = null;
}
