/**
 * Documentation frontmatter validator.
 *
 * Validates that active docs include required metadata keys and that values
 * conform to the doc metadata contract (see `schemas/doc-metadata.schema.json`).
 *
 * Used by: `npm run docs:check` / `npm run docs:verify` (phase-dependent).
 */
import { listMarkdownFiles, parseArgs, parseFrontmatter, readText } from './common.mjs';
import { pathToFileURL } from 'node:url';

const REQUIRED_FIELDS = [
  'doc_id',
  'owner',
  'audience',
  'status',
  'last_verified',
  'review_cycle_days',
  'source_of_truth',
  'depends_on'
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function validateFrontmatter(relPath, data, hasFrontmatter) {
  const findings = [];

  if (!hasFrontmatter) {
    findings.push({ relPath, field: 'frontmatter', message: 'missing frontmatter block' });
    return findings;
  }

  for (const field of REQUIRED_FIELDS) {
    if (!(field in data)) {
      findings.push({ relPath, field, message: 'missing required field' });
    }
  }

  if (data.last_verified && !DATE_PATTERN.test(String(data.last_verified))) {
    findings.push({ relPath, field: 'last_verified', message: 'must use YYYY-MM-DD' });
  }

  if (
    data.review_cycle_days !== undefined &&
    (!Number.isInteger(data.review_cycle_days) || data.review_cycle_days <= 0)
  ) {
    findings.push({
      relPath,
      field: 'review_cycle_days',
      message: 'must be a positive integer'
    });
  }

  if (data.depends_on !== undefined && !Array.isArray(data.depends_on)) {
    findings.push({ relPath, field: 'depends_on', message: 'must be an array' });
  }

  return findings;
}

export async function runCheckFrontmatter(options = {}) {
  const docs = await listMarkdownFiles({ includeArchive: false });
  const findings = [];

  for (const doc of docs) {
    const raw = await readText(doc);
    const parsed = parseFrontmatter(raw);
    findings.push(...validateFrontmatter(doc, parsed.data, parsed.hasFrontmatter));
  }

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify({ required_fields: REQUIRED_FIELDS, findings }, null, 2)}\n`
    );
  } else {
    process.stdout.write(
      `Frontmatter scan complete: ${docs.length} docs, ${findings.length} findings.\n`
    );
    for (const finding of findings) {
      process.stderr.write(`- ${finding.relPath} [${finding.field}] ${finding.message}\n`);
    }
  }

  if (findings.length > 0 && options.enforce) {
    throw new Error(`Found ${findings.length} frontmatter findings.`);
  }

  return { findings, requiredFields: REQUIRED_FIELDS };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const enforce = args.has('--enforce');
  const json = args.has('--json');
  await runCheckFrontmatter({ enforce, json });
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
