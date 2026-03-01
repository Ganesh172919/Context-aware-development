/**
 * Memory Manager — Orchestrates agent memory modules for cross-session learning.
 *
 * Coordinates:
 *   - Working Memory (in-session scratchpad)
 *   - Episodic Memory (cross-session task history with similarity search)
 *
 * Provides a unified API for the agent execution loop to:
 *   1. Load memories at session start
 *   2. Record events during execution
 *   3. Persist episodes after completion
 *   4. Retrieve relevant past experiences for new tasks
 */

import path from 'node:path';
import {
  EpisodicMemory,
  type Episode,
} from './episodicMemory.js';
import {
  WorkingMemory,
  type MemoryEntry,
} from './workingMemory.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MemoryManagerOptions {
  /** Project root for storing memory files. */
  projectRoot: string;
  /** Max token budget for working memory. */
  maxWorkingMemoryTokens?: number;
  /** Max episodes stored in episodic memory. */
  maxEpisodes?: number;
}

export interface TaskContext {
  requirement: string;
  contextSummary: string;
  activatedGoals?: string[];
  activatedInvariants?: string[];
}

export interface TaskOutcome {
  requirement: string;
  ok: boolean;
  summary: string;
  filesModified: string[];
  toolsUsed?: string[];
  llmCalls: number;
  durationMs: number;
  errors: string[];
  lessons: string[];
  tags?: string[];
}

// ---------------------------------------------------------------------------
// MemoryManager
// ---------------------------------------------------------------------------

export class MemoryManager {
  readonly working: WorkingMemory;
  readonly episodic: EpisodicMemory;
  private loaded = false;

  constructor(options: MemoryManagerOptions) {
    const memoryDir = path.join(options.projectRoot, '.cad', 'memory');
    this.working = new WorkingMemory({
      maxTokenBudget: options.maxWorkingMemoryTokens ?? 50_000,
    });
    this.episodic = new EpisodicMemory(
      path.join(memoryDir, 'episodic.json'),
      options.maxEpisodes ?? 500,
    );
  }

  /**
   * Load persistent memory stores. Call once at the start of a session.
   */
  async load(): Promise<void> {
    if (this.loaded) return;
    await this.episodic.load();
    this.loaded = true;
  }

  /**
   * Prepare working memory for a new task.
   *
   * Clears the working memory scratchpad, then pre-loads it with:
   * 1. The task requirement + context summary
   * 2. Relevant lessons from past episodes
   * 3. Similar past task summaries
   */
  async prepareForTask(context: TaskContext): Promise<{
    lessonsLoaded: number;
    similarEpisodesFound: number;
  }> {
    await this.load();
    this.working.clear();

    // Add task context
    this.working.add({
      type: 'context',
      content: `REQUIREMENT: ${context.requirement}\n\nCONTEXT SUMMARY:\n${context.contextSummary}`,
      relevance: 2.0,
    });

    // Goals and invariants
    if (context.activatedGoals?.length) {
      this.working.add({
        type: 'context',
        content: `ACTIVE GOALS: ${context.activatedGoals.join(', ')}`,
        relevance: 1.8,
      });
    }
    if (context.activatedInvariants?.length) {
      this.working.add({
        type: 'context',
        content: `INVARIANTS TO RESPECT: ${context.activatedInvariants.join(', ')}`,
        relevance: 1.9,
      });
    }

    // Load lessons learned from past episodes
    const lessons = this.episodic.getLessonsLearned(5);
    for (const lesson of lessons) {
      this.working.add({
        type: 'context',
        content: `PAST LESSON: ${lesson}`,
        relevance: 1.3,
      });
    }

    // Find similar past tasks and add summaries
    const similar = this.episodic.findSimilar(context.requirement, 3);
    for (const ep of similar) {
      const tag = ep.outcome === 'success' ? '✓' : ep.outcome === 'failure' ? '✗' : '~';
      this.working.add({
        type: 'context',
        content: `SIMILAR PAST TASK [${tag}]: ${ep.requirement}\nOUTCOME: ${ep.summary}`,
        relevance: 1.1,
      });
    }

    return {
      lessonsLoaded: lessons.length,
      similarEpisodesFound: similar.length,
    };
  }

  /**
   * Record a file read into working memory.
   */
  recordFileRead(filePath: string, content: string): MemoryEntry {
    return this.working.addFileSnapshot(filePath, content);
  }

  /**
   * Record a tool call result into working memory.
   */
  recordToolResult(
    toolName: string,
    params: unknown,
    result: string,
    success: boolean,
  ): MemoryEntry {
    return this.working.addToolResult(toolName, params, result, success);
  }

  /**
   * Record a decision into working memory.
   */
  recordDecision(
    decision: string,
    alternatives: string[],
    chosen: string,
  ): MemoryEntry {
    return this.working.addDecision(decision, alternatives, chosen);
  }

  /**
   * Build a context window string for the LLM prompt,
   * incorporating the most relevant working memory entries.
   */
  buildContextWindow(tokenBudget?: number): string {
    return this.working.buildContextWindow(tokenBudget);
  }

  /**
   * Persist task outcome as an episode for future learning.
   * Call this after the agent run completes (success or failure).
   */
  async recordOutcome(outcome: TaskOutcome): Promise<Episode> {
    await this.load();

    const episode = await this.episodic.record({
      requirement: outcome.requirement,
      outcome: outcome.ok ? 'success' : 'failure',
      summary: outcome.summary,
      filesModified: outcome.filesModified,
      toolsUsed: outcome.toolsUsed ?? [],
      llmCalls: outcome.llmCalls,
      durationMs: outcome.durationMs,
      qualityScore: outcome.ok ? 80 : 20,
      errors: outcome.errors,
      lessons: outcome.lessons,
      tags: outcome.tags ?? [],
    });

    return episode;
  }

  /**
   * Get memory statistics for diagnostics.
   */
  getStats() {
    return {
      working: this.working.getStats(),
      episodic: this.episodic.getStats(),
      successRate: this.episodic.getSuccessRate(),
    };
  }
}
