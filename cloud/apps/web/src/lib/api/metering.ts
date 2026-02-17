import type { SupabaseClient } from '@supabase/supabase-js';

function utcBucketDate(date: Date, parts: { minute?: boolean; hour?: boolean }): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const hour = date.getUTCHours();
  const minute = date.getUTCMinutes();
  if (parts.minute) return new Date(Date.UTC(year, month, day, hour, minute, 0, 0));
  if (parts.hour) return new Date(Date.UTC(year, month, day, hour, 0, 0, 0));
  return new Date(Date.UTC(year, month, day, 0, 0, 0, 0));
}

export function monthBucketUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

export function minuteBucketIsoUtc(date: Date): string {
  return utcBucketDate(date, { minute: true }).toISOString();
}

export function hourBucketIsoUtc(date: Date): string {
  return utcBucketDate(date, { hour: true }).toISOString();
}

export async function checkRateLimit(options: {
  admin: SupabaseClient;
  scope: string;
  limit: number;
  now?: Date;
}): Promise<{ allowed: boolean; count: number }> {
  const now = options.now ?? new Date();
  const tsBucket = minuteBucketIsoUtc(now);
  const { data, error } = await options.admin.rpc('check_and_increment_rate_limit', {
    scope: options.scope,
    ts_bucket: tsBucket,
    limit: options.limit
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return {
    allowed: Boolean((row as { allowed?: unknown } | null)?.allowed),
    count: Number((row as { count?: unknown } | null)?.count ?? 0)
  };
}

export async function checkMonthlyRequests(options: {
  admin: SupabaseClient;
  orgId: string;
  limit: number;
  now?: Date;
}): Promise<{ allowed: boolean; count: number }> {
  const now = options.now ?? new Date();
  const monthBucket = monthBucketUtc(now);
  const { data, error } = await options.admin.rpc('check_and_increment_monthly_requests', {
    org_id: options.orgId,
    month_bucket: monthBucket,
    limit: options.limit
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return {
    allowed: Boolean((row as { allowed?: unknown } | null)?.allowed),
    count: Number((row as { count?: unknown } | null)?.count ?? 0)
  };
}

export async function incrementHourlyUsage(options: {
  admin: SupabaseClient;
  orgId: string;
  apiKeyId: string;
  endpoint: string;
  statusCode: number;
  now?: Date;
}): Promise<void> {
  const now = options.now ?? new Date();
  const tsBucket = hourBucketIsoUtc(now);
  try {
    await options.admin.rpc('increment_usage_counter_hourly', {
      org_id: options.orgId,
      api_key_id: options.apiKeyId,
      endpoint: options.endpoint,
      status_code: options.statusCode,
      ts_bucket: tsBucket,
      inc: 1
    });
  } catch {
    // Best-effort; metering must never fail requests.
  }
}

export async function pruneBundleVersions(options: {
  admin: SupabaseClient;
  projectId: string;
  keepLast: number;
  keepDays: number;
}): Promise<string[]> {
  const { data, error } = await options.admin.rpc('prune_bundle_versions', {
    project_id: options.projectId,
    keep_last: options.keepLast,
    keep_days: options.keepDays
  });
  if (error) throw new Error(error.message);
  const rows = Array.isArray(data) ? data : [];
  return rows
    .map((row) => String((row as { storage_path?: unknown }).storage_path ?? '').trim())
    .filter((value) => value.length > 0);
}

export async function pruneMetricsSnapshots(options: {
  admin: SupabaseClient;
  projectId: string;
  keepDays: number;
}): Promise<number> {
  const { data, error } = await options.admin.rpc('prune_product_metrics_snapshots', {
    project_id: options.projectId,
    keep_days: options.keepDays
  });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
