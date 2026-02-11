/**
 * Documentation baseline report generator.
 *
 * Produces structured JSON artifacts used to track docs hygiene over time:
 * - cross-reference heatmap
 * - orphan docs detection
 * - stale claim register
 * - doc metadata rollups
 *
 * Used by: `npm run docs:report` and docs health scorecard generation.
 */
import { collectLinkGraph, graphToSummary } from './check-links.mjs';
import { readText, writeText } from './common.mjs';
import { pathToFileURL } from 'node:url';

const OUTPUT_FILE = 'docs/ops/docs-baseline-2026-02.json';
const BASELINE_PERIOD = '2026-02';

const STALE_CHECKS = [
  {
    id: 'docs-readme-benchmark-harness-claim',
    file: 'docs/README.md',
    pattern: /no benchmark harness yet/i,
    description: 'Documentation index claims no benchmark harness while `cad perf bench` exists.'
  },
  {
    id: 'developer-guide-no-coverage-claim',
    file: 'docs/DEVELOPER_GUIDE.md',
    pattern: /no coverage configuration/i,
    description:
      'Developer guide claims no coverage config despite active coverage scripts and CI coverage job.'
  },
  {
    id: 'developer-guide-not-publish-ready-claim',
    file: 'docs/DEVELOPER_GUIDE.md',
    pattern: /isn.t configured as a published npm package/i,
    description: 'Developer guide claims package is not publish-ready despite release pipeline.'
  },
  {
    id: 'quality-review-no-benchmark-claim',
    file: 'docs/QUALITY_REVIEW.md',
    pattern: /there are no performance benchmarks/i,
    description: 'Quality review claims benchmark harness is missing.'
  },
  {
    id: 'eval-readme-solo-coverage-gap',
    file: 'docs/eval/README.md',
    pattern: /retrieval-solo-workflows\.yml/i,
    description: 'Eval readme should include solo suite and baseline flows.',
    invert: true
  }
];

const CRITICAL_DOCS = [
  'docs/CONFIGURATION.md',
  'docs/API_REFERENCE.md',
  'docs/eval/README.md',
  'docs/experiment-logs/README.md',
  'docs/experiment-logs/2026-02-07_baseline.md'
];

function makeHeatmap(summary) {
  return summary.map((row) => ({
    doc: row.doc,
    inbound_count: row.inbound_count,
    outbound_count: row.outbound_count
  }));
}

async function buildStaleRegister() {
  const register = [];
  for (const check of STALE_CHECKS) {
    const text = await readText(check.file);
    const found = check.pattern.test(text);
    const open = check.invert ? !found : found;
    register.push({
      id: check.id,
      file: check.file,
      description: check.description,
      status: open ? 'open' : 'resolved'
    });
  }
  return register;
}

async function buildOrphanSummary(linkSummary) {
  const index = new Map(linkSummary.map((row) => [row.doc, row]));
  return CRITICAL_DOCS.map((doc) => {
    const row = index.get(doc);
    return {
      doc,
      inbound_count: row?.inbound_count ?? 0,
      outbound_count: row?.outbound_count ?? 0,
      is_orphan: (row?.inbound_count ?? 0) === 0
    };
  });
}

export async function generateDocsBaselineReport() {
  const staleClaimRegister = await buildStaleRegister();
  const { graph, broken } = await collectLinkGraph({ includeArchive: true });
  const summary = graphToSummary(graph);
  const orphanDocs = await buildOrphanSummary(summary);

  const report = {
    baseline_period: BASELINE_PERIOD,
    stale_claim_register: staleClaimRegister,
    orphan_docs: orphanDocs,
    broken_link_scan: {
      issue_count: broken.length,
      issues: broken
    },
    cross_reference_heatmap: makeHeatmap(summary)
  };

  await writeText(OUTPUT_FILE, JSON.stringify(report, null, 2));
  return report;
}

async function main() {
  const report = await generateDocsBaselineReport();
  process.stdout.write(
    `Wrote ${OUTPUT_FILE} with ${report.stale_claim_register.length} stale-claim checks and ${report.broken_link_scan.issue_count} broken links.\n`
  );
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
