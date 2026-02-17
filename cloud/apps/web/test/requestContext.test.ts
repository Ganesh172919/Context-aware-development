import { describe, expect, it } from 'vitest';
import { resolveRequestContext } from '../src/lib/api/requestContext';

function uuidV4Regex(): RegExp {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
}

describe('resolveRequestContext', () => {
  it('uses a valid x-request-id header when present', () => {
    const request = new Request('https://example.com', {
      headers: {
        'x-request-id': 'req_123',
        'x-forwarded-for': '1.2.3.4, 5.6.7.8',
        'user-agent': ' test-agent '
      }
    });

    const ctx = resolveRequestContext(request);
    expect(ctx.requestId).toBe('req_123');
    expect(ctx.ip).toBe('1.2.3.4');
    expect(ctx.userAgent).toBe('test-agent');
  });

  it('generates a uuid when x-request-id is missing or invalid', () => {
    const tooLong = 'x'.repeat(200);
    const request = new Request('https://example.com', {
      headers: {
        'x-request-id': tooLong
      }
    });

    const ctx = resolveRequestContext(request);
    expect(ctx.requestId).not.toBe(tooLong);
    expect(ctx.requestId).toMatch(uuidV4Regex());
  });

  it('falls back to x-real-ip when x-forwarded-for is absent', () => {
    const request = new Request('https://example.com', {
      headers: {
        'x-real-ip': '9.9.9.9'
      }
    });

    const ctx = resolveRequestContext(request);
    expect(ctx.ip).toBe('9.9.9.9');
  });

  it('returns nulls when ip and user-agent are missing', () => {
    const request = new Request('https://example.com');
    const ctx = resolveRequestContext(request);
    expect(ctx.ip).toBeNull();
    expect(ctx.userAgent).toBeNull();
  });
});
