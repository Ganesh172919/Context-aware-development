#!/usr/bin/env node
/**
 * Release evidence template gate for `CHANGELOG.md`.
 *
 * Ensures the most recent release section contains the required evidence keys
 * (adoption signals, retrieval eval signals, docs signals, pack verification).
 *
 * Used by: `npm run changelog:evidence:check`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const REQUIRED_LINES = [
  'adoption.iterations_total:',
  'adoption.feedback_events:',
  'adoption.task_sessions_total:',
  'adoption.task_completion_rate:',
  'retrieval.core.package_recall_at_k:',
  'retrieval.solo.package_recall_at_k:',
  'retrieval.productivity.package_recall_at_k:',
  'retrieval.failure_modes.package_recall_at_k:',
  'docs.frontmatter_findings:',
  'pack.verify:'
];

function latestReleaseBlock(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^## \[\d+\.\d+\.\d+\] - /.test(line.trim()));
  if (start < 0) return undefined;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^## /.test(lines[i]?.trim() ?? '')) {
      end = i;
      break;
    }
  }
  return {
    heading: lines[start],
    body: lines.slice(start, end).join('\n')
  };
}

async function main() {
  const changelogPath = path.resolve(process.cwd(), 'CHANGELOG.md');
  const raw = await fs.readFile(changelogPath, 'utf8');
  const block = latestReleaseBlock(raw);
  if (!block) {
    throw new Error('No release section found in CHANGELOG.md');
  }

  const missing = REQUIRED_LINES.filter((line) => !block.body.includes(line));
  if (missing.length > 0) {
    process.stderr.write(`Release evidence template missing in ${block.heading}:\n`);
    for (const entry of missing) {
      process.stderr.write(`- ${entry}\n`);
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(
    `CHANGELOG evidence template check passed for ${block.heading?.replace(/^##\s*/, '')}\n`
  );
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
