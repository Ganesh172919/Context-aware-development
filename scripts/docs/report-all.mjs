/**
 * Documentation reporting orchestrator.
 *
 * Runs report generators that produce JSON/Markdown artifacts for dashboards:
 * - baseline report (orphan docs, cross-reference heatmap, stale claims, etc.)
 * - docs health scorecard
 *
 * Used by: `npm run docs:report`
 */
import { generateDocsBaselineReport } from './report-baseline.mjs';
import { generateDocsHealth } from './generate-docs-health.mjs';
import { pathToFileURL } from 'node:url';

async function main() {
  await generateDocsBaselineReport();
  await generateDocsHealth({ checkOnly: false });
  process.stdout.write('Documentation baseline and health reports updated.\n');
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
