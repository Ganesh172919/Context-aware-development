/**
 * Generate `docs/FILE_INVENTORY.md`.
 *
 * Goal:
 * - Provide a deterministic, complete file index for repo navigation.
 * - Keep summaries lightweight and derived from each file itself (where possible).
 *
 * Non-goals:
 * - Deep semantic documentation of every file (that belongs in the files/docs themselves).
 * - Indexing third-party dependencies (we intentionally skip `node_modules/` and `.git/`).
 *
 * Implementation notes:
 * - Summaries are heuristic and should be treated as "breadcrumbs", not truth.
 * - Output is deterministic given the same repo state (no timestamps).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parseFrontmatter, repoRoot, toPosix, writeGeneratedBlock } from './common.mjs';

const SKIP_DIR_NAMES = new Set(['.git', 'node_modules', '.cad']);
const execFileAsync = promisify(execFile);
const BINARY_EXTS = new Set([
  '.tgz',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.pdf',
  '.zip',
  '.gz',
  '.exe',
  '.dll',
  '.node'
]);

const GROUP_ORDER = [
  '(root)',
  'src',
  'scripts',
  'docs',
  'agent-cognition-research',
  'Context',
  'Iterations',
  'context-ide',
  'cloud',
  'schemas',
  '.github',
  '.vscode',
  '.cad',
  'dist',
  'coverage'
];

function groupFor(relPath) {
  const parts = relPath.split('/');
  const first = parts[0];
  if (!first) return '(root)';
  if (parts.length === 1) return '(root)';
  return first;
}

function kindFor(relPath) {
  const ext = path.posix.extname(relPath).toLowerCase();
  if (!ext) {
    const base = path.posix.basename(relPath).toLowerCase();
    if (base.startsWith('.gitignore')) return 'gitignore';
    return 'file';
  }
  return ext.slice(1);
}

function statusFor(relPath) {
  if (relPath.startsWith('node_modules/') || relPath.startsWith('.git/')) return 'third-party';
  if (relPath.startsWith('dist/')) return 'build-output';
  if (relPath.startsWith('coverage/')) return 'build-output';
  if (relPath.startsWith('context-ide/vscode/out/')) return 'build-output';
  if (relPath.startsWith('.cad/')) return 'local-state';
  if (relPath.startsWith('docs/eval/latest/')) return 'generated';
  if (relPath === 'Context/index.md' || relPath === 'Iterations/index.md') return 'generated';
  if (relPath.startsWith('Context/units/')) return 'machine-parsed';
  if (relPath.startsWith('Iterations/units/')) return 'machine-parsed';
  if (relPath.startsWith('agent-cognition-research/registries/')) return 'machine-parsed';
  if (relPath === 'Context/seed_context.md') return 'machine-parsed';
  if (relPath === 'package-lock.json') return 'generated';
  if (relPath.startsWith('docs/ops/') && relPath.endsWith('.json')) return 'generated';
  if (relPath.startsWith('schemas/') && relPath.endsWith('.schema.json')) return 'artifact';
  if (relPath.endsWith('.tgz')) return 'artifact';
  return 'source';
}

function collapseWhitespace(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function shorten(text, maxLen) {
  const clean = collapseWhitespace(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

function escapeTableCell(text) {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .trim();
}

function extractFirstJsDocSummary(text) {
  const withoutShebang = text.startsWith('#!') ? text.split(/\r?\n/).slice(1).join('\n') : text;

  const idx = withoutShebang.indexOf('/**');
  if (idx === -1) return undefined;
  const end = withoutShebang.indexOf('*/', idx + 3);
  if (end === -1) return undefined;

  const block = withoutShebang.slice(idx + 3, end);
  const lines = block.split(/\r?\n/g).map((line) => line.replace(/^\s*\*\s?/, '').trimEnd());
  const firstNonEmpty = lines.find((line) => line.trim().length > 0);
  if (!firstNonEmpty) return undefined;
  return shorten(firstNonEmpty, 140);
}

function extractLeadingLineCommentsSummary(text) {
  const lines = text.split(/\r?\n/g);
  const out = [];
  for (const line of lines) {
    if (line.startsWith('#!')) continue;
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!trimmed.startsWith('//')) break;
    out.push(trimmed.replace(/^\/\/\s?/, ''));
    if (out.length >= 3) break;
  }
  if (out.length === 0) return undefined;
  return shorten(out.join(' '), 140);
}

function extractMarkdownTitleSummary(text) {
  const { hasFrontmatter, data, body } = parseFrontmatter(text);
  const candidate = hasFrontmatter ? body : text.replace(/^\uFEFF/, '');

  const titleMatch = /^#\s+(.+)\s*$/m.exec(candidate);
  const title = titleMatch ? titleMatch[1]?.trim() : undefined;
  const docId =
    data && typeof data === 'object' && 'doc_id' in data && typeof data.doc_id === 'string'
      ? data.doc_id
      : undefined;

  if (title && docId) return shorten(`${title} (${docId})`, 140);
  if (title) return shorten(title, 140);
  if (docId) return shorten(docId, 140);
  return undefined;
}

function describeKnown(relPath) {
  if (relPath === 'package.json') return 'npm package manifest (scripts, deps, metadata)';
  if (relPath === 'package-lock.json') return 'npm lockfile (generated by npm)';
  if (relPath === 'README.md') return 'repo entrypoint (overview + quickstart + navigation)';
  if (relPath === 'CHANGELOG.md') return 'release notes and version history';
  if (relPath === 'LICENSE') return 'project license';
  if (relPath === 'CONTRIBUTING.md') return 'contribution workflow and expectations';
  if (relPath === 'SECURITY.md') return 'security policy and reporting process';
  if (relPath === 'CODE_OF_CONDUCT.md') return 'community standards and enforcement';
  if (relPath.startsWith('.github/workflows/')) return 'CI workflow definition (GitHub Actions)';
  if (relPath === '.editorconfig') return 'editor formatting consistency rules';
  if (relPath === 'eslint.config.js') return 'eslint configuration (repo-wide)';
  if (relPath.startsWith('.vscode/')) return 'VS Code workspace configuration';
  return undefined;
}

async function readTextPreview(absPath, maxBytes = 48 * 1024) {
  const handle = await fs.open(absPath, 'r');
  try {
    const { size } = await handle.stat();
    const bytesToRead = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(bytesToRead);
    const { bytesRead } = await handle.read(buffer, 0, bytesToRead, 0);
    return buffer.slice(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

async function describeFile(relPath) {
  const known = describeKnown(relPath);
  if (known) return known;

  const absPath = path.join(repoRoot, relPath);
  const ext = path.posix.extname(relPath).toLowerCase();
  if (BINARY_EXTS.has(ext)) return 'binary artifact';

  let preview = '';
  try {
    preview = await readTextPreview(absPath);
  } catch {
    return undefined;
  }

  if (ext === '.ts' || ext === '.js' || ext === '.mjs') {
    return (
      extractFirstJsDocSummary(preview) ?? extractLeadingLineCommentsSummary(preview) ?? undefined
    );
  }

  if (ext === '.md') {
    return extractMarkdownTitleSummary(preview);
  }

  if (ext === '.json') {
    if (relPath.endsWith('.schema.json')) return 'JSON Schema artifact (editor/validation support)';
    if (relPath.startsWith('docs/eval/'))
      return 'evaluation output/config (see docs/eval/README.md)';
    if (relPath.startsWith('.cad/')) return 'local runtime state (cad suggestions/cache)';
    return 'JSON configuration/data file';
  }

  if (ext === '.yml' || ext === '.yaml') {
    return 'YAML configuration/data file';
  }

  if (ext === '.jsonl') {
    return 'append-only JSONL event log';
  }

  if (ext === '.map') {
    return 'sourcemap (generated)';
  }

  return undefined;
}

async function listRepoFiles() {
  const tracked = await listGitTrackedFiles();
  if (tracked.length > 0) return tracked;
  return await listRepoFilesByWalking();
}

function shouldSkipPath(relPosix) {
  const SKIP_PATH_PREFIXES = ['docs/eval/latest/'];
  if (SKIP_PATH_PREFIXES.some((prefix) => relPosix.startsWith(prefix))) return true;
  const segments = relPosix.split('/');
  if (segments.some((segment) => SKIP_DIR_NAMES.has(segment))) return true;
  return false;
}

async function listGitTrackedFiles() {
  try {
    const { stdout } = await execFileAsync('git', ['ls-files'], {
      cwd: repoRoot,
      maxBuffer: 16 * 1024 * 1024
    });
    const out = stdout
      .split(/\r?\n/g)
      .map((line) => toPosix(line.trim()))
      .filter((line) => line.length > 0)
      .filter((line) => !shouldSkipPath(line))
      .sort((a, b) => a.localeCompare(b));
    return out;
  } catch {
    return [];
  }
}

async function listRepoFilesByWalking() {
  const out = [];
  async function walk(absDir, relDir) {
    const entries = await fs.readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (SKIP_DIR_NAMES.has(entry.name)) continue;

      const absPath = path.join(absDir, entry.name);
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const relPosix = toPosix(relPath);
      if (shouldSkipPath(relPosix)) continue;

      if (entry.isDirectory()) {
        await walk(absPath, relPosix);
        continue;
      }

      if (entry.isFile()) {
        out.push(relPosix);
      }
    }
  }

  await walk(repoRoot, '');
  out.sort((a, b) => a.localeCompare(b));
  return out;
}

function renderTable(rows) {
  const lines = [
    '| Path | Kind | Status | Summary |',
    '| --- | --- | --- | --- |',
    ...rows.map(
      (row) =>
        `| \`${escapeTableCell(row.path)}\` | \`${escapeTableCell(row.kind)}\` | \`${escapeTableCell(row.status)}\` | ${escapeTableCell(row.summary ?? '')} |`
    )
  ];
  return `${lines.join('\n')}\n`;
}

function sortGroups(groups) {
  const byName = new Map(groups.map((g) => [g.name, g]));
  const ordered = [];
  for (const name of GROUP_ORDER) {
    const entry = byName.get(name);
    if (entry) ordered.push(entry);
  }
  for (const entry of groups.slice().sort((a, b) => a.name.localeCompare(b.name))) {
    if (!GROUP_ORDER.includes(entry.name)) ordered.push(entry);
  }
  return ordered;
}

export async function generateFileInventory(options = {}) {
  const files = await listRepoFiles();
  const rows = [];
  for (const relPath of files) {
    const kind = kindFor(relPath);
    const status = statusFor(relPath);
    const summary = await describeFile(relPath);
    rows.push({ path: relPath, kind, status, summary });
  }

  const groups = new Map();
  for (const row of rows) {
    const groupName = groupFor(row.path);
    const list = groups.get(groupName) ?? [];
    list.push(row);
    groups.set(groupName, list);
  }

  const groupEntries = [...groups.entries()].map(([name, list]) => ({
    name,
    rows: list.sort((a, b) => a.path.localeCompare(b.path))
  }));

  const orderedGroups = sortGroups(groupEntries);
  const totalFiles = rows.length;

  const rendered = [];
  rendered.push(`Files indexed: **${totalFiles}**`);
  rendered.push('');
  rendered.push(
    '_Note: `node_modules/`, `.git/`, `.cad/`, and `docs/eval/latest/` are intentionally excluded to keep this inventory focused on durable repository intent._'
  );
  rendered.push('');

  for (const group of orderedGroups) {
    rendered.push(`### ${group.name} (${group.rows.length})`);
    rendered.push('');
    rendered.push(renderTable(group.rows).trimEnd());
    rendered.push('');
  }

  return await writeGeneratedBlock(
    'docs/FILE_INVENTORY.md',
    'file-inventory',
    rendered.join('\n'),
    {
      checkOnly: Boolean(options.checkOnly),
      heading: '## Generated Inventory'
    }
  );
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  await generateFileInventory({ checkOnly });
  process.stdout.write(checkOnly ? 'File inventory is up to date.\n' : 'Updated file inventory.\n');
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
