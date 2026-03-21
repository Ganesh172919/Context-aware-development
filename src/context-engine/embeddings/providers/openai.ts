import process from 'node:process';
import type { EmbeddingProvider } from '../types.js';

function env(name: string): string | null {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : null;
}

function openAiBaseUrl(): string {
  return env('CAD_OPENAI_BASE_URL') ?? 'https://api.openai.com/v1';
}

function guessDims(model: string): number | undefined {
  const normalized = model.trim();
  if (normalized === 'text-embedding-3-small') return 1536;
  if (normalized === 'text-embedding-3-large') return 3072;
  if (normalized === 'text-embedding-ada-002') return 1536;
  return undefined;
}

export function createOpenAiEmbeddingProvider(options?: { model?: string }): EmbeddingProvider {
  const apiKey = env('CAD_OPENAI_API_KEY') ?? env('OPENAI_API_KEY');
  const model = options?.model?.trim() || env('CAD_OPENAI_EMBED_MODEL') || 'text-embedding-3-small';
  const dims = guessDims(model);

  return {
    id: 'openai',
    model,
    ...(dims ? { dims } : {}),
    async embed(texts: string[]): Promise<number[][]> {
      if (!apiKey) {
        throw new Error('Missing OpenAI API key. Set CAD_OPENAI_API_KEY or OPENAI_API_KEY.');
      }
      if (!Array.isArray(texts) || texts.length === 0) return [];

      const out: number[][] = [];
      const chunkSize = 96;
      for (let i = 0; i < texts.length; i += chunkSize) {
        const input = texts.slice(i, i + chunkSize);
        const res = await fetch(`${openAiBaseUrl()}/embeddings`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ model, input })
        });
        const data = (await res.json().catch(() => null)) as any;
        if (!res.ok) {
          const message =
            data && typeof data === 'object'
              ? JSON.stringify(data.error ?? data)
              : `HTTP ${res.status}`;
          throw new Error(`OpenAI embeddings error: ${message}`);
        }
        const rows: any[] = Array.isArray(data?.data) ? data.data : [];
        if (rows.length !== input.length) {
          throw new Error(
            `OpenAI embeddings returned ${rows.length} rows for ${input.length} inputs`
          );
        }
        for (const row of rows) {
          const embedding = row?.embedding;
          if (
            !Array.isArray(embedding) ||
            !embedding.every((n: unknown) => typeof n === 'number')
          ) {
            throw new Error('Invalid OpenAI embedding response.');
          }
          out.push(embedding as number[]);
        }
      }
      return out;
    }
  };
}
