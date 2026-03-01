/**
 * CQRS Command Bus — Command/Query Responsibility Segregation.
 *
 * Provides:
 *   - Typed command registration and dispatch
 *   - Middleware pipeline (logging, validation, auth, metrics)
 *   - Event sourcing integration
 *   - Saga orchestration support
 *   - Command replay and audit trail
 *   - Idempotency keys
 *   - Async command processing
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Command<T = unknown> {
  type: string;
  payload: T;
  metadata: CommandMetadata;
}

export interface CommandMetadata {
  commandId: string;
  correlationId: string;
  causationId?: string;
  userId?: string;
  tenantId?: string;
  timestamp: string;
  idempotencyKey?: string;
  version: number;
}

export interface CommandResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  commandId: string;
  executionTimeMs: number;
  events: DomainEvent[];
}

export interface DomainEvent<T = unknown> {
  eventId: string;
  eventType: string;
  aggregateId: string;
  aggregateType: string;
  payload: T;
  metadata: {
    commandId: string;
    correlationId: string;
    timestamp: string;
    version: number;
    userId?: string;
    tenantId?: string;
  };
}

export interface Query<T = unknown> {
  type: string;
  params: T;
  metadata: {
    queryId: string;
    correlationId: string;
    userId?: string;
    tenantId?: string;
    timestamp: string;
  };
}

export interface QueryResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  queryId: string;
  executionTimeMs: number;
  cached: boolean;
}

export type CommandHandler<TPayload = unknown, TResult = unknown> = (
  command: Command<TPayload>,
) => Promise<CommandResult<TResult>>;

export type QueryHandler<TParams = unknown, TResult = unknown> = (
  query: Query<TParams>,
) => Promise<QueryResult<TResult>>;

export type CommandMiddleware = (
  command: Command,
  next: () => Promise<CommandResult>,
) => Promise<CommandResult>;

export type QueryMiddleware = (
  query: Query,
  next: () => Promise<QueryResult>,
) => Promise<QueryResult>;

// ---------------------------------------------------------------------------
// Event Store
// ---------------------------------------------------------------------------

export class EventStore {
  private events: DomainEvent[] = [];
  private subscribers = new Map<string, Array<(event: DomainEvent) => void>>();
  private snapshots = new Map<string, { version: number; state: unknown }>();

  append(event: DomainEvent): void {
    this.events.push(event);
    this.notifySubscribers(event);
  }

  appendBatch(events: DomainEvent[]): void {
    for (const event of events) {
      this.events.push(event);
      this.notifySubscribers(event);
    }
  }

  getEventsByAggregate(aggregateId: string, afterVersion?: number): DomainEvent[] {
    return this.events.filter(
      (e) => e.aggregateId === aggregateId && (!afterVersion || e.metadata.version > afterVersion),
    );
  }

  getEventsByType(eventType: string, limit = 100): DomainEvent[] {
    return this.events.filter((e) => e.eventType === eventType).slice(-limit);
  }

  getEventsByCorrelation(correlationId: string): DomainEvent[] {
    return this.events.filter((e) => e.metadata.correlationId === correlationId);
  }

  subscribe(eventType: string, handler: (event: DomainEvent) => void): () => void {
    if (!this.subscribers.has(eventType)) {
      this.subscribers.set(eventType, []);
    }
    this.subscribers.get(eventType)!.push(handler);
    return () => {
      const handlers = this.subscribers.get(eventType);
      if (handlers) {
        const idx = handlers.indexOf(handler);
        if (idx >= 0) handlers.splice(idx, 1);
      }
    };
  }

  subscribeAll(handler: (event: DomainEvent) => void): () => void {
    return this.subscribe('*', handler);
  }

  saveSnapshot(aggregateId: string, version: number, state: unknown): void {
    this.snapshots.set(aggregateId, { version, state });
  }

  getSnapshot(aggregateId: string): { version: number; state: unknown } | undefined {
    return this.snapshots.get(aggregateId);
  }

  getEventCount(): number {
    return this.events.length;
  }

  private notifySubscribers(event: DomainEvent): void {
    const typeHandlers = this.subscribers.get(event.eventType) || [];
    const allHandlers = this.subscribers.get('*') || [];
    for (const handler of [...typeHandlers, ...allHandlers]) {
      try {
        handler(event);
      } catch {
        // Swallow subscriber errors to prevent breaking the event pipeline
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Command Bus
// ---------------------------------------------------------------------------

export class CommandBus {
  private readonly handlers = new Map<string, CommandHandler>();
  private readonly middlewares: CommandMiddleware[] = [];
  private readonly eventStore: EventStore;
  private readonly processedKeys = new Set<string>();
  private readonly auditLog: Array<{
    commandId: string;
    type: string;
    userId?: string;
    timestamp: string;
    success: boolean;
    durationMs: number;
  }> = [];
  private totalCommands = 0;
  private totalErrors = 0;

  constructor(eventStore?: EventStore) {
    this.eventStore = eventStore || new EventStore();
  }

  registerHandler<TPayload, TResult>(type: string, handler: CommandHandler<TPayload, TResult>): void {
    if (this.handlers.has(type)) {
      throw new Error(`Command handler already registered for type '${type}'`);
    }
    this.handlers.set(type, handler as CommandHandler);
  }

  unregisterHandler(type: string): void {
    this.handlers.delete(type);
  }

  use(middleware: CommandMiddleware): void {
    this.middlewares.push(middleware);
  }

  async dispatch<TPayload, TResult>(command: Command<TPayload>): Promise<CommandResult<TResult>> {
    const startTime = Date.now();
    this.totalCommands++;

    // Idempotency check
    if (command.metadata.idempotencyKey) {
      if (this.processedKeys.has(command.metadata.idempotencyKey)) {
        return {
          success: true,
          commandId: command.metadata.commandId,
          executionTimeMs: 0,
          events: [],
        };
      }
    }

    const handler = this.handlers.get(command.type);
    if (!handler) {
      this.totalErrors++;
      return {
        success: false,
        error: `No handler registered for command type '${command.type}'`,
        commandId: command.metadata.commandId,
        executionTimeMs: Date.now() - startTime,
        events: [],
      } as CommandResult<TResult>;
    }

    // Build middleware chain
    const chain = this.buildChain(handler, this.middlewares);

    try {
      const result = await chain(command as Command);

      // Store events
      if (result.events.length > 0) {
        this.eventStore.appendBatch(result.events);
      }

      // Mark idempotency key as processed
      if (command.metadata.idempotencyKey) {
        this.processedKeys.add(command.metadata.idempotencyKey);
      }

      // Audit
      this.auditLog.push({
        commandId: command.metadata.commandId,
        type: command.type,
        timestamp: new Date().toISOString(),
        success: result.success,
        durationMs: Date.now() - startTime,
        ...(command.metadata.userId !== undefined ? { userId: command.metadata.userId } : {}),
      });

      if (!result.success) this.totalErrors++;

      return { ...result, executionTimeMs: Date.now() - startTime } as CommandResult<TResult>;
    } catch (err) {
      this.totalErrors++;
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.auditLog.push({
        commandId: command.metadata.commandId,
        type: command.type,
        timestamp: new Date().toISOString(),
        success: false,
        durationMs: Date.now() - startTime,
        ...(command.metadata.userId !== undefined ? { userId: command.metadata.userId } : {}),
      });
      return {
        success: false,
        error: errorMsg,
        commandId: command.metadata.commandId,
        executionTimeMs: Date.now() - startTime,
        events: [],
      } as CommandResult<TResult>;
    }
  }

  private buildChain(handler: CommandHandler, middlewares: CommandMiddleware[]): (cmd: Command) => Promise<CommandResult> {
    let current = (cmd: Command) => handler(cmd);
    for (let i = middlewares.length - 1; i >= 0; i--) {
      const mw = middlewares[i]!;
      const next = current;
      current = (cmd: Command) => mw(cmd, () => next(cmd));
    }
    return current;
  }

  getEventStore(): EventStore {
    return this.eventStore;
  }

  getAuditLog(limit = 100): typeof this.auditLog {
    return this.auditLog.slice(-limit);
  }

  getMetrics(): {
    totalCommands: number;
    totalErrors: number;
    errorRate: number;
    registeredHandlers: number;
    processedIdempotencyKeys: number;
  } {
    return {
      totalCommands: this.totalCommands,
      totalErrors: this.totalErrors,
      errorRate: this.totalCommands > 0 ? this.totalErrors / this.totalCommands : 0,
      registeredHandlers: this.handlers.size,
      processedIdempotencyKeys: this.processedKeys.size,
    };
  }
}

// ---------------------------------------------------------------------------
// Query Bus
// ---------------------------------------------------------------------------

export class QueryBus {
  private readonly handlers = new Map<string, QueryHandler>();
  private readonly middlewares: QueryMiddleware[] = [];
  private readonly cache = new Map<string, { result: QueryResult; expiry: number }>();
  private totalQueries = 0;
  private cacheHits = 0;

  registerHandler<TParams, TResult>(type: string, handler: QueryHandler<TParams, TResult>): void {
    if (this.handlers.has(type)) {
      throw new Error(`Query handler already registered for type '${type}'`);
    }
    this.handlers.set(type, handler as QueryHandler);
  }

  unregisterHandler(type: string): void {
    this.handlers.delete(type);
  }

  use(middleware: QueryMiddleware): void {
    this.middlewares.push(middleware);
  }

  async execute<TParams, TResult>(query: Query<TParams>, cacheTtlMs?: number): Promise<QueryResult<TResult>> {
    this.totalQueries++;
    const startTime = Date.now();

    // Check cache
    if (cacheTtlMs) {
      const cacheKey = this.buildCacheKey(query);
      const cached = this.cache.get(cacheKey);
      if (cached && cached.expiry > Date.now()) {
        this.cacheHits++;
        return { ...cached.result, cached: true, queryId: query.metadata.queryId } as QueryResult<TResult>;
      }
    }

    const handler = this.handlers.get(query.type);
    if (!handler) {
      return {
        success: false,
        error: `No handler registered for query type '${query.type}'`,
        queryId: query.metadata.queryId,
        executionTimeMs: Date.now() - startTime,
        cached: false,
      } as QueryResult<TResult>;
    }

    // Build middleware chain
    let current = (q: Query) => handler(q);
    for (let i = this.middlewares.length - 1; i >= 0; i--) {
      const mw = this.middlewares[i]!;
      const next = current;
      current = (q: Query) => mw(q, () => next(q));
    }

    try {
      const result = await current(query as Query);

      // Cache result
      if (cacheTtlMs) {
        const cacheKey = this.buildCacheKey(query);
        this.cache.set(cacheKey, { result, expiry: Date.now() + cacheTtlMs });
      }

      return {
        ...result,
        executionTimeMs: Date.now() - startTime,
        cached: false,
        queryId: query.metadata.queryId,
      } as QueryResult<TResult>;
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        queryId: query.metadata.queryId,
        executionTimeMs: Date.now() - startTime,
        cached: false,
      } as QueryResult<TResult>;
    }
  }

  invalidateCache(queryType?: string): void {
    if (queryType) {
      for (const [key] of this.cache) {
        if (key.startsWith(queryType + ':')) this.cache.delete(key);
      }
    } else {
      this.cache.clear();
    }
  }

  getMetrics(): {
    totalQueries: number;
    cacheHits: number;
    cacheHitRate: number;
    registeredHandlers: number;
    cachedEntries: number;
  } {
    return {
      totalQueries: this.totalQueries,
      cacheHits: this.cacheHits,
      cacheHitRate: this.totalQueries > 0 ? this.cacheHits / this.totalQueries : 0,
      registeredHandlers: this.handlers.size,
      cachedEntries: this.cache.size,
    };
  }

  private buildCacheKey(query: Query): string {
    return `${query.type}:${JSON.stringify(query.params)}`;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _commandBus: CommandBus | null = null;
let _queryBus: QueryBus | null = null;
let _eventStore: EventStore | null = null;

export function getEventStore(): EventStore {
  if (!_eventStore) _eventStore = new EventStore();
  return _eventStore;
}

export function getCommandBus(): CommandBus {
  if (!_commandBus) _commandBus = new CommandBus(getEventStore());
  return _commandBus;
}

export function getQueryBus(): QueryBus {
  if (!_queryBus) _queryBus = new QueryBus();
  return _queryBus;
}

export function resetCQRS(): void {
  _commandBus = null;
  _queryBus = null;
  _eventStore = null;
}
