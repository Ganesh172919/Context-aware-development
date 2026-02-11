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
  getFenceContent
} from '../shared/markdownCodeFence.js';
import { InvariantEntrySchema, type InvariantEntry } from './invariantSchema.js';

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

  private async load(): Promise<{ invariants: InvariantEntry[] }> {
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
    return { invariants };
  }
}
