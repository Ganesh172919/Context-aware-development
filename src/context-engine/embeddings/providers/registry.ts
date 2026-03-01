import type { EmbeddingProvider } from '../types.js';
import { createMockEmbeddingProvider } from './mock.js';
import { createOllamaEmbeddingProvider } from './ollama.js';
import { createOpenAiEmbeddingProvider } from './openai.js';

export type EmbeddingProviderId = 'openai' | 'ollama' | 'mock';

export function resolveEmbeddingProvider(options: {
  provider: EmbeddingProviderId;
  model?: string;
  dims?: number;
}): EmbeddingProvider {
  if (options.provider === 'openai') {
    return createOpenAiEmbeddingProvider({ ...(options.model ? { model: options.model } : {}) });
  }
  if (options.provider === 'ollama') {
    return createOllamaEmbeddingProvider({ ...(options.model ? { model: options.model } : {}) });
  }
  return createMockEmbeddingProvider({
    ...(options.model ? { model: options.model } : {}),
    ...(options.dims ? { dims: options.dims } : {})
  });
}

