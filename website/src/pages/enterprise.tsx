import type {ReactNode} from 'react';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import Link from '@docusaurus/Link';

const enterpriseFeatures = [
  {
    category: 'Security & Compliance',
    icon: '🔐',
    items: [
      {name: 'SSO / SAML / OIDC', desc: 'Single sign-on with enterprise identity providers including Okta, Azure AD, and Google Workspace.'},
      {name: 'Role-Based Access Control (RBAC)', desc: 'Granular permissions with custom roles, hierarchical inheritance, and per-resource policies.'},
      {name: 'Audit Logging', desc: 'Immutable audit trail for all platform actions — user queries, config changes, data access.'},
      {name: 'Data Encryption', desc: 'AES-256 encryption at rest, TLS 1.3 in transit, per-tenant encryption keys.'},
      {name: 'SOC 2 Type II', desc: 'Full SOC 2 compliance with annual audits, penetration testing, and incident response.'},
      {name: 'GDPR & CCPA', desc: 'Built-in data residency controls, right-to-erasure workflows, and consent management.'},
    ],
  },
  {
    category: 'Infrastructure & Scale',
    icon: '⚡',
    items: [
      {name: 'Multi-Tenant Isolation', desc: 'Complete namespace-based isolation with per-tenant compute, storage, and network boundaries.'},
      {name: 'On-Premise Deployment', desc: 'Air-gapped deployable with Docker/Kubernetes, no external dependencies required.'},
      {name: 'Global Edge Network', desc: 'Sub-50ms latency worldwide with edge caching and geo-distributed compute nodes.'},
      {name: 'Auto-Scaling', desc: 'Automatic horizontal scaling based on load with zero-downtime deployments.'},
      {name: '99.99% SLA', desc: 'Enterprise SLA with credits, dedicated incident management, and 15-minute response time.'},
      {name: 'Disaster Recovery', desc: 'Multi-region replication, automated failover, RPO < 5 min, RTO < 15 min.'},
    ],
  },
  {
    category: 'AI & Automation',
    icon: '🤖',
    items: [
      {name: 'Unlimited AI Tasks', desc: 'No throttling on AI agent tasks — full-speed code generation, analysis, and optimization.'},
      {name: 'Custom Model Integration', desc: 'Bring your own LLM (OpenAI, Anthropic, Google, local models) with seamless switching.'},
      {name: 'Workflow Automation', desc: 'DAG-based workflow engine with triggers, conditions, and automated approval gates.'},
      {name: 'Intelligent Recommendations', desc: 'AI-powered suggestions for architecture improvements, performance optimizations, and best practices.'},
      {name: 'Batch Processing', desc: 'Process thousands of context units, code reviews, or analyses in parallel.'},
      {name: 'Custom AI Pipelines', desc: 'Build custom AI pipelines combining multiple agents, tools, and data sources.'},
    ],
  },
  {
    category: 'Support & Services',
    icon: '🤝',
    items: [
      {name: 'Dedicated Account Manager', desc: 'Your personal point of contact for strategic planning, roadmap alignment, and success metrics.'},
      {name: 'Priority Support', desc: '24/7 Slack, email, and phone support with 1-hour response SLA for critical issues.'},
      {name: 'Onboarding Program', desc: 'Structured 30-day onboarding with training sessions, architecture review, and migration support.'},
      {name: 'Custom Integrations', desc: 'Professional services team builds custom integrations with your existing tools and workflows.'},
      {name: 'Quarterly Business Reviews', desc: 'Regular strategy sessions to review usage, ROI, and plan expansion.'},
      {name: 'Training & Certification', desc: 'Team training workshops and developer certification program.'},
    ],
  },
];

export default function EnterprisePage(): ReactNode {
  return (
    <Layout title="Enterprise" description="ContextOS Enterprise — security, compliance, scale, and dedicated support for large organizations.">
      <main>
        {/* ─── Hero ─── */}
        <section className="cos-hero" style={{minHeight: '40vh', padding: '6rem 0 4rem'}}>
          <div className="cos-orb cos-orb--1" />
          <div className="cos-orb cos-orb--2" />
          <div className="cos-hero__content">
            <div className="cos-hero__badge">
              <span className="cos-hero__badge-dot" />
              Enterprise-Grade Platform
            </div>
            <h1 className="cos-hero__title">
              Built for{' '}
              <span className="cos-hero__title-gradient">Enterprise Scale</span>
            </h1>
            <p className="cos-hero__subtitle">
              Security, compliance, unlimited scale, and dedicated support. 
              ContextOS Enterprise is designed for organizations that demand the best.
            </p>
            <div className="cos-hero__actions">
              <Link className="cos-btn cos-btn--cta" to="/docs">
                📞 Contact Sales
              </Link>
              <Link className="cos-btn cos-btn--secondary" to="/pricing">
                💎 Compare Plans
              </Link>
            </div>
          </div>
        </section>

        {/* ─── Stats ─── */}
        <section className="cos-section" style={{paddingBottom: 0}}>
          <div className="container">
            <div className="cos-stats-row">
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">99.99%</div>
                <div className="cos-stat-item__label">Uptime SLA</div>
              </div>
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">SOC 2</div>
                <div className="cos-stat-item__label">Compliant</div>
              </div>
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">&lt;15min</div>
                <div className="cos-stat-item__label">Response SLA</div>
              </div>
              <div className="cos-stat-item">
                <div className="cos-stat-item__value">∞</div>
                <div className="cos-stat-item__label">AI Tasks</div>
              </div>
            </div>
          </div>
        </section>

        {/* ─── Feature Categories ─── */}
        {enterpriseFeatures.map((category, idx) => (
          <section key={category.category} className={`cos-section ${idx % 2 ? 'cos-section--alt' : ''}`}>
            <div className="container">
              <div className="cos-section__header">
                <span className="cos-section__eyebrow">{category.icon} {category.category}</span>
                <Heading as="h2" className="cos-section__title">{category.category}</Heading>
              </div>
              <div className="cos-feature-grid">
                {category.items.map((item) => (
                  <div key={item.name} className="cos-feature-card">
                    <div className="cos-feature-card__title">{item.name}</div>
                    <p className="cos-feature-card__description">{item.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ))}

        {/* ─── Enterprise Onboarding ─── */}
        <section className="cos-section">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🚀 Onboarding</span>
              <Heading as="h2" className="cos-section__title">30-Day Enterprise Onboarding</Heading>
              <p className="cos-section__description">
                Structured onboarding program to ensure your team is productive from day one.
              </p>
            </div>
            <div className="cos-steps-grid">
              <div className="cos-step">
                <h3 className="cos-step__title">Week 1: Setup</h3>
                <p className="cos-step__description">
                  Infrastructure provisioning, SSO configuration, user migration, and initial context import.
                </p>
              </div>
              <div className="cos-step">
                <h3 className="cos-step__title">Week 2: Training</h3>
                <p className="cos-step__description">
                  Team training workshops on platform features, CLI usage, SDK integration, and best practices.
                </p>
              </div>
              <div className="cos-step">
                <h3 className="cos-step__title">Week 3: Integration</h3>
                <p className="cos-step__description">
                  Custom integrations with your CI/CD, code review, and project management tools.
                </p>
              </div>
              <div className="cos-step">
                <h3 className="cos-step__title">Week 4: Optimize</h3>
                <p className="cos-step__description">
                  Performance tuning, workflow automation setup, and success metrics review.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ─── CTA ─── */}
        <section className="cos-cta">
          <div className="cos-cta__content">
            <h2 className="cos-cta__title">Ready for Enterprise?</h2>
            <p className="cos-cta__description">
              Talk to our enterprise team and get a customized plan for your organization.
            </p>
            <div className="cos-hero__actions">
              <Link className="cos-btn cos-btn--cta" to="/docs" id="enterprise-cta">
                📞 Contact Sales
              </Link>
              <Link className="cos-btn cos-btn--secondary" to="/pricing" id="enterprise-pricing-cta">
                💎 View Pricing
              </Link>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
