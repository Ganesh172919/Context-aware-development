/**
 * Long-Term Memory
 *
 * Persistent cross-session memory for the AI agent.
 *
 * Stores:
 *  - Learned patterns from past runs
 *  - Project-specific knowledge (architecture, conventions)
 *  - Decision history with rationale
 *  - Common error patterns and fixes
 *  - User preferences
 *
 * Data is stored as JSON files under `.cad/agent/memory/`.
 * Retrieval uses a simple keyword-based index.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('long-term-memory');

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export const MemoryItemSchema = z.object({
  id: z.string(),
  category: z.enum([
    'pattern',        // Code patterns learned
    'architecture',   // Architectural decisions/knowledge
    'convention',     // Project conventions
    'error_fix',      // Error-to-fix mappings
    'preference',     // User preferences
    'context',        // Persistent context snippets
  ]),
  title: z.string(),
  content: z.string(),
  keywords: z.array(z.string()).default([]),
  source: z.object({
    runId: z.string().optional(),
    file: z.string().optional(),
    operation: z.string().optional(),
  }).default({}),
  confidence: z.number().min(0).max(1).default(0.5),
  useCount: z.number().int().min(0).default(0),
  lastUsed: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type MemoryItem = z.infer<typeof MemoryItemSchema>;

export const MemoryStoreSchema = z.object({
  version: z.number().int().default(1),
  items: z.array(MemoryItemSchema).default([]),
  lastUpdated: z.string().datetime(),
});

export type MemoryStore = z.infer<typeof MemoryStoreSchema>;

// ---------------------------------------------------------------------------
// Long-Term Memory Manager
// ---------------------------------------------------------------------------

export class LongTermMemory {
  private items: Map<string, MemoryItem> = new Map();
  private keywordIndex: Map<string, Set<string>> = new Map(); // keyword → item IDs
  private readonly storePath: string;
  private dirty = false;
  private itemCounter = 0;

  constructor(projectRoot: string) {
    this.storePath = path.join(projectRoot, '.cad', 'agent', 'memory', 'long-term.json');
  }

  /**
   * Load memory from disk.
   */
  async load(): Promise<number> {
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      const store = MemoryStoreSchema.parse(parsed);

      this.items.clear();
      this.keywordIndex.clear();

      for (const item of store.items) {
        this.items.set(item.id, item);
        this.indexItem(item);
      }

      log.info('Long-term memory loaded', { itemCount: this.items.size });
      return this.items.size;
    } catch {
      log.debug('No existing long-term memory found, starting fresh');
      return 0;
    }
  }

  /**
   * Save memory to disk.
   */
  async save(): Promise<void> {
    if (!this.dirty) return;

    const store: MemoryStore = {
      version: 1,
      items: Array.from(this.items.values()),
      lastUpdated: new Date().toISOString(),
    };

    await fs.mkdir(path.dirname(this.storePath), { recursive: true });
    await fs.writeFile(this.storePath, JSON.stringify(store, null, 2), 'utf8');
    this.dirty = false;

    log.debug('Long-term memory saved', { itemCount: this.items.size });
  }

  /**
   * Store a new memory item.
   */
  remember(input: {
    category: MemoryItem['category'];
    title: string;
    content: string;
    keywords?: string[];
    source?: MemoryItem['source'];
    confidence?: number;
  }): MemoryItem {
    const now = new Date().toISOString();
    const item: MemoryItem = MemoryItemSchema.parse({
      id: `ltm_${Date.now()}_${++this.itemCounter}`,
      ...input,
      keywords: input.keywords ?? extractKeywords(input.content),
      createdAt: now,
      updatedAt: now,
    });

    this.items.set(item.id, item);
    this.indexItem(item);
    this.dirty = true;

    log.debug('Memory stored', { id: item.id, category: item.category, title: item.title });

    return item;
  }

  /**
   * Learn a pattern (convenience wrapper).
   */
  learnPattern(title: string, pattern: string, source?: MemoryItem['source']): MemoryItem {
    return this.remember({
      category: 'pattern',
      title,
      content: pattern,
      confidence: 0.7,
      ...(source !== undefined ? { source } : {}),
    });
  }

  /**
   * Store an error → fix mapping.
   */
  learnErrorFix(error: string, fix: string, source?: MemoryItem['source']): MemoryItem {
    return this.remember({
      category: 'error_fix',
      title: `Fix for: ${error.slice(0, 80)}`,
      content: `Error: ${error}\n\nFix: ${fix}`,
      confidence: 0.6,
      ...(source !== undefined ? { source } : {}),
    });
  }

  /**
   * Retrieve memories by keyword query.
   */
  recall(query: string, options?: { limit?: number; category?: MemoryItem['category'] }): MemoryItem[] {
    const queryKeywords = extractKeywords(query);
    const limit = options?.limit ?? 10;

    // Score each item by keyword overlap
    const scored: Array<{ item: MemoryItem; score: number }> = [];

    for (const item of this.items.values()) {
      if (options?.category && item.category !== options.category) continue;

      let score = 0;

      // Keyword match score
      for (const kw of queryKeywords) {
        if (item.keywords.some((ik) => ik.includes(kw) || kw.includes(ik))) {
          score += 1;
        }
        if (item.title.toLowerCase().includes(kw)) score += 0.5;
        if (item.content.toLowerCase().includes(kw)) score += 0.3;
      }

      // Boost by confidence and usage
      score *= item.confidence;
      score *= 1 + Math.log2(1 + item.useCount) * 0.1;

      if (score > 0) {
        scored.push({ item, score });
      }
    }

    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);

    // Mark items as used
    const results = scored.slice(0, limit).map((s) => {
      s.item.useCount += 1;
      s.item.lastUsed = new Date().toISOString();
      this.dirty = true;
      return s.item;
    });

    return results;
  }

  /**
   * Retrieve memories by category.
   */
  getByCategory(category: MemoryItem['category'], limit?: number): MemoryItem[] {
    const items = Array.from(this.items.values())
      .filter((i) => i.category === category)
      .sort((a, b) => b.confidence - a.confidence);
    return limit ? items.slice(0, limit) : items;
  }

  /**
   * Update confidence for an item (used for reinforcement).
   */
  reinforce(itemId: string, delta: number): void {
    const item = this.items.get(itemId);
    if (item) {
      item.confidence = Math.max(0, Math.min(1, item.confidence + delta));
      item.updatedAt = new Date().toISOString();
      this.dirty = true;
    }
  }

  /**
   * Remove a memory item.
   */
  forget(itemId: string): boolean {
    const deleted = this.items.delete(itemId);
    if (deleted) this.dirty = true;
    return deleted;
  }

  /**
   * Get memory statistics.
   */
  getStats(): {
    totalItems: number;
    byCategory: Record<string, number>;
    avgConfidence: number;
    mostUsed: Array<{ id: string; title: string; useCount: number }>;
  } {
    const byCategory: Record<string, number> = {};
    let totalConfidence = 0;
    const items = Array.from(this.items.values());

    for (const item of items) {
      byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
      totalConfidence += item.confidence;
    }

    const mostUsed = [...items]
      .sort((a, b) => b.useCount - a.useCount)
      .slice(0, 5)
      .map((i) => ({ id: i.id, title: i.title, useCount: i.useCount }));

    return {
      totalItems: items.length,
      byCategory,
      avgConfidence: items.length > 0 ? totalConfidence / items.length : 0,
      mostUsed,
    };
  }

  get size(): number {
    return this.items.size;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private indexItem(item: MemoryItem): void {
    for (const keyword of item.keywords) {
      if (!this.keywordIndex.has(keyword)) {
        this.keywordIndex.set(keyword, new Set());
      }
      this.keywordIndex.get(keyword)!.add(item.id);
    }
  }
}

// ---------------------------------------------------------------------------
// Keyword extraction (simple heuristic)
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'shall', 'can', 'to', 'of', 'in', 'for',
  'on', 'with', 'at', 'by', 'from', 'as', 'into', 'through', 'during',
  'before', 'after', 'above', 'below', 'between', 'out', 'off', 'over',
  'under', 'again', 'further', 'then', 'once', 'and', 'but', 'or', 'nor',
  'not', 'so', 'if', 'this', 'that', 'these', 'those', 'it', 'its',
]);

function extractKeywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));

  // Deduplicate
  return [...new Set(words)].slice(0, 30);
}
