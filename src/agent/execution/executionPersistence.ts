/**
 * Execution Persistence — Durable execution state machine with checkpoint/resume.
 *
 * Features:
 *   - State machine: queued → preparing → running → checkpoint → completed/failed
 *   - Durable checkpoints for long-running agent tasks
 *   - Execution history with diff tracking
 *   - Recovery from crashes with last-known-good state
 *   - Execution timeline with detailed step tracking
 *   - Batch execution support
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('execution-persistence');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PersistenceState = 'initialized' | 'queued' | 'preparing' | 'running' | 'checkpointed' | 'resuming' | 'completed' | 'failed' | 'abandoned';

export interface PersistedExecution {
  id: string;
  runId: string;
  tenantId: string;
  projectId: string;
  state: PersistenceState;
  currentStep: number;
  totalSteps: number;
  stepHistory: ExecutionStep[];
  checkpoints: ExecutionCheckpoint[];
  activeCheckpointId?: string;
  diffs: DiffRecord[];
  recoveryAttempts: number;
  maxRecoveryAttempts: number;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  metadata: Record<string, unknown>;
}

export interface ExecutionStep {
  index: number;
  action: string;
  description: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  inputSummary?: string;
  outputSummary?: string;
  tokensUsed: number;
  durationMs: number;
  startedAt: string;
  completedAt?: string;
  errorMessage?: string;
}

export interface ExecutionCheckpoint {
  id: string;
  executionId: string;
  stepIndex: number;
  state: Record<string, unknown>;
  contextSnapshot: Record<string, unknown>;
  filesState: { path: string; hash: string; sizeBytes: number }[];
  memoryUsageMb: number;
  createdAt: string;
  isValid: boolean;
}

export interface DiffRecord {
  id: string;
  stepIndex: number;
  filePath: string;
  type: 'create' | 'modify' | 'delete' | 'rename';
  linesAdded: number;
  linesRemoved: number;
  beforeHash?: string;
  afterHash?: string;
  createdAt: string;
}

export interface RecoveryResult {
  success: boolean;
  executionId: string;
  recoveredFromCheckpoint?: string;
  stepResumedAt: number;
  message: string;
}

export interface BatchExecution {
  id: string;
  executionIds: string[];
  status: 'pending' | 'running' | 'completed' | 'partial_failure';
  totalExecutions: number;
  completedCount: number;
  failedCount: number;
  createdAt: string;
  completedAt?: string;
}

// ---------------------------------------------------------------------------
// Execution Persistence Engine
// ---------------------------------------------------------------------------

export class ExecutionPersistence {
  private readonly executions = new Map<string, PersistedExecution>();
  private readonly idempotencyIndex = new Map<string, string>(); // key → executionId
  private readonly batches = new Map<string, BatchExecution>();

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  /**
   * Create a new persisted execution. Idempotency key prevents duplicates.
   */
  createExecution(opts: {
    runId: string;
    tenantId: string;
    projectId: string;
    idempotencyKey?: string;
    totalSteps?: number;
    metadata?: Record<string, unknown>;
  }): PersistedExecution {
    const key = opts.idempotencyKey ?? randomUUID();

    // Idempotency check
    const existingId = this.idempotencyIndex.get(key);
    if (existingId) {
      const existing = this.executions.get(existingId);
      if (existing) {
        log.info('Returning existing execution for idempotency key', { key, executionId: existingId });
        return existing;
      }
    }

    const execution: PersistedExecution = {
      id: `pexec_${randomUUID().slice(0, 12)}`,
      runId: opts.runId,
      tenantId: opts.tenantId,
      projectId: opts.projectId,
      state: 'initialized',
      currentStep: 0,
      totalSteps: opts.totalSteps ?? 0,
      stepHistory: [],
      checkpoints: [],
      diffs: [],
      recoveryAttempts: 0,
      maxRecoveryAttempts: 3,
      idempotencyKey: key,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: opts.metadata ?? {},
    };

    this.executions.set(execution.id, execution);
    this.idempotencyIndex.set(key, execution.id);

    log.info('Persisted execution created', {
      executionId: execution.id,
      runId: opts.runId,
      idempotencyKey: key,
    });

    return execution;
  }

  /**
   * Transition the execution state.
   */
  transitionState(executionId: string, newState: PersistenceState): PersistedExecution {
    const exec = this.getExecutionOrThrow(executionId);
    const validTransitions = this.getValidTransitions(exec.state);

    if (!validTransitions.includes(newState)) {
      throw new Error(
        `Invalid state transition: '${exec.state}' → '${newState}'. ` +
        `Valid transitions: ${validTransitions.join(', ')}`
      );
    }

    const previousState = exec.state;
    exec.state = newState;
    exec.updatedAt = new Date().toISOString();

    if (newState === 'completed' || newState === 'failed' || newState === 'abandoned') {
      exec.completedAt = new Date().toISOString();
    }

    log.info('Execution state transitioned', {
      executionId,
      from: previousState,
      to: newState,
    });

    return exec;
  }

  // ─── Step Tracking ────────────────────────────────────────────────────────

  /**
   * Begin a new step in the execution.
   */
  beginStep(executionId: string, action: string, description: string, inputSummary?: string): ExecutionStep {
    const exec = this.getExecutionOrThrow(executionId);

    const step: ExecutionStep = {
      index: exec.stepHistory.length,
      action,
      description,
      status: 'running',
      tokensUsed: 0,
      durationMs: 0,
      startedAt: new Date().toISOString(),
    };
    if (inputSummary !== undefined) step.inputSummary = inputSummary;

    exec.stepHistory.push(step);
    exec.currentStep = step.index;
    exec.updatedAt = new Date().toISOString();

    return step;
  }

  /**
   * Complete a step with results.
   */
  completeStep(executionId: string, stepIndex: number, result: {
    outputSummary?: string;
    tokensUsed: number;
    status?: 'completed' | 'failed' | 'skipped';
    errorMessage?: string;
  }): ExecutionStep {
    const exec = this.getExecutionOrThrow(executionId);
    const step = exec.stepHistory[stepIndex];
    if (!step) throw new Error(`Step ${stepIndex} not found in execution '${executionId}'`);

    step.status = result.status ?? 'completed';
    if (result.outputSummary !== undefined) step.outputSummary = result.outputSummary;
    else if ('outputSummary' in step) delete step.outputSummary;
    step.tokensUsed = result.tokensUsed;
    if (result.errorMessage !== undefined) step.errorMessage = result.errorMessage;
    else if ('errorMessage' in step) delete step.errorMessage;
    step.completedAt = new Date().toISOString();
    step.durationMs = Date.now() - new Date(step.startedAt).getTime();

    exec.updatedAt = new Date().toISOString();

    return step;
  }

  // ─── Checkpointing ───────────────────────────────────────────────────────

  /**
   * Create a durable checkpoint of execution state.
   */
  createCheckpoint(executionId: string, opts: {
    state: Record<string, unknown>;
    contextSnapshot?: Record<string, unknown>;
    filesState?: { path: string; hash: string; sizeBytes: number }[];
    memoryUsageMb?: number;
  }): ExecutionCheckpoint {
    const exec = this.getExecutionOrThrow(executionId);

    const checkpoint: ExecutionCheckpoint = {
      id: `ckpt_${randomUUID().slice(0, 8)}`,
      executionId,
      stepIndex: exec.currentStep,
      state: opts.state,
      contextSnapshot: opts.contextSnapshot ?? {},
      filesState: opts.filesState ?? [],
      memoryUsageMb: opts.memoryUsageMb ?? 0,
      createdAt: new Date().toISOString(),
      isValid: true,
    };

    exec.checkpoints.push(checkpoint);
    exec.activeCheckpointId = checkpoint.id;
    exec.state = 'checkpointed';
    exec.updatedAt = new Date().toISOString();

    // Keep last 10 checkpoints
    if (exec.checkpoints.length > 10) {
      const removed = exec.checkpoints.splice(0, exec.checkpoints.length - 10);
      for (const r of removed) r.isValid = false;
    }

    log.info('Checkpoint created', {
      executionId,
      checkpointId: checkpoint.id,
      step: exec.currentStep,
    });

    return checkpoint;
  }

  /**
   * Resume execution from the latest valid checkpoint.
   */
  resumeFromCheckpoint(executionId: string, checkpointId?: string): RecoveryResult {
    const exec = this.getExecutionOrThrow(executionId);

    if (exec.recoveryAttempts >= exec.maxRecoveryAttempts) {
      exec.state = 'abandoned';
      exec.updatedAt = new Date().toISOString();
      return {
        success: false,
        executionId,
        stepResumedAt: -1,
        message: `Max recovery attempts (${exec.maxRecoveryAttempts}) reached`,
      };
    }

    const checkpoint = checkpointId
      ? exec.checkpoints.find(c => c.id === checkpointId && c.isValid)
      : exec.checkpoints.filter(c => c.isValid).pop();

    if (!checkpoint) {
      return {
        success: false,
        executionId,
        stepResumedAt: -1,
        message: 'No valid checkpoint found',
      };
    }

    exec.state = 'resuming';
    exec.currentStep = checkpoint.stepIndex;
    exec.recoveryAttempts++;
    exec.activeCheckpointId = checkpoint.id;
    exec.updatedAt = new Date().toISOString();

    // Mark steps after checkpoint as pending
    for (let i = checkpoint.stepIndex + 1; i < exec.stepHistory.length; i++) {
      const step = exec.stepHistory[i];
      if (step) step.status = 'pending';
    }

    exec.state = 'running';
    exec.updatedAt = new Date().toISOString();

    log.info('Execution resumed from checkpoint', {
      executionId,
      checkpointId: checkpoint.id,
      resumeStep: checkpoint.stepIndex,
      recoveryAttempt: exec.recoveryAttempts,
    });

    return {
      success: true,
      executionId,
      recoveredFromCheckpoint: checkpoint.id,
      stepResumedAt: checkpoint.stepIndex,
      message: `Resumed from step ${checkpoint.stepIndex}`,
    };
  }

  // ─── Diff Tracking ───────────────────────────────────────────────────────

  recordDiff(executionId: string, diff: Omit<DiffRecord, 'id' | 'createdAt'>): DiffRecord {
    const exec = this.getExecutionOrThrow(executionId);

    const record: DiffRecord = {
      ...diff,
      id: `diff_${randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };

    exec.diffs.push(record);

    // Keep last 1000 diffs per execution
    if (exec.diffs.length > 1000) {
      exec.diffs.splice(0, exec.diffs.length - 1000);
    }

    return record;
  }

  getDiffSummary(executionId: string): {
    totalDiffs: number;
    filesCreated: number;
    filesModified: number;
    filesDeleted: number;
    totalLinesAdded: number;
    totalLinesRemoved: number;
  } {
    const exec = this.getExecutionOrThrow(executionId);
    return {
      totalDiffs: exec.diffs.length,
      filesCreated: exec.diffs.filter(d => d.type === 'create').length,
      filesModified: exec.diffs.filter(d => d.type === 'modify').length,
      filesDeleted: exec.diffs.filter(d => d.type === 'delete').length,
      totalLinesAdded: exec.diffs.reduce((sum, d) => sum + d.linesAdded, 0),
      totalLinesRemoved: exec.diffs.reduce((sum, d) => sum + d.linesRemoved, 0),
    };
  }

  // ─── Batch Execution ──────────────────────────────────────────────────────

  createBatch(executionIds: string[]): BatchExecution {
    const batch: BatchExecution = {
      id: `batch_${randomUUID().slice(0, 8)}`,
      executionIds,
      status: 'pending',
      totalExecutions: executionIds.length,
      completedCount: 0,
      failedCount: 0,
      createdAt: new Date().toISOString(),
    };

    this.batches.set(batch.id, batch);
    return batch;
  }

  updateBatchProgress(batchId: string): BatchExecution {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error(`Batch '${batchId}' not found`);

    let completed = 0;
    let failed = 0;

    for (const execId of batch.executionIds) {
      const exec = this.executions.get(execId);
      if (exec) {
        if (exec.state === 'completed') completed++;
        if (exec.state === 'failed' || exec.state === 'abandoned') failed++;
      }
    }

    batch.completedCount = completed;
    batch.failedCount = failed;

    if (completed + failed >= batch.totalExecutions) {
      batch.status = failed > 0 ? 'partial_failure' : 'completed';
      batch.completedAt = new Date().toISOString();
    } else {
      batch.status = 'running';
    }

    return batch;
  }

  // ─── Query ────────────────────────────────────────────────────────────────

  getExecution(executionId: string): PersistedExecution | undefined {
    return this.executions.get(executionId);
  }

  listExecutions(filter?: {
    tenantId?: string;
    projectId?: string;
    state?: PersistenceState;
  }): PersistedExecution[] {
    let result = [...this.executions.values()];
    if (filter?.tenantId) result = result.filter(e => e.tenantId === filter.tenantId);
    if (filter?.projectId) result = result.filter(e => e.projectId === filter.projectId);
    if (filter?.state) result = result.filter(e => e.state === filter.state);
    return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private getExecutionOrThrow(executionId: string): PersistedExecution {
    const exec = this.executions.get(executionId);
    if (!exec) throw new Error(`Persisted execution '${executionId}' not found`);
    return exec;
  }

  private getValidTransitions(currentState: PersistenceState): PersistenceState[] {
    const transitions: Record<PersistenceState, PersistenceState[]> = {
      initialized: ['queued'],
      queued: ['preparing', 'abandoned'],
      preparing: ['running', 'failed'],
      running: ['checkpointed', 'completed', 'failed'],
      checkpointed: ['resuming', 'completed', 'abandoned'],
      resuming: ['running', 'failed', 'abandoned'],
      completed: [],
      failed: ['queued', 'abandoned'], // allow retry
      abandoned: [],
    };
    return transitions[currentState] ?? [];
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ExecutionPersistence | null = null;

export function getExecutionPersistence(): ExecutionPersistence {
  if (!_instance) _instance = new ExecutionPersistence();
  return _instance;
}

export function resetExecutionPersistence(): void {
  _instance = null;
}
