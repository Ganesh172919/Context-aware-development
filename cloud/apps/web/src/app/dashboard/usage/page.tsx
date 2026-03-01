import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';

export const dynamic = 'force-dynamic';

type UsageRow = {
  endpoint: string;
  status_code: number;
  ts_bucket: string;
  count: number;
};

function monthBucketUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

function add(map: Map<string, number>, key: string, value: number): void {
  map.set(key, (map.get(key) ?? 0) + value);
}

export default async function Page(): Promise<React.ReactNode> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });

  const now = new Date();
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const { data: rows, error } = await supabase
    .from('usage_counters_hourly')
    .select('endpoint,status_code,ts_bucket,count')
    .eq('org_id', org.id)
    .gte('ts_bucket', since.toISOString())
    .order('ts_bucket', { ascending: false })
    .limit(2000);
  if (error) throw new Error(error.message);

  const usageRows = (rows ?? []) as unknown as UsageRow[];

  const byEndpoint = new Map<string, number>();
  const byStatusFamily = new Map<string, number>();

  let total = 0;
  let errors4xx = 0;
  let errors5xx = 0;

  for (const row of usageRows) {
    const count = Number(row.count ?? 0);
    const statusCode = Number(row.status_code ?? 0);
    total += count;
    add(byEndpoint, row.endpoint ?? 'unknown', count);

    const family = statusCode >= 500 ? '5xx' : statusCode >= 400 ? '4xx' : '2xx/3xx';
    add(byStatusFamily, family, count);

    if (statusCode >= 500) errors5xx += count;
    else if (statusCode >= 400) errors4xx += count;
  }

  const monthBucket = monthBucketUtc(now);
  const { data: monthlyUsage } = await supabase
    .from('api_monthly_counters')
    .select('count,month_bucket')
    .eq('org_id', org.id)
    .eq('month_bucket', monthBucket)
    .maybeSingle();

  const topEndpoints = [...byEndpoint.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Usage</h1>
        <Link className="btn" href="/dashboard/billing">
          Billing
        </Link>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Summary</h2>
        <div className="muted">
          <div>
            last 24h requests: <code>{total}</code>
          </div>
          <div>
            4xx: <code>{errors4xx}</code> · 5xx: <code>{errors5xx}</code>
          </div>
          <div style={{ height: 8 }} />
          <div>
            this month ({monthBucket}): <code>{monthlyUsage?.count ?? 0}</code> requests
          </div>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Top endpoints (24h)</h2>
        {topEndpoints.length === 0 ? (
          <p className="muted">No usage yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {topEndpoints.map(([endpoint, count]) => (
              <li key={endpoint}>
                <code>{endpoint}</code> — <span className="muted">{count}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Status families (24h)</h2>
        <div className="muted">
          {[...byStatusFamily.entries()]
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([family, count]) => (
              <div key={family}>
                {family}: <code>{count}</code>
              </div>
            ))}
        </div>
      </div>
    </main>
  );
}
