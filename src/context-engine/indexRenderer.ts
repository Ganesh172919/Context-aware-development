/**
 * Context index renderer.
 *
 * Generates the `Context/index.md` file from parsed context units. The index is
 * intentionally regeneratable and checked for drift by `cad check`.
 *
 * Notes:
 * - Paths in the index are rendered relative to the repo root and normalized to `/`.
 *
 * References:
 * - CLI command: `cad ctx index` (see `src/cli/contextCommands.ts`)
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { ParsedContextUnit } from './io.js';
import { formatContextUnitAsYaml } from './serialize.js';
import {
  canonicalizeRetrievalText,
  precomputeRetrievalHaystacks,
  tokenizeRetrievalText
} from './retrieval.js';

export function renderContextIndexMarkdown(
  units: ParsedContextUnit[],
  options: { rootDir: string }
): string {
  const header = `# Context Index

This index is the authoritative list of context units.

Rules:
- One row per context unit
- Link to the file where the unit is stored
- Update when units are added, deprecated, or superseded

| ID | Type | Scope | Status | File | Last Reviewed |
| --- | --- | --- | --- | --- | --- |`;

  const rows = units
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((u) => {
      const repoRoot = path.dirname(options.rootDir);
      const fileRel = path.relative(repoRoot, u.__meta.file).replaceAll('\\', '/');
      return `| ${u.id} | ${u.type} | ${u.scope.level} | ${u.validity.state} | ${fileRel} | ${u.last_reviewed} |`;
    });

  return `${header}\n${rows.join('\n')}\n`;
}

export type ContextCompiledIndexUnit = {
  id: string;
  type: ParsedContextUnit['type'];
  scope: {
    level: string;
    components: string[];
    applies_to: string[];
    temporal: string;
  };
  validity: {
    state: string;
  };
  tags: string[];
  related: string[];
  statement: string;
  rationale: string;
  meta: {
    file: string;
    docIndex: number;
  };
  derived: {
    cost_chars: number;
    tokens: string[];
    haystack_hash_sha256: string;
    reviewed: string;
    last_reviewed: string;
    review_interval_days: number;
  };
};

export type ContextCompiledIndex = {
  version: 'context-index.v1';
  generated_at: string;
  root: string;
  unit_count: number;
  units: ContextCompiledIndexUnit[];
};

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function renderContextIndexJson(
  units: ParsedContextUnit[],
  options: { rootDir: string; generatedAt?: string }
): ContextCompiledIndex {
  const repoRoot = path.dirname(options.rootDir);
  const haystackCache = precomputeRetrievalHaystacks(units);
  const sortedUnits = units.slice().sort((a, b) => a.id.localeCompare(b.id));
  const compiledUnits = sortedUnits.map((unit) => {
    const haystack = haystackCache.get(unit.id) ?? '';
    const canonicalHaystack = canonicalizeRetrievalText(haystack);
    const tokens = tokenizeRetrievalText(haystack)
      .slice()
      .sort((a, b) => a.localeCompare(b));
    return {
      id: unit.id,
      type: unit.type,
      scope: {
        level: unit.scope.level,
        components: [...unit.scope.components],
        applies_to: [...unit.scope.applies_to],
        temporal: unit.scope.temporal
      },
      validity: {
        state: unit.validity.state
      },
      tags: [...unit.tags],
      related: [...unit.related],
      statement: unit.statement,
      rationale: unit.rationale,
      meta: {
        file: path.relative(repoRoot, unit.__meta.file).replaceAll('\\', '/'),
        docIndex: unit.__meta.docIndex
      },
      derived: {
        cost_chars: formatContextUnitAsYaml(unit).length,
        tokens,
        haystack_hash_sha256: hashSha256(canonicalHaystack),
        reviewed: unit.validity.reviewed,
        last_reviewed: unit.last_reviewed,
        review_interval_days: unit.validity.review_interval_days
      }
    };
  });

  return {
    version: 'context-index.v1',
    generated_at: options.generatedAt ?? new Date().toISOString(),
    root: path.relative(repoRoot, options.rootDir).replaceAll('\\', '/'),
    unit_count: compiledUnits.length,
    units: compiledUnits
  };
}
