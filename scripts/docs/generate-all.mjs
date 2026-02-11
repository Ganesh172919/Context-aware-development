/**
 * Run all documentation generators.
 *
 * This is the single entrypoint for updating marker-bounded generated blocks in
 * hybrid docs. It is used by `npm run docs:generate` and by drift checks.
 */
import { parseArgs } from './common.mjs';
import { pathToFileURL } from 'node:url';
import { generateCliReference } from './generate-cli-reference.mjs';
import { generateApiReference } from './generate-api-reference.mjs';
import { generateSchemaReference } from './generate-schema-reference.mjs';
import { generateTraceabilityMatrix } from './generate-traceability-matrix.mjs';
import { generateFileInventory } from './generate-file-inventory.mjs';

export async function runGenerateAll(options = {}) {
  const checkOnly = Boolean(options.checkOnly);

  const changes = [];
  changes.push(
    await generateCliReference({ checkOnly }),
    await generateApiReference({ checkOnly }),
    await generateSchemaReference({ checkOnly }),
    await generateTraceabilityMatrix({ checkOnly }),
    await generateFileInventory({ checkOnly })
  );

  return {
    changed: changes.some(Boolean)
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const result = await runGenerateAll({ checkOnly });
  if (checkOnly) {
    process.stdout.write('Docs generated blocks are up to date.\n');
  } else if (result.changed) {
    process.stdout.write('Updated generated documentation blocks.\n');
  } else {
    process.stdout.write('No generated documentation changes were required.\n');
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
