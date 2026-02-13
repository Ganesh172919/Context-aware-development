/**
 * Shared tokenization / canonicalization helpers.
 *
 * Goal: ensure retrieval, semsearch, ranked search, and diagnostics use the
 * same deterministic tokenization rules to avoid ranking drift.
 */

const KNOWN_ID_TOKEN_PREFIXES = new Set([
  'ctx',
  'goal',
  'dec',
  'inv',
  'comp',
  'iter',
  'sug',
  'fdb',
  'tsk',
  'pev'
]);

export function isKnownIdToken(token: string): boolean {
  const match = /^([a-z]+)-[a-z0-9]+(?:-\d+)?$/.exec(token.trim().toLowerCase());
  if (!match) return false;
  const prefix = match[1];
  if (!prefix) return false;
  return KNOWN_ID_TOKEN_PREFIXES.has(prefix);
}

export function splitTextToRawTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_-]+/g)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function expandTokenVariants(rawToken: string): string[] {
  const token = rawToken.trim().toLowerCase();
  if (token.length === 0) return [];

  const variants = [token];
  const hasCompositeDelimiter = token.includes('-') || token.includes('_');
  if (!hasCompositeDelimiter || isKnownIdToken(token)) return variants;

  for (const part of token.split(/[-_]+/g)) {
    const normalizedPart = part.trim();
    if (normalizedPart.length === 0) continue;
    if (/^\d+$/.test(normalizedPart)) continue;
    variants.push(normalizedPart);
  }

  return variants;
}

function applyTokenSynonyms(token: string): string {
  if (token === 'behaviour') return 'behavior';
  if (token === 'optimise' || token === 'optimised') return 'optimize';
  if (token === 'optimisation') return 'optimization';
  if (token === 'vscode') return 'extension';
  if (token === 'sdk') return 'provider';
  return token;
}

export function canonicalizeToken(token: string): string {
  let t = token.trim().toLowerCase();
  if (t.length === 0) return '';
  if (/^\d+$/.test(t)) return '';

  t = applyTokenSynonyms(t);

  if (t.endsWith('ies') && t.length > 5) t = `${t.slice(0, -3)}y`;
  else if (t.endsWith('ing') && t.length > 6) t = t.slice(0, -3);
  else if (t.endsWith('ed') && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith('es') && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith('s') && t.length > 4) t = t.slice(0, -1);

  t = applyTokenSynonyms(t);
  return t;
}

export function tokenizeOrdered(text: string): string[] {
  return splitTextToRawTokens(text)
    .flatMap((raw) => expandTokenVariants(raw))
    .map((token) => canonicalizeToken(token))
    .filter((token) => token.length > 0);
}

export function tokenizeUnique(text: string): string[] {
  return [...new Set(tokenizeOrdered(text))].sort((a, b) => a.localeCompare(b));
}
