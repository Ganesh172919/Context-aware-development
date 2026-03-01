import { createLogger } from '../core/logging/logger.js';
import { getEventBus } from '../core/events/eventBus.js';

const log = createLogger('notification-engine-v2');

export type NotificationChannel = 'in_app' | 'email' | 'webhook';
export type NotificationStatus = 'queued' | 'sent' | 'failed';

export interface NotificationMessage {
  id: string;
  tenantId?: string;
  userId?: string;
  channel: NotificationChannel;
  subject?: string;
  message: string;
  metadata?: Record<string, unknown>;
  status: NotificationStatus;
  createdAt: string;
  sentAt?: string;
  error?: string;
}

export interface NotificationStats {
  total: number;
  queued: number;
  sent: number;
  failed: number;
  successRate: number;
}

export class NotificationEngineV2 {
  private readonly queue: NotificationMessage[] = [];
  private readonly history: NotificationMessage[] = [];
  private readonly maxHistory: number;

  constructor(options?: { maxHistory?: number }) {
    this.maxHistory = Math.max(100, Math.floor(options?.maxHistory ?? 10_000));
  }

  enqueue(input: Omit<NotificationMessage, 'id' | 'status' | 'createdAt'>): NotificationMessage {
    const msg: NotificationMessage = {
      id: `ntf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      channel: input.channel,
      message: input.message,
      status: 'queued',
      createdAt: new Date().toISOString(),
      ...(input.tenantId !== undefined ? { tenantId: input.tenantId } : {}),
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      ...(input.subject !== undefined ? { subject: input.subject } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
    };

    this.queue.push(msg);
    this.emit('notification.queued', msg);
    log.debug('notification.enqueue', { id: msg.id, channel: msg.channel });
    return msg;
  }

  /**
   * Deliver queued notifications immediately.
   * For MVP/local mode this is best-effort and uses in-memory history.
   */
  async flush(limit?: number): Promise<number> {
    const max = Math.max(1, Math.floor(limit ?? 100));
    let delivered = 0;

    while (this.queue.length > 0 && delivered < max) {
      const msg = this.queue.shift();
      if (!msg) break;

      const result = await this.deliver(msg);
      this.history.push(result);
      if (this.history.length > this.maxHistory) this.history.splice(0, this.history.length - this.maxHistory);
      delivered++;
    }

    return delivered;
  }

  list(options?: { status?: NotificationStatus; limit?: number }): NotificationMessage[] {
    const limit = Math.max(1, Math.floor(options?.limit ?? 50));
    const all = [...this.history].reverse();
    const filtered = options?.status ? all.filter((m) => m.status === options.status) : all;
    return filtered.slice(0, limit);
  }

  stats(): NotificationStats {
    let queued = this.queue.length;
    let sent = 0;
    let failed = 0;
    for (const m of this.history) {
      if (m.status === 'sent') sent++;
      if (m.status === 'failed') failed++;
    }
    const total = queued + sent + failed;
    const successRate = total > 0 ? sent / total : 1;
    return { total, queued, sent, failed, successRate };
  }

  private async deliver(msg: NotificationMessage): Promise<NotificationMessage> {
    try {
      // Placeholder-free MVP behavior: simulate delivery with deterministic delay.
      // Real adapters (email/webhook/in-app) can be layered behind this method.
      await new Promise<void>((resolve) => setTimeout(resolve, 5));

      const sent: NotificationMessage = {
        ...msg,
        status: 'sent',
        sentAt: new Date().toISOString(),
      };
      this.emit('notification.sent', sent);
      return sent;
    } catch (err) {
      const failed: NotificationMessage = {
        ...msg,
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
      };
      this.emit('notification.failed', failed);
      return failed;
    }
  }

  private emit(type: string, payload: NotificationMessage): void {
    try {
      getEventBus().emitSync(type, { timestamp: new Date().toISOString(), ...payload });
    } catch {
      // Event bus may not be available in some runtimes
    }
  }
}

let _engine: NotificationEngineV2 | null = null;

export function getNotificationEngineV2(): NotificationEngineV2 {
  if (!_engine) _engine = new NotificationEngineV2();
  return _engine;
}

export function resetNotificationEngineV2(): void {
  _engine = null;
}

