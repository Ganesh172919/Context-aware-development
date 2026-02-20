/**
 * Generate the traceability matrix (`docs/traceability/TRACEABILITY_MATRIX.md`).
 *
 * The matrix links research concepts/claims to operational surfaces (commands,
 * metrics, checks) so reviewers can audit "why a thing exists" end-to-end.
 *
 * Used by: `npm run docs:generate`
 */
import YAML from 'yaml';
import { pathToFileURL } from 'node:url';
import { fileExists, parseArgs, readText, writeGeneratedBlock, writeText } from './common.mjs';

const TRACEABILITY_DOC = 'docs/traceability/TRACEABILITY_MATRIX.md';
const THEORY_MAP_FILE = 'docs/traceability/theory-to-cad-map.yml';
const METRICS_MAP_FILE = 'docs/traceability/research-metrics-to-observables.yml';

function renderTheoryTable(entries) {
  const lines = [];
  lines.push(
    '| Concept | Research References | CLI Operations | Code/Schema/Test/Governance Links |'
  );
  lines.push('| --- | --- | --- | --- |');

  for (const entry of entries) {
    const research = (entry.research_refs ?? []).map((ref) => `\`${ref}\``).join('<br />');
    const commands = (entry.cad_commands ?? []).map((ref) => `\`${ref}\``).join('<br />');
    const linked = [
      ...(entry.code_refs ?? []).map((ref) => `code: \`${ref}\``),
      ...(entry.schema_refs ?? []).map((ref) => `schema: \`${ref}\``),
      ...(entry.test_refs ?? []).map((ref) => `test: \`${ref}\``),
      ...(entry.governance_refs ?? []).map((ref) => `gov: \`${ref}\``)
    ].join('<br />');

    lines.push(`| ${entry.concept} | ${research || '-'} | ${commands || '-'} | ${linked || '-'} |`);
  }

  return lines.join('\n');
}

function renderMetricTable(metrics) {
  const lines = [];
  lines.push('| Research Metric | Research Sources | Operational Observables |');
  lines.push('| --- | --- | --- |');

  for (const item of metrics) {
    const refs = (item.research_refs ?? []).map((ref) => `\`${ref}\``).join('<br />');
    const observables = [
      ...(item.commands ?? []).map((value) => `cmd: \`${value}\``),
      ...(item.artifacts ?? []).map((value) => `artifact: \`${value}\``),
      ...(item.tests ?? []).map((value) => `test: \`${value}\``),
      ...(item.ci_controls ?? []).map((value) => `ci: \`${value}\``)
    ].join('<br />');
    lines.push(`| ${item.metric} | ${refs || '-'} | ${observables || '-'} |`);
  }

  return lines.join('\n');
}

async function ensureTraceabilityDoc() {
  if (await fileExists(TRACEABILITY_DOC)) return;
  const seed = [
    '# Traceability Matrix',
    '',
    'This document is generated from traceability mapping YAML files.',
    'Edit mapping inputs under `docs/traceability/*.yml`, then run `npm run docs:generate`.',
    ''
  ].join('\n');
  await writeText(TRACEABILITY_DOC, seed);
}

export async function generateTraceabilityMatrix(options = {}) {
  const theoryRaw = await readText(THEORY_MAP_FILE);
  const metricsRaw = await readText(METRICS_MAP_FILE);
  const theory = YAML.parse(theoryRaw) ?? {};
  const metrics = YAML.parse(metricsRaw) ?? {};

  const theoryEntries = Array.isArray(theory.entries) ? theory.entries : [];
  const metricEntries = Array.isArray(metrics.metrics) ? metrics.metrics : [];

  const content = [
    `Theory mappings: **${theoryEntries.length} entries**. Research metric mappings: **${metricEntries.length} entries**.`,
    '',
    '## Concept-to-Operation Mapping',
    '',
    renderTheoryTable(theoryEntries),
    '',
    '## Research Metrics to Observable Controls',
    '',
    renderMetricTable(metricEntries)
  ].join('\n');

  await ensureTraceabilityDoc();

  return writeGeneratedBlock(TRACEABILITY_DOC, 'traceability-matrix', content, {
    heading: '## Generated Traceability Tables',
    checkOnly: options.checkOnly
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const changed = await generateTraceabilityMatrix({ checkOnly });
  if (!checkOnly && changed) {
    process.stdout.write(
      'Updated docs/traceability/TRACEABILITY_MATRIX.md generated matrix block.\n'
    );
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
