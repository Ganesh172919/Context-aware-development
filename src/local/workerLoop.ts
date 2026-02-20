#!/usr/bin/env node
import { setTimeout as sleep } from 'node:timers/promises';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

type WorkerLoopOptions = {
  webUrl: string;
  internalToken: string;
  schedulerIntervalMs: number;
  workerIntervalMs: number;
};

function readEnvOrThrow(name: string): string {
  const value = process.env[name]?.trim() ?? '';
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${base}${p}`;
}

async function postJson(
  url: string,
  token: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; json: unknown }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`
    },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}

export async function runCloudWorkerLoop(options: WorkerLoopOptions): Promise<void> {
  const schedulerUrl = joinUrl(options.webUrl, '/api/internal/jobs/scheduler');
  const workerUrl = joinUrl(options.webUrl, '/api/internal/jobs/worker');

  let lastSchedulerAt = 0;
  while (true) {
    const now = Date.now();
    if (now - lastSchedulerAt >= options.schedulerIntervalMs) {
      await postJson(schedulerUrl, options.internalToken, {
        include_agent_backfill: true,
        limit_agent_backfill: 500
      }).catch(() => undefined);
      lastSchedulerAt = now;
    }

    await postJson(workerUrl, options.internalToken, {
      worker_id: `cad-local-worker:${process.pid}`,
      limit: 20
    }).catch(() => undefined);

    await sleep(options.workerIntervalMs);
  }
}

async function main(): Promise<void> {
  const webUrl = readEnvOrThrow('CAD_LOCAL_WEB_URL');
  const internalToken = readEnvOrThrow('CONTEXTOS_INTERNAL_API_TOKEN');
  const schedulerIntervalMs = Number(process.env.CAD_LOCAL_SCHEDULER_INTERVAL_MS ?? '60000');
  const workerIntervalMs = Number(process.env.CAD_LOCAL_WORKER_INTERVAL_MS ?? '4000');
  await runCloudWorkerLoop({
    webUrl,
    internalToken,
    schedulerIntervalMs: Number.isFinite(schedulerIntervalMs) ? schedulerIntervalMs : 60_000,
    workerIntervalMs: Number.isFinite(workerIntervalMs) ? workerIntervalMs : 4000
  });
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
