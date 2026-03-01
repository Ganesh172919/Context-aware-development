import { createLogger } from '../core/logging/logger.js';

const log = createLogger('scheduler');

export interface ScheduledTask {
  name: string;
  /** Supported: 'daily', 'hourly', 'every:<n><s|m|h|d>' */
  schedule: string;
  handler: () => Promise<void> | void;
}

export interface ScheduledTaskStatus {
  name: string;
  schedule: string;
  running: boolean;
  runCount: number;
  lastRunAt?: string;
  lastError?: string;
  nextRunAt?: string;
}

function parseScheduleToMs(schedule: string): number {
  if (schedule === 'daily') return 24 * 60 * 60 * 1000;
  if (schedule === 'hourly') return 60 * 60 * 1000;
  if (schedule.startsWith('every:')) {
    const spec = schedule.slice('every:'.length).trim();
    const m = spec.match(/^(\d+)\s*([smhd])$/i);
    if (!m) return 60 * 1000;
    const amount = m[1];
    const unitRaw = m[2];
    if (!amount || !unitRaw) return 60 * 1000;
    const n = Math.max(1, parseInt(amount, 10));
    const unit = unitRaw.toLowerCase();
    const mult = unit === 's'
      ? 1000
      : unit === 'm'
        ? 60 * 1000
        : unit === 'h'
          ? 60 * 60 * 1000
          : 24 * 60 * 60 * 1000;
    return n * mult;
  }
  // Default to 5 minutes
  return 5 * 60 * 1000;
}

type InternalTask = {
  task: ScheduledTask;
  intervalMs: number;
  timer: ReturnType<typeof setInterval> | null;
  running: boolean;
  runCount: number;
  lastRunAt?: string;
  lastError?: string;
  nextRunAt?: string;
};

export class Scheduler {
  private tasks = new Map<string, InternalTask>();
  private started = false;

  get isRunning(): boolean {
    return this.started;
  }

  get taskCount(): number {
    return this.tasks.size;
  }

  register(task: ScheduledTask): void {
    const intervalMs = parseScheduleToMs(task.schedule);
    const existing = this.tasks.get(task.name);
    if (existing) {
      this.stopTask(existing);
    }
    const internal: InternalTask = {
      task,
      intervalMs,
      timer: null,
      running: false,
      runCount: 0,
    };
    internal.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    this.tasks.set(task.name, internal);

    if (this.started) this.startTask(internal);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    for (const internal of this.tasks.values()) this.startTask(internal);
    log.info('scheduler.started', { taskCount: this.tasks.size });
  }

  stop(): void {
    if (!this.started) return;
    for (const internal of this.tasks.values()) this.stopTask(internal);
    this.started = false;
    log.info('scheduler.stopped');
  }

  getStatus(): ScheduledTaskStatus[] {
    return Array.from(this.tasks.values()).map((t) => ({
      name: t.task.name,
      schedule: t.task.schedule,
      running: t.running,
      runCount: t.runCount,
      ...(t.lastRunAt ? { lastRunAt: t.lastRunAt } : {}),
      ...(t.lastError ? { lastError: t.lastError } : {}),
      ...(t.nextRunAt ? { nextRunAt: t.nextRunAt } : {}),
    }));
  }

  private startTask(internal: InternalTask): void {
    if (internal.timer) return;
    internal.timer = setInterval(() => {
      void this.runTask(internal);
    }, internal.intervalMs);
    if (internal.timer.unref) internal.timer.unref();
  }

  private stopTask(internal: InternalTask): void {
    if (!internal.timer) return;
    clearInterval(internal.timer);
    internal.timer = null;
  }

  private async runTask(internal: InternalTask): Promise<void> {
    if (internal.running) return;
    internal.running = true;
    internal.nextRunAt = new Date(Date.now() + internal.intervalMs).toISOString();
    try {
      await internal.task.handler();
      delete internal.lastError;
    } catch (err) {
      internal.lastError = err instanceof Error ? err.message : String(err);
      log.warn('scheduler.task_failed', { task: internal.task.name, error: internal.lastError });
    } finally {
      internal.running = false;
      internal.runCount += 1;
      internal.lastRunAt = new Date().toISOString();
    }
  }
}

let _scheduler: Scheduler | null = null;

export function getScheduler(): Scheduler {
  if (!_scheduler) _scheduler = new Scheduler();
  return _scheduler;
}

export function resetScheduler(): void {
  if (_scheduler) _scheduler.stop();
  _scheduler = null;
}
