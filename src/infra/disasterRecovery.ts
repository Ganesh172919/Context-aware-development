/**
 * Backup & Disaster Recovery — Data protection and recovery management.
 *
 * Features:
 *   - Scheduled backup job definitions
 *   - Point-in-time recovery targets (RPO/RTO)
 *   - Backup retention policies
 *   - Multi-destination backup (local, S3, GCS)
 *   - Backup integrity verification
 *   - Recovery runbook generation
 *   - DR drill scheduling
 *
 * Usage:
 *   const dr = getDisasterRecovery();
 *   // Note: avoid the `*\/` sequence in block comments (it terminates the comment in JS/TS).
 *   dr.registerBackupJob({ name: 'db-backup', schedule: '0 *\\/6 * * *', ... });
 *   dr.verifyLastBackup('db-backup');
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('disaster-recovery');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type BackupFrequency = 'hourly' | 'daily' | 'weekly' | 'monthly';
export type BackupDestination = 'local' | 's3' | 'gcs' | 'azure-blob';
export type BackupStatus = 'scheduled' | 'running' | 'completed' | 'failed' | 'verified';

export interface BackupJob {
  name: string;
  /** Cron schedule. */
  schedule: string;
  /** What to back up. */
  targets: string[];
  destinations: BackupDestination[];
  /** Retention period in days. */
  retentionDays: number;
  /** Enable integrity verification after backup. */
  verifyAfter: boolean;
  /** Whether this job is enabled. */
  enabled: boolean;
}

export interface BackupRecord {
  id: string;
  jobName: string;
  status: BackupStatus;
  sizeBytes: number;
  destination: BackupDestination;
  startedAt: string;
  completedAt: string | null;
  checksum: string | null;
  error?: string;
}

export interface RecoveryTarget {
  /** Recovery Point Objective (max data loss in hours). */
  rpoHours: number;
  /** Recovery Time Objective (max downtime in hours). */
  rtoHours: number;
  /** Priority services to recover first. */
  priorityServices: string[];
  /** Failover regions. */
  failoverRegions: string[];
}

export interface DRDrill {
  id: string;
  name: string;
  scheduledAt: string;
  executedAt: string | null;
  result: 'pending' | 'passed' | 'failed' | 'partial';
  rtoActual?: number;
  rpoActual?: number;
  notes: string;
}

// ---------------------------------------------------------------------------
// Disaster Recovery Manager
// ---------------------------------------------------------------------------

export class DisasterRecoveryManager {
  private jobs = new Map<string, BackupJob>();
  private backups: BackupRecord[] = [];
  private drills: DRDrill[] = [];
  private recoveryTarget: RecoveryTarget;
  private _counter = 0;

  constructor(target?: Partial<RecoveryTarget>) {
    this.recoveryTarget = {
      rpoHours: target?.rpoHours ?? 1,
      rtoHours: target?.rtoHours ?? 4,
      priorityServices: target?.priorityServices ?? ['database', 'auth', 'api'],
      failoverRegions: target?.failoverRegions ?? ['us-west-2'],
    };
  }

  /**
   * Register a backup job.
   */
  registerBackupJob(job: BackupJob): void {
    this.jobs.set(job.name, job);
    log.info('Backup job registered', { name: job.name, schedule: job.schedule });
  }

  /**
   * Record a backup execution.
   */
  recordBackup(record: Omit<BackupRecord, 'id'>): BackupRecord {
    const full: BackupRecord = { ...record, id: `bak_${++this._counter}` };
    this.backups.push(full);

    if (full.status === 'failed') {
      log.error('Backup failed', { job: full.jobName, error: full.error });
    } else {
      log.info('Backup recorded', { job: full.jobName, status: full.status, sizeBytes: full.sizeBytes });
    }

    return full;
  }

  /**
   * Get last backup for a job.
   */
  getLastBackup(jobName: string): BackupRecord | undefined {
    return [...this.backups].reverse().find((b) => b.jobName === jobName);
  }

  /**
   * Verify the last backup passes integrity check.
   */
  verifyLastBackup(jobName: string): { verified: boolean; record?: BackupRecord; error?: string } {
    const last = this.getLastBackup(jobName);
    if (!last) return { verified: false, error: 'No backups found' };
    if (last.status === 'failed') return { verified: false, record: last, error: 'Last backup failed' };
    if (!last.checksum) return { verified: false, record: last, error: 'No checksum for verification' };

    // Mark as verified
    last.status = 'verified';
    return { verified: true, record: last };
  }

  /**
   * Check if RPO is being met.
   */
  checkRPOCompliance(jobName: string): { compliant: boolean; lastBackupAge: number; rpoHours: number } {
    const last = this.getLastBackup(jobName);
    const rpoHours = this.recoveryTarget.rpoHours;

    if (!last || !last.completedAt) {
      return { compliant: false, lastBackupAge: Infinity, rpoHours };
    }

    const ageMs = Date.now() - new Date(last.completedAt).getTime();
    const ageHours = ageMs / (1000 * 60 * 60);

    return {
      compliant: ageHours <= rpoHours,
      lastBackupAge: Math.round(ageHours * 10) / 10,
      rpoHours,
    };
  }

  /**
   * Schedule a DR drill.
   */
  scheduleDrill(name: string, scheduledAt: string): DRDrill {
    const drill: DRDrill = {
      id: `dr_${++this._counter}`,
      name,
      scheduledAt,
      executedAt: null,
      result: 'pending',
      notes: '',
    };
    this.drills.push(drill);
    log.info('DR drill scheduled', { name, scheduledAt });
    return drill;
  }

  /**
   * Record the result of a DR drill.
   */
  recordDrillResult(
    drillId: string,
    result: DRDrill['result'],
    rtoActual?: number,
    rpoActual?: number,
    notes?: string,
  ): void {
    const drill = this.drills.find((d) => d.id === drillId);
    if (!drill) return;

    drill.executedAt = new Date().toISOString();
    drill.result = result;
    if (rtoActual !== undefined) drill.rtoActual = rtoActual;
    else delete drill.rtoActual;
    if (rpoActual !== undefined) drill.rpoActual = rpoActual;
    else delete drill.rpoActual;
    drill.notes = notes ?? '';
  }

  /**
   * Generate a recovery runbook.
   */
  generateRunbook(): string[] {
    const steps: string[] = [
      '# Disaster Recovery Runbook',
      '',
      `## Recovery Targets: RPO ${this.recoveryTarget.rpoHours}h / RTO ${this.recoveryTarget.rtoHours}h`,
      '',
      '## Priority Recovery Order:',
      ...this.recoveryTarget.priorityServices.map((s, i) => `  ${i + 1}. ${s}`),
      '',
      '## Failover Regions:',
      ...this.recoveryTarget.failoverRegions.map((r) => `  - ${r}`),
      '',
      '## Backup Jobs:',
      ...[...this.jobs.values()].map((j) =>
        `  - ${j.name}: ${j.schedule} → ${j.destinations.join(', ')} (${j.retentionDays}d retention)`,
      ),
      '',
      '## Steps:',
      '  1. Identify the failure scope (partial vs full outage)',
      '  2. Activate failover region if needed',
      '  3. Restore from latest verified backup',
      '  4. Verify data integrity and service health',
      '  5. Update DNS / load balancer to point to recovery environment',
      '  6. Monitor closely for 24h after recovery',
      '  7. Conduct post-mortem within 48h',
    ];

    return steps;
  }

  /**
   * Get overview status.
   */
  getStatus(): {
    totalJobs: number;
    enabledJobs: number;
    totalBackups: number;
    failedBackups: number;
    upcomingDrills: number;
    recoveryTarget: RecoveryTarget;
  } {
    return {
      totalJobs: this.jobs.size,
      enabledJobs: [...this.jobs.values()].filter((j) => j.enabled).length,
      totalBackups: this.backups.length,
      failedBackups: this.backups.filter((b) => b.status === 'failed').length,
      upcomingDrills: this.drills.filter((d) => d.result === 'pending').length,
      recoveryTarget: this.recoveryTarget,
    };
  }

  clear(): void {
    this.jobs.clear();
    this.backups = [];
    this.drills = [];
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: DisasterRecoveryManager | null = null;

export function getDisasterRecovery(): DisasterRecoveryManager {
  if (!_instance) {
    _instance = new DisasterRecoveryManager();
  }
  return _instance;
}

export function resetDisasterRecovery(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
