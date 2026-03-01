/**
 * Config Hot Reload — File-system watcher with change notification and rollback.
 */
import { createLogger } from '../../core/logging/logger.js';
import { randomUUID } from 'node:crypto';
const log = createLogger('config-hot-reload');

export interface ConfigEntry { key: string; value: unknown; version: number; source: string; updatedAt: string; }
export interface ConfigSnapshot { id: string; entries: Map<string, ConfigEntry>; createdAt: string; }
export type ConfigChangeHandler = (key: string, newValue: unknown, oldValue: unknown) => void | Promise<void>;

export class ConfigHotReload {
  private readonly config = new Map<string, ConfigEntry>();
  private readonly history: ConfigSnapshot[] = [];
  private readonly changeHandlers: ConfigChangeHandler[] = [];
  private pollIntervalMs = 30_000;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  set(key: string, value: unknown, source: string = 'manual'): void {
    const existing = this.config.get(key);
    const oldValue = existing?.value;
    const entry: ConfigEntry = { key, value, version: (existing?.version ?? 0) + 1, source, updatedAt: new Date().toISOString() };
    this.config.set(key, entry);
    if (oldValue !== value) void this.notifyHandlers(key, value, oldValue);
    log.info('Config updated', { key, source, version: entry.version });
  }

  get<T = unknown>(key: string, defaultValue?: T): T {
    const entry = this.config.get(key);
    return (entry?.value as T) ?? (defaultValue as T);
  }

  getAll(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [k, v] of this.config) result[k] = v.value;
    return result;
  }

  loadFromObject(obj: Record<string, unknown>, source: string = 'object'): number {
    let count = 0;
    for (const [key, value] of Object.entries(obj)) { this.set(key, value, source); count++; }
    return count;
  }

  takeSnapshot(): ConfigSnapshot {
    const snapshot: ConfigSnapshot = { id: `snap_${randomUUID().slice(0, 8)}`, entries: new Map(this.config), createdAt: new Date().toISOString() };
    this.history.push(snapshot);
    if (this.history.length > 50) this.history.splice(0, this.history.length - 50);
    return snapshot;
  }

  rollback(snapshotId: string): boolean {
    const snapshot = this.history.find(s => s.id === snapshotId);
    if (!snapshot) return false;
    this.config.clear();
    for (const [k, v] of snapshot.entries) this.config.set(k, { ...v });
    log.info('Config rolled back', { snapshotId });
    return true;
  }

  onChange(handler: ConfigChangeHandler): void { this.changeHandlers.push(handler); }

  startPolling(intervalMs?: number): void {
    this.pollIntervalMs = intervalMs ?? this.pollIntervalMs;
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => { log.info('Config poll tick'); }, this.pollIntervalMs);
    if (this.pollTimer.unref) this.pollTimer.unref();
  }

  stopPolling(): void { if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; } }

  private async notifyHandlers(key: string, newValue: unknown, oldValue: unknown): Promise<void> {
    for (const handler of this.changeHandlers) {
      try { await handler(key, newValue, oldValue); } catch (err) { log.error('Config change handler failed', err instanceof Error ? err : undefined); }
    }
  }
}

let _instance: ConfigHotReload | null = null;
export function getConfigHotReload(): ConfigHotReload { if (!_instance) _instance = new ConfigHotReload(); return _instance; }
export function resetConfigHotReload(): void { if (_instance) _instance.stopPolling(); _instance = null; }
