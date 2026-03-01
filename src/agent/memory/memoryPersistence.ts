/**
 * Memory Persistence — Long-term agent memory with vector store integration.
 *
 * Enables the AI agent to persist and recall information across sessions:
 *   - Semantic memory (vector embeddings for similarity search)
 *   - Episodic memory (session/task execution history)
 *   - Procedural memory (learned patterns and strategies)
 *   - TTL-based memory decay
 *   - Memory consolidation (compress old memories)
 *   - Tag-based retrieval and filtering
 *
 * Usage:
 *   const memory = getAgentMemory();
 *   await memory.store({ content: 'Project uses Zod for validation', type: 'semantic' });
 *   const relevant = await memory.recall('validation library', { limit: 5 });
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('agent-memory');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MemoryType = 'semantic' | 'episodic' | 'procedural';

export interface MemoryEntry {
  id: string;
  content: string;
  type: MemoryType;
  /** Normalized embedding vector (for similarity search). */
  embedding: number[] | null;
  /** Importance score (0-1). Higher = more important. */
  importance: number;
  /** Access count — decayed memories are accessed less. */
  accessCount: number;
  /** Contextual tags for filtering. */
  tags: string[];
  /** Source of the memory (task ID, session ID, etc.). */
  source: string;
  /** Metadata for additional context. */
  metadata: Record<string, unknown>;
  createdAt: string;
  lastAccessedAt: string;
  expiresAt: string | null;
}

export interface StoreOptions {
  content: string;
  type: MemoryType;
  importance?: number;
  tags?: string[];
  source?: string;
  metadata?: Record<string, unknown>;
  ttlMs?: number;
}

export interface RecallOptions {
  /** Maximum results. Default: 10. */
  limit?: number;
  /** Filter by memory type. */
  type?: MemoryType;
  /** Filter by tags (OR match). */
  tags?: string[];
  /** Minimum importance threshold. */
  minImportance?: number;
  /** Minimum similarity threshold (0-1). Default: 0.3. */
  minSimilarity?: number;
}

export interface RecallResult {
  entry: MemoryEntry;
  similarity: number;
}

export interface MemoryStats {
  totalEntries: number;
  byType: Record<MemoryType, number>;
  avgImportance: number;
  oldestEntry: string | null;
  newestEntry: string | null;
  totalSizeEstimate: number;
}

// ---------------------------------------------------------------------------
// Simple text-based similarity (production would use real embeddings)
// ---------------------------------------------------------------------------

function computeTextSimilarity(a: string, b: string): number {
  const aTokens = new Set(a.toLowerCase().split(/\s+/).filter((t) => t.length > 2));
  const bTokens = new Set(b.toLowerCase().split(/\s+/).filter((t) => t.length > 2));

  if (aTokens.size === 0 || bTokens.size === 0) return 0;

  let intersection = 0;
  for (const token of aTokens) {
    if (bTokens.has(token)) intersection++;
  }

  // Jaccard similarity
  const union = aTokens.size + bTokens.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }

  const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
  return magnitude > 0 ? dotProduct / magnitude : 0;
}

// ---------------------------------------------------------------------------
// Agent Memory
// ---------------------------------------------------------------------------

export class AgentMemory {
  private entries = new Map<string, MemoryEntry>();
  private readonly maxEntries: number;
  private readonly embeddingDim: number;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options?: { maxEntries?: number; embeddingDim?: number }) {
    this.maxEntries = options?.maxEntries ?? 50_000;
    this.embeddingDim = options?.embeddingDim ?? 384;

    // Auto-prune expired memories every 5 minutes
    this.pruneTimer = setInterval(() => this.pruneExpired(), 300_000);
    if (this.pruneTimer.unref) this.pruneTimer.unref();
  }

  /**
   * Store a new memory entry.
   */
  async store(options: StoreOptions): Promise<MemoryEntry> {
    const id = randomUUID();
    const now = new Date().toISOString();

    const entry: MemoryEntry = {
      id,
      content: options.content,
      type: options.type,
      embedding: null, // Real implementation would call embedding API
      importance: options.importance ?? 0.5,
      accessCount: 0,
      tags: options.tags ?? [],
      source: options.source ?? 'unknown',
      metadata: options.metadata ?? {},
      createdAt: now,
      lastAccessedAt: now,
      expiresAt: options.ttlMs ? new Date(Date.now() + options.ttlMs).toISOString() : null,
    };

    // Evict lowest importance if at capacity
    if (this.entries.size >= this.maxEntries) {
      this.evictLowestImportance();
    }

    this.entries.set(id, entry);

    log.debug('Memory stored', { id, type: options.type, importance: entry.importance });
    return entry;
  }

  /**
   * Recall memories relevant to a query.
   */
  async recall(query: string, options?: RecallOptions): Promise<RecallResult[]> {
    const limit = options?.limit ?? 10;
    const minSimilarity = options?.minSimilarity ?? 0.3;
    const minImportance = options?.minImportance ?? 0;

    const candidates: RecallResult[] = [];

    for (const entry of this.entries.values()) {
      // Check expiry
      if (entry.expiresAt && new Date(entry.expiresAt) < new Date()) continue;

      // Filter by type
      if (options?.type && entry.type !== options.type) continue;

      // Filter by tags (OR match)
      if (options?.tags && options.tags.length > 0) {
        if (!options.tags.some((t) => entry.tags.includes(t))) continue;
      }

      // Filter by importance
      if (entry.importance < minImportance) continue;

      // Compute similarity
      let similarity: number;
      if (entry.embedding) {
        // Would compare against query embedding
        similarity = computeTextSimilarity(query, entry.content);
      } else {
        similarity = computeTextSimilarity(query, entry.content);
      }

      // Boost by importance
      similarity = similarity * 0.7 + entry.importance * 0.3;

      if (similarity >= minSimilarity) {
        candidates.push({ entry, similarity });
      }
    }

    // Sort by similarity (descending) and take top-k
    candidates.sort((a, b) => b.similarity - a.similarity);
    const results = candidates.slice(0, limit);

    // Update access metadata
    for (const result of results) {
      result.entry.accessCount++;
      result.entry.lastAccessedAt = new Date().toISOString();
    }

    return results;
  }

  /**
   * Get a specific memory by ID.
   */
  get(id: string): MemoryEntry | undefined {
    return this.entries.get(id);
  }

  /**
   * Update a memory's importance score.
   */
  updateImportance(id: string, importance: number): void {
    const entry = this.entries.get(id);
    if (entry) {
      entry.importance = Math.max(0, Math.min(1, importance));
    }
  }

  /**
   * Add tags to a memory.
   */
  addTags(id: string, tags: string[]): void {
    const entry = this.entries.get(id);
    if (entry) {
      entry.tags = [...new Set([...entry.tags, ...tags])];
    }
  }

  /**
   * Delete a specific memory.
   */
  delete(id: string): boolean {
    return this.entries.delete(id);
  }

  /**
   * Delete all memories matching a filter.
   */
  deleteByFilter(filter: { type?: MemoryType; tags?: string[]; source?: string }): number {
    let deleted = 0;
    for (const [id, entry] of this.entries) {
      let match = true;
      if (filter.type && entry.type !== filter.type) match = false;
      if (filter.source && entry.source !== filter.source) match = false;
      if (filter.tags && !filter.tags.some((t) => entry.tags.includes(t))) match = false;

      if (match) {
        this.entries.delete(id);
        deleted++;
      }
    }
    return deleted;
  }

  /**
   * Consolidate old memories — summarize and compress similar ones.
   */
  async consolidate(olderThanMs: number = 7 * 24 * 60 * 60 * 1000): Promise<number> {
    const cutoff = Date.now() - olderThanMs;
    const oldEntries = [...this.entries.values()].filter(
      (e) => new Date(e.createdAt).getTime() < cutoff && e.importance < 0.7,
    );

    // Group by type and source
    const groups = new Map<string, MemoryEntry[]>();
    for (const entry of oldEntries) {
      const groupKey = `${entry.type}:${entry.source}`;
      const group = groups.get(groupKey) ?? [];
      group.push(entry);
      groups.set(groupKey, group);
    }

    let consolidated = 0;
    for (const [, group] of groups) {
      if (group.length < 3) continue;

      // Keep the most important entry and boost it
      group.sort((a, b) => b.importance - a.importance);
      const keeper = group[0]!;
      keeper.importance = Math.min(1, keeper.importance + 0.1);
      keeper.metadata['consolidated_from'] = group.length;

      // Remove the rest
      for (let i = 1; i < group.length; i++) {
        this.entries.delete(group[i]!.id);
        consolidated++;
      }
    }

    if (consolidated > 0) {
      log.info('Memories consolidated', { consolidated, remaining: this.entries.size });
    }

    return consolidated;
  }

  /**
   * Get memory statistics.
   */
  getStats(): MemoryStats {
    const byType: Record<MemoryType, number> = { semantic: 0, episodic: 0, procedural: 0 };
    let totalImportance = 0;
    let oldest: string | null = null;
    let newest: string | null = null;
    let totalSize = 0;

    for (const entry of this.entries.values()) {
      byType[entry.type]++;
      totalImportance += entry.importance;
      totalSize += entry.content.length * 2;

      if (!oldest || entry.createdAt < oldest) oldest = entry.createdAt;
      if (!newest || entry.createdAt > newest) newest = entry.createdAt;
    }

    return {
      totalEntries: this.entries.size,
      byType,
      avgImportance: this.entries.size > 0 ? totalImportance / this.entries.size : 0,
      oldestEntry: oldest,
      newestEntry: newest,
      totalSizeEstimate: totalSize,
    };
  }

  /**
   * Dispose the memory system.
   */
  dispose(): void {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    this.entries.clear();
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private pruneExpired(): void {
    const now = new Date();
    let pruned = 0;
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt && new Date(entry.expiresAt) < now) {
        this.entries.delete(id);
        pruned++;
      }
    }
    if (pruned > 0) {
      log.debug('Expired memories pruned', { count: pruned });
    }
  }

  private evictLowestImportance(): void {
    let lowestId: string | null = null;
    let lowestScore = Infinity;

    for (const [id, entry] of this.entries) {
      // Score = importance * recency_factor * access_factor
      const ageDays = (Date.now() - new Date(entry.lastAccessedAt).getTime()) / 86_400_000;
      const recencyFactor = 1 / (1 + ageDays);
      const accessFactor = Math.log2(1 + entry.accessCount) / 10;
      const score = entry.importance * 0.5 + recencyFactor * 0.3 + accessFactor * 0.2;

      if (score < lowestScore) {
        lowestScore = score;
        lowestId = id;
      }
    }

    if (lowestId) {
      this.entries.delete(lowestId);
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: AgentMemory | null = null;

export function getAgentMemory(): AgentMemory {
  if (!_instance) {
    _instance = new AgentMemory();
  }
  return _instance;
}

export function resetAgentMemory(): void {
  if (_instance) {
    _instance.dispose();
    _instance = null;
  }
}
