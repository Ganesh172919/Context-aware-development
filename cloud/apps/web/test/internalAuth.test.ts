import { afterEach, describe, expect, it } from 'vitest';
import { requireInternalApiAuth } from '../src/lib/api/internalAuth';

const originalToken = process.env.CONTEXTOS_INTERNAL_API_TOKEN;

describe('requireInternalApiAuth', () => {
  afterEach(() => {
    if (originalToken === undefined) {
      delete process.env.CONTEXTOS_INTERNAL_API_TOKEN;
      return;
    }
    process.env.CONTEXTOS_INTERNAL_API_TOKEN = originalToken;
  });

  it('accepts valid bearer token', () => {
    process.env.CONTEXTOS_INTERNAL_API_TOKEN = 'contextos_internal_token_123456';
    const request = new Request('http://example.test/internal', {
      headers: {
        authorization: 'Bearer contextos_internal_token_123456'
      }
    });
    const result = requireInternalApiAuth(request);
    expect(result.ok).toBe(true);
  });

  it('rejects missing or invalid token', async () => {
    process.env.CONTEXTOS_INTERNAL_API_TOKEN = 'contextos_internal_token_123456';
    const request = new Request('http://example.test/internal', {
      headers: {
        authorization: 'Bearer wrong_token'
      }
    });
    const result = requireInternalApiAuth(request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
      const body = (await result.response.json()) as { error?: string };
      expect(body.error).toBe('Unauthorized');
    }
  });
});
