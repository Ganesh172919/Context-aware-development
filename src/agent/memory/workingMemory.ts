/**
 * Working Memory
 *
 * Session-scoped scratchpad for the AI agent's intermediate state.
 *
 * Stores:
 *  - Current task context and goals
 *  - File snapshots read during the session
 *  - Tool call results
 *  - Intermediate reasoning steps
 *  - Decision points and chosen alternatives
 *
 * Working memory is ephemeral (per agent run) and serves as
 * the immediate context window for the LLM.
 */
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('working-memory');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MemoryEntry {
  id: string;
  type: 'file_snapshot' | 'tool_result' | 'reasoning' | 'decision' | 'context' | 'error' | 'user_input';
  content: string;
  metadata: Record<string, unknown>;
  timestamp: string;
  /** Relevance score for retrieval (higher = more relevant). */
  relevance: number;
  /** Token cost estimate for this entry. */
  tokenEstimate: number;
}

export interface MemoryStats {
  totalEntries: number;
  totalTokenEstimate: number;
  entriesByType: Record<string, number>;
  oldestEntry: string | null;
  newestEntry: string | null;
}

// ---------------------------------------------------------------------------
// Working Memory
// ---------------------------------------------------------------------------

export class WorkingMemory {
  private entries: MemoryEntry[] = [];
  private readonly maxTokenBudget: number;
  private entryCounter = 0;

  constructor(options?: { maxTokenBudget?: number }) {
    this.maxTokenBudget = options?.maxTokenBudget ?? 50_000;
  }

  /**
   * Add an entry to working memory.
   */
  add(input: {
    type: MemoryEntry['type'];
    content: string;
    metadata?: Record<string, unknown>;
    relevance?: number;
  }): MemoryEntry {
    const tokenEstimate = Math.ceil(input.content.length / 4);

    const entry: MemoryEntry = {
      id: `mem_${++this.entryCounter}`,
      type: input.type,
      content: input.content,
      metadata: input.metadata ?? {},
      timestamp: new Date().toISOString(),
      relevance: input.relevance ?? 1.0,
      tokenEstimate,
    };

    this.entries.push(entry);

    // Evict old entries if over budget
    this.enforceTokenBudget();

    return entry;
  }

  /**
   * Add a file snapshot to memory.
   */
  addFileSnapshot(filePath: string, content: string): MemoryEntry {
    return this.add({
      type: 'file_snapshot',
      content,
      metadata: { filePath, sizeBytes: content.length },
      relevance: 1.5,
    });
  }

  /**
   * Add a tool result to memory.
   */
  addToolResult(toolName: string, params: unknown, result: string, success: boolean): MemoryEntry {
    return this.add({
      type: 'tool_result',
      content: result,
      metadata: { toolName, params, success },
      relevance: success ? 1.2 : 1.5,
    });
  }

  /**
   * Add a reasoning step.
   */
  addReasoning(thought: string): MemoryEntry {
    return this.add({
      type: 'reasoning',
      content: thought,
      relevance: 0.8,
    });
  }

  /**
   * Add a decision point.
   */
  addDecision(decision: string, alternatives: string[], chosen: string): MemoryEntry {
    return this.add({
      type: 'decision',
      content: `Decision: ${decision}\nChosen: ${chosen}\nAlternatives: ${alternatives.join(', ')}`,
      metadata: { decision, alternatives, chosen },
      relevance: 1.8,
    });
  }

  /**
   * Retrieve recent entries (most recent first).
   */
  getRecent(limit = 20): MemoryEntry[] {
    return this.entries.slice(-limit).reverse();
  }

  /**
   * Retrieve entries by type.
   */
  getByType(type: MemoryEntry['type'], limit?: number): MemoryEntry[] {
    const filtered = this.entries.filter((e) => e.type === type);
    return limit ? filtered.slice(-limit) : filtered;
  }

  /**
   * Retrieve top-N entries by relevance.
   */
  getByRelevance(limit = 10): MemoryEntry[] {
    return [...this.entries]
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, limit);
  }

  /**
   * Search entries by content substring.
   */
  search(query: string, limit = 10): MemoryEntry[] {
    const lowerQuery = query.toLowerCase();
    return this.entries
      .filter((e) => e.content.toLowerCase().includes(lowerQuery))
      .slice(-limit);
  }

  /**
   * Build a context window from memory for the LLM prompt.
   * Prioritizes by relevance and recency within the token budget.
   */
  buildContextWindow(tokenBudget?: number): string {
    const budget = tokenBudget ?? this.maxTokenBudget;
    const prioritized = [...this.entries].sort((a, b) => {
      // Score = relevance * recency_weight
      const aRecency = 1 / (1 + (this.entries.length - this.entries.indexOf(a)));
      const bRecency = 1 / (1 + (this.entries.length - this.entries.indexOf(b)));
      return (b.relevance * bRecency) - (a.relevance * aRecency);
    });

    const included: MemoryEntry[] = [];
    let currentTokens = 0;

    for (const entry of prioritized) {
      if (currentTokens + entry.tokenEstimate > budget) continue;
      included.push(entry);
      currentTokens += entry.tokenEstimate;
    }

    // Sort included entries by timestamp for chronological presentation
    included.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    return included
      .map((e) => `[${e.type}] ${e.content}`)
      .join('\n\n---\n\n');
  }

  /**
   * Get memory statistics.
   */
  getStats(): MemoryStats {
    const byType: Record<string, number> = {};
    let totalTokens = 0;

    for (const entry of this.entries) {
      byType[entry.type] = (byType[entry.type] ?? 0) + 1;
      totalTokens += entry.tokenEstimate;
    }

    return {
      totalEntries: this.entries.length,
      totalTokenEstimate: totalTokens,
      entriesByType: byType,
      oldestEntry: this.entries[0]?.timestamp ?? null,
      newestEntry: this.entries[this.entries.length - 1]?.timestamp ?? null,
    };
  }

  /**
   * Clear all entries.
   */
  clear(): void {
    this.entries = [];
    this.entryCounter = 0;
  }

  /**
   * Get total estimated tokens in memory.
   */
  get totalTokens(): number {
    return this.entries.reduce((sum, e) => sum + e.tokenEstimate, 0);
  }

  /**
   * Get the number of entries.
   */
  get size(): number {
    return this.entries.length;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private enforceTokenBudget(): void {
    while (this.totalTokens > this.maxTokenBudget && this.entries.length > 1) {
      // Evict the lowest-relevance entry
      let minIdx = 0;
      let minRelevance = Infinity;
      for (let i = 0; i < this.entries.length - 1; i++) {
        if (this.entries[i]!.relevance < minRelevance) {
          minRelevance = this.entries[i]!.relevance;
          minIdx = i;
        }
      }
      this.entries.splice(minIdx, 1);
    }
  }
}
