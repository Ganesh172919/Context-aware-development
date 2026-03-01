'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_runner'
  | 'completed'
  | 'failed'
  | 'canceled'
  | string;

async function postJson(url: string): Promise<{ ok: boolean; status: number; json: any }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}'
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // ignore
  }
  return { ok: res.ok, status: res.status, json };
}

export default function RunActionsClient(props: {
  runId: string;
  status: RunStatus;
}): React.ReactNode {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState<string>('');

  const canCancel = useMemo(
    () => ['queued', 'running', 'awaiting_runner'].includes(String(props.status)),
    [props.status]
  );
  const canRetry = useMemo(
    () => ['failed', 'canceled', 'completed'].includes(String(props.status)),
    [props.status]
  );

  async function cancel(): Promise<void> {
    if (!canCancel) return;
    const ok = window.confirm('Cancel this run?');
    if (!ok) return;

    setState('loading');
    setMessage('');
    const url = `/api/v3/agent/runs/${encodeURIComponent(props.runId)}/cancel`;
    const res = await postJson(url);
    if (!res.ok) {
      setState('error');
      setMessage(res.json?.error ?? `Cancel failed (${res.status})`);
      return;
    }
    setState('idle');
    router.refresh();
  }

  async function retry(): Promise<void> {
    if (!canRetry) return;
    const ok = window.confirm('Retry this run?');
    if (!ok) return;

    setState('loading');
    setMessage('');
    const url = `/api/v3/agent/runs/${encodeURIComponent(props.runId)}/retry`;
    const res = await postJson(url);
    if (!res.ok) {
      setState('error');
      setMessage(res.json?.error ?? `Retry failed (${res.status})`);
      return;
    }
    setState('idle');
    router.refresh();
  }

  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      {canCancel ? (
        <button className="btn" disabled={state === 'loading'} onClick={() => void cancel()} type="button">
          {state === 'loading' ? 'Working...' : 'Cancel'}
        </button>
      ) : null}
      {canRetry ? (
        <button className="btn" disabled={state === 'loading'} onClick={() => void retry()} type="button">
          {state === 'loading' ? 'Working...' : 'Retry'}
        </button>
      ) : null}
      {message ? (
        <span className="muted" style={{ fontSize: 12 }}>
          {message}
        </span>
      ) : null}
    </div>
  );
}

