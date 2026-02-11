/**
 * Traceability coverage checker.
 *
 * Ensures that a minimum fraction of documentation is represented in the
 * traceability graph/matrix (concept/metric/operation linkage).
 *
 * Used by: `npm run docs:check` / `npm run docs:verify` (phase-dependent).
 */
import YAML from 'yaml';
import { parseArgs, readText } from './common.mjs';
import { pathToFileURL } from 'node:url';

const THEORY_FILE = 'docs/traceability/theory-to-cad-map.yml';
const METRICS_FILE = 'docs/traceability/research-metrics-to-observables.yml';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function isTheoryEntryComplete(entry) {
  const hasResearch = asArray(entry.research_refs).length > 0;
  const hasCommands = asArray(entry.cad_commands).length > 0;
  const hasOperationalLink =
    asArray(entry.code_refs).length > 0 ||
    asArray(entry.schema_refs).length > 0 ||
    asArray(entry.test_refs).length > 0 ||
    asArray(entry.governance_refs).length > 0;
  return hasResearch && hasCommands && hasOperationalLink;
}

function isMetricEntryComplete(entry) {
  const hasResearch = asArray(entry.research_refs).length > 0;
  const hasObservable =
    asArray(entry.commands).length > 0 ||
    asArray(entry.artifacts).length > 0 ||
    asArray(entry.tests).length > 0 ||
    asArray(entry.ci_controls).length > 0;
  return hasResearch && hasObservable;
}

export async function runCheckTraceabilityCoverage(options = {}) {
  const theoryRaw = await readText(THEORY_FILE);
  const metricsRaw = await readText(METRICS_FILE);

  const theory = YAML.parse(theoryRaw) ?? {};
  const metrics = YAML.parse(metricsRaw) ?? {};

  const theoryEntries = asArray(theory.entries);
  const metricEntries = asArray(metrics.metrics);

  const theoryComplete = theoryEntries.filter((entry) => isTheoryEntryComplete(entry)).length;
  const metricComplete = metricEntries.filter((entry) => isMetricEntryComplete(entry)).length;

  const theoryCoverage = theoryEntries.length === 0 ? 0 : theoryComplete / theoryEntries.length;
  const metricCoverage = metricEntries.length === 0 ? 0 : metricComplete / metricEntries.length;

  const combinedDenominator = theoryEntries.length + metricEntries.length;
  const combinedCoverage =
    combinedDenominator === 0 ? 0 : (theoryComplete + metricComplete) / combinedDenominator;

  const threshold = Number.parseFloat(options.threshold ?? 0.95);
  const ok = combinedCoverage >= threshold;

  const summary = {
    threshold,
    theory: {
      total: theoryEntries.length,
      complete: theoryComplete,
      coverage: theoryCoverage
    },
    metrics: {
      total: metricEntries.length,
      complete: metricComplete,
      coverage: metricCoverage
    },
    combined_coverage: combinedCoverage
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Traceability coverage: ${(combinedCoverage * 100).toFixed(2)}% (threshold ${(threshold * 100).toFixed(2)}%).\n`
    );
  }

  if (!ok && options.enforce) {
    throw new Error(
      `Traceability coverage ${(combinedCoverage * 100).toFixed(2)}% is below threshold ${(threshold * 100).toFixed(2)}%.`
    );
  }

  return summary;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const enforce = args.has('--enforce');
  const json = args.has('--json');
  const threshold = args.get('--threshold', '0.95');
  await runCheckTraceabilityCoverage({ enforce, json, threshold });
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
