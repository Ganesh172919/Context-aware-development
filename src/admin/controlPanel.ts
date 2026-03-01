import { createLogger } from '../core/logging/logger.js';

const log = createLogger('admin-control-panel');

export interface ControlPanelSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  requestCount: number;
  errorCount: number;
  errorRate: number;
  lastRequestAt?: string;
  lastErrorAt?: string;
}

export interface AuditLogEvent {
  id: string;
  occurredAt: string;
  category: string;
  action: string;
  actor?: { userId?: string; ip?: string };
  resource?: { type: string; id?: string };
  outcome: 'success' | 'failure';
  details?: Record<string, unknown>;
}

export interface IncidentRecord {
  id: string;
  title: string;
  description?: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'investigating' | 'mitigated' | 'resolved';
  affectedServices: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  active: boolean;
}

export class AdminControlPanel {
  private readonly startedAt = new Date();
  private requestCount = 0;
  private errorCount = 0;
  private lastRequestAt: string | undefined;
  private lastErrorAt: string | undefined;
  private auditLog: AuditLogEvent[] = [];
  private incidents: IncidentRecord[] = [];
  private announcements: Announcement[] = [];

  recordRequest(): void {
    this.requestCount++;
    this.lastRequestAt = new Date().toISOString();
  }

  recordError(): void {
    this.errorCount++;
    this.lastErrorAt = new Date().toISOString();
  }

  recordAudit(event: Omit<AuditLogEvent, 'id' | 'occurredAt'> & { occurredAt?: string }): AuditLogEvent {
    const record: AuditLogEvent = {
      id: `audit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      occurredAt: event.occurredAt ?? new Date().toISOString(),
      category: event.category,
      action: event.action,
      outcome: event.outcome,
      ...(event.actor !== undefined && { actor: event.actor }),
      ...(event.resource !== undefined && { resource: event.resource }),
      ...(event.details !== undefined && { details: event.details }),
    };
    this.auditLog.push(record);
    if (this.auditLog.length > 50_000) this.auditLog = this.auditLog.slice(-40_000);
    return record;
  }

  getAuditLog(options?: { limit?: number }): AuditLogEvent[] {
    const limit = Math.max(1, Math.floor(options?.limit ?? 100));
    return this.auditLog.slice(-limit).reverse();
  }

  createIncident(input: Omit<IncidentRecord, 'id' | 'createdAt' | 'updatedAt'>): IncidentRecord {
    const now = new Date().toISOString();
    const incident: IncidentRecord = {
      id: `inc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      title: input.title,
      severity: input.severity,
      status: input.status,
      affectedServices: [...input.affectedServices],
      createdAt: now,
      updatedAt: now,
    };
    if (input.description !== undefined) incident.description = input.description;
    this.incidents.push(incident);
    return incident;
  }

  getIncidents(): IncidentRecord[] {
    return [...this.incidents].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createAnnouncement(input: Omit<Announcement, 'id' | 'createdAt'>): Announcement {
    const announcement: Announcement = {
      id: `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      title: input.title,
      message: input.message,
      createdAt: new Date().toISOString(),
      active: input.active,
    };
    this.announcements.push(announcement);
    return announcement;
  }

  getActiveAnnouncements(): Announcement[] {
    return this.announcements.filter((a) => a.active);
  }

  getSystemOverview(): {
    status: 'ok' | 'degraded';
    snapshot: ControlPanelSnapshot;
    incidentsOpen: number;
  } {
    const snapshot = this.snapshot();
    const incidentsOpen = this.incidents.filter((i) => i.status !== 'resolved').length;
    const status: 'ok' | 'degraded' =
      incidentsOpen > 0 || snapshot.errorRate > 0.05 ? 'degraded' : 'ok';
    return { status, snapshot, incidentsOpen };
  }

  snapshot(): ControlPanelSnapshot {
    const uptimeSeconds = Math.floor((Date.now() - this.startedAt.getTime()) / 1000);
    const base: ControlPanelSnapshot = {
      startedAt: this.startedAt.toISOString(),
      uptimeSeconds,
      requestCount: this.requestCount,
      errorCount: this.errorCount,
      errorRate: this.requestCount > 0 ? this.errorCount / this.requestCount : 0,
    };
    if (this.lastRequestAt !== undefined) base.lastRequestAt = this.lastRequestAt;
    if (this.lastErrorAt !== undefined) base.lastErrorAt = this.lastErrorAt;
    return base;
  }

  reset(): void {
    log.warn('Control panel reset');
    this.requestCount = 0;
    this.errorCount = 0;
    this.lastRequestAt = undefined;
    this.lastErrorAt = undefined;
    this.auditLog = [];
    this.incidents = [];
    this.announcements = [];
  }
}

let _panel: AdminControlPanel | null = null;
export function getAdminPanel(): AdminControlPanel {
  if (!_panel) _panel = new AdminControlPanel();
  return _panel;
}

export function resetAdminPanel(): void {
  _panel = null;
}
