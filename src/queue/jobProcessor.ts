import { createLogger } from '../core/logging/logger.js';

const log = createLogger('job-processor');

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

export interface JobRecord {
  id: string;
  type: string;
  payload: unknown;
  priority?: 'low' | 'normal' | 'high';
  status: JobStatus;
  createdAt: string;
  updatedAt: string;
  runAt?: string;
  attempts: number;
  result?: unknown;
  error?: string;
}

export interface JobSubmitRequest {
  type: string;
  payload: unknown;
  runAt?: string;
  priority?: 'low' | 'normal' | 'high';
}

export interface JobProcessorMetrics {
  queued: number;
  running: number;
  completed: number;
  failed: number;
  processedTotal: number;
  avgDurationMs: number;
  lastProcessedAt?: string;
}

export type JobHandler = (job: JobRecord) => Promise<unknown>;

export class JobProcessor {
  private handlers = new Map<string, JobHandler>();
  private jobs = new Map<string, JobRecord>();
  private queue: string[] = [];
  private stopped = false;
  private draining = false;
  private durations: number[] = [];
  private processedTotal = 0;
  private lastProcessedAt: string | undefined;

  registerHandler(type: string, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  submit(request: JobSubmitRequest): JobRecord {
    const job: JobRecord = {
      id: `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      type: request.type,
      payload: request.payload,
      status: 'queued',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      attempts: 0,
    };
    if (request.runAt !== undefined) job.runAt = request.runAt;
    if (request.priority !== undefined) job.priority = request.priority;

    this.jobs.set(job.id, job);
    this.queue.push(job.id);
    void this.kick();
    return job;
  }

  getJob(id: string): JobRecord | undefined {
    return this.jobs.get(id);
  }

  listJobs(limit = 100): JobRecord[] {
    return [...this.jobs.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(1, limit));
  }

  cancelJob(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (job.status === 'completed' || job.status === 'failed') return false;
    job.status = 'canceled';
    job.updatedAt = new Date().toISOString();
    return true;
  }

  stop(): void {
    this.stopped = true;
  }

  getMetrics(): JobProcessorMetrics {
    const jobs = [...this.jobs.values()];
    const queued = jobs.filter((j) => j.status === 'queued').length;
    const running = jobs.filter((j) => j.status === 'running').length;
    const completed = jobs.filter((j) => j.status === 'completed').length;
    const failed = jobs.filter((j) => j.status === 'failed').length;
    const avgDurationMs =
      this.durations.length > 0
        ? this.durations.reduce((a, b) => a + b, 0) / this.durations.length
        : 0;

    const metrics: JobProcessorMetrics = {
      queued,
      running,
      completed,
      failed,
      processedTotal: this.processedTotal,
      avgDurationMs: Math.round(avgDurationMs),
    };
    if (this.lastProcessedAt !== undefined) metrics.lastProcessedAt = this.lastProcessedAt;
    return metrics;
  }

  private async kick(): Promise<void> {
    if (this.draining || this.stopped) return;
    this.draining = true;
    try {
      await this.drain();
    } finally {
      this.draining = false;
      if (!this.stopped && this.queue.some((id) => this.jobs.get(id)?.status === 'queued')) {
        // Schedule another pass to pick up delayed jobs.
        setTimeout(() => void this.kick(), 50);
      }
    }
  }

  private async drain(): Promise<void> {
    while (!this.stopped) {
      const nextId = this.nextRunnableJobId();
      if (!nextId) return;

      const job = this.jobs.get(nextId);
      if (!job || job.status !== 'queued') continue;

      const handler = this.handlers.get(job.type);
      if (!handler) {
        job.status = 'failed';
        job.error = `No handler registered for job type: ${job.type}`;
        job.updatedAt = new Date().toISOString();
        continue;
      }

      job.status = 'running';
      job.attempts++;
      job.updatedAt = new Date().toISOString();

      const start = Date.now();
      try {
        const result = await handler(job);
        job.status = 'completed';
        job.result = result;
        job.updatedAt = new Date().toISOString();
      } catch (err) {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : String(err);
        job.updatedAt = new Date().toISOString();
      } finally {
        const duration = Date.now() - start;
        this.recordDuration(duration);
        this.processedTotal++;
        this.lastProcessedAt = new Date().toISOString();
        log.debug('Job processed', { id: job.id, type: job.type, status: job.status, durationMs: duration });
      }
    }
  }

  private nextRunnableJobId(): string | null {
    const now = Date.now();
    while (this.queue.length > 0) {
      const id = this.queue.shift();
      if (!id) break;
      const job = this.jobs.get(id);
      if (!job) continue;
      if (job.status !== 'queued') continue;

      if (job.runAt) {
        const runAtMs = Date.parse(job.runAt);
        if (Number.isFinite(runAtMs) && runAtMs > now) {
          // Not yet runnable; push back and stop scanning to avoid busy loop.
          this.queue.push(id);
          return null;
        }
      }

      return id;
    }
    return null;
  }

  private recordDuration(ms: number): void {
    this.durations.push(ms);
    if (this.durations.length > 2000) this.durations = this.durations.slice(-1500);
  }
}

let _processor: JobProcessor | null = null;
export function getJobProcessor(): JobProcessor {
  if (!_processor) _processor = new JobProcessor();
  return _processor;
}

export function resetJobProcessor(): void {
  _processor = null;
}
