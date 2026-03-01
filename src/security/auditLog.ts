/**
 * Audit Log
 *
 * Append-only audit trail for security and compliance.
 *
 * Records:
 *  - Authentication events (login, logout, failed auth)
 *  - Authorization decisions (permission grants/denials)
 *  - Data access events (context read/write/delete)
 *  - Administrative actions (config changes, role changes)
 *  - Billing events (subscription changes, API key management)
 *  - Agent actions (runs, file modifications)
 *
 * Storage: JSON Lines file under `.cad/audit/`.
 * Rotation: New file per day.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('audit-log');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AuditEventCategory =
  | 'auth'
  | 'access'
  | 'admin'
  | 'billing'
  | 'agent'
  | 'plugin'
  | 'system';

export type AuditEventSeverity = 'info' | 'warning' | 'critical';

export interface AuditEvent {
  id: string;
  timestamp: string;
  category: AuditEventCategory;
  severity: AuditEventSeverity;
  action: string;
  actor: {
    userId?: string;
    apiKeyId?: string;
    ip?: string;
    userAgent?: string;
  };
  resource?: {
    type: string;
    id: string;
  };
  outcome: 'success' | 'failure' | 'denied';
  details?: Record<string, unknown>;
  correlationId?: string;
}

// ---------------------------------------------------------------------------
// Audit Logger
// ---------------------------------------------------------------------------

export class AuditLogger {
  private readonly baseDir: string;
  private buffer: AuditEvent[] = [];
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private readonly bufferSize: number;
  private readonly flushIntervalMs: number;
  private eventCounter = 0;

  constructor(
    projectRoot: string,
    options?: { bufferSize?: number; flushIntervalMs?: number },
  ) {
    this.baseDir = path.join(projectRoot, '.cad', 'audit');
    this.bufferSize = options?.bufferSize ?? 50;
    this.flushIntervalMs = options?.flushIntervalMs ?? 10_000;
  }

  /**
   * Start periodic flushing of buffered events.
   */
  start(): void {
    this.flushTimer = setInterval(() => {
      this.flush().catch((err) => {
        log.error('Audit flush failed', err instanceof Error ? err : undefined);
      });
    }, this.flushIntervalMs);
    if (this.flushTimer.unref) this.flushTimer.unref();
  }

  /**
   * Stop periodic flushing and flush any remaining events.
   */
  async stop(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flush();
  }

  /**
   * Record an audit event.
   */
  record(event: Omit<AuditEvent, 'id' | 'timestamp'>): AuditEvent {
    const full: AuditEvent = {
      ...event,
      id: `aud_${Date.now()}_${++this.eventCounter}`,
      timestamp: new Date().toISOString(),
    };

    this.buffer.push(full);

    // Log critical events immediately
    if (event.severity === 'critical') {
      log.warn('Critical audit event', {
        action: event.action,
        category: event.category,
        outcome: event.outcome,
        actor: event.actor,
      });
    }

    // Auto-flush if buffer is full
    if (this.buffer.length >= this.bufferSize) {
      this.flush().catch(() => {});
    }

    return full;
  }

  // -----------------------------------------------------------------------
  // Convenience methods
  // -----------------------------------------------------------------------

  /**
   * Record a successful authentication.
   */
  authSuccess(userId: string, method: string, ip?: string): AuditEvent {
    return this.record({
      category: 'auth',
      severity: 'info',
      action: 'auth.login',
      actor: { userId, ...(ip ? { ip } : {}) },
      outcome: 'success',
      details: { method },
    });
  }

  /**
   * Record a failed authentication attempt.
   */
  authFailure(identifier: string, reason: string, ip?: string): AuditEvent {
    return this.record({
      category: 'auth',
      severity: 'warning',
      action: 'auth.login_failed',
      actor: { ...(ip ? { ip } : {}) },
      outcome: 'failure',
      details: { identifier, reason },
    });
  }

  /**
   * Record an access denial.
   */
  accessDenied(
    userId: string,
    resource: { type: string; id: string },
    permission: string,
  ): AuditEvent {
    return this.record({
      category: 'access',
      severity: 'warning',
      action: 'access.denied',
      actor: { userId },
      resource,
      outcome: 'denied',
      details: { requiredPermission: permission },
    });
  }

  /**
   * Record a data access event.
   */
  dataAccess(
    userId: string,
    action: string,
    resource: { type: string; id: string },
    outcome: 'success' | 'failure' = 'success',
  ): AuditEvent {
    return this.record({
      category: 'access',
      severity: 'info',
      action,
      actor: { userId },
      resource,
      outcome,
    });
  }

  /**
   * Record an admin action.
   */
  adminAction(
    userId: string,
    action: string,
    details?: Record<string, unknown>,
  ): AuditEvent {
    return this.record({
      category: 'admin',
      severity: 'warning',
      action,
      actor: { userId },
      outcome: 'success',
      ...(details ? { details } : {}),
    });
  }

  /**
   * Record a billing event.
   */
  billingEvent(
    userId: string,
    action: string,
    details?: Record<string, unknown>,
  ): AuditEvent {
    return this.record({
      category: 'billing',
      severity: 'info',
      action,
      actor: { userId },
      outcome: 'success',
      ...(details ? { details } : {}),
    });
  }

  /**
   * Record an agent action.
   */
  agentAction(
    userId: string,
    action: string,
    runId: string,
    details?: Record<string, unknown>,
  ): AuditEvent {
    return this.record({
      category: 'agent',
      severity: 'info',
      action,
      actor: { userId },
      resource: { type: 'agent_run', id: runId },
      outcome: 'success',
      ...(details ? { details } : {}),
    });
  }

  // -----------------------------------------------------------------------
  // Flush and query
  // -----------------------------------------------------------------------

  /**
   * Flush buffered events to disk.
   */
  async flush(): Promise<number> {
    if (this.buffer.length === 0) return 0;

    const events = [...this.buffer];
    this.buffer = [];

    try {
      await fs.mkdir(this.baseDir, { recursive: true });

      const today = new Date().toISOString().slice(0, 10);
      const filePath = path.join(this.baseDir, `audit-${today}.jsonl`);

      const lines = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
      await fs.appendFile(filePath, lines, 'utf8');

      return events.length;
    } catch (err) {
      // Put events back in buffer on failure
      this.buffer.unshift(...events);
      log.error('Failed to flush audit events', err instanceof Error ? err : undefined);
      throw err;
    }
  }

  /**
   * Query audit events from disk.
   */
  async query(options: {
    date?: string;
    category?: AuditEventCategory;
    actor?: string;
    action?: string;
    limit?: number;
  }): Promise<AuditEvent[]> {
    const date = options.date ?? new Date().toISOString().slice(0, 10);
    const filePath = path.join(this.baseDir, `audit-${date}.jsonl`);

    try {
      const raw = await fs.readFile(filePath, 'utf8');
      let events: AuditEvent[] = raw
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as AuditEvent);

      if (options.category) {
        events = events.filter((e) => e.category === options.category);
      }
      if (options.actor) {
        events = events.filter(
          (e) => e.actor.userId === options.actor || e.actor.apiKeyId === options.actor,
        );
      }
      if (options.action) {
        events = events.filter((e) => e.action.includes(options.action!));
      }

      if (options.limit) {
        events = events.slice(-options.limit);
      }

      return events;
    } catch {
      return [];
    }
  }

  /**
   * Get buffer size (pending events).
   */
  get pendingEvents(): number {
    return this.buffer.length;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: AuditLogger | null = null;

export function getAuditLogger(projectRoot?: string): AuditLogger {
  if (!_instance) {
    _instance = new AuditLogger(projectRoot ?? process.cwd());
  }
  return _instance;
}

export function resetAuditLogger(): void {
  _instance = null;
}
