'use client';

import { useState } from 'react';

export default function ApiKeyForm(props: { orgId: string }): React.ReactNode {
  const [name, setName] = useState('cad-cli');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'ok'>('idle');
  const [message, setMessage] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setStatus('loading');
    setMessage('');
    setNewKey(null);
    try {
      const res = await fetch('/api/internal/api-keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ org_id: props.orgId, name })
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; api_key?: string };
      if (!res.ok || !json.ok || !json.api_key)
        throw new Error(json.error ?? 'Unable to create key');
      setStatus('ok');
      setNewKey(json.api_key);
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Unknown error');
    }
  }

  return (
    <div>
      <form onSubmit={submit} className="row" style={{ alignItems: 'stretch' }}>
        <input
          className="input"
          placeholder="Key name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          style={{ flex: 1, minWidth: 220 }}
        />
        <button className="btn" disabled={status === 'loading'} type="submit">
          {status === 'loading' ? 'Creating…' : 'Create key'}
        </button>
        {message ? <div className="muted">{message}</div> : null}
      </form>

      {newKey ? (
        <div style={{ marginTop: 12 }} className="card">
          <div className="muted" style={{ marginBottom: 6 }}>
            Copy this key now — it won’t be shown again:
          </div>
          <code style={{ wordBreak: 'break-all' }}>{newKey}</code>
        </div>
      ) : null}
    </div>
  );
}
