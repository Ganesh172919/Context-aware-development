'use client';

import { useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

export default function LoginForm(): React.ReactNode {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function signIn(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setStatus('loading');
    setMessage('');

    let supabase: ReturnType<typeof createSupabaseBrowserClient>;
    try {
      supabase = createSupabaseBrowserClient();
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Supabase client init failed');
      return;
    }

    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/dashboard`
      }
    });
    if (error) {
      setStatus('error');
      setMessage(error.message);
      return;
    }
    setStatus('sent');
    setMessage('Check your inbox for the sign-in link.');
  }

  return (
    <form onSubmit={signIn} className="row" style={{ alignItems: 'stretch' }}>
      <input
        className="input"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        type="email"
        style={{ flex: 1, minWidth: 220 }}
      />
      <button className="btn" disabled={status === 'loading'} type="submit">
        {status === 'loading' ? 'Sending…' : 'Send link'}
      </button>
      {message ? <div className="muted">{message}</div> : null}
    </form>
  );
}
