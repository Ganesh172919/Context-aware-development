import type {ReactNode} from 'react';
import {useState, useMemo} from 'react';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';

/* ─── Complete API Endpoint Catalog ─── */
const apiGroups = [
  {
    name: 'Context Units',
    description: 'CRUD operations on validated context units.',
    endpoints: [
      {method: 'GET', path: '/api/v1/context-units', desc: 'List all context units with filtering, pagination, and search.'},
      {method: 'POST', path: '/api/v1/context-units', desc: 'Create a new validated context unit.'},
      {method: 'GET', path: '/api/v1/context-units/:id', desc: 'Retrieve a specific context unit by ID.'},
      {method: 'PUT', path: '/api/v1/context-units/:id', desc: 'Update an existing context unit.'},
      {method: 'DELETE', path: '/api/v1/context-units/:id', desc: 'Archive or permanently delete a context unit.'},
      {method: 'POST', path: '/api/v1/context-units/:id/validate', desc: 'Run validation pipeline on a context unit.'},
    ],
  },
  {
    name: 'AI Agent',
    description: 'Task orchestration, code generation, and AI intelligence endpoints.',
    endpoints: [
      {method: 'POST', path: '/api/v1/agent/tasks', desc: 'Submit a new AI agent task for processing.'},
      {method: 'GET', path: '/api/v1/agent/tasks/:id', desc: 'Get status and result of an agent task.'},
      {method: 'POST', path: '/api/v1/agent/generate', desc: 'Trigger code generation from high-level requirements.'},
      {method: 'GET', path: '/api/v1/agent/memory', desc: 'Query persistent memory store for context.'},
      {method: 'POST', path: '/api/v1/agent/plan', desc: 'Generate a task decomposition plan.'},
      {method: 'POST', path: '/api/v1/agent/optimize-prompt', desc: 'Optimize a prompt for better AI output.'},
    ],
  },
  {
    name: 'Authentication',
    description: 'User authentication, API key management, and session handling.',
    endpoints: [
      {method: 'POST', path: '/api/v1/auth/login', desc: 'Authenticate with credentials and receive tokens.'},
      {method: 'POST', path: '/api/v1/auth/register', desc: 'Register a new user account.'},
      {method: 'POST', path: '/api/v1/auth/refresh', desc: 'Refresh an expired access token.'},
      {method: 'POST', path: '/api/v1/auth/logout', desc: 'Invalidate the current session.'},
      {method: 'GET', path: '/api/v1/auth/api-keys', desc: 'List all API keys for the current user.'},
      {method: 'POST', path: '/api/v1/auth/api-keys', desc: 'Generate a new API key.'},
      {method: 'DELETE', path: '/api/v1/auth/api-keys/:id', desc: 'Revoke an API key.'},
    ],
  },
  {
    name: 'Billing & Usage',
    description: 'Subscription management, usage metering, and revenue analytics.',
    endpoints: [
      {method: 'GET', path: '/api/v1/billing/subscription', desc: 'Get current subscription details.'},
      {method: 'POST', path: '/api/v1/billing/subscribe', desc: 'Subscribe to a plan or change plan.'},
      {method: 'GET', path: '/api/v1/billing/usage', desc: 'Get current period usage metrics.'},
      {method: 'GET', path: '/api/v1/billing/invoices', desc: 'List past invoices.'},
      {method: 'GET', path: '/api/v1/billing/revenue/dashboard', desc: 'Revenue analytics dashboard data.'},
      {method: 'POST', path: '/api/v1/billing/webhooks', desc: 'Handle billing provider webhooks.'},
    ],
  },
  {
    name: 'Registries',
    description: 'Goals, invariants, decisions, components, and iterations.',
    endpoints: [
      {method: 'GET', path: '/api/v1/registries/goals', desc: 'List all goals across projects.'},
      {method: 'GET', path: '/api/v1/registries/invariants', desc: 'List all validated invariants.'},
      {method: 'GET', path: '/api/v1/registries/decisions', desc: 'List architectural and design decisions.'},
      {method: 'GET', path: '/api/v1/registries/components', desc: 'List all registered components.'},
      {method: 'GET', path: '/api/v1/registries/iterations', desc: 'List development iterations.'},
    ],
  },
  {
    name: 'Plugins & Marketplace',
    description: 'Plugin lifecycle management and marketplace operations.',
    endpoints: [
      {method: 'GET', path: '/api/v1/plugins', desc: 'List all installed plugins.'},
      {method: 'POST', path: '/api/v1/plugins/install', desc: 'Install a plugin from the marketplace.'},
      {method: 'DELETE', path: '/api/v1/plugins/:id', desc: 'Uninstall a plugin.'},
      {method: 'GET', path: '/api/v1/marketplace/plugins', desc: 'Browse available marketplace plugins.'},
      {method: 'POST', path: '/api/v1/marketplace/publish', desc: 'Publish a plugin to the marketplace.'},
    ],
  },
  {
    name: 'Analytics & Observability',
    description: 'Platform analytics, telemetry, and monitoring endpoints.',
    endpoints: [
      {method: 'GET', path: '/api/v1/analytics/events', desc: 'Query analytics events with time-range filtering.'},
      {method: 'GET', path: '/api/v1/analytics/metrics', desc: 'Get aggregated platform metrics.'},
      {method: 'GET', path: '/api/v1/health', desc: 'Health check endpoint for all services.'},
      {method: 'GET', path: '/api/v1/health/:service', desc: 'Health check for a specific service.'},
      {method: 'GET', path: '/api/v1/telemetry/traces', desc: 'Query distributed traces.'},
      {method: 'GET', path: '/api/v1/observability/profiler', desc: 'Get performance profiling data.'},
    ],
  },
  {
    name: 'Webhooks',
    description: 'Webhook subscription and event delivery management.',
    endpoints: [
      {method: 'GET', path: '/api/v1/webhooks', desc: 'List registered webhook endpoints.'},
      {method: 'POST', path: '/api/v1/webhooks', desc: 'Register a new webhook endpoint.'},
      {method: 'PUT', path: '/api/v1/webhooks/:id', desc: 'Update webhook configuration.'},
      {method: 'DELETE', path: '/api/v1/webhooks/:id', desc: 'Remove a webhook subscription.'},
      {method: 'GET', path: '/api/v1/webhooks/:id/deliveries', desc: 'List recent webhook delivery attempts.'},
      {method: 'POST', path: '/api/v1/webhooks/:id/test', desc: 'Send a test event to a webhook.'},
    ],
  },
  {
    name: 'Admin',
    description: 'Platform administration and tenant management (admin only).',
    endpoints: [
      {method: 'GET', path: '/api/v1/admin/tenants', desc: 'List all tenants in the platform.'},
      {method: 'POST', path: '/api/v1/admin/tenants', desc: 'Create a new tenant.'},
      {method: 'GET', path: '/api/v1/admin/users', desc: 'List all users (admin view).'},
      {method: 'PUT', path: '/api/v1/admin/users/:id/roles', desc: 'Assign or modify user roles.'},
      {method: 'GET', path: '/api/v1/admin/audit-log', desc: 'Query the audit and compliance log.'},
      {method: 'POST', path: '/api/v1/admin/feature-flags', desc: 'Create or update feature flags.'},
    ],
  },
];

const methodColors: Record<string, string> = {
  GET: 'cos-api-card__method--get',
  POST: 'cos-api-card__method--post',
  PUT: 'cos-api-card__method--put',
  DELETE: 'cos-api-card__method--delete',
};

export default function ApiReferencePage(): ReactNode {
  const [search, setSearch] = useState('');
  const [activeGroup, setActiveGroup] = useState<string | null>(null);

  const filteredGroups = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return apiGroups;
    return apiGroups
      .map((group) => ({
        ...group,
        endpoints: group.endpoints.filter(
          (ep) => ep.path.toLowerCase().includes(q) || ep.desc.toLowerCase().includes(q) || ep.method.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.endpoints.length > 0);
  }, [search]);

  const totalEndpoints = apiGroups.reduce((sum, g) => sum + g.endpoints.length, 0);

  return (
    <Layout title="API Reference" description="Complete REST API reference for the ContextOS platform — authentication, context units, AI agent, billing, and more.">
      <main>
        {/* ─── Hero ─── */}
        <section className="cos-hero" style={{minHeight: '35vh', padding: '5rem 0 3rem'}}>
          <div className="cos-orb cos-orb--1" />
          <div className="cos-orb cos-orb--2" />
          <div className="cos-hero__content">
            <div className="cos-hero__badge">
              <span className="cos-hero__badge-dot" />
              {totalEndpoints}+ Endpoints
            </div>
            <h1 className="cos-hero__title" style={{fontSize: 'clamp(2rem, 5vw, 3.5rem)'}}>
              <span className="cos-hero__title-gradient">API Reference</span>
            </h1>
            <p className="cos-hero__subtitle">
              Complete REST API documentation for the ContextOS platform. 
              Every endpoint, every parameter, fully documented.
            </p>
          </div>
        </section>

        {/* ─── Interactive API Playground ─── */}
        <section className="cos-section" style={{ background: 'var(--ifm-color-emphasis-100)', padding: '4rem 0' }}>
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🛠️ Try It Out</span>
              <Heading as="h2" className="cos-section__title">Interactive API Playground</Heading>
              <p className="cos-section__description">
                Test the ContextOS agent endpoint right from your browser.
              </p>
            </div>
            
            <div style={{
              maxWidth: 800, margin: '0 auto', background: 'var(--ifm-background-color)', 
              borderRadius: 'var(--cos-radius-xl)', padding: '2rem', 
              boxShadow: 'var(--cos-shadow-lg)', border: '1px solid var(--cos-gray-200)'
            }}>
              <div style={{ display: 'flex', gap: '1rem', marginBottom: '1rem' }}>
                <span className="cos-api-card__method cos-api-card__method--post" style={{ padding: '0.5rem 1rem', fontSize: '1rem' }}>POST</span>
                <code className="cos-api-card__path" style={{ padding: '0.5rem 1rem', fontSize: '1rem', flex: 1 }}>/api/v1/agent/generate</code>
              </div>
              
              <div style={{ marginBottom: '1.5rem' }}>
                <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>Request Body (JSON)</label>
                <textarea 
                  readOnly
                  style={{ 
                    width: '100%', height: '120px', fontFamily: 'monospace', fontSize: '0.9rem',
                    padding: '1rem', borderRadius: 'var(--cos-radius-md)', border: '1px solid var(--cos-gray-300)',
                    background: 'var(--cos-gray-50)', color: 'var(--cos-gray-800)'
                  }}
                  value={`{\n  "requirement": "Add a new API endpoint for user profile retrieval.",\n  "framework": "express",\n  "includeTests": true\n}`}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '1.5rem' }}>
                <button 
                  className="cos-btn cos-btn--primary"
                  onClick={(e) => {
                    const btn = e.currentTarget;
                    const resDiv = document.getElementById('api-playground-response');
                    if (resDiv) {
                      btn.textContent = 'Simulating...';
                      btn.style.opacity = '0.7';
                      setTimeout(() => {
                        resDiv.style.display = 'block';
                        btn.textContent = 'Send Request';
                        btn.style.opacity = '1';
                      }, 1200);
                    }
                  }}
                >
                  Send Request
                </button>
              </div>

              <div id="api-playground-response" style={{ display: 'none' }}>
                <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, color: 'var(--cos-success-600)' }}>Response (200 OK)</label>
                <textarea 
                  readOnly
                  style={{ 
                    width: '100%', height: '180px', fontFamily: 'monospace', fontSize: '0.9rem',
                    padding: '1rem', borderRadius: 'var(--cos-radius-md)', border: '1px solid var(--cos-success-300)',
                    background: '#f0fdf4', color: '#166534'
                  }}
                  value={`{\n  "status": "success",\n  "runId": "cad-run-9f8a7b6c",\n  "patch": {\n    "operations": [\n      { "op": "create", "path": "src/routes/profile.ts" },\n      { "op": "update", "path": "src/app.ts" }\n    ]\n  },\n  "validation_passed": true\n}`}
                />
              </div>
            </div>
          </div>
        </section>

        {/* ─── Content ─── */}
        <section className="cos-section">
          <div className="container">
            {/* Search */}
            <div style={{maxWidth: 600, margin: '0 auto 2rem'}}>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search endpoints by path, method, or description..."
                id="api-search-input"
                style={{
                  width: '100%', padding: '0.75rem 1.25rem',
                  border: '2px solid var(--cos-gray-200)', borderRadius: 'var(--cos-radius-lg)',
                  fontSize: '0.9375rem', fontFamily: 'var(--cos-font-display)',
                  background: 'var(--ifm-background-color)',
                  transition: 'border-color 0.15s',
                }}
              />
            </div>

            {/* Quick Navigation */}
            <div style={{display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'center', marginBottom: '2.5rem'}}>
              <button
                className={`cos-btn cos-btn--sm ${!activeGroup ? 'cos-btn--primary' : 'cos-btn--outline'}`}
                onClick={() => setActiveGroup(null)}
                id="api-filter-all"
              >
                All
              </button>
              {apiGroups.map((g) => (
                <button
                  key={g.name}
                  className={`cos-btn cos-btn--sm ${activeGroup === g.name ? 'cos-btn--primary' : 'cos-btn--outline'}`}
                  onClick={() => setActiveGroup(g.name === activeGroup ? null : g.name)}
                  id={`api-filter-${g.name.toLowerCase().replace(/\s+/g, '-')}`}
                >
                  {g.name}
                </button>
              ))}
            </div>

            {/* Endpoint Groups */}
            {filteredGroups
              .filter((g) => !activeGroup || g.name === activeGroup)
              .map((group) => (
                <div key={group.name} style={{marginBottom: '3rem'}}>
                  <Heading as="h2" style={{marginBottom: '0.25rem'}}>
                    {group.name}
                  </Heading>
                  <p style={{color: 'var(--cos-gray-500)', fontSize: '0.9375rem', marginBottom: '1.25rem'}}>
                    {group.description}
                  </p>
                  <div style={{display: 'flex', flexDirection: 'column', gap: '0.75rem'}}>
                    {group.endpoints.map((ep) => (
                      <div key={`${ep.method}-${ep.path}`} className="cos-api-card">
                        <div style={{display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem'}}>
                          <span className={`cos-api-card__method ${methodColors[ep.method] ?? ''}`}>
                            {ep.method}
                          </span>
                          <code className="cos-api-card__path">{ep.path}</code>
                        </div>
                        <p className="cos-api-card__description">{ep.desc}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

            {filteredGroups.length === 0 && (
              <div style={{textAlign: 'center', padding: '3rem', color: 'var(--cos-gray-400)'}}>
                <p style={{fontSize: '1.125rem'}}>No endpoints match your search.</p>
              </div>
            )}
          </div>
        </section>

        {/* ─── SDK Code Samples ─── */}
        <section className="cos-section cos-section--alt">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🧰 SDK</span>
              <Heading as="h2" className="cos-section__title">Quick Start with the SDK</Heading>
              <p className="cos-section__description">
                Install the ContextOS SDK and start building in minutes.
              </p>
            </div>
            <div style={{display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1.5rem', maxWidth: 900, margin: '0 auto'}}>
              <CodeSample
                title="Install"
                lang="bash"
                code={`npm install context-aware-development`}
              />
              <CodeSample
                title="Initialize"
                lang="typescript"
                code={`import { bootstrapPlatform } from 'context-aware-development';

const platform = await bootstrapPlatform({
  tier: 'pro',
  apiKey: process.env.COS_API_KEY,
});`}
              />
              <CodeSample
                title="AI Code Generation"
                lang="typescript"
                code={`import { getCodeGenerationEngine } from 'context-aware-development';

const codegen = getCodeGenerationEngine();
const result = await codegen.generate({
  requirement: 'Create a REST API for user management',
  framework: 'express',
  includeTests: true,
});`}
              />
              <CodeSample
                title="Context Unit CRUD"
                lang="typescript"
                code={`import { getServiceContainer } from 'context-aware-development';

const container = getServiceContainer();
const units = await container.resolve('contextStore').list({
  type: 'requirement',
  tags: ['billing'],
  limit: 50,
});`}
              />
            </div>
          </div>
        </section>

        {/* ─── CTA ─── */}
        <section className="cos-cta">
          <div className="cos-cta__content">
            <h2 className="cos-cta__title">Ready to Integrate?</h2>
            <p className="cos-cta__description">
              Get your API key and start building with ContextOS in minutes.
            </p>
            <div className="cos-hero__actions">
              <a className="cos-btn cos-btn--cta" href="/docs/API_REFERENCE" id="api-ref-cta">
                📖 Full API Docs
              </a>
              <a className="cos-btn cos-btn--secondary" href="/docs" id="api-ref-sdk-cta">
                🧰 SDK Guide
              </a>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}

function CodeSample({title, lang, code}: {title: string; lang: string; code: string}): ReactNode {
  return (
    <div style={{
      borderRadius: 'var(--cos-radius-xl)', overflow: 'hidden',
      border: '1px solid var(--cos-gray-200)',
    }}>
      <div style={{
        padding: '0.5rem 1rem', background: 'var(--cos-gray-100)',
        fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase',
        letterSpacing: '0.05em', color: 'var(--cos-gray-500)',
        borderBottom: '1px solid var(--cos-gray-200)',
      }}>
        {title}
      </div>
      <pre style={{
        margin: 0, padding: '1rem', fontSize: '0.8125rem',
        lineHeight: 1.6, overflow: 'auto', background: 'var(--cos-gray-950)',
        color: '#e2e8f0',
      }}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
