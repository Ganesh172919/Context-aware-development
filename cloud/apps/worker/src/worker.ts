#!/usr/bin/env node
import os from 'node:os';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { startHealthServer, type WorkerHealthState } from './httpServer.js';
import { createInternalWorkerClient, type WorkerJobKind } from './workerClient.js';

function env(name: string): string | null {
  const value = process.env[name];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseIntEnv(name: string, fallback: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}

function parseKindsEnv(name: string): WorkerJobKind[] | undefined {
  const raw = env(name);
  if (!raw) return undefined;
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const kinds: WorkerJobKind[] = [];
  const allowed = new Set<string>([
    'agent.run.execute',
    'workflow.dispatch',
    'abuse.scan',
    'usage.overage_alerts',
    'billing.dunning_scan',
    'billing.stripe_usage_report',
    'maintenance.retention_prune'
  ]);
  for (const part of parts) {
    if (!allowed.has(part)) continue;
    kinds.push(part as WorkerJobKind);
  }
  return kinds.length > 0 ? kinds : undefined;
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeWorkerId(): string {
  return (
    env('CONTEXTOS_WORKER_ID') ??
    `cloud-worker:${os.hostname().trim() || 'local'}:${String(process.pid)}`
  );
}

function log(level: 'info' | 'warn' | 'error' | 'debug', message: string, fields?: Record<string, unknown>): void {
  const payload = {
    ts: nowIso(),
    level,
    msg: message,
    ...(fields ? fields : {})
  };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function main(): Promise<void> {
  const webUrl = env('CONTEXTOS_WEB_URL');
  const token = env('CONTEXTOS_INTERNAL_API_TOKEN');
  if (!webUrl) throw new Error('Missing CONTEXTOS_WEB_URL');
  if (!token) throw new Error('Missing CONTEXTOS_INTERNAL_API_TOKEN');
  if (token.length < 16) throw new Error('CONTEXTOS_INTERNAL_API_TOKEN must be at least 16 chars');

  const schedulerIntervalMs = Math.max(5_000, parseIntEnv('SCHEDULER_INTERVAL_MS', 60_000));
  const workerIntervalMs = Math.max(250, parseIntEnv('WORKER_INTERVAL_MS', 2_000));
  const workerLimit = Math.max(1, Math.min(100, parseIntEnv('WORKER_LIMIT', 20)));
  const kinds = parseKindsEnv('WORKER_KINDS');
  const workerId = makeWorkerId();
  const healthPort = Math.max(0, parseIntEnv('HEALTH_PORT', 3001));

  const client = createInternalWorkerClient({
    webUrl,
    token,
    timeoutMs: Math.max(2_000, parseIntEnv('REQUEST_TIMEOUT_MS', 15_000))
  });

  let stopping = false;

  const state: WorkerHealthState = {
    startedAt: nowIso(),
    lastSchedulerAt: null,
    lastWorkerTickAt: null,
    lastOkAt: null,
    lastErrorAt: null,
    lastError: null,
    ticks: 0,
    schedulerTicks: 0,
    workerTicks: 0,
    errors: 0
  };

  const server = healthPort > 0 ? startHealthServer({ port: healthPort, state: () => ({ ...state }) }) : null;

  const stop = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log('info', 'worker_stopping', { signal });
    if (server) await server.close().catch(() => undefined);
  };

  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));

  log('info', 'worker_started', {
    worker_id: workerId,
    web_url: webUrl,
    scheduler_interval_ms: schedulerIntervalMs,
    worker_interval_ms: workerIntervalMs,
    worker_limit: workerLimit,
    ...(kinds ? { kinds } : {}),
    health_port: healthPort
  });

  let lastSchedulerTickMs = 0;

  while (!stopping) {
    state.ticks += 1;
    const nowMs = Date.now();

    // Scheduler tick (periodic)
    if (nowMs - lastSchedulerTickMs >= schedulerIntervalMs) {
      state.schedulerTicks += 1;
      state.lastSchedulerAt = nowIso();
      try {
        const res = await client.schedulerTick();
        if (!res.ok) {
          state.errors += 1;
          state.lastErrorAt = nowIso();
          state.lastError = `scheduler status=${res.status}`;
          log('warn', 'scheduler_tick_failed', { status: res.status, elapsed_ms: res.elapsedMs, body: res.json });
        } else {
          state.lastOkAt = nowIso();
          log('info', 'scheduler_tick_ok', { status: res.status, elapsed_ms: res.elapsedMs });
        }
      } catch (err) {
        state.errors += 1;
        state.lastErrorAt = nowIso();
        state.lastError = err instanceof Error ? err.message : String(err);
        log('error', 'scheduler_tick_error', { error: state.lastError });
      }

      lastSchedulerTickMs = nowMs;
    }

    // Worker tick (continuous)
    state.workerTicks += 1;
    state.lastWorkerTickAt = nowIso();
    try {
      const res = await client.workerTick({ workerId, limit: workerLimit, ...(kinds ? { kinds } : {}) });
      if (!res.ok) {
        state.errors += 1;
        state.lastErrorAt = nowIso();
        state.lastError = `worker status=${res.status}`;
        log('warn', 'worker_tick_failed', { status: res.status, elapsed_ms: res.elapsedMs, body: res.json });
      } else {
        state.lastOkAt = nowIso();
        log('info', 'worker_tick_ok', { status: res.status, elapsed_ms: res.elapsedMs });
      }
    } catch (err) {
      state.errors += 1;
      state.lastErrorAt = nowIso();
      state.lastError = err instanceof Error ? err.message : String(err);
      log('error', 'worker_tick_error', { error: state.lastError });
    }

    await sleep(workerIntervalMs);
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});

