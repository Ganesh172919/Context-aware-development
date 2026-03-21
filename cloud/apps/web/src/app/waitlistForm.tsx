'use client';

import { useState } from 'react';

export default function WaitlistForm(): React.ReactNode {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState<string>('');

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setStatus('loading');
    setMessage('');
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error ?? 'Unable to submit');
      setStatus('ok');
      setEmail('');
      setMessage("Thanks - you're on the list.");
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Unknown error');
    }
  }

  return (
    <form onSubmit={submit} className="row" style={{ alignItems: 'stretch' }}>
      <input
        className="input"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        type="email"
        style={{ flex: 1, minWidth: 220 }}
      />
      <button className="btn btn-primary" disabled={status === 'loading'} type="submit">
        {status === 'loading' ? 'Submitting...' : 'Join'}
      </button>
      {message ? <div className="muted">{message}</div> : null}
    </form>
  );
}
