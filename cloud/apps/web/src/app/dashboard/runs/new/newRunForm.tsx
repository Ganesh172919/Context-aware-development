'use client';

import { useMemo, useState } from 'react';

type Project = { id: string; name: string };

export default function NewRunForm(props: { projects: Project[] }): React.ReactNode {
  const [projectId, setProjectId] = useState(props.projects[0]?.id ?? '');
  const [requirement, setRequirement] = useState('');
  const [modelPreference, setModelPreference] = useState<'balanced' | 'quality' | 'cost'>('balanced');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const projectOptions = useMemo(() => props.projects, [props.projects]);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setStatus('loading');
    setMessage('');

    const response = await fetch('/api/v3/agent/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        project_id: projectId,
        requirement: requirement.trim(),
        model_preference: modelPreference
      })
    });

    if (!response.ok) {
      let errorMessage = `Failed to create run (${response.status})`;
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

    const payload = (await response.json()) as { run?: { id?: string } };
    const runId = String(payload.run?.id ?? '').trim();
    if (!runId) {
      setStatus('error');
      setMessage('Invalid response from server');
      return;
    }
    window.location.assign(`/dashboard/runs/${encodeURIComponent(runId)}`);
  }

  return (
    <form onSubmit={submit}>
      <div className="row" style={{ alignItems: 'stretch' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
            Project
          </div>
          <select
            className="input"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
            required
          >
            {projectOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div style={{ minWidth: 200 }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
            Model preference
          </div>
          <select
            className="input"
            value={modelPreference}
            onChange={(event) =>
              setModelPreference(event.target.value as 'balanced' | 'quality' | 'cost')
            }
          >
            <option value="balanced">balanced</option>
            <option value="quality">quality</option>
            <option value="cost">cost</option>
          </select>
        </div>
      </div>

      <div style={{ height: 12 }} />

      <div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
          Requirement
        </div>
        <textarea
          className="input"
          placeholder="Describe what you want the agent to do..."
          value={requirement}
          onChange={(event) => setRequirement(event.target.value)}
          required
          minLength={8}
          maxLength={4000}
          style={{ minHeight: 140, resize: 'vertical' }}
        />
      </div>

      <div style={{ height: 12 }} />

      <div className="row">
        <button className="btn" disabled={status === 'loading'} type="submit">
          {status === 'loading' ? 'Creating...' : 'Create run'}
        </button>
        {message ? <div className="muted">{message}</div> : null}
      </div>
    </form>
  );
}

