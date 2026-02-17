import { timingSafeEqual } from 'node:crypto';
import { resolveRequestContext } from './requestContext';

function readTokenFromRequest(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (auth) {
    const parts = auth.trim().split(/\s+/);
    if (parts.length === 2 && parts[0]?.toLowerCase() === 'bearer') {
      return parts[1] ?? null;
    }
  }
  return request.headers.get('x-contextos-internal-token');
}

function secureEquals(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export function requireInternalApiAuth(
  request: Request
): { ok: true; requestId: string } | { ok: false; response: Response } {
  const req = resolveRequestContext(request);
  const configured = process.env.CONTEXTOS_INTERNAL_API_TOKEN;
  if (!configured || configured.trim().length < 16) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Internal API token is not configured.' },
        { status: 500, headers: { 'x-request-id': req.requestId } }
      )
    };
  }

  const provided = readTokenFromRequest(request);
  if (!provided || !secureEquals(provided, configured.trim())) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'x-request-id': req.requestId } }
      )
    };
  }

  return { ok: true, requestId: req.requestId };
}
