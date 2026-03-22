/**
 * Generate `docs/CLI_REFERENCE.md`.
 *
 * Captures deterministic `cad ... --help` snapshots into marker-bounded
 * generated blocks so the CLI surface is documented and reviewable.
 *
 * Used by: `npm run docs:generate`
 */
import { parseArgs, runCadCommand, writeGeneratedBlock } from './common.mjs';
import { pathToFileURL } from 'node:url';

const HELP_COMMANDS = [
  [],
  ['ctx'],
  ['ctx', 'semsearch'],
  ['ctx', 'embed'],
  ['ctx', 'embed', 'warm'],
  ['ctx', 'package'],
  ['ctx', 'suggest'],
  ['ctx', 'feedback'],
  ['ctx', 'doctor'],
  ['ctx', 'eval'],
  ['ctx', 'tune'],
  ['goal'],
  ['dec'],
  ['inv'],
  ['comp'],
  ['iter'],
  ['graph'],
  ['plan'],
  ['metrics'],
  ['perf'],
  ['bundle'],
  ['bundle', 'export'],
  ['bundle', 'diff'],
  ['bundle', 'import'],
  ['task'],
  ['init'],
  ['gate'],
  ['support'],
  ['support', 'bundle'],
  ['ops'],
  ['ops', 'evidence'],
  ['ops', 'evidence', 'verify'],
  ['cloud'],
  ['cloud', 'project'],
  ['cloud', 'metrics'],
  ['agent'],
  ['agent', 'local'],
  ['agent', 'local', 'profile'],
  ['agent', 'local', 'run'],
  ['agent', 'local', 'artifact'],
  ['agent', 'local', 'apply'],
  ['agent', 'local', 'eval'],
  ['runs'],
  ['usage'],
  ['billing'],
  ['plugins'],
  ['admin'],
  ['cost'],
  ['cost', 'profiles'],
  ['optimize'],
  ['optimize', 'report'],
  ['optimize', 'compare'],
  ['optimize', 'queue'],
  ['optimize', 'queue', 'list'],
  ['optimize', 'queue', 'accept'],
  ['optimize', 'queue', 'dismiss'],
  ['workflow'],
  ['local'],
  ['local', 'up'],
  ['local', 'down'],
  ['local', 'status'],
  ['runner'],
  ['runner', 'init'],
  ['daemon'],
  ['doctor'],
  ['demo'],
  ['demo', 'seed'],
  ['ingest'],
  ['ui']
];

function labelFor(parts) {
  if (parts.length === 0) return 'cad --help';
  return `cad ${parts.join(' ')} --help`;
}

function headingFor(parts) {
  if (parts.length === 0) return 'Global CLI Help';
  return `Help: ${parts.join(' ')}`;
}

export async function generateCliReference(options = {}) {
  const sections = [];
  for (const parts of HELP_COMMANDS) {
    const stdout = await runCadCommand([...parts, '--help']);
    sections.push(`### ${headingFor(parts)}`);
    sections.push('');
    sections.push(`Command: \`${labelFor(parts)}\``);
    sections.push('');
    sections.push('```text');
    sections.push(stdout);
    sections.push('```');
    sections.push('');
  }

  const body = [
    'This section is generated directly from current CLI help output.',
    '',
    ...sections
  ].join('\n');

  return writeGeneratedBlock('docs/CLI_REFERENCE.md', 'cli-help-snapshots', body, {
    heading: '## Generated CLI Help Snapshots',
    checkOnly: options.checkOnly
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const changed = await generateCliReference({ checkOnly });
  if (!checkOnly && changed) {
    process.stdout.write('Updated docs/CLI_REFERENCE.md generated CLI block.\n');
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
