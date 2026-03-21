import type {ReactNode} from 'react';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import Link from '@docusaurus/Link';

const roadmapItems = [
  {
    phase: 'Q1 2026',
    status: 'completed',
    title: 'Foundation & Core Platform',
    items: [
      'Core Engine Layer (Service Container, Event Bus, Pipeline)',
      'AI Agent Intelligence (Task Orchestrator, Code Generation)',
      'Authentication & RBAC Engine',
      'Revenue & Billing Infrastructure',
      'API Gateway & Rate Limiting',
      'Observability & Telemetry',
      'Plugin System & Marketplace',
      'Full-text Search Engine',
    ],
  },
  {
    phase: 'Q2 2026',
    status: 'current',
    title: 'Scale & Enterprise Readiness',
    items: [
      'Multi-Tenant Isolation v2 with namespace sharding',
      'GraphQL API with auto-generated schemas',
      'Advanced Revenue Intelligence with churn prediction',
      'Enterprise SSO (SAML, OIDC) integration',
      'Global edge deployment infrastructure',
      'SOC 2 Type II audit completion',
      'Developer certification program launch',
      'Community plugin marketplace v1',
    ],
  },
  {
    phase: 'Q3 2026',
    status: 'planned',
    title: 'AI Intelligence v2',
    items: [
      'Multi-agent collaboration system',
      'Autonomous code review pipeline',
      'Architecture violation auto-detection',
      'Custom model fine-tuning platform',
      'Visual context mapping (drag & drop)',
      'Real-time pair programming with AI',
      'Intelligent test generation from context',
      'Cross-project context sharing',
    ],
  },
  {
    phase: 'Q4 2026',
    status: 'planned',
    title: 'Ecosystem & Marketplace',
    items: [
      'Third-party plugin revenue sharing',
      'White-label platform offering',
      'Mobile companion app (iOS/Android)',
      'VS Code extension v2 with inline AI',
      'GitHub/GitLab native integration',
      'Community-driven template marketplace',
      'Enterprise analytics dashboard v2',
      'Self-service enterprise onboarding',
    ],
  },
];

const communityStats = [
  {value: '12K+', label: 'GitHub Stars'},
  {value: '2.5K+', label: 'Contributors'},
  {value: '150+', label: 'Plugins'},
  {value: '50+', label: 'Countries'},
];

const openSourceProjects = [
  {name: 'context-aware-development', desc: 'Core platform and CLI toolchain', lang: 'TypeScript', stars: '12.4K'},
  {name: 'contextos-vscode', desc: 'VS Code extension for ContextOS', lang: 'TypeScript', stars: '3.2K'},
  {name: 'contextos-sdk', desc: 'Developer SDK and API client', lang: 'TypeScript', stars: '1.8K'},
  {name: 'contextos-plugins', desc: 'Official plugin collection', lang: 'TypeScript', stars: '892'},
  {name: 'contextos-cloud', desc: 'Cloud infrastructure templates', lang: 'HCL/YAML', stars: '645'},
  {name: 'contextos-docs', desc: 'Documentation and tutorials', lang: 'MDX', stars: '412'},
];

export default function CommunityPage(): ReactNode {
  return (
    <Layout title="Community & Roadmap" description="Join the ContextOS community — open source, roadmap, and ecosystem.">
      <main>
        {/* ─── Hero ─── */}
        <section className="cos-hero" style={{minHeight: '35vh', padding: '5rem 0 3rem'}}>
          <div className="cos-orb cos-orb--1" />
          <div className="cos-orb cos-orb--2" />
          <div className="cos-hero__content">
            <div className="cos-hero__badge">
              <span className="cos-hero__badge-dot" />
              Open Source First
            </div>
            <h1 className="cos-hero__title" style={{fontSize: 'clamp(2rem, 5vw, 3.5rem)'}}>
              Community &{' '}
              <span className="cos-hero__title-gradient">Roadmap</span>
            </h1>
            <p className="cos-hero__subtitle">
              ContextOS is built in the open. Join our growing community of developers, 
              contribute to the ecosystem, and help shape the future.
            </p>
            <div className="cos-hero__actions">
              <a className="cos-btn cos-btn--cta" href="https://github.com/Ganesh172919/Context-aware-development">
                🐙 Star on GitHub
              </a>
              <Link className="cos-btn cos-btn--secondary" to="/project/CONTRIBUTING">
                🤝 Contribute
              </Link>
            </div>
          </div>
        </section>

        {/* ─── Community Stats ─── */}
        <section className="cos-section" style={{paddingBottom: 0}}>
          <div className="container">
            <div className="cos-stats-row">
              {communityStats.map((stat) => (
                <div key={stat.label} className="cos-stat-item">
                  <div className="cos-stat-item__value">{stat.value}</div>
                  <div className="cos-stat-item__label">{stat.label}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ─── Product Roadmap ─── */}
        <section className="cos-section">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🗺️ Roadmap</span>
              <Heading as="h2" className="cos-section__title">Product Roadmap 2026</Heading>
              <p className="cos-section__description">
                Our transparent roadmap shows where we've been and where we're going. 
                Community input directly shapes our priorities.
              </p>
            </div>

            <div style={{display: 'flex', flexDirection: 'column', gap: '2rem', maxWidth: 800, margin: '0 auto'}}>
              {roadmapItems.map((phase) => {
                const statusColors: Record<string, string> = {
                  completed: 'var(--cos-success)',
                  current: 'var(--cos-primary)',
                  planned: 'var(--cos-gray-400)',
                };
                const statusLabels: Record<string, string> = {
                  completed: 'Completed',
                  current: 'In Progress',
                  planned: 'Planned',
                };
                return (
                  <div key={phase.phase} style={{
                    padding: '1.5rem 2rem', borderRadius: 'var(--cos-radius-xl)',
                    border: `2px solid ${phase.status === 'current' ? 'var(--cos-primary)' : 'var(--cos-gray-200)'}`,
                    background: phase.status === 'current' ? 'rgba(99,102,241,0.03)' : 'transparent',
                    position: 'relative',
                  }}>
                    <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem'}}>
                      <div>
                        <span style={{fontWeight: 800, fontSize: '1rem'}}>{phase.phase}</span>
                        <span style={{marginLeft: '0.75rem', fontWeight: 600, color: 'var(--cos-gray-500)', fontSize: '0.9375rem'}}>{phase.title}</span>
                      </div>
                      <span className="cos-badge" style={{
                        background: `${statusColors[phase.status]}22`,
                        color: statusColors[phase.status],
                      }}>
                        {statusLabels[phase.status]}
                      </span>
                    </div>
                    <ul style={{margin: 0, paddingLeft: '1.25rem', display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.25rem 1.5rem'}}>
                      {phase.items.map((item) => (
                        <li key={item} style={{fontSize: '0.8125rem', lineHeight: 1.6, color: 'var(--cos-gray-500)'}}>
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ─── Open Source ─── */}
        <section className="cos-section cos-section--alt">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🌟 Open Source</span>
              <Heading as="h2" className="cos-section__title">Open Source Ecosystem</Heading>
              <p className="cos-section__description">
                Our entire platform is open source under the MIT license. Explore, contribute, and build on top.
              </p>
            </div>
            <div className="cos-feature-grid" style={{gridTemplateColumns: 'repeat(3, 1fr)'}}>
              {openSourceProjects.map((proj) => (
                <a
                  key={proj.name}
                  href={`https://github.com/Ganesh172919/${proj.name}`}
                  className="cos-feature-card"
                  style={{textDecoration: 'none', color: 'inherit'}}
                >
                  <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem'}}>
                    <div className="cos-feature-card__title" style={{margin: 0}}>{proj.name}</div>
                    <span style={{fontSize: '0.75rem', color: 'var(--cos-gray-400)'}}>⭐ {proj.stars}</span>
                  </div>
                  <p className="cos-feature-card__description" style={{marginBottom: '0.5rem'}}>{proj.desc}</p>
                  <span className="cos-badge cos-badge--primary">{proj.lang}</span>
                </a>
              ))}
            </div>
          </div>
        </section>

        {/* ─── CTA ─── */}
        <section className="cos-cta">
          <div className="cos-cta__content">
            <h2 className="cos-cta__title">Join the Community</h2>
            <p className="cos-cta__description">
              Star us on GitHub, contribute to the codebase, or build a plugin for the marketplace.
            </p>
            <div className="cos-hero__actions">
              <a className="cos-btn cos-btn--cta" href="https://github.com/Ganesh172919/Context-aware-development">
                🐙 GitHub
              </a>
              <Link className="cos-btn cos-btn--secondary" to="/project/CONTRIBUTING">
                📖 Contributing Guide
              </Link>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
