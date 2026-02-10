import { parseArgs } from './common.mjs';
import { runGenerateAll } from './generate-all.mjs';
import { pathToFileURL } from 'node:url';

export async function runCheckGeneratedDrift(options = {}) {
  const enforce = Boolean(options.enforce);
  try {
    await runGenerateAll({ checkOnly: true });
    process.stdout.write('Generated documentation blocks are in sync.\n');
    return { ok: true };
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    if (enforce) {
      throw error;
    }
    return { ok: false, error: String(error) };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const enforce = args.has('--enforce');
  await runCheckGeneratedDrift({ enforce });
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
