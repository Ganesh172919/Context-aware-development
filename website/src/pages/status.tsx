import type {ReactNode} from 'react';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import Link from '@docusaurus/Link';

const services = [
  {name: 'API Gateway', status: 'operational', uptime: '99.99%', responseTime: '12ms'},
  {name: 'AI Agent Pool', status: 'operational', uptime: '99.97%', responseTime: '45ms'},
  {name: 'Authentication Service', status: 'operational', uptime: '99.99%', responseTime: '8ms'},
  {name: 'Database Cluster', status: 'operational', uptime: '99.99%', responseTime: '3ms'},
  {name: 'Cache Layer (Redis)', status: 'operational', uptime: '100%', responseTime: '1ms'},
  {name: 'Job Queue Processor', status: 'operational', uptime: '99.98%', responseTime: '8ms'},
  {name: 'Event Streaming', status: 'operational', uptime: '99.99%', responseTime: '5ms'},
  {name: 'Search Engine', status: 'operational', uptime: '99.95%', responseTime: '18ms'},
  {name: 'Webhook Delivery', status: 'operational', uptime: '99.97%', responseTime: '22ms'},
  {name: 'GraphQL Endpoint', status: 'operational', uptime: '99.98%', responseTime: '15ms'},
  {name: 'Billing Service', status: 'operational', uptime: '99.99%', responseTime: '10ms'},
  {name: 'Plugin Marketplace', status: 'operational', uptime: '99.96%', responseTime: '25ms'},
  {name: 'Telemetry Collector', status: 'operational', uptime: '99.99%', responseTime: '4ms'},
  {name: 'Health Check Engine', status: 'operational', uptime: '100%', responseTime: '2ms'},
];

const incidents: Array<{date: string; title: string; status: string; description: string}> = [
  {
    date: '2026-02-25',
    title: 'Brief API latency spike',
    status: 'resolved',
    description: 'A traffic spike caused temporary 200ms latency increase for 5 minutes. Auto-scaling resolved within SLA.',
  },
  {
    date: '2026-02-18',
    title: 'Scheduled database maintenance',
    status: 'completed',
    description: 'PostgreSQL cluster maintenance with zero-downtime migration. All data replicated across 3 regions.',
  },
  {
    date: '2026-02-10',
    title: 'Plugin marketplace temporary unavailability',
    status: 'resolved',
    description: 'CDN cache invalidation caused 2-minute downtime for plugin assets. Resolved with CDN config update.',
  },
];

const uptimeHistory = [
  {month: 'Sep', uptime: 99.99},
  {month: 'Oct', uptime: 99.98},
  {month: 'Nov', uptime: 99.99},
  {month: 'Dec', uptime: 100},
  {month: 'Jan', uptime: 99.99},
  {month: 'Feb', uptime: 99.98},
];

export default function StatusPage(): ReactNode {
  const allOperational = services.every((s) => s.status === 'operational');

  return (
    <Layout title="Platform Status" description="Real-time status of all ContextOS platform services and historical uptime data.">
      <main>
        {/* ─── Header ─── */}
        <section className="cos-hero" style={{minHeight: '25vh', padding: '4rem 0 3rem'}}>
          <div className="cos-orb cos-orb--1" />
          <div className="cos-hero__content">
            <h1 className="cos-hero__title" style={{fontSize: 'clamp(1.75rem, 4vw, 3rem)'}}>
              Platform{' '}
              <span className="cos-hero__title-gradient">Status</span>
            </h1>
            <div style={{
              display: 'inline-flex', alignItems: 'center', gap: '0.75rem',
              padding: '0.75rem 1.5rem', borderRadius: 'var(--cos-radius-full)',
              background: allOperational ? 'rgba(16,185,129,0.15)' : 'rgba(245,158,11,0.15)',
              border: `1px solid ${allOperational ? 'rgba(16,185,129,0.3)' : 'rgba(245,158,11,0.3)'}`,
              marginTop: '1rem',
            }}>
              <span style={{
                width: 10, height: 10, borderRadius: '50%',
                background: allOperational ? 'var(--cos-success)' : 'var(--cos-warning)',
                animation: 'cos-pulse 2s ease-in-out infinite',
              }} />
              <span style={{color: '#fff', fontWeight: 700, fontSize: '1rem'}}>
                {allOperational ? 'All Systems Operational' : 'Partial Degradation'}
              </span>
            </div>
          </div>
        </section>

        {/* ─── Service Status ─── */}
        <section className="cos-section">
          <div className="container">
            <div className="cos-section__header">
              <Heading as="h2" className="cos-section__title">Service Status</Heading>
            </div>
            <div className="cos-table-wrapper" style={{maxWidth: 900, margin: '0 auto'}}>
              <table>
                <thead>
                  <tr>
                    <th>Service</th>
                    <th style={{textAlign: 'center'}}>Status</th>
                    <th style={{textAlign: 'center'}}>Response Time</th>
                    <th style={{textAlign: 'center'}}>Uptime (30d)</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((svc) => (
                    <tr key={svc.name}>
                      <td style={{fontWeight: 600}}>{svc.name}</td>
                      <td style={{textAlign: 'center'}}>
                        <span className={`cos-badge cos-badge--${svc.status === 'operational' ? 'success' : 'warning'}`}>
                          ● {svc.status}
                        </span>
                      </td>
                      <td style={{textAlign: 'center', fontFamily: 'var(--cos-font-mono)', fontSize: '0.8125rem'}}>
                        {svc.responseTime}
                      </td>
                      <td style={{textAlign: 'center', fontWeight: 600, color: 'var(--cos-success)'}}>
                        {svc.uptime}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* ─── Uptime History ─── */}
        <section className="cos-section cos-section--alt">
          <div className="container">
            <div className="cos-section__header">
              <Heading as="h2" className="cos-section__title">Uptime History (6 Months)</Heading>
            </div>
            <div style={{display: 'flex', alignItems: 'flex-end', gap: '1rem', height: 160, maxWidth: 500, margin: '0 auto'}}>
              {uptimeHistory.map((m) => {
                const h = ((m.uptime - 99.9) / 0.1) * 100;
                return (
                  <div key={m.month} style={{flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem'}}>
                    <span style={{fontSize: '0.6875rem', fontWeight: 600}}>{m.uptime}%</span>
                    <div style={{
                      width: '100%', height: `${Math.max(h, 10)}%`, borderRadius: '4px 4px 0 0',
                      background: m.uptime >= 99.99 ? 'var(--cos-success)' : 'var(--cos-warning)',
                      minHeight: 20,
                    }} />
                    <span style={{fontSize: '0.6875rem', color: 'var(--cos-gray-400)'}}>{m.month}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ─── Incident History ─── */}
        <section className="cos-section">
          <div className="container">
            <div className="cos-section__header">
              <Heading as="h2" className="cos-section__title">Recent Incidents</Heading>
            </div>
            <div style={{maxWidth: 720, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1rem'}}>
              {incidents.map((inc) => (
                <div key={inc.date} className="cos-api-card">
                  <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem'}}>
                    <span style={{fontWeight: 700}}>{inc.title}</span>
                    <span className={`cos-badge cos-badge--${inc.status === 'resolved' ? 'success' : 'primary'}`}>
                      {inc.status}
                    </span>
                  </div>
                  <p style={{fontSize: '0.875rem', color: 'var(--cos-gray-500)', margin: 0}}>
                    {inc.description}
                  </p>
                  <span style={{fontSize: '0.75rem', color: 'var(--cos-gray-400)', marginTop: '0.375rem', display: 'block'}}>
                    {inc.date}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ─── CTA ─── */}
        <section className="cos-cta">
          <div className="cos-cta__content">
            <h2 className="cos-cta__title">Subscribe to Status Updates</h2>
            <p className="cos-cta__description">
              Get notified about incidents, maintenance, and service status changes.
            </p>
            <div className="cos-hero__actions">
              <Link className="cos-btn cos-btn--cta" to="/docs">
                📬 Subscribe
              </Link>
              <Link className="cos-btn cos-btn--secondary" to="/dashboard">
                📊 Full Dashboard
              </Link>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
