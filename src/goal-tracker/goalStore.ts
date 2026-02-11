/**
 * Goals Registry store (Markdown + YAML code fence).
 *
 * Storage format:
 * - `agent-cognition-research/registries/goals_registry.md`
 * - YAML list inside a code fence under heading `## Current Goals`
 *
 * This store:
 * - parses and validates entries with `GoalEntrySchema`
 * - enforces invariants such as:
 *   - at least one primary goal exists
 *   - at most one active primary goal exists
 *   - secondary goals reach a primary goal through the parent chain (INV-002)
 *   - cycle detection in the goal graph
 * - writes updates by replacing only the code-fenced YAML content
 *
 * References:
 * - Parsing helper: `src/shared/markdownCodeFence.ts`
 * - Schema: `src/goal-tracker/goalSchema.ts`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { GoalEntrySchema, type GoalDraft, type GoalEntry } from './goalSchema.js';
import {
  findCodeFenceByMarker,
  findCodeFenceAfterHeading,
  getFenceContent,
  replaceFenceContent
} from '../shared/markdownCodeFence.js';
import { stringifyYaml } from '../shared/yamlFile.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';

export type GoalValidationResult = { ok: boolean; errors: string[] };

export class GoalStore {
  private static readonly GOALS_MARKER = 'goals-current';
  private readonly registryPath: string;

  constructor(options?: { registryPath?: string }) {
    this.registryPath = options?.registryPath
      ? path.resolve(process.cwd(), options.registryPath)
      : path.resolve(process.cwd(), 'agent-cognition-research/registries/goals_registry.md');
  }

  async list(): Promise<GoalEntry[]> {
    const { goals } = await this.load();
    return goals.slice().sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<GoalEntry | undefined> {
    const goals = await this.list();
    return goals.find((g) => g.id === id);
  }

  async validate(): Promise<GoalValidationResult> {
    try {
      const { goals } = await this.load();
      const errors: string[] = [];

      const ids = new Set<string>();
      for (const goal of goals) {
        if (ids.has(goal.id)) errors.push(`Duplicate goal id: ${goal.id}`);
        ids.add(goal.id);
      }

      const primaryGoals = goals.filter((g) => g.level === 'primary');
      if (primaryGoals.length === 0) errors.push('No primary goal found.');
      const activePrimary = goals.filter((g) => g.level === 'primary' && g.status === 'active');
      if (activePrimary.length > 1) {
        errors.push(
          `Multiple active primary goals found: ${activePrimary.map((g) => g.id).join(', ')}`
        );
      }

      const byId = new Map(goals.map((g) => [g.id, g]));
      for (const goal of goals) {
        if (goal.level === 'primary') continue;
        if (typeof goal.parent_goal === 'string' && !byId.has(goal.parent_goal)) {
          errors.push(`${goal.id} parent_goal not found: ${goal.parent_goal}`);
        }
      }

      // Cycle detection + secondary serves primary (INV-002)
      const visiting = new Set<string>();
      const visited = new Set<string>();

      const reachesPrimary = (id: string): boolean => {
        if (visiting.has(id)) {
          errors.push(`Goal hierarchy cycle detected at ${id}`);
          return false;
        }
        if (visited.has(id)) return true;
        visiting.add(id);
        const node = byId.get(id);
        if (!node) return false;
        if (node.level === 'primary') {
          visiting.delete(id);
          visited.add(id);
          return true;
        }
        const parent = node.parent_goal;
        if (typeof parent !== 'string') {
          visiting.delete(id);
          visited.add(id);
          return false;
        }
        const ok = reachesPrimary(parent);
        visiting.delete(id);
        visited.add(id);
        return ok;
      };

      for (const goal of goals) {
        if (goal.level === 'secondary' && !reachesPrimary(goal.id)) {
          errors.push(
            `${goal.id} (secondary) does not serve any primary goal via parent_goal chain.`
          );
        }
      }

      return { ok: errors.length === 0, errors };
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
  }

  async add(draft: GoalDraft, options?: { idOverride?: string }): Promise<GoalEntry> {
    const { markdown, fence, goals } = await this.loadRaw();
    const id =
      options?.idOverride ??
      this.resolveId(
        draft.id,
        goals.map((g) => g.id)
      );

    const entry: GoalEntry = GoalEntrySchema.parse({
      ...draft,
      id
    });
    goals.push(entry);

    const nextMarkdown = replaceFenceContent(markdown, fence, stringifyYaml(goals));
    await atomicWriteFile(this.registryPath, nextMarkdown, { encoding: 'utf8' });
    return entry;
  }

  async update(id: string, draft: GoalDraft): Promise<GoalEntry> {
    const { markdown, fence, goals } = await this.loadRaw();
    const idx = goals.findIndex((g) => g.id === id);
    if (idx === -1) throw new Error(`Not found: ${id}`);

    const updated: GoalEntry = GoalEntrySchema.parse({ ...draft, id });
    goals[idx] = updated;

    const nextMarkdown = replaceFenceContent(markdown, fence, stringifyYaml(goals));
    await atomicWriteFile(this.registryPath, nextMarkdown, { encoding: 'utf8' });
    return updated;
  }

  private resolveId(requestedId: string | undefined, existing: string[]): string {
    if (requestedId && requestedId !== 'GOAL-XXX') return requestedId;
    return this.nextId(existing);
  }

  private nextId(existingIds: string[]): string {
    const max = existingIds
      .map((id) => Number.parseInt(id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    return `GOAL-${String(max + 1).padStart(3, '0')}`;
  }

  private async load(): Promise<{ goals: GoalEntry[] }> {
    const { goals } = await this.loadRaw();
    return { goals };
  }

  private async loadRaw(): Promise<{
    markdown: string;
    fence: ReturnType<typeof findCodeFenceAfterHeading>;
    goals: GoalEntry[];
  }> {
    const markdown = await fs.readFile(this.registryPath, 'utf8');
    const fence =
      findCodeFenceByMarker(markdown, { marker: GoalStore.GOALS_MARKER, lang: 'yaml' }) ??
      findCodeFenceAfterHeading(markdown, {
        heading: '## Current Goals',
        lang: 'yaml'
      });
    const yamlText = getFenceContent(fence);
    const raw: unknown = YAML.parse(yamlText);
    const goals = GoalEntrySchema.array().parse(raw);
    return { markdown, fence, goals };
  }
}
