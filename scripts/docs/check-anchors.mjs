/**
 * Anchor link checker for Markdown docs.
 *
 * Verifies that internal Markdown links with `#anchors` point to real headings
 * in the target document (using GitHub-style slug rules).
 *
 * Used by: `npm run docs:check` / `npm run docs:verify` (phase-dependent).
 */
import {
  extractHeadingAnchors,
  extractMarkdownLinks,
  listMarkdownFiles,
  parseArgs,
  readText,
  resolveDocPath,
  splitLinkTarget,
  parseFrontmatter,
  fileExists,
  slugifyHeading
} from './common.mjs';
import { pathToFileURL } from 'node:url';

const ARCHIVE_ALLOWLIST = new Set(['docs/archive/README_legacy_2026-01-30.md']);

function normalizeAnchor(anchor) {
  const decoded = decodeURIComponent(anchor.trim());
  if (!decoded) return '';
  const alreadySlug = decoded
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return alreadySlug || slugifyHeading(decoded);
}

async function loadAnchors(fileRelPath, cache) {
  if (cache.has(fileRelPath)) return cache.get(fileRelPath);
  const raw = await readText(fileRelPath);
  const body = parseFrontmatter(raw).body;
  const anchors = new Set(extractHeadingAnchors(body));
  cache.set(fileRelPath, anchors);
  return anchors;
}

export async function runCheckAnchors(options = {}) {
  const docs = await listMarkdownFiles({ includeArchive: true });
  const cache = new Map();
  const issues = [];

  for (const source of docs) {
    const sourceRaw = await readText(source);
    const sourceBody = parseFrontmatter(sourceRaw).body;
    const links = extractMarkdownLinks(sourceBody);

    for (const link of links) {
      if (link.startsWith('http://') || link.startsWith('https://') || link.startsWith('mailto:')) {
        continue;
      }

      if (link.startsWith('#')) {
        const anchor = normalizeAnchor(link.slice(1));
        if (!anchor) continue;
        const anchors = await loadAnchors(source, cache);
        if (!anchors.has(anchor) && !ARCHIVE_ALLOWLIST.has(source)) {
          issues.push({ source, target: link, reason: 'missing-local-anchor' });
        }
        continue;
      }

      if (!link.includes('#')) continue;

      const { pathPart, anchorPart } = splitLinkTarget(link);
      if (!pathPart || !anchorPart) continue;

      const targetRel = resolveDocPath(source, pathPart);
      const targetExists = await fileExists(targetRel);
      if (!targetExists) continue;
      if (!targetRel.endsWith('.md')) continue;

      const anchor = normalizeAnchor(anchorPart);
      if (!anchor) continue;

      const anchors = await loadAnchors(targetRel, cache);
      if (!anchors.has(anchor) && !ARCHIVE_ALLOWLIST.has(source)) {
        issues.push({
          source,
          target: link,
          resolved: targetRel,
          reason: 'missing-target-anchor'
        });
      }
    }
  }

  if (options.json) {
    process.stdout.write(`${JSON.stringify({ issues }, null, 2)}\n`);
  } else {
    process.stdout.write(`Anchor scan complete: ${issues.length} issues.\n`);
    for (const issue of issues) {
      process.stderr.write(`- ${issue.source} -> ${issue.target} (${issue.reason})\n`);
    }
  }

  if (issues.length > 0 && options.enforce) {
    throw new Error(`Found ${issues.length} anchor issues.`);
  }

  return { issues };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const enforce = args.has('--enforce');
  const json = args.has('--json');
  await runCheckAnchors({ enforce, json });
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
