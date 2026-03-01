import { createLogger } from '../core/logging/logger.js';

const log = createLogger('security-hardening');

export interface RequestValidationInput {
  ip: string;
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface SecurityViolation {
  rule: string;
  message: string;
}

export interface RequestValidationResult {
  valid: boolean;
  violations: SecurityViolation[];
  riskScore: number;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

function normalize(text: string): string {
  return text.toLowerCase();
}

function detectSqlInjection(text: string): boolean {
  const t = normalize(text);
  return (
    /(\bor\b|\band\b)\s+1\s*=\s*1/.test(t) ||
    /union\s+select/.test(t) ||
    /;\s*drop\s+table/.test(t) ||
    /--/.test(t) ||
    /\/\*.*\*\//.test(t)
  );
}

function detectXss(text: string): boolean {
  const t = normalize(text);
  return (
    /<\s*script\b/.test(t) ||
    /javascript:/.test(t) ||
    /on\w+\s*=/.test(t)
  );
}

export class SecurityHardening {
  validateRequest(input: RequestValidationInput): RequestValidationResult {
    const violations: SecurityViolation[] = [];

    const url = input.url ?? '';
    const bodyStr = input.body === undefined ? '' : JSON.stringify(input.body);

    if (detectSqlInjection(url) || detectSqlInjection(bodyStr)) {
      violations.push({
        rule: 'sql_injection',
        message: 'Suspicious SQL injection pattern detected',
      });
    }

    if (detectXss(url) || detectXss(bodyStr)) {
      violations.push({
        rule: 'xss',
        message: 'Suspicious XSS pattern detected',
      });
    }

    // Basic header sanity (best-effort)
    const ua = input.headers?.['user-agent'] ?? input.headers?.['User-Agent'];
    if (ua && ua.length > 500) {
      violations.push({
        rule: 'user_agent_length',
        message: 'User-Agent header is unusually large',
      });
    }

    const riskScore = clamp01(violations.length / 5);
    const valid = violations.length === 0;

    if (!valid) {
      log.warn('security.validateRequest.blocked', {
        ip: input.ip,
        method: input.method,
        url: input.url,
        violations: violations.map((v) => v.rule),
      });
    }

    return { valid, violations, riskScore };
  }

  sanitizeInput(text: string): string {
    if (!text) return '';

    // Remove script tags.
    let out = text.replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '');

    // Remove inline event handlers.
    out = out.replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '');

    // Remove javascript: urls.
    out = out.replace(/javascript:/gi, '');

    return out;
  }
}

let _hardening: SecurityHardening | null = null;

export function getSecurityHardening(): SecurityHardening {
  if (!_hardening) _hardening = new SecurityHardening();
  return _hardening;
}

export function resetSecurityHardening(): void {
  _hardening = null;
}

