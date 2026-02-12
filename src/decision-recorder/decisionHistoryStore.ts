/**
 * Decision History store (Markdown + YAML code fence).
 *
 * Storage format:
 * - `agent-cognition-research/registries/decision_history.md`
 * - YAML list inside a code fence under heading `## Current Decision History`
 *
 * Implementation notes:
 * - `add()` appends a serialized single-entry YAML list before the fence end
 *   instead of replacing the whole block. This preserves existing formatting
 *   and any comments inside the fence.
 *
 * References:
 * - Parsing helper: `src/shared/markdownCodeFence.ts`
 * - Schema: `src/decision-recorder/decisionSchema.ts`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import {
  findCodeFenceByMarker,
  findCodeFenceAfterHeading,
  getFenceContent,
  insertBeforeFenceEnd,
  replaceFenceContent
} from '../shared/markdownCodeFence.js';
import { stringifyYaml } from '../shared/yamlFile.js';
import { DecisionEntrySchema, type DecisionDraft, type DecisionEntry } from './decisionSchema.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';

export type DecisionValidationResult = { ok: boolean; errors: string[] };

export class DecisionHistoryStore {
  private static readonly DECISIONS_MARKER = 'decisions-current';
  private readonly historyPath: string;

  constructor(options?: { historyPath?: string }) {
    this.historyPath = options?.historyPath
      ? path.resolve(process.cwd(), options.historyPath)
      : path.resolve(process.cwd(), 'agent-cognition-research/registries/decision_history.md');
  }

  async list(): Promise<DecisionEntry[]> {
    const { decisions } = await this.load();
    return decisions.slice().sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<DecisionEntry | undefined> {
    const decisions = await this.list();
    return decisions.find((d) => d.id === id);
  }

  async validate(): Promise<DecisionValidationResult> {
    try {
      const { decisions } = await this.load();
      const errors: string[] = [];

      const ids = new Set<string>();
      for (const decision of decisions) {
        if (ids.has(decision.id)) errors.push(`Duplicate decision id: ${decision.id}`);
        ids.add(decision.id);
      }
      return { ok: errors.length === 0, errors };
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
  }

  async add(draft: DecisionDraft, options?: { idOverride?: string }): Promise<DecisionEntry> {
    const { markdown, fence, decisions } = await this.loadRaw();
    const id =
      options?.idOverride ??
      this.resolveId(
        draft.id,
        decisions.map((d) => d.id)
      );

    const entry: DecisionEntry = DecisionEntrySchema.parse({ ...draft, id });
    const existing = new Set(decisions.map((d) => d.id));
    if (existing.has(entry.id)) throw new Error(`Decision already exists: ${entry.id}`);

    // Preserve existing YAML block formatting/comments by appending a serialized single-entry list.
    const serialized = stringifyYaml([entry]);
    const insertion = `${fence.eol}${serialized}${fence.eol}`;
    const nextMarkdown = insertBeforeFenceEnd(markdown, fence, insertion);
    await atomicWriteFile(this.historyPath, nextMarkdown, { encoding: 'utf8' });
    return entry;
  }

  async update(id: string, draft: DecisionDraft): Promise<DecisionEntry> {
    const { markdown, fence, decisions } = await this.loadRaw();
    const idx = decisions.findIndex((decision) => decision.id === id);
    if (idx === -1) throw new Error(`Not found: ${id}`);

    const updated: DecisionEntry = DecisionEntrySchema.parse({ ...draft, id });
    decisions[idx] = updated;

    const nextMarkdown = replaceFenceContent(markdown, fence, stringifyYaml(decisions));
    await atomicWriteFile(this.historyPath, nextMarkdown, { encoding: 'utf8' });
    return updated;
  }

  private resolveId(requestedId: string | undefined, existing: string[]): string {
    if (requestedId && requestedId !== 'DEC-XXX') return requestedId;
    return this.nextId(existing);
  }

  private nextId(existingIds: string[]): string {
    const max = existingIds
      .map((id) => Number.parseInt(id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    return `DEC-${String(max + 1).padStart(3, '0')}`;
  }

  private async load(): Promise<{ decisions: DecisionEntry[] }> {
    const { decisions } = await this.loadRaw();
    return { decisions };
  }

  private async loadRaw(): Promise<{
    markdown: string;
    fence: ReturnType<typeof findCodeFenceAfterHeading>;
    decisions: DecisionEntry[];
  }> {
    const markdown = await fs.readFile(this.historyPath, 'utf8');
    const fence =
      findCodeFenceByMarker(markdown, {
        marker: DecisionHistoryStore.DECISIONS_MARKER,
        lang: 'yaml'
      }) ??
      findCodeFenceAfterHeading(markdown, {
        heading: '## Current Decision History',
        lang: 'yaml'
      });
    const yamlText = getFenceContent(fence);
    const raw: unknown = YAML.parse(yamlText);
    const decisions = DecisionEntrySchema.array().parse(raw);
    return { markdown, fence, decisions };
  }
}
