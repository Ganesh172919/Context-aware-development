'use client';

import { useState } from 'react';

export default function NewProjectForm(): React.ReactNode {
  const [name, setName] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setStatus('loading');
    setMessage('');

    const response = await fetch('/api/v1/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: name.trim() })
    });

    if (!response.ok) {
      let errorMessage = `Failed to create project (${response.status})`;
      try {
        const payload = (await response.json()) as { error?: string };
        if (payload.error) errorMessage = payload.error;
      } catch {
        if (response.statusText) errorMessage = response.statusText;
      }
      setStatus('error');
      setMessage(errorMessage);
      return;
    }

    window.location.assign('/dashboard');
  }

  return (
    <form onSubmit={submit} className="row" style={{ alignItems: 'stretch' }}>
      <input
        className="input"
        placeholder="My repo"
        value={name}
        onChange={(event) => setName(event.target.value)}
        required
        style={{ flex: 1, minWidth: 220 }}
      />
      <button className="btn" disabled={status === 'loading'} type="submit">
        {status === 'loading' ? 'Creating...' : 'Create'}
      </button>
      {message ? <div className="muted">{message}</div> : null}
    </form>
  );
}
