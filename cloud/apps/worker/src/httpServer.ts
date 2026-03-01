import http from 'node:http';

export type WorkerHealthState = {
  startedAt: string;
  lastSchedulerAt: string | null;
  lastWorkerTickAt: string | null;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  ticks: number;
  schedulerTicks: number;
  workerTicks: number;
  errors: number;
};

export function startHealthServer(options: {
  port: number;
  state: () => WorkerHealthState;
}): { close: () => Promise<void> } {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://local.worker');
    const path = url.pathname;
    const state = options.state();

    const writeJson = (status: number, body: unknown): void => {
      const payload = Buffer.from(JSON.stringify(body), 'utf8');
      res.statusCode = status;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('content-length', String(payload.byteLength));
      res.end(payload);
    };

    if (req.method === 'GET' && path === '/health') {
      writeJson(200, { ok: true, status: 'ok', ...state });
      return;
    }

    if (req.method === 'GET' && path === '/ready') {
      const now = Date.now();
      const lastOk = state.lastOkAt ? Date.parse(state.lastOkAt) : 0;
      const ready = lastOk > 0 && now - lastOk < 120_000;
      writeJson(ready ? 200 : 503, {
        ok: ready,
        status: ready ? 'ready' : 'not_ready',
        ...state
      });
      return;
    }

    writeJson(404, { ok: false, error: 'not_found' });
  });

  server.listen(options.port);

  return {
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }
  };
}

