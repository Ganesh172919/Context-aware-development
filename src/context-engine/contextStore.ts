/**
 * Context Store (file-backed).
 *
 * This class implements CRUD + validation over the `Context/` directory.
 *
 * Key behaviors:
 * - Loads context units from all `.md` files under the root (excluding `index.md` and `README.md`).
 * - Supports multi-document YAML files using `---` markers (see `Context/seed_context.md`).
 * - Enforces uniqueness of `CTX-###` IDs across the entire store.
 * - Writes new units to `Context/units/CTX-###.md` by default.
 * - Updates existing units in-place, preserving multi-doc structure when present.
 *
 * Failure modes to be aware of:
 * - Duplicate IDs across files -> throws.
 * - Markdown prose inside YAML-only files -> parse errors.
 *
 * References:
 * - Edge cases: `docs/EDGE_CASES.md`
 * - Context unit schema: `src/context-engine/contextUnitSchema.ts`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { ContextUnitSchema, type ContextUnitDraft } from './contextUnitSchema.js';
import { parseContextUnitsFromFile, type ParsedContextUnit } from './io.js';
import { formatContextUnitAsYaml } from './serialize.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { mapWithConcurrency } from '../shared/concurrency.js';
import { IncrementalCache } from './incrementalCache.js';

export type ContextValidationResult = {
  ok: boolean;
  errors: string[];
};

export interface ContextStoreOptions {
  rootDir: string;
  enableCache?: boolean;
  cacheDir?: string;
  cacheTTL?: number;
}

export class ContextStore {
  private readonly rootDir: string;
  private readonly listConcurrency = 16;
  private readonly cache: IncrementalCache;

  constructor(options: ContextStoreOptions) {
    this.rootDir = options.rootDir;
    const cacheDir = options.cacheDir ?? path.join(this.rootDir, '..', '.cad', 'cache');
    this.cache = new IncrementalCache({
      cacheDir,
      enabled: options.enableCache ?? true,
      ...(options.cacheTTL !== undefined ? { maxAge: options.cacheTTL } : {})
    });
  }

  async list(): Promise<ParsedContextUnit[]> {
    await this.cache.loadIndex();
    const files = await this.findContextFiles();

    // Use cache-aware parsing
    const parsedByFile = await mapWithConcurrency(files, this.listConcurrency, async (file) => {
      const cached = await this.cache.getCachedUnits(file);
      if (cached) {
        return cached;
      }

      const units = await parseContextUnitsFromFile(file);
      await this.cache.updateCache(file, units);
      return units;
    });

    const all = parsedByFile.flat();
    const byId = new Map<string, ParsedContextUnit>();
    for (const unit of all) {
      const existing = byId.get(unit.id);
      if (existing) {
        throw new Error(
          `Duplicate context id ${unit.id} in ${existing.__meta.file} and ${unit.__meta.file}`
        );
      }
      byId.set(unit.id, unit);
    }

    // Save updated cache
    await this.cache.saveIndex();

    return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<ParsedContextUnit | undefined> {
    const all = await this.list();
    return all.find((u) => u.id === id);
  }

  async validate(): Promise<ContextValidationResult> {
    const errors: string[] = [];
    let units: ParsedContextUnit[] = [];
    try {
      units = await this.list();
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
    for (const unit of units) {
      const result = ContextUnitSchema.safeParse(unit);
      if (!result.success) {
        errors.push(`${unit.__meta.file}: ${result.error.message}`);
      }
    }
    return { ok: errors.length === 0, errors };
  }

  async search(query: string): Promise<ParsedContextUnit[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const units = await this.list();
    return units.filter((u) => {
      const haystack = [
        u.id,
        u.type,
        u.scope.level,
        ...u.scope.components,
        ...u.scope.applies_to,
        u.statement,
        u.rationale,
        ...u.source.references,
        u.evidence.details,
        u.validity.state,
        u.validity.reviewed,
        u.last_reviewed,
        u.confidence,
        ...u.tags,
        ...u.related
      ]
        .join('\n')
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  async add(
    unit: ContextUnitDraft,
    options?: { idOverride?: string; outFile?: string }
  ): Promise<ParsedContextUnit> {
    const existing = await this.list();
    const existingIds = new Set(existing.map((u) => u.id));

    const id =
      options?.idOverride ??
      (unit.id && unit.id !== 'CTX-XXX' ? unit.id : this.nextId([...existingIds]));
    if (existingIds.has(id)) {
      throw new Error(`Context unit already exists: ${id}`);
    }
    const outFile = options?.outFile ?? path.join(this.rootDir, 'units', `${id}.md`);

    const stored: ParsedContextUnit = {
      ...(unit as Omit<ContextUnitDraft, 'id'>),
      id,
      __meta: { file: outFile, docIndex: 0 }
    };

    const parsed = ContextUnitSchema.safeParse(stored);
    if (!parsed.success) {
      throw new Error(parsed.error.message);
    }

    await fs.mkdir(path.dirname(outFile), { recursive: true });
    await atomicWriteFile(outFile, `${formatContextUnitAsYaml(parsed.data)}\n`, {
      encoding: 'utf8'
    });

    // Invalidate cache for this file
    this.cache.invalidateFile(outFile);

    return stored;
  }

  async update(id: string, next: ContextUnitDraft): Promise<ParsedContextUnit> {
    const existing = await this.get(id);
    if (!existing) throw new Error(`Not found: ${id}`);

    const stored: ParsedContextUnit = {
      ...(next as Omit<ContextUnitDraft, 'id'>),
      id,
      __meta: existing.__meta
    };

    const parsed = ContextUnitSchema.safeParse(stored);
    if (!parsed.success) throw new Error(parsed.error.message);

    const raw = await fs.readFile(existing.__meta.file, 'utf8');
    const updatedRaw = this.replaceYamlDocument(
      raw,
      existing.__meta.docIndex,
      formatContextUnitAsYaml(parsed.data)
    );
    await atomicWriteFile(existing.__meta.file, updatedRaw, { encoding: 'utf8' });

    // Invalidate cache for this file
    this.cache.invalidateFile(existing.__meta.file);

    return stored;
  }

  async deprecate(
    id: string,
    options: { reviewed: string; lastReviewed: string; reason?: string }
  ): Promise<ParsedContextUnit> {
    const existing = await this.get(id);
    if (!existing) throw new Error(`Not found: ${id}`);

    const { __meta, ...existingNoMeta } = existing;
    const next: ContextUnitDraft = {
      ...(existingNoMeta as unknown as ContextUnitDraft),
      validity: {
        ...existing.validity,
        state: 'deprecated',
        reviewed: options.reviewed
      },
      last_reviewed: options.lastReviewed,
      rationale: options.reason
        ? `${existing.rationale.trim()}\n\nDeprecation: ${options.reason.trim()}`
        : existing.rationale
    };
    return this.update(id, next);
  }

  async writeFile(filePath: string, contents: string): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await atomicWriteFile(filePath, contents, { encoding: 'utf8' });
  }

  /**
   * Get cache statistics for monitoring
   */
  getCacheStats(): { files: number; units: number; age: number } {
    return this.cache.getStats();
  }

  /**
   * Clear the cache (useful for debugging or forcing re-parse)
   */
  async clearCache(): Promise<void> {
    await this.cache.clear();
  }

  /**
   * Warm up the cache by pre-loading all files
   */
  async warmCache(): Promise<void> {
    const files = await this.findContextFiles();
    await this.cache.warmup(files, (file) => parseContextUnitsFromFile(file));
  }

  private nextId(existingIds: string[]): string {
    const max = existingIds
      .map((id) => Number.parseInt(id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    const next = max + 1;
    return `CTX-${String(next).padStart(3, '0')}`;
  }

  private async findContextFiles(): Promise<string[]> {
    const entries = await fs.readdir(this.rootDir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const full = path.join(this.rootDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'units') {
          files.push(...(await this.findContextFilesRecursive(full)));
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().endsWith('.md')) continue;
      if (entry.name === 'index.md' || entry.name === 'README.md') continue;
      files.push(full);
    }
    return files.sort();
  }

  private async findContextFilesRecursive(dir: string): Promise<string[]> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await this.findContextFilesRecursive(full)));
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().endsWith('.md')) continue;
      files.push(full);
    }
    return files;
  }

  private replaceYamlDocument(raw: string, docIndex: number, newDoc: string): string {
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r?\n/);
    const markers: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]?.trim() === '---') markers.push(i);
    }

    const newDocLines = newDoc.trimEnd().split(/\r?\n/);

    if (markers.length === 0) {
      if (docIndex !== 0)
        throw new Error(`Cannot update docIndex ${docIndex}: file is single-doc.`);
      return `${newDocLines.join(eol)}${eol}`;
    }
    const startMarker = markers[docIndex];
    const endMarker = markers[docIndex + 1] ?? lines.length;
    if (startMarker === undefined)
      throw new Error(`Cannot update docIndex ${docIndex}: missing marker.`);

    const updatedLines = [
      ...lines.slice(0, startMarker + 1),
      ...newDocLines,
      ...lines.slice(endMarker)
    ];
    return `${updatedLines.join(eol)}${eol}`;
  }
}
