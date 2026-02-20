/**
 * Background Job Queue
 *
 * Priority-based job queue for background processing:
 *  - Agent runs
 *  - Analytics aggregation
 *  - Billing reconciliation
 *  - Plugin operations
 *
 * Features:
 *  - Priority levels (critical, high, normal, low)
 *  - Retry with exponential backoff
 *  - Dead-letter queue after max retries
 *  - Job progress tracking
 *  - Cancellation support
 *  - Concurrency limiting
 */
import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { getMetricsCollector, METRICS } from '../observability/metricsCollector.js';

const log = createLogger('job-queue');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type JobPriority = 'critical' | 'high' | 'normal' | 'low';
export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'dead' | 'canceled';

const PRIORITY_VALUES: Record<JobPriority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export interface JobDefinition<TData = unknown> {
  type: string;
  data: TData;
  priority?: JobPriority;
  maxRetries?: number;
  delayMs?: number;
  timeoutMs?: number;
  metadata?: Record<string, unknown>;
}

export interface Job<TData = unknown> {
  id: string;
  type: string;
  data: TData;
  priority: JobPriority;
  status: JobStatus;
  attempts: number;
  maxRetries: number;
  timeoutMs: number;
  progress: number;
  result?: unknown;
  error?: string;
  createdAt: string;
  scheduledAt: string;
  startedAt?: string;
  completedAt?: string;
  metadata: Record<string, unknown>;
}

export type JobHandler<TData = unknown> = (
  job: Job<TData>,
  helpers: JobHelpers,
) => Promise<unknown>;

export interface JobHelpers {
  updateProgress: (percent: number) => void;
  isCanceled: () => boolean;
  log: (message: string) => void;
}

// ---------------------------------------------------------------------------
// Job Queue
// ---------------------------------------------------------------------------

export class JobQueue {
  private queue: Job[] = [];
  private handlers: Map<string, JobHandler> = new Map();
  private running: Map<string, Job> = new Map();
  private deadLetter: Job[] = [];
  private canceledIds: Set<string> = new Set();
  private maxConcurrency: number;
  private processingTimer: ReturnType<typeof setInterval> | null = null;
  private pollIntervalMs: number;
  private defaultRetries: number;
  private defaultTimeoutMs: number;
  private retryBackoffMs: number;
  private retryBackoffMultiplier: number;

  constructor(options?: {
    maxConcurrency?: number;
    pollIntervalMs?: number;
    defaultRetries?: number;
    defaultTimeoutMs?: number;
    retryBackoffMs?: number;
    retryBackoffMultiplier?: number;
  }) {
    this.maxConcurrency = options?.maxConcurrency ?? 5;
    this.pollIntervalMs = options?.pollIntervalMs ?? 1000;
    this.defaultRetries = options?.defaultRetries ?? 3;
    this.defaultTimeoutMs = options?.defaultTimeoutMs ?? 600_000;
    this.retryBackoffMs = options?.retryBackoffMs ?? 1000;
    this.retryBackoffMultiplier = options?.retryBackoffMultiplier ?? 2;
  }

  /**
   * Register a handler for a job type.
   */
  registerHandler<TData>(type: string, handler: JobHandler<TData>): void {
    this.handlers.set(type, handler as JobHandler);
    log.debug('Job handler registered', { type });
  }

  /**
   * Enqueue a new job.
   */
  enqueue<TData>(definition: JobDefinition<TData>): Job<TData> {
    const now = new Date().toISOString();
    const scheduledAt = definition.delayMs
      ? new Date(Date.now() + definition.delayMs).toISOString()
      : now;

    const job: Job<TData> = {
      id: randomUUID(),
      type: definition.type,
      data: definition.data,
      priority: definition.priority ?? 'normal',
      status: 'pending',
      attempts: 0,
      maxRetries: definition.maxRetries ?? this.defaultRetries,
      timeoutMs: definition.timeoutMs ?? this.defaultTimeoutMs,
      progress: 0,
      createdAt: now,
      scheduledAt,
      metadata: definition.metadata ?? {},
    };

    this.queue.push(job);
    this.sortQueue();

    const metrics = getMetricsCollector();
    metrics.incGauge(METRICS.QUEUE_DEPTH, { type: definition.type });

    log.info('Job enqueued', {
      jobId: job.id,
      type: job.type,
      priority: job.priority,
    });

    return job;
  }

  /**
   * Cancel a pending or running job.
   */
  cancel(jobId: string): boolean {
    this.canceledIds.add(jobId);

    const pendingIdx = this.queue.findIndex((j) => j.id === jobId);
    if (pendingIdx >= 0) {
      const job = this.queue.splice(pendingIdx, 1)[0]!;
      job.status = 'canceled';
      log.info('Job canceled (pending)', { jobId });
      return true;
    }

    const running = this.running.get(jobId);
    if (running) {
      log.info('Job cancel requested (running)', { jobId });
      return true;
    }

    return false;
  }

  /**
   * Get a job by ID.
   */
  getJob(jobId: string): Job | undefined {
    const pending = this.queue.find((j) => j.id === jobId);
    if (pending) return pending;
    const running = this.running.get(jobId);
    if (running) return running;
    return this.deadLetter.find((j) => j.id === jobId);
  }

  /**
   * Start processing jobs.
   */
  start(): void {
    if (this.processingTimer) return;

    this.processingTimer = setInterval(() => {
      this.processNext().catch((err) => {
        log.error('Job processing error', err instanceof Error ? err : undefined);
      });
    }, this.pollIntervalMs);

    if (this.processingTimer.unref) this.processingTimer.unref();
    log.info('Job queue started', { maxConcurrency: this.maxConcurrency });
  }

  /**
   * Stop processing and wait for running jobs to complete.
   */
  async stop(): Promise<void> {
    if (this.processingTimer) {
      clearInterval(this.processingTimer);
      this.processingTimer = null;
    }

    // Wait for running jobs
    const timeout = 30_000;
    const waitStart = Date.now();
    while (this.running.size > 0 && Date.now() - waitStart < timeout) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    log.info('Job queue stopped', { remainingJobs: this.queue.length });
  }

  /**
   * Process the next eligible job.
   */
  private async processNext(): Promise<void> {
    if (this.running.size >= this.maxConcurrency) return;

    const now = new Date().toISOString();
    const jobIdx = this.queue.findIndex((j) => j.scheduledAt <= now);
    if (jobIdx < 0) return;

    const job = this.queue.splice(jobIdx, 1)[0]!;
    const handler = this.handlers.get(job.type);

    if (!handler) {
      log.error('No handler for job type', undefined, { type: job.type, jobId: job.id });
      job.status = 'failed';
      job.error = `No handler for job type: ${job.type}`;
      return;
    }

    job.status = 'running';
    job.startedAt = new Date().toISOString();
    job.attempts += 1;
    this.running.set(job.id, job);

    const metrics = getMetricsCollector();
    metrics.decGauge(METRICS.QUEUE_DEPTH, { type: job.type });

    const helpers: JobHelpers = {
      updateProgress: (percent: number) => {
        job.progress = Math.max(0, Math.min(100, percent));
      },
      isCanceled: () => this.canceledIds.has(job.id),
      log: (message: string) => {
        log.debug(`[Job ${job.id}] ${message}`);
      },
    };

    const startTime = performance.now();

    try {
      const result = await Promise.race([
        handler(job, helpers),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Job timeout')), job.timeoutMs),
        ),
      ]);

      const durationMs = Math.round(performance.now() - startTime);

      job.status = 'completed';
      job.result = result;
      job.completedAt = new Date().toISOString();
      job.progress = 100;

      metrics.incCounter(METRICS.QUEUE_JOBS_TOTAL, { type: job.type, status: 'completed' });
      metrics.observeHistogram(METRICS.QUEUE_JOB_DURATION_MS, durationMs, { type: job.type });

      log.info('Job completed', { jobId: job.id, type: job.type, durationMs });
    } catch (err) {
      const durationMs = Math.round(performance.now() - startTime);
      const errorMsg = err instanceof Error ? err.message : String(err);

      if (job.attempts < job.maxRetries) {
        // Retry with backoff
        const backoff = this.retryBackoffMs * Math.pow(this.retryBackoffMultiplier, job.attempts - 1);
        job.status = 'pending';
        job.scheduledAt = new Date(Date.now() + backoff).toISOString();
        job.error = errorMsg;
        this.queue.push(job);
        this.sortQueue();

        metrics.incGauge(METRICS.QUEUE_DEPTH, { type: job.type });

        log.warn('Job failed, scheduling retry', {
          jobId: job.id,
          attempt: job.attempts,
          maxRetries: job.maxRetries,
          retryInMs: backoff,
        });
      } else {
        // Move to dead-letter queue
        job.status = 'dead';
        job.error = errorMsg;
        job.completedAt = new Date().toISOString();
        this.deadLetter.push(job);

        metrics.incCounter(METRICS.QUEUE_JOBS_TOTAL, { type: job.type, status: 'dead' });

        log.error('Job moved to dead-letter queue', undefined, {
          jobId: job.id,
          type: job.type,
          attempts: job.attempts,
          error: errorMsg,
        });
      }
    } finally {
      this.running.delete(job.id);
      this.canceledIds.delete(job.id);
    }
  }

  /**
   * Sort queue by priority and creation time.
   */
  private sortQueue(): void {
    this.queue.sort((a, b) => {
      const priorityDiff = PRIORITY_VALUES[a.priority] - PRIORITY_VALUES[b.priority];
      if (priorityDiff !== 0) return priorityDiff;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }

  // -----------------------------------------------------------------------
  // Query / stats
  // -----------------------------------------------------------------------

  get pendingCount(): number {
    return this.queue.length;
  }

  get runningCount(): number {
    return this.running.size;
  }

  get deadLetterCount(): number {
    return this.deadLetter.length;
  }

  getStats(): {
    pending: number;
    running: number;
    deadLetter: number;
    handlersRegistered: number;
    byType: Record<string, number>;
  } {
    const byType: Record<string, number> = {};
    for (const job of this.queue) {
      byType[job.type] = (byType[job.type] ?? 0) + 1;
    }
    return {
      pending: this.queue.length,
      running: this.running.size,
      deadLetter: this.deadLetter.length,
      handlersRegistered: this.handlers.size,
      byType,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: JobQueue | null = null;

export function getJobQueue(): JobQueue {
  if (!_instance) {
    _instance = new JobQueue();
  }
  return _instance;
}

export function resetJobQueue(): void {
  _instance = null;
}
