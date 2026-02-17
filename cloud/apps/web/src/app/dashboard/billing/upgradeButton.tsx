'use client';

import { useState } from 'react';

export default function UpgradeButton(): React.ReactNode {
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function upgrade(): Promise<void> {
    setStatus('loading');
    setMessage('');
    try {
      const res = await fetch('/api/internal/stripe/checkout', { method: 'POST' });
      const json = (await res.json()) as { ok?: boolean; url?: string; error?: string };
      if (!res.ok || !json.ok || !json.url)
        throw new Error(json.error ?? 'Unable to start checkout');
      window.location.href = json.url;
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Unknown error');
    }
  }

  return (
    <div className="row">
      <button className="btn" disabled={status === 'loading'} onClick={upgrade} type="button">
        {status === 'loading' ? 'Redirecting…' : 'Upgrade to Pro'}
      </button>
      {message ? <div className="muted">{message}</div> : null}
    </div>
  );
}
