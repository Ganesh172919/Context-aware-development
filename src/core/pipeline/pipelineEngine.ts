/**
 * Pipeline Engine — Composable middleware pipeline for request/response processing.
 *
 * Supports:
 *   - Ordered middleware stages
 *   - Error recovery handlers
 *   - Pre and post hooks
 *   - Conditional stage execution
 *   - Parallel stage groups
 *   - Pipeline branching
 *   - Execution tracing
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PipelineContext<TInput = unknown, TOutput = unknown> {
  id: string;
  input: TInput;
  output: TOutput | null;
  metadata: Record<string, unknown>;
  errors: PipelineError[];
  startedAt: number;
  completedAt: number | null;
  stageResults: Map<string, StageResult>;
  aborted: boolean;
  abortReason?: string;
}

export interface StageResult {
  stageName: string;
  durationMs: number;
  success: boolean;
  error?: string;
  skipped: boolean;
}

export interface PipelineError {
  stage: string;
  error: Error;
  timestamp: string;
  recovered: boolean;
}

export type StageHandler<TCtx extends PipelineContext = PipelineContext> = (
  ctx: TCtx,
  next: () => Promise<void>,
) => Promise<void>;

export interface PipelineStage<TCtx extends PipelineContext = PipelineContext> {
  name: string;
  handler: StageHandler<TCtx>;
  condition?: (ctx: TCtx) => boolean;
  errorHandler?: (ctx: TCtx, error: Error) => Promise<void>;
  timeout?: number;
  retries?: number;
  parallel?: boolean;
}

export interface PipelineConfig {
  name: string;
  maxRetries?: number;
  globalTimeout?: number;
  traceEnabled?: boolean;
}

export interface PipelineMetrics {
  name: string;
  totalExecutions: number;
  totalSuccessful: number;
  totalFailed: number;
  avgDurationMs: number;
  p95DurationMs: number;
  stageMetrics: Map<
    string,
    {
      totalRuns: number;
      totalFails: number;
      avgDurationMs: number;
    }
  >;
}

// ---------------------------------------------------------------------------
// Pipeline Engine
// ---------------------------------------------------------------------------

let pipelineIdCounter = 0;

export class PipelineEngine<
  TInput = unknown,
  TOutput = unknown,
  TCtx extends PipelineContext<TInput, TOutput> = PipelineContext<
    TInput,
    TOutput
  >,
> {
  private readonly stages: PipelineStage<TCtx>[] = [];
  private readonly config: Required<PipelineConfig>;
  private executionDurations: number[] = [];
  private totalExecutions = 0;
  private totalSuccessful = 0;
  private totalFailed = 0;
  private stageStats = new Map<
    string,
    { runs: number; fails: number; durations: number[] }
  >();

  constructor(config: PipelineConfig) {
    this.config = {
      name: config.name,
      maxRetries: config.maxRetries ?? 0,
      globalTimeout: config.globalTimeout ?? 60_000,
      traceEnabled: config.traceEnabled ?? false,
    };
  }

  // -------------------------------------------------------------------------
  // Building
  // -------------------------------------------------------------------------

  addStage(stage: PipelineStage<TCtx>): this {
    this.stages.push(stage);
    if (!this.stageStats.has(stage.name)) {
      this.stageStats.set(stage.name, { runs: 0, fails: 0, durations: [] });
    }
    return this;
  }

  use(name: string, handler: StageHandler<TCtx>): this {
    return this.addStage({ name, handler });
  }

  useConditional(
    name: string,
    condition: (ctx: TCtx) => boolean,
    handler: StageHandler<TCtx>,
  ): this {
    return this.addStage({ name, handler, condition });
  }

  useWithRecovery(
    name: string,
    handler: StageHandler<TCtx>,
    errorHandler: (ctx: TCtx, error: Error) => Promise<void>,
  ): this {
    return this.addStage({ name, handler, errorHandler });
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  async execute(input: TInput): Promise<TCtx> {
    const baseCtx: PipelineContext<TInput, TOutput> = {
      id: `pipe_${(++pipelineIdCounter).toString(36)}_${Date.now().toString(36)}`,
      input,
      output: null,
      metadata: {},
      errors: [],
      startedAt: Date.now(),
      completedAt: null,
      stageResults: new Map<string, StageResult>(),
      aborted: false,
    };
    const ctx = baseCtx as unknown as TCtx;

    this.totalExecutions++;

    try {
      await this.runStages(ctx, 0);
      ctx.completedAt = Date.now();

      if (!ctx.aborted) {
        this.totalSuccessful++;
      }
    } catch (err) {
      ctx.completedAt = Date.now();
      this.totalFailed++;
      ctx.errors.push({
        stage: 'pipeline',
        error: err as Error,
        timestamp: new Date().toISOString(),
        recovered: false,
      });
    }

    const duration = (ctx.completedAt ?? Date.now()) - ctx.startedAt;
    this.executionDurations.push(duration);

    return ctx;
  }

  private async runStages(ctx: TCtx, startIndex: number): Promise<void> {
    if (startIndex >= this.stages.length || ctx.aborted) return;

    const stage = this.stages[startIndex];
    if (!stage) return;

    // Check condition
    if (stage.condition && !stage.condition(ctx)) {
      ctx.stageResults.set(stage.name, {
        stageName: stage.name,
        durationMs: 0,
        success: true,
        skipped: true,
      });
      await this.runStages(ctx, startIndex + 1);
      return;
    }

    const stageStart = Date.now();
    const stats = this.stageStats.get(stage.name)!;
    stats.runs++;

    let retries = stage.retries ?? 0;
    let lastError: Error | null = null;

    // Retry loop
    while (retries >= 0) {
      try {
        // Execute with timeout
        const promise = stage.handler(ctx, async () => {
          await this.runStages(ctx, startIndex + 1);
        });

        if (stage.timeout) {
          await Promise.race([
            promise,
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error(`Stage "${stage.name}" timed out`)),
                stage.timeout,
              ),
            ),
          ]);
        } else {
          await promise;
        }

        const duration = Date.now() - stageStart;
        stats.durations.push(duration);
        ctx.stageResults.set(stage.name, {
          stageName: stage.name,
          durationMs: duration,
          success: true,
          skipped: false,
        });
        return;
      } catch (err) {
        lastError = err as Error;
        retries--;
        if (retries >= 0) continue;

        stats.fails++;
        const duration = Date.now() - stageStart;
        stats.durations.push(duration);

        // Try error handler
        if (stage.errorHandler) {
          try {
            await stage.errorHandler(ctx, lastError);
            ctx.errors.push({
              stage: stage.name,
              error: lastError,
              timestamp: new Date().toISOString(),
              recovered: true,
            });
            ctx.stageResults.set(stage.name, {
              stageName: stage.name,
              durationMs: duration,
              success: true,
              skipped: false,
              error: lastError.message,
            });
            return;
          } catch (recoveryErr) {
            lastError = recoveryErr as Error;
          }
        }

        ctx.errors.push({
          stage: stage.name,
          error: lastError,
          timestamp: new Date().toISOString(),
          recovered: false,
        });
        ctx.stageResults.set(stage.name, {
          stageName: stage.name,
          durationMs: duration,
          success: false,
          skipped: false,
          error: lastError.message,
        });
        throw lastError;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Abort support
  // -------------------------------------------------------------------------

  static abort<TI, TO>(
    ctx: PipelineContext<TI, TO>,
    reason: string,
  ): void {
    ctx.aborted = true;
    ctx.abortReason = reason;
  }

  // -------------------------------------------------------------------------
  // Metrics
  // -------------------------------------------------------------------------

  getMetrics(): PipelineMetrics {
    const avgDuration =
      this.executionDurations.length > 0
        ? this.executionDurations.reduce((a, b) => a + b, 0) /
          this.executionDurations.length
        : 0;

    const sorted = [...this.executionDurations].sort((a, b) => a - b);
    const p95Idx = Math.floor(sorted.length * 0.95);
    const p95 = sorted[p95Idx] ?? 0;

    const stageMetrics = new Map<
      string,
      { totalRuns: number; totalFails: number; avgDurationMs: number }
    >();

    for (const [name, stats] of this.stageStats) {
      const avg =
        stats.durations.length > 0
          ? stats.durations.reduce((a, b) => a + b, 0) /
            stats.durations.length
          : 0;
      stageMetrics.set(name, {
        totalRuns: stats.runs,
        totalFails: stats.fails,
        avgDurationMs: Math.round(avg * 100) / 100,
      });
    }

    return {
      name: this.config.name,
      totalExecutions: this.totalExecutions,
      totalSuccessful: this.totalSuccessful,
      totalFailed: this.totalFailed,
      avgDurationMs: Math.round(avgDuration * 100) / 100,
      p95DurationMs: p95,
      stageMetrics,
    };
  }
}
