import { describe, expect, it } from 'vitest';
import {
  canonicalizeToken,
  isKnownIdToken,
  splitTextToRawTokens,
  tokenizeOrdered,
  tokenizeUnique
} from '../src/shared/tokenization.js';

describe('tokenization', () => {
  it('splits raw tokens deterministically', () => {
    expect(splitTextToRawTokens('Hello, world!  one_two  ')).toEqual(['hello', 'world', 'one_two']);
  });

  it('recognizes known id tokens and does not split them into parts', () => {
    expect(isKnownIdToken('CTX-001')).toBe(true);
    expect(tokenizeOrdered('See CTX-001 and GOAL-002')).toContain('ctx-001');
    expect(tokenizeOrdered('See CTX-001 and GOAL-002')).toContain('goal-002');
    expect(tokenizeOrdered('See CTX-001 and GOAL-002')).not.toContain('ctx');
    expect(tokenizeOrdered('See CTX-001 and GOAL-002')).not.toContain('001');
  });

  it('canonicalizes tokens with stemming and synonym mapping', () => {
    expect(canonicalizeToken('behaviour')).toBe('behavior');
    expect(canonicalizeToken('optimised')).toBe('optimize');
    expect(tokenizeUnique('vscode extension')).toEqual(['extension']);
    expect(tokenizeUnique('sdk provider')).toEqual(['provider']);
  });

  it('splits hyphenated non-id tokens into parts', () => {
    const tokens = tokenizeUnique('markdown-first guidance');
    expect(tokens).toContain('markdown-first');
    expect(tokens).toContain('markdown');
    expect(tokens).toContain('first');
  });

  it('drops purely numeric tokens', () => {
    expect(tokenizeUnique('hello 123 4567 world')).toEqual(['hello', 'world']);
  });

  it('is deterministic for ordered tokens', () => {
    const a = tokenizeOrdered('Goal alignment: markdown-first guidance for VSCode extension.');
    const b = tokenizeOrdered('Goal alignment: markdown-first guidance for VSCode extension.');
    expect(a).toEqual(b);
  });

  it('returns stable sorted unique tokens', () => {
    expect(tokenizeUnique('b a a')).toEqual(['a', 'b']);
  });
});
