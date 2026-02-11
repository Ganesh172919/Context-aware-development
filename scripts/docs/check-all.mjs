/**
 * Documentation checks orchestrator.
 *
 * Runs a configured subset of docs checks (links, anchors, frontmatter,
 * traceability, generated-block drift, unicode hygiene) depending on phase.
 *
 * Used by:
 * - `npm run docs:check`
 * - `npm run docs:verify`
 */
import { parseArgs } from './common.mjs';
import { pathToFileURL } from 'node:url';
import { runCheckLinks } from './check-links.mjs';
import { runCheckAnchors } from './check-anchors.mjs';
import { runCheckFrontmatter } from './check-frontmatter.mjs';
import { runCheckTraceabilityCoverage } from './check-traceability-coverage.mjs';
import { runCheckGeneratedDrift } from './check-generated-drift.mjs';
import { runCheckUnicodeHygiene } from '../ops/check-unicode-hygiene.mjs';

const PHASES = {
  'sprint-a': {
    links: false,
    anchors: false,
    frontmatter: false,
    traceability: false,
    generated: false,
    unicode: false
  },
  'sprint-b': {
    links: true,
    anchors: true,
    frontmatter: false,
    traceability: false,
    generated: true,
    unicode: true
  },
  'sprint-c': {
    links: true,
    anchors: true,
    frontmatter: true,
    traceability: true,
    generated: true,
    unicode: true
  }
};

function asStatusLine(name, mode, ok) {
  const status = ok ? 'OK' : mode ? 'FAIL' : 'WARN';
  return `${status} ${name} (${mode ? 'blocking' : 'advisory'})`;
}

export async function runCheckAll(options = {}) {
  const phase = options.phase ?? 'sprint-a';
  const config = PHASES[phase];
  if (!config) {
    throw new Error(`Unsupported phase ${phase}. Use sprint-a, sprint-b, or sprint-c.`);
  }

  const results = [];

  async function run(name, blocking, fn) {
    try {
      await fn();
      results.push({ name, blocking, ok: true });
    } catch (error) {
      results.push({ name, blocking, ok: false, error: String(error) });
    }
  }

  await run('check-links', config.links, async () => {
    await runCheckLinks({ enforce: config.links, json: false });
  });

  await run('check-anchors', config.anchors, async () => {
    await runCheckAnchors({ enforce: config.anchors, json: false });
  });

  await run('check-frontmatter', config.frontmatter, async () => {
    await runCheckFrontmatter({ enforce: config.frontmatter, json: false });
  });

  await run('check-traceability-coverage', config.traceability, async () => {
    await runCheckTraceabilityCoverage({
      enforce: config.traceability,
      threshold: options.threshold ?? 0.95,
      json: false
    });
  });

  await run('check-generated-drift', config.generated, async () => {
    await runCheckGeneratedDrift({ enforce: config.generated });
  });

  await run('check-unicode-hygiene', config.unicode, async () => {
    await runCheckUnicodeHygiene({ enforce: config.unicode, json: false });
  });

  process.stdout.write(`Documentation checks phase: ${phase}\n`);
  for (const result of results) {
    process.stdout.write(`${asStatusLine(result.name, result.blocking, result.ok)}\n`);
    if (!result.ok) {
      process.stderr.write(`  ${result.error ?? 'Unknown error'}\n`);
    }
  }

  const blockingFailures = results.filter((result) => result.blocking && !result.ok);
  if (blockingFailures.length > 0) {
    throw new Error(`${blockingFailures.length} blocking documentation checks failed.`);
  }

  return { phase, results };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const phase = String(args.get('--phase', 'sprint-a'));
  const threshold = Number.parseFloat(String(args.get('--threshold', '0.95')));
  await runCheckAll({ phase, threshold });
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
