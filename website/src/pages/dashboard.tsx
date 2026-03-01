import type {ReactNode} from 'react';
import {useState} from 'react';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';

/* ─── Mock Data for Dashboard Demo ─── */
const revenueData = [
  {month: 'Sep', value: 12400}, {month: 'Oct', value: 18700},
  {month: 'Nov', value: 24100}, {month: 'Dec', value: 31500},
  {month: 'Jan', value: 38900}, {month: 'Feb', value: 47200},
];

const topModules = [
  {name: 'AI Agent Orchestrator', usage: 94, tasks: '12.4K'},
  {name: 'Code Generation Engine', usage: 87, tasks: '9.8K'},
  {name: 'API Gateway', usage: 82, tasks: '1.2M calls'},
  {name: 'Billing Pipeline', usage: 71, tasks: '3.1K txns'},
  {name: 'Feature Flag Engine', usage: 65, tasks: '890 flags'},
];

const recentActivity = [
  {time: '2 min ago', event: 'AI Agent completed 47 code generation tasks', type: 'success'},
  {time: '5 min ago', event: 'New enterprise onboarding: Acme Corp (50 seats)', type: 'info'},
  {time: '12 min ago', event: 'Revenue milestone: $47.2K MRR achieved', type: 'success'},
  {time: '18 min ago', event: 'Auto-scaled API gateway to 8 replicas (traffic spike)', type: 'warning'},
  {time: '23 min ago', event: 'Security scan completed: 0 vulnerabilities detected', type: 'success'},
  {time: '31 min ago', event: 'Plugin marketplace: 3 new plugins published', type: 'info'},
  {time: '45 min ago', event: 'Database migration #42 applied successfully', type: 'success'},
  {time: '1 hr ago', event: 'Rate limiter triggered for API key ak_*****f3d2', type: 'warning'},
];

const systemHealth = [
  {service: 'API Gateway', status: 'healthy', latency: '12ms', uptime: '99.99%'},
  {service: 'AI Agent Pool', status: 'healthy', latency: '45ms', uptime: '99.97%'},
  {service: 'Database Cluster', status: 'healthy', latency: '3ms', uptime: '99.99%'},
  {service: 'Cache Layer', status: 'healthy', latency: '1ms', uptime: '100%'},
  {service: 'Job Queue', status: 'healthy', latency: '8ms', uptime: '99.98%'},
  {service: 'Event Streaming', status: 'healthy', latency: '5ms', uptime: '99.99%'},
  {service: 'Search Engine', status: 'healthy', latency: '18ms', uptime: '99.95%'},
  {service: 'Webhook Service', status: 'healthy', latency: '22ms', uptime: '99.97%'},
];

type TabId = 'overview' | 'revenue' | 'health' | 'activity';

export default function DashboardPage(): ReactNode {
  const [activeTab, setActiveTab] = useState<TabId>('overview');

  return (
    <Layout title="Platform Dashboard" description="Real-time platform monitoring, revenue analytics, system health, and activity feed.">
      <main style={{background: 'var(--cos-gray-950)', minHeight: '100vh', color: '#fff'}}>
        <div className="container" style={{paddingTop: '2rem', paddingBottom: '4rem'}}>
          {/* ─── Dashboard Header ─── */}
          <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem'}}>
            <div>
              <Heading as="h1" style={{color: '#fff', marginBottom: '0.25rem', fontSize: '1.75rem'}}>
                Platform Dashboard
              </Heading>
              <p style={{color: 'var(--cos-gray-400)', fontSize: '0.875rem', margin: 0}}>
                Real-time monitoring for ContextOS SaaS Platform
              </p>
            </div>
            <div className="cos-status-bar" style={{margin: 0}}>
              <div className="cos-status-bar__indicator">
                <span className="cos-status-bar__dot" />
                All Systems Operational
              </div>
            </div>
          </div>

          {/* ─── Tab Navigation ─── */}
          <div className="cos-playground-card__toolbar" style={{marginBottom: '1.5rem', borderColor: 'rgba(255,255,255,0.06)', paddingBottom: '1rem', borderBottom: '1px solid rgba(255,255,255,0.06)'}}>
            <div className="cos-playground-card__tabs">
              {(['overview', 'revenue', 'health', 'activity'] as const).map((tab) => (
                <button
                  key={tab}
                  className={`cos-playground-card__tab ${activeTab === tab ? 'cos-playground-card__tab--active' : ''}`}
                  onClick={() => setActiveTab(tab)}
                  id={`dashboard-tab-${tab}`}
                >
                  {tab === 'overview' && '📊 '}
                  {tab === 'revenue' && '💰 '}
                  {tab === 'health' && '💚 '}
                  {tab === 'activity' && '📋 '}
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {/* ─── Tab Content ─── */}
          {activeTab === 'overview' && <OverviewTab />}
          {activeTab === 'revenue' && <RevenueTab />}
          {activeTab === 'health' && <HealthTab />}
          {activeTab === 'activity' && <ActivityTab />}
        </div>
      </main>
    </Layout>
  );
}

function OverviewTab(): ReactNode {
  return (
    <>
      <div className="cos-metric-grid">
        <DashMetric label="Monthly Revenue" value="$47.2K" trend="+23.5%" up />
        <DashMetric label="Active Users" value="12,847" trend="+18.2%" up />
        <DashMetric label="API Calls / hr" value="1.2M" trend="+31.7%" up />
        <DashMetric label="Avg Latency" value="42ms" trend="-12.3%" up />
      </div>
      <div className="cos-metric-grid" style={{marginTop: '1rem'}}>
        <DashMetric label="AI Tasks Today" value="2,156" trend="+127" up />
        <DashMetric label="Context Units" value="8,432" trend="+45" up />
        <DashMetric label="Code Coverage" value="94.7%" trend="+1.2%" up />
        <DashMetric label="Active Plugins" value="47" trend="+3 new" up />
      </div>

      {/* Two-column layout */}
      <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', marginTop: '1.5rem'}}>
        {/* Revenue Chart (Simplified Bar) */}
        <DashPanel title="Revenue Trend (6 Months)">
          <div style={{display: 'flex', alignItems: 'flex-end', gap: '0.5rem', height: 180}}>
            {revenueData.map((d) => {
              const maxVal = Math.max(...revenueData.map(r => r.value));
              const pct = (d.value / maxVal) * 100;
              return (
                <div key={d.month} style={{flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.375rem'}}>
                  <span style={{fontSize: '0.625rem', color: 'var(--cos-gray-400)'}}>${(d.value / 1000).toFixed(1)}K</span>
                  <div style={{
                    width: '100%', height: `${pct}%`, borderRadius: '4px 4px 0 0',
                    background: 'linear-gradient(to top, #6366f1, #818cf8)',
                    minHeight: 8,
                    transition: 'height 0.5s ease',
                  }} />
                  <span style={{fontSize: '0.6875rem', color: 'var(--cos-gray-400)'}}>{d.month}</span>
                </div>
              );
            })}
          </div>
        </DashPanel>

        {/* Top Modules */}
        <DashPanel title="Top Platform Modules">
          <div style={{display: 'flex', flexDirection: 'column', gap: '0.75rem'}}>
            {topModules.map((mod) => (
              <div key={mod.name}>
                <div style={{display: 'flex', justifyContent: 'space-between', fontSize: '0.8125rem', marginBottom: '0.25rem'}}>
                  <span style={{fontWeight: 600}}>{mod.name}</span>
                  <span style={{color: 'var(--cos-gray-400)'}}>{mod.tasks}</span>
                </div>
                <div style={{height: 6, borderRadius: 3, background: 'rgba(99,102,241,0.15)'}}>
                  <div style={{
                    height: '100%', borderRadius: 3, width: `${mod.usage}%`,
                    background: 'linear-gradient(90deg, #6366f1, #06b6d4)',
                    transition: 'width 0.5s ease',
                  }} />
                </div>
              </div>
            ))}
          </div>
        </DashPanel>
      </div>

      {/* Recent Activity Preview */}
      <DashPanel title="Recent Activity" style={{marginTop: '1.5rem'}}>
        <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
          {recentActivity.slice(0, 5).map((item, idx) => (
            <ActivityItem key={idx} {...item} />
          ))}
        </div>
      </DashPanel>
    </>
  );
}

function RevenueTab(): ReactNode {
  return (
    <>
      <div className="cos-metric-grid">
        <DashMetric label="MRR" value="$47,200" trend="+23.5%" up />
        <DashMetric label="ARR" value="$566,400" trend="+23.5%" up />
        <DashMetric label="Churn Rate" value="1.2%" trend="-0.3%" up />
        <DashMetric label="LTV" value="$2,890" trend="+18%" up />
      </div>
      <div className="cos-metric-grid" style={{marginTop: '1rem'}}>
        <DashMetric label="Free Users" value="9,847" trend="+520" up />
        <DashMetric label="Pro Subscribers" value="2,845" trend="+145" up />
        <DashMetric label="Enterprise" value="155" trend="+12" up />
        <DashMetric label="Conversion Rate" value="24.7%" trend="+2.1%" up />
      </div>

      {/* Revenue Chart */}
      <DashPanel title="Revenue Growth" style={{marginTop: '1.5rem'}}>
        <div style={{display: 'flex', alignItems: 'flex-end', gap: '0.75rem', height: 220}}>
          {revenueData.map((d) => {
            const maxVal = Math.max(...revenueData.map(r => r.value));
            const pct = (d.value / maxVal) * 100;
            return (
              <div key={d.month} style={{flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem'}}>
                <span style={{fontSize: '0.75rem', fontWeight: 600, color: '#fff'}}>${(d.value / 1000).toFixed(1)}K</span>
                <div style={{
                  width: '100%', height: `${pct}%`, borderRadius: '6px 6px 0 0',
                  background: 'linear-gradient(to top, #10b981, #06b6d4)',
                  minHeight: 8,
                }} />
                <span style={{fontSize: '0.75rem', color: 'var(--cos-gray-400)'}}>{d.month}</span>
              </div>
            );
          })}
        </div>
      </DashPanel>

      {/* Subscription Breakdown */}
      <div style={{display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.5rem', marginTop: '1.5rem'}}>
        <DashPanel title="Free Tier">
          <div style={{fontSize: '2rem', fontWeight: 800, marginBottom: '0.5rem'}}>9,847</div>
          <div style={{fontSize: '0.8125rem', color: 'var(--cos-gray-400)'}}>76.6% of total users</div>
          <div style={{fontSize: '0.75rem', color: 'var(--cos-success)', marginTop: '0.25rem'}}>↑ 520 this month</div>
        </DashPanel>
        <DashPanel title="Pro Tier">
          <div style={{fontSize: '2rem', fontWeight: 800, marginBottom: '0.5rem', background: 'var(--cos-gradient-primary)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent'}}>2,845</div>
          <div style={{fontSize: '0.8125rem', color: 'var(--cos-gray-400)'}}>$139,405 / month</div>
          <div style={{fontSize: '0.75rem', color: 'var(--cos-success)', marginTop: '0.25rem'}}>↑ 145 this month</div>
        </DashPanel>
        <DashPanel title="Enterprise Tier">
          <div style={{fontSize: '2rem', fontWeight: 800, marginBottom: '0.5rem', color: '#f59e0b'}}>155</div>
          <div style={{fontSize: '0.8125rem', color: 'var(--cos-gray-400)'}}>$330,750 / month (avg $2,134/seat)</div>
          <div style={{fontSize: '0.75rem', color: 'var(--cos-success)', marginTop: '0.25rem'}}>↑ 12 this month</div>
        </DashPanel>
      </div>
    </>
  );
}

function HealthTab(): ReactNode {
  return (
    <>
      <div className="cos-metric-grid">
        <DashMetric label="Overall Health" value="100%" trend="All systems go" up />
        <DashMetric label="Avg Latency" value="14ms" trend="-8% from last week" up />
        <DashMetric label="Error Rate" value="0.02%" trend="-0.01%" up />
        <DashMetric label="Throughput" value="28K/s" trend="+15%" up />
      </div>

      <DashPanel title="Service Health" style={{marginTop: '1.5rem'}}>
        <div className="cos-table-wrapper" style={{borderColor: 'rgba(99,102,241,0.1)'}}>
          <table>
            <thead>
              <tr>
                <th style={{background: 'rgba(30,41,59,0.8)', color: 'var(--cos-gray-400)', borderBottomColor: 'rgba(99,102,241,0.1)'}}>Service</th>
                <th style={{background: 'rgba(30,41,59,0.8)', color: 'var(--cos-gray-400)', borderBottomColor: 'rgba(99,102,241,0.1)', textAlign: 'center'}}>Status</th>
                <th style={{background: 'rgba(30,41,59,0.8)', color: 'var(--cos-gray-400)', borderBottomColor: 'rgba(99,102,241,0.1)', textAlign: 'center'}}>Latency</th>
                <th style={{background: 'rgba(30,41,59,0.8)', color: 'var(--cos-gray-400)', borderBottomColor: 'rgba(99,102,241,0.1)', textAlign: 'center'}}>Uptime (30d)</th>
              </tr>
            </thead>
            <tbody>
              {systemHealth.map((svc) => (
                <tr key={svc.service}>
                  <td style={{fontWeight: 600, borderBottomColor: 'rgba(255,255,255,0.04)'}}>{svc.service}</td>
                  <td style={{textAlign: 'center', borderBottomColor: 'rgba(255,255,255,0.04)'}}>
                    <span className="cos-badge cos-badge--success">● {svc.status}</span>
                  </td>
                  <td style={{textAlign: 'center', color: 'var(--cos-gray-300)', borderBottomColor: 'rgba(255,255,255,0.04)'}}>{svc.latency}</td>
                  <td style={{textAlign: 'center', color: 'var(--cos-success)', fontWeight: 600, borderBottomColor: 'rgba(255,255,255,0.04)'}}>{svc.uptime}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DashPanel>
    </>
  );
}

function ActivityTab(): ReactNode {
  return (
    <DashPanel title="Activity Feed">
      <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
        {recentActivity.map((item, idx) => (
          <ActivityItem key={idx} {...item} />
        ))}
      </div>
    </DashPanel>
  );
}

/* ─── Reusable Sub-Components ─── */

function DashMetric({label, value, trend, up}: {label: string; value: string; trend: string; up: boolean}): ReactNode {
  return (
    <div className="cos-metric-card">
      <div className="cos-metric-card__label">{label}</div>
      <div className="cos-metric-card__value">{value}</div>
      <div className={`cos-metric-card__trend cos-metric-card__trend--${up ? 'up' : 'down'}`}>
        {up ? '↑' : '↓'} {trend}
      </div>
    </div>
  );
}

function DashPanel({title, children, style}: {title: string; children: ReactNode; style?: React.CSSProperties}): ReactNode {
  return (
    <div style={{
      padding: '1.5rem', borderRadius: 'var(--cos-radius-xl)',
      background: 'rgba(30, 41, 59, 0.6)', border: '1px solid rgba(99, 102, 241, 0.1)',
      ...style,
    }}>
      <div style={{fontSize: '0.875rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--cos-gray-400)', marginBottom: '1rem'}}>
        {title}
      </div>
      {children}
    </div>
  );
}

function ActivityItem({time, event, type}: {time: string; event: string; type: string}): ReactNode {
  const colors: Record<string, string> = {success: 'var(--cos-success)', warning: 'var(--cos-warning)', info: 'var(--cos-info)'};
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '0.75rem',
      padding: '0.5rem 0.75rem', borderRadius: 'var(--cos-radius-md)',
      background: 'rgba(255,255,255,0.02)',
    }}>
      <div style={{width: 8, height: 8, borderRadius: '50%', background: colors[type] ?? 'var(--cos-gray-400)', flexShrink: 0}} />
      <span style={{flex: 1, fontSize: '0.8125rem', color: 'var(--cos-gray-300)'}}>{event}</span>
      <span style={{fontSize: '0.6875rem', color: 'var(--cos-gray-500)', whiteSpace: 'nowrap'}}>{time}</span>
    </div>
  );
}
