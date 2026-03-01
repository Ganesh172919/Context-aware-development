export interface ValidationResult {
  valid: boolean;
  violations: string[];
}

function ok(): ValidationResult {
  return { valid: true, violations: [] };
}

function fail(violations: string[]): ValidationResult {
  return { valid: false, violations };
}

function hasControlChars(value: string): boolean {
  // Disallow CR/LF to avoid header injection, and NUL.
  return /[\u0000\r\n]/.test(value);
}

export function validateUrlPath(pathname: string): ValidationResult {
  const violations: string[] = [];
  if (!pathname.startsWith('/')) violations.push('path.must_start_with_slash');
  if (pathname.length > 2048) violations.push('path.too_long');
  if (pathname.includes('\u0000')) violations.push('path.contains_nul');
  if (pathname.includes('..')) violations.push('path.contains_dotdot');
  if (/\s/.test(pathname)) violations.push('path.contains_whitespace');
  return violations.length ? fail(violations) : ok();
}

export function validateHeaders(headers: Record<string, string>): ValidationResult {
  const violations: string[] = [];
  const entries = Object.entries(headers);

  if (entries.length > 200) violations.push('headers.too_many');

  for (const [k, v] of entries) {
    if (k.length > 200) violations.push(`header.key.too_long:${k.slice(0, 40)}`);
    if (v.length > 10_000) violations.push(`header.value.too_long:${k.toLowerCase()}`);
    if (hasControlChars(k) || hasControlChars(v)) violations.push(`header.contains_control_chars:${k.toLowerCase()}`);
  }

  return violations.length ? fail(violations) : ok();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function validateInput(body: Record<string, unknown>): ValidationResult {
  const violations: string[] = [];

  const maxDepth = 20;
  const maxKeys = 5000;
  const maxStringLength = 200_000;
  let keyCount = 0;

  const seen = new Set<unknown>();

  const walk = (value: unknown, depth: number, path: string): void => {
    if (depth > maxDepth) {
      violations.push(`input.max_depth_exceeded:${path}`);
      return;
    }
    if (typeof value === 'string') {
      if (value.length > maxStringLength) violations.push(`input.string_too_long:${path}`);
      return;
    }
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) return;
    if (typeof value === 'function') {
      violations.push(`input.function_not_allowed:${path}`);
      return;
    }
    if (typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);

    if (Array.isArray(value)) {
      if (value.length > 50_000) violations.push(`input.array_too_large:${path}`);
      for (let i = 0; i < value.length; i++) walk(value[i], depth + 1, `${path}[${i}]`);
      return;
    }

    if (!isPlainObject(value)) {
      violations.push(`input.non_plain_object:${path}`);
      return;
    }

    for (const [k, v] of Object.entries(value)) {
      keyCount += 1;
      if (keyCount > maxKeys) {
        violations.push('input.too_many_keys');
        return;
      }
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        violations.push(`input.prototype_pollution_key:${path}.${k}`);
        continue;
      }
      walk(v, depth + 1, path ? `${path}.${k}` : k);
    }
  };

  walk(body, 0, '');

  return violations.length ? fail(violations) : ok();
}

