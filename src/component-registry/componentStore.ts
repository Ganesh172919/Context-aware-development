/**
 * Component Registry store (Markdown + YAML code fences).
 *
 * Storage format:
 * - `agent-cognition-research/registries/component_registry.md`
 * - Three YAML lists under headings:
 *   - `### Active Components`
 *   - `### Proposed Components`
 *   - `### Deprecated Components`
 *
 * This store:
 * - parses YAML from the anchored code fences,
 * - validates entries with `ComponentEntrySchema`,
 * - enforces cross-entry invariants (uniqueness, dependency symmetry, stability rules),
 * - writes updates by replacing only the YAML fence contents (preserving surrounding prose).
 *
 * References:
 * - Parsing helper: `src/shared/markdownCodeFence.ts`
 * - Schema: `src/component-registry/componentSchema.ts`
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
import { stringifyYaml } from '../shared/yamlFile.js';
import {
  ComponentEntrySchema,
  type ComponentDraft,
  type ComponentEntry
} from './componentSchema.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';

type SectionKey = 'active' | 'proposed' | 'deprecated';

const SECTION_HEADING: Record<SectionKey, string> = {
  active: '### Active Components',
  proposed: '### Proposed Components',
  deprecated: '### Deprecated Components'
};

const SECTION_MARKER: Record<SectionKey, string> = {
  active: 'components-active',
  proposed: 'components-proposed',
  deprecated: 'components-deprecated'
};

export type ComponentValidationResult = { ok: boolean; errors: string[] };

export class ComponentStore {
  private readonly registryPath: string;

  constructor(options?: { registryPath?: string }) {
    this.registryPath = options?.registryPath
      ? path.resolve(process.cwd(), options.registryPath)
      : path.resolve(process.cwd(), 'agent-cognition-research/registries/component_registry.md');
  }

  async list(): Promise<ComponentEntry[]> {
    const { active, proposed, deprecated } = await this.load();
    return [...active, ...proposed, ...deprecated].sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<ComponentEntry | undefined> {
    const components = await this.list();
    return components.find((c) => c.id === id);
  }

  async search(query: string): Promise<ComponentEntry[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const components = await this.list();
    return components.filter((c) => {
      const haystack = [
        c.id,
        c.name,
        c.type,
        c.status,
        c.stability,
        c.location.path,
        c.location.module,
        c.location.namespace ?? '',
        c.purpose.description,
        c.purpose.intent,
        ...c.interfaces.provides,
        ...c.interfaces.requires,
        ...c.relationships.dependencies,
        ...c.relationships.dependents,
        ...c.relationships.related,
        c.history.created,
        c.history.created_by,
        c.history.last_modified,
        String(c.history.modification_count),
        ...c.metadata.tags,
        c.metadata.owner,
        c.metadata.notes
      ]
        .join('\n')
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  async validate(): Promise<ComponentValidationResult> {
    try {
      const { active, proposed, deprecated } = await this.load();
      const all = [...active, ...proposed, ...deprecated];
      const errors: string[] = [];

      const ids = new Set<string>();
      for (const c of all) {
        if (ids.has(c.id)) errors.push(`Duplicate component id: ${c.id}`);
        ids.add(c.id);
      }

      const sectionOfStatus = (status: ComponentEntry['status']): SectionKey => {
        if (status === 'proposed') return 'proposed';
        if (status === 'deprecated' || status === 'archived') return 'deprecated';
        return 'active';
      };

      for (const c of active) {
        if (sectionOfStatus(c.status) !== 'active')
          errors.push(`${c.id} status ${c.status} must not be in Active Components section.`);
      }
      for (const c of proposed) {
        if (sectionOfStatus(c.status) !== 'proposed')
          errors.push(`${c.id} status ${c.status} must be in Proposed Components section.`);
      }
      for (const c of deprecated) {
        if (sectionOfStatus(c.status) !== 'deprecated')
          errors.push(`${c.id} status ${c.status} must be in Deprecated Components section.`);
      }

      const byId = new Map(all.map((c) => [c.id, c]));
      for (const c of all) {
        if (c.relationships.dependencies.includes(c.id))
          errors.push(`${c.id} lists itself as a dependency.`);
        if (c.relationships.dependents.includes(c.id))
          errors.push(`${c.id} lists itself as a dependent.`);

        for (const dep of c.relationships.dependencies) {
          const target = byId.get(dep);
          if (!target) {
            errors.push(`${c.id} depends on missing component: ${dep}`);
            continue;
          }
          if (!target.relationships.dependents.includes(c.id)) {
            errors.push(
              `${c.id} depends on ${dep} but ${dep} does not list ${c.id} as a dependent.`
            );
          }
          if (c.stability === 'stable' && !['stable', 'frozen'].includes(target.stability)) {
            errors.push(`${c.id} is stable but depends on ${dep} (${target.stability}).`);
          }
        }

        for (const dep of c.relationships.dependents) {
          const target = byId.get(dep);
          if (!target) {
            errors.push(`${c.id} has missing dependent: ${dep}`);
            continue;
          }
          if (!target.relationships.dependencies.includes(c.id)) {
            errors.push(
              `${c.id} lists ${dep} as a dependent but ${dep} does not list ${c.id} as a dependency.`
            );
          }
        }
      }

      return { ok: errors.length === 0, errors };
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
  }

  async add(draft: ComponentDraft, options?: { idOverride?: string }): Promise<ComponentEntry> {
    const loaded = await this.loadRaw();
    const all = [...loaded.active, ...loaded.proposed, ...loaded.deprecated];
    const id =
      options?.idOverride ??
      this.resolveId(
        draft.id,
        all.map((c) => c.id)
      );
    if (all.some((c) => c.id === id)) throw new Error(`Component already exists: ${id}`);

    const entry = ComponentEntrySchema.parse({ ...draft, id });
    const section = this.sectionForStatus(entry.status);
    loaded[section].push(entry);

    await this.writeSections(loaded);
    return entry;
  }

  async update(id: string, draft: ComponentDraft): Promise<ComponentEntry> {
    const loaded = await this.loadRaw();

    const locate = (): { section: SectionKey; index: number } | undefined => {
      for (const section of ['active', 'proposed', 'deprecated'] as const) {
        const index = loaded[section].findIndex((c) => c.id === id);
        if (index !== -1) return { section, index };
      }
      return undefined;
    };

    const found = locate();
    if (!found) throw new Error(`Not found: ${id}`);

    const next = ComponentEntrySchema.parse({ ...draft, id });
    const nextSection = this.sectionForStatus(next.status);

    loaded[found.section].splice(found.index, 1);
    loaded[nextSection].push(next);

    await this.writeSections(loaded);
    return next;
  }

  private sectionForStatus(status: ComponentEntry['status']): SectionKey {
    if (status === 'proposed') return 'proposed';
    if (status === 'deprecated' || status === 'archived') return 'deprecated';
    return 'active';
  }

  private resolveId(requestedId: string | undefined, existing: string[]): string {
    if (requestedId && requestedId !== 'COMP-XXX') return requestedId;
    return this.nextId(existing);
  }

  private nextId(existingIds: string[]): string {
    const max = existingIds
      .map((id) => Number.parseInt(id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    return `COMP-${String(max + 1).padStart(3, '0')}`;
  }

  private async load(): Promise<Record<SectionKey, ComponentEntry[]>> {
    const { active, proposed, deprecated } = await this.loadRaw();
    return { active, proposed, deprecated };
  }

  private async loadRaw(): Promise<Record<SectionKey, ComponentEntry[]> & { markdown: string }> {
    const markdown = await fs.readFile(this.registryPath, 'utf8');
    const active = this.parseSection(markdown, 'active');
    const proposed = this.parseSection(markdown, 'proposed');
    const deprecated = this.parseSection(markdown, 'deprecated');
    return { markdown, active, proposed, deprecated };
  }

  private parseSection(markdown: string, key: SectionKey): ComponentEntry[] {
    const fence =
      findCodeFenceByMarker(markdown, {
        marker: SECTION_MARKER[key],
        lang: 'yaml'
      }) ??
      findCodeFenceAfterHeading(markdown, {
        heading: SECTION_HEADING[key],
        lang: 'yaml'
      });
    const yamlText = getFenceContent(fence);
    const raw: unknown = YAML.parse(yamlText);
    const list = raw ?? [];
    if (!Array.isArray(list)) {
      throw new Error(
        `Expected a YAML list under ${SECTION_HEADING[key]} in ${path.relative(process.cwd(), this.registryPath)}.`
      );
    }
    return ComponentEntrySchema.array().parse(list);
  }

  private async writeSections(
    sections: Record<SectionKey, ComponentEntry[]> & { markdown: string }
  ): Promise<void> {
    let markdown = sections.markdown;
    for (const key of ['active', 'proposed', 'deprecated'] as const) {
      const fence =
        findCodeFenceByMarker(markdown, {
          marker: SECTION_MARKER[key],
          lang: 'yaml'
        }) ??
        findCodeFenceAfterHeading(markdown, {
          heading: SECTION_HEADING[key],
          lang: 'yaml'
        });
      markdown = replaceFenceContent(markdown, fence, stringifyYaml(sections[key]));
    }
    await atomicWriteFile(this.registryPath, markdown, { encoding: 'utf8' });
  }
}
