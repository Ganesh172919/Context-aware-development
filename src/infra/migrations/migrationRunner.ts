/**
 * Schema & Data Migration Runner
 *
 * Manages data migrations with versioned scripts, rollback support,
 * and migration history tracking.
 *
 * Features:
 *   - Version-ordered migration execution
 *   - Forward and rollback support
 *   - Migration status tracking
 *   - Dry-run mode
 *   - Lock-based concurrency protection
 *   - Migration history with timestamps
 *   - Batch execution with stop-on-error option
 *
 * Usage:
 *   const runner = new MigrationRunner({ migrationsDir: './migrations' });
 *   await runner.register({
 *     version: '001',
 *     name: 'add_user_roles',
 *     up: async () => { ... },
 *     down: async () => { ... },
 *   });
 *   await runner.migrateUp();
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('migration-runner');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MigrationStatus = 'pending' | 'applied' | 'failed' | 'rolled-back';

export interface MigrationDefinition {
  /** Migration version (used for ordering). */
  version: string;
  /** Human-readable name. */
  name: string;
  /** Description. */
  description?: string;
  /** Forward migration function. */
  up: () => Promise<void>;
  /** Rollback function. */
  down?: () => Promise<void>;
}

export interface MigrationRecord {
  version: string;
  name: string;
  status: MigrationStatus;
  appliedAt: string | null;
  rolledBackAt: string | null;
  durationMs: number | null;
  error?: string;
}

export interface MigrationResult {
  version: string;
  name: string;
  action: 'up' | 'down';
  success: boolean;
  durationMs: number;
  error?: string;
}

export interface MigrationRunnerOptions {
  /** Stop execution on first error. Default: true. */
  stopOnError?: boolean;
  /** Log details about each migration. Default: true. */
  verbose?: boolean;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class MigrationRunner {
  private migrations: MigrationDefinition[] = [];
  private history: MigrationRecord[] = [];
  private readonly stopOnError: boolean;
  private readonly verbose: boolean;
  private locked = false;

  constructor(options: MigrationRunnerOptions = {}) {
    this.stopOnError = options.stopOnError ?? true;
    this.verbose = options.verbose ?? true;
  }

  /**
   * Register a migration.
   */
  register(definition: MigrationDefinition): this {
    // Insert in version order
    this.migrations.push(definition);
    this.migrations.sort((a, b) => a.version.localeCompare(b.version));

    // Initialize history record if not exists
    if (!this.history.find((h) => h.version === definition.version)) {
      this.history.push({
        version: definition.version,
        name: definition.name,
        status: 'pending',
        appliedAt: null,
        rolledBackAt: null,
        durationMs: null,
      });
    }

    log.debug('Migration registered', { version: definition.version, name: definition.name });
    return this;
  }

  /**
   * Run all pending migrations (forward).
   */
  async migrateUp(options?: { toVersion?: string; dryRun?: boolean }): Promise<MigrationResult[]> {
    if (this.locked) {
      throw new Error('Migration runner is locked — another migration may be in progress');
    }

    this.locked = true;
    const results: MigrationResult[] = [];

    try {
      const pending = this.getPendingMigrations();
      const targetVersion = options?.toVersion;

      for (const migration of pending) {
        if (targetVersion && migration.version > targetVersion) break;

        if (options?.dryRun) {
          log.info('[DRY RUN] Would apply migration', { version: migration.version, name: migration.name });
          results.push({ version: migration.version, name: migration.name, action: 'up', success: true, durationMs: 0 });
          continue;
        }

        const result = await this.executeMigration(migration, 'up');
        results.push(result);

        if (!result.success && this.stopOnError) {
          log.error('Migration failed, stopping', undefined, { version: migration.version });
          break;
        }
      }
    } finally {
      this.locked = false;
    }

    return results;
  }

  /**
   * Rollback migrations (reverse).
   */
  async migrateDown(options?: {
    toVersion?: string;
    steps?: number;
    dryRun?: boolean;
  }): Promise<MigrationResult[]> {
    if (this.locked) {
      throw new Error('Migration runner is locked');
    }

    this.locked = true;
    const results: MigrationResult[] = [];

    try {
      const applied = this.getAppliedMigrations().reverse();
      const steps = options?.steps ?? applied.length;
      const targetVersion = options?.toVersion;

      let count = 0;
      for (const migration of applied) {
        if (count >= steps) break;
        if (targetVersion && migration.version <= targetVersion) break;

        if (!migration.down) {
          log.warn('Migration has no rollback function, skipping', { version: migration.version });
          continue;
        }

        if (options?.dryRun) {
          log.info('[DRY RUN] Would rollback migration', { version: migration.version, name: migration.name });
          results.push({ version: migration.version, name: migration.name, action: 'down', success: true, durationMs: 0 });
          count++;
          continue;
        }

        const result = await this.executeMigration(migration, 'down');
        results.push(result);
        count++;

        if (!result.success && this.stopOnError) break;
      }
    } finally {
      this.locked = false;
    }

    return results;
  }

  /**
   * Get migration status.
   */
  getStatus(): {
    total: number;
    pending: number;
    applied: number;
    failed: number;
    history: MigrationRecord[];
  } {
    return {
      total: this.migrations.length,
      pending: this.getPendingMigrations().length,
      applied: this.getAppliedMigrations().length,
      failed: this.history.filter((h) => h.status === 'failed').length,
      history: [...this.history],
    };
  }

  /**
   * Get the current version (latest applied migration).
   */
  getCurrentVersion(): string | null {
    const applied = this.getAppliedMigrations();
    return applied.length > 0 ? applied[applied.length - 1]!.version : null;
  }

  /**
   * Get pending migrations.
   */
  getPendingMigrations(): MigrationDefinition[] {
    const appliedVersions = new Set(
      this.history.filter((h) => h.status === 'applied').map((h) => h.version),
    );
    return this.migrations.filter((m) => !appliedVersions.has(m.version));
  }

  /**
   * Get applied migrations.
   */
  getAppliedMigrations(): MigrationDefinition[] {
    const appliedVersions = new Set(
      this.history.filter((h) => h.status === 'applied').map((h) => h.version),
    );
    return this.migrations.filter((m) => appliedVersions.has(m.version));
  }

  /**
   * Reset all migration state (for testing).
   */
  reset(): void {
    this.migrations = [];
    this.history = [];
    this.locked = false;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private async executeMigration(
    migration: MigrationDefinition,
    direction: 'up' | 'down',
  ): Promise<MigrationResult> {
    const startMs = performance.now();
    const record = this.history.find((h) => h.version === migration.version)!;

    if (this.verbose) {
      log.info(`Executing migration [${direction}]`, {
        version: migration.version,
        name: migration.name,
      });
    }

    try {
      if (direction === 'up') {
        await migration.up();
        record.status = 'applied';
        record.appliedAt = new Date().toISOString();
      } else {
        if (migration.down) {
          await migration.down();
        }
        record.status = 'rolled-back';
        record.rolledBackAt = new Date().toISOString();
      }

      const durationMs = Math.round(performance.now() - startMs);
      record.durationMs = durationMs;

      if (this.verbose) {
        log.info(`Migration [${direction}] completed`, {
          version: migration.version,
          durationMs,
        });
      }

      return {
        version: migration.version,
        name: migration.name,
        action: direction,
        success: true,
        durationMs,
      };
    } catch (err) {
      const durationMs = Math.round(performance.now() - startMs);
      const errorMsg = err instanceof Error ? err.message : String(err);

      record.status = 'failed';
      record.error = errorMsg;
      record.durationMs = durationMs;

      log.error(`Migration [${direction}] failed`, err instanceof Error ? err : undefined, {
        version: migration.version,
        error: errorMsg,
      });

      return {
        version: migration.version,
        name: migration.name,
        action: direction,
        success: false,
        durationMs,
        error: errorMsg,
      };
    }
  }
}
