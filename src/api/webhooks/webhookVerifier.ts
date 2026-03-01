/**
 * Webhook Signature Verifier — Generic webhook signature validation
 * supporting HMAC-SHA256, HMAC-SHA1, and raw token comparison.
 *
 * @module api/webhooks/webhookVerifier
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('webhook-verifier');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SignatureAlgorithm = 'hmac-sha256' | 'hmac-sha1' | 'token';

export interface VerifierConfig {
  /** Algorithm to use for verification */
  algorithm: SignatureAlgorithm;
  /** Secret key for HMAC or token comparison */
  secret: string;
  /** Header name containing the signature (default: varies by algorithm) */
  signatureHeader?: string;
  /** Signature prefix to strip (e.g. 'sha256=') */
  signaturePrefix?: string;
  /** Include timestamp in signed payload? */
  includeTimestamp?: boolean;
  /** Timestamp header name */
  timestampHeader?: string;
  /** Max timestamp age in seconds (default: 300) */
  maxTimestampAge?: number;
}

export interface VerificationResult {
  valid: boolean;
  error?: string;
  algorithm: SignatureAlgorithm;
  timestampAge?: number;
}

// ---------------------------------------------------------------------------
// Verifier
// ---------------------------------------------------------------------------

export class WebhookVerifier {
  private config: VerifierConfig;

  constructor(config: VerifierConfig) {
    this.config = config;
  }

  async verify(
    payload: string | Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<VerificationResult> {
    const algorithm = this.config.algorithm;
    const signatureHeaderName = this.config.signatureHeader ?? this.getDefaultSignatureHeader();
    const rawSignature = headers[signatureHeaderName.toLowerCase()] as string | undefined;

    if (!rawSignature) {
      return { valid: false, error: `Missing signature header: ${signatureHeaderName}`, algorithm };
    }

    // Strip prefix if configured
    const signature = this.config.signaturePrefix
      ? rawSignature.replace(this.config.signaturePrefix, '')
      : rawSignature;

    // Timestamp validation
    let timestampAge: number | undefined;
    if (this.config.includeTimestamp) {
      const tsHeader = this.config.timestampHeader ?? 'x-webhook-timestamp';
      const tsValue = headers[tsHeader.toLowerCase()] as string | undefined;
      if (!tsValue) {
        return { valid: false, error: `Missing timestamp header: ${tsHeader}`, algorithm };
      }

      const timestamp = parseInt(tsValue, 10);
      if (isNaN(timestamp)) {
        return { valid: false, error: 'Invalid timestamp value', algorithm };
      }

      timestampAge = Math.abs(Math.floor(Date.now() / 1000) - timestamp);
      const maxAge = this.config.maxTimestampAge ?? 300;
      if (timestampAge > maxAge) {
        return {
          valid: false,
          error: `Timestamp too old: ${timestampAge}s (max: ${maxAge}s)`,
          algorithm,
          timestampAge,
        };
      }
    }

    // Algorithm-specific verification
    switch (algorithm) {
      case 'hmac-sha256':
      case 'hmac-sha1': {
        const hashAlg = algorithm === 'hmac-sha256' ? 'sha256' : 'sha1';
        const crypto = await import('node:crypto');
        const expected = crypto
          .createHmac(hashAlg, this.config.secret)
          .update(typeof payload === 'string' ? payload : payload)
          .digest('hex');

        try {
          const valid = crypto.timingSafeEqual(
            Buffer.from(expected),
            Buffer.from(signature),
          );
          if (!valid) {
            log.warn('Webhook signature mismatch', { algorithm });
          }
          const result: VerificationResult = { valid, algorithm };
          if (timestampAge !== undefined) result.timestampAge = timestampAge;
          return result;
        } catch {
          const result: VerificationResult = { valid: false, error: 'Signature length mismatch', algorithm };
          if (timestampAge !== undefined) result.timestampAge = timestampAge;
          return result;
        }
      }

      case 'token': {
        const valid = signature === this.config.secret;
        if (!valid) {
          log.warn('Webhook token mismatch');
        }
        const result: VerificationResult = { valid, algorithm };
        if (timestampAge !== undefined) result.timestampAge = timestampAge;
        return result;
      }

      default:
        return { valid: false, error: `Unsupported algorithm: ${algorithm}`, algorithm };
    }
  }

  private getDefaultSignatureHeader(): string {
    switch (this.config.algorithm) {
      case 'hmac-sha256': return 'x-signature-256';
      case 'hmac-sha1': return 'x-hub-signature';
      case 'token': return 'x-webhook-token';
    }
  }
}

// ---------------------------------------------------------------------------
// Common Verifier Presets
// ---------------------------------------------------------------------------

/** Create a verifier for GitHub webhook signatures. */
export function createGitHubVerifier(secret: string): WebhookVerifier {
  return new WebhookVerifier({
    algorithm: 'hmac-sha256',
    secret,
    signatureHeader: 'x-hub-signature-256',
    signaturePrefix: 'sha256=',
  });
}

/** Create a verifier for Stripe webhook signatures. */
export function createStripeVerifier(secret: string): WebhookVerifier {
  return new WebhookVerifier({
    algorithm: 'hmac-sha256',
    secret,
    signatureHeader: 'stripe-signature',
    includeTimestamp: true,
    timestampHeader: 'stripe-signature',
  });
}

/** Create a verifier with simple bearer token comparison. */
export function createTokenVerifier(token: string): WebhookVerifier {
  return new WebhookVerifier({
    algorithm: 'token',
    secret: token,
    signatureHeader: 'x-webhook-token',
  });
}
