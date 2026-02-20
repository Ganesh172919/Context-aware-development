export const runtime = 'nodejs';

import { monthBucketUtc } from '@/lib/api/usageCost';
import { handleApiV3 } from '@/lib/api/v3Handler';

export async function GET(request: Request): Promise<Response> {
  return await handleApiV3(request, { endpoint: 'v3.billing.entitlements.get' }, async (ctx) => {
    return Response.json({
      org_id: ctx.auth.orgId,
      plan: ctx.entitlements.plan,
      plan_status: ctx.entitlements.planStatus,
      month_bucket: monthBucketUtc(ctx.now),
      entitlements: ctx.entitlements
    });
  });
}
