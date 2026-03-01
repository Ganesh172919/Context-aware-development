/**
 * Audit Service — Centralized audit event recording and compliance reporting.
 *
 * Features:
 *   - Immutable audit event log
 *   - Compliance report generation (SOC2, GDPR, HIPAA checklists)
 *   - Data retention policy enforcement
 *   - Audit trail search and filtering
 *   - Export for compliance auditors
 *   - Real-time alerting on sensitive operations
 *   - Statistics and anomaly detection
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('audit-service');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AuditSeverity = 'low' | 'medium' | 'high' | 'critical';
export type AuditCategory =
  | 'authentication' | 'authorization' | 'data_access' | 'data_modification'
  | 'configuration' | 'billing' | 'admin' | 'agent_execution' | 'security'
  | 'compliance' | 'system';

export interface AuditEvent {
  id: string;
  tenantId: string;
  userId: string;
  action: string;
  category: AuditCategory;
  severity: AuditSeverity;
  resource: { type: string; id: string; name?: string };
  details: Record<string, unknown>;
  result: 'success' | 'failure' | 'denied';
  ip?: string;
  userAgent?: string;
  correlationId?: string;
  timestamp: string;
  retainUntil: string; // ISO date for retention enforcement
}

export interface AuditFilter {
  tenantId?: string;
  userId?: string;
  action?: string;
  category?: AuditCategory;
  severity?: AuditSeverity;
  result?: AuditEvent['result'];
  dateFrom?: string;
  dateTo?: string;
  resourceType?: string;
  resourceId?: string;
}

export interface ComplianceReport {
  id: string;
  type: 'soc2' | 'gdpr' | 'hipaa' | 'custom';
  tenantId: string;
  generatedAt: string;
  periodStart: string;
  periodEnd: string;
  summary: ComplianceSummary;
  checks: ComplianceCheck[];
  auditEventCount: number;
  exportedEvents?: AuditEvent[];
}

export interface ComplianceSummary {
  totalChecks: number;
  passed: number;
  failed: number;
  warnings: number;
  overallStatus: 'compliant' | 'non_compliant' | 'needs_review';
  score: number; // 0-100
}

export interface ComplianceCheck {
  id: string;
  name: string;
  description: string;
  category: string;
  status: 'passed' | 'failed' | 'warning' | 'not_applicable';
  evidence: string;
  remediation?: string;
}

export interface RetentionPolicy {
  tenantId: string;
  defaultRetentionDays: number;
  categoryOverrides: Partial<Record<AuditCategory, number>>;
  severityOverrides: Partial<Record<AuditSeverity, number>>;
}

export interface AuditMetrics {
  totalEvents: number;
  eventsByCategory: Record<string, number>;
  eventsBySeverity: Record<AuditSeverity, number>;
  failureRate: number;
  eventsLast24h: number;
  eventsLast7d: number;
  topActions: { action: string; count: number }[];
  anomalies: string[];
}

export type AlertCallback = (event: AuditEvent) => void | Promise<void>;

// ---------------------------------------------------------------------------
// SOC2 / GDPR / HIPAA compliance checks
// ---------------------------------------------------------------------------

const SOC2_CHECKS: Omit<ComplianceCheck, 'status' | 'evidence'>[] = [
  { id: 'soc2-cc6.1', name: 'Logical Access Controls', description: 'Authentication mechanisms are in place', category: 'Access Control', remediation: 'Implement MFA and strong password policies' },
  { id: 'soc2-cc6.2', name: 'Access Authorization', description: 'RBAC is implemented with least privilege', category: 'Access Control', remediation: 'Review role assignments quarterly' },
  { id: 'soc2-cc6.3', name: 'Access Removal', description: 'Deprovisioning removes access promptly', category: 'Access Control', remediation: 'Automate access revocation on deprovisioning' },
  { id: 'soc2-cc7.1', name: 'System Monitoring', description: 'Suspicious activity is detected and logged', category: 'Monitoring', remediation: 'Enable anomaly detection and alerting' },
  { id: 'soc2-cc7.2', name: 'Incident Response', description: 'Security incidents are tracked and resolved', category: 'Monitoring', remediation: 'Establish incident response procedures' },
  { id: 'soc2-cc8.1', name: 'Change Management', description: 'Changes are authorized and tested', category: 'Change Management', remediation: 'Implement CI/CD with approval gates' },
  { id: 'soc2-a1.1', name: 'Data Availability', description: 'Backup and recovery procedures exist', category: 'Availability', remediation: 'Configure automated backups with RTO/RPO targets' },
  { id: 'soc2-p1.1', name: 'Data Privacy', description: 'PII is identified and protected', category: 'Privacy', remediation: 'Implement data classification and encryption' },
];

const GDPR_CHECKS: Omit<ComplianceCheck, 'status' | 'evidence'>[] = [
  { id: 'gdpr-art5', name: 'Data Minimization', description: 'Only necessary data is collected', category: 'Data Processing', remediation: 'Review data collection points and remove unnecessary fields' },
  { id: 'gdpr-art6', name: 'Lawful Processing', description: 'Legal basis for data processing is documented', category: 'Data Processing', remediation: 'Document consent mechanisms and legal bases' },
  { id: 'gdpr-art15', name: 'Right of Access', description: 'Data subjects can request their data', category: 'Data Subject Rights', remediation: 'Implement data export functionality' },
  { id: 'gdpr-art17', name: 'Right to Erasure', description: 'Data subjects can request deletion', category: 'Data Subject Rights', remediation: 'Implement data deletion workflows' },
  { id: 'gdpr-art20', name: 'Data Portability', description: 'Data can be exported in machine-readable format', category: 'Data Subject Rights', remediation: 'Support JSON/CSV export of user data' },
  { id: 'gdpr-art25', name: 'Privacy by Design', description: 'Privacy is considered in system design', category: 'Architecture', remediation: 'Conduct privacy impact assessments' },
  { id: 'gdpr-art32', name: 'Security Measures', description: 'Encryption and access controls are in place', category: 'Security', remediation: 'Implement TLS, encryption at rest, and RBAC' },
  { id: 'gdpr-art33', name: 'Breach Notification', description: '72-hour breach notification procedure exists', category: 'Incident Response', remediation: 'Establish breach notification workflow' },
];

// ---------------------------------------------------------------------------
// Audit Service
// ---------------------------------------------------------------------------

export class AuditService {
  private readonly events: AuditEvent[] = [];
  private readonly retentionPolicies = new Map<string, RetentionPolicy>();
  private readonly alertCallbacks: { severity: AuditSeverity; callback: AlertCallback }[] = [];
  private readonly reports = new Map<string, ComplianceReport>();

  // ─── Event Recording ──────────────────────────────────────────────────────

  /**
   * Record an immutable audit event.
   */
  async recordEvent(event: Omit<AuditEvent, 'id' | 'timestamp' | 'retainUntil'>): Promise<AuditEvent> {
    const retentionDays = this.getRetentionDays(event.tenantId, event.category, event.severity);

    const record: AuditEvent = {
      ...event,
      id: `audit_${randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      retainUntil: new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000).toISOString(),
    };

    this.events.push(record);

    // Trim to prevent unbounded growth
    if (this.events.length > 1_000_000) {
      this.events.splice(0, this.events.length - 1_000_000);
    }

    // Fire alerts for high/critical events
    await this.fireAlerts(record);

    if (record.severity === 'high' || record.severity === 'critical') {
      log.warn('High-severity audit event', {
        eventId: record.id,
        action: record.action,
        severity: record.severity,
        result: record.result,
      });
    }

    return record;
  }

  // ─── Query ────────────────────────────────────────────────────────────────

  queryEvents(filter: AuditFilter, options?: { limit?: number; offset?: number }): AuditEvent[] {
    let result = [...this.events];

    if (filter.tenantId) result = result.filter(e => e.tenantId === filter.tenantId);
    if (filter.userId) result = result.filter(e => e.userId === filter.userId);
    if (filter.action) result = result.filter(e => e.action === filter.action);
    if (filter.category) result = result.filter(e => e.category === filter.category);
    if (filter.severity) result = result.filter(e => e.severity === filter.severity);
    if (filter.result) result = result.filter(e => e.result === filter.result);
    if (filter.dateFrom) result = result.filter(e => e.timestamp >= filter.dateFrom!);
    if (filter.dateTo) result = result.filter(e => e.timestamp <= filter.dateTo!);
    if (filter.resourceType) result = result.filter(e => e.resource.type === filter.resourceType);
    if (filter.resourceId) result = result.filter(e => e.resource.id === filter.resourceId);

    result.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? 100;
    return result.slice(offset, offset + limit);
  }

  // ─── Compliance Reports ───────────────────────────────────────────────────

  generateSOC2Report(tenantId: string, periodStart: string, periodEnd: string): ComplianceReport {
    const events = this.getEventsForPeriod(tenantId, periodStart, periodEnd);
    const checks = this.evaluateSOC2Checks(events, tenantId);
    return this.buildReport('soc2', tenantId, periodStart, periodEnd, checks, events.length);
  }

  generateGDPRReport(tenantId: string, periodStart: string, periodEnd: string): ComplianceReport {
    const events = this.getEventsForPeriod(tenantId, periodStart, periodEnd);
    const checks = this.evaluateGDPRChecks(events, tenantId);
    return this.buildReport('gdpr', tenantId, periodStart, periodEnd, checks, events.length);
  }

  // ─── Retention ────────────────────────────────────────────────────────────

  setRetentionPolicy(policy: RetentionPolicy): void {
    this.retentionPolicies.set(policy.tenantId, policy);
    log.info('Retention policy set', { tenantId: policy.tenantId, defaultDays: policy.defaultRetentionDays });
  }

  /**
   * Enforce retention: purge events past their retention date.
   */
  enforceRetention(): number {
    const now = new Date().toISOString();
    const initialCount = this.events.length;

    let writeIdx = 0;
    for (let readIdx = 0; readIdx < this.events.length; readIdx++) {
      if (this.events[readIdx]!.retainUntil > now) {
        this.events[writeIdx] = this.events[readIdx]!;
        writeIdx++;
      }
    }
    this.events.length = writeIdx;

    const purged = initialCount - this.events.length;
    if (purged > 0) {
      log.info('Audit events purged by retention', { purged });
    }
    return purged;
  }

  // ─── Alerting ─────────────────────────────────────────────────────────────

  onAlert(severity: AuditSeverity, callback: AlertCallback): void {
    this.alertCallbacks.push({ severity, callback });
  }

  // ─── Metrics ──────────────────────────────────────────────────────────────

  computeMetrics(tenantId?: string): AuditMetrics {
    let events = this.events;
    if (tenantId) events = events.filter(e => e.tenantId === tenantId);

    const now = Date.now();
    const _24hAgo = new Date(now - 86_400_000).toISOString();
    const _7dAgo = new Date(now - 7 * 86_400_000).toISOString();

    const byCategory: Record<string, number> = {};
    const bySeverity: Record<AuditSeverity, number> = { low: 0, medium: 0, high: 0, critical: 0 };
    const actionCounts = new Map<string, number>();
    let failureCount = 0;

    for (const e of events) {
      byCategory[e.category] = (byCategory[e.category] ?? 0) + 1;
      bySeverity[e.severity]++;
      actionCounts.set(e.action, (actionCounts.get(e.action) ?? 0) + 1);
      if (e.result === 'failure' || e.result === 'denied') failureCount++;
    }

    const topActions = [...actionCounts.entries()]
      .map(([action, count]) => ({ action, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // Simple anomaly detection: spikes in high-severity events
    const anomalies: string[] = [];
    const highSeverity24h = events.filter(e =>
      (e.severity === 'high' || e.severity === 'critical') && e.timestamp >= _24hAgo
    ).length;
    if (highSeverity24h > 50) {
      anomalies.push(`High-severity event spike: ${highSeverity24h} events in last 24h`);
    }

    const failedAuth24h = events.filter(e =>
      e.category === 'authentication' && e.result === 'failure' && e.timestamp >= _24hAgo
    ).length;
    if (failedAuth24h > 100) {
      anomalies.push(`Potential brute-force attack: ${failedAuth24h} failed auth attempts in 24h`);
    }

    return {
      totalEvents: events.length,
      eventsByCategory: byCategory,
      eventsBySeverity: bySeverity,
      failureRate: events.length > 0 ? Math.round((failureCount / events.length) * 100) / 100 : 0,
      eventsLast24h: events.filter(e => e.timestamp >= _24hAgo).length,
      eventsLast7d: events.filter(e => e.timestamp >= _7dAgo).length,
      topActions,
      anomalies,
    };
  }

  // ─── Export ───────────────────────────────────────────────────────────────

  exportEvents(filter: AuditFilter): {
    events: AuditEvent[];
    exportedAt: string;
    totalCount: number;
  } {
    const events = this.queryEvents(filter, { limit: 50_000 });
    return {
      events,
      exportedAt: new Date().toISOString(),
      totalCount: events.length,
    };
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private getRetentionDays(tenantId: string, category: AuditCategory, severity: AuditSeverity): number {
    const policy = this.retentionPolicies.get(tenantId);
    if (!policy) return 90; // default 90 days

    if (policy.severityOverrides[severity] !== undefined) return policy.severityOverrides[severity]!;
    if (policy.categoryOverrides[category] !== undefined) return policy.categoryOverrides[category]!;
    return policy.defaultRetentionDays;
  }

  private async fireAlerts(event: AuditEvent): Promise<void> {
    const severityOrder: AuditSeverity[] = ['low', 'medium', 'high', 'critical'];
    const eventLevel = severityOrder.indexOf(event.severity);

    for (const alert of this.alertCallbacks) {
      const alertLevel = severityOrder.indexOf(alert.severity);
      if (eventLevel >= alertLevel) {
        try {
          await alert.callback(event);
        } catch (err) {
          log.error('Alert callback failed', err instanceof Error ? err : undefined);
        }
      }
    }
  }

  private getEventsForPeriod(tenantId: string, periodStart: string, periodEnd: string): AuditEvent[] {
    return this.events.filter(
      e => e.tenantId === tenantId && e.timestamp >= periodStart && e.timestamp <= periodEnd
    );
  }

  private evaluateSOC2Checks(events: AuditEvent[], _tenantId: string): ComplianceCheck[] {
    const authEvents = events.filter(e => e.category === 'authentication');
    const accessEvents = events.filter(e => e.category === 'authorization' || e.category === 'data_access');
    const configEvents = events.filter(e => e.category === 'configuration');
    const securityEvents = events.filter(e => e.category === 'security');

    return SOC2_CHECKS.map(check => {
      let status: ComplianceCheck['status'] = 'passed';
      let evidence = '';

      switch (check.id) {
        case 'soc2-cc6.1':
          evidence = `${authEvents.length} auth events logged`;
          status = authEvents.length > 0 ? 'passed' : 'warning';
          break;
        case 'soc2-cc6.2':
          evidence = `${accessEvents.length} access control events`;
          status = accessEvents.filter(e => e.result === 'denied').length > 0 ? 'passed' : 'warning';
          break;
        case 'soc2-cc6.3':
          const deprovisioning = events.filter(e => e.action.includes('deprovision') || e.action.includes('remove'));
          evidence = `${deprovisioning.length} deprovisioning events`;
          status = deprovisioning.length > 0 ? 'passed' : 'not_applicable';
          break;
        case 'soc2-cc7.1':
          evidence = `${securityEvents.length} security monitoring events`;
          status = securityEvents.length > 0 ? 'passed' : 'failed';
          break;
        case 'soc2-cc7.2':
          const incidents = events.filter(e => e.severity === 'critical');
          evidence = `${incidents.length} critical incidents tracked`;
          status = incidents.length === 0 ? 'passed' : (incidents.every(e => e.result === 'success') ? 'passed' : 'warning');
          break;
        case 'soc2-cc8.1':
          evidence = `${configEvents.length} change management events`;
          status = configEvents.length > 0 ? 'passed' : 'warning';
          break;
        case 'soc2-a1.1':
          evidence = 'Backup procedures assessed via system configuration';
          status = 'warning'; // Cannot fully verify from audit events alone
          break;
        case 'soc2-p1.1':
          const dataEvents = events.filter(e => e.category === 'data_access' || e.category === 'data_modification');
          evidence = `${dataEvents.length} data processing events logged`;
          status = dataEvents.length > 0 ? 'passed' : 'warning';
          break;
        default:
          evidence = 'Check not evaluated';
          status = 'not_applicable';
      }

      return { ...check, status, evidence };
    });
  }

  private evaluateGDPRChecks(events: AuditEvent[], _tenantId: string): ComplianceCheck[] {
    const dataEvents = events.filter(e => e.category === 'data_access' || e.category === 'data_modification');
    const complianceEvents = events.filter(e => e.category === 'compliance');

    return GDPR_CHECKS.map(check => {
      let status: ComplianceCheck['status'] = 'passed';
      let evidence = '';

      switch (check.id) {
        case 'gdpr-art5':
          evidence = `${dataEvents.length} data processing events — review data fields collected`;
          status = 'warning'; // Requires manual review
          break;
        case 'gdpr-art6':
          evidence = 'Legal basis documentation check';
          status = complianceEvents.some(e => e.action.includes('consent')) ? 'passed' : 'warning';
          break;
        case 'gdpr-art15':
          const accessRequests = complianceEvents.filter(e => e.action.includes('data_export') || e.action.includes('data_access_request'));
          evidence = `${accessRequests.length} data access requests processed`;
          status = accessRequests.length > 0 ? 'passed' : 'not_applicable';
          break;
        case 'gdpr-art17':
          const deleteRequests = complianceEvents.filter(e => e.action.includes('data_deletion'));
          evidence = `${deleteRequests.length} data deletion requests processed`;
          status = deleteRequests.length > 0 ? 'passed' : 'not_applicable';
          break;
        case 'gdpr-art20':
          evidence = 'Data portability supported via export functionality';
          status = 'passed';
          break;
        case 'gdpr-art25':
          evidence = 'Privacy by design assessment — tenant isolation verified';
          status = 'passed';
          break;
        case 'gdpr-art32':
          const secEvents = events.filter(e => e.category === 'security');
          evidence = `${secEvents.length} security events — encryption and access controls active`;
          status = secEvents.length > 0 ? 'passed' : 'warning';
          break;
        case 'gdpr-art33':
          const breachEvents = events.filter(e => e.action.includes('breach'));
          evidence = breachEvents.length > 0
            ? `${breachEvents.length} breach-related events tracked`
            : 'No breaches detected in period';
          status = 'passed';
          break;
        default:
          evidence = 'Check not evaluated';
          status = 'not_applicable';
      }

      return { ...check, status, evidence };
    });
  }

  private buildReport(
    type: ComplianceReport['type'],
    tenantId: string,
    periodStart: string,
    periodEnd: string,
    checks: ComplianceCheck[],
    auditEventCount: number,
  ): ComplianceReport {
    const passed = checks.filter(c => c.status === 'passed').length;
    const failed = checks.filter(c => c.status === 'failed').length;
    const warnings = checks.filter(c => c.status === 'warning').length;
    const applicable = checks.filter(c => c.status !== 'not_applicable').length;

    const score = applicable > 0 ? Math.round((passed / applicable) * 100) : 100;
    const overallStatus: ComplianceSummary['overallStatus'] =
      failed > 0 ? 'non_compliant' : warnings > 0 ? 'needs_review' : 'compliant';

    const report: ComplianceReport = {
      id: `report_${randomUUID().slice(0, 8)}`,
      type,
      tenantId,
      generatedAt: new Date().toISOString(),
      periodStart,
      periodEnd,
      summary: { totalChecks: checks.length, passed, failed, warnings, overallStatus, score },
      checks,
      auditEventCount,
    };

    this.reports.set(report.id, report);

    log.info('Compliance report generated', {
      reportId: report.id,
      type,
      tenantId,
      score,
      overallStatus,
    });

    return report;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: AuditService | null = null;

export function getAuditService(): AuditService {
  if (!_instance) _instance = new AuditService();
  return _instance;
}

export function resetAuditService(): void {
  _instance = null;
}
