import { tokenizeOrdered } from '../../shared/tokenization.js';

// Matches the hashing scheme used by `src/context-engine/semanticSearch.ts` for deterministic semsearch.
function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function embedHashedNormalized(text: string, dims: number): Float32Array {
  const tokens = tokenizeOrdered(text.trim());
  const v = new Float32Array(dims);
  for (const token of tokens) {
    const h = fnv1a32(token);
    const idx = h % dims;
    const sign = ((h >>> 8) & 1) === 0 ? 1 : -1;
    v[idx] = v[idx]! + sign;
  }

  let norm = 0;
  for (let i = 0; i < v.length; i += 1) {
    const val = v[i]!;
    norm += val * val;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return v;
  for (let i = 0; i < v.length; i += 1) v[i] = v[i]! / norm;
  return v;
}

