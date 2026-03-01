import type {ReactNode} from 'react';
import {useState} from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';

const tiers = [
  {
    id: 'free',
    name: 'Free',
    price: {monthly: '$0', annual: '$0'},
    suffix: '/forever',
    description: 'Perfect for individual developers exploring context-aware development.',
    features: [
      {text: '5 Context Units', included: true},
      {text: 'Basic AI Agent — 100 tasks/mo', included: true},
      {text: 'CLI Access', included: true},
      {text: 'Local-first Storage', included: true},
      {text: 'Community Support', included: true},
      {text: 'Single User', included: true},
      {text: 'Basic Retrieval Engine', included: true},
      {text: 'Cloud Sync', included: false},
      {text: 'Plugin Marketplace', included: false},
      {text: 'API Access', included: false},
    ],
    cta: 'Start Free',
    ctaLink: '/docs',
    featured: false,
  },
  {
    id: 'pro',
    name: 'Pro',
    price: {monthly: '$49', annual: '$39'},
    suffix: '/mo',
    description: 'For professional teams building production-grade applications.',
    features: [
      {text: 'Unlimited Context Units', included: true},
      {text: 'Advanced AI Agent — 10K tasks/mo', included: true},
      {text: 'Full CLI + SDK Access', included: true},
      {text: 'Cloud Sync & Encrypted Backup', included: true},
      {text: 'Priority Email Support', included: true},
      {text: 'Up to 25 Team Members', included: true},
      {text: 'Advanced Retrieval + Semantic Search', included: true},
      {text: 'Plugin Marketplace Access', included: true},
      {text: 'Full REST + GraphQL API', included: true},
      {text: 'Revenue & Usage Analytics', included: true},
      {text: 'Custom Webhooks', included: true},
      {text: 'Feature Flags', included: true},
    ],
    cta: 'Start 14-Day Trial',
    ctaLink: '/docs',
    featured: true,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    price: {monthly: 'Custom', annual: 'Custom'},
    suffix: '',
    description: 'For organizations requiring maximum control, compliance, and scale.',
    features: [
      {text: 'Everything in Pro', included: true},
      {text: 'Unlimited AI Agent Tasks', included: true},
      {text: 'Unlimited Team Members', included: true},
      {text: 'Dedicated Support & SLA', included: true},
      {text: 'Multi-Tenant Isolation', included: true},
      {text: 'SSO / SAML / OIDC', included: true},
      {text: 'RBAC with Custom Roles', included: true},
      {text: 'On-Premise / Air-Gapped Deployment', included: true},
      {text: 'Custom Integrations & Plugins', included: true},
      {text: 'SLA 99.99% Uptime', included: true},
      {text: 'Audit Logging & Compliance', included: true},
      {text: 'Dedicated Account Manager', included: true},
    ],
    cta: 'Contact Sales',
    ctaLink: '/docs',
    featured: false,
  },
];

const faqs = [
  {
    q: 'Can I switch plans at any time?',
    a: 'Yes! Upgrade or downgrade seamlessly. Prorated billing adjusts automatically. No lock-in contracts.',
  },
  {
    q: 'What happens when I exceed my AI task limit?',
    a: 'Tasks are throttled but never deleted. You can purchase additional task packs or upgrade your plan instantly.',
  },
  {
    q: 'Is there a free trial for Pro?',
    a: 'Absolutely. Every Pro plan includes a 14-day free trial with full functionality. No credit card required to start.',
  },
  {
    q: 'How does enterprise pricing work?',
    a: 'Enterprise plans are custom-scoped based on user count, SLAs, deployment model, and support level. Contact our sales team for a tailored quote.',
  },
  {
    q: 'Are context units persistent and portable?',
    a: 'Yes. Context units are stored as validated YAML-in-Markdown files that you own. Export anytime, no vendor lock-in.',
  },
  {
    q: 'What payment methods do you accept?',
    a: 'We accept all major credit cards, wire transfers for enterprise, and support invoicing for annual plans.',
  },
];

const addons = [
  {name: 'AI Task Pack', price: '$29', unit: '/ 5K tasks', description: 'Additional AI agent tasks for heavy automation workflows.'},
  {name: 'Dedicated Support', price: '$199', unit: '/ month', description: 'Dedicated Slack channel with 1-hour response SLA.'},
  {name: 'Custom Plugin Dev', price: '$999', unit: '/ plugin', description: 'Professional services to build custom platform plugins.'},
  {name: 'Training Workshop', price: '$1,499', unit: '/ session', description: 'Live team training on ContextOS architecture and best practices.'},
];

export default function PricingPage(): ReactNode {
  const [annual, setAnnual] = useState(false);

  return (
    <Layout title="Pricing" description="ContextOS pricing plans — Free, Pro, and Enterprise tiers for teams of every size.">
      <main>
        {/* ─── Hero ─── */}
        <section className="cos-hero" style={{minHeight: '40vh', padding: '6rem 0 4rem'}}>
          <div className="cos-orb cos-orb--1" />
          <div className="cos-orb cos-orb--2" />
          <div className="cos-hero__content">
            <div className="cos-hero__badge">
              <span className="cos-hero__badge-dot" />
              No Credit Card Required
            </div>
            <h1 className="cos-hero__title">
              Simple, Transparent{' '}
              <span className="cos-hero__title-gradient">Pricing</span>
            </h1>
            <p className="cos-hero__subtitle">
              Start free, scale to enterprise. Pay only for what you use.
            </p>
            {/* Billing Toggle */}
            <div style={{display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem'}}>
              <span style={{color: annual ? 'rgba(255,255,255,0.5)' : '#fff', fontWeight: 600, fontSize: '0.875rem'}}>Monthly</span>
              <button
                onClick={() => setAnnual(!annual)}
                style={{
                  width: 48, height: 26, borderRadius: 13, border: 'none',
                  background: annual ? 'var(--cos-primary)' : 'rgba(255,255,255,0.2)',
                  cursor: 'pointer', position: 'relative', transition: 'background 0.2s',
                }}
                aria-label="Toggle annual billing"
                id="pricing-billing-toggle"
              >
                <span style={{
                  position: 'absolute', top: 3, left: annual ? 25 : 3,
                  width: 20, height: 20, borderRadius: '50%', background: '#fff',
                  transition: 'left 0.2s',
                }} />
              </button>
              <span style={{color: annual ? '#fff' : 'rgba(255,255,255,0.5)', fontWeight: 600, fontSize: '0.875rem'}}>
                Annual <span className="cos-badge cos-badge--success">Save 20%</span>
              </span>
            </div>
          </div>
        </section>

        {/* ─── Pricing Cards ─── */}
        <section className="cos-section" style={{marginTop: '-3rem'}}>
          <div className="container">
            <div className="cos-pricing-grid">
              {tiers.map((tier) => (
                <div key={tier.id} className={`cos-pricing-card ${tier.featured ? 'cos-pricing-card--featured' : ''}`}>
                  <div className="cos-pricing-card__tier">{tier.name}</div>
                  <div className="cos-pricing-card__price">
                    {annual ? tier.price.annual : tier.price.monthly}
                    <span className="cos-pricing-card__price-suffix">{tier.suffix}</span>
                  </div>
                  <p className="cos-pricing-card__description">{tier.description}</p>
                  <ul className="cos-pricing-card__features">
                    {tier.features.map((f) => (
                      <li key={f.text} className="cos-pricing-card__feature" style={{opacity: f.included ? 1 : 0.4}}>
                        <span className="cos-pricing-card__feature-check">{f.included ? '✓' : '✗'}</span>
                        {f.text}
                      </li>
                    ))}
                  </ul>
                  <Link
                    className={`cos-btn ${tier.featured ? 'cos-btn--primary' : 'cos-btn--outline'}`}
                    to={tier.ctaLink}
                    style={{width: '100%', justifyContent: 'center'}}
                    id={`pricing-cta-${tier.id}`}
                  >
                    {tier.cta}
                  </Link>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ─── Add-ons ─── */}
        <section className="cos-section cos-section--alt">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🧩 Add-ons</span>
              <Heading as="h2" className="cos-section__title">Power-Up Your Plan</Heading>
              <p className="cos-section__description">
                Extend any plan with premium add-ons for specialized needs.
              </p>
            </div>
            <div className="cos-feature-grid" style={{gridTemplateColumns: 'repeat(4, 1fr)'}}>
              {addons.map((addon) => (
                <div key={addon.name} className="cos-feature-card">
                  <div className="cos-feature-card__title">{addon.name}</div>
                  <div style={{fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.25rem'}}>
                    {addon.price}
                    <span style={{fontSize: '0.8125rem', fontWeight: 500, color: 'var(--cos-gray-400)'}}> {addon.unit}</span>
                  </div>
                  <p className="cos-feature-card__description">{addon.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ─── Feature Comparison Table ─── */}
        <section className="cos-section">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">📊 Compare Plans</span>
              <Heading as="h2" className="cos-section__title">Full Feature Comparison</Heading>
            </div>
            <div className="cos-table-wrapper" style={{maxWidth: 900, margin: '0 auto'}}>
              <table>
                <thead>
                  <tr>
                    <th>Feature</th>
                    <th style={{textAlign: 'center'}}>Free</th>
                    <th style={{textAlign: 'center'}}>Pro</th>
                    <th style={{textAlign: 'center'}}>Enterprise</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Context Units', '5', 'Unlimited', 'Unlimited'],
                    ['AI Agent Tasks', '100/mo', '10K/mo', 'Unlimited'],
                    ['Team Members', '1', '25', 'Unlimited'],
                    ['API Access', '—', '✓', '✓'],
                    ['GraphQL API', '—', '✓', '✓'],
                    ['Cloud Sync', '—', '✓', '✓'],
                    ['Plugins', '—', '✓', 'Custom'],
                    ['Webhooks', '—', '✓', '✓'],
                    ['Feature Flags', '—', '✓', '✓'],
                    ['RBAC', '—', '—', '✓'],
                    ['SSO / SAML', '—', '—', '✓'],
                    ['Multi-Tenant', '—', '—', '✓'],
                    ['On-Premise', '—', '—', '✓'],
                    ['SLA', 'Community', '99.9%', '99.99%'],
                    ['Support', 'Community', 'Priority', 'Dedicated'],
                  ].map(([feature, free, pro, enterprise]) => (
                    <tr key={feature}>
                      <td style={{fontWeight: 600}}>{feature}</td>
                      <td style={{textAlign: 'center'}}>{free}</td>
                      <td style={{textAlign: 'center'}}>{pro}</td>
                      <td style={{textAlign: 'center'}}>{enterprise}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* ─── FAQs ─── */}
        <section className="cos-section cos-section--alt">
          <div className="container">
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">❓ FAQ</span>
              <Heading as="h2" className="cos-section__title">Frequently Asked Questions</Heading>
            </div>
            <div style={{maxWidth: 720, margin: '0 auto'}}>
              {faqs.map((faq) => (
                <details key={faq.q} style={{marginBottom: '1rem'}}>
                  <summary style={{
                    fontWeight: 600, fontSize: '1rem', cursor: 'pointer',
                    padding: '1rem 1.25rem',
                    borderRadius: 'var(--cos-radius-lg)',
                    border: '1px solid var(--cos-gray-200)',
                    background: '#fff',
                  }}>
                    {faq.q}
                  </summary>
                  <p style={{
                    padding: '0.75rem 1.25rem 0.25rem',
                    fontSize: '0.9375rem', lineHeight: 1.7,
                    color: 'var(--cos-gray-500)',
                  }}>
                    {faq.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ─── CTA ─── */}
        <section className="cos-cta">
          <div className="cos-cta__content">
            <h2 className="cos-cta__title">Start Building Today</h2>
            <p className="cos-cta__description">
              No credit card required. Upgrade anytime. Cancel anytime.
            </p>
            <div className="cos-hero__actions">
              <Link className="cos-btn cos-btn--cta" to="/docs" id="pricing-bottom-cta">
                🚀 Get Started Free
              </Link>
              <Link className="cos-btn cos-btn--secondary" to="/docs">
                📖 Documentation
              </Link>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
