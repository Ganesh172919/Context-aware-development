/**
 * Database Migration Engine — Schema versioning and migration management.
 *
 * Features:
 *   - Version-ordered migration execution
 *   - Up/down migration support
 *   - Migration checkpointing
 *   - Dry-run mode
 *   - Migration rollback
 *   - Schema snapshot generation
 *   - Multi-tenant migration support
 *   - Migration locking (prevent concurrent migrations)
 *   - Data migration alongside schema changes
 *   - Migration validation
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MigrationDirection = 'up' | 'down';
export type MigrationStatus = 'pending' | 'running' | 'completed' | 'failed' | 'rolled-back';

export interface Migration {
  version: string;
  name: string;
  description: string;
  timestamp: string;
  up: () => Promise<MigrationStepResult>;
  down: () => Promise<MigrationStepResult>;
  validate?: () => Promise<boolean>;
  dataMigration?: () => Promise<void>;
  tenantScoped: boolean;
  breakpoint: boolean; // Stop after this migration for review
}

export interface MigrationStepResult {
  success: boolean;
  statements: string[];
  rowsAffected: number;
  durationMs: number;
  warnings: string[];
  error?: string;
}

export interface MigrationRecord {
  version: string;
  name: string;
  direction: MigrationDirection;
  status: MigrationStatus;
  executedAt: string;
  durationMs: number;
  checksum: string;
  batch: number;
  error?: string;
}

export interface MigrationPlan {
  pending: Migration[];
  applied: MigrationRecord[];
  currentVersion: string;
  targetVersion: string;
  direction: MigrationDirection;
  estimatedDurationMs: number;
  breakpoints: string[];
  warnings: string[];
}

export interface SchemaSnapshot {
  version: string;
  tables: SchemaTable[];
  indexes: SchemaIndex[];
  constraints: SchemaConstraint[];
  generatedAt: string;
}

export interface SchemaTable {
  name: string;
  columns: Array<{
    name: string;
    type: string;
    nullable: boolean;
    defaultValue?: string;
    primaryKey: boolean;
  }>;
}

export interface SchemaIndex {
  name: string;
  table: string;
  columns: string[];
  unique: boolean;
}

export interface SchemaConstraint {
  name: string;
  table: string;
  type: 'primary-key' | 'foreign-key' | 'unique' | 'check';
  columns: string[];
  referenceTable?: string;
  referenceColumns?: string[];
}

export interface MigrationMetrics {
  totalMigrations: number;
  appliedMigrations: number;
  pendingMigrations: number;
  failedMigrations: number;
  avgDurationMs: number;
  lastMigrationAt?: string;
  currentVersion: string;
}

// ---------------------------------------------------------------------------
// Migration Lock
// ---------------------------------------------------------------------------

class MigrationLock {
  private locked = false;
  private lockOwner: string | null = null;
  private lockedAt: number | null = null;
  private readonly lockTimeoutMs = 300_000; // 5 min

  acquire(owner: string): boolean {
    if (this.locked) {
      // Check if lock has expired
      if (this.lockedAt && Date.now() - this.lockedAt > this.lockTimeoutMs) {
        this.release();
      } else {
        return false;
      }
    }
    this.locked = true;
    this.lockOwner = owner;
    this.lockedAt = Date.now();
    return true;
  }

  release(): void {
    this.locked = false;
    this.lockOwner = null;
    this.lockedAt = null;
  }

  isLocked(): boolean {
    if (this.locked && this.lockedAt && Date.now() - this.lockedAt > this.lockTimeoutMs) {
      this.release();
    }
    return this.locked;
  }

  getOwner(): string | null {
    return this.lockOwner;
  }
}

// ---------------------------------------------------------------------------
// Migration Engine
// ---------------------------------------------------------------------------

export class MigrationEngine {
  private readonly migrations = new Map<string, Migration>();
  private readonly history: MigrationRecord[] = [];
  private readonly lock = new MigrationLock();
  private currentBatch = 0;
  private snapshots: SchemaSnapshot[] = [];

  // ── Migration Registration ──

  register(migration: Migration): void {
    if (this.migrations.has(migration.version)) {
      throw new Error(`Migration version '${migration.version}' already registered`);
    }
    this.migrations.set(migration.version, migration);
  }

  registerBatch(migrations: Migration[]): void {
    for (const m of migrations) this.register(m);
  }

  // ── Migration Planning ──

  plan(targetVersion?: string): MigrationPlan {
    const applied = this.getAppliedVersions();
    const allVersions = this.getSortedVersions();
    const currentVersion = applied.length > 0 ? applied[applied.length - 1]! : '0.0.0';
    const target = targetVersion || allVersions[allVersions.length - 1] || currentVersion;

    const direction: MigrationDirection = target >= currentVersion ? 'up' : 'down';
    const pending: Migration[] = [];
    const breakpoints: string[] = [];
    const warnings: string[] = [];

    if (direction === 'up') {
      for (const version of allVersions) {
        if (!applied.includes(version) && version <= target) {
          const migration = this.migrations.get(version)!;
          pending.push(migration);
          if (migration.breakpoint) breakpoints.push(version);
        }
      }
    } else {
      // Downgrade: reverse order
      for (let i = allVersions.length - 1; i >= 0; i--) {
        const version = allVersions[i]!;
        if (applied.includes(version) && version > target) {
          pending.push(this.migrations.get(version)!);
        }
      }
    }

    if (pending.some((m) => m.tenantScoped)) {
      warnings.push('Some migrations are tenant-scoped and will run per-tenant');
    }

    const estimatedDurationMs = pending.length * 500; // Rough estimate

    return {
      pending,
      applied: this.history.filter((h) => h.status === 'completed'),
      currentVersion,
      targetVersion: target,
      direction,
      estimatedDurationMs,
      breakpoints,
      warnings,
    };
  }

  // ── Migration Execution ──

  async migrate(targetVersion?: string, options?: {
    dryRun?: boolean;
    stopAtBreakpoints?: boolean;
    tenantId?: string;
  }): Promise<{
    success: boolean;
    appliedMigrations: MigrationRecord[];
    errors: string[];
  }> {
    const lockId = `migration-${Date.now()}`;
    if (!this.lock.acquire(lockId)) {
      throw new Error(`Migration lock is held by '${this.lock.getOwner()}'`);
    }

    try {
      const executionPlan = this.plan(targetVersion);
      const appliedMigrations: MigrationRecord[] = [];
      const errors: string[] = [];

      this.currentBatch++;

      for (const migration of executionPlan.pending) {
        const record: MigrationRecord = {
          version: migration.version,
          name: migration.name,
          direction: executionPlan.direction,
          status: 'running',
          executedAt: new Date().toISOString(),
          durationMs: 0,
          checksum: this.computeChecksum(migration),
          batch: this.currentBatch,
        };

        if (options?.dryRun) {
          record.status = 'pending';
          record.durationMs = 0;
          appliedMigrations.push(record);
          continue;
        }

        const startTime = Date.now();

        try {
          // Validate if validator present
          if (migration.validate) {
            const valid = await migration.validate();
            if (!valid) {
              record.status = 'failed';
              record.error = 'Pre-migration validation failed';
              errors.push(`Validation failed for ${migration.version}: ${migration.name}`);
              this.history.push(record);
              appliedMigrations.push(record);
              break;
            }
          }

          // Execute migration
          const result = executionPlan.direction === 'up'
            ? await migration.up()
            : await migration.down();

          record.durationMs = Date.now() - startTime;

          if (result.success) {
            record.status = 'completed';

            // Run data migration if present
            if (migration.dataMigration && executionPlan.direction === 'up') {
              await migration.dataMigration();
            }
          } else {
            record.status = 'failed';
            if (result.error !== undefined) record.error = result.error;
            errors.push(`Migration ${migration.version} failed: ${result.error}`);
          }

          if (result.warnings.length > 0) {
            errors.push(...result.warnings.map((w) => `Warning: ${w}`));
          }
        } catch (err) {
          record.durationMs = Date.now() - startTime;
          record.status = 'failed';
          record.error = err instanceof Error ? err.message : String(err);
          errors.push(`Migration ${migration.version} error: ${record.error}`);
        }

        this.history.push(record);
        appliedMigrations.push(record);

        if (record.status === 'failed') break;

        if (options?.stopAtBreakpoints && migration.breakpoint) {
          break;
        }
      }

      const success = errors.length === 0;
      return { success, appliedMigrations, errors };
    } finally {
      this.lock.release();
    }
  }

  // ── Rollback ──

  async rollback(steps = 1): Promise<{
    success: boolean;
    rolledBack: MigrationRecord[];
    errors: string[];
  }> {
    const lockId = `rollback-${Date.now()}`;
    if (!this.lock.acquire(lockId)) {
      throw new Error('Migration lock is held');
    }

    try {
      const lastBatch = this.getLastBatch();
      const toRollback = this.history
        .filter((h) => h.batch === lastBatch && h.status === 'completed' && h.direction === 'up')
        .slice(-steps)
        .reverse();

      const rolledBack: MigrationRecord[] = [];
      const errors: string[] = [];

      for (const record of toRollback) {
        const migration = this.migrations.get(record.version);
        if (!migration) {
          errors.push(`Migration ${record.version} not found for rollback`);
          continue;
        }

        try {
          const result = await migration.down();
          if (result.success) {
            record.status = 'rolled-back';
            const rollbackRecord: MigrationRecord = {
              ...record,
              direction: 'down',
              status: 'completed',
              executedAt: new Date().toISOString(),
              durationMs: result.durationMs,
            };
            this.history.push(rollbackRecord);
            rolledBack.push(rollbackRecord);
          } else {
            errors.push(`Rollback of ${record.version} failed: ${result.error}`);
          }
        } catch (err) {
          errors.push(`Rollback error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      return { success: errors.length === 0, rolledBack, errors };
    } finally {
      this.lock.release();
    }
  }

  // ── Schema Snapshots ──

  createSnapshot(tables: SchemaTable[], indexes: SchemaIndex[], constraints: SchemaConstraint[]): SchemaSnapshot {
    const applied = this.getAppliedVersions();
    const snapshot: SchemaSnapshot = {
      version: applied.length > 0 ? applied[applied.length - 1]! : '0.0.0',
      tables,
      indexes,
      constraints,
      generatedAt: new Date().toISOString(),
    };
    this.snapshots.push(snapshot);
    return snapshot;
  }

  getLatestSnapshot(): SchemaSnapshot | undefined {
    return this.snapshots[this.snapshots.length - 1];
  }

  // ── Queries ──

  getAppliedVersions(): string[] {
    return this.history
      .filter((h) => h.status === 'completed' && h.direction === 'up')
      .filter((h) => !this.history.some((r) => r.version === h.version && r.status === 'completed' && r.direction === 'down' && new Date(r.executedAt) > new Date(h.executedAt)))
      .map((h) => h.version)
      .sort();
  }

  getCurrentVersion(): string {
    const applied = this.getAppliedVersions();
    return applied.length > 0 ? applied[applied.length - 1]! : '0.0.0';
  }

  getStatus(): MigrationMetrics {
    const applied = this.getAppliedVersions();
    const allVersions = this.getSortedVersions();
    const pending = allVersions.filter((v) => !applied.includes(v));
    const failed = this.history.filter((h) => h.status === 'failed');
    const completedRecords = this.history.filter((h) => h.status === 'completed');
    const avgDuration = completedRecords.length > 0
      ? completedRecords.reduce((s, h) => s + h.durationMs, 0) / completedRecords.length : 0;

    const lastMigrationAt = completedRecords.length > 0 ? completedRecords[completedRecords.length - 1]!.executedAt : undefined;

    const metrics: MigrationMetrics = {
      totalMigrations: allVersions.length,
      appliedMigrations: applied.length,
      pendingMigrations: pending.length,
      failedMigrations: failed.length,
      avgDurationMs: avgDuration,
      currentVersion: this.getCurrentVersion(),
    };

    if (lastMigrationAt !== undefined) metrics.lastMigrationAt = lastMigrationAt;

    return metrics;
  }

  getHistory(limit = 50): MigrationRecord[] {
    return this.history.slice(-limit);
  }

  isLocked(): boolean {
    return this.lock.isLocked();
  }

  // ── Internals ──

  private getSortedVersions(): string[] {
    return Array.from(this.migrations.keys()).sort();
  }

  private getLastBatch(): number {
    return Math.max(0, ...this.history.map((h) => h.batch));
  }

  private computeChecksum(migration: Migration): string {
    const str = `${migration.version}:${migration.name}:${migration.description}`;
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
    }
    return Math.abs(hash).toString(16);
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _engine: MigrationEngine | null = null;

export function getMigrationEngine(): MigrationEngine {
  if (!_engine) _engine = new MigrationEngine();
  return _engine;
}

export function resetMigrationEngine(): void {
  _engine = null;
}
