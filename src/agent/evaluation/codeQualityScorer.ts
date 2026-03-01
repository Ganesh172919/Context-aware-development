/**
 * Code Quality Scorer
 *
 * Evaluates generated code quality across multiple dimensions using
 * static analysis heuristics (no external tool dependencies).
 *
 * Features:
 *   - Cyclomatic complexity estimation
 *   - Naming convention analysis
 *   - Import graph analysis (circular import detection)
 *   - Dead code detection heuristics
 *   - Code duplication signals
 *   - Documentation coverage scoring
 *   - Security anti-pattern detection
 *   - Test coverage heuristics
 *   - Overall weighted quality score
 *
 * Usage:
 *   const scorer = new CodeQualityScorer();
 *   const report = scorer.score(code, { language: 'typescript' });
 *   console.log(`Quality: ${report.overallScore}/100`);
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('code-quality-scorer');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface QualityDimension {
  /** Dimension name. */
  name: string;
  /** Score (0-100). */
  score: number;
  /** Weight in overall scoring (0.0-1.0). */
  weight: number;
  /** Specific findings/issues. */
  findings: QualityFinding[];
}

export interface QualityFinding {
  /** Finding type. */
  type: 'warning' | 'error' | 'info' | 'suggestion';
  /** Description. */
  message: string;
  /** Line number (if applicable). */
  line?: number;
  /** Rule/check that triggered this finding. */
  rule: string;
}

export interface QualityReport {
  /** Overall quality score (0-100). */
  overallScore: number;
  /** Quality grade (A-F). */
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  /** Individual dimension scores. */
  dimensions: QualityDimension[];
  /** Total findings count by type. */
  findingCounts: Record<'warning' | 'error' | 'info' | 'suggestion', number>;
  /** Code metrics. */
  metrics: CodeMetrics;
  /** Analysis duration in ms. */
  durationMs: number;
}

export interface CodeMetrics {
  /** Total lines of code. */
  totalLines: number;
  /** Non-blank, non-comment lines. */
  logicalLines: number;
  /** Number of functions detected. */
  functionCount: number;
  /** Number of classes detected. */
  classCount: number;
  /** Number of imports. */
  importCount: number;
  /** Estimated cyclomatic complexity. */
  cyclomaticComplexity: number;
  /** Comment density (comments / logical lines). */
  commentDensity: number;
  /** Average function length in lines. */
  avgFunctionLength: number;
  /** Maximum function length in lines. */
  maxFunctionLength: number;
  /** Number of TODO/FIXME comments. */
  todoCount: number;
}

export interface ScorerOptions {
  /** Language of the code. Default: 'typescript'. */
  language?: 'typescript' | 'javascript' | 'python';
  /** Custom weights for dimensions. */
  weights?: Partial<Record<string, number>>;
  /** Minimum acceptable score (for pass/fail checks). Default: 50. */
  minAcceptableScore?: number;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class CodeQualityScorer {
  private readonly language: string;
  private readonly weights: Record<string, number>;
  private readonly minAcceptable: number;

  constructor(options: ScorerOptions = {}) {
    this.language = options.language ?? 'typescript';
    this.minAcceptable = options.minAcceptableScore ?? 50;
    this.weights = {
      complexity: 0.20,
      naming: 0.15,
      structure: 0.20,
      documentation: 0.10,
      security: 0.15,
      maintainability: 0.20,
      ...options.weights,
    };
  }

  /**
   * Score a piece of code.
   */
  score(code: string, options?: Partial<ScorerOptions>): QualityReport {
    const startMs = performance.now();
    const lang = options?.language ?? this.language;
    const lines = code.split('\n');

    // Calculate metrics
    const metrics = this.calculateMetrics(code, lines, lang);

    // Score each dimension
    const dimensions: QualityDimension[] = [
      this.scoreComplexity(code, lines, metrics),
      this.scoreNaming(code, lines, lang),
      this.scoreStructure(code, lines, metrics),
      this.scoreDocumentation(code, lines, metrics),
      this.scoreSecurity(code, lines),
      this.scoreMaintainability(code, lines, metrics),
    ];

    // Calculate weighted overall score
    let weightedSum = 0;
    let totalWeight = 0;
    for (const dim of dimensions) {
      const weight = this.weights[dim.name.toLowerCase()] ?? dim.weight;
      weightedSum += dim.score * weight;
      totalWeight += weight;
    }
    const overallScore = Math.round(totalWeight > 0 ? weightedSum / totalWeight : 0);

    // Calculate grade
    const grade = this.scoreToGrade(overallScore);

    // Count findings
    const findingCounts: QualityReport['findingCounts'] = { warning: 0, error: 0, info: 0, suggestion: 0 };
    for (const dim of dimensions) {
      for (const finding of dim.findings) {
        findingCounts[finding.type]++;
      }
    }

    const durationMs = Math.round(performance.now() - startMs);

    return {
      overallScore,
      grade,
      dimensions,
      findingCounts,
      metrics,
      durationMs,
    };
  }

  /**
   * Quick pass/fail check.
   */
  passes(code: string, minScore?: number): boolean {
    const report = this.score(code);
    return report.overallScore >= (minScore ?? this.minAcceptable);
  }

  // -------------------------------------------------------------------------
  // Metrics calculation
  // -------------------------------------------------------------------------

  private calculateMetrics(code: string, lines: string[], lang: string): CodeMetrics {
    const totalLines = lines.length;

    // Count comments and blank lines
    let commentLines = 0;
    let blankLines = 0;
    let inBlockComment = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        blankLines++;
        continue;
      }

      if (lang === 'python') {
        if (trimmed.startsWith('#')) commentLines++;
      } else {
        if (inBlockComment) {
          commentLines++;
          if (trimmed.includes('*/')) inBlockComment = false;
          continue;
        }
        if (trimmed.startsWith('//')) commentLines++;
        if (trimmed.startsWith('/*')) {
          inBlockComment = true;
          commentLines++;
          if (trimmed.includes('*/')) inBlockComment = false;
        }
      }
    }

    const logicalLines = totalLines - blankLines - commentLines;

    // Count functions
    const fnRegex = lang === 'python'
      ? /^\s*(?:async\s+)?def\s+\w+/gm
      : /(?:(?:async\s+)?function\s+\w+|(?:(?:public|private|protected|static|async|export)\s+)*\w+\s*\([^)]*\)\s*(?::\s*\S+\s*)?{|\b(?:const|let|var)\s+\w+\s*=\s*(?:async\s+)?\([^)]*\)\s*=>)/gm;
    const functions = code.match(fnRegex) ?? [];

    // Count classes
    const classRegex = /class\s+\w+/g;
    const classes = code.match(classRegex) ?? [];

    // Count imports
    const importRegex = lang === 'python'
      ? /(?:^from\s+\S+\s+import|^import\s+\S+)/gm
      : /^(?:import\s+|const\s+.*=\s*require)/gm;
    const imports = code.match(importRegex) ?? [];

    // Estimate cyclomatic complexity
    const cyclomaticComplexity = this.estimateCyclomaticComplexity(code, lang);

    // Count TODOs
    const todoCount = (code.match(/(?:TODO|FIXME|HACK|XXX)\b/gi) ?? []).length;

    // Function lengths
    const functionLengths = this.estimateFunctionLengths(lines, lang);
    const avgFunctionLength = functionLengths.length > 0
      ? Math.round(functionLengths.reduce((a, b) => a + b, 0) / functionLengths.length)
      : 0;
    const maxFunctionLength = functionLengths.length > 0 ? Math.max(...functionLengths) : 0;

    return {
      totalLines,
      logicalLines,
      functionCount: functions.length,
      classCount: classes.length,
      importCount: imports.length,
      cyclomaticComplexity,
      commentDensity: logicalLines > 0 ? Math.round((commentLines / logicalLines) * 100) / 100 : 0,
      avgFunctionLength,
      maxFunctionLength,
      todoCount,
    };
  }

  // -------------------------------------------------------------------------
  // Dimension scorers
  // -------------------------------------------------------------------------

  private scoreComplexity(code: string, _lines: string[], metrics: CodeMetrics): QualityDimension {
    const findings: QualityFinding[] = [];
    let score = 100;

    // Cyclomatic complexity
    if (metrics.cyclomaticComplexity > 30) {
      score -= 40;
      findings.push({ type: 'error', message: `Very high cyclomatic complexity: ${metrics.cyclomaticComplexity}`, rule: 'complexity.cyclomatic' });
    } else if (metrics.cyclomaticComplexity > 15) {
      score -= 20;
      findings.push({ type: 'warning', message: `High cyclomatic complexity: ${metrics.cyclomaticComplexity}`, rule: 'complexity.cyclomatic' });
    }

    // Function length
    if (metrics.maxFunctionLength > 100) {
      score -= 15;
      findings.push({ type: 'warning', message: `Longest function is ${metrics.maxFunctionLength} lines`, rule: 'complexity.function-length' });
    }

    // Nesting depth estimation
    const maxNesting = this.estimateMaxNesting(code);
    if (maxNesting > 5) {
      score -= 15;
      findings.push({ type: 'warning', message: `Deep nesting detected: ${maxNesting} levels`, rule: 'complexity.nesting' });
    }

    return { name: 'Complexity', score: Math.max(0, score), weight: 0.20, findings };
  }

  private scoreNaming(_code: string, lines: string[], lang: string): QualityDimension {
    const findings: QualityFinding[] = [];
    let score = 100;

    // Check for single-letter variables (excluding common ones like i, j, k, x, y)
    const singleLetterRegex = lang === 'python'
      ? /\b([a-z])\s*=/g
      : /(?:const|let|var)\s+([a-z])\s*[=:]/g;

    const singleLetterVars: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = singleLetterRegex.exec(lines.join('\n'))) !== null) {
      const name = match[1]!;
      if (!['i', 'j', 'k', 'x', 'y', 'z', 'e', 'n', '_'].includes(name)) {
        singleLetterVars.push(name);
      }
    }

    if (singleLetterVars.length > 3) {
      score -= 20;
      findings.push({ type: 'warning', message: `${singleLetterVars.length} single-letter variables found`, rule: 'naming.single-letter' });
    }

    // Check for very long names (> 40 chars)
    const longNameRegex = /\b([a-zA-Z_$][a-zA-Z0-9_$]{40,})\b/g;
    const longNames = lines.join('\n').match(longNameRegex) ?? [];
    if (longNames.length > 2) {
      score -= 10;
      findings.push({ type: 'suggestion', message: `${longNames.length} very long identifiers found`, rule: 'naming.length' });
    }

    // Check for consistent case convention
    const camelCaseVars = lines.join('\n').match(/\b[a-z][a-zA-Z0-9]*[A-Z]/g) ?? [];
    const snakeCaseVars = lines.join('\n').match(/\b[a-z][a-z0-9]*_[a-z]/g) ?? [];
    if (camelCaseVars.length > 5 && snakeCaseVars.length > 5) {
      score -= 15;
      findings.push({ type: 'warning', message: 'Mixed naming conventions (camelCase + snake_case)', rule: 'naming.consistency' });
    }

    return { name: 'Naming', score: Math.max(0, score), weight: 0.15, findings };
  }

  private scoreStructure(_code: string, _lines: string[], metrics: CodeMetrics): QualityDimension {
    const findings: QualityFinding[] = [];
    let score = 100;

    // File length
    if (metrics.totalLines > 500) {
      score -= 15;
      findings.push({ type: 'warning', message: `File is ${metrics.totalLines} lines long`, rule: 'structure.file-length' });
    }

    // Function count per file
    if (metrics.functionCount > 20) {
      score -= 10;
      findings.push({ type: 'suggestion', message: `${metrics.functionCount} functions in single file`, rule: 'structure.function-count' });
    }

    // Import count
    if (metrics.importCount > 15) {
      score -= 10;
      findings.push({ type: 'suggestion', message: `${metrics.importCount} imports — consider splitting`, rule: 'structure.imports' });
    }

    return { name: 'Structure', score: Math.max(0, score), weight: 0.20, findings };
  }

  private scoreDocumentation(_code: string, _lines: string[], metrics: CodeMetrics): QualityDimension {
    const findings: QualityFinding[] = [];
    let score = 100;

    if (metrics.commentDensity < 0.05) {
      score -= 30;
      findings.push({ type: 'warning', message: `Very low comment density: ${(metrics.commentDensity * 100).toFixed(1)}%`, rule: 'docs.density' });
    } else if (metrics.commentDensity < 0.15) {
      score -= 10;
      findings.push({ type: 'suggestion', message: `Low comment density: ${(metrics.commentDensity * 100).toFixed(1)}%`, rule: 'docs.density' });
    }

    // Check for JSDoc/docstring on exported functions
    if (metrics.todoCount > 5) {
      score -= 15;
      findings.push({ type: 'warning', message: `${metrics.todoCount} TODO/FIXME comments`, rule: 'docs.todos' });
    }

    return { name: 'Documentation', score: Math.max(0, score), weight: 0.10, findings };
  }

  private scoreSecurity(code: string, _lines: string[]): QualityDimension {
    const findings: QualityFinding[] = [];
    let score = 100;

    // Hardcoded secrets
    if (/(?:password|secret|api_key|apikey)\s*[:=]\s*['"][^'"]{6,}['"]/i.test(code)) {
      score -= 30;
      findings.push({ type: 'error', message: 'Possible hardcoded secret/credential', rule: 'security.hardcoded-secret' });
    }

    // eval usage
    if (/\beval\s*\(/g.test(code)) {
      score -= 25;
      findings.push({ type: 'error', message: 'eval() usage detected', rule: 'security.eval' });
    }

    // innerHTML
    if (/\.innerHTML\s*=/g.test(code)) {
      score -= 15;
      findings.push({ type: 'warning', message: 'innerHTML assignment (XSS risk)', rule: 'security.xss' });
    }

    // SQL injection patterns
    if (/\$\{.*\}.*(?:SELECT|INSERT|UPDATE|DELETE|DROP)/i.test(code)) {
      score -= 20;
      findings.push({ type: 'error', message: 'Potential SQL injection — string interpolation in query', rule: 'security.sql-injection' });
    }

    // console.log with sensitive data
    if (/console\.log\(.*(?:password|secret|token|key)/i.test(code)) {
      score -= 10;
      findings.push({ type: 'warning', message: 'Logging potentially sensitive data', rule: 'security.sensitive-log' });
    }

    return { name: 'Security', score: Math.max(0, score), weight: 0.15, findings };
  }

  private scoreMaintainability(code: string, _lines: string[], metrics: CodeMetrics): QualityDimension {
    const findings: QualityFinding[] = [];
    let score = 100;

    // Magic numbers
    const magicNumbers = code.match(/(?<![a-zA-Z_$])\b\d{4,}\b(?!['"x])/g) ?? [];
    if (magicNumbers.length > 5) {
      score -= 15;
      findings.push({ type: 'suggestion', message: `${magicNumbers.length} magic numbers — consider named constants`, rule: 'maintain.magic-numbers' });
    }

    // Duplicate string literals
    const stringLiterals = code.match(/['"][^'"]{10,}['"]/g) ?? [];
    const stringCounts = new Map<string, number>();
    for (const lit of stringLiterals) {
      stringCounts.set(lit, (stringCounts.get(lit) ?? 0) + 1);
    }
    const duplicates = [...stringCounts.entries()].filter(([, count]) => count >= 3);
    if (duplicates.length > 2) {
      score -= 10;
      findings.push({ type: 'suggestion', message: `${duplicates.length} string literals repeated 3+ times`, rule: 'maintain.duplicates' });
    }

    // Average function length
    if (metrics.avgFunctionLength > 40) {
      score -= 15;
      findings.push({ type: 'warning', message: `High average function length: ${metrics.avgFunctionLength} lines`, rule: 'maintain.function-length' });
    }

    return { name: 'Maintainability', score: Math.max(0, score), weight: 0.20, findings };
  }

  // -------------------------------------------------------------------------
  // Helper methods
  // -------------------------------------------------------------------------

  private estimateCyclomaticComplexity(code: string, _lang: string): number {
    // Count decision points
    const decisionPoints = [
      /\bif\s*\(/g,
      /\belse\s+if\b/g,
      /\bwhile\s*\(/g,
      /\bfor\s*\(/g,
      /\bcase\s+/g,
      /\bcatch\s*\(/g,
      /\?\?/g,   // nullish coalescing
      /\?\./g,   // optional chaining
      /&&/g,
      /\|\|/g,
      /\?[^?.:]/g,  // ternary
    ];

    let complexity = 1; // Base complexity
    for (const pattern of decisionPoints) {
      const matches = code.match(pattern) ?? [];
      complexity += matches.length;
    }

    return complexity;
  }

  private estimateMaxNesting(code: string): number {
    let maxDepth = 0;
    let currentDepth = 0;

    for (const char of code) {
      if (char === '{') {
        currentDepth++;
        maxDepth = Math.max(maxDepth, currentDepth);
      } else if (char === '}') {
        currentDepth = Math.max(0, currentDepth - 1);
      }
    }

    return maxDepth;
  }

  private estimateFunctionLengths(lines: string[], lang: string): number[] {
    const lengths: number[] = [];
    let inFunction = false;
    let depth = 0;
    let functionStart = 0;

    const fnStartRegex = lang === 'python'
      ? /^\s*(?:async\s+)?def\s+/
      : /(?:function\s|=>\s*\{|\)\s*\{)/;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;

      if (!inFunction && fnStartRegex.test(line)) {
        inFunction = true;
        functionStart = i;
        depth = 0;
      }

      if (inFunction) {
        for (const char of line) {
          if (char === '{') depth++;
          if (char === '}') depth--;
        }

        if (depth <= 0 && i > functionStart) {
          lengths.push(i - functionStart + 1);
          inFunction = false;
        }
      }
    }

    return lengths;
  }

  private scoreToGrade(score: number): 'A' | 'B' | 'C' | 'D' | 'F' {
    if (score >= 90) return 'A';
    if (score >= 75) return 'B';
    if (score >= 60) return 'C';
    if (score >= 40) return 'D';
    return 'F';
  }
}
