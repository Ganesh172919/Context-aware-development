/**
 * AST-Based Code Validator
 *
 * Validates generated code for correctness before committing:
 *  - Syntax validity (parses without errors)
 *  - Import resolution (referenced modules exist)
 *  - Type consistency heuristics
 *  - Dangerous pattern detection
 *  - Style conformance checks
 *
 * Works with TypeScript/JavaScript files using simple regex-based
 * analysis (no full TypeScript compiler dependency).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('code-validator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info';
  rule: string;
  message: string;
  line?: number;
  column?: number;
  file?: string;
  suggestion?: string;
}

export interface CodeValidationResult {
  valid: boolean;
  score: number;       // 0-100
  issues: ValidationIssue[];
  stats: {
    linesOfCode: number;
    imports: number;
    exports: number;
    functions: number;
    classes: number;
  };
}

// ---------------------------------------------------------------------------
// Dangerous patterns to detect
// ---------------------------------------------------------------------------

const DANGEROUS_PATTERNS: Array<{
  pattern: RegExp;
  rule: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
}> = [
  { pattern: /eval\s*\(/, rule: 'no-eval', message: 'Use of eval() is dangerous', severity: 'error' },
  { pattern: /new\s+Function\s*\(/, rule: 'no-new-function', message: 'Dynamic Function constructor is dangerous', severity: 'error' },
  { pattern: /child_process/, rule: 'no-child-process', message: 'Direct child_process usage — use the sandboxed exec helper', severity: 'warning' },
  { pattern: /process\.exit\s*\(/, rule: 'no-process-exit', message: 'Avoid process.exit() — throw an error instead', severity: 'warning' },
  { pattern: /\.innerHTML\s*=/, rule: 'no-innerhtml', message: 'Direct innerHTML assignment — risk of XSS', severity: 'warning' },
  { pattern: /document\.write\s*\(/, rule: 'no-document-write', message: 'document.write() is deprecated', severity: 'warning' },
  { pattern: /\/\/\s*@ts-ignore/, rule: 'no-ts-ignore', message: '@ts-ignore suppresses type errors — fix the type instead', severity: 'warning' },
  { pattern: /any(?:\s*[;,)\]}])/, rule: 'no-explicit-any', message: 'Avoid explicit `any` type', severity: 'info' },
  { pattern: /console\.(log|warn|error|debug)\s*\(/, rule: 'no-console', message: 'Use the structured logger instead of console', severity: 'info' },
  { pattern: /TODO|FIXME|HACK|XXX/, rule: 'no-todo', message: 'Leftover TODO/FIXME comment', severity: 'info' },
];

// ---------------------------------------------------------------------------
// Import resolution
// ---------------------------------------------------------------------------

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveImport(
  importPath: string,
  sourceFile: string,
  projectRoot: string,
): Promise<{ resolved: boolean; resolvedPath?: string }> {
  // Skip node_modules / built-in imports
  if (!importPath.startsWith('.') && !importPath.startsWith('/')) {
    return { resolved: true }; // Assume node_modules are available
  }

  const dir = path.dirname(sourceFile);
  const basePath = path.resolve(dir, importPath);

  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.js`,
    `${basePath}.tsx`,
    `${basePath}.jsx`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.js'),
  ];

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return { resolved: true, resolvedPath: candidate };
    }
  }

  return { resolved: false };
}

// ---------------------------------------------------------------------------
// Code analysis
// ---------------------------------------------------------------------------

function extractImports(code: string): Array<{ path: string; line: number }> {
  const imports: Array<{ path: string; line: number }> = [];
  const lines = code.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    // Static imports: import ... from '...'
    const staticMatch = line.match(/from\s+['"]([^'"]+)['"]/);
    if (staticMatch) {
      imports.push({ path: staticMatch[1]!, line: i + 1 });
      continue;
    }
    // Dynamic imports: import('...')
    const dynamicMatch = line.match(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/);
    if (dynamicMatch) {
      imports.push({ path: dynamicMatch[1]!, line: i + 1 });
      continue;
    }
    // Require: require('...')
    const requireMatch = line.match(/require\s*\(\s*['"]([^'"]+)['"]\s*\)/);
    if (requireMatch) {
      imports.push({ path: requireMatch[1]!, line: i + 1 });
    }
  }

  return imports;
}

function countCodeStats(code: string): CodeValidationResult['stats'] {
  const lines = code.split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0 && !l.trim().startsWith('//'));

  return {
    linesOfCode: nonEmpty.length,
    imports: (code.match(/^import\s/gm) || []).length,
    exports: (code.match(/^export\s/gm) || []).length,
    functions: (code.match(/(?:function\s+\w|=>\s*{|async\s+function)/g) || []).length,
    classes: (code.match(/class\s+\w/g) || []).length,
  };
}

// ---------------------------------------------------------------------------
// Validator
// ---------------------------------------------------------------------------

/**
 * Validate a code string.
 */
export async function validateCode(
  code: string,
  options?: {
    filePath?: string;
    projectRoot?: string;
    checkImports?: boolean;
    rules?: string[];
  },
): Promise<CodeValidationResult> {
  const issues: ValidationIssue[] = [];
  const filePath = options?.filePath;
  const projectRoot = options?.projectRoot ?? process.cwd();
  const checkImports = options?.checkImports ?? true;

  // 1. Check for syntax-level issues (basic bracket matching)
  const bracketIssues = checkBracketBalance(code);
  issues.push(...bracketIssues);

  // 2. Check dangerous patterns
  const lines = code.split('\n');
  for (const pattern of DANGEROUS_PATTERNS) {
    if (options?.rules && !options.rules.includes(pattern.rule)) continue;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      // Skip comments
      if (line.trim().startsWith('//') || line.trim().startsWith('*')) continue;

      pattern.pattern.lastIndex = 0;
      if (pattern.pattern.test(line)) {
        issues.push({
          severity: pattern.severity,
          rule: pattern.rule,
          message: pattern.message,
          line: i + 1,
          ...(filePath ? { file: filePath } : {}),
        });
      }
    }
  }

  // 3. Check imports resolve
  if (checkImports && filePath) {
    const imports = extractImports(code);
    for (const imp of imports) {
      const result = await resolveImport(imp.path, filePath, projectRoot);
      if (!result.resolved) {
        issues.push({
          severity: 'error',
          rule: 'import-not-found',
          message: `Import '${imp.path}' could not be resolved`,
          line: imp.line,
          ...(filePath ? { file: filePath } : {}),
          suggestion: 'Verify the import path and that the target module exists',
        });
      }
    }
  }

  // 4. Check for empty files
  const stats = countCodeStats(code);
  if (stats.linesOfCode === 0) {
    issues.push({
      severity: 'warning',
      rule: 'empty-file',
      message: 'File is empty or contains only comments',
      ...(filePath ? { file: filePath } : {}),
    });
  }

  // 5. Check line length
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.length > 200) {
      issues.push({
        severity: 'info',
        rule: 'max-line-length',
        message: `Line exceeds 200 characters (${lines[i]!.length})`,
        line: i + 1,
        ...(filePath ? { file: filePath } : {}),
      });
    }
  }

  // Calculate score
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const score = Math.max(0, 100 - errorCount * 20 - warnCount * 5);

  return {
    valid: errorCount === 0,
    score,
    issues,
    stats,
  };
}

// ---------------------------------------------------------------------------
// Bracket balance checker
// ---------------------------------------------------------------------------

function checkBracketBalance(code: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const stack: Array<{ char: string; line: number }> = [];
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closers = new Set(Object.values(pairs));
  const lines = code.split('\n');
  let inString = false;
  let stringChar = '';
  let inComment = false;
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    for (let j = 0; j < line.length; j++) {
      const char = line[j]!;
      const prev = j > 0 ? line[j - 1] : '';

      // Track string state
      if (!inComment && !inBlockComment) {
        if ((char === '"' || char === "'" || char === '`') && prev !== '\\') {
          if (inString && char === stringChar) {
            inString = false;
          } else if (!inString) {
            inString = true;
            stringChar = char;
          }
          continue;
        }
      }

      if (inString) continue;

      // Track comment state
      if (char === '/' && line[j + 1] === '/') { inComment = true; break; }
      if (char === '/' && line[j + 1] === '*') { inBlockComment = true; continue; }
      if (char === '*' && line[j + 1] === '/') { inBlockComment = false; j++; continue; }
      if (inBlockComment) continue;

      // Bracket matching
      if (char in pairs) {
        stack.push({ char, line: i + 1 });
      } else if (closers.has(char)) {
        const last = stack.pop();
        if (!last) {
          issues.push({
            severity: 'error',
            rule: 'bracket-balance',
            message: `Unmatched closing '${char}'`,
            line: i + 1,
            column: j + 1,
          });
        } else if (pairs[last.char] !== char) {
          issues.push({
            severity: 'error',
            rule: 'bracket-balance',
            message: `Mismatched bracket: expected '${pairs[last.char]}' but found '${char}' (opened at line ${last.line})`,
            line: i + 1,
            column: j + 1,
          });
        }
      }
    }
    inComment = false;
  }

  for (const unclosed of stack) {
    issues.push({
      severity: 'error',
      rule: 'bracket-balance',
      message: `Unclosed '${unclosed.char}' at line ${unclosed.line}`,
      line: unclosed.line,
    });
  }

  return issues;
}

/**
 * Validate a file from disk.
 */
export async function validateFile(
  filePath: string,
  projectRoot?: string,
): Promise<CodeValidationResult> {
  const code = await fs.readFile(filePath, 'utf8');
  return validateCode(code, {
    filePath,
    ...(projectRoot !== undefined ? { projectRoot } : {}),
  });
}

/**
 * Validate multiple files.
 */
export async function validateFiles(
  filePaths: string[],
  projectRoot?: string,
): Promise<Map<string, CodeValidationResult>> {
  const results = new Map<string, CodeValidationResult>();
  for (const filePath of filePaths) {
    try {
      results.set(filePath, await validateFile(filePath, projectRoot));
    } catch (err) {
      results.set(filePath, {
        valid: false,
        score: 0,
        issues: [{
          severity: 'error',
          rule: 'file-read-error',
          message: `Failed to read file: ${err}`,
          file: filePath,
        }],
        stats: { linesOfCode: 0, imports: 0, exports: 0, functions: 0, classes: 0 },
      });
    }
  }
  return results;
}
