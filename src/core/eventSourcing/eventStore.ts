/**
 * Event Sourcing Engine — Append-only event store with projections, snapshots, and replay.
 *
 * Provides enterprise-grade event sourcing for the entire platform:
 *   - Append-only event log with causal ordering
 *   - Aggregate root reconstruction from events
 *   - Snapshots for performance optimization
 *   - Event projections for read-model materialization
 *   - Global event bus integration
 *   - Multi-tenant event isolation
 *   - Event versioning and schema evolution
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DomainEvent<T = unknown> {
  readonly eventId: string;
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly eventType: string;
  readonly version: number;
  readonly timestamp: string;
  readonly tenantId: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly payload: T;
  readonly metadata: EventMetadata;
}

export interface EventMetadata {
  readonly userId?: string;
  readonly source: string;
  readonly schemaVersion: number;
  readonly tags?: string[];
  readonly ttlMs?: number;
}

export interface EventStream {
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly events: DomainEvent[];
  readonly version: number;
  readonly snapshotVersion?: number;
}

export interface Snapshot<T = unknown> {
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly version: number;
  readonly state: T;
  readonly timestamp: string;
  readonly tenantId: string;
}

export interface Projection {
  readonly name: string;
  readonly lastProcessedVersion: number;
  readonly status: 'running' | 'paused' | 'rebuilding' | 'error';
  handle(event: DomainEvent): Promise<void> | void;
  reset(): Promise<void> | void;
}

export interface EventQuery {
  aggregateId?: string;
  aggregateType?: string;
  eventType?: string | string[];
  tenantId?: string;
  fromVersion?: number;
  toVersion?: number;
  fromTimestamp?: string;
  toTimestamp?: string;
  correlationId?: string;
  limit?: number;
  offset?: number;
}

export interface EventStoreStats {
  totalEvents: number;
  totalAggregates: number;
  totalSnapshots: number;
  totalProjections: number;
  eventsPerSecond: number;
  averageStreamLength: number;
  oldestEvent?: string;
  newestEvent?: string;
}

type EventHandler = (event: DomainEvent) => Promise<void> | void;

// ---------------------------------------------------------------------------
// Event Store Implementation
// ---------------------------------------------------------------------------

export class EventStore {
  private readonly events: Map<string, DomainEvent[]> = new Map();
  private readonly snapshots: Map<string, Snapshot> = new Map();
  private readonly projections: Map<string, Projection> = new Map();
  private readonly handlers: Map<string, Set<EventHandler>> = new Map();
  private readonly globalHandlers: Set<EventHandler> = new Set();
  private globalVersion = 0;
  private totalAppended = 0;
  private appendTimestamps: number[] = [];

  /**
   * Append one or more events to the stream for a given aggregate.
   * Enforces optimistic concurrency via expectedVersion.
   */
  async append(
    aggregateId: string,
    events: Omit<DomainEvent, 'eventId' | 'version' | 'timestamp'>[],
    expectedVersion?: number,
  ): Promise<DomainEvent[]> {
    const stream = this.events.get(aggregateId) ?? [];
    const currentVersion = stream.length > 0 ? stream[stream.length - 1]!.version : 0;

    if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
      throw new Error(
        `Concurrency conflict on aggregate ${aggregateId}: expected version ${expectedVersion}, got ${currentVersion}`,
      );
    }

    const committed: DomainEvent[] = [];
    let nextVersion = currentVersion;

    for (const evt of events) {
      nextVersion++;
      this.globalVersion++;
      const domainEvent: DomainEvent = {
        ...evt,
        eventId: this.generateId(),
        version: nextVersion,
        timestamp: new Date().toISOString(),
      };
      stream.push(domainEvent);
      committed.push(domainEvent);
    }

    this.events.set(aggregateId, stream);
    this.totalAppended += committed.length;
    this.appendTimestamps.push(Date.now());

    // Dispatch to handlers
    for (const evt of committed) {
      await this.dispatch(evt);
    }

    // Feed projections
    for (const projection of this.projections.values()) {
      if (projection.status === 'running') {
        for (const evt of committed) {
          try {
            await projection.handle(evt);
          } catch {
            // projection errors are isolated
          }
        }
      }
    }

    return committed;
  }

  /**
   * Read the full event stream for an aggregate.
   */
  getStream(aggregateId: string, fromVersion = 0): EventStream {
    const events = (this.events.get(aggregateId) ?? []).filter(
      (e) => e.version > fromVersion,
    );
    const version = events.length > 0 ? events[events.length - 1]!.version : fromVersion;
    const snapshot = this.snapshots.get(aggregateId);

    const stream: EventStream = {
      aggregateId,
      aggregateType: events[0]?.aggregateType ?? 'unknown',
      events,
      version,
      ...(snapshot?.version !== undefined ? { snapshotVersion: snapshot.version } : {}),
    };

    return stream;
  }

  /**
   * Query events across aggregates with filtering.
   */
  query(query: EventQuery): DomainEvent[] {
    let results: DomainEvent[] = [];

    if (query.aggregateId) {
      results = [...(this.events.get(query.aggregateId) ?? [])];
    } else {
      for (const stream of this.events.values()) {
        results.push(...stream);
      }
    }

    if (query.aggregateType) {
      results = results.filter((e) => e.aggregateType === query.aggregateType);
    }

    if (query.eventType) {
      const types = Array.isArray(query.eventType) ? query.eventType : [query.eventType];
      results = results.filter((e) => types.includes(e.eventType));
    }

    if (query.tenantId) {
      results = results.filter((e) => e.tenantId === query.tenantId);
    }

    if (query.fromVersion !== undefined) {
      results = results.filter((e) => e.version >= (query.fromVersion ?? 0));
    }

    if (query.toVersion !== undefined) {
      results = results.filter((e) => e.version <= (query.toVersion ?? Infinity));
    }

    if (query.fromTimestamp) {
      results = results.filter((e) => e.timestamp >= (query.fromTimestamp ?? ''));
    }

    if (query.toTimestamp) {
      results = results.filter((e) => e.timestamp <= (query.toTimestamp ?? ''));
    }

    if (query.correlationId) {
      results = results.filter((e) => e.correlationId === query.correlationId);
    }

    results.sort((a, b) => a.version - b.version);

    const offset = query.offset ?? 0;
    const limit = query.limit ?? 1000;
    return results.slice(offset, offset + limit);
  }

  /**
   * Save a snapshot for fast aggregate reconstruction.
   */
  saveSnapshot<T>(snapshot: Omit<Snapshot<T>, 'timestamp'>): void {
    const full: Snapshot<T> = {
      ...snapshot,
      timestamp: new Date().toISOString(),
    };
    this.snapshots.set(snapshot.aggregateId, full as Snapshot);
  }

  /**
   * Load the latest snapshot for an aggregate.
   */
  getSnapshot<T>(aggregateId: string): Snapshot<T> | undefined {
    return this.snapshots.get(aggregateId) as Snapshot<T> | undefined;
  }

  /**
   * Reconstruct aggregate state by replaying events from the last snapshot.
   */
  reconstruct<T>(
    aggregateId: string,
    reducer: (state: T, event: DomainEvent) => T,
    initialState: T,
  ): { state: T; version: number } {
    const snapshot = this.getSnapshot<T>(aggregateId);
    const fromVersion = snapshot?.version ?? 0;
    const state = snapshot?.state ?? initialState;

    const stream = this.getStream(aggregateId, fromVersion);
    let currentState = state;
    for (const event of stream.events) {
      currentState = reducer(currentState, event);
    }

    return { state: currentState, version: stream.version };
  }

  /**
   * Register a projection.
   */
  registerProjection(projection: Projection): void {
    this.projections.set(projection.name, projection);
  }

  /**
   * Rebuild a projection from scratch.
   */
  async rebuildProjection(name: string): Promise<void> {
    const projection = this.projections.get(name);
    if (!projection) throw new Error(`Projection ${name} not found`);

    await projection.reset();
    const allEvents: DomainEvent[] = [];
    for (const stream of this.events.values()) {
      allEvents.push(...stream);
    }
    allEvents.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    for (const event of allEvents) {
      await projection.handle(event);
    }
  }

  /**
   * Subscribe to specific event types.
   */
  on(eventType: string, handler: EventHandler): () => void {
    if (!this.handlers.has(eventType)) {
      this.handlers.set(eventType, new Set());
    }
    this.handlers.get(eventType)!.add(handler);
    return () => this.handlers.get(eventType)?.delete(handler);
  }

  /**
   * Subscribe to all events.
   */
  onAll(handler: EventHandler): () => void {
    this.globalHandlers.add(handler);
    return () => this.globalHandlers.delete(handler);
  }

  /**
   * Get event store statistics.
   */
  getStats(): EventStoreStats {
    const now = Date.now();
    const recentTimestamps = this.appendTimestamps.filter((t) => t > now - 60_000);
    const eventsPerSecond = recentTimestamps.length / 60;

    let totalEvents = 0;
    let totalStreamLength = 0;
    let oldestEvent: string | undefined;
    let newestEvent: string | undefined;

    for (const stream of this.events.values()) {
      totalEvents += stream.length;
      totalStreamLength += stream.length;
      for (const evt of stream) {
        if (!oldestEvent || evt.timestamp < oldestEvent) oldestEvent = evt.timestamp;
        if (!newestEvent || evt.timestamp > newestEvent) newestEvent = evt.timestamp;
      }
    }

    const stats: EventStoreStats = {
      totalEvents,
      totalAggregates: this.events.size,
      totalSnapshots: this.snapshots.size,
      totalProjections: this.projections.size,
      eventsPerSecond,
      averageStreamLength: this.events.size > 0 ? totalStreamLength / this.events.size : 0,
      ...(oldestEvent !== undefined ? { oldestEvent } : {}),
      ...(newestEvent !== undefined ? { newestEvent } : {}),
    };

    return stats;
  }

  /**
   * Compact old events by creating snapshots for aggregates exceeding threshold.
   */
  async compact(
    threshold: number,
    snapshotFactory: (aggregateId: string, events: DomainEvent[]) => Snapshot,
  ): Promise<number> {
    let compacted = 0;
    for (const [aggregateId, stream] of this.events) {
      const existingSnapshot = this.snapshots.get(aggregateId);
      const eventsAfterSnapshot = existingSnapshot
        ? stream.filter((e) => e.version > existingSnapshot.version)
        : stream;

      if (eventsAfterSnapshot.length >= threshold) {
        const snapshot = snapshotFactory(aggregateId, stream);
        this.saveSnapshot(snapshot);
        compacted++;
      }
    }
    return compacted;
  }

  /**
   * Purge events older than a given timestamp (for GDPR / data retention).
   */
  purge(beforeTimestamp: string, tenantId?: string): number {
    let purged = 0;
    for (const [aggregateId, stream] of this.events) {
      const before = stream.filter((e) => {
        if (e.timestamp >= beforeTimestamp) return true;
        if (tenantId && e.tenantId !== tenantId) return true;
        return false;
      });
      purged += stream.length - before.length;
      this.events.set(aggregateId, before);
    }
    return purged;
  }

  // -- Private helpers ------------------------------------------------------

  private async dispatch(event: DomainEvent): Promise<void> {
    const typeHandlers = this.handlers.get(event.eventType);
    if (typeHandlers) {
      for (const handler of typeHandlers) {
        try {
          await handler(event);
        } catch {
          // handler errors are isolated
        }
      }
    }
    for (const handler of this.globalHandlers) {
      try {
        await handler(event);
      } catch {
        // handler errors are isolated
      }
    }
  }

  private generateId(): string {
    const ts = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 10);
    return `evt_${ts}_${rand}`;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _eventStore: EventStore | null = null;

export function getEventStore(): EventStore {
  if (!_eventStore) _eventStore = new EventStore();
  return _eventStore;
}

export function resetEventStore(): void {
  _eventStore = null;
}
