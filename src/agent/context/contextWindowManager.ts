/**
 * Context Window Manager — Intelligent context management with sliding window.
 *
 * Manages the LLM context window to maximize relevant information:
 *   - Sliding window with priority-based retention
 *   - Automatic summarization of old context entries
 *   - Token-aware capacity management
 *   - Section prioritization (system > recent actions > history)
 *   - Context compression for long conversations
 *   - Context snapshot and restore
 *
 * Usage:
 *   const ctx = new ContextWindowManager({ maxTokens: 16_000 });
 *   ctx.addEntry({ role: 'system', content: 'You are...', priority: 10 });
 *   ctx.addEntry({ role: 'user', content: requirement, priority: 8 });
 *   const window = ctx.buildWindow();  // Returns entries within token budget
 */

import { createLogger } from '../../core/logging/logger.js';
import { estimateTextTokens } from '../efficiency/tokens.js';

const log = createLogger('context-window');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ContextRole = 'system' | 'user' | 'assistant' | 'tool' | 'context' | 'summary';

export interface ContextEntry {
  id: string;
  role: ContextRole;
  content: string;
  /** Priority (0-10, higher = more important). */
  priority: number;
  /** Estimated token count. */
  tokens: number;
  /** Whether this entry can be summarized/evicted. */
  pinned: boolean;
  /** Tags for filtering. */
  tags: string[];
  /** Timestamp for ordering. */
  timestamp: number;
  /** Whether this is a summary of older entries. */
  isSummary: boolean;
  /** IDs of entries this summarizes (if isSummary). */
  summarizes: string[];
}

export interface AddEntryOptions {
  role: ContextRole;
  content: string;
  priority?: number;
  pinned?: boolean;
  tags?: string[];
}

export interface ContextWindow {
  entries: ContextEntry[];
  totalTokens: number;
  maxTokens: number;
  utilization: number;
  summarized: number;
  evicted: number;
}

export interface ContextWindowConfig {
  /** Maximum tokens for the context window. Default: 16_000. */
  maxTokens?: number;
  /** Reserve tokens for the model response. Default: 2_000. */
  reserveTokens?: number;
  /** Enable auto-summarization of old entries. Default: true. */
  autoSummarize?: boolean;
  /** Number of entries to summarize together. Default: 5. */
  summarizeBatchSize?: number;
  /** Custom token estimator function. */
  tokenEstimator?: (text: string) => number;
}

// ---------------------------------------------------------------------------
// Token estimation (simple heuristic: ~4 chars per token)
// ---------------------------------------------------------------------------

function defaultTokenEstimator(text: string): number {
  return estimateTextTokens(text);
}

// ---------------------------------------------------------------------------
// Context Window Manager
// ---------------------------------------------------------------------------

let _entryCounter = 0;

export class ContextWindowManager {
  private entries: ContextEntry[] = [];
  private readonly config: Required<Omit<ContextWindowConfig, 'tokenEstimator'>>;
  private readonly estimateTokens: (text: string) => number;
  private summarizedCount = 0;
  private evictedCount = 0;

  constructor(config?: ContextWindowConfig) {
    this.config = {
      maxTokens: config?.maxTokens ?? 16_000,
      reserveTokens: config?.reserveTokens ?? 2_000,
      autoSummarize: config?.autoSummarize ?? true,
      summarizeBatchSize: config?.summarizeBatchSize ?? 5,
    };
    this.estimateTokens = config?.tokenEstimator ?? defaultTokenEstimator;
  }

  /**
   * Add an entry to the context window.
   */
  addEntry(options: AddEntryOptions): ContextEntry {
    const tokens = this.estimateTokens(options.content);
    const entry: ContextEntry = {
      id: `ctx_${++_entryCounter}`,
      role: options.role,
      content: options.content,
      priority: options.priority ?? 5,
      tokens,
      pinned: options.pinned ?? (options.role === 'system'),
      tags: options.tags ?? [],
      timestamp: Date.now(),
      isSummary: false,
      summarizes: [],
    };

    this.entries.push(entry);

    // Auto-compact if over budget
    const available = this.config.maxTokens - this.config.reserveTokens;
    if (this.getTotalTokens() > available) {
      this.compact();
    }

    return entry;
  }

  /**
   * Build the context window (entries within token budget, sorted by priority/time).
   */
  buildWindow(): ContextWindow {
    const available = this.config.maxTokens - this.config.reserveTokens;

    // Sort by: pinned first, then priority (desc), then recency (newest first)
    const sorted = [...this.entries].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.priority !== b.priority) return b.priority - a.priority;
      return b.timestamp - a.timestamp;
    });

    const selected: ContextEntry[] = [];
    let totalTokens = 0;

    for (const entry of sorted) {
      if (totalTokens + entry.tokens <= available) {
        selected.push(entry);
        totalTokens += entry.tokens;
      }
    }

    // Re-sort by timestamp for natural conversation flow
    selected.sort((a, b) => a.timestamp - b.timestamp);

    return {
      entries: selected,
      totalTokens,
      maxTokens: this.config.maxTokens,
      utilization: totalTokens / this.config.maxTokens,
      summarized: this.summarizedCount,
      evicted: this.evictedCount,
    };
  }

  /**
   * Compact the context by summarizing or evicting low-priority entries.
   */
  compact(): void {
    const available = this.config.maxTokens - this.config.reserveTokens;

    // 1. First, try summarization
    if (this.config.autoSummarize) {
      this.summarizeOldEntries();
    }

    // 2. If still over budget, evict lowest priority entries
    while (this.getTotalTokens() > available && this.entries.length > 0) {
      const evictable = this.entries
        .filter((e) => !e.pinned)
        .sort((a, b) => a.priority - b.priority || a.timestamp - b.timestamp);

      if (evictable.length === 0) break;

      const victim = evictable[0]!;
      this.entries = this.entries.filter((e) => e.id !== victim.id);
      this.evictedCount++;
    }
  }

  /**
   * Get the total token count of all entries.
   */
  getTotalTokens(): number {
    return this.entries.reduce((sum, e) => sum + e.tokens, 0);
  }

  /**
   * Get the number of entries.
   */
  getEntryCount(): number {
    return this.entries.length;
  }

  /**
   * Get available tokens (considering reserves).
   */
  getAvailableTokens(): number {
    const used = this.getTotalTokens();
    const available = this.config.maxTokens - this.config.reserveTokens;
    return Math.max(0, available - used);
  }

  /**
   * Get entries by role.
   */
  getEntriesByRole(role: ContextRole): ContextEntry[] {
    return this.entries.filter((e) => e.role === role);
  }

  /**
   * Get entries by tag.
   */
  getEntriesByTag(tag: string): ContextEntry[] {
    return this.entries.filter((e) => e.tags.includes(tag));
  }

  /**
   * Remove an entry by ID.
   */
  removeEntry(id: string): boolean {
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.entries.splice(idx, 1);
    return true;
  }

  /**
   * Update an entry's priority.
   */
  updatePriority(id: string, priority: number): void {
    const entry = this.entries.find((e) => e.id === id);
    if (entry) {
      entry.priority = Math.max(0, Math.min(10, priority));
    }
  }

  /**
   * Take a snapshot of the current context (for restore/branching).
   */
  snapshot(): ContextEntry[] {
    return this.entries.map((e) => ({ ...e, tags: [...e.tags] }));
  }

  /**
   * Restore from a snapshot.
   */
  restore(snapshot: ContextEntry[]): void {
    this.entries = snapshot.map((e) => ({ ...e, tags: [...e.tags] }));
  }

  /**
   * Clear all entries.
   */
  clear(): void {
    this.entries = [];
    this.summarizedCount = 0;
    this.evictedCount = 0;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private summarizeOldEntries(): void {
    // Find non-pinned entries sorted by age (oldest first)
    const summarizable = this.entries
      .filter((e) => !e.pinned && !e.isSummary && e.role !== 'system')
      .sort((a, b) => a.timestamp - b.timestamp);

    if (summarizable.length < this.config.summarizeBatchSize) return;

    const batch = summarizable.slice(0, this.config.summarizeBatchSize);

    // Create a simple summary (real implementation would use LLM)
    const summaryContent = batch
      .map((e) => `[${e.role}] ${e.content.slice(0, 100)}${e.content.length > 100 ? '...' : ''}`)
      .join('\n');

    const summaryTokens = this.estimateTokens(summaryContent);
    const batchTokens = batch.reduce((sum, e) => sum + e.tokens, 0);

    // Only summarize if it saves tokens
    if (summaryTokens < batchTokens * 0.7) {
      const summary: ContextEntry = {
        id: `ctx_${++_entryCounter}`,
        role: 'summary',
        content: `[Summary of ${batch.length} entries]\n${summaryContent}`,
        priority: 3,
        tokens: summaryTokens,
        pinned: false,
        tags: ['summary'],
        timestamp: batch[0]!.timestamp,
        isSummary: true,
        summarizes: batch.map((e) => e.id),
      };

      // Remove originals, add summary
      const batchIds = new Set(batch.map((e) => e.id));
      this.entries = this.entries.filter((e) => !batchIds.has(e.id));
      this.entries.push(summary);
      this.summarizedCount += batch.length;

      log.debug('Context entries summarized', {
        batchSize: batch.length,
        tokensSaved: batchTokens - summaryTokens,
      });
    }
  }
}
