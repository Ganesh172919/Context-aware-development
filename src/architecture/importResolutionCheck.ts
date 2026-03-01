import fs from 'node:fs/promises';
import path from 'node:path';

export interface ImportIssue {
  file: string;
  line: number;
  importPath: string;
  error: string;
}

export interface ImportResolutionResult {
  ok: boolean;
  scannedFiles: number;
  totalImports: number;
  issues: ImportIssue[];
}

function isRelativeImport(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..';
}

function hasExtension(p: string): boolean {
  return path.extname(p).length > 0;
}

function candidatePaths(resolvedBase: string): string[] {
  const ext = path.extname(resolvedBase);
  const withoutExt = ext ? resolvedBase.slice(0, -ext.length) : resolvedBase;

  // Common in NodeNext TS sources: import ".../*.js" points to ".../*.ts" in source.
  const fileExts = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'];

  if (ext) {
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      return [
        ...fileExts.map((e) => withoutExt + e),
        path.join(withoutExt, 'index.ts'),
        path.join(withoutExt, 'index.tsx'),
        path.join(withoutExt, 'index.js'),
      ];
    }
    // Explicit extension: still allow index fallback for directory-like imports.
    return [
      resolvedBase,
      path.join(resolvedBase, 'index.ts'),
      path.join(resolvedBase, 'index.tsx'),
      path.join(resolvedBase, 'index.js'),
    ];
  }

  // No extension: try common source + index files.
  return [
    ...fileExts.map((e) => resolvedBase + e),
    ...fileExts.map((e) => path.join(resolvedBase, 'index' + e)),
  ];
}

async function existsAny(pathsToCheck: string[]): Promise<string | null> {
  for (const p of pathsToCheck) {
    try {
      const stat = await fs.stat(p);
      if (stat.isFile()) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

function extractImportSpecifiers(source: string): Array<{ specifier: string; index: number }> {
  const out: Array<{ specifier: string; index: number }> = [];

  const patterns: RegExp[] = [
    // import ... from 'x' / export ... from 'x'
    /(?:import|export)\s+[^'"]*?\sfrom\s*['"]([^'"]+)['"]/g,
    // side-effect import: import 'x'
    /import\s*['"]([^'"]+)['"]/g,
    // dynamic import: import('x')
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    // require('x') (rare in ESM sources but can exist)
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];

  for (const re of patterns) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
      const spec = match[1];
      if (!spec) continue;
      out.push({ specifier: spec, index: match.index });
    }
  }

  // Stable ordering for deterministic results.
  out.sort((a, b) => a.index - b.index);
  return out;
}

function indexToLine(source: string, index: number): number {
  // 1-based line number
  let line = 1;
  for (let i = 0; i < source.length && i < index; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

async function listSourceFiles(rootDir: string): Promise<string[]> {
  const files: string[] = [];
  const root = path.resolve(rootDir);

  const queue: string[] = [root];
  while (queue.length > 0) {
    const dir = queue.pop();
    if (!dir) break;

    let entries: Array<{ name: string; isFile(): boolean; isDirectory(): boolean }>;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const base = entry.name;
        if (base === 'node_modules' || base === 'dist' || base === '.git' || base === '.cad') continue;
        queue.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!full.endsWith('.ts') && !full.endsWith('.tsx')) continue;
      if (full.endsWith('.d.ts')) continue;
      files.push(full);
    }
  }

  files.sort();
  return files;
}

/**
 * Scan a directory for TS/TSX files and validate that relative imports resolve to existing source files.
 */
export async function checkImportResolution(rootDir: string): Promise<ImportResolutionResult> {
  const issues: ImportIssue[] = [];
  const files = await listSourceFiles(rootDir);
  let totalImports = 0;

  for (const file of files) {
    let content: string;
    try {
      content = await fs.readFile(file, 'utf8');
    } catch (err) {
      issues.push({
        file,
        line: 1,
        importPath: '',
        error: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    const imports = extractImportSpecifiers(content);
    totalImports += imports.length;

    for (const imp of imports) {
      if (!isRelativeImport(imp.specifier)) continue;

      const baseResolved = path.resolve(path.dirname(file), imp.specifier);
      const candidates = candidatePaths(baseResolved);
      const found = await existsAny(candidates);
      if (found) continue;

      issues.push({
        file,
        line: indexToLine(content, imp.index),
        importPath: imp.specifier,
        error: hasExtension(imp.specifier)
          ? 'Import target not found (checked extension variants)'
          : 'Import target not found (checked extensions and index.*)',
      });
    }
  }

  return {
    ok: issues.length === 0,
    scannedFiles: files.length,
    totalImports,
    issues,
  };
}

