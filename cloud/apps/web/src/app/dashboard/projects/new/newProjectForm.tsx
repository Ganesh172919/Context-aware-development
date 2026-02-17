'use client';

import { useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

export default function NewProjectForm(): React.ReactNode {
  const supabase = createSupabaseBrowserClient();
  const [name, setName] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setStatus('loading');
    setMessage('');

    const { data: me, error: meError } = await supabase.auth.getUser();
    if (meError || !me?.user) {
      setStatus('error');
      setMessage(meError?.message ?? 'Not signed in');
      return;
    }

    const { data: memberships, error: memError } = await supabase
      .from('memberships')
      .select('org_id')
      .eq('user_id', me.user.id)
      .limit(1);
    if (memError || !memberships || memberships.length === 0) {
      setStatus('error');
      setMessage(memError?.message ?? 'No org membership found');
      return;
    }

    const orgId = memberships[0].org_id as string;
    const { error } = await supabase.from('projects').insert({ org_id: orgId, name });
    if (error) {
      setStatus('error');
      setMessage(error.message);
      return;
    }

    window.location.href = '/dashboard';
  }

  return (
    <form onSubmit={submit} className="row" style={{ alignItems: 'stretch' }}>
      <input
        className="input"
        placeholder="My repo"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        style={{ flex: 1, minWidth: 220 }}
      />
      <button className="btn" disabled={status === 'loading'} type="submit">
        {status === 'loading' ? 'Creating…' : 'Create'}
      </button>
      {message ? <div className="muted">{message}</div> : null}
    </form>
  );
}
