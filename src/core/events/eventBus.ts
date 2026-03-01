/**
 * Event Bus — High-performance, typed pub/sub event system.
 *
 * Features:
 *   - Typed event subscriptions with priority ordering
 *   - Wildcard pattern matching
 *   - Async event handlers
 *   - Dead letter queue for failed events
 *   - Event replay & history
 *   - Middleware pipeline
 *   - Backpressure control
 *   - Metrics collection
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface EventEnvelope<T = unknown> {
  id: string;
  type: string;
  payload: T;
  timestamp: string;
  source: string;
  correlationId?: string;
  metadata: Record<string, unknown>;
  retryCount: number;
}

// Back-compat payload base type used by higher-level modules.
export interface BaseEvent {
  timestamp: string;
}

export const EventTopics = {
  AGENT_RUN_STARTED: 'agent.run.started',
  AGENT_STEP_COMPLETED: 'agent.step.completed',
  AGENT_RUN_COMPLETED: 'agent.run.completed',
  AGENT_RUN_FAILED: 'agent.run.failed',
  ORCHESTRATOR_TASK_STARTED: 'orchestrator.task.started',
  ORCHESTRATOR_TASK_COMPLETED: 'orchestrator.task.completed',
  ORCHESTRATOR_TASK_FAILED: 'orchestrator.task.failed',
  ORCHESTRATOR_FILES_MODIFIED: 'orchestrator.files.modified',
  WEBHOOK_DELIVERED: 'webhook.delivered',
  WEBHOOK_FAILED: 'webhook.failed',
  PLATFORM_STARTED: 'platform.started',
  SERVER_STARTED: 'server.started',
  SERVER_STOPPING: 'server.stopping',
} as const;

export type EventTopic = (typeof EventTopics)[keyof typeof EventTopics];

export type EventHandler<T = unknown> = (
  event: EventEnvelope<T>,
) => void | Promise<void>;

export interface EventSubscription {
  id: string;
  pattern: string;
  handler: EventHandler;
  priority: number;
  maxRetries: number;
  once: boolean;
  createdAt: string;
}

export interface EventMiddleware {
  name: string;
  before?: (event: EventEnvelope) => EventEnvelope | null;
  after?: (event: EventEnvelope, error?: Error) => void;
}

export interface DeadLetterEntry {
  event: EventEnvelope;
  error: string;
  failedAt: string;
  handlerId: string;
}

export interface EventBusMetrics {
  totalPublished: number;
  totalDelivered: number;
  totalFailed: number;
  totalDropped: number;
  activeSubscriptions: number;
  deadLetterSize: number;
  avgDeliveryMs: number;
  eventTypeBreakdown: Map<string, number>;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

let idCounter = 0;
function nextId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${(++idCounter).toString(36)}`;
}

function matchPattern(pattern: string, eventType: string): boolean {
  if (pattern === '*') return true;
  if (pattern === eventType) return true;
  // Wildcard namespace matching: 'billing.*' matches 'billing.invoice.created'
  if (pattern.endsWith('.*')) {
    const ns = pattern.slice(0, -2);
    return eventType.startsWith(ns + '.');
  }
  // Prefix matching: 'agent.**' matches any nested
  if (pattern.endsWith('.**')) {
    const ns = pattern.slice(0, -3);
    return eventType.startsWith(ns + '.');
  }
  return false;
}

export class EventBus {
  private subscriptions = new Map<string, EventSubscription>();
  private middlewares: EventMiddleware[] = [];
  private deadLetterQueue: DeadLetterEntry[] = [];
  private history: EventEnvelope[] = [];
  private maxHistorySize = 10000;
  private maxDeadLetterSize = 5000;

  // Metrics
  private totalPublished = 0;
  private totalDelivered = 0;
  private totalFailed = 0;
  private totalDropped = 0;
  private deliveryTimes: number[] = [];
  private eventTypeCounts = new Map<string, number>();

  // -------------------------------------------------------------------------
  // Middleware
  // -------------------------------------------------------------------------

  use(middleware: EventMiddleware): this {
    this.middlewares.push(middleware);
    return this;
  }

  // -------------------------------------------------------------------------
  // Subscribe
  // -------------------------------------------------------------------------

  on<T = unknown>(
    pattern: string,
    handler: EventHandler<T>,
    options?: { priority?: number; maxRetries?: number },
  ): string {
    const id = nextId('sub');
    this.subscriptions.set(id, {
      id,
      pattern,
      handler: handler as EventHandler,
      priority: options?.priority ?? 0,
      maxRetries: options?.maxRetries ?? 3,
      once: false,
      createdAt: new Date().toISOString(),
    });
    return id;
  }

  once<T = unknown>(
    pattern: string,
    handler: EventHandler<T>,
    options?: { priority?: number },
  ): string {
    const id = nextId('sub');
    this.subscriptions.set(id, {
      id,
      pattern,
      handler: handler as EventHandler,
      priority: options?.priority ?? 0,
      maxRetries: 0,
      once: true,
      createdAt: new Date().toISOString(),
    });
    return id;
  }

  off(subscriptionId: string): boolean {
    return this.subscriptions.delete(subscriptionId);
  }

  offAll(pattern?: string): number {
    if (!pattern) {
      const count = this.subscriptions.size;
      this.subscriptions.clear();
      return count;
    }
    let removed = 0;
    for (const [id, sub] of this.subscriptions) {
      if (sub.pattern === pattern) {
        this.subscriptions.delete(id);
        removed++;
      }
    }
    return removed;
  }

  // -------------------------------------------------------------------------
  // Publish
  // -------------------------------------------------------------------------

  async emit<T = unknown>(
    type: string,
    payload: T,
    options?: {
      source?: string;
      correlationId?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<number> {
    const correlationId = options?.correlationId;

    let event: EventEnvelope<T> = {
      id: nextId('evt'),
      type,
      payload,
      timestamp: new Date().toISOString(),
      source: options?.source ?? 'system',
      metadata: options?.metadata ?? {},
      retryCount: 0,
      ...(correlationId !== undefined ? { correlationId } : {}),
    };

    this.totalPublished++;
    this.eventTypeCounts.set(
      type,
      (this.eventTypeCounts.get(type) ?? 0) + 1,
    );

    // Run before-middlewares
    for (const mw of this.middlewares) {
      if (mw.before) {
        const result = mw.before(event as EventEnvelope);
        if (result === null) {
          this.totalDropped++;
          return 0;
        }
        event = result as EventEnvelope<T>;
      }
    }

    // Store in history
    this.history.push(event as EventEnvelope);
    if (this.history.length > this.maxHistorySize) {
      this.history.splice(0, this.history.length - this.maxHistorySize);
    }

    // Find matching subscriptions sorted by priority (highest first)
    const matching = [...this.subscriptions.values()]
      .filter((sub) => matchPattern(sub.pattern, type))
      .sort((a, b) => b.priority - a.priority);

    let delivered = 0;
    const onceSubs: string[] = [];

    for (const sub of matching) {
      const start = Date.now();
      try {
        await sub.handler(event as EventEnvelope);
        delivered++;
        this.totalDelivered++;
        this.deliveryTimes.push(Date.now() - start);
      } catch (err) {
        this.totalFailed++;
        this.addDeadLetter(event as EventEnvelope, sub.id, err as Error);

        // Retry logic
        if (event.retryCount < sub.maxRetries) {
          event.retryCount++;
          try {
            await sub.handler(event as EventEnvelope);
            delivered++;
            this.totalDelivered++;
          } catch {
            /* already in dead letter */
          }
        }
      }

      if (sub.once) {
        onceSubs.push(sub.id);
      }
    }

    // Clean up 'once' subscriptions
    for (const id of onceSubs) {
      this.subscriptions.delete(id);
    }

    // Run after-middlewares
    for (const mw of this.middlewares) {
      if (mw.after) {
        mw.after(event as EventEnvelope);
      }
    }

    return delivered;
  }

  // Synchronous emit (fire-and-forget)
  fire<T = unknown>(
    type: string,
    payload: T,
    options?: {
      source?: string;
      correlationId?: string;
      metadata?: Record<string, unknown>;
    },
  ): void {
    void this.emit(type, payload, options);
  }

  /**
   * Back-compat synchronous emitter name used by other modules.
   */
  emitSync<T = unknown>(
    type: string,
    payload: T,
    options?: {
      source?: string;
      correlationId?: string;
      metadata?: Record<string, unknown>;
    },
  ): void {
    this.fire(type, payload, options);
  }

  // -------------------------------------------------------------------------
  // Waiting & Replay
  // -------------------------------------------------------------------------

  waitFor<T = unknown>(
    pattern: string,
    timeoutMs = 30_000,
  ): Promise<EventEnvelope<T>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off(subId);
        reject(new Error(`Timeout waiting for event "${pattern}"`));
      }, timeoutMs);

      const subId = this.once<T>(pattern, (event) => {
        clearTimeout(timer);
        resolve(event as EventEnvelope<T>);
      });
    });
  }

  replay(
    pattern: string,
    handler: EventHandler,
    options?: { since?: string; limit?: number },
  ): number {
    let events = this.history.filter((e) => matchPattern(pattern, e.type));
    if (options?.since) {
      events = events.filter((e) => e.timestamp >= options.since!);
    }
    if (options?.limit) {
      events = events.slice(-options.limit);
    }
    for (const event of events) {
      try {
        const result = handler(event);
        if (result instanceof Promise) {
          void result.catch(() => {});
        }
      } catch {
        /* replay is best-effort */
      }
    }
    return events.length;
  }

  // -------------------------------------------------------------------------
  // Dead Letter Queue
  // -------------------------------------------------------------------------

  getDeadLetters(limit = 100): DeadLetterEntry[] {
    return this.deadLetterQueue.slice(-limit);
  }

  clearDeadLetters(): number {
    const count = this.deadLetterQueue.length;
    this.deadLetterQueue = [];
    return count;
  }

  async reprocessDeadLetters(pattern?: string): Promise<number> {
    const toProcess = pattern
      ? this.deadLetterQueue.filter((d) => matchPattern(pattern, d.event.type))
      : [...this.deadLetterQueue];

    let reprocessed = 0;
    for (const entry of toProcess) {
      const options: { source?: string; correlationId?: string; metadata?: Record<string, unknown> } = {
        source: entry.event.source,
        metadata: { ...entry.event.metadata, reprocessed: true },
      };
      if (entry.event.correlationId !== undefined) options.correlationId = entry.event.correlationId;

      const delivered = await this.emit(
        entry.event.type,
        entry.event.payload,
        options,
      );
      if (delivered > 0) {
        reprocessed++;
        const idx = this.deadLetterQueue.indexOf(entry);
        if (idx >= 0) this.deadLetterQueue.splice(idx, 1);
      }
    }
    return reprocessed;
  }

  // -------------------------------------------------------------------------
  // Metrics
  // -------------------------------------------------------------------------

  getMetrics(): EventBusMetrics {
    const avgDeliveryMs =
      this.deliveryTimes.length > 0
        ? this.deliveryTimes.reduce((a, b) => a + b, 0) /
          this.deliveryTimes.length
        : 0;

    return {
      totalPublished: this.totalPublished,
      totalDelivered: this.totalDelivered,
      totalFailed: this.totalFailed,
      totalDropped: this.totalDropped,
      activeSubscriptions: this.subscriptions.size,
      deadLetterSize: this.deadLetterQueue.length,
      avgDeliveryMs: Math.round(avgDeliveryMs * 100) / 100,
      eventTypeBreakdown: new Map(this.eventTypeCounts),
    };
  }

  getSubscriptionCount(pattern?: string): number {
    if (!pattern) return this.subscriptions.size;
    return [...this.subscriptions.values()].filter(
      (s) => s.pattern === pattern,
    ).length;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private addDeadLetter(
    event: EventEnvelope,
    handlerId: string,
    error: Error,
  ): void {
    this.deadLetterQueue.push({
      event,
      error: error.message,
      failedAt: new Date().toISOString(),
      handlerId,
    });
    if (this.deadLetterQueue.length > this.maxDeadLetterSize) {
      this.deadLetterQueue.splice(
        0,
        this.deadLetterQueue.length - this.maxDeadLetterSize,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let globalBus: EventBus | null = null;

export function getEventBus(): EventBus {
  if (!globalBus) {
    globalBus = new EventBus();
  }
  return globalBus;
}

export function resetEventBus(): void {
  globalBus = null;
}
