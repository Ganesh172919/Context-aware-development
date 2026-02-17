import { describe, expect, it } from 'vitest';
import { resolveRequestContext } from './requestContext';

describe('resolveRequestContext', () => {
  it('uses x-request-id when provided', () => {
    const req = new Request('http://example.test', {
      headers: {
        'x-request-id': 'req_123',
        'x-forwarded-for': '203.0.113.10, 10.0.0.1',
        'user-agent': 'vitest'
      }
    });
    const ctx = resolveRequestContext(req);
    expect(ctx.requestId).toBe('req_123');
    expect(ctx.ip).toBe('203.0.113.10');
    expect(ctx.userAgent).toBe('vitest');
  });

  it('generates a request id when missing', () => {
    const req = new Request('http://example.test');
    const ctx = resolveRequestContext(req);
    expect(typeof ctx.requestId).toBe('string');
    expect(ctx.requestId.length).toBeGreaterThan(0);
    expect(ctx.requestId.length).toBeLessThanOrEqual(128);
  });
});
