/**
 * Generate `docs/ops/docs-health.md` (docs health scorecard).
 *
 * Aggregates non-blocking docs checks + baseline reports into a single, readable
 * scorecard that can be tracked over time.
 *
 * Used by: `npm run docs:generate` / `npm run docs:report`
 */
import { fileExists, writeText, writeGeneratedBlock } from './common.mjs';
import { generateDocsBaselineReport } from './report-baseline.mjs';
import { runCheckFrontmatter } from './check-frontmatter.mjs';
import { runCheckTraceabilityCoverage } from './check-traceability-coverage.mjs';
import { pathToFileURL } from 'node:url';

const HEALTH_DOC = 'docs/ops/docs-health.md';
const SNAPSHOT_PERIOD = '2026-02';

async function ensureHealthDoc() {
  if (await fileExists(HEALTH_DOC)) return;
  const seed = [
    '# Documentation Health Scorecard',
    '',
    'This scorecard is generated from documentation checks and traceability metadata.',
    ''
  ].join('\n');
  await writeText(HEALTH_DOC, seed);
}

function renderTable(rows) {
  const lines = ['| Metric | Value |', '| --- | --- |'];
  for (const row of rows) {
    lines.push(`| ${row.metric} | ${row.value} |`);
  }
  return lines.join('\n');
}

export async function generateDocsHealth(options = {}) {
  const baseline = await generateDocsBaselineReport();
  const frontmatter = await runCheckFrontmatter({ enforce: false, json: false });
  const traceability = await runCheckTraceabilityCoverage({
    enforce: false,
    threshold: 0.95,
    json: false
  });

  const totalDocs = baseline.cross_reference_heatmap.length;
  const orphanCount = baseline.orphan_docs.filter((entry) => entry.is_orphan).length;
  const staleOpenCount = baseline.stale_claim_register.filter(
    (entry) => entry.status === 'open'
  ).length;

  const content = [
    `Snapshot period: **${SNAPSHOT_PERIOD}**`,
    '',
    renderTable([
      { metric: 'Total docs scanned', value: String(totalDocs) },
      { metric: 'Broken internal links', value: String(baseline.broken_link_scan.issue_count) },
      { metric: 'Open stale-claim findings', value: String(staleOpenCount) },
      { metric: 'Critical orphan docs', value: String(orphanCount) },
      { metric: 'Frontmatter findings', value: String(frontmatter.findings.length) },
      {
        metric: 'Traceability combined coverage',
        value: `${(traceability.combined_coverage * 100).toFixed(2)}%`
      }
    ]),
    '',
    '## Notes',
    '',
    '- Frontmatter and traceability SLA checks remain advisory in sprint-a.',
    '- Link, anchor, and generated-drift checks are configured for blocking in sprint-b.',
    '- Use `npm run docs:report` to refresh this scorecard and baseline artifact.'
  ].join('\n');

  await ensureHealthDoc();
  return writeGeneratedBlock(HEALTH_DOC, 'docs-health-scorecard', content, {
    heading: '## Generated Scorecard',
    checkOnly: options.checkOnly
  });
}

async function main() {
  const changed = await generateDocsHealth({ checkOnly: false });
  if (changed) {
    process.stdout.write(`Updated ${HEALTH_DOC}.\n`);
  } else {
    process.stdout.write(`${HEALTH_DOC} is already up to date.\n`);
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
