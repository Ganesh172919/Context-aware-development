/**
 * Background Job Queue Worker
 *
 * Reliable background job processing with retry, dead-letter queues,
 * priority scheduling, and concurrency control.
 *
 * Features:
 *   - FIFO and priority-based job processing
 *   - Configurable retry with exponential backoff
 *   - Dead letter queue for failed jobs
 *   - Concurrency limits per worker
 *   - Job progress tracking
 *   - Job deduplication
 *   - Graceful shutdown with in-flight completion
 *   - Event bus integration for job lifecycle events
 *
 * Usage:
 *   const queue = getJobQueue();
 *   queue.registerHandler('send_email', async (job) => { ... });
 *   await queue.enqueue('send_email', { to: 'user@example.com', subject: 'Hello' });
 *   queue.start();
 */

import { createLogger } from '../../core/logging/logger.js';
import { getEventBus } from '../../core/events/eventBus.js';

const log = createLogger('job-queue');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'dead-letter' | 'cancelled';

export interface Job<T = unknown> {
  /** Unique job ID. */
  id: string;
  /** Job type (matches handler registration). */
  type: string;
  /** Job payload. */
  payload: T;
  /** Priority (higher = processed first). Default: 0. */
  priority: number;
  /** Current status. */
  status: JobStatus;
  /** Creation timestamp. */
  createdAt: string;
  /** Last update timestamp. */
  updatedAt: string;
  /** Number of attempts so far. */
  attempts: number;
  /** Maximum retry attempts. */
  maxRetries: number;
  /** Delay before next retry in ms. */
  nextRetryMs: number;
  /** Error from last attempt. */
  lastError?: string;
  /** Job progress (0-100). */
  progress: number;
  /** Job result (on completion). */
  result?: unknown;
  /** Deduplication key. */
  dedupeKey?: string;
  /** Scheduled execution time (for delayed jobs). */
  scheduledAt?: string;
}

export type JobHandler<T = unknown> = (
  job: Job<T>,
  helpers: {
    updateProgress: (progress: number) => void;
    log: typeof log;
  },
) => Promise<unknown>;

export interface QueueOptions {
  /** Maximum concurrent job processing. Default: 5. */
  concurrency?: number;
  /** Default max retries. Default: 3. */
  defaultMaxRetries?: number;
  /** Base retry delay in ms. Default: 1000. */
  baseRetryDelayMs?: number;
  /** Maximum retry delay in ms. Default: 300000 (5 min). */
  maxRetryDelayMs?: number;
  /** Job timeout in ms. Default: 600000 (10 min). */
  jobTimeoutMs?: number;
  /** Poll interval in ms. Default: 1000. */
  pollIntervalMs?: number;
}

export interface EnqueueOptions {
  /** Job priority. Default: 0. */
  priority?: number;
  /** Maximum retry attempts. */
  maxRetries?: number;
  /** Deduplication key. */
  dedupeKey?: string;
  /** Delay in ms before processing. */
  delayMs?: number;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class JobQueue {
  private readonly concurrency: number;
  private readonly defaultMaxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly jobTimeoutMs: number;
  private readonly pollIntervalMs: number;

  private queue: Job[] = [];
  private deadLetterQueue: Job[] = [];
  private handlers = new Map<string, JobHandler>();
  private activeJobs = new Map<string, Job>();
  private completedJobs = new Map<string, Job>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private jobCounter = 0;

  // Stats
  private totalEnqueued = 0;
  private totalCompleted = 0;
  private totalFailed = 0;
  private totalRetried = 0;

  constructor(options: QueueOptions = {}) {
    this.concurrency = options.concurrency ?? 5;
    this.defaultMaxRetries = options.defaultMaxRetries ?? 3;
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? 1000;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 300_000;
    this.jobTimeoutMs = options.jobTimeoutMs ?? 600_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 1000;
  }

  /**
   * Register a handler for a job type.
   */
  registerHandler<T = unknown>(type: string, handler: JobHandler<T>): this {
    this.handlers.set(type, handler as JobHandler);
    log.debug('Handler registered', { type });
    return this;
  }

  /**
   * Enqueue a new job.
   */
  async enqueue<T>(type: string, payload: T, options?: EnqueueOptions): Promise<Job<T>> {
    // Deduplication check
    if (options?.dedupeKey) {
      const existing = this.queue.find(
        (j) => j.dedupeKey === options.dedupeKey && j.status === 'queued',
      );
      if (existing) {
        log.debug('Duplicate job skipped', { type, dedupeKey: options.dedupeKey });
        return existing as Job<T>;
      }
    }

    const id = `job_${++this.jobCounter}_${Date.now()}`;
    const scheduledAt = options?.delayMs
      ? new Date(Date.now() + options.delayMs).toISOString()
      : undefined;

    const job: Job<T> = {
      id,
      type,
      payload,
      priority: options?.priority ?? 0,
      status: 'queued',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      attempts: 0,
      maxRetries: options?.maxRetries ?? this.defaultMaxRetries,
      nextRetryMs: this.baseRetryDelayMs,
      progress: 0,
      ...(options?.dedupeKey ? { dedupeKey: options.dedupeKey } : {}),
      ...(scheduledAt ? { scheduledAt } : {}),
    };

    this.queue.push(job);
    this.totalEnqueued++;

    // Sort by priority (descending), then by creation time (FIFO)
    this.queue.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    log.debug('Job enqueued', { id, type, priority: job.priority });

    // Emit event
    getEventBus().emitSync('queue.job.enqueued', {
      timestamp: new Date().toISOString(),
      jobId: id,
      type,
    });

    // Try to process immediately if running
    if (this.running) {
      void this.processNext();
    }

    return job;
  }

  /**
   * Start processing jobs.
   */
  start(): void {
    if (this.running) return;

    this.running = true;
    this.pollTimer = setInterval(() => {
      void this.processNext();
    }, this.pollIntervalMs);

    // Process immediately
    void this.processNext();

    log.info('Job queue started', {
      concurrency: this.concurrency,
      pendingJobs: this.queue.length,
    });
  }

  /**
   * Stop processing (graceful — waits for active jobs to finish).
   */
  async stop(): Promise<void> {
    this.running = false;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    // Wait for active jobs to complete
    const maxWait = this.jobTimeoutMs;
    const start = Date.now();
    while (this.activeJobs.size > 0 && Date.now() - start < maxWait) {
      await new Promise((r) => setTimeout(r, 500));
    }

    log.info('Job queue stopped', {
      completed: this.totalCompleted,
      failed: this.totalFailed,
      pending: this.queue.length,
    });
  }

  /**
   * Get job by ID.
   */
  getJob(jobId: string): Job | undefined {
    return (
      this.queue.find((j) => j.id === jobId) ??
      this.activeJobs.get(jobId) ??
      this.completedJobs.get(jobId) ??
      this.deadLetterQueue.find((j) => j.id === jobId)
    );
  }

  /**
   * Cancel a queued job.
   */
  cancel(jobId: string): boolean {
    const idx = this.queue.findIndex((j) => j.id === jobId);
    if (idx >= 0) {
      this.queue[idx]!.status = 'cancelled';
      this.queue.splice(idx, 1);
      return true;
    }
    return false;
  }

  /**
   * Get dead letter queue entries.
   */
  getDeadLetterQueue(): Job[] {
    return [...this.deadLetterQueue];
  }

  /**
   * Retry a dead-letter job.
   */
  async retryDeadLetter(jobId: string): Promise<boolean> {
    const idx = this.deadLetterQueue.findIndex((j) => j.id === jobId);
    if (idx < 0) return false;

    const job = this.deadLetterQueue.splice(idx, 1)[0]!;
    job.status = 'queued';
    job.attempts = 0;
    delete job.lastError;
    this.queue.push(job);
    return true;
  }

  /**
   * Diagnostics.
   */
  diagnostics(): {
    running: boolean;
    concurrency: number;
    queueLength: number;
    activeJobs: number;
    deadLetterCount: number;
    totalEnqueued: number;
    totalCompleted: number;
    totalFailed: number;
    totalRetried: number;
    handlers: string[];
  } {
    return {
      running: this.running,
      concurrency: this.concurrency,
      queueLength: this.queue.length,
      activeJobs: this.activeJobs.size,
      deadLetterCount: this.deadLetterQueue.length,
      totalEnqueued: this.totalEnqueued,
      totalCompleted: this.totalCompleted,
      totalFailed: this.totalFailed,
      totalRetried: this.totalRetried,
      handlers: [...this.handlers.keys()],
    };
  }

  // -------------------------------------------------------------------------
  // Private processing
  // -------------------------------------------------------------------------

  private async processNext(): Promise<void> {
    if (!this.running) return;
    if (this.activeJobs.size >= this.concurrency) return;

    // Find next eligible job
    const now = Date.now();
    const jobIdx = this.queue.findIndex((j) => {
      if (j.status !== 'queued') return false;
      if (j.scheduledAt && new Date(j.scheduledAt).getTime() > now) return false;
      return true;
    });

    if (jobIdx < 0) return;

    const job = this.queue.splice(jobIdx, 1)[0]!;
    job.status = 'running';
    job.updatedAt = new Date().toISOString();
    job.attempts++;
    this.activeJobs.set(job.id, job);

    // Execute
    this.executeJob(job).catch(() => {
      // Error handled internally
    });

    // Try to fill remaining concurrency slots
    if (this.activeJobs.size < this.concurrency && this.queue.length > 0) {
      void this.processNext();
    }
  }

  private async executeJob(job: Job): Promise<void> {
    const handler = this.handlers.get(job.type);
    if (!handler) {
      log.error('No handler registered for job type', undefined, { type: job.type });
      job.status = 'failed';
      job.lastError = `No handler for type '${job.type}'`;
      this.moveToDeadLetter(job);
      return;
    }

    const startMs = performance.now();

    try {
      // Execute with timeout
      const result = await Promise.race<unknown>([
        handler(job, {
          updateProgress: (progress) => {
            job.progress = Math.min(100, Math.max(0, progress));
            job.updatedAt = new Date().toISOString();
          },
          log: log.child({ module: `job:${job.type}` }) as typeof log,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Job timeout')), this.jobTimeoutMs),
        ),
      ]);

      // Success
      job.status = 'completed';
      job.progress = 100;
      job.result = result;
      job.updatedAt = new Date().toISOString();
      this.totalCompleted++;

      const durationMs = Math.round(performance.now() - startMs);
      log.info('Job completed', { jobId: job.id, type: job.type, durationMs });

      getEventBus().emitSync('queue.job.completed', {
        timestamp: new Date().toISOString(),
        jobId: job.id,
        type: job.type,
        durationMs,
      });
    } catch (err) {
      const durationMs = Math.round(performance.now() - startMs);
      const errorMsg = err instanceof Error ? err.message : String(err);

      job.lastError = errorMsg;
      job.updatedAt = new Date().toISOString();

      log.warn('Job failed', { jobId: job.id, type: job.type, attempt: job.attempts, error: errorMsg, durationMs });

      // Retry or dead-letter
      if (job.attempts < job.maxRetries) {
        // Exponential backoff
        job.status = 'queued';
        job.nextRetryMs = Math.min(
          this.baseRetryDelayMs * Math.pow(2, job.attempts - 1),
          this.maxRetryDelayMs,
        );
        job.scheduledAt = new Date(Date.now() + job.nextRetryMs).toISOString();
        this.queue.push(job);
        this.totalRetried++;

        log.debug('Job scheduled for retry', {
          jobId: job.id,
          nextRetryMs: job.nextRetryMs,
          attempt: job.attempts,
        });
      } else {
        job.status = 'failed';
        this.totalFailed++;
        this.moveToDeadLetter(job);
      }
    } finally {
      this.activeJobs.delete(job.id);
      if (job.status === 'completed' || job.status === 'failed') {
        this.completedJobs.set(job.id, job);
        // Cap completed job history
        if (this.completedJobs.size > 1000) {
          const oldest = [...this.completedJobs.keys()].slice(0, 100);
          for (const key of oldest) this.completedJobs.delete(key);
        }
      }
    }
  }

  private moveToDeadLetter(job: Job): void {
    job.status = 'dead-letter';
    this.deadLetterQueue.push(job);

    log.error('Job moved to dead letter queue', undefined, {
      jobId: job.id,
      type: job.type,
      attempts: job.attempts,
      lastError: job.lastError,
    });

    getEventBus().emitSync('queue.job.dead-letter', {
      timestamp: new Date().toISOString(),
      jobId: job.id,
      type: job.type,
      error: job.lastError,
    });
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: JobQueue | null = null;

export function getJobQueue(options?: QueueOptions): JobQueue {
  if (!_instance) {
    _instance = new JobQueue(options);
  }
  return _instance;
}

export function resetJobQueue(): void {
  if (_instance) {
    void _instance.stop();
    _instance = null;
  }
}
