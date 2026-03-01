'use client';

import { useEffect, useMemo, useState } from 'react';

export type ArtifactKind = 'patch.diff' | 'evidence.json';

function isArtifactKind(value: string): value is ArtifactKind {
  return value === 'patch.diff' || value === 'evidence.json';
}

export default function ArtifactViewerClient(props: {
  runId: string;
  kind: ArtifactKind;
  attempt: number;
}): React.ReactNode {
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading');
  const [text, setText] = useState<string>('');
  const [message, setMessage] = useState<string>('');

  const url = useMemo(() => {
    const kind = props.kind;
    if (!isArtifactKind(kind)) throw new Error('Invalid artifact kind');
    return `/api/v3/agent/runs/${encodeURIComponent(props.runId)}/artifacts/${encodeURIComponent(
      kind
    )}?attempt=${encodeURIComponent(String(props.attempt))}`;
  }, [props.runId, props.kind, props.attempt]);

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    setMessage('');
    setText('');

    async function load(): Promise<void> {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) {
          let errorMessage = `Failed to load artifact (${res.status})`;
          try {
            const payload = (await res.json()) as { error?: string };
            if (payload.error) errorMessage = payload.error;
          } catch {
            if (res.statusText) errorMessage = res.statusText;
          }
          if (!alive) return;
          setStatus('error');
          setMessage(errorMessage);
          return;
        }

        const raw = await res.text();
        let next = raw;
        if (props.kind === 'evidence.json') {
          try {
            const json = JSON.parse(raw) as unknown;
            next = `${JSON.stringify(json, null, 2)}\n`;
          } catch {
            // keep raw
          }
        }

        if (!alive) return;
        setStatus('ok');
        setText(next);
      } catch (err) {
        if (!alive) return;
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Artifact fetch error');
      }
    }

    void load();
    return () => {
      alive = false;
    };
  }, [url, props.kind]);

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
        <div className="muted" style={{ fontSize: 12 }}>
          attempt <code>{props.attempt}</code> · kind <code>{props.kind}</code>
        </div>
        <a className="btn" href={url}>
          Download
        </a>
      </div>

      {status === 'loading' ? <p className="muted">Loading artifact...</p> : null}
      {status === 'error' ? <p className="muted">{message}</p> : null}
      {status === 'ok' ? (
        <pre
          style={{
            margin: 0,
            padding: 12,
            borderRadius: 12,
            border: '1px solid rgba(255, 255, 255, 0.12)',
            background: 'rgba(0, 0, 0, 0.22)',
            overflowX: 'auto',
            maxHeight: 520
          }}
        >
          {text}
        </pre>
      ) : null}
    </div>
  );
}

