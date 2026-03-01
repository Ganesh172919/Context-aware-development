/**
 * Billing Portal Endpoint — Creates a Stripe Customer Portal session.
 *
 * Allows authenticated org admins to manage their subscription
 * (cancel, upgrade, update payment method) via Stripe's hosted portal.
 */

export const runtime = 'nodejs';

import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { requireApiAuth } from '@/lib/api/auth';
import { getEnvConfig } from '@/lib/config/env';
import { logEvent } from '@/lib/obs/logger';

export async function POST(request: Request): Promise<Response> {
  const req = resolveRequestContext(request);
  const admin = createAdminClient();

  try {
    const auth = await requireApiAuth(request, {
      admin,
      requestId: req.requestId,
      allowSessionAuth: true
    });

    // Fetch Stripe customer ID
    const { data: billing, error: billingError } = await admin
      .from('billing_customers')
      .select('stripe_customer_id')
      .eq('org_id', auth.orgId)
      .maybeSingle();

    if (billingError) throw new Error(billingError.message);

    const customerId = billing
      ? String((billing as { stripe_customer_id?: unknown }).stripe_customer_id ?? '')
      : '';

    if (!customerId) {
      return Response.json(
        {
          error: 'No billing account found. Please upgrade from the dashboard first.',
          request_id: req.requestId
        },
        { status: 404, headers: { 'x-request-id': req.requestId } }
      );
    }

    // Create Stripe billing portal session
    const stripeSecretKey = getEnvConfig().STRIPE_SECRET_KEY;
    if (!stripeSecretKey) {
      return Response.json(
        { error: 'Billing is not configured', request_id: req.requestId },
        { status: 503, headers: { 'x-request-id': req.requestId } }
      );
    }

    const appUrl = getEnvConfig().NEXT_PUBLIC_APP_URL;
    const returnUrl = `${appUrl}/dashboard/billing`;

    const portalResponse = await fetch(
      'https://api.stripe.com/v1/billing_portal/sessions',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${stripeSecretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          customer: customerId,
          return_url: returnUrl
        })
      }
    );

    if (!portalResponse.ok) {
      const errBody = await portalResponse.text();
      logEvent('error', 'stripe_portal_failed', {
        status: portalResponse.status,
        body: errBody,
        org_id: auth.orgId
      });
      return Response.json(
        { error: 'Unable to create billing portal session', request_id: req.requestId },
        { status: 502, headers: { 'x-request-id': req.requestId } }
      );
    }

    const portalSession = (await portalResponse.json()) as { url?: string };

    logEvent('info', 'billing_portal_created', {
      org_id: auth.orgId,
      request_id: req.requestId
    });

    return Response.json(
      { url: portalSession.url ?? '' },
      { headers: { 'x-request-id': req.requestId } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    const status = message.toLowerCase().includes('unauthorized') ? 401 : 500;
    return Response.json(
      { error: message, request_id: req.requestId },
      { status, headers: { 'x-request-id': req.requestId } }
    );
  }
}
