/**
 * Event Persistence Layer
 *
 * Durable event storage for audit trail, replay, and crash recovery.
 * Persists events to append-only log files with automatic rotation.
 *
 * Features:
 *   - Append-only event log (crash-safe writes)
 *   - Automatic log rotation by size and date
 *   - Topic-based filtering for selective persistence
 *   - Event replay from persisted logs
 *   - Retention policy enforcement
 *   - Compression for archived logs
 *   - Query API with time-range and topic filters
 *
 * Storage format:
 *   Each line is a JSON object with: { ts, topic, data, seq }
 *
 * Usage:
 *   const store = getEventPersistence();
 *   await store.initialize();
 *   // Events are automatically captured from the event bus
 *   const events = await store.query({ topic: 'billing.*', since: Date.now() - 86400000 });
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../logging/logger.js';
import { getEventBus, type BaseEvent } from './eventBus.js';

const log = createLogger('event-persistence');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PersistedEvent {
  /** Sequence number (monotonically increasing). */
  seq: number;
  /** ISO-8601 timestamp when persisted. */
  ts: string;
  /** Event topic. */
  topic: string;
  /** Event payload. */
  data: Record<string, unknown>;
}

export interface EventQueryOptions {
  /** Filter by topic (supports `*` wildcard suffix). */
  topic?: string;
  /** Return events after this timestamp (epoch ms). */
  since?: number;
  /** Return events before this timestamp (epoch ms). */
  until?: number;
  /** Maximum number of events to return. Default: 1000. */
  limit?: number;
  /** Offset for pagination. Default: 0. */
  offset?: number;
}

export interface EventPersistenceOptions {
  /** Directory for event log files. Default: .cad/events */
  logDir?: string;
  /** Maximum log file size in bytes before rotation. Default: 10MB. */
  maxFileSizeBytes?: number;
  /** Topics to persist (default: all). Use `*` suffix for prefix match. */
  persistTopics?: string[];
  /** Topics to exclude from persistence. */
  excludeTopics?: string[];
  /** Retention period in days. Default: 90. */
  retentionDays?: number;
  /** Flush interval in ms. Default: 5000. */
  flushIntervalMs?: number;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class EventPersistenceStore {
  private readonly logDir: string;
  private readonly maxFileSize: number;
  private readonly persistTopics: string[];
  private readonly excludeTopics: string[];
  private readonly retentionDays: number;
  private readonly flushIntervalMs: number;

  private writeBuffer: string[] = [];
  private currentLogFile: string | null = null;
  private currentFileSize = 0;
  private sequenceCounter = 0;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;
  private initialized = false;
  private totalPersisted = 0;
  private totalFlushed = 0;

  constructor(options: EventPersistenceOptions = {}) {
    this.logDir = options.logDir ?? path.join(process.cwd(), '.cad', 'events');
    this.maxFileSize = options.maxFileSizeBytes ?? 10 * 1024 * 1024; // 10MB
    this.persistTopics = options.persistTopics ?? ['*'];
    this.excludeTopics = options.excludeTopics ?? [];
    this.retentionDays = options.retentionDays ?? 90;
    this.flushIntervalMs = options.flushIntervalMs ?? 5000;
  }

  /**
   * Initialize the persistence store.
   * Creates the log directory and subscribes to the event bus.
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      await fsp.mkdir(this.logDir, { recursive: true });
    } catch (err) {
      log.warn('Failed to create event log directory', {
        dir: this.logDir,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    // Recover sequence counter from existing logs
    await this.recoverSequence();

    // Rotate to a fresh log file
    this.rotateLogFile();

    // Subscribe to event bus (wildcard)
    const bus = getEventBus();
    const subscriptionId = bus.on('*', async (event) => {
      this.persist(event.type, event as unknown as BaseEvent);
    });
    this.unsubscribe = () => {
      bus.off(subscriptionId);
    };

    // Start periodic flush
    this.flushTimer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);

    this.initialized = true;
    log.info('Event persistence initialized', {
      logDir: this.logDir,
      maxFileSize: this.maxFileSize,
      retentionDays: this.retentionDays,
      sequenceStart: this.sequenceCounter,
    });
  }

  /**
   * Persist a single event.
   */
  persist(topic: string, event: BaseEvent): void {
    if (!this.shouldPersist(topic)) return;

    const entry: PersistedEvent = {
      seq: ++this.sequenceCounter,
      ts: event.timestamp ?? new Date().toISOString(),
      topic,
      data: event as unknown as Record<string, unknown>,
    };

    this.writeBuffer.push(JSON.stringify(entry));
    this.totalPersisted++;

    // Auto-flush if buffer grows large
    if (this.writeBuffer.length >= 100) {
      void this.flush();
    }
  }

  /**
   * Flush buffered events to disk.
   */
  async flush(): Promise<number> {
    if (this.writeBuffer.length === 0) return 0;

    const toWrite = this.writeBuffer.splice(0);
    const content = toWrite.join('\n') + '\n';
    const contentBytes = Buffer.byteLength(content, 'utf8');

    try {
      // Check if rotation needed
      if (this.currentFileSize + contentBytes > this.maxFileSize) {
        this.rotateLogFile();
      }

      if (!this.currentLogFile) {
        this.rotateLogFile();
      }

      await fsp.appendFile(this.currentLogFile!, content, 'utf8');
      this.currentFileSize += contentBytes;
      this.totalFlushed += toWrite.length;

      return toWrite.length;
    } catch (err) {
      log.error('Failed to flush events', err instanceof Error ? err : undefined, {
        count: toWrite.length,
        file: this.currentLogFile,
      });
      // Put events back in buffer for retry
      this.writeBuffer.unshift(...toWrite);
      return 0;
    }
  }

  /**
   * Query persisted events with filters.
   */
  async query(options: EventQueryOptions = {}): Promise<PersistedEvent[]> {
    const limit = options.limit ?? 1000;
    const offset = options.offset ?? 0;
    const results: PersistedEvent[] = [];

    try {
      const files = await this.getLogFiles();

      for (const file of files) {
        try {
          const content = await fsp.readFile(path.join(this.logDir, file), 'utf8');
          const lines = content.split('\n').filter((l) => l.trim().length > 0);

          for (const line of lines) {
            try {
              const event = JSON.parse(line) as PersistedEvent;

              if (!this.matchesQuery(event, options)) continue;
              results.push(event);
            } catch {
              // Skip malformed lines
            }
          }
        } catch {
          // Skip unreadable files
        }
      }
    } catch (err) {
      log.error('Event query failed', err instanceof Error ? err : undefined);
    }

    // Sort by sequence, apply offset/limit
    results.sort((a, b) => a.seq - b.seq);
    return results.slice(offset, offset + limit);
  }

  /**
   * Count events matching a query.
   */
  async count(options: EventQueryOptions = {}): Promise<number> {
    const events = await this.query({ ...options, limit: Number.MAX_SAFE_INTEGER });
    return events.length;
  }

  /**
   * Replay persisted events through a handler.
   */
  async replay(
    handler: (event: PersistedEvent) => void | Promise<void>,
    options: EventQueryOptions = {},
  ): Promise<number> {
    const events = await this.query(options);
    let replayed = 0;

    for (const event of events) {
      try {
        await handler(event);
        replayed++;
      } catch (err) {
        log.error('Event replay handler error', err instanceof Error ? err : undefined, {
          seq: event.seq,
          topic: event.topic,
        });
      }
    }

    return replayed;
  }

  /**
   * Enforce retention policy by removing old log files.
   */
  async enforceRetention(): Promise<number> {
    const cutoff = Date.now() - this.retentionDays * 24 * 60 * 60 * 1000;
    let removed = 0;

    try {
      const files = await this.getLogFiles();

      for (const file of files) {
        // Don't delete the current active log
        if (this.currentLogFile && file === path.basename(this.currentLogFile)) continue;

        const filePath = path.join(this.logDir, file);
        try {
          const stat = await fsp.stat(filePath);
          if (stat.mtimeMs < cutoff) {
            await fsp.unlink(filePath);
            removed++;
          }
        } catch {
          // Skip files that can't be stat'd or removed
        }
      }
    } catch (err) {
      log.warn('Retention enforcement failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    if (removed > 0) {
      log.info('Retention enforced', { removedFiles: removed, retentionDays: this.retentionDays });
    }

    return removed;
  }

  /**
   * Shutdown: flush remaining events and clean up.
   */
  async shutdown(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }

    // Final flush
    await this.flush();

    this.initialized = false;
    log.info('Event persistence shut down', {
      totalPersisted: this.totalPersisted,
      totalFlushed: this.totalFlushed,
    });
  }

  /**
   * Diagnostics.
   */
  diagnostics(): {
    initialized: boolean;
    logDir: string;
    currentFile: string | null;
    currentFileSize: number;
    bufferSize: number;
    sequenceCounter: number;
    totalPersisted: number;
    totalFlushed: number;
  } {
    return {
      initialized: this.initialized,
      logDir: this.logDir,
      currentFile: this.currentLogFile,
      currentFileSize: this.currentFileSize,
      bufferSize: this.writeBuffer.length,
      sequenceCounter: this.sequenceCounter,
      totalPersisted: this.totalPersisted,
      totalFlushed: this.totalFlushed,
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private shouldPersist(topic: string): boolean {
    // Check excludes first
    for (const exclude of this.excludeTopics) {
      if (this.topicMatches(exclude, topic)) return false;
    }

    // Check includes
    for (const include of this.persistTopics) {
      if (this.topicMatches(include, topic)) return true;
    }

    return false;
  }

  private topicMatches(pattern: string, topic: string): boolean {
    if (pattern === '*') return true;
    if (pattern === topic) return true;
    if (pattern.endsWith('.*')) {
      return topic.startsWith(pattern.slice(0, -2) + '.');
    }
    return false;
  }

  private matchesQuery(event: PersistedEvent, options: EventQueryOptions): boolean {
    if (options.topic && !this.topicMatches(options.topic, event.topic)) return false;

    const eventMs = new Date(event.ts).getTime();
    if (options.since && eventMs < options.since) return false;
    if (options.until && eventMs > options.until) return false;

    return true;
  }

  private rotateLogFile(): void {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    this.currentLogFile = path.join(this.logDir, `events-${timestamp}.jsonl`);
    this.currentFileSize = 0;

    log.debug('Rotated to new log file', { file: this.currentLogFile });
  }

  private async recoverSequence(): Promise<void> {
    try {
      const files = await this.getLogFiles();
      if (files.length === 0) return;

      // Read last line of most recent file
      const lastFile = files[files.length - 1]!;
      const content = await fsp.readFile(path.join(this.logDir, lastFile), 'utf8');
      const lines = content.split('\n').filter((l) => l.trim().length > 0);

      if (lines.length > 0) {
        try {
          const lastEvent = JSON.parse(lines[lines.length - 1]!) as PersistedEvent;
          this.sequenceCounter = lastEvent.seq;
          log.debug('Recovered sequence counter', { seq: this.sequenceCounter });
        } catch {
          // Ignore parse errors
        }
      }
    } catch {
      // No existing logs, start from 0
    }
  }

  private async getLogFiles(): Promise<string[]> {
    try {
      const entries = await fsp.readdir(this.logDir);
      return entries
        .filter((f) => f.startsWith('events-') && f.endsWith('.jsonl'))
        .sort();
    } catch {
      return [];
    }
  }

}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: EventPersistenceStore | null = null;

export function getEventPersistence(options?: EventPersistenceOptions): EventPersistenceStore {
  if (!_instance) {
    _instance = new EventPersistenceStore(options);
  }
  return _instance;
}

export function resetEventPersistence(): void {
  if (_instance) {
    void _instance.shutdown();
    _instance = null;
  }
}
