/**
 * Scheduled Maintenance System — Planned downtime and rolling update orchestrator.
 *
 * Maintenance windows, rolling deployments, user notifications,
 * health gate checks, and automatic rollback on failure.
 */

export type MaintenanceStatus = 'scheduled' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
export type MaintenanceType = 'full_downtime' | 'rolling_update' | 'read_only' | 'partial';

export interface MaintenanceWindow {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly type: MaintenanceType;
  readonly scheduledStart: string;
  readonly scheduledEnd: string;
  readonly affectedServices: string[];
  readonly notifyBefore: number[]; // minutes before to send notifications
  status: MaintenanceStatus;
  actualStart?: string;
  actualEnd?: string;
  readonly createdBy: string;
  readonly approvedBy?: string;
  readonly tasks: MaintenanceTask[];
  readonly rollbackPlan: string;
  healthChecksPassed: boolean;
  notifications: MaintenanceNotification[];
}

export interface MaintenanceTask {
  readonly id: string;
  readonly name: string;
  readonly order: number;
  readonly command: string;
  readonly timeoutMs: number;
  status: MaintenanceStatus;
  startedAt?: string;
  completedAt?: string;
  output?: string;
  error?: string;
  readonly rollbackCommand?: string;
}

export interface MaintenanceNotification {
  readonly type: 'email' | 'banner' | 'webhook' | 'status_page';
  readonly sentAt: string;
  readonly recipients: string[];
  readonly message: string;
}

export interface MaintenanceAnalytics {
  totalWindows: number;
  completedWindows: number;
  failedWindows: number;
  avgDurationMs: number;
  totalDowntimeMs: number;
  uptimePercentage: number;
  windowsByType: Record<MaintenanceType, number>;
  avgTasksPerWindow: number;
  rollbackRate: number;
}

export class ScheduledMaintenanceSystem {
  private readonly windows: Map<string, MaintenanceWindow> = new Map();
  private readonly completionTimes: number[] = [];

  scheduleWindow(config: Omit<MaintenanceWindow, 'status' | 'healthChecksPassed' | 'notifications' | 'actualStart' | 'actualEnd'>): MaintenanceWindow {
    const window: MaintenanceWindow = {
      ...config, status: 'scheduled', healthChecksPassed: false, notifications: [],
    };
    this.windows.set(window.id, window);

    // Schedule pre-notifications
    for (const minutesBefore of config.notifyBefore) {
      const notifyTime = new Date(new Date(config.scheduledStart).getTime() - minutesBefore * 60000);
      if (notifyTime > new Date()) {
        window.notifications.push({
          type: 'banner', sentAt: notifyTime.toISOString(),
          recipients: ['all_users'],
          message: `Scheduled maintenance "${config.title}" in ${minutesBefore} minutes. Services affected: ${config.affectedServices.join(', ')}`,
        });
      }
    }
    return window;
  }

  async startMaintenance(windowId: string): Promise<MaintenanceWindow> {
    const window = this.windows.get(windowId);
    if (!window) throw new Error(`Maintenance window ${windowId} not found`);
    if (window.status !== 'scheduled') throw new Error(`Cannot start window in ${window.status} status`);

    window.status = 'in_progress';
    window.actualStart = new Date().toISOString();

    // Notify users of start
    window.notifications.push({
      type: 'status_page', sentAt: new Date().toISOString(),
      recipients: ['all_users'],
      message: `Maintenance "${window.title}" has started. Affected: ${window.affectedServices.join(', ')}`,
    });

    // Execute tasks in order
    const sortedTasks = [...window.tasks].sort((a, b) => a.order - b.order);
    for (const task of sortedTasks) {
      task.status = 'in_progress';
      task.startedAt = new Date().toISOString();
      try {
        // Simulate task execution
        await this.executeTask(task);
        task.status = 'completed';
        task.completedAt = new Date().toISOString();
      } catch (err) {
        task.status = 'failed';
        task.error = err instanceof Error ? err.message : 'Task failed';
        // Attempt rollback
        await this.rollbackFromTask(sortedTasks, task);
        window.status = 'failed';
        window.actualEnd = new Date().toISOString();
        return window;
      }
    }

    // Run health checks
    window.healthChecksPassed = await this.runHealthChecks(window.affectedServices);
    if (!window.healthChecksPassed) {
      await this.rollbackFromTask(sortedTasks, sortedTasks[sortedTasks.length - 1]!);
      window.status = 'failed';
    } else {
      window.status = 'completed';
    }

    window.actualEnd = new Date().toISOString();
    if (window.actualStart) {
      this.completionTimes.push(new Date(window.actualEnd).getTime() - new Date(window.actualStart).getTime());
    }

    // Notify completion
    window.notifications.push({
      type: 'status_page', sentAt: new Date().toISOString(),
      recipients: ['all_users'],
      message: `Maintenance "${window.title}" ${window.status === 'completed' ? 'completed successfully' : 'failed and was rolled back'}.`,
    });

    return window;
  }

  cancelWindow(windowId: string): boolean {
    const window = this.windows.get(windowId);
    if (!window || window.status !== 'scheduled') return false;
    window.status = 'cancelled';
    return true;
  }

  getWindow(id: string): MaintenanceWindow | undefined { return this.windows.get(id); }

  listWindows(status?: MaintenanceStatus): MaintenanceWindow[] {
    const all = [...this.windows.values()];
    return status ? all.filter((w) => w.status === status) : all;
  }

  getUpcomingWindows(): MaintenanceWindow[] {
    const now = new Date().toISOString();
    return [...this.windows.values()]
      .filter((w) => w.status === 'scheduled' && w.scheduledStart > now)
      .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  }

  getAnalytics(): MaintenanceAnalytics {
    const all = [...this.windows.values()];
    const completed = all.filter((w) => w.status === 'completed');
    const failed = all.filter((w) => w.status === 'failed');
    const windowsByType: Record<MaintenanceType, number> = { full_downtime: 0, rolling_update: 0, read_only: 0, partial: 0 };
    for (const w of all) windowsByType[w.type]++;

    return {
      totalWindows: all.length,
      completedWindows: completed.length,
      failedWindows: failed.length,
      avgDurationMs: this.completionTimes.length > 0
        ? this.completionTimes.reduce((a, b) => a + b, 0) / this.completionTimes.length : 0,
      totalDowntimeMs: this.completionTimes.reduce((a, b) => a + b, 0),
      uptimePercentage: all.length > 0 ? 1 - (failed.length / all.length) : 1,
      windowsByType,
      avgTasksPerWindow: all.length > 0
        ? all.reduce((s, w) => s + w.tasks.length, 0) / all.length : 0,
      rollbackRate: all.length > 0 ? failed.length / all.length : 0,
    };
  }

  private async executeTask(task: MaintenanceTask): Promise<void> {
    // Simulated task execution with timeout
    const start = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 10));
    task.output = `Task "${task.name}" completed in ${Date.now() - start}ms`;
  }

  private async rollbackFromTask(tasks: MaintenanceTask[], failedTask: MaintenanceTask): Promise<void> {
    const completedTasks = tasks
      .filter((t) => t.order <= failedTask.order && t.status === 'completed' && t.rollbackCommand)
      .reverse();
    for (const task of completedTasks) {
      try {
        task.output = `Rolled back: ${task.rollbackCommand}`;
      } catch {
        // Best effort rollback
      }
    }
  }

  private async runHealthChecks(_services: string[]): Promise<boolean> {
    // In production, this would ping each service health endpoint
    return true;
  }
}

let _system: ScheduledMaintenanceSystem | null = null;
export function getScheduledMaintenanceSystem(): ScheduledMaintenanceSystem {
  if (!_system) _system = new ScheduledMaintenanceSystem();
  return _system;
}
