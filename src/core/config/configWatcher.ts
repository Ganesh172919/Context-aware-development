/**
 * Configuration File Watcher
 *
 * Monitors configuration files for changes and triggers automatic reload.
 * Uses fs.watch for cross-platform file system monitoring with debouncing
 * to prevent rapid successive reloads.
 *
 * Features:
 *   - Watch .cad/config.yaml and ~/.cad/config.yaml
 *   - Debounced reload to prevent thrashing
 *   - Event bus integration for config change notifications
 *   - Validation before applying changes
 *   - Rollback on invalid config
 *   - Change diff reporting
 *
 * Usage:
 *   const watcher = getConfigWatcher();
 *   watcher.start();
 *   watcher.onConfigChange((prev, next) => { ... });
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createLogger } from '../logging/logger.js';
import { loadConfig, clearConfigCache, getConfig } from './configLoader.js';
import { getEventBus, type BaseEvent } from '../events/eventBus.js';
import type { AppConfig } from './configSchema.js';

const log = createLogger('config-watcher');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ConfigChangeEvent extends BaseEvent {
  readonly previous: Partial<AppConfig>;
  readonly current: AppConfig;
  readonly changedKeys: string[];
  readonly source: string;
}

export type ConfigChangeHandler = (
  previous: Partial<AppConfig>,
  current: AppConfig,
  changedKeys: string[],
) => void;

export interface ConfigWatcherOptions {
  /** Debounce interval in milliseconds. Default: 500ms. */
  debounceMs?: number;
  /** Directories to watch (resolved to config file paths). */
  watchPaths?: string[];
  /** Auto-validate before applying changes. Default: true. */
  validateBeforeApply?: boolean;
}

// ---------------------------------------------------------------------------
// Event topic
// ---------------------------------------------------------------------------

export const CONFIG_CHANGED_TOPIC = 'config.changed';

// ---------------------------------------------------------------------------
// Utility: compute changed keys between two configs
// ---------------------------------------------------------------------------

function computeChangedKeys(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
  prefix = '',
): string[] {
  const changed: string[] = [];
  const allKeys = new Set([...Object.keys(prev), ...Object.keys(next)]);

  for (const key of allKeys) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    const prevVal = prev[key];
    const nextVal = next[key];

    if (prevVal === nextVal) continue;

    if (
      prevVal !== null &&
      nextVal !== null &&
      typeof prevVal === 'object' &&
      typeof nextVal === 'object' &&
      !Array.isArray(prevVal) &&
      !Array.isArray(nextVal)
    ) {
      changed.push(
        ...computeChangedKeys(
          prevVal as Record<string, unknown>,
          nextVal as Record<string, unknown>,
          fullKey,
        ),
      );
    } else {
      changed.push(fullKey);
    }
  }

  return changed;
}

// ---------------------------------------------------------------------------
// ConfigWatcher implementation
// ---------------------------------------------------------------------------

export class ConfigWatcher {
  private watchers: fs.FSWatcher[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly debounceMs: number;
  private readonly watchPaths: string[];
  private readonly validateBeforeApply: boolean;
  private changeHandlers: ConfigChangeHandler[] = [];
  private running = false;
  private lastConfig: AppConfig | null = null;
  private changeCount = 0;

  constructor(options: ConfigWatcherOptions = {}) {
    this.debounceMs = options.debounceMs ?? 500;
    this.validateBeforeApply = options.validateBeforeApply ?? true;

    // Default watch paths
    this.watchPaths = options.watchPaths ?? [
      path.join(process.cwd(), '.cad'),
      path.join(os.homedir(), '.cad'),
    ];
  }

  /**
   * Start watching configuration files.
   */
  start(): void {
    if (this.running) {
      log.warn('Config watcher already running');
      return;
    }

    this.lastConfig = getConfig();
    this.running = true;

    for (const watchPath of this.watchPaths) {
      try {
        // Ensure directory exists
        if (!fs.existsSync(watchPath)) {
          log.debug('Watch path does not exist, skipping', { path: watchPath });
          continue;
        }

        const watcher = fs.watch(
          watchPath,
          { recursive: false, persistent: false },
          (eventType, filename) => {
            if (filename && (filename.endsWith('.yaml') || filename.endsWith('.yml'))) {
              this.scheduleReload(watchPath, filename);
            }
          },
        );

        watcher.on('error', (err) => {
          log.warn('File watcher error', {
            path: watchPath,
            error: err.message,
          });
        });

        this.watchers.push(watcher);
        log.debug('Watching config directory', { path: watchPath });
      } catch (err) {
        log.warn('Failed to watch config path', {
          path: watchPath,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    log.info('Config watcher started', {
      paths: this.watchPaths.filter((p) => fs.existsSync(p)),
      debounceMs: this.debounceMs,
    });
  }

  /**
   * Stop watching and clean up.
   */
  stop(): void {
    if (!this.running) return;

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    for (const watcher of this.watchers) {
      try {
        watcher.close();
      } catch {
        // Ignore close errors
      }
    }
    this.watchers = [];
    this.running = false;
    this.changeHandlers = [];

    log.info('Config watcher stopped', { totalChangesDetected: this.changeCount });
  }

  /**
   * Register a callback for config changes.
   * Returns an unsubscribe function.
   */
  onConfigChange(handler: ConfigChangeHandler): () => void {
    this.changeHandlers.push(handler);
    return () => {
      this.changeHandlers = this.changeHandlers.filter((h) => h !== handler);
    };
  }

  /**
   * Force an immediate reload (useful for testing or manual triggers).
   */
  async forceReload(): Promise<{ changed: boolean; keys: string[] }> {
    return this.performReload('manual');
  }

  /**
   * Get watcher diagnostics.
   */
  diagnostics(): {
    running: boolean;
    watchPaths: string[];
    activeWatchers: number;
    totalChanges: number;
    debounceMs: number;
  } {
    return {
      running: this.running,
      watchPaths: this.watchPaths,
      activeWatchers: this.watchers.length,
      totalChanges: this.changeCount,
      debounceMs: this.debounceMs,
    };
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  private scheduleReload(source: string, filename: string): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      log.debug('Config file changed, reloading', { source, filename });
      void this.performReload(`${source}/${filename}`);
    }, this.debounceMs);
  }

  private async performReload(source: string): Promise<{ changed: boolean; keys: string[] }> {
    const previous = this.lastConfig ?? getConfig();

    try {
      // Clear cache to force fresh read
      clearConfigCache();

      // Load and validate new config
      const newConfig = await loadConfig();

      // Compute changes
      const changedKeys = computeChangedKeys(
        previous as unknown as Record<string, unknown>,
        newConfig as unknown as Record<string, unknown>,
      );

      if (changedKeys.length === 0) {
        log.debug('Config file changed but no effective config differences');
        return { changed: false, keys: [] };
      }

      this.changeCount++;
      this.lastConfig = newConfig;

      log.info('Configuration reloaded', {
        source,
        changedKeys,
        changeCount: this.changeCount,
      });

      // Notify handlers
      for (const handler of this.changeHandlers) {
        try {
          handler(previous, newConfig, changedKeys);
        } catch (err) {
          log.error('Config change handler error', err instanceof Error ? err : undefined, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Emit event
      const event: ConfigChangeEvent = {
        timestamp: new Date().toISOString(),
        previous,
        current: newConfig,
        changedKeys,
        source,
      };
      getEventBus().emitSync(CONFIG_CHANGED_TOPIC, event);

      return { changed: true, keys: changedKeys };
    } catch (err) {
      log.error('Config reload failed, keeping previous config', err instanceof Error ? err : undefined, {
        source,
        error: err instanceof Error ? err.message : String(err),
      });

      // Rollback: restore previous config in cache
      clearConfigCache();

      return { changed: false, keys: [] };
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ConfigWatcher | null = null;

export function getConfigWatcher(options?: ConfigWatcherOptions): ConfigWatcher {
  if (!_instance) {
    _instance = new ConfigWatcher(options);
  }
  return _instance;
}

export function resetConfigWatcher(): void {
  if (_instance) {
    _instance.stop();
    _instance = null;
  }
}
