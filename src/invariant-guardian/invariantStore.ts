/**
 * Invariants registry store (Markdown + YAML code fence).
 *
 * Storage format:
 * - `agent-cognition-research/registries/invariants_registry.md`
 * - YAML list inside a code fence under heading `## Current Invariants`
 *
 * This store is intentionally read-only in the MVP (list/get/validate):
 * invariants are typically maintained by editing the registry directly,
 * then validated via `cad inv` / `cad check`.
 *
 * References:
 * - Parsing helper: `src/shared/markdownCodeFence.ts`
 * - Schema: `src/invariant-guardian/invariantSchema.ts`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import {
  findCodeFenceByMarker,
  findCodeFenceAfterHeading,
  getFenceContent,
  replaceFenceContent
} from '../shared/markdownCodeFence.js';
import { InvariantEntrySchema, type InvariantEntry } from './invariantSchema.js';
import { stringifyYaml } from '../shared/yamlFile.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';

export type InvariantValidationResult = { ok: boolean; errors: string[] };

export class InvariantStore {
  private static readonly INVARIANTS_MARKER = 'invariants-current';
  private readonly registryPath: string;

  constructor(options?: { registryPath?: string }) {
    this.registryPath = options?.registryPath
      ? path.resolve(process.cwd(), options.registryPath)
      : path.resolve(process.cwd(), 'agent-cognition-research/registries/invariants_registry.md');
  }

  async list(): Promise<InvariantEntry[]> {
    const { invariants } = await this.load();
    return invariants.slice().sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<InvariantEntry | undefined> {
    const invariants = await this.list();
    return invariants.find((i) => i.id === id);
  }

  async validate(): Promise<InvariantValidationResult> {
    try {
      const { invariants } = await this.load();
      const errors: string[] = [];
      const ids = new Set<string>();
      for (const inv of invariants) {
        if (ids.has(inv.id)) errors.push(`Duplicate invariant id: ${inv.id}`);
        ids.add(inv.id);
      }
      return { ok: errors.length === 0, errors };
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
  }

  async add(entry: InvariantEntry, options?: { idOverride?: string }): Promise<InvariantEntry> {
    const { markdown, fence, invariants } = await this.loadRaw();
    const id = options?.idOverride ?? entry.id;
    const parsed: InvariantEntry = InvariantEntrySchema.parse({ ...entry, id });
    invariants.push(parsed);

    const nextMarkdown = replaceFenceContent(markdown, fence, stringifyYaml(invariants));
    await atomicWriteFile(this.registryPath, nextMarkdown, { encoding: 'utf8' });
    return parsed;
  }

  async update(id: string, entry: InvariantEntry): Promise<InvariantEntry> {
    const { markdown, fence, invariants } = await this.loadRaw();
    const idx = invariants.findIndex((inv) => inv.id === id);
    if (idx === -1) throw new Error(`Not found: ${id}`);

    const parsed: InvariantEntry = InvariantEntrySchema.parse({ ...entry, id });
    invariants[idx] = parsed;

    const nextMarkdown = replaceFenceContent(markdown, fence, stringifyYaml(invariants));
    await atomicWriteFile(this.registryPath, nextMarkdown, { encoding: 'utf8' });
    return parsed;
  }

  private async load(): Promise<{ invariants: InvariantEntry[] }> {
    const { invariants } = await this.loadRaw();
    return { invariants };
  }

  private async loadRaw(): Promise<{
    markdown: string;
    fence: ReturnType<typeof findCodeFenceAfterHeading>;
    invariants: InvariantEntry[];
  }> {
    const markdown = await fs.readFile(this.registryPath, 'utf8');
    const fence =
      findCodeFenceByMarker(markdown, {
        marker: InvariantStore.INVARIANTS_MARKER,
        lang: 'yaml'
      }) ??
      findCodeFenceAfterHeading(markdown, {
        heading: '## Current Invariants',
        lang: 'yaml'
      });
    const yamlText = getFenceContent(fence);
    const raw: unknown = YAML.parse(yamlText);
    const invariants = InvariantEntrySchema.array().parse(raw);
    return { markdown, fence, invariants };
  }
}
