/**
 * Vector Memory — Long-term vector-embedding-based memory for the AI agent.
 * Stores past interactions, code snippets, and decisions as embeddings
 * for semantic retrieval during future tasks.
 *
 * Features:
 *   - Store/retrieve by semantic similarity
 *   - TTL-based expiry
 *   - Tag-based filtering
 *   - Memory consolidation (merge similar entries)
 *   - Configurable similarity threshold
 *
 * @module agent/memory/vectorMemory
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('vector-memory');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MemoryEntry {
  id: string;
  content: string;
  embedding: number[];
  tags: string[];
  metadata: Record<string, unknown>;
  createdAt: number;
  expiresAt?: number;
  accessCount: number;
  lastAccessedAt: number;
  similarity?: number;
}

export interface MemoryStoreConfig {
  /** Maximum number of entries (default: 10000) */
  maxEntries?: number;
  /** Default TTL in ms (default: 7 days) */
  defaultTtlMs?: number;
  /** Similarity threshold for search (0–1, default: 0.7) */
  similarityThreshold?: number;
  /** Embedding dimension (default: 128 for lightweight) */
  embeddingDimension?: number;
}

export interface MemorySearchOptions {
  /** Maximum results to return */
  topK?: number;
  /** Minimum similarity score (0–1) */
  minSimilarity?: number;
  /** Filter by tags */
  tags?: string[];
  /** Filter by metadata key-value */
  metadata?: Record<string, unknown>;
  /** Include expired entries */
  includeExpired?: boolean;
}

// ---------------------------------------------------------------------------
// Simple Embedding (TF-IDF-like for local use)
// ---------------------------------------------------------------------------

/**
 * Generate a lightweight embedding for text content.
 * This is a simplified local embedding using character n-gram hashing.
 * In production, this would call an embedding API (e.g., OpenAI, Cohere).
 */
function generateLocalEmbedding(text: string, dimension: number): number[] {
  const embedding = new Float64Array(dimension);
  const normalized = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const tokens = normalized.split(/\s+/).filter((t) => t.length > 1);

  // Character n-gram feature hashing
  for (const token of tokens) {
    for (let n = 2; n <= 4 && n <= token.length; n++) {
      for (let i = 0; i <= token.length - n; i++) {
        const ngram = token.slice(i, i + n);
        let hash = 0;
        for (let j = 0; j < ngram.length; j++) {
          hash = ((hash << 5) - hash + ngram.charCodeAt(j)) | 0;
        }
        const idx = Math.abs(hash) % dimension;
        embedding[idx] = (embedding[idx] ?? 0) + 1;
      }
    }
  }

  // L2 normalize
  let norm = 0;
  for (let i = 0; i < dimension; i++) {
    const v = embedding[i] ?? 0;
    norm += v * v;
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dimension; i++) {
      embedding[i] = (embedding[i] ?? 0) / norm;
    }
  }

  return Array.from(embedding);
}

/**
 * Cosine similarity between two embeddings.
 */
function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

// ---------------------------------------------------------------------------
// Vector Memory Store
// ---------------------------------------------------------------------------

export class VectorMemory {
  private entries = new Map<string, MemoryEntry>();
  private config: Required<MemoryStoreConfig>;
  private entryCounter = 0;

  constructor(config?: MemoryStoreConfig) {
    this.config = {
      maxEntries: 10_000,
      defaultTtlMs: 7 * 24 * 60 * 60 * 1000, // 7 days
      similarityThreshold: 0.7,
      embeddingDimension: 128,
      ...config,
    };
  }

  /** Store content in memory with automatic embedding generation. */
  async store(
    content: string,
    options?: {
      tags?: string[];
      metadata?: Record<string, unknown>;
      ttlMs?: number;
      id?: string;
    },
  ): Promise<MemoryEntry> {
    // Enforce capacity
    if (this.entries.size >= this.config.maxEntries) {
      this.evictLeastUsed();
    }

    const id = options?.id ?? `mem_${++this.entryCounter}_${Date.now().toString(36)}`;
    const embedding = generateLocalEmbedding(content, this.config.embeddingDimension);
    const now = Date.now();
    const ttl = options?.ttlMs ?? this.config.defaultTtlMs;

    const entry: MemoryEntry = {
      id,
      content,
      embedding,
      tags: options?.tags ?? [],
      metadata: options?.metadata ?? {},
      createdAt: now,
      accessCount: 0,
      lastAccessedAt: now,
    };
    if (ttl > 0) entry.expiresAt = now + ttl;

    this.entries.set(id, entry);
    log.debug('Memory entry stored', { id, tags: entry.tags, contentLength: content.length });

    return entry;
  }

  /** Search for similar memories using semantic similarity. */
  async search(
    query: string,
    options?: MemorySearchOptions,
  ): Promise<MemoryEntry[]> {
    const topK = options?.topK ?? 10;
    const minSimilarity = options?.minSimilarity ?? this.config.similarityThreshold;
    const now = Date.now();

    const queryEmbedding = generateLocalEmbedding(query, this.config.embeddingDimension);

    const scored: Array<{ entry: MemoryEntry; similarity: number }> = [];

    for (const entry of this.entries.values()) {
      // Skip expired entries unless explicitly requested
      if (!options?.includeExpired && entry.expiresAt && entry.expiresAt < now) {
        continue;
      }

      // Tag filter
      if (options?.tags && options.tags.length > 0) {
        if (!options.tags.some((t) => entry.tags.includes(t))) continue;
      }

      // Metadata filter
      if (options?.metadata) {
        let matches = true;
        for (const [key, value] of Object.entries(options.metadata)) {
          if (entry.metadata[key] !== value) {
            matches = false;
            break;
          }
        }
        if (!matches) continue;
      }

      const similarity = cosineSimilarity(queryEmbedding, entry.embedding);
      if (similarity >= minSimilarity) {
        scored.push({ entry, similarity });
      }
    }

    // Sort by similarity (descending)
    scored.sort((a, b) => b.similarity - a.similarity);

    // Update access stats and return top-K
    const results = scored.slice(0, topK).map(({ entry, similarity }) => {
      entry.accessCount++;
      entry.lastAccessedAt = Date.now();
      return { ...entry, similarity };
    });

    log.debug('Memory search', {
      query: query.slice(0, 50),
      candidates: this.entries.size,
      matches: scored.length,
      returned: results.length,
    });

    return results;
  }

  /** Get a specific memory entry by ID. */
  async get(id: string): Promise<MemoryEntry | null> {
    const entry = this.entries.get(id);
    if (!entry) return null;

    // Check expiry
    if (entry.expiresAt && entry.expiresAt < Date.now()) {
      this.entries.delete(id);
      return null;
    }

    entry.accessCount++;
    entry.lastAccessedAt = Date.now();
    return entry;
  }

  /** Remove a specific memory entry. */
  async remove(id: string): Promise<boolean> {
    return this.entries.delete(id);
  }

  /** Prune expired entries. Returns count of pruned entries. */
  async prune(): Promise<number> {
    const now = Date.now();
    let pruned = 0;

    for (const [id, entry] of this.entries) {
      if (entry.expiresAt && entry.expiresAt < now) {
        this.entries.delete(id);
        pruned++;
      }
    }

    if (pruned > 0) {
      log.debug(`Pruned ${pruned} expired memory entries`);
    }

    return pruned;
  }

  /** Consolidate similar memory entries to reduce redundancy. */
  async consolidate(similarityThreshold?: number): Promise<number> {
    const threshold = similarityThreshold ?? 0.95;
    const toRemove: string[] = [];

    const entries = Array.from(this.entries.values());
    for (let i = 0; i < entries.length; i++) {
      const entryI = entries[i];
      if (!entryI) continue;
      if (toRemove.includes(entryI.id)) continue;

      for (let j = i + 1; j < entries.length; j++) {
        const entryJ = entries[j];
        if (!entryJ) continue;
        if (toRemove.includes(entryJ.id)) continue;

        const similarity = cosineSimilarity(entryI.embedding, entryJ.embedding);
        if (similarity >= threshold) {
          // Keep the one with more accesses
          const keep = entryI.accessCount >= entryJ.accessCount ? entryI : entryJ;
          const remove = keep === entryI ? entryJ : entryI;

          // Merge tags and metadata
          keep.tags = [...new Set([...keep.tags, ...remove.tags])];
          keep.metadata = { ...remove.metadata, ...keep.metadata };

          toRemove.push(remove.id);
        }
      }
    }

    for (const id of toRemove) {
      this.entries.delete(id);
    }

    if (toRemove.length > 0) {
      log.info(`Consolidated ${toRemove.length} duplicate memory entries`);
    }

    return toRemove.length;
  }

  /** Get memory statistics. */
  getStats(): {
    totalEntries: number;
    totalAccessCount: number;
    avgAccessCount: number;
    memoryBytesEstimate: number;
    expiredCount: number;
  } {
    const now = Date.now();
    let totalAccess = 0;
    let expired = 0;
    let bytes = 0;

    for (const entry of this.entries.values()) {
      totalAccess += entry.accessCount;
      bytes += entry.content.length + entry.embedding.length * 8;
      if (entry.expiresAt && entry.expiresAt < now) expired++;
    }

    return {
      totalEntries: this.entries.size,
      totalAccessCount: totalAccess,
      avgAccessCount: this.entries.size > 0 ? totalAccess / this.entries.size : 0,
      memoryBytesEstimate: bytes,
      expiredCount: expired,
    };
  }

  /** Clear all memory entries. */
  async clear(): Promise<void> {
    const count = this.entries.size;
    this.entries.clear();
    log.info(`Cleared ${count} memory entries`);
  }

  // ---- Private ------------------------------------------------------------

  private evictLeastUsed(): void {
    let leastUsed: MemoryEntry | null = null;
    for (const entry of this.entries.values()) {
      if (!leastUsed || entry.accessCount < leastUsed.accessCount) {
        leastUsed = entry;
      } else if (
        entry.accessCount === leastUsed.accessCount &&
        entry.lastAccessedAt < leastUsed.lastAccessedAt
      ) {
        leastUsed = entry;
      }
    }

    if (leastUsed) {
      this.entries.delete(leastUsed.id);
      log.debug('Evicted least-used memory entry', { id: leastUsed.id, accessCount: leastUsed.accessCount });
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: VectorMemory | null = null;

export function getVectorMemory(config?: MemoryStoreConfig): VectorMemory {
  if (!_instance) {
    _instance = new VectorMemory(config);
  }
  return _instance;
}

export function resetVectorMemory(): void {
  _instance = null;
}
