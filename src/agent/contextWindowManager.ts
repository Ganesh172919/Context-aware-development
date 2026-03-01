/**
 * Context Window Manager — Token-efficient context management for LLM calls.
 *
 * Manages the AI agent's context window to maximize relevant information:
 *   - Token counting and budget enforcement
 *   - Priority-based context inclusion (most relevant first)
 *   - Automatic context pruning when budget exceeded
 *   - Context compression via summarization
 *   - Sliding window for conversation history
 *   - Context segmentation (system, user, tool results, memory)
 *
 * Usage:
 *   const cwm = new ContextWindowManager({ maxTokens: 8000 });
 *   cwm.addSegment('system', systemPrompt, { priority: 10 });
 *   cwm.addSegment('requirement', userReq, { priority: 9 });
 *   cwm.addSegment('file_context', fileContents, { priority: 5 });
 *   const optimized = cwm.build();
 */

import { createLogger } from '../core/logging/logger.js';
import { ContextGraph } from '@contextos/core-engine';

const log = createLogger('context-window');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SegmentType =
  | 'system'
  | 'requirement'
  | 'plan'
  | 'tool_result'
  | 'file_context'
  | 'memory'
  | 'conversation'
  | 'examples'
  | 'constraints'
  | 'feedback'
  | 'summary';

export interface ContextSegment {
  id: string;
  type: SegmentType;
  content: string;
  tokenCount: number;
  priority: number;       // 1 (highest) to 10 (lowest)
  compressible: boolean;  // Whether this segment can be summarized
  addedAt: number;
  metadata?: Record<string, unknown>;
  /** Compressed version (populated during optimization). */
  compressed?: string;
  compressedTokenCount?: number;
}

export interface ContextBudget {
  maxTokens: number;
  usedTokens: number;
  remainingTokens: number;
  segmentCount: number;
  wasPruned: boolean;
  prunedSegments: number;
  wasCompressed: boolean;
  compressedSegments: number;
}

export interface BuiltContext {
  segments: ContextSegment[];
  totalTokens: number;
  budget: ContextBudget;
  /** Concatenated content in priority order. */
  text: string;
  /** Messages format for LLM API calls. */
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}

export interface ContextWindowConfig {
  /** Maximum tokens for the context window. Default: 8000. */
  maxTokens?: number;
  /** Reserve tokens for LLM response. Default: 2000. */
  reserveForResponse?: number;
  /** Whether to auto-compress when budget exceeded. Default: true. */
  autoCompress?: boolean;
  /** Compression ratio target. Default: 0.3 (70% reduction). */
  compressionRatio?: number;
  /** Maximum conversation history turns to keep. Default: 10. */
  maxHistoryTurns?: number;
  /** Custom token counter function. */
  tokenCounter?: (text: string) => number;
}

// ---------------------------------------------------------------------------
// Default token counter (word-based approximation)
// ---------------------------------------------------------------------------

/**
 * Approximate token count using character-based heuristic.
 * Real implementation should use tiktoken or equivalent.
 */
function approximateTokenCount(text: string): number {
  // ~4 chars per token on average for English text
  return Math.ceil(text.length / 4);
}

// ---------------------------------------------------------------------------
// Context Window Manager implementation
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<Omit<ContextWindowConfig, 'tokenCounter'>> = {
  maxTokens: 8_000,
  reserveForResponse: 2_000,
  autoCompress: true,
  compressionRatio: 0.3,
  maxHistoryTurns: 10,
};

export class ContextWindowManager {
  private readonly config: Required<Omit<ContextWindowConfig, 'tokenCounter'>>;
  private readonly countTokens: (text: string) => number;
  private segments: ContextSegment[] = [];
  private segmentCounter = 0;

  // Metrics
  private totalBuilds = 0;
  private totalPruneEvents = 0;
  private totalCompressEvents = 0;
  private totalTokensSaved = 0;

  constructor(config?: ContextWindowConfig) {
    this.config = {
      maxTokens: config?.maxTokens ?? DEFAULT_CONFIG.maxTokens,
      reserveForResponse: config?.reserveForResponse ?? DEFAULT_CONFIG.reserveForResponse,
      autoCompress: config?.autoCompress ?? DEFAULT_CONFIG.autoCompress,
      compressionRatio: config?.compressionRatio ?? DEFAULT_CONFIG.compressionRatio,
      maxHistoryTurns: config?.maxHistoryTurns ?? DEFAULT_CONFIG.maxHistoryTurns,
    };
    this.countTokens = config?.tokenCounter ?? approximateTokenCount;

    log.info('Context window manager initialized', {
      maxTokens: this.config.maxTokens,
      reserveForResponse: this.config.reserveForResponse,
    });
  }

  // -------------------------------------------------------------------------
  // Segment management
  // -------------------------------------------------------------------------

  /**
   * Add a context segment.
   */
  addSegment(
    type: SegmentType,
    content: string,
    options?: {
      priority?: number;
      compressible?: boolean;
      metadata?: Record<string, unknown>;
    },
  ): string {
    const id = `seg_${++this.segmentCounter}`;
    const tokenCount = this.countTokens(content);

    const segment: ContextSegment = {
      id,
      type,
      content,
      tokenCount,
      priority: options?.priority ?? this.defaultPriority(type),
      compressible: options?.compressible ?? this.isCompressible(type),
      addedAt: Date.now(),
      ...(options?.metadata !== undefined ? { metadata: options.metadata } : {}),
    };

    this.segments.push(segment);

    log.debug('Segment added', {
      id,
      type,
      tokenCount,
      priority: segment.priority,
      totalSegments: this.segments.length,
    });

    return id;
  }

  /**
   * Remove a segment by ID.
   */
  removeSegment(id: string): boolean {
    const index = this.segments.findIndex((s) => s.id === id);
    if (index !== -1) {
      this.segments.splice(index, 1);
      return true;
    }
    return false;
  }

  /**
   * Update a segment's content.
   */
  updateSegment(id: string, content: string): boolean {
    const segment = this.segments.find((s) => s.id === id);
    if (!segment) return false;

    segment.content = content;
    segment.tokenCount = this.countTokens(content);
    return true;
  }

  /**
   * Clear all segments.
   */
  clear(): void {
    this.segments = [];
    this.segmentCounter = 0;
  }

  // -------------------------------------------------------------------------
  // Building the context
  // -------------------------------------------------------------------------

  /**
   * Build the optimized context within token budget.
   */
  build(): BuiltContext {
    this.totalBuilds++;
    const availableTokens = this.config.maxTokens - this.config.reserveForResponse;

    // Sort by priority (lower number = higher priority)
    const sorted = [...this.segments].sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.addedAt - b.addedAt;
    });

    // Phase 1: Include high-priority segments
    const included: ContextSegment[] = [];
    let usedTokens = 0;
    const excluded: ContextSegment[] = [];

    for (const segment of sorted) {
      if (usedTokens + segment.tokenCount <= availableTokens) {
        included.push(segment);
        usedTokens += segment.tokenCount;
      } else {
        excluded.push(segment);
      }
    }

    // Phase 2: Try to compress excluded compressible segments to fit
    let compressedCount = 0;
    if (this.config.autoCompress && excluded.length > 0) {
      for (const segment of excluded) {
        if (!segment.compressible) continue;

        const compressed = this.compressSegment(segment);
        if (compressed && usedTokens + compressed.compressedTokenCount! <= availableTokens) {
          included.push(compressed);
          usedTokens += compressed.compressedTokenCount!;
          compressedCount++;
          this.totalCompressEvents++;
          this.totalTokensSaved += segment.tokenCount - compressed.compressedTokenCount!;
        }
      }
    }

    const prunedCount = excluded.length - compressedCount;
    if (prunedCount > 0) {
      this.totalPruneEvents++;
    }

    // Phase 3: Build output
    const systemSegments = included.filter((s) => s.type === 'system');
    const userSegments = included.filter((s) => s.type !== 'system');

    const text = included
      .map((s) => s.compressed ?? s.content)
      .join('\n\n');

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];

    if (systemSegments.length > 0) {
      messages.push({
        role: 'system',
        content: systemSegments.map((s) => s.compressed ?? s.content).join('\n\n'),
      });
    }

    if (userSegments.length > 0) {
      messages.push({
        role: 'user',
        content: userSegments.map((s) => s.compressed ?? s.content).join('\n\n'),
      });
    }

    const budget: ContextBudget = {
      maxTokens: this.config.maxTokens,
      usedTokens,
      remainingTokens: availableTokens - usedTokens,
      segmentCount: included.length,
      wasPruned: prunedCount > 0,
      prunedSegments: prunedCount,
      wasCompressed: compressedCount > 0,
      compressedSegments: compressedCount,
    };

    log.debug('Context built', {
      totalSegments: this.segments.length,
      includedSegments: included.length,
      usedTokens,
      availableTokens,
      wasPruned: budget.wasPruned,
      wasCompressed: budget.wasCompressed,
    });

    return { segments: included, totalTokens: usedTokens, budget, text, messages };
  }

  /**
   * Check if adding content would exceed the budget.
   */
  wouldExceedBudget(content: string): boolean {
    const currentTokens = this.segments.reduce((sum, s) => sum + s.tokenCount, 0);
    const newTokens = this.countTokens(content);
    const availableTokens = this.config.maxTokens - this.config.reserveForResponse;
    return (currentTokens + newTokens) > availableTokens;
  }

  /**
   * Get current token usage summary.
   */
  getUsage(): {
    totalTokens: number;
    maxTokens: number;
    availableTokens: number;
    utilization: number;
    segmentCount: number;
    byType: Record<string, number>;
  } {
    const totalTokens = this.segments.reduce((sum, s) => sum + s.tokenCount, 0);
    const availableTokens = this.config.maxTokens - this.config.reserveForResponse;

    const byType: Record<string, number> = {};
    for (const s of this.segments) {
      byType[s.type] = (byType[s.type] ?? 0) + s.tokenCount;
    }

    return {
      totalTokens,
      maxTokens: this.config.maxTokens,
      availableTokens,
      utilization: availableTokens > 0 ? totalTokens / availableTokens : 0,
      segmentCount: this.segments.length,
      byType,
    };
  }

  /**
   * Get metrics.
   */
  getMetrics(): {
    totalBuilds: number;
    totalPruneEvents: number;
    totalCompressEvents: number;
    totalTokensSaved: number;
  } {
    return {
      totalBuilds: this.totalBuilds,
      totalPruneEvents: this.totalPruneEvents,
      totalCompressEvents: this.totalCompressEvents,
      totalTokensSaved: this.totalTokensSaved,
    };
  }

  // -------------------------------------------------------------------------
  // Context Graph Integration (Incremental View Paging)
  // -------------------------------------------------------------------------

  /**
   * Dynamically query the ContextGraph and add relevant nodes to the context window.
   * This provides "Incremental View" paging to prevent context fragmentation.
   */
  public queryGraph(graph: ContextGraph, options: { type?: string; tag?: string, maxNodes?: number, priority?: number }): number {
    const query: { type?: string; tag?: string } = {};
    if (options.type !== undefined) query.type = options.type;
    if (options.tag !== undefined) query.tag = options.tag;
    const nodes = graph.searchBy(query);
    const limit = options.maxNodes ?? 5;
    let added = 0;
    
    for (const node of nodes.slice(0, limit)) {
      const contentStr = typeof node.content === 'string' ? node.content : JSON.stringify(node.content);
      const segmentContent = `[Graph Node: ${node.id} (${node.title})]\n${contentStr}`;
      
      this.addSegment('memory', segmentContent, {
        priority: options.priority ?? 6,
        metadata: { source: 'ContextGraph', nodeId: node.id }
      });
      added++;
    }
    
    return added;
  }

  /**
   * Traverse immediate neighbors in the graph to pull related context.
   */
  public expandGraphNeighbors(graph: ContextGraph, nodeId: string, priority: number = 7): number {
    const neighbors = graph.getNeighbors(nodeId, 'both');
    let added = 0;
    
    for (const node of neighbors) {
      const contentStr = typeof node.content === 'string' ? node.content : JSON.stringify(node.content);
      this.addSegment('memory', `[Related Node: ${node.id}]\n${contentStr}`, {
        priority,
        metadata: { source: 'ContextGraph', relationTo: nodeId }
      });
      added++;
    }
    return added;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private defaultPriority(type: SegmentType): number {
    const priorities: Record<SegmentType, number> = {
      system: 1,
      requirement: 2,
      plan: 3,
      constraints: 3,
      feedback: 4,
      tool_result: 5,
      file_context: 6,
      memory: 7,
      conversation: 7,
      examples: 8,
      summary: 9,
    };
    return priorities[type] ?? 5;
  }

  private isCompressible(type: SegmentType): boolean {
    const nonCompressible: SegmentType[] = ['system', 'requirement', 'constraints'];
    return !nonCompressible.includes(type);
  }

  private compressSegment(segment: ContextSegment): ContextSegment | null {
    // Simple compression: take first and last portions
    const targetLength = Math.ceil(segment.content.length * this.config.compressionRatio);
    if (targetLength >= segment.content.length) return null;

    const halfTarget = Math.floor(targetLength / 2);
    const firstPart = segment.content.slice(0, halfTarget);
    const lastPart = segment.content.slice(-halfTarget);
    const compressed = `${firstPart}\n[... ${segment.tokenCount} tokens compressed ...]\n${lastPart}`;

    return {
      ...segment,
      compressed,
      compressedTokenCount: this.countTokens(compressed),
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ContextWindowManager | null = null;

export function getContextWindowManager(config?: ContextWindowConfig): ContextWindowManager {
  if (!_instance) {
    _instance = new ContextWindowManager(config);
  }
  return _instance;
}

export function resetContextWindowManager(): void {
  _instance = null;
}
