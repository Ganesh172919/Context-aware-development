import { tokenizeOrdered } from '../../../shared/tokenization.js';
import type { EmbeddingProvider } from '../types.js';

// FNV-1a 32-bit (deterministic, fast, dependency-free).
function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function l2Normalize(values: Float32Array): Float32Array {
  let norm = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]!;
    norm += v * v;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return values;
  for (let i = 0; i < values.length; i += 1) {
    values[i] = values[i]! / norm;
  }
  return values;
}

function embedMock(text: string, dims: number): number[] {
  const tokens = tokenizeOrdered(text);
  const v = new Float32Array(dims);
  for (const token of tokens) {
    const h = fnv1a32(token);
    const idx = h % dims;
    const sign = ((h >>> 8) & 1) === 0 ? 1 : -1;
    v[idx] = v[idx]! + sign;
  }
  l2Normalize(v);
  return Array.from(v);
}

export function createMockEmbeddingProvider(options?: {
  model?: string;
  dims?: number;
}): EmbeddingProvider {
  const model = options?.model?.trim() || 'mock-embedding-v1';
  const dimsRaw = options?.dims ?? 128;
  const dims = Number.isFinite(dimsRaw) && dimsRaw > 0 ? Math.floor(dimsRaw) : 128;
  return {
    id: 'mock',
    model,
    dims,
    async embed(texts: string[]): Promise<number[][]> {
      return texts.map((t) => embedMock(t, dims));
    }
  };
}

