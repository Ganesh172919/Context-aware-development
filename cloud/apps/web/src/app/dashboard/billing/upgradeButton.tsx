'use client';

import { useState } from 'react';

export default function UpgradeButton(): React.ReactNode {
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [plan, setPlan] = useState<'pro' | 'team'>('pro');
  const [interval, setInterval] = useState<'monthly' | 'annual'>('monthly');

  async function upgrade(): Promise<void> {
    setStatus('loading');
    setMessage('');
    try {
      const res = await fetch('/api/internal/stripe/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan, interval })
      });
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
    <div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <label className="muted">
          Plan{' '}
          <select
            value={plan}
            onChange={(e) => setPlan(e.target.value === 'team' ? 'team' : 'pro')}
            disabled={status === 'loading'}
          >
            <option value="pro">Pro</option>
            <option value="team">Team</option>
          </select>
        </label>

        <label className="muted">
          Billing{' '}
          <select
            value={interval}
            onChange={(e) => setInterval(e.target.value === 'annual' ? 'annual' : 'monthly')}
            disabled={status === 'loading'}
          >
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
          </select>
        </label>

        <button className="btn" disabled={status === 'loading'} onClick={upgrade} type="button">
          {status === 'loading'
            ? 'Redirecting…'
            : `Upgrade to ${plan === 'team' ? 'Team' : 'Pro'} (${interval})`}
        </button>
      </div>

      {message ? (
        <div className="muted" style={{ marginTop: 8 }}>
          {message}
        </div>
      ) : null}
    </div>
  );
}
