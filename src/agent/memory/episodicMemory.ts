/**
 * Episodic Memory — Long-term task memory with persistence and retrieval.
 *
 * Stores successful/failed task episodes for cross-session learning.
 * The agent uses this to avoid repeating mistakes and to reuse
 * successful patterns.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('episodic-memory');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Episode {
  id: string;
  requirement: string;
  outcome: 'success' | 'failure' | 'partial';
  summary: string;
  filesModified: string[];
  toolsUsed: string[];
  llmCalls: number;
  durationMs: number;
  qualityScore: number;
  errors: string[];
  lessons: string[];
  createdAt: string;
  tags: string[];
}

export interface MemorySearchOptions {
  query?: string;
  outcome?: Episode['outcome'];
  tags?: string[];
  limit?: number;
  minScore?: number;
}

// ---------------------------------------------------------------------------
// Episodic Memory Store
// ---------------------------------------------------------------------------

export class EpisodicMemory {
  private episodes: Episode[] = [];
  private readonly storePath: string;
  private readonly maxEpisodes: number;

  constructor(storePath: string, maxEpisodes = 500) {
    this.storePath = storePath;
    this.maxEpisodes = maxEpisodes;
  }

  async load(): Promise<void> {
    try {
      const data = await fs.readFile(this.storePath, 'utf-8');
      this.episodes = JSON.parse(data);
      log.debug('Episodic memory loaded', { count: this.episodes.length });
    } catch {
      this.episodes = [];
      log.debug('No existing episodic memory, starting fresh');
    }
  }

  async save(): Promise<void> {
    await fs.mkdir(path.dirname(this.storePath), { recursive: true });
    await fs.writeFile(this.storePath, JSON.stringify(this.episodes, null, 2));
    log.debug('Episodic memory saved', { count: this.episodes.length });
  }

  async record(episode: Omit<Episode, 'id' | 'createdAt'>): Promise<Episode> {
    const full: Episode = {
      ...episode,
      id: `ep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString()
    };

    this.episodes.push(full);

    // Evict oldest if over limit
    if (this.episodes.length > this.maxEpisodes) {
      this.episodes = this.episodes.slice(-this.maxEpisodes);
    }

    await this.save();
    log.info('Episode recorded', { id: full.id, outcome: full.outcome });
    return full;
  }

  search(options?: MemorySearchOptions): Episode[] {
    let results = [...this.episodes];

    if (options?.outcome) results = results.filter((e) => e.outcome === options.outcome);
    if (options?.minScore !== undefined)
      results = results.filter((e) => e.qualityScore >= options.minScore!);
    if (options?.tags && options.tags.length > 0) {
      results = results.filter((e) => options.tags!.some((t) => e.tags.includes(t)));
    }
    if (options?.query) {
      const lower = options.query.toLowerCase();
      results = results.filter(
        (e) =>
          e.requirement.toLowerCase().includes(lower) ||
          e.summary.toLowerCase().includes(lower) ||
          e.lessons.some((l) => l.toLowerCase().includes(lower))
      );
    }

    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return results.slice(0, options?.limit ?? 20);
  }

  findSimilar(requirement: string, limit = 5): Episode[] {
    // Simple keyword-overlap similarity
    const keywords = requirement
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 3);

    return this.episodes
      .map((ep) => {
        const epWords = (ep.requirement + ' ' + ep.summary).toLowerCase().split(/\s+/);
        const overlap = keywords.filter((k) => epWords.includes(k)).length;
        return { ep, score: overlap / Math.max(keywords.length, 1) };
      })
      .filter((r) => r.score > 0.1)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((r) => r.ep);
  }

  getLessonsLearned(limit = 10): string[] {
    const allLessons: { lesson: string; count: number }[] = [];
    const counts = new Map<string, number>();

    for (const ep of this.episodes) {
      for (const lesson of ep.lessons) {
        counts.set(lesson, (counts.get(lesson) ?? 0) + 1);
      }
    }

    for (const [lesson, count] of counts) {
      allLessons.push({ lesson, count });
    }

    return allLessons
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
      .map((l) => l.lesson);
  }

  getSuccessRate(): number {
    if (this.episodes.length === 0) return 0;
    return this.episodes.filter((e) => e.outcome === 'success').length / this.episodes.length;
  }

  getStats(): {
    total: number;
    success: number;
    failure: number;
    partial: number;
    avgScore: number;
  } {
    const total = this.episodes.length;
    const success = this.episodes.filter((e) => e.outcome === 'success').length;
    const failure = this.episodes.filter((e) => e.outcome === 'failure').length;
    const partial = this.episodes.filter((e) => e.outcome === 'partial').length;
    const avgScore = total > 0 ? this.episodes.reduce((s, e) => s + e.qualityScore, 0) / total : 0;
    return { total, success, failure, partial, avgScore };
  }

  clear(): void {
    this.episodes = [];
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: EpisodicMemory | null = null;

export function getEpisodicMemory(storePath?: string): EpisodicMemory {
  if (!_instance) {
    const p = storePath ?? path.join(process.cwd(), '.cad', 'agent', 'episodic-memory.json');
    _instance = new EpisodicMemory(p);
  }
  return _instance;
}

export function resetEpisodicMemory(): void {
  _instance = null;
}
