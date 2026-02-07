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
import path from 'node:path';
import type { ParsedContextUnit } from './io.js';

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
