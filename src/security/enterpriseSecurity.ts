import { createLogger } from '../core/logging/logger.js';

const log = createLogger('enterprise-security');

export interface EnterpriseRequestCheck {
  method: string;
  url: string;
  bodySize: number;
  ip: string;
}

export interface EnterpriseRequestValidation {
  valid: boolean;
  reason?: string;
}

export class EnterpriseSecurityModule {
  private readonly maxBodyBytes: number;
  private readonly blockedIpPrefixes: string[];

  constructor(options?: { maxBodyBytes?: number; blockedIpPrefixes?: string[] }) {
    this.maxBodyBytes = Math.max(1_024, Math.floor(options?.maxBodyBytes ?? 1_000_000)); // 1MB default
    this.blockedIpPrefixes = options?.blockedIpPrefixes ?? [];
  }

  getSecurityHeaders(): Record<string, string> {
    return {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-XSS-Protection': '1; mode=block',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    };
  }

  validateRequest(check: EnterpriseRequestCheck): EnterpriseRequestValidation {
    if (check.bodySize > this.maxBodyBytes) {
      return { valid: false, reason: 'Request body too large' };
    }

    const ip = (check.ip ?? '').trim();
    for (const prefix of this.blockedIpPrefixes) {
      if (prefix && ip.startsWith(prefix)) {
        return { valid: false, reason: 'IP blocked' };
      }
    }

    // Basic path sanity checks
    if (check.url.includes('..')) return { valid: false, reason: 'Invalid path' };

    // Allow by default
    return { valid: true };
  }

  auditSecurityEvent(event: { action: string; ip: string; url?: string; reason?: string }): void {
    log.warn('Enterprise security event', event);
  }
}

let _module: EnterpriseSecurityModule | null = null;
export function getEnterpriseSecurityModule(): EnterpriseSecurityModule {
  if (!_module) _module = new EnterpriseSecurityModule();
  return _module;
}

export function resetEnterpriseSecurityModule(): void {
  _module = null;
}

