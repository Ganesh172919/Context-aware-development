import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import YAML from 'yaml';
import prettier from 'prettier';

const execFileAsync = promisify(execFile);
const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;

export const repoRoot = process.cwd();
export const docsRoot = path.join(repoRoot, 'docs');

export function toPosix(inputPath) {
  return inputPath.split(path.sep).join('/');
}

export function ensureTrailingNewline(text) {
  return text.endsWith('\n') ? text : `${text}\n`;
}

export async function fileExists(absOrRelPath) {
  const candidate = path.isAbsolute(absOrRelPath)
    ? absOrRelPath
    : path.join(repoRoot, absOrRelPath);
  try {
    await fs.access(candidate);
    return true;
  } catch {
    return false;
  }
}

export async function readText(relPath) {
  return fs.readFile(path.join(repoRoot, relPath), 'utf8');
}

export async function writeText(relPath, text) {
  await fs.writeFile(path.join(repoRoot, relPath), ensureTrailingNewline(text), 'utf8');
}

async function walkFiles(absDir, files) {
  const entries = await fs.readdir(absDir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(absPath, files);
      continue;
    }
    files.push(absPath);
  }
}

export async function listFilesUnder(relDir, filterFn = () => true) {
  const absRoot = path.join(repoRoot, relDir);
  const files = [];
  await walkFiles(absRoot, files);
  return files
    .map((absPath) => toPosix(path.relative(repoRoot, absPath)))
    .filter((relPath) => filterFn(relPath));
}

export async function listMarkdownFiles(options = {}) {
  const { includeArchive = true, includeGenerated = false } = options;
  const all = await listFilesUnder('docs', (relPath) => relPath.endsWith('.md'));
  return all.filter(
    (relPath) =>
      (includeArchive || !relPath.startsWith('docs/archive/')) &&
      (includeGenerated || !relPath.startsWith('docs/eval/latest/'))
  );
}

export function parseFrontmatter(text) {
  const normalized = text.replace(/^\uFEFF/, '');
  if (!normalized.startsWith('---\n')) {
    return {
      hasFrontmatter: false,
      data: {},
      body: normalized
    };
  }

  const end = normalized.indexOf('\n---\n', 4);
  if (end === -1) {
    return {
      hasFrontmatter: false,
      data: {},
      body: normalized
    };
  }

  const yamlBlock = normalized.slice(4, end);
  const body = normalized.slice(end + 5);
  let parsed = {};
  try {
    parsed = YAML.parse(yamlBlock) ?? {};
  } catch {
    parsed = {};
  }

  return {
    hasFrontmatter: true,
    data: parsed,
    body
  };
}

export function stringifyFrontmatter(data, body) {
  const yamlBlock = YAML.stringify(data, {
    indent: 2,
    lineWidth: 0,
    simpleKeys: true
  }).trimEnd();
  return `---\n${yamlBlock}\n---\n${body.replace(/^\n+/, '')}`;
}

export function extractMarkdownLinks(markdown) {
  const links = [];
  const regex = /\[[^\]]*\]\(([^)]+)\)/g;
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    const rawTarget = (match[1] ?? '').trim();
    if (!rawTarget) continue;

    const noTitle =
      rawTarget.startsWith('<') && rawTarget.endsWith('>')
        ? rawTarget.slice(1, -1)
        : rawTarget.split(/\s+".*"$/)[0];

    if (!noTitle) continue;
    links.push(noTitle.trim());
  }
  return links;
}

export function normalizeHeadingTitle(rawTitle) {
  return rawTitle
    .replace(/\s+#+\s*$/, '')
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~]/g, '')
    .trim();
}

export function slugifyHeading(rawTitle) {
  const normalized = normalizeHeadingTitle(rawTitle).toLowerCase();
  return normalized
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function extractHeadingAnchors(markdown) {
  const anchors = [];
  const seen = new Map();
  const regex = /^#{1,6}\s+(.+)$/gm;
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    const heading = match[1] ?? '';
    const base = slugifyHeading(heading);
    if (!base) continue;

    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.push(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

export function isExternalOrAnchorLink(target) {
  return (
    target.startsWith('http://') ||
    target.startsWith('https://') ||
    target.startsWith('mailto:') ||
    target.startsWith('#')
  );
}

export function splitLinkTarget(target) {
  const [rawPath, rawAnchor] = target.split('#', 2);
  return {
    pathPart: decodeURIComponent((rawPath ?? '').trim()),
    anchorPart: decodeURIComponent((rawAnchor ?? '').trim())
  };
}

export function resolveDocPath(sourceRelPath, linkPath) {
  const sourceAbsDir = path.dirname(path.join(repoRoot, sourceRelPath));
  const candidateAbs = linkPath.startsWith('/')
    ? path.join(repoRoot, linkPath.replace(/^\/+/, ''))
    : path.resolve(sourceAbsDir, linkPath);
  return toPosix(path.relative(repoRoot, candidateAbs));
}

export async function runCadCommand(args) {
  const distCli = path.join(repoRoot, 'dist', 'cli.js');
  const tsxCli = path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');

  const commandArgs = (await fileExists(distCli))
    ? [distCli, ...args]
    : (await fileExists(tsxCli))
      ? [tsxCli, 'src/cli.ts', ...args]
      : null;

  if (!commandArgs) {
    throw new Error(
      'Missing both dist/cli.js and node_modules/tsx/dist/cli.mjs. Run `npm run build` or `npm ci` first.'
    );
  }

  const { stdout } = await execFileAsync('node', commandArgs, {
    cwd: repoRoot,
    maxBuffer: DEFAULT_MAX_BUFFER
  });

  return stdout.trimEnd();
}

export async function runNodeScript(scriptRelPath, args = []) {
  const { stdout, stderr } = await execFileAsync('node', [scriptRelPath, ...args], {
    cwd: repoRoot,
    maxBuffer: DEFAULT_MAX_BUFFER
  });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

export function renderGeneratedBlock(blockId, content) {
  const start = `<!-- BEGIN GENERATED:${blockId} -->`;
  const end = `<!-- END GENERATED:${blockId} -->`;
  const trimmed = content.trimEnd();
  return `${start}\n${trimmed}\n${end}`;
}

export function upsertGeneratedBlock(markdown, blockId, generatedContent, options = {}) {
  const block = renderGeneratedBlock(blockId, generatedContent);
  const start = `<!-- BEGIN GENERATED:${blockId} -->`;
  const end = `<!-- END GENERATED:${blockId} -->`;
  const startIdx = markdown.indexOf(start);
  const endIdx = markdown.indexOf(end);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = markdown.slice(0, startIdx);
    const after = markdown.slice(endIdx + end.length);
    const next = `${before}${block}${after}`;
    return {
      changed: next !== markdown,
      text: ensureTrailingNewline(next)
    };
  }

  const heading = options.heading ?? `## Generated (${blockId})`;
  const needsSpacer = markdown.endsWith('\n') ? '\n' : '\n\n';
  const appended = `${markdown}${needsSpacer}${heading}\n\n${block}\n`;
  return {
    changed: true,
    text: ensureTrailingNewline(appended)
  };
}

export async function writeGeneratedBlock(fileRelPath, blockId, generatedContent, options = {}) {
  const current = await readText(fileRelPath);
  const updated = upsertGeneratedBlock(current, blockId, generatedContent, options);
  const filePath = path.join(repoRoot, fileRelPath);
  const prettierConfig = (await prettier.resolveConfig(filePath, { editorconfig: true })) ?? {};
  const formatted = await prettier.format(updated.text, {
    ...prettierConfig,
    filepath: filePath
  });
  const next = ensureTrailingNewline(formatted);

  if (options.checkOnly) {
    if (next !== current) {
      throw new Error(`Generated block out of date: ${fileRelPath} (${blockId})`);
    }
    return false;
  }

  if (next !== current) {
    await writeText(fileRelPath, next);
  }

  return next !== current;
}

export function parseArgs(argv) {
  const flags = new Set(argv);
  const argMap = new Map();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      argMap.set(token, next);
      i++;
      continue;
    }
    argMap.set(token, true);
  }
  return {
    has(flag) {
      return flags.has(flag);
    },
    get(flag, fallback = undefined) {
      return argMap.has(flag) ? argMap.get(flag) : fallback;
    }
  };
}
