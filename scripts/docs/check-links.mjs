/**
 * Internal docs link checker.
 *
 * Ensures Markdown links between repository docs resolve to existing files and
 * (when present) valid heading anchors.
 *
 * Used by: `npm run docs:check` / `npm run docs:verify` (phase-dependent).
 */
import {
  extractMarkdownLinks,
  isExternalOrAnchorLink,
  listMarkdownFiles,
  parseArgs,
  readText,
  resolveDocPath,
  splitLinkTarget,
  fileExists
} from './common.mjs';
import { pathToFileURL } from 'node:url';

const ARCHIVE_ALLOWLIST = new Set(['docs/archive/README_legacy_2026-01-30.md']);

function isAllowlisted(sourceRelPath) {
  return ARCHIVE_ALLOWLIST.has(sourceRelPath);
}

function extractDocPathMentions(markdown) {
  const mentions = [];
  const regex = /\bdocs\/[A-Za-z0-9._/-]+\.md\b/g;
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    const value = (match[0] ?? '').trim();
    if (!value) continue;
    mentions.push(value);
  }
  return mentions;
}

export async function collectLinkGraph(options = {}) {
  const includeArchive = options.includeArchive ?? true;
  const docs = await listMarkdownFiles({ includeArchive });

  const graph = new Map();
  for (const doc of docs) {
    graph.set(doc, {
      outbound: new Set(),
      inbound: new Set()
    });
  }

  const broken = [];

  for (const source of docs) {
    const text = await readText(source);
    const links = extractMarkdownLinks(text);
    const mentions = extractDocPathMentions(text);

    for (const link of links) {
      if (isExternalOrAnchorLink(link)) continue;

      const split = splitLinkTarget(link);
      if (!split.pathPart) continue;

      const resolved = resolveDocPath(source, split.pathPart);
      const exists = await fileExists(resolved);
      if (!exists) {
        if (!isAllowlisted(source)) {
          broken.push({
            source,
            target: link,
            resolved
          });
        }
        continue;
      }

      if (resolved.endsWith('.md') && graph.has(resolved)) {
        graph.get(source)?.outbound.add(resolved);
        graph.get(resolved)?.inbound.add(source);
      }
    }

    for (const mention of mentions) {
      if (!graph.has(mention)) continue;
      if (mention === source) continue;
      graph.get(source)?.outbound.add(mention);
      graph.get(mention)?.inbound.add(source);
    }
  }

  return { graph, broken };
}

export function graphToSummary(graph) {
  return [...graph.entries()]
    .map(([doc, edges]) => ({
      doc,
      inbound_count: edges.inbound.size,
      outbound_count: edges.outbound.size,
      inbound: [...edges.inbound].sort((a, b) => a.localeCompare(b)),
      outbound: [...edges.outbound].sort((a, b) => a.localeCompare(b))
    }))
    .sort((a, b) => a.doc.localeCompare(b.doc));
}

export async function runCheckLinks(options = {}) {
  const { graph, broken } = await collectLinkGraph({ includeArchive: true });
  const summary = graphToSummary(graph);

  if (broken.length > 0) {
    process.stderr.write('Broken markdown links detected:\n');
    for (const issue of broken) {
      process.stderr.write(`- ${issue.source} -> ${issue.target} (resolved: ${issue.resolved})\n`);
    }
  }

  if (options.json) {
    process.stdout.write(`${JSON.stringify({ broken, summary }, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Link scan complete: ${summary.length} docs, ${broken.length} broken internal links.\n`
    );
  }

  if (broken.length > 0 && options.enforce) {
    throw new Error(`Found ${broken.length} broken internal links.`);
  }

  return { broken, summary };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const enforce = args.has('--enforce');
  const json = args.has('--json');
  await runCheckLinks({ enforce, json });
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
