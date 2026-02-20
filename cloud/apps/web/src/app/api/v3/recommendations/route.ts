export const runtime = 'nodejs';

import { z } from 'zod';
import { monthBucketUtc } from '@/lib/api/usageCost';
import { handleApiV3 } from '@/lib/api/v3Handler';
import { resolveApiRequestUsage, usageRowsToMetricMap } from '@/lib/api/recommendationsMetrics';

type Recommendation = {
  id: string;
  priority: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  action: {
    type: 'upgrade_plan' | 'open_dashboard' | 'create_run' | 'install_plugin';
    path: string;
  };
  evidence: Record<string, unknown>;
};

const QuerySchema = z
  .object({
    limit: z.number().int().min(1).max(20).default(5)
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  return await handleApiV3(request, { endpoint: 'v3.recommendations.list' }, async (ctx) => {
    if (!ctx.entitlements.features.recommendations) {
      return Response.json(
        {
          generated_at: ctx.now.toISOString(),
          recommendations: [
            {
              id: 'upgrade_recommendations',
              priority: 'medium',
              title: 'Enable AI recommendations',
              description:
                'Your current plan does not include recommendation intelligence. Upgrade to unlock next-best-action guidance.',
              action: {
                type: 'upgrade_plan',
                path: '/dashboard/billing'
              },
              evidence: {
                plan: ctx.entitlements.plan,
                feature_recommendations: false
              }
            }
          ] satisfies Recommendation[]
        },
        { status: 200 }
      );
    }

    const url = new URL(request.url);
    const parsed = QuerySchema.safeParse({
      limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined
    });
    if (!parsed.success) return Response.json({ error: 'Invalid query' }, { status: 400 });

    const monthBucket = monthBucketUtc(ctx.now);
    const monthStartIso = `${monthBucket}T00:00:00.000Z`;

    const [
      { data: ledgerRows, error: ledgerError },
      { count: pluginCount, error: pluginError },
      { count: runCount, error: runCountError },
      { count: runFailureCount, error: runFailureCountError }
    ] = await Promise.all([
      ctx.admin
        .from('billing_usage_ledger')
        .select('metric,quantity')
        .eq('org_id', ctx.auth.orgId)
        .eq('month_bucket', monthBucket),
      ctx.admin
        .from('plugins')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', ctx.auth.orgId)
        .eq('status', 'active'),
      ctx.admin
        .from('agent_runs')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', ctx.auth.orgId)
        .gte('created_at', monthStartIso),
      ctx.admin
        .from('agent_runs')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', ctx.auth.orgId)
        .eq('status', 'failed')
        .gte('created_at', monthStartIso)
    ]);

    if (ledgerError) throw new Error(ledgerError.message);
    if (pluginError) throw new Error(pluginError.message);
    if (runCountError) throw new Error(runCountError.message);
    if (runFailureCountError) throw new Error(runFailureCountError.message);

    const usageByMetric = usageRowsToMetricMap(
      (ledgerRows ?? []) as Array<Record<string, unknown>>
    );
    const apiRequestUsage = resolveApiRequestUsage(usageByMetric);
    const apiRequests = apiRequestUsage.quantity;
    const apiLimit = Math.max(1, ctx.entitlements.limits.apiMonthlyRequests);
    const apiUtilization = apiRequests / apiLimit;

    const recs: Recommendation[] = [];

    if (apiUtilization >= 0.8) {
      recs.push({
        id: 'scale_api_quota',
        priority: apiUtilization >= 0.95 ? 'high' : 'medium',
        title: 'Approaching monthly API quota',
        description:
          'Your workspace is nearing the monthly request cap. Upgrade now to avoid hard stops and preserve automation reliability.',
        action: {
          type: 'upgrade_plan',
          path: '/dashboard/billing'
        },
        evidence: {
          month_bucket: monthBucket,
          metric_key: apiRequestUsage.metric,
          api_requests: apiRequests,
          api_monthly_limit: apiLimit,
          utilization_ratio: Number(apiUtilization.toFixed(4))
        }
      });
    }

    if ((pluginCount ?? 0) === 0 && ctx.entitlements.features.privatePlugins) {
      recs.push({
        id: 'publish_first_plugin',
        priority: 'medium',
        title: 'Publish your first plugin',
        description:
          'Teams with reusable plugins reduce repeated prompt engineering and improve delivery consistency.',
        action: {
          type: 'install_plugin',
          path: '/dashboard/plugins'
        },
        evidence: {
          active_plugins: 0,
          feature_private_plugins: true
        }
      });
    }

    if ((runCount ?? 0) < 3 && ctx.entitlements.features.agentRuns) {
      recs.push({
        id: 'increase_agent_adoption',
        priority: 'low',
        title: 'Increase autonomous run adoption',
        description:
          'Create more agent runs this month to build reusable execution evidence and accelerate delivery.',
        action: {
          type: 'create_run',
          path: '/dashboard'
        },
        evidence: {
          month_bucket: monthBucket,
          current_run_count: runCount ?? 0
        }
      });
    }

    if ((runFailureCount ?? 0) >= 3) {
      recs.push({
        id: 'stabilize_failed_runs',
        priority: 'high',
        title: 'Investigate repeated run failures',
        description:
          'Multiple failed autonomous runs were detected this month. Review failing runs and tighten validation strategy.',
        action: {
          type: 'open_dashboard',
          path: '/dashboard'
        },
        evidence: {
          month_bucket: monthBucket,
          failed_runs: runFailureCount ?? 0
        }
      });
    }

    if (recs.length === 0) {
      recs.push({
        id: 'healthy_workspace',
        priority: 'low',
        title: 'Workspace is healthy',
        description:
          'No immediate action required. Continue shipping and monitor adoption, usage, and run quality trends.',
        action: {
          type: 'open_dashboard',
          path: '/dashboard'
        },
        evidence: {
          month_bucket: monthBucket,
          metric_key: apiRequestUsage.metric,
          api_requests: apiRequests,
          active_plugins: pluginCount ?? 0,
          run_count: runCount ?? 0,
          failed_runs: runFailureCount ?? 0
        }
      });
    }

    return Response.json({
      generated_at: ctx.now.toISOString(),
      month_bucket: monthBucket,
      recommendations: recs.slice(0, parsed.data.limit)
    });
  });
}
