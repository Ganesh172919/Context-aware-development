import { randomUUID } from 'node:crypto';

export type RequestContext = {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
};

function firstForwardedFor(value: string): string | null {
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts[0] ?? null;
}

export function resolveRequestContext(request: Request): RequestContext {
  const headerRequestId = (request.headers.get('x-request-id') ?? '').trim();
  const requestId =
    headerRequestId.length > 0 && headerRequestId.length <= 128 ? headerRequestId : randomUUID();

  const forwardedFor = request.headers.get('x-forwarded-for');
  const realIp = (request.headers.get('x-real-ip') ?? '').trim();
  const ip =
    (forwardedFor ? firstForwardedFor(forwardedFor) : null) ?? (realIp.length > 0 ? realIp : null);

  const userAgent = (request.headers.get('user-agent') ?? '').trim() || null;

  return { requestId, ip, userAgent };
}
