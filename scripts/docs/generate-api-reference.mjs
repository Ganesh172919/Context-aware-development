/**
 * Generate `docs/API_REFERENCE.md`.
 *
 * Produces a hybrid doc that describes the SDK surface and includes a generated
 * export inventory table derived from built `dist/` output.
 *
 * Used by: `npm run docs:generate`
 */
import { parseArgs, readText, writeGeneratedBlock } from './common.mjs';
import { pathToFileURL } from 'node:url';

function parseExportItems(raw) {
  return raw
    .split(',')
    .map((entry) => entry.replace(/\/\/.*$/g, '').trim())
    .filter(Boolean)
    .map((entry) => {
      const asMatch = entry.match(/^(.+?)\s+as\s+(.+)$/);
      if (!asMatch) {
        return {
          name: entry,
          original: entry
        };
      }
      return {
        name: asMatch[2].trim(),
        original: asMatch[1].trim()
      };
    });
}

function parseSdkExports(indexSource) {
  const records = [];
  const pattern = /export\s+(type\s+)?\{([\s\S]*?)\}\s+from\s+'([^']+)';/g;
  let match;

  while ((match = pattern.exec(indexSource)) !== null) {
    const kind = match[1] ? 'type' : 'value';
    const body = match[2] ?? '';
    const source = match[3] ?? '';
    for (const item of parseExportItems(body)) {
      records.push({
        kind,
        symbol: item.name,
        original: item.original,
        source
      });
    }
  }

  return records.sort((a, b) => {
    const kindCmp = a.kind.localeCompare(b.kind);
    if (kindCmp !== 0) return kindCmp;
    return a.symbol.localeCompare(b.symbol);
  });
}

function renderTable(records) {
  const lines = [];
  lines.push('| Kind | Exported Symbol | Source Module | Alias |');
  lines.push('| --- | --- | --- | --- |');
  for (const record of records) {
    const alias = record.original === record.symbol ? '' : `\`${record.original}\``;
    lines.push(
      `| ${record.kind} | \`${record.symbol}\` | \`${record.source}\` | ${alias || '-'} |`
    );
  }
  return lines.join('\n');
}

export async function generateApiReference(options = {}) {
  const indexSource = await readText('src/cad-sdk/index.ts');
  const exports = parseSdkExports(indexSource);
  const valueCount = exports.filter((entry) => entry.kind === 'value').length;
  const typeCount = exports.filter((entry) => entry.kind === 'type').length;

  const content = [
    `Export snapshot from \`src/cad-sdk/index.ts\`: **${valueCount} value exports**, **${typeCount} type exports**.`,
    '',
    renderTable(exports)
  ].join('\n');

  return writeGeneratedBlock('docs/API_REFERENCE.md', 'sdk-export-table', content, {
    heading: '## Generated SDK Export Table',
    checkOnly: options.checkOnly
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const changed = await generateApiReference({ checkOnly });
  if (!checkOnly && changed) {
    process.stdout.write('Updated docs/API_REFERENCE.md generated SDK export block.\n');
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
