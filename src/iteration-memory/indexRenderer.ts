/**
 * Iteration index renderer.
 *
 * Generates `Iterations/index.md` from stored iteration records. Like the
 * Context index, this file is intended to be regeneratable and checked for
 * drift via `cad check`.
 */
import path from 'node:path';
import type { IterationRecord } from './iterationSchema.js';

export function renderIterationIndexMarkdown(
  records: IterationRecord[],
  _options: { rootDir: string }
): string {
  const header = `# Iteration Index

This index is the authoritative list of iteration records.

| ID | Status | Started | Completed | Objective | File |
| --- | --- | --- | --- | --- | --- |`;

  const rows = records
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => {
      const fileRel = path.join('Iterations', 'units', `${r.id}.md`).replaceAll('\\', '/');
      return `| ${r.id} | ${r.status} | ${r.timestamps.started} | ${r.timestamps.completed ?? ''} | ${escapePipes(r.objective)} | ${fileRel} |`;
    });

  return `${header}\n${rows.join('\n')}\n`;
}

function escapePipes(text: string): string {
  return text.replaceAll('|', '\\|');
}
