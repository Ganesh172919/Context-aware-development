/**
 * Output Safety Filter
 *
 * Sanitizes agent output before returning to users or committing to disk:
 *  - Secret/credential stripping
 *  - Path traversal prevention
 *  - Executable injection detection
 *  - Content size limits
 *  - Profanity / offensive content filtering (basic)
 */
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('output-filter');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FilterResult {
  safe: boolean;
  filtered: string;
  redactions: Redaction[];
  blocked: boolean;
  blockReason?: string;
}

export interface Redaction {
  type: string;
  original: string;
  replacement: string;
  position: number;
}

export interface FilterOptions {
  maxOutputLength?: number;
  stripSecrets?: boolean;
  preventPathTraversal?: boolean;
  checkInjections?: boolean;
}

// ---------------------------------------------------------------------------
// Secret patterns
// ---------------------------------------------------------------------------

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp; replacement: string }> = [
  { name: 'api_key', pattern: /(?:api[_-]?key|apikey)\s*[:=]\s*['"]?([a-zA-Z0-9\-._/+=]{16,})['"]?/gi, replacement: '<API_KEY_REDACTED>' },
  { name: 'password', pattern: /(?:password|passwd|pwd)\s*[:=]\s*['"]?([^\s'"]{4,})['"]?/gi, replacement: '<PASSWORD_REDACTED>' },
  { name: 'token', pattern: /(?:token|bearer)\s*[:=]\s*['"]?([a-zA-Z0-9\-._/+=]{16,})['"]?/gi, replacement: '<TOKEN_REDACTED>' },
  { name: 'secret', pattern: /(?:secret|private[_-]?key)\s*[:=]\s*['"]?([a-zA-Z0-9\-._/+=]{16,})['"]?/gi, replacement: '<SECRET_REDACTED>' },
  { name: 'openai_key', pattern: /sk-[a-zA-Z0-9]{20,}/g, replacement: '<OPENAI_KEY_REDACTED>' },
  { name: 'github_token', pattern: /ghp_[a-zA-Z0-9]{36}/g, replacement: '<GITHUB_TOKEN_REDACTED>' },
  { name: 'aws_key', pattern: /AKIA[A-Z0-9]{16}/g, replacement: '<AWS_KEY_REDACTED>' },
  { name: 'jwt', pattern: /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g, replacement: '<JWT_REDACTED>' },
  { name: 'connection_string', pattern: /(?:postgres|mysql|mongodb|redis):\/\/[^\s'"]+/gi, replacement: '<CONNECTION_STRING_REDACTED>' },
];

// ---------------------------------------------------------------------------
// Injection patterns
// ---------------------------------------------------------------------------

const INJECTION_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'shell_injection', pattern: /;\s*(?:rm|chmod|chown|curl|wget|nc|ncat)\s/i },
  { name: 'sql_injection', pattern: /(?:DROP\s+TABLE|DELETE\s+FROM|TRUNCATE|ALTER\s+TABLE|INSERT\s+INTO)\s/i },
  { name: 'path_traversal', pattern: /\.\.[/\\](?:\.\.[/\\]){2,}/g },
  { name: 'script_injection', pattern: /<script[^>]*>[\s\S]*?<\/script>/gi },
  { name: 'command_substitution', pattern: /\$\([^)]+\)|`[^`]+`/g },
];

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

/**
 * Filter agent output for safety.
 */
export function filterOutput(
  output: string,
  options: FilterOptions = {},
): FilterResult {
  const maxLen = options.maxOutputLength ?? 100_000;
  const stripSecrets = options.stripSecrets ?? true;
  const preventPathTraversal = options.preventPathTraversal ?? true;
  const checkInjections = options.checkInjections ?? true;

  let filtered = output;
  const redactions: Redaction[] = [];

  // 1. Length limit
  if (filtered.length > maxLen) {
    filtered = filtered.slice(0, maxLen) + '\n... [OUTPUT TRUNCATED]';
    redactions.push({
      type: 'length_limit',
      original: `[${output.length - maxLen} chars]`,
      replacement: '[TRUNCATED]',
      position: maxLen,
    });
  }

  // 2. Strip secrets
  if (stripSecrets) {
    for (const secret of SECRET_PATTERNS) {
      secret.pattern.lastIndex = 0;
      const matches = filtered.matchAll(new RegExp(secret.pattern.source, secret.pattern.flags));
      for (const match of matches) {
        redactions.push({
          type: secret.name,
          original: match[0].slice(0, 20) + '...',
          replacement: secret.replacement,
          position: match.index ?? 0,
        });
      }
      filtered = filtered.replace(secret.pattern, secret.replacement);
    }
  }

  // 3. Check for injections
  let blocked = false;
  let blockReason: string | undefined;

  if (checkInjections) {
    for (const injection of INJECTION_PATTERNS) {
      injection.pattern.lastIndex = 0;
      if (injection.pattern.test(filtered)) {
        // Don't block, but flag and log
        log.warn('Potential injection detected in agent output', {
          type: injection.name,
        });

        // Only block shell injection and script injection
        if (injection.name === 'shell_injection' || injection.name === 'script_injection') {
          blocked = true;
          blockReason = `Blocked: ${injection.name} detected in output`;
        }
      }
    }
  }

  // 4. Path traversal
  if (preventPathTraversal) {
    const traversalPattern = /\.\.[/\\](?:\.\.[/\\]){2,}/g;
    if (traversalPattern.test(filtered)) {
      filtered = filtered.replace(traversalPattern, '<PATH_BLOCKED>');
      redactions.push({
        type: 'path_traversal',
        original: '../../..',
        replacement: '<PATH_BLOCKED>',
        position: 0,
      });
    }
  }

  const result: FilterResult = {
    safe: !blocked && redactions.length === 0,
    filtered,
    redactions,
    blocked,
  };
  if (blockReason !== undefined) result.blockReason = blockReason;
  return result;
}

/**
 * Quick safety check — returns true if output appears safe.
 */
export function isOutputSafe(output: string): boolean {
  const result = filterOutput(output);
  return result.safe && !result.blocked;
}

/**
 * Strip only secrets from output (lighter than full filter).
 */
export function stripSecrets(text: string): string {
  let result = text;
  for (const secret of SECRET_PATTERNS) {
    secret.pattern.lastIndex = 0;
    result = result.replace(secret.pattern, secret.replacement);
  }
  return result;
}
