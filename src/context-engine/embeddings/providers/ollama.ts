import process from 'node:process';
import type { EmbeddingProvider } from '../types.js';

function env(name: string): string | null {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : null;
}

function ollamaBaseUrl(): string {
  const raw = env('CAD_OLLAMA_HOST') ?? env('OLLAMA_HOST') ?? 'http://localhost:11434';
  return raw.replace(/\/+$/, '');
}

export function createOllamaEmbeddingProvider(options?: { model?: string }): EmbeddingProvider {
  const model =
    options?.model?.trim() ||
    env('CAD_OLLAMA_EMBED_MODEL') ||
    env('CAD_OLLAMA_MODEL') ||
    'nomic-embed-text';

  return {
    id: 'ollama',
    model,
    async embed(texts: string[]): Promise<number[][]> {
      if (!Array.isArray(texts) || texts.length === 0) return [];
      const out: number[][] = [];
      for (const prompt of texts) {
        const res = await fetch(`${ollamaBaseUrl()}/api/embeddings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model, prompt })
        });
        const data = (await res.json().catch(() => null)) as any;
        if (!res.ok) {
          const message =
            data && typeof data === 'object'
              ? JSON.stringify(data.error ?? data)
              : `HTTP ${res.status}`;
          throw new Error(`Ollama embeddings error: ${message}`);
        }
        const embedding = data?.embedding;
        if (!Array.isArray(embedding) || !embedding.every((n: unknown) => typeof n === 'number')) {
          throw new Error('Invalid Ollama embedding response.');
        }
        out.push(embedding as number[]);
      }
      return out;
    }
  };
}
