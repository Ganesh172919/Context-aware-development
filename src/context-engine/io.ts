/**
 * Context Store I/O primitives.
 *
 * This module is intentionally “format aware”:
 * - It splits YAML documents using `---` markers (line-trim equality).
 * - It supports a Markdown preamble before the first `---` marker (used by `Context/seed_context.md`).
 *
 * Key functions:
 * - `readContextUnitFile`: loads a file expected to contain exactly one YAML document.
 * - `parseContextUnitsFromFile`: loads one or more YAML documents and validates each one.
 *
 * Safety notes:
 * - Any prose after the first `---` is treated as YAML and will break parsing.
 * - `---` lines inside YAML content are interpreted as doc separators.
 *
 * References:
 * - Edge cases: `docs/EDGE_CASES.md`
 * - Schema: `src/context-engine/contextUnitSchema.ts`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { ContextUnitSchema, type ContextUnit } from './contextUnitSchema.js';

export type ParsedContextUnit = ContextUnit & { __meta: { file: string; docIndex: number } };

function splitYamlDocuments(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const docStartIndexes: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]?.trim() === '---') docStartIndexes.push(i);
  }
  if (docStartIndexes.length === 0) return [text];

  const docs: string[] = [];
  for (let i = 0; i < docStartIndexes.length; i++) {
    const docStart = docStartIndexes[i];
    if (docStart === undefined) continue;
    const start = docStart + 1;
    const end = docStartIndexes[i + 1] ?? lines.length;
    const body = lines.slice(start, end).join('\n').trim();
    if (body.length > 0) docs.push(body);
  }
  return docs;
}

export async function readContextUnitFile(filePath: string): Promise<unknown> {
  const raw = await fs.readFile(filePath, 'utf8');
  const docs = splitYamlDocuments(raw);
  if (docs.length !== 1) {
    throw new Error(`Expected a single YAML document in ${filePath}, found ${docs.length}.`);
  }
  return YAML.parse(docs[0] ?? '');
}

export async function parseContextUnitsFromFile(filePath: string): Promise<ParsedContextUnit[]> {
  const raw = await fs.readFile(filePath, 'utf8');
  const firstDocStart = raw.split(/\r?\n/).findIndex((line) => line.trim() === '---');
  const yamlCandidate =
    firstDocStart === -1 ? raw : raw.split(/\r?\n/).slice(firstDocStart).join('\n');
  const docs = splitYamlDocuments(yamlCandidate);

  const parsed: ParsedContextUnit[] = [];
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i]?.trim();
    if (!doc) continue;
    const data: unknown = YAML.parse(doc);
    const withMeta = {
      ...(data as Record<string, unknown>),
      __meta: { file: filePath, docIndex: i }
    };
    const result = ContextUnitSchema.safeParse(withMeta);
    if (!result.success) {
      throw new Error(
        `Invalid context unit in ${path.relative(process.cwd(), filePath)} (doc #${i}): ${result.error}`
      );
    }
    parsed.push(result.data as ParsedContextUnit);
  }
  return parsed;
}
