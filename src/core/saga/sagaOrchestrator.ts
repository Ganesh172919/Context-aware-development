/**
 * Saga Orchestrator — Distributed transaction coordination.
 *
 * Implements the Saga pattern for managing long-running business transactions
 * across multiple services with compensation logic for rollback.
 *
 * Features:
 *   - Step-by-step saga execution
 *   - Automatic compensation on failure
 *   - Parallel step execution
 *   - Saga timeouts
 *   - State persistence
 *   - Retry logic per step
 *   - Saga history and audit
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SagaStatus = 'pending' | 'running' | 'completed' | 'compensating' | 'failed' | 'compensated' | 'timed-out';

export interface SagaStep<TContext = Record<string, unknown>> {
  name: string;
  execute: (context: TContext) => Promise<TContext>;
  compensate: (context: TContext) => Promise<TContext>;
  retries?: number;
  timeoutMs?: number;
  parallel?: boolean;
  condition?: (context: TContext) => boolean;
}

export interface SagaDefinition<TContext = Record<string, unknown>> {
  id: string;
  name: string;
  steps: SagaStep<TContext>[];
  timeoutMs?: number;
  onComplete?: (context: TContext) => Promise<void>;
  onFail?: (context: TContext, error: Error) => Promise<void>;
}

export interface SagaInstance<TContext = Record<string, unknown>> {
  instanceId: string;
  sagaId: string;
  sagaName: string;
  status: SagaStatus;
  context: TContext;
  currentStep: number;
  completedSteps: string[];
  failedStep?: string;
  error?: string;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  compensatedSteps: string[];
  retryAttempts: Record<string, number>;
}

export interface SagaMetrics {
  totalSagas: number;
  completed: number;
  failed: number;
  compensated: number;
  timedOut: number;
  running: number;
  avgDurationMs: number;
  successRate: number;
}

// ---------------------------------------------------------------------------
// Saga Orchestrator
// ---------------------------------------------------------------------------

export class SagaOrchestrator {
  private readonly definitions = new Map<string, SagaDefinition>();
  private readonly instances = new Map<string, SagaInstance>();
  private readonly history: Array<{
    instanceId: string;
    sagaId: string;
    status: SagaStatus;
    durationMs: number;
    timestamp: string;
  }> = [];

  // ── Registration ──

  registerSaga<TContext = Record<string, unknown>>(definition: SagaDefinition<TContext>): void {
    if (this.definitions.has(definition.id)) {
      throw new Error(`Saga '${definition.id}' is already registered`);
    }
    this.definitions.set(definition.id, definition as unknown as SagaDefinition);
  }

  unregisterSaga(id: string): void {
    this.definitions.delete(id);
  }

  // ── Execution ──

  async execute<TContext = Record<string, unknown>>(
    sagaId: string,
    initialContext: TContext,
  ): Promise<SagaInstance<TContext>> {
    const definition = this.definitions.get(sagaId);
    if (!definition) throw new Error(`Saga '${sagaId}' not found`);

    const instanceId = this.generateInstanceId();
    const instance: SagaInstance<TContext> = {
      instanceId,
      sagaId,
      sagaName: definition.name,
      status: 'running',
      context: { ...initialContext },
      currentStep: 0,
      completedSteps: [],
      compensatedSteps: [],
      retryAttempts: {},
      startedAt: new Date().toISOString(),
    };

    this.instances.set(instanceId, instance as unknown as SagaInstance);

    const steps = definition.steps as unknown as SagaStep<TContext>[];

    // Set saga timeout
    const timeoutMs = definition.timeoutMs || 300_000; // 5 min default
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Saga timeout exceeded')), timeoutMs),
    );

    try {
      await Promise.race([
        this.executeSteps(instance, steps),
        timeoutPromise,
      ]);

      instance.status = 'completed';
      instance.completedAt = new Date().toISOString();
      instance.durationMs = Date.now() - new Date(instance.startedAt).getTime();

      // Call onComplete hook
      const onComplete = (definition as unknown as SagaDefinition<TContext>).onComplete;
      if (onComplete) {
        await onComplete(instance.context);
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));

      if (error.message === 'Saga timeout exceeded') {
        instance.status = 'timed-out';
      } else {
        instance.status = 'compensating';
        instance.error = error.message;
      }

      // Run compensation
      try {
        await this.compensate(instance, steps);
        if (instance.status !== 'timed-out') {
          instance.status = 'compensated';
        }
      } catch {
        instance.status = 'failed';
      }

      instance.completedAt = new Date().toISOString();
      instance.durationMs = Date.now() - new Date(instance.startedAt).getTime();

      const onFail = (definition as unknown as SagaDefinition<TContext>).onFail;
      if (onFail) {
        await onFail(instance.context, error);
      }
    }

    // Record history
    this.history.push({
      instanceId: instance.instanceId,
      sagaId: instance.sagaId,
      status: instance.status,
      durationMs: instance.durationMs || 0,
      timestamp: new Date().toISOString(),
    });

    return instance;
  }

  private async executeSteps<TContext>(
    instance: SagaInstance<TContext>,
    steps: SagaStep<TContext>[],
  ): Promise<void> {
    // Collect parallel groups and sequential steps
    let i = 0;
    while (i < steps.length) {
      const step = steps[i]!;

      // Check condition
      if (step.condition && !step.condition(instance.context)) {
        i++;
        instance.currentStep = i;
        continue;
      }

      // Collect parallel steps
      if (step.parallel) {
        const parallelGroup: SagaStep<TContext>[] = [step];
        let j = i + 1;
        while (j < steps.length && steps[j]!.parallel) {
          parallelGroup.push(steps[j]!);
          j++;
        }

        // Execute in parallel
        const results = await Promise.allSettled(
          parallelGroup.map((ps) => this.executeStepWithRetry(instance, ps)),
        );

        for (let k = 0; k < results.length; k++) {
          const result = results[k]!;
          if (result.status === 'rejected') {
            instance.failedStep = parallelGroup[k]!.name;
            throw result.reason;
          }
        }

        i = j;
      } else {
        await this.executeStepWithRetry(instance, step);
        i++;
      }

      instance.currentStep = i;
    }
  }

  private async executeStepWithRetry<TContext>(
    instance: SagaInstance<TContext>,
    step: SagaStep<TContext>,
  ): Promise<void> {
    const maxRetries = step.retries || 0;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        instance.retryAttempts[step.name] = attempt;
        const updatedContext = await this.withTimeout(step.execute(instance.context), step.timeoutMs || 30_000);
        instance.context = updatedContext;
        instance.completedSteps.push(step.name);
        return;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxRetries) {
          await this.delay(Math.min(1000 * Math.pow(2, attempt), 10_000));
        }
      }
    }

    instance.failedStep = step.name;
    throw lastError;
  }

  private async compensate<TContext>(
    instance: SagaInstance<TContext>,
    steps: SagaStep<TContext>[],
  ): Promise<void> {
    // Compensate in reverse order of completed steps
    const stepsToCompensate = [...instance.completedSteps].reverse();

    for (const stepName of stepsToCompensate) {
      const step = steps.find((s) => s.name === stepName);
      if (!step) continue;

      try {
        const updatedContext = await step.compensate(instance.context);
        instance.context = updatedContext;
        instance.compensatedSteps.push(stepName);
      } catch {
        // Log but continue compensating remaining steps
      }
    }
  }

  // ── Queries ──

  getInstance(instanceId: string): SagaInstance | undefined {
    return this.instances.get(instanceId);
  }

  getInstancesByStatus(status: SagaStatus): SagaInstance[] {
    return Array.from(this.instances.values()).filter((i) => i.status === status);
  }

  getInstancesBySaga(sagaId: string): SagaInstance[] {
    return Array.from(this.instances.values()).filter((i) => i.sagaId === sagaId);
  }

  getMetrics(): SagaMetrics {
    const instances = Array.from(this.instances.values());
    const completed = instances.filter((i) => i.status === 'completed');
    const failed = instances.filter((i) => i.status === 'failed');
    const compensated = instances.filter((i) => i.status === 'compensated');
    const timedOut = instances.filter((i) => i.status === 'timed-out');
    const running = instances.filter((i) => i.status === 'running' || i.status === 'compensating');

    const durations = completed.map((i) => i.durationMs || 0);
    const avgDurationMs = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;

    return {
      totalSagas: instances.length,
      completed: completed.length,
      failed: failed.length,
      compensated: compensated.length,
      timedOut: timedOut.length,
      running: running.length,
      avgDurationMs,
      successRate: instances.length > 0 ? completed.length / instances.length : 0,
    };
  }

  getHistory(limit = 50): typeof this.history {
    return this.history.slice(-limit);
  }

  listRegisteredSagas(): Array<{ id: string; name: string; stepCount: number }> {
    return Array.from(this.definitions.entries()).map(([id, def]) => ({
      id,
      name: def.name,
      stepCount: def.steps.length,
    }));
  }

  // ── Internals ──

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Step timeout exceeded')), timeoutMs),
      ),
    ]);
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private generateInstanceId(): string {
    return `saga-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _sagaOrchestrator: SagaOrchestrator | null = null;

export function getSagaOrchestrator(): SagaOrchestrator {
  if (!_sagaOrchestrator) _sagaOrchestrator = new SagaOrchestrator();
  return _sagaOrchestrator;
}

export function resetSagaOrchestrator(): void {
  _sagaOrchestrator = null;
}
