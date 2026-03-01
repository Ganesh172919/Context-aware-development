/**
 * Code Quality Analyzer — Automated code quality scoring and analysis.
 *
 * Analyzes generated code for quality metrics including:
 *   - Complexity analysis (cyclomatic, cognitive)
 *   - Code smells detection
 *   - Best practices adherence
 *   - Security vulnerability scanning
 *   - Performance pattern detection
 *   - DRY/SOLID principles scoring
 *   - Maintainability index
 *   - Documentation coverage
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('code-quality-analyzer');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Severity = 'info' | 'warning' | 'error' | 'critical';
export type QualityCategory = 'complexity' | 'security' | 'performance' | 'maintainability' | 'style' | 'best_practice' | 'documentation' | 'testing';

export interface QualityReport {
  id: string;
  filename: string;
  language: string;
  overallScore: number;
  categoryScores: Record<QualityCategory, number>;
  issues: QualityIssue[];
  metrics: CodeMetrics;
  suggestions: string[];
  analyzedAt: string;
  linesAnalyzed: number;
}

export interface QualityIssue {
  id: string;
  category: QualityCategory;
  severity: Severity;
  message: string;
  line?: number;
  column?: number;
  rule: string;
  suggestion?: string;
  autoFixable: boolean;
}

export interface CodeMetrics {
  totalLines: number;
  codeLines: number;
  commentLines: number;
  blankLines: number;
  commentRatio: number;
  avgFunctionLength: number;
  maxFunctionLength: number;
  functionCount: number;
  classCount: number;
  importCount: number;
  cyclomaticComplexity: number;
  cognitiveComplexity: number;
  maintainabilityIndex: number;
  duplicateBlocks: number;
  maxNestingDepth: number;
}

export interface AnalysisRule {
  id: string;
  name: string;
  category: QualityCategory;
  severity: Severity;
  description: string;
  check: (code: string, lines: string[]) => QualityIssue[];
  autoFixable: boolean;
}

// ---------------------------------------------------------------------------
// Built-in analysis rules
// ---------------------------------------------------------------------------

function createRules(): AnalysisRule[] {
  return [
    // --- Complexity rules ---
    {
      id: 'max-function-length', name: 'Maximum function length', category: 'complexity', severity: 'warning',
      description: 'Functions should not exceed 50 lines', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        let funcStart = -1;
        let braceDepth = 0;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!;
          if (/\b(function|async\s+function|=>)\b/.test(line) && line.includes('{')) {
            funcStart = i;
            braceDepth = 0;
          }
          braceDepth += (line.match(/{/g) || []).length;
          braceDepth -= (line.match(/}/g) || []).length;
          if (funcStart >= 0 && braceDepth === 0) {
            const length = i - funcStart + 1;
            if (length > 50) {
              issues.push({ id: randomUUID(), category: 'complexity', severity: 'warning', message: `Function at line ${funcStart + 1} is ${length} lines (max 50)`, line: funcStart + 1, rule: 'max-function-length', suggestion: 'Break this function into smaller, focused functions', autoFixable: false });
            }
            funcStart = -1;
          }
        }
        return issues;
      },
    },
    {
      id: 'max-nesting', name: 'Maximum nesting depth', category: 'complexity', severity: 'warning',
      description: 'Code should not be nested more than 4 levels', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        let depth = 0;
        for (let i = 0; i < lines.length; i++) {
          depth += (lines[i]!.match(/{/g) || []).length;
          depth -= (lines[i]!.match(/}/g) || []).length;
          if (depth > 4) {
            issues.push({ id: randomUUID(), category: 'complexity', severity: 'warning', message: `Nesting depth ${depth} exceeds maximum (4) at line ${i + 1}`, line: i + 1, rule: 'max-nesting', suggestion: 'Use early returns, guard clauses, or extract helper functions', autoFixable: false });
          }
        }
        return issues;
      },
    },
    // --- Security rules ---
    {
      id: 'no-hardcoded-secrets', name: 'No hardcoded secrets', category: 'security', severity: 'critical',
      description: 'Detect potential hardcoded credentials', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        const patterns = [
          /(?:password|secret|api[_-]?key|token|auth)\s*[:=]\s*['"][^'"]{8,}['"]/i,
          /(?:AKIA|AIza)[A-Za-z0-9]{16,}/,
          /-----BEGIN\s+(RSA\s+)?PRIVATE\s+KEY-----/,
        ];
        for (let i = 0; i < lines.length; i++) {
          for (const pattern of patterns) {
            if (pattern.test(lines[i]!)) {
              issues.push({ id: randomUUID(), category: 'security', severity: 'critical', message: `Potential hardcoded secret at line ${i + 1}`, line: i + 1, rule: 'no-hardcoded-secrets', suggestion: 'Use environment variables or a secret manager', autoFixable: false });
              break;
            }
          }
        }
        return issues;
      },
    },
    {
      id: 'no-eval', name: 'No eval()', category: 'security', severity: 'error',
      description: 'Avoid using eval() which can execute arbitrary code', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        for (let i = 0; i < lines.length; i++) {
          if (/\beval\s*\(/.test(lines[i]!)) {
            issues.push({ id: randomUUID(), category: 'security', severity: 'error', message: `eval() usage at line ${i + 1}`, line: i + 1, rule: 'no-eval', suggestion: 'Use safer alternatives like JSON.parse() or a sandboxed evaluator', autoFixable: false });
          }
        }
        return issues;
      },
    },
    {
      id: 'no-sql-injection', name: 'No SQL injection risk', category: 'security', severity: 'critical',
      description: 'Detect potential SQL injection vulnerabilities', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        for (let i = 0; i < lines.length; i++) {
          if (/(?:SELECT|INSERT|UPDATE|DELETE|DROP)\s+.*\$\{/.test(lines[i]!)) {
            issues.push({ id: randomUUID(), category: 'security', severity: 'critical', message: `Potential SQL injection at line ${i + 1}`, line: i + 1, rule: 'no-sql-injection', suggestion: 'Use parameterized queries or an ORM', autoFixable: false });
          }
        }
        return issues;
      },
    },
    // --- Performance rules ---
    {
      id: 'no-sync-io', name: 'No synchronous I/O', category: 'performance', severity: 'warning',
      description: 'Avoid synchronous file system operations', autoFixable: true,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        const syncMethods = /\b(readFileSync|writeFileSync|appendFileSync|existsSync|mkdirSync|readdirSync|statSync|unlinkSync)\b/;
        for (let i = 0; i < lines.length; i++) {
          if (syncMethods.test(lines[i]!)) {
            issues.push({ id: randomUUID(), category: 'performance', severity: 'warning', message: `Synchronous I/O at line ${i + 1}`, line: i + 1, rule: 'no-sync-io', suggestion: 'Use async versions like readFile, writeFile, etc.', autoFixable: true });
          }
        }
        return issues;
      },
    },
    // --- Style rules ---
    {
      id: 'consistent-naming', name: 'Consistent naming', category: 'style', severity: 'info',
      description: 'Variables should use camelCase, classes PascalCase, constants UPPER_CASE', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        for (let i = 0; i < lines.length; i++) {
          const match = lines[i]!.match(/\bclass\s+([a-z][a-zA-Z]*)\b/);
          if (match) {
            issues.push({ id: randomUUID(), category: 'style', severity: 'info', message: `Class '${match[1]}' should use PascalCase at line ${i + 1}`, line: i + 1, rule: 'consistent-naming', autoFixable: false });
          }
        }
        return issues;
      },
    },
    // --- Best practice rules ---
    {
      id: 'no-any-type', name: 'No any type', category: 'best_practice', severity: 'warning',
      description: 'Avoid using TypeScript any type', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        for (let i = 0; i < lines.length; i++) {
          if (/:\s*any\b/.test(lines[i]!) && !/\/\//.test(lines[i]!.split(':')[0]!)) {
            issues.push({ id: randomUUID(), category: 'best_practice', severity: 'warning', message: `'any' type used at line ${i + 1}`, line: i + 1, rule: 'no-any-type', suggestion: 'Use specific types or generics instead', autoFixable: false });
          }
        }
        return issues;
      },
    },
    {
      id: 'error-handling', name: 'Proper error handling', category: 'best_practice', severity: 'warning',
      description: 'Catch blocks should not be empty', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        for (let i = 0; i < lines.length - 1; i++) {
          if (/\bcatch\s*\(/.test(lines[i]!) && lines[i + 1]?.trim() === '}') {
            issues.push({ id: randomUUID(), category: 'best_practice', severity: 'warning', message: `Empty catch block at line ${i + 1}`, line: i + 1, rule: 'error-handling', suggestion: 'Handle or log errors in catch blocks', autoFixable: false });
          }
        }
        return issues;
      },
    },
    // --- Documentation rules ---
    {
      id: 'public-api-docs', name: 'Public API documentation', category: 'documentation', severity: 'info',
      description: 'Exported functions and classes should have JSDoc comments', autoFixable: false,
      check: (_, lines) => {
        const issues: QualityIssue[] = [];
        for (let i = 0; i < lines.length; i++) {
          if (/^\s*export\s+(function|class|interface|type|const)\b/.test(lines[i]!)) {
            const prevLine = i > 0 ? lines[i - 1]! : '';
            if (!prevLine.includes('*/') && !prevLine.includes('//')) {
              issues.push({ id: randomUUID(), category: 'documentation', severity: 'info', message: `Exported symbol at line ${i + 1} lacks documentation`, line: i + 1, rule: 'public-api-docs', suggestion: 'Add JSDoc comment above exported declarations', autoFixable: false });
            }
          }
        }
        return issues;
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Code Quality Analyzer
// ---------------------------------------------------------------------------

export class CodeQualityAnalyzer {
  private readonly rules: AnalysisRule[];
  private readonly reports = new Map<string, QualityReport>();
  private readonly disabledRules = new Set<string>();

  constructor() {
    this.rules = createRules();
  }

  // -----------------------------------------------------------------------
  // Analysis
  // -----------------------------------------------------------------------

  analyze(code: string, filename: string, language?: string): QualityReport {
    const lines = code.split('\n');
    const lang = language ?? this.detectLanguage(filename);
    const issues: QualityIssue[] = [];

    // Run all enabled rules
    for (const rule of this.rules) {
      if (this.disabledRules.has(rule.id)) continue;
      try {
        const ruleIssues = rule.check(code, lines);
        issues.push(...ruleIssues);
      } catch (e) {
        log.warn('Rule check failed', { ruleId: rule.id, error: (e as Error).message });
      }
    }

    // Calculate metrics
    const metrics = this.calculateMetrics(code, lines);

    // Calculate category scores
    const categoryScores = this.calculateCategoryScores(issues, metrics);

    // Calculate overall score
    const overallScore = this.calculateOverallScore(categoryScores, issues);

    // Generate suggestions
    const suggestions = this.generateSuggestions(issues, metrics);

    const report: QualityReport = {
      id: randomUUID(),
      filename,
      language: lang,
      overallScore,
      categoryScores,
      issues: issues.sort((a, b) => {
        const severityOrder: Record<Severity, number> = { critical: 0, error: 1, warning: 2, info: 3 };
        return (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3);
      }),
      metrics,
      suggestions,
      analyzedAt: new Date().toISOString(),
      linesAnalyzed: lines.length,
    };

    this.reports.set(filename, report);

    log.info('Code quality analysis complete', {
      filename,
      score: overallScore,
      issues: issues.length,
      critical: issues.filter((i) => i.severity === 'critical').length,
    });

    return report;
  }

  // -----------------------------------------------------------------------
  // Metrics calculation
  // -----------------------------------------------------------------------

  private calculateMetrics(code: string, lines: string[]): CodeMetrics {
    let codeLines = 0, commentLines = 0, blankLines = 0;
    let inMultiLineComment = false;
    let functionCount = 0, classCount = 0, importCount = 0;
    let maxFuncLen = 0, totalFuncLen = 0;
    let funcStart = -1, braceDepth = 0, maxDepth = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();

      if (line === '') { blankLines++; continue; }

      if (inMultiLineComment) {
        commentLines++;
        if (line.includes('*/')) inMultiLineComment = false;
        continue;
      }

      if (line.startsWith('/*')) {
        commentLines++;
        if (!line.includes('*/')) inMultiLineComment = true;
        continue;
      }

      if (line.startsWith('//')) { commentLines++; continue; }

      codeLines++;

      if (/^import\b/.test(line)) importCount++;
      if (/\bclass\b/.test(line)) classCount++;
      if (/\b(function|async\s+function)\b/.test(line) || /\w+\s*(?::\s*\w+)?\s*=\s*(?:async\s+)?\(/.test(line)) {
        functionCount++;
        funcStart = i;
      }

      const opens = (line.match(/{/g) || []).length;
      const closes = (line.match(/}/g) || []).length;
      braceDepth += opens - closes;
      maxDepth = Math.max(maxDepth, braceDepth);

      if (funcStart >= 0 && braceDepth === 0) {
        const len = i - funcStart + 1;
        totalFuncLen += len;
        maxFuncLen = Math.max(maxFuncLen, len);
        funcStart = -1;
      }
    }

    const cyclomaticComplexity = (code.match(/\b(if|else|for|while|case|catch|&&|\|\||\?\?)\b/g) || []).length + 1;
    const cognitiveComplexity = cyclomaticComplexity + maxDepth;

    // Maintainability index (simplified Halstead-based)
    const volume = codeLines * Math.log2(new Set(code.split(/\W+/)).size + 1);
    const maintainabilityIndex = Math.max(0, Math.min(100, Math.round(171 - 5.2 * Math.log(volume) - 0.23 * cyclomaticComplexity - 16.2 * Math.log(codeLines + 1))));

    return {
      totalLines: lines.length,
      codeLines, commentLines, blankLines,
      commentRatio: codeLines > 0 ? Math.round((commentLines / codeLines) * 100) / 100 : 0,
      avgFunctionLength: functionCount > 0 ? Math.round(totalFuncLen / functionCount) : 0,
      maxFunctionLength: maxFuncLen,
      functionCount, classCount, importCount,
      cyclomaticComplexity,
      cognitiveComplexity,
      maintainabilityIndex,
      duplicateBlocks: 0, // would need more sophisticated analysis
      maxNestingDepth: maxDepth,
    };
  }

  private calculateCategoryScores(issues: QualityIssue[], metrics: CodeMetrics): Record<QualityCategory, number> {
    const scores: Record<QualityCategory, number> = {
      complexity: 100, security: 100, performance: 100,
      maintainability: 100, style: 100, best_practice: 100,
      documentation: 100, testing: 50,
    };

    // Deduct from issues
    const penalties: Record<Severity, number> = { info: 2, warning: 5, error: 15, critical: 30 };
    for (const issue of issues) {
      scores[issue.category] = Math.max(0, scores[issue.category] - (penalties[issue.severity] ?? 5));
    }

    // Metrics-based adjustments
    if (metrics.cyclomaticComplexity > 20) scores.complexity = Math.min(scores.complexity, 40);
    else if (metrics.cyclomaticComplexity > 10) scores.complexity = Math.min(scores.complexity, 70);

    if (metrics.commentRatio < 0.05) scores.documentation = Math.min(scores.documentation, 30);
    else if (metrics.commentRatio < 0.1) scores.documentation = Math.min(scores.documentation, 60);

    scores.maintainability = Math.min(scores.maintainability, metrics.maintainabilityIndex);

    return scores;
  }

  private calculateOverallScore(categoryScores: Record<QualityCategory, number>, issues: QualityIssue[]): number {
    const weights: Record<QualityCategory, number> = {
      security: 0.25, complexity: 0.15, performance: 0.15,
      maintainability: 0.15, best_practice: 0.1, style: 0.05,
      documentation: 0.1, testing: 0.05,
    };

    let score = 0;
    for (const [cat, weight] of Object.entries(weights)) {
      score += (categoryScores[cat as QualityCategory] ?? 0) * weight;
    }

    // Critical issue penalty
    const criticalCount = issues.filter((i) => i.severity === 'critical').length;
    score -= criticalCount * 10;

    return Math.max(0, Math.min(100, Math.round(score)));
  }

  private generateSuggestions(issues: QualityIssue[], metrics: CodeMetrics): string[] {
    const suggestions: string[] = [];

    if (metrics.maxFunctionLength > 50) suggestions.push('Break large functions into smaller, focused functions');
    if (metrics.maxNestingDepth > 4) suggestions.push('Reduce nesting depth using guard clauses and early returns');
    if (metrics.commentRatio < 0.1) suggestions.push('Add more documentation comments, especially for public APIs');
    if (metrics.cyclomaticComplexity > 15) suggestions.push('Reduce cyclomatic complexity by simplifying conditional logic');
    if (issues.some((i) => i.severity === 'critical')) suggestions.push('Address critical security issues immediately');
    if (metrics.importCount > 15) suggestions.push('Review import count — consider consolidating or re-exporting from index files');

    return suggestions;
  }

  private detectLanguage(filename: string): string {
    const ext = filename.split('.').pop()?.toLowerCase();
    const langMap: Record<string, string> = {
      ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript',
      py: 'python', rs: 'rust', go: 'go', java: 'java', cs: 'csharp',
      rb: 'ruby', php: 'php', css: 'css', html: 'html', sql: 'sql',
    };
    return langMap[ext ?? ''] ?? 'unknown';
  }

  // -----------------------------------------------------------------------
  // Rule management
  // -----------------------------------------------------------------------

  disableRule(ruleId: string): void { this.disabledRules.add(ruleId); }
  enableRule(ruleId: string): void { this.disabledRules.delete(ruleId); }

  addRule(rule: AnalysisRule): void { this.rules.push(rule); }

  // -----------------------------------------------------------------------
  // Report queries
  // -----------------------------------------------------------------------

  getReport(filename: string): QualityReport | undefined { return this.reports.get(filename); }
  getAllReports(): QualityReport[] { return [...this.reports.values()]; }

  getProjectScore(): number {
    const reports = [...this.reports.values()];
    if (reports.length === 0) return 0;
    return Math.round(reports.reduce((s, r) => s + r.overallScore, 0) / reports.length);
  }
}

let _analyzer: CodeQualityAnalyzer | null = null;
export function getCodeQualityAnalyzer(): CodeQualityAnalyzer { if (!_analyzer) _analyzer = new CodeQualityAnalyzer(); return _analyzer; }
export function resetCodeQualityAnalyzer(): void { _analyzer = null; }
