/**
 * Iteration store (file-backed).
 *
 * Storage format:
 * - `Iterations/units/ITER-###.md` (one YAML document per file)
 * - `Iterations/index.md` (generated)
 *
 * This store:
 * - loads and validates iteration records via `IterationSchema`,
 * - enforces the key invariant: at most one `in_progress` record exists,
 * - writes new records and regenerates the index.
 *
 * References:
 * - Schema: `src/iteration-memory/iterationSchema.ts`
 * - Index renderer: `src/iteration-memory/indexRenderer.ts`
 */
import fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { IterationSchema, type IterationDraft, type IterationRecord } from './iterationSchema.js';
import { readYamlDocumentFile, stringifyYaml } from '../shared/yamlFile.js';
import { renderIterationIndexMarkdown } from './indexRenderer.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { mapWithConcurrency } from '../shared/concurrency.js';

export type IterationValidationResult = { ok: boolean; errors: string[] };

export class IterationStore {
  readonly rootDir: string;
  private readonly listConcurrency = 16;

  constructor(options?: { rootDir?: string }) {
    this.rootDir = path.resolve(process.cwd(), options?.rootDir ?? 'Iterations');
  }

  get unitsDir(): string {
    return path.join(this.rootDir, 'units');
  }

  async list(): Promise<IterationRecord[]> {
    const files = await this.findIterationFiles();
    const records = await mapWithConcurrency(files, this.listConcurrency, async (file) => {
      const raw = await readYamlDocumentFile(file);
      return IterationSchema.parse(raw);
    });
    const ids = new Set<string>();
    for (const r of records) {
      if (ids.has(r.id)) throw new Error(`Duplicate iteration id: ${r.id}`);
      ids.add(r.id);
    }
    return records.sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<IterationRecord | undefined> {
    const file = this.iterationFilePath(id);
    try {
      const raw = await readYamlDocumentFile(file);
      return IterationSchema.parse(raw);
    } catch (err) {
      if (err instanceof Error && /no such file/i.test(err.message)) return undefined;
      if (err instanceof Error && err.message.includes('ENOENT')) return undefined;
      throw err;
    }
  }

  async validate(): Promise<IterationValidationResult> {
    try {
      const records = await this.list();
      const errors: string[] = [];

      const active = records.filter((r) => r.status === 'in_progress');
      if (active.length > 1)
        errors.push(`Multiple in_progress iterations: ${active.map((r) => r.id).join(', ')}`);

      return { ok: errors.length === 0, errors };
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
  }

  async add(draft: IterationDraft, options?: { idOverride?: string }): Promise<IterationRecord> {
    const existing = await this.list().catch(() => []);
    const id =
      options?.idOverride ??
      this.resolveId(
        draft.id,
        existing.map((r) => r.id)
      );

    const record: IterationRecord = IterationSchema.parse({ ...draft, id });
    await fs.mkdir(this.unitsDir, { recursive: true });

    const file = this.iterationFilePath(id);
    await atomicWriteFile(file, `${stringifyYaml(record)}\n`, { encoding: 'utf8' });
    return record;
  }

  async update(id: string, draft: IterationDraft): Promise<IterationRecord> {
    const file = this.iterationFilePath(id);
    await fs.access(file);
    const record: IterationRecord = IterationSchema.parse({ ...draft, id });
    await atomicWriteFile(file, `${stringifyYaml(record)}\n`, { encoding: 'utf8' });
    return record;
  }

  async writeIndex(records?: IterationRecord[]): Promise<void> {
    const list = records ?? (await this.list());
    const markdown = renderIterationIndexMarkdown(list, { rootDir: this.rootDir });
    await fs.mkdir(this.rootDir, { recursive: true });
    await atomicWriteFile(path.join(this.rootDir, 'index.md'), markdown, { encoding: 'utf8' });
  }

  iterationFilePath(id: string): string {
    return path.join(this.unitsDir, `${id}.md`);
  }

  private resolveId(requestedId: string | undefined, existing: string[]): string {
    if (requestedId && requestedId !== 'ITER-XXX') return requestedId;
    return this.nextId(existing);
  }

  private nextId(existingIds: string[]): string {
    const max = existingIds
      .map((id) => Number.parseInt(id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    return `ITER-${String(max + 1).padStart(3, '0')}`;
  }

  private async findIterationFiles(): Promise<string[]> {
    let entries: Dirent[];
    try {
      entries = await fs.readdir(this.unitsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const files: string[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().endsWith('.md')) continue;
      files.push(path.join(this.unitsDir, entry.name));
    }
    return files.sort();
  }
}
