export type EmbeddingProvider = {
  id: string;
  model: string;
  dims?: number;
  embed(texts: string[]): Promise<number[][]>;
};
