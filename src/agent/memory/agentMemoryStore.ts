/**
 * Agent Memory Persistence — Long-term memory for AI agents.
 *
 * Provides persistent memory storage for agent sessions enabling:
 *   - Short-term memory (within a single execution)
 *   - Long-term memory (across sessions)
 *   - Episodic memory (past execution outcomes)
 *   - Semantic memory (learned patterns and facts)
 *   - Memory retrieval with relevance scoring
 *   - Memory consolidation and pruning
 *   - Context window optimization
 *   - Memory sharing between related tasks
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('agent-memory');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MemoryType = 'short_term' | 'long_term' | 'episodic' | 'semantic' | 'procedural';
export type MemoryPriority = 'critical' | 'high' | 'medium' | 'low' | 'ephemeral';

export interface MemoryEntry {
  id: string;
  type: MemoryType;
  priority: MemoryPriority;
  content: string;
  summary?: string;
  tags: string[];
  context: {
    sessionId?: string;
    taskId?: string;
    agentId?: string;
    userId?: string;
    tenantId?: string;
  };
  relevanceScore: number;
  accessCount: number;
  lastAccessed: string;
  createdAt: string;
  expiresAt?: string;
  embeddings?: number[];
  associations: string[];
  metadata: Record<string, string>;
}

export interface MemoryQuery {
  query: string;
  types?: MemoryType[];
  tags?: string[];
  sessionId?: string;
  agentId?: string;
  userId?: string;
  minRelevance?: number;
  limit?: number;
  includeExpired?: boolean;
}

export interface MemorySearchResult {
  entry: MemoryEntry;
  relevance: number;
  matchReason: string;
}

export interface ConsolidationResult {
  memoriesProcessed: number;
  memoriesConsolidated: number;
  memoriesPruned: number;
  spaceReclaimed: number;
}

export interface MemoryStats {
  totalEntries: number;
  byType: Record<MemoryType, number>;
  byPriority: Record<MemoryPriority, number>;
  avgRelevanceScore: number;
  totalAccessCount: number;
  oldestEntry: string;
  newestEntry: string;
  estimatedSizeBytes: number;
}

// ---------------------------------------------------------------------------
// Agent Memory Store
// ---------------------------------------------------------------------------

export class AgentMemoryStore {
  private readonly memories = new Map<string, MemoryEntry>();
  private readonly tagIndex = new Map<string, Set<string>>();
  private readonly sessionIndex = new Map<string, Set<string>>();
  private readonly agentIndex = new Map<string, Set<string>>();
  private readonly maxMemories: number;
  private readonly maxPerSession: number;

  constructor(options?: { maxMemories?: number; maxPerSession?: number }) {
    this.maxMemories = options?.maxMemories ?? 10000;
    this.maxPerSession = options?.maxPerSession ?? 500;
  }

  // -----------------------------------------------------------------------
  // Store memory
  // -----------------------------------------------------------------------

  store(options: {
    type: MemoryType;
    content: string;
    summary?: string;
    priority?: MemoryPriority;
    tags?: string[];
    context?: MemoryEntry['context'];
    associations?: string[];
    metadata?: Record<string, string>;
    ttlMs?: number;
  }): MemoryEntry {
    const entry: MemoryEntry = {
      id: randomUUID(),
      type: options.type,
      priority: options.priority ?? 'medium',
      content: options.content,
      tags: options.tags ?? [],
      context: options.context ?? {},
      relevanceScore: this.calculateInitialRelevance(options.type, options.priority ?? 'medium'),
      accessCount: 0,
      lastAccessed: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      associations: options.associations ?? [],
      metadata: options.metadata ?? {},
    };
    if (options.summary !== undefined) entry.summary = options.summary;
    if (options.ttlMs !== undefined && options.ttlMs > 0) {
      entry.expiresAt = new Date(Date.now() + options.ttlMs).toISOString();
    }

    this.memories.set(entry.id, entry);
    this.indexEntry(entry);

    // Enforce limits
    if (this.memories.size > this.maxMemories) {
      this.pruneLowestPriority(Math.floor(this.maxMemories * 0.1));
    }

    log.debug('Memory stored', { id: entry.id, type: entry.type, priority: entry.priority });
    return entry;
  }

  // -----------------------------------------------------------------------
  // Store helpers for specific types
  // -----------------------------------------------------------------------

  storeShortTerm(content: string, context: MemoryEntry['context'], tags?: string[]): MemoryEntry {
    return this.store({
      type: 'short_term',
      content,
      priority: 'medium',
      ...(tags !== undefined ? { tags } : {}),
      context,
      ttlMs: 30 * 60 * 1000, // 30 minutes
    });
  }

  storeLongTerm(content: string, summary: string, context: MemoryEntry['context'], tags?: string[]): MemoryEntry {
    return this.store({
      type: 'long_term',
      content,
      summary,
      priority: 'high',
      ...(tags !== undefined ? { tags } : {}),
      context,
    });
  }

  storeEpisodic(taskDescription: string, outcome: string, score: number, context: MemoryEntry['context']): MemoryEntry {
    return this.store({
      type: 'episodic',
      content: `Task: ${taskDescription}\nOutcome: ${outcome}\nScore: ${score}`,
      summary: `${outcome} (score: ${score})`,
      priority: score > 80 ? 'high' : 'medium',
      tags: ['execution_outcome', score > 80 ? 'success' : 'needs_improvement'],
      context,
      metadata: { score: String(score) },
    });
  }

  storeSemantic(fact: string, category: string, confidence: number, context: MemoryEntry['context']): MemoryEntry {
    return this.store({
      type: 'semantic',
      content: fact,
      priority: confidence > 0.8 ? 'high' : 'medium',
      tags: [category, 'learned_fact'],
      context,
      metadata: { confidence: String(confidence), category },
    });
  }

  storeProcedural(procedure: string, steps: string[], context: MemoryEntry['context']): MemoryEntry {
    return this.store({
      type: 'procedural',
      content: `Procedure: ${procedure}\nSteps:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      summary: procedure,
      priority: 'high',
      tags: ['procedure', 'how_to'],
      context,
    });
  }

  // -----------------------------------------------------------------------
  // Retrieval
  // -----------------------------------------------------------------------

  retrieve(query: MemoryQuery): MemorySearchResult[] {
    const candidates: MemorySearchResult[] = [];
    const now = new Date();

    for (const entry of this.memories.values()) {
      // Filter by type
      if (query.types && !query.types.includes(entry.type)) continue;

      // Filter by session
      if (query.sessionId && entry.context.sessionId !== query.sessionId) continue;

      // Filter by agent
      if (query.agentId && entry.context.agentId !== query.agentId) continue;

      // Filter by user
      if (query.userId && entry.context.userId !== query.userId) continue;

      // Filter expired
      if (!query.includeExpired && entry.expiresAt && new Date(entry.expiresAt) < now) continue;

      // Filter by tags
      if (query.tags) {
        const hasTag = query.tags.some((t) => entry.tags.includes(t));
        if (!hasTag) continue;
      }

      // Calculate relevance
      const relevance = this.calculateRelevance(query.query, entry);

      // Filter by minimum relevance
      if (query.minRelevance && relevance < query.minRelevance) continue;

      candidates.push({
        entry,
        relevance,
        matchReason: this.getMatchReason(query.query, entry, relevance),
      });
    }

    // Sort by relevance descending
    candidates.sort((a, b) => b.relevance - a.relevance);

    // Apply limit
    const results = candidates.slice(0, query.limit ?? 10);

    // Update access counts
    for (const result of results) {
      result.entry.accessCount++;
      result.entry.lastAccessed = new Date().toISOString();
    }

    return results;
  }

  getById(id: string): MemoryEntry | undefined {
    const entry = this.memories.get(id);
    if (entry) {
      entry.accessCount++;
      entry.lastAccessed = new Date().toISOString();
    }
    return entry;
  }

  getBySession(sessionId: string): MemoryEntry[] {
    const ids = this.sessionIndex.get(sessionId) ?? new Set();
    return [...ids].map((id) => this.memories.get(id)!).filter(Boolean);
  }

  getByAgent(agentId: string): MemoryEntry[] {
    const ids = this.agentIndex.get(agentId) ?? new Set();
    return [...ids].map((id) => this.memories.get(id)!).filter(Boolean);
  }

  getByTags(tags: string[]): MemoryEntry[] {
    const resultIds = new Set<string>();
    for (const tag of tags) {
      const ids = this.tagIndex.get(tag);
      if (ids) {
        for (const id of ids) resultIds.add(id);
      }
    }
    return [...resultIds].map((id) => this.memories.get(id)!).filter(Boolean);
  }

  // -----------------------------------------------------------------------
  // Relevance calculation
  // -----------------------------------------------------------------------

  private calculateRelevance(query: string, entry: MemoryEntry): number {
    const queryWords = new Set(query.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
    const contentWords = new Set(
      (entry.content + ' ' + (entry.summary ?? '') + ' ' + entry.tags.join(' '))
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 2),
    );

    // Word overlap score
    let overlap = 0;
    for (const word of queryWords) {
      if (contentWords.has(word)) overlap++;
    }
    const wordScore = queryWords.size > 0 ? (overlap / queryWords.size) * 100 : 0;

    // Recency score (newer = more relevant)
    const ageHours = (Date.now() - new Date(entry.createdAt).getTime()) / (1000 * 60 * 60);
    const recencyScore = Math.max(0, 100 - ageHours * 0.5);

    // Priority boost
    const priorityBoost: Record<MemoryPriority, number> = {
      critical: 30, high: 20, medium: 10, low: 5, ephemeral: 0,
    };

    // Access count boost (frequently accessed = more relevant)
    const accessBoost = Math.min(15, entry.accessCount * 2);

    // Combine scores
    const totalScore = wordScore * 0.5 + recencyScore * 0.2 + (priorityBoost[entry.priority] ?? 0) * 0.2 + accessBoost * 0.1;

    return Math.round(Math.min(100, totalScore));
  }

  private calculateInitialRelevance(type: MemoryType, priority: MemoryPriority): number {
    const typeBase: Record<MemoryType, number> = {
      short_term: 50, long_term: 70, episodic: 60, semantic: 75, procedural: 80,
    };
    const priorityBoost: Record<MemoryPriority, number> = {
      critical: 20, high: 15, medium: 10, low: 5, ephemeral: 0,
    };
    return (typeBase[type] ?? 50) + (priorityBoost[priority] ?? 0);
  }

  private getMatchReason(query: string, entry: MemoryEntry, relevance: number): string {
    if (relevance > 80) return 'Strong content match';
    if (relevance > 60) return 'Good content match with recency';
    if (relevance > 40) return 'Partial content match';
    if (relevance > 20) return 'Tag or priority match';
    return 'Weak match';
  }

  // -----------------------------------------------------------------------
  // Memory consolidation
  // -----------------------------------------------------------------------

  consolidate(): ConsolidationResult {
    let processed = 0;
    let consolidated = 0;
    let pruned = 0;
    let spaceReclaimed = 0;

    const now = new Date();

    // Remove expired memories
    for (const [id, entry] of this.memories) {
      processed++;
      if (entry.expiresAt && new Date(entry.expiresAt) < now) {
        spaceReclaimed += entry.content.length;
        this.removeEntry(id);
        pruned++;
      }
    }

    // Consolidate short-term to long-term (high access + old enough)
    for (const [id, entry] of this.memories) {
      if (entry.type === 'short_term' && entry.accessCount >= 3) {
        entry.type = 'long_term';
        delete entry.expiresAt;
        entry.priority = 'medium';
        consolidated++;
      }
    }

    // Prune low-relevance ephemeral memories
    const ephemeral = [...this.memories.values()]
      .filter((e) => e.priority === 'ephemeral' && e.accessCount === 0)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const pruneCount = Math.max(0, ephemeral.length - 100);
    for (let i = 0; i < pruneCount; i++) {
      spaceReclaimed += ephemeral[i]!.content.length;
      this.removeEntry(ephemeral[i]!.id);
      pruned++;
    }

    log.info('Memory consolidation complete', { processed, consolidated, pruned, spaceReclaimed });
    return { memoriesProcessed: processed, memoriesConsolidated: consolidated, memoriesPruned: pruned, spaceReclaimed };
  }

  // -----------------------------------------------------------------------
  // Association management
  // -----------------------------------------------------------------------

  associate(memoryId1: string, memoryId2: string): void {
    const m1 = this.memories.get(memoryId1);
    const m2 = this.memories.get(memoryId2);
    if (m1 && m2) {
      if (!m1.associations.includes(memoryId2)) m1.associations.push(memoryId2);
      if (!m2.associations.includes(memoryId1)) m2.associations.push(memoryId1);
    }
  }

  getAssociations(memoryId: string): MemoryEntry[] {
    const entry = this.memories.get(memoryId);
    if (!entry) return [];
    return entry.associations.map((id) => this.memories.get(id)!).filter(Boolean);
  }

  // -----------------------------------------------------------------------
  // Context window optimization
  // -----------------------------------------------------------------------

  buildContextWindow(query: string, maxTokens: number, context: { sessionId?: string; agentId?: string; userId?: string }): {
    memories: MemoryEntry[];
    totalTokenEstimate: number;
    truncated: boolean;
  } {
    const memoryQuery: MemoryQuery = {
      query,
      limit: 50,
      minRelevance: 15,
    };
    if (context.sessionId !== undefined) memoryQuery.sessionId = context.sessionId;
    if (context.agentId !== undefined) memoryQuery.agentId = context.agentId;
    if (context.userId !== undefined) memoryQuery.userId = context.userId;

    const results = this.retrieve(memoryQuery);

    const selected: MemoryEntry[] = [];
    let totalTokens = 0;

    for (const result of results) {
      const entryTokens = Math.ceil(result.entry.content.length / 4);
      if (totalTokens + entryTokens > maxTokens) {
        return { memories: selected, totalTokenEstimate: totalTokens, truncated: true };
      }
      selected.push(result.entry);
      totalTokens += entryTokens;
    }

    return { memories: selected, totalTokenEstimate: totalTokens, truncated: false };
  }

  // -----------------------------------------------------------------------
  // Index management
  // -----------------------------------------------------------------------

  private indexEntry(entry: MemoryEntry): void {
    for (const tag of entry.tags) {
      let tagSet = this.tagIndex.get(tag);
      if (!tagSet) { tagSet = new Set(); this.tagIndex.set(tag, tagSet); }
      tagSet.add(entry.id);
    }
    if (entry.context.sessionId) {
      let sessionSet = this.sessionIndex.get(entry.context.sessionId);
      if (!sessionSet) { sessionSet = new Set(); this.sessionIndex.set(entry.context.sessionId, sessionSet); }
      sessionSet.add(entry.id);
    }
    if (entry.context.agentId) {
      let agentSet = this.agentIndex.get(entry.context.agentId);
      if (!agentSet) { agentSet = new Set(); this.agentIndex.set(entry.context.agentId, agentSet); }
      agentSet.add(entry.id);
    }
  }

  private removeEntry(id: string): void {
    const entry = this.memories.get(id);
    if (!entry) return;

    for (const tag of entry.tags) {
      this.tagIndex.get(tag)?.delete(id);
    }
    if (entry.context.sessionId) this.sessionIndex.get(entry.context.sessionId)?.delete(id);
    if (entry.context.agentId) this.agentIndex.get(entry.context.agentId)?.delete(id);
    this.memories.delete(id);
  }

  private pruneLowestPriority(count: number): void {
    const sorted = [...this.memories.values()].sort((a, b) => {
      const priorityOrder: Record<MemoryPriority, number> = { ephemeral: 0, low: 1, medium: 2, high: 3, critical: 4 };
      const pDiff = (priorityOrder[a.priority] ?? 0) - (priorityOrder[b.priority] ?? 0);
      if (pDiff !== 0) return pDiff;
      return a.accessCount - b.accessCount;
    });

    for (let i = 0; i < Math.min(count, sorted.length); i++) {
      this.removeEntry(sorted[i]!.id);
    }
  }

  // -----------------------------------------------------------------------
  // Stats
  // -----------------------------------------------------------------------

  getStats(): MemoryStats {
    const byType: Record<MemoryType, number> = { short_term: 0, long_term: 0, episodic: 0, semantic: 0, procedural: 0 };
    const byPriority: Record<MemoryPriority, number> = { critical: 0, high: 0, medium: 0, low: 0, ephemeral: 0 };
    let totalRelevance = 0;
    let totalAccess = 0;
    let oldest = '';
    let newest = '';
    let totalSize = 0;

    for (const entry of this.memories.values()) {
      byType[entry.type]++;
      byPriority[entry.priority]++;
      totalRelevance += entry.relevanceScore;
      totalAccess += entry.accessCount;
      totalSize += entry.content.length;
      if (!oldest || entry.createdAt < oldest) oldest = entry.createdAt;
      if (!newest || entry.createdAt > newest) newest = entry.createdAt;
    }

    return {
      totalEntries: this.memories.size,
      byType, byPriority,
      avgRelevanceScore: this.memories.size > 0 ? Math.round(totalRelevance / this.memories.size) : 0,
      totalAccessCount: totalAccess,
      oldestEntry: oldest,
      newestEntry: newest,
      estimatedSizeBytes: totalSize * 2, // UTF-16 estimate
    };
  }

  clear(): void {
    this.memories.clear();
    this.tagIndex.clear();
    this.sessionIndex.clear();
    this.agentIndex.clear();
  }
}

let _store: AgentMemoryStore | null = null;
export function getAgentMemoryStore(): AgentMemoryStore { if (!_store) _store = new AgentMemoryStore(); return _store; }
export function resetAgentMemoryStore(): void { _store = null; }
