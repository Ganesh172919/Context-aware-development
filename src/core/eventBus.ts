/**
 * Event Bus — Centralized event pub-sub for the entire platform.
 *
 * Enables loose coupling between modules via event-driven architecture:
 *   - Typed event registration and emission
 *   - Wildcard and pattern-based subscriptions
 *   - Async event handlers
 *   - Event history and replay
 *   - Dead letter handling for failed handlers
 *   - Priority-based handler ordering
 *   - Event filtering and transformation
 *   - Metrics on event throughput
 */

import { createLogger } from './logging/logger.js';

const log = createLogger('event-bus');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EventHandler<T = unknown> = (event: BusEvent<T>) => Promise<void> | void;

export interface BusEvent<T = unknown> {
  id: string;
  type: string;
  data: T;
  source: string;
  timestamp: string;
  metadata?: Record<string, string>;
}

export interface Subscription {
  id: string;
  pattern: string;
  handler: EventHandler;
  priority: number;
  once: boolean;
  createdAt: string;
}

export interface EventBusStats {
  totalEventsEmitted: number;
  totalHandlersInvoked: number;
  totalErrors: number;
  activeSubscriptions: number;
  eventTypes: string[];
  avgHandlerDurationMs: number;
}

// ---------------------------------------------------------------------------
// Event Bus Implementation
// ---------------------------------------------------------------------------

export class EventBus {
  private readonly subscriptions = new Map<string, Subscription[]>();
  private readonly wildcardSubs: Subscription[] = [];
  private readonly history: BusEvent[] = [];
  private readonly deadLetters: Array<{ event: BusEvent; error: string; handler: string; timestamp: string }> = [];
  private nextSubId = 0;
  private stats = {
    totalEventsEmitted: 0,
    totalHandlersInvoked: 0,
    totalErrors: 0,
    totalHandlerDurationMs: 0,
  };

  private readonly maxHistorySize: number;
  private readonly maxDeadLetters: number;

  constructor(options?: { maxHistorySize?: number; maxDeadLetters?: number }) {
    this.maxHistorySize = options?.maxHistorySize ?? 1000;
    this.maxDeadLetters = options?.maxDeadLetters ?? 500;
  }

  // -----------------------------------------------------------------------
  // Subscribe
  // -----------------------------------------------------------------------

  on<T = unknown>(pattern: string, handler: EventHandler<T>, options?: { priority?: number }): string {
    return this.subscribe(pattern, handler as EventHandler, options?.priority ?? 0, false);
  }

  once<T = unknown>(pattern: string, handler: EventHandler<T>, options?: { priority?: number }): string {
    return this.subscribe(pattern, handler as EventHandler, options?.priority ?? 0, true);
  }

  private subscribe(pattern: string, handler: EventHandler, priority: number, once: boolean): string {
    const sub: Subscription = {
      id: `sub_${this.nextSubId++}`,
      pattern,
      handler,
      priority,
      once,
      createdAt: new Date().toISOString(),
    };

    if (pattern.includes('*')) {
      this.wildcardSubs.push(sub);
      this.wildcardSubs.sort((a, b) => b.priority - a.priority);
    } else {
      let subs = this.subscriptions.get(pattern);
      if (!subs) { subs = []; this.subscriptions.set(pattern, subs); }
      subs.push(sub);
      subs.sort((a, b) => b.priority - a.priority);
    }

    log.debug('Event subscription added', { id: sub.id, pattern, priority, once });
    return sub.id;
  }

  off(subscriptionId: string): boolean {
    // Check exact subscriptions
    for (const [pattern, subs] of this.subscriptions) {
      const idx = subs.findIndex((s) => s.id === subscriptionId);
      if (idx !== -1) {
        subs.splice(idx, 1);
        if (subs.length === 0) this.subscriptions.delete(pattern);
        return true;
      }
    }

    // Check wildcard subscriptions
    const wcIdx = this.wildcardSubs.findIndex((s) => s.id === subscriptionId);
    if (wcIdx !== -1) {
      this.wildcardSubs.splice(wcIdx, 1);
      return true;
    }

    return false;
  }

  removeAllListeners(pattern?: string): void {
    if (pattern) {
      this.subscriptions.delete(pattern);
      for (let i = this.wildcardSubs.length - 1; i >= 0; i--) {
        if (this.wildcardSubs[i]!.pattern === pattern) this.wildcardSubs.splice(i, 1);
      }
    } else {
      this.subscriptions.clear();
      this.wildcardSubs.length = 0;
    }
  }

  // -----------------------------------------------------------------------
  // Emit
  // -----------------------------------------------------------------------

  async emit<T = unknown>(type: string, data: T, source: string = 'system', metadata?: Record<string, string>): Promise<void> {
    const event: BusEvent<T> = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      type,
      data,
      source,
      timestamp: new Date().toISOString(),
      ...(metadata !== undefined ? { metadata } : {}),
    };

    this.stats.totalEventsEmitted++;
    this.recordHistory(event);

    // Gather matching handlers
    const handlers: Subscription[] = [];

    // Exact match
    const exact = this.subscriptions.get(type);
    if (exact) handlers.push(...exact);

    // Wildcard match
    for (const sub of this.wildcardSubs) {
      if (this.matchPattern(sub.pattern, type)) handlers.push(sub);
    }

    // Sort by priority
    handlers.sort((a, b) => b.priority - a.priority);

    // Execute handlers
    const toRemove: string[] = [];

    for (const sub of handlers) {
      this.stats.totalHandlersInvoked++;
      const start = performance.now();

      try {
        await sub.handler(event as BusEvent);
        this.stats.totalHandlerDurationMs += performance.now() - start;
      } catch (error) {
        this.stats.totalErrors++;
        this.stats.totalHandlerDurationMs += performance.now() - start;

        const errMsg = error instanceof Error ? error.message : String(error);
        log.error('Event handler error', error as Error, { eventType: type, subId: sub.id });

        this.deadLetters.push({
          event: event as BusEvent,
          error: errMsg,
          handler: sub.id,
          timestamp: new Date().toISOString(),
        });

        if (this.deadLetters.length > this.maxDeadLetters) {
          this.deadLetters.splice(0, Math.floor(this.maxDeadLetters / 2));
        }
      }

      if (sub.once) toRemove.push(sub.id);
    }

    // Remove one-time handlers
    for (const id of toRemove) this.off(id);
  }

  /**
   * Emit synchronously (fire-and-forget).
   */
  fire<T = unknown>(type: string, data: T, source?: string): void {
    this.emit(type, data, source).catch((err) => {
      log.error('Fire-and-forget event error', err as Error, { type });
    });
  }

  // -----------------------------------------------------------------------
  // Pattern matching
  // -----------------------------------------------------------------------

  private matchPattern(pattern: string, eventType: string): boolean {
    if (pattern === '*') return true;

    const patternParts = pattern.split('.');
    const eventParts = eventType.split('.');

    for (let i = 0; i < patternParts.length; i++) {
      if (patternParts[i] === '*') continue;
      if (patternParts[i] === '**') return true; // match rest
      if (i >= eventParts.length) return false;
      if (patternParts[i] !== eventParts[i]) return false;
    }

    return patternParts.length === eventParts.length;
  }

  // -----------------------------------------------------------------------
  // History
  // -----------------------------------------------------------------------

  private recordHistory(event: BusEvent): void {
    this.history.push(event);
    if (this.history.length > this.maxHistorySize) {
      this.history.splice(0, Math.floor(this.maxHistorySize / 2));
    }
  }

  getHistory(options?: { type?: string; source?: string; limit?: number }): BusEvent[] {
    let result = [...this.history];
    if (options?.type) result = result.filter((e) => e.type === options.type);
    if (options?.source) result = result.filter((e) => e.source === options.source);
    return result.reverse().slice(0, options?.limit ?? 50);
  }

  /**
   * Replay historical events to a handler.
   */
  async replay(pattern: string, handler: EventHandler, options?: { since?: string; limit?: number }): Promise<number> {
    let events = this.history.filter((e) => this.matchPattern(pattern, e.type));
    if (options?.since) {
      const sinceTime = new Date(options.since).getTime();
      events = events.filter((e) => new Date(e.timestamp).getTime() >= sinceTime);
    }
    events = events.slice(-(options?.limit ?? 100));

    for (const event of events) {
      await handler(event);
    }

    return events.length;
  }

  // -----------------------------------------------------------------------
  // Dead letters
  // -----------------------------------------------------------------------

  getDeadLetters(limit = 20): typeof this.deadLetters {
    return this.deadLetters.slice(-limit);
  }

  // -----------------------------------------------------------------------
  // Stats
  // -----------------------------------------------------------------------

  getStats(): EventBusStats {
    const eventTypes = new Set<string>();
    for (const key of this.subscriptions.keys()) eventTypes.add(key);
    for (const event of this.history) eventTypes.add(event.type);

    return {
      totalEventsEmitted: this.stats.totalEventsEmitted,
      totalHandlersInvoked: this.stats.totalHandlersInvoked,
      totalErrors: this.stats.totalErrors,
      activeSubscriptions: [...this.subscriptions.values()].reduce((s, a) => s + a.length, 0) + this.wildcardSubs.length,
      eventTypes: [...eventTypes],
      avgHandlerDurationMs: this.stats.totalHandlersInvoked > 0
        ? Math.round(this.stats.totalHandlerDurationMs / this.stats.totalHandlersInvoked * 100) / 100 : 0,
    };
  }

  listSubscriptions(): Array<{ id: string; pattern: string; priority: number; once: boolean }> {
    const result: Array<{ id: string; pattern: string; priority: number; once: boolean }> = [];
    for (const subs of this.subscriptions.values()) {
      for (const sub of subs) result.push({ id: sub.id, pattern: sub.pattern, priority: sub.priority, once: sub.once });
    }
    for (const sub of this.wildcardSubs) result.push({ id: sub.id, pattern: sub.pattern, priority: sub.priority, once: sub.once });
    return result;
  }
}

let _bus: EventBus | null = null;
export function getEventBus(): EventBus { if (!_bus) _bus = new EventBus(); return _bus; }
export function resetEventBus(): void { _bus = null; }
