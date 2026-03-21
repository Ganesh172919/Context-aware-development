export const DEFAULT_CHARS_PER_TOKEN = 4;

function normalizeCharsPerToken(charsPerToken?: number): number {
  if (charsPerToken === undefined) return DEFAULT_CHARS_PER_TOKEN;
  if (!Number.isFinite(charsPerToken) || charsPerToken <= 0) {
    throw new Error(`Invalid charsPerToken ${String(charsPerToken)}; expected a positive number`);
  }
  return charsPerToken;
}

export function estimateTextTokens(text: string, charsPerToken?: number): number {
  const effectiveCharsPerToken = normalizeCharsPerToken(charsPerToken);
  if (text.length === 0) return 0;
  return Math.max(1, Math.ceil(text.length / effectiveCharsPerToken));
}

export function estimateTokensFromChars(chars: number, charsPerToken?: number): number {
  const effectiveCharsPerToken = normalizeCharsPerToken(charsPerToken);
  if (!Number.isFinite(chars) || chars < 0) {
    throw new Error(`Invalid chars ${String(chars)}; expected a non-negative number`);
  }
  if (chars === 0) return 0;
  return Math.max(1, Math.ceil(chars / effectiveCharsPerToken));
}

export function estimateCharsForTokens(tokens: number, charsPerToken?: number): number {
  const effectiveCharsPerToken = normalizeCharsPerToken(charsPerToken);
  if (!Number.isFinite(tokens) || tokens < 0) {
    throw new Error(`Invalid tokens ${String(tokens)}; expected a non-negative number`);
  }
  return Math.ceil(tokens * effectiveCharsPerToken);
}
