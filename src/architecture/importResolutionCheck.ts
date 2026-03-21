import fs from 'node:fs/promises';
import path from 'node:path';
import * as ts from 'typescript';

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

function extractImportSpecifiers(
  source: string,
  filePath: string
): Array<{ specifier: string; line: number }> {
  const out: Array<{ specifier: string; line: number }> = [];
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );

  const getLiteralText = (node: ts.Expression | undefined): string | null => {
    if (!node) return null;
    return ts.isStringLiteralLike(node) ? node.text : null;
  };

  const getLine = (node: ts.Node): number =>
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = getLiteralText(node.moduleSpecifier);
      if (specifier) {
        out.push({ specifier, line: getLine(node.moduleSpecifier) });
      }
    } else if (ts.isCallExpression(node)) {
      const firstArg = node.arguments[0];
      const specifier = getLiteralText(firstArg);
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequireCall = ts.isIdentifier(node.expression) && node.expression.text === 'require';

      if (specifier && (isDynamicImport || isRequireCall)) {
        out.push({ specifier, line: getLine(firstArg) });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return out;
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

    const imports = extractImportSpecifiers(content, file);
    totalImports += imports.length;

    for (const imp of imports) {
      if (!isRelativeImport(imp.specifier)) continue;

      const baseResolved = path.resolve(path.dirname(file), imp.specifier);
      const candidates = candidatePaths(baseResolved);
      const found = await existsAny(candidates);
      if (found) continue;

      issues.push({
        file,
        line: imp.line,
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
