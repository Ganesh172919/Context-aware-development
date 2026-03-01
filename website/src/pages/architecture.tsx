import type {ReactNode} from 'react';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import Link from '@docusaurus/Link';

const layers = [
  {
    name: 'Core Engine Layer',
    color: '#6366f1',
    description: 'Foundational infrastructure: service container, event bus, pipeline engine, tenant isolation, configuration vault, and rate governor.',
    modules: [
      {name: 'ServiceContainer', path: '/docs/ARCHITECTURE', desc: 'IoC container with singleton lifecycle management and dependency resolution.'},
      {name: 'EventBus', path: '/docs/ARCHITECTURE', desc: 'Pub/sub event system for decoupled inter-module communication.'},
      {name: 'PipelineEngine', path: '/docs/ARCHITECTURE', desc: 'Composable data processing pipeline with middleware support.'},
      {name: 'TenantIsolation', path: '/docs/ARCHITECTURE', desc: 'Multi-tenant data isolation with namespace partitioning.'},
      {name: 'ConfigVault', path: '/docs/CONFIGURATION', desc: 'Secure hierarchical configuration with environment overlays.'},
      {name: 'RateGovernor', path: '/docs/ARCHITECTURE', desc: 'Token bucket rate limiter with per-tenant quotas.'},
    ],
  },
  {
    name: 'AI Agent Intelligence',
    color: '#8b5cf6',
    description: 'Autonomous AI agent with task orchestration, code generation, prompt optimization, and persistent memory.',
    modules: [
      {name: 'TaskOrchestrator', path: '/docs/ARCHITECTURE', desc: 'Decomposes high-level requirements into executable task DAGs.'},
      {name: 'CodeGenerationEngine', path: '/docs/ARCHITECTURE', desc: 'Complete module generation with validation and self-evaluation.'},
      {name: 'PromptOptimizer', path: '/docs/ARCHITECTURE', desc: 'Dynamic prompt engineering for improved AI output quality.'},
      {name: 'PersistentMemory', path: '/docs/ARCHITECTURE', desc: 'Long-term knowledge retention across agent sessions.'},
      {name: 'TaskPlanner', path: '/docs/ARCHITECTURE', desc: 'Strategic planning with dependency analysis and priority scoring.'},
      {name: 'IntelligenceAmplifier', path: '/docs/ARCHITECTURE', desc: 'Meta-cognitive layer that enhances agent reasoning capabilities.'},
    ],
  },
  {
    name: 'Revenue & Billing',
    color: '#10b981',
    description: 'Complete monetization stack: subscriptions, usage metering, API monetization, and revenue intelligence.',
    modules: [
      {name: 'UsageMetering', path: '/docs/ARCHITECTURE', desc: 'Real-time usage tracking with per-feature granularity.'},
      {name: 'ApiMonetization', path: '/docs/ARCHITECTURE', desc: 'Usage-based billing for API calls with tiered pricing.'},
      {name: 'RevenueDashboard', path: '/docs/ARCHITECTURE', desc: 'Real-time revenue analytics with MRR/ARR/LTV tracking.'},
      {name: 'RevenueIntelligence', path: '/docs/ARCHITECTURE', desc: 'Predictive revenue analytics and churn prediction.'},
      {name: 'EnterpriseOnboarding', path: '/docs/ARCHITECTURE', desc: 'Automated enterprise customer onboarding workflows.'},
    ],
  },
  {
    name: 'Security & Authentication',
    color: '#ef4444',
    description: 'Enterprise security: authentication, RBAC, API key management, threat detection, and compliance.',
    modules: [
      {name: 'AuthenticationEngine', path: '/docs/ARCHITECTURE', desc: 'JWT/session-based auth with MFA and SSO support.'},
      {name: 'RBACEngine', path: '/docs/ARCHITECTURE', desc: 'Role-based access control with hierarchical permissions.'},
      {name: 'EnterpriseSecurity', path: '/docs/ARCHITECTURE', desc: 'DDoS protection, input sanitization, and security headers.'},
      {name: 'SecurityIntelligence', path: '/docs/ARCHITECTURE', desc: 'Behavioral analysis and anomaly detection for threat prevention.'},
    ],
  },
  {
    name: 'API & Gateway',
    color: '#06b6d4',
    description: 'Unified API surface: REST, GraphQL, webhooks, rate limiting, and developer portal.',
    modules: [
      {name: 'EnterpriseGateway', path: '/docs/ARCHITECTURE', desc: 'Centralized API gateway with routing, caching, and circuit breaking.'},
      {name: 'GraphQLEngine', path: '/docs/ARCHITECTURE', desc: 'Auto-generated GraphQL schema from platform modules.'},
      {name: 'WebhookSystem', path: '/docs/ARCHITECTURE', desc: 'Event-driven webhook delivery with retry and dead-letter queue.'},
      {name: 'AdvancedRateLimiter', path: '/docs/ARCHITECTURE', desc: 'Distributed rate limiting with sliding window algorithm.'},
      {name: 'DeveloperPortal', path: '/docs/ARCHITECTURE', desc: 'Self-service developer portal with API playground.'},
      {name: 'ApiMarketplace', path: '/docs/ARCHITECTURE', desc: 'Third-party API listing and discovery marketplace.'},
    ],
  },
  {
    name: 'Observability & Telemetry',
    color: '#f59e0b',
    description: 'Full-stack observability: metrics, tracing, logging, profiling, and health monitoring.',
    modules: [
      {name: 'ObservabilityEngine', path: '/docs/ARCHITECTURE', desc: 'Centralized metrics collection and alerting.'},
      {name: 'TelemetryCollector', path: '/docs/ARCHITECTURE', desc: 'Distributed tracing with span correlation.'},
      {name: 'PerformanceProfiler', path: '/docs/ARCHITECTURE', desc: 'CPU/memory profiling with flame graph generation.'},
      {name: 'HealthCheckEngine', path: '/docs/ARCHITECTURE', desc: 'Deep health checks for all platform services.'},
      {name: 'AuditCompliance', path: '/docs/ARCHITECTURE', desc: 'Immutable audit trail for compliance requirements.'},
    ],
  },
  {
    name: 'Data & Infrastructure',
    color: '#ec4899',
    description: 'Data processing, caching, background jobs, event streaming, and database management.',
    modules: [
      {name: 'DataPipeline', path: '/docs/ARCHITECTURE', desc: 'ETL pipeline with stream and batch processing modes.'},
      {name: 'DistributedCache', path: '/docs/ARCHITECTURE', desc: 'Multi-tier caching with L1/L2 cache invalidation.'},
      {name: 'JobQueueProcessor', path: '/docs/ARCHITECTURE', desc: 'Priority-based job queue with dead-letter support.'},
      {name: 'EventStreaming', path: '/docs/ARCHITECTURE', desc: 'Real-time event streaming with ordered delivery.'},
      {name: 'MigrationEngine', path: '/docs/ARCHITECTURE', desc: 'Database schema migration with rollback support.'},
      {name: 'CircuitBreaker', path: '/docs/ARCHITECTURE', desc: 'Advanced circuit breaker with half-open state testing.'},
    ],
  },
  {
    name: 'Developer Ecosystem',
    color: '#14b8a6',
    description: 'Plugin system, SDK generation, feature flags, workflow engine, and marketplace.',
    modules: [
      {name: 'PluginMarketplace', path: '/docs/ARCHITECTURE', desc: 'Plugin discovery, installation, and lifecycle management.'},
      {name: 'SdkGenerator', path: '/docs/ARCHITECTURE', desc: 'Multi-language SDK generation from API schemas.'},
      {name: 'DeveloperSdk', path: '/docs/ARCHITECTURE', desc: 'TypeScript-first SDK with typed client and helpers.'},
      {name: 'FeatureFlagEngine', path: '/docs/ARCHITECTURE', desc: 'Segment-based feature flags with A/B testing.'},
      {name: 'WorkflowEngine', path: '/docs/ARCHITECTURE', desc: 'DAG-based workflow automation with triggers.'},
      {name: 'SearchEngine', path: '/docs/ARCHITECTURE', desc: 'Full-text search with fuzzy matching and ranking.'},
    ],
  },
];

export default function ArchitecturePage(): ReactNode {
  return (
    <Layout title="Architecture" description="Explore the full modular architecture of ContextOS — 8 layers, 40+ modules, enterprise-grade design.">
      <main>
        {/* ─── Hero ─── */}
        <section className="cos-hero" style={{minHeight: '35vh', padding: '5rem 0 3rem'}}>
          <div className="cos-orb cos-orb--1" />
          <div className="cos-orb cos-orb--2" />
          <div className="cos-hero__content">
            <div className="cos-hero__badge">
              <span className="cos-hero__badge-dot" />
              {layers.reduce((sum, l) => sum + l.modules.length, 0)} Production Modules
            </div>
            <h1 className="cos-hero__title" style={{fontSize: 'clamp(2rem, 5vw, 3.5rem)'}}>
              Platform{' '}
              <span className="cos-hero__title-gradient">Architecture</span>
            </h1>
            <p className="cos-hero__subtitle">
              {layers.length} distinct layers, {layers.reduce((sum, l) => sum + l.modules.length, 0)}+ modules. 
              Every component is independently scalable, hot-swappable, and enterprise-ready.
            </p>
          </div>
        </section>

        {/* ─── Stats ─── */}
        <section className="cos-section" style={{paddingBottom: 0}}>
          <div className="container">
            <div className="cos-stats-row">
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">{layers.length}</div>
                <div className="cos-stat-item__label">Architecture Layers</div>
              </div>
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">{layers.reduce((sum, l) => sum + l.modules.length, 0)}+</div>
                <div className="cos-stat-item__label">Platform Modules</div>
              </div>
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">100%</div>
                <div className="cos-stat-item__label">TypeScript</div>
              </div>
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">∞</div>
                <div className="cos-stat-item__label">Horizontal Scalability</div>
              </div>
            </div>
          </div>
        </section>

        {/* ─── Architecture Layers ─── */}
        <section className="cos-section">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🏛️ Layers</span>
              <Heading as="h2" className="cos-section__title">Modular Layer Architecture</Heading>
              <p className="cos-section__description">
                Each layer operates independently with clean interfaces and can be deployed, 
                scaled, and updated without affecting other layers.
              </p>
            </div>

            <div style={{display: 'flex', flexDirection: 'column', gap: '3rem'}}>
              {layers.map((layer, idx) => (
                <div key={layer.name}>
                  <div style={{display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '0.75rem'}}>
                    <div style={{
                      width: 40, height: 40, borderRadius: '50%',
                      background: layer.color, display: 'flex', alignItems: 'center',
                      justifyContent: 'center', color: '#fff', fontWeight: 800,
                      fontSize: '0.875rem', flexShrink: 0,
                    }}>
                      {idx + 1}
                    </div>
                    <div>
                      <Heading as="h3" style={{marginBottom: 0}}>{layer.name}</Heading>
                      <p style={{color: 'var(--cos-gray-500)', fontSize: '0.875rem', margin: 0}}>
                        {layer.description}
                      </p>
                    </div>
                  </div>
                  <div className="cos-feature-grid" style={{gridTemplateColumns: 'repeat(3, 1fr)'}}>
                    {layer.modules.map((mod) => (
                      <div key={mod.name} className="cos-feature-card" style={{padding: '1.25rem'}}>
                        <div style={{
                          fontSize: '0.875rem', fontWeight: 700,
                          marginBottom: '0.375rem',
                          display: 'flex', alignItems: 'center', gap: '0.5rem',
                        }}>
                          <span style={{width: 6, height: 6, borderRadius: '50%', background: layer.color, flexShrink: 0}} />
                          {mod.name}
                        </div>
                        <p style={{
                          fontSize: '0.8125rem', lineHeight: 1.5,
                          color: 'var(--cos-gray-500)', margin: 0,
                        }}>
                          {mod.desc}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ─── Design Principles ─── */}
        <section className="cos-section cos-section--alt">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🎯 Principles</span>
              <Heading as="h2" className="cos-section__title">Design Principles</Heading>
            </div>
            <div className="cos-feature-grid" style={{gridTemplateColumns: 'repeat(3, 1fr)'}}>
              {[
                {icon: '🧩', title: 'Modular by Design', description: 'Every module is independently deployable with clear interfaces. Swap implementations without touching other layers.'},
                {icon: '📈', title: 'Horizontal Scalability', description: 'Stateless modules with distributed caching, sharding, and event-driven architecture for infinite scale.'},
                {icon: '🔒', title: 'Security First', description: 'Zero-trust architecture with RBAC, encryption at rest and in transit, and comprehensive audit logging.'},
                {icon: '🏢', title: 'Multi-Tenant', description: 'Full tenant isolation with namespace partitioning, per-tenant rate limits, and data segregation.'},
                {icon: '🔄', title: 'Event-Driven', description: 'Pub/sub event bus for decoupled communication. Saga orchestration for distributed transactions.'},
                {icon: '🧪', title: 'Observable', description: 'Built-in telemetry, distributed tracing, performance profiling, and health monitoring across all modules.'},
              ].map((p) => (
                <div key={p.title} className="cos-feature-card">
                  <div className="cos-feature-card__icon">{p.icon}</div>
                  <div className="cos-feature-card__title">{p.title}</div>
                  <p className="cos-feature-card__description">{p.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ─── CTA ─── */}
        <section className="cos-cta">
          <div className="cos-cta__content">
            <h2 className="cos-cta__title">Explore the Code</h2>
            <p className="cos-cta__description">
              Dive into the source code and see how each module is implemented.
            </p>
            <div className="cos-hero__actions">
              <Link className="cos-btn cos-btn--cta" to="/docs/ARCHITECTURE">
                📖 Architecture Docs
              </Link>
              <a className="cos-btn cos-btn--secondary" href="https://github.com/Ganesh172919/Context-aware-development">
                🐙 View on GitHub
              </a>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
