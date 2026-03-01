/**
 * Generate `docs/SCHEMA_REFERENCE.md`.
 *
 * Produces a hybrid doc that documents the canonical data model (Context Units,
 * Iterations, registries) and includes generated blocks derived from the
 * authoritative Zod schemas and JSON Schema artifacts.
 *
 * Used by: `npm run docs:generate`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, repoRoot, toPosix, writeGeneratedBlock, listFilesUnder } from './common.mjs';

function formatInteger(value) {
  return Number.isFinite(value) ? String(value) : '0';
}

async function readSchemaArtifacts() {
  const schemaDir = path.join(repoRoot, 'schemas');
  const entries = await fs.readdir(schemaDir);
  const rows = [];

  for (const entry of entries.sort((a, b) => a.localeCompare(b))) {
    if (!entry.endsWith('.json')) continue;
    const absPath = path.join(schemaDir, entry);
    const raw = await fs.readFile(absPath, 'utf8');
    const parsed = JSON.parse(raw);
    const props = parsed && typeof parsed === 'object' ? parsed.properties : undefined;
    const required = Array.isArray(parsed?.required) ? parsed.required : [];

    rows.push({
      artifact: `schemas/${entry}`,
      title: typeof parsed?.title === 'string' ? parsed.title : '-',
      propertyCount: props && typeof props === 'object' ? Object.keys(props).length : 0,
      requiredCount: required.length
    });
  }

  return rows;
}

async function readSchemaSourceModules() {
  const files = await listFilesUnder('src', (relPath) => {
    if (!relPath.endsWith('.ts')) return false;
    if (relPath.startsWith('src/core/')) return false;
    const base = path.basename(relPath).toLowerCase();
    return base.includes('schema');
  });

  return files.sort((a, b) => a.localeCompare(b));
}

function renderArtifactTable(rows) {
  const lines = [];
  lines.push('| Artifact | Title | Top-Level Properties | Required Fields |');
  lines.push('| --- | --- | --- | --- |');
  for (const row of rows) {
    lines.push(
      `| \`${row.artifact}\` | ${row.title} | ${formatInteger(row.propertyCount)} | ${formatInteger(row.requiredCount)} |`
    );
  }
  return lines.join('\n');
}

function renderModuleTable(files) {
  const lines = [];
  lines.push('| Source Schema Module |');
  lines.push('| --- |');
  for (const file of files) {
    lines.push(`| \`${toPosix(file)}\` |`);
  }
  return lines.join('\n');
}

export async function generateSchemaReference(options = {}) {
  const artifacts = await readSchemaArtifacts();
  const modules = await readSchemaSourceModules();

  const content = [
    `Schema snapshot: **${artifacts.length} JSON schema artifacts** and **${modules.length} source schema modules**.`,
    '',
    '### JSON Schema Artifacts',
    '',
    renderArtifactTable(artifacts),
    '',
    '### Source Schema Modules (Zod + supporting schema definitions)',
    '',
    renderModuleTable(modules)
  ].join('\n');

  return writeGeneratedBlock('docs/SCHEMA_REFERENCE.md', 'schema-artifact-table', content, {
    heading: '## Generated Schema Inventory',
    checkOnly: options.checkOnly
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const changed = await generateSchemaReference({ checkOnly });
  if (!checkOnly && changed) {
    process.stdout.write('Updated docs/SCHEMA_REFERENCE.md generated schema block.\n');
  }
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
