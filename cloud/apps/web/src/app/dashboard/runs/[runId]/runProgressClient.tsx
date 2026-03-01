'use client';

import { useEffect, useMemo, useState } from 'react';

type ProgressRow = {
  phase: string;
  pct: number;
  message: string;
  updated_at: string;
  attempt: number;
};

function compareProgress(left: ProgressRow, right: ProgressRow): number {
  const a = Date.parse(left.updated_at);
  const b = Date.parse(right.updated_at);
  if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a - b;
  return left.phase.localeCompare(right.phase);
}

export default function RunProgressClient(props: {
  runId: string;
  attempt: number;
  initial: ProgressRow[];
  polling: boolean;
}): React.ReactNode {
  const [rows, setRows] = useState<ProgressRow[]>(props.initial);
  const [error, setError] = useState<string | null>(null);

  const url = useMemo(() => {
    const base = `/api/v3/agent/runs/${encodeURIComponent(props.runId)}/progress`;
    return `${base}?attempt=${encodeURIComponent(String(props.attempt))}&limit=200`;
  }, [props.runId, props.attempt]);

  useEffect(() => {
    setRows(props.initial);
  }, [props.initial]);

  useEffect(() => {
    if (!props.polling) return;

    let alive = true;
    let timer: number | null = null;

    async function tick(): Promise<void> {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) {
          if (!alive) return;
          setError(`progress fetch failed (${res.status})`);
          return;
        }
        const payload = (await res.json()) as { progress?: ProgressRow[] };
        const next = Array.isArray(payload.progress) ? payload.progress.slice() : [];
        next.sort(compareProgress);
        if (alive) {
          setRows(next);
          setError(null);
        }
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'progress fetch error');
      }
    }

    void tick();
    timer = window.setInterval(() => void tick(), 2000);

    return () => {
      alive = false;
      if (timer) window.clearInterval(timer);
    };
  }, [props.polling, url]);

  const sorted = useMemo(() => {
    const copy = rows.slice();
    copy.sort(compareProgress);
    return copy;
  }, [rows]);

  return (
    <div>
      {error ? (
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
          {error}
        </div>
      ) : null}
      {sorted.length === 0 ? null : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {sorted.map((row) => (
            <div
              key={`${row.attempt}:${row.phase}`}
              className="row"
              style={{ justifyContent: 'space-between', gap: 12 }}
            >
              <div style={{ minWidth: 140 }}>
                <code>{row.phase}</code>
              </div>
              <div style={{ flex: 1 }}>
                <div className="muted" style={{ fontSize: 12 }}>
                  {row.message || '(no message)'}
                </div>
              </div>
              <div className="muted" style={{ fontSize: 12, minWidth: 90, textAlign: 'right' }}>
                {row.pct}%
              </div>
              <div className="muted" style={{ fontSize: 12, minWidth: 170, textAlign: 'right' }}>
                {new Date(row.updated_at).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

