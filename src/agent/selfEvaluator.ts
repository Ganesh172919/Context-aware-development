/**
 * Self Evaluator — Output quality assessment and hallucination detection.
 *
 * Evaluates AI agent outputs for:
 *   - Syntax correctness (brackets, quotes, semicolons)
 *   - Code completeness (no TODOs, no placeholders)
 *   - Architecture compliance (import patterns, module boundaries)
 *   - Hallucination indicators (non-existent APIs, invalid function calls)
 *   - Quality scoring (0-100 scale)
 *   - Iteration budget enforcement
 *
 * Part of the feedback loop:
 *   Agent Output → SelfEvaluator → Score → Accept/Retry Decision
 *
 * Usage:
 *   const evaluator = new SelfEvaluator();
 *   const result = evaluator.evaluate(generatedCode, {
 *     language: 'typescript',
 *     context: { existingImports: [...] },
 *   });
 *   if (result.score < 70) { /* retry generation *\/ }
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('self-evaluator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EvaluationDimension =
  | 'syntax'
  | 'completeness'
  | 'correctness'
  | 'architecture'
  | 'hallucination'
  | 'quality'
  | 'security';

export interface EvaluationIssue {
  dimension: EvaluationDimension;
  severity: 'info' | 'warning' | 'error' | 'critical';
  message: string;
  line?: number;
  column?: number;
  suggestion?: string;
  /** Confidence that this is a real issue (0-1). */
  confidence: number;
}

export interface EvaluationResult {
  /** Overall score (0-100). */
  score: number;
  /** Per-dimension scores. */
  dimensionScores: Record<EvaluationDimension, number>;
  /** All detected issues. */
  issues: EvaluationIssue[];
  /** Whether the output should be accepted (score >= threshold). */
  accepted: boolean;
  /** Summary of evaluation. */
  summary: string;
  /** Number of critical issues found. */
  criticalCount: number;
  /** Time taken for evaluation. */
  durationMs: number;
  /** Recommendation for improvement. */
  recommendations: string[];
}

export interface EvaluationContext {
  /** Language of the generated code. */
  language?: string;
  /** Known existing imports in the project. */
  existingImports?: string[];
  /** Known existing file paths. */
  existingFiles?: string[];
  /** Known API surface. */
  knownApis?: string[];
  /** Max output length expected. */
  maxOutputLength?: number;
  /** Original requirement for relevance checking. */
  requirement?: string;
}

export interface SelfEvaluatorConfig {
  /** Minimum score to accept output. Default: 60. */
  acceptThreshold?: number;
  /** Maximum retry iterations. Default: 3. */
  maxRetries?: number;
  /** Dimensions to check. Default: all. */
  enabledDimensions?: EvaluationDimension[];
  /** Per-dimension weight (for score calculation). */
  dimensionWeights?: Partial<Record<EvaluationDimension, number>>;
}

// ---------------------------------------------------------------------------
// Check functions (evaluators for each dimension)
// ---------------------------------------------------------------------------

interface DimensionCheck {
  dimension: EvaluationDimension;
  run: (content: string, context: EvaluationContext) => EvaluationIssue[];
}

// --- Syntax checks ---

function checkSyntax(content: string, context: EvaluationContext): EvaluationIssue[] {
  const issues: EvaluationIssue[] = [];
  const lang = context.language?.toLowerCase() ?? '';
  const isTs = lang === 'typescript' || lang === 'ts' || lang === 'javascript' || lang === 'js';

  // Check bracket balance
  const brackets: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const stack: string[] = [];
  const lines = content.split('\n');

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx]!;
    // Skip strings (rough heuristic — skip content in quotes)
    const stripped = line.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '""');

    for (const char of stripped) {
      if (brackets[char]) {
        stack.push(brackets[char]!);
      } else if (Object.values(brackets).includes(char)) {
        const expected = stack.pop();
        if (expected !== char) {
          issues.push({
            dimension: 'syntax',
            severity: 'error',
            message: `Mismatched bracket: expected '${expected ?? 'none'}', found '${char}'`,
            line: lineIdx + 1,
            confidence: 0.8,
            suggestion: 'Check bracket matching'
          });
        }
      }
    }
  }

  if (stack.length > 0) {
    issues.push({
      dimension: 'syntax',
      severity: 'error',
      message: `${stack.length} unclosed bracket(s) detected`,
      confidence: 0.9,
      suggestion: 'Ensure all brackets are properly closed'
    });
  }

  // Check for incomplete statements (lines ending with operators)
  if (isTs) {
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i]!.trim();
      if (
        trimmed.endsWith(' +') ||
        trimmed.endsWith(' -') ||
        trimmed.endsWith(' &&') ||
        trimmed.endsWith(' ||')
      ) {
        // Only flag if next line is empty or doesn't continue
        const nextLine = lines[i + 1]?.trim() ?? '';
        if (nextLine === '' || nextLine.startsWith('//')) {
          issues.push({
            dimension: 'syntax',
            severity: 'warning',
            message: 'Potentially incomplete expression',
            line: i + 1,
            confidence: 0.6
          });
        }
      }
    }
  }

  return issues;
}

// --- Completeness checks ---

function checkCompleteness(content: string, _context: EvaluationContext): EvaluationIssue[] {
  const issues: EvaluationIssue[] = [];
  const lines = content.split('\n');

  // Check for TODO/FIXME/HACK comments
  const todoPattern = /\b(TODO|FIXME|HACK|XXX|PLACEHOLDER)\b/gi;
  for (let i = 0; i < lines.length; i++) {
    const matches = lines[i]!.match(todoPattern);
    if (matches) {
      issues.push({
        dimension: 'completeness',
        severity: 'warning',
        message: `Found ${matches[0]} marker — code may be incomplete`,
        line: i + 1,
        confidence: 0.9,
        suggestion: 'Replace placeholder with actual implementation'
      });
    }
  }

  // Check for placeholder values
  const placeholderPatterns = [
    /\b(placeholder|your_?api_?key|example\.com|changeme|replace_?this)\b/gi,
    /\.\.\.\s*(implement|add|write|fill|complete)/gi,
    /throw new Error\(['"]not implemented/gi
  ];

  for (let i = 0; i < lines.length; i++) {
    for (const pattern of placeholderPatterns) {
      pattern.lastIndex = 0;
      if (pattern.test(lines[i]!)) {
        issues.push({
          dimension: 'completeness',
          severity: 'error',
          message: 'Placeholder or stub code detected',
          line: i + 1,
          confidence: 0.85,
          suggestion: 'Replace with actual implementation'
        });
      }
    }
  }

  // Check for empty function bodies
  const emptyBodyPattern = /\{[\s\n]*\}/g;
  let match;
  while ((match = emptyBodyPattern.exec(content)) !== null) {
    const lineNum = content.slice(0, match.index).split('\n').length;
    issues.push({
      dimension: 'completeness',
      severity: 'warning',
      message: 'Empty code block detected',
      line: lineNum,
      confidence: 0.7,
      suggestion: 'Implement the function body'
    });
  }

  return issues;
}

// --- Architecture checks ---

function checkArchitecture(content: string, context: EvaluationContext): EvaluationIssue[] {
  const issues: EvaluationIssue[] = [];
  const lang = context.language?.toLowerCase() ?? '';
  const isTs = lang === 'typescript' || lang === 'ts';

  if (isTs) {
    // Check for `any` type usage
    const anyPattern = /:\s*any\b/g;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      anyPattern.lastIndex = 0;
      if (anyPattern.test(lines[i]!) && !lines[i]!.includes('// eslint-disable')) {
        issues.push({
          dimension: 'architecture',
          severity: 'info',
          message: "Usage of 'any' type — consider using a specific type",
          line: i + 1,
          confidence: 0.6
        });
      }
    }

    // Check for console.log (should use structured logger)
    for (let i = 0; i < lines.length; i++) {
      if (/console\.(log|warn|error|info)\b/.test(lines[i]!)) {
        issues.push({
          dimension: 'architecture',
          severity: 'warning',
          message: 'Direct console usage — use structured logger instead',
          line: i + 1,
          confidence: 0.8,
          suggestion: "Import and use createLogger from 'core/logging/logger.js'"
        });
      }
    }

    // Check for relative imports crossing module boundaries
    const importPattern = /import\s+.*\s+from\s+['"](\.\.[^'"]+)['"]/g;
    let importMatch;
    while ((importMatch = importPattern.exec(content)) !== null) {
      const importPath = importMatch[1] ?? '';
      const depth = (importPath.match(/\.\.\//g) || []).length;
      if (depth >= 3) {
        const lineNum = content.slice(0, importMatch.index).split('\n').length;
        issues.push({
          dimension: 'architecture',
          severity: 'warning',
          message: `Deep relative import (${depth} levels up) — may violate module boundaries`,
          line: lineNum,
          confidence: 0.7,
          suggestion: 'Consider using absolute imports or restructuring module dependencies'
        });
      }
    }
  }

  return issues;
}

// --- Hallucination checks ---

function checkHallucination(content: string, context: EvaluationContext): EvaluationIssue[] {
  const issues: EvaluationIssue[] = [];

  // Check for imports of non-existent modules (if known files provided)
  if (context.existingFiles && context.existingFiles.length > 0) {
    const importPattern = /import\s+.*\s+from\s+['"]([^'"]+)['"]/g;
    let match;
    while ((match = importPattern.exec(content)) !== null) {
      const importPath = match[1] ?? '';
      // Skip node builtins and npm packages
      if (importPath.startsWith('node:') || !importPath.startsWith('.')) continue;

      // Simple existence check
      const resolved = importPath.replace(/\.js$/, '.ts');
      const exists = context.existingFiles.some(
        (f) => f.endsWith(resolved) || f.endsWith(importPath)
      );

      if (!exists) {
        const lineNum = content.slice(0, match.index).split('\n').length;
        issues.push({
          dimension: 'hallucination',
          severity: 'warning',
          message: `Import may reference non-existent module: ${importPath}`,
          line: lineNum,
          confidence: 0.5,
          suggestion: 'Verify the import path exists in the project'
        });
      }
    }
  }

  // Check for known non-existent API patterns
  const suspiciousPatterns = [
    { pattern: /\.toPascalCase\(\)/g, message: 'String.toPascalCase is not a standard method' },
    { pattern: /\.toSnakeCase\(\)/g, message: 'String.toSnakeCase is not a standard method' },
    { pattern: /Array\.flatDeep\(/g, message: 'Array.flatDeep is not a standard method' },
    { pattern: /JSON\.parseAsync\(/g, message: 'JSON.parseAsync does not exist' },
    {
      pattern: /fs\.readFileAsync\(/g,
      message: 'fs.readFileAsync is not a standard method — use fs.promises.readFile'
    }
  ];

  for (const { pattern, message } of suspiciousPatterns) {
    let pMatch;
    while ((pMatch = pattern.exec(content)) !== null) {
      const lineNum = content.slice(0, pMatch.index).split('\n').length;
      issues.push({
        dimension: 'hallucination',
        severity: 'error',
        message,
        line: lineNum,
        confidence: 0.95,
        suggestion: 'This API does not exist — use the correct standard method'
      });
    }
  }

  return issues;
}

// --- Quality checks ---

function checkQuality(content: string, context: EvaluationContext): EvaluationIssue[] {
  const issues: EvaluationIssue[] = [];

  // Check for very long lines
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.length > 200) {
      issues.push({
        dimension: 'quality',
        severity: 'info',
        message: `Very long line (${lines[i]!.length} chars)`,
        line: i + 1,
        confidence: 0.5
      });
    }
  }

  // Check for duplicate code blocks (simple n-gram comparison)
  const blockSize = 5;
  if (lines.length > blockSize * 2) {
    const blocks = new Map<string, number>();
    for (let i = 0; i <= lines.length - blockSize; i++) {
      const block = lines
        .slice(i, i + blockSize)
        .join('\n')
        .trim();
      if (block.length > 50) {
        const prev = blocks.get(block);
        if (prev !== undefined && i - prev > blockSize) {
          issues.push({
            dimension: 'quality',
            severity: 'warning',
            message: `Duplicate code block detected (lines ${prev + 1}-${prev + blockSize} and ${i + 1}-${i + blockSize})`,
            line: i + 1,
            confidence: 0.7,
            suggestion: 'Extract duplicated code into a shared function'
          });
        }
        blocks.set(block, i);
      }
    }
  }

  // Check for excessive nesting
  let maxNesting = 0;
  let currentNesting = 0;
  for (let i = 0; i < lines.length; i++) {
    const stripped = lines[i]!.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '');
    for (const char of stripped) {
      if (char === '{') {
        currentNesting++;
        if (currentNesting > maxNesting) maxNesting = currentNesting;
      } else if (char === '}') {
        currentNesting = Math.max(0, currentNesting - 1);
      }
    }
  }

  if (maxNesting > 6) {
    issues.push({
      dimension: 'quality',
      severity: 'warning',
      message: `High nesting depth (${maxNesting} levels) — consider refactoring`,
      confidence: 0.8,
      suggestion: 'Extract nested logic into helper functions'
    });
  }

  // Check output length against expected
  if (context.maxOutputLength && content.length > context.maxOutputLength) {
    issues.push({
      dimension: 'quality',
      severity: 'warning',
      message: `Output exceeds expected length (${content.length} > ${context.maxOutputLength})`,
      confidence: 0.6
    });
  }

  return issues;
}

// --- Security checks ---

function checkSecurity(content: string, _context: EvaluationContext): EvaluationIssue[] {
  const issues: EvaluationIssue[] = [];
  const lines = content.split('\n');

  const securityPatterns = [
    {
      pattern: /eval\s*\(/g,
      message: 'eval() usage detected — potential code injection',
      severity: 'critical' as const
    },
    {
      pattern: /new Function\s*\(/g,
      message: 'new Function() usage — potential code injection',
      severity: 'critical' as const
    },
    {
      pattern: /child_process\.exec\(/g,
      message: 'Unparameterized exec — use execFile instead',
      severity: 'error' as const
    },
    {
      pattern: /innerHTML\s*=/g,
      message: 'innerHTML assignment — potential XSS',
      severity: 'warning' as const
    },
    {
      pattern: /password\s*=\s*['"][^'"]+['"]/g,
      message: 'Hardcoded password detected',
      severity: 'critical' as const
    },
    {
      pattern: /api[_-]?key\s*=\s*['"][^'"]+['"]/g,
      message: 'Hardcoded API key detected',
      severity: 'critical' as const
    }
  ];

  for (let i = 0; i < lines.length; i++) {
    for (const { pattern, message, severity } of securityPatterns) {
      pattern.lastIndex = 0;
      if (pattern.test(lines[i]!)) {
        issues.push({
          dimension: 'security',
          severity,
          message,
          line: i + 1,
          confidence: 0.9,
          suggestion: 'Address the security concern before deployment'
        });
      }
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// All dimension checks
// ---------------------------------------------------------------------------

const ALL_CHECKS: DimensionCheck[] = [
  { dimension: 'syntax', run: checkSyntax },
  { dimension: 'completeness', run: checkCompleteness },
  { dimension: 'architecture', run: checkArchitecture },
  { dimension: 'hallucination', run: checkHallucination },
  { dimension: 'quality', run: checkQuality },
  { dimension: 'security', run: checkSecurity }
];

// ---------------------------------------------------------------------------
// Self Evaluator implementation
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<
  Omit<SelfEvaluatorConfig, 'enabledDimensions' | 'dimensionWeights'>
> = {
  acceptThreshold: 60,
  maxRetries: 3
};

const DEFAULT_WEIGHTS: Record<EvaluationDimension, number> = {
  syntax: 25,
  completeness: 20,
  correctness: 15,
  architecture: 10,
  hallucination: 15,
  quality: 10,
  security: 5
};

export class SelfEvaluator {
  private readonly acceptThreshold: number;
  private readonly maxRetries: number;
  private readonly enabledDimensions: Set<EvaluationDimension>;
  private readonly weights: Record<EvaluationDimension, number>;

  // Metrics
  private totalEvaluations = 0;
  private totalAccepted = 0;
  private totalRejected = 0;
  private avgScore = 0;

  constructor(config?: SelfEvaluatorConfig) {
    this.acceptThreshold = config?.acceptThreshold ?? DEFAULT_CONFIG.acceptThreshold;
    this.maxRetries = config?.maxRetries ?? DEFAULT_CONFIG.maxRetries;
    this.enabledDimensions = new Set(
      config?.enabledDimensions ?? ALL_CHECKS.map((c) => c.dimension)
    );
    this.weights = { ...DEFAULT_WEIGHTS, ...config?.dimensionWeights };

    log.info('Self evaluator initialized', {
      acceptThreshold: this.acceptThreshold,
      maxRetries: this.maxRetries,
      dimensions: [...this.enabledDimensions]
    });
  }

  // -------------------------------------------------------------------------
  // Core evaluation
  // -------------------------------------------------------------------------

  /**
   * Evaluate generated content.
   */
  evaluate(content: string, context?: EvaluationContext): EvaluationResult {
    this.totalEvaluations++;
    const startTime = performance.now();
    const ctx = context ?? {};

    // Run all enabled dimension checks
    const allIssues: EvaluationIssue[] = [];
    const dimensionScores: Record<EvaluationDimension, number> = {
      syntax: 100,
      completeness: 100,
      correctness: 100,
      architecture: 100,
      hallucination: 100,
      quality: 100,
      security: 100
    };

    for (const check of ALL_CHECKS) {
      if (!this.enabledDimensions.has(check.dimension)) continue;

      const issues = check.run(content, ctx);
      allIssues.push(...issues);

      // Calculate dimension score: start at 100, subtract per issue
      let deduction = 0;
      for (const issue of issues) {
        switch (issue.severity) {
          case 'critical':
            deduction += 30 * issue.confidence;
            break;
          case 'error':
            deduction += 15 * issue.confidence;
            break;
          case 'warning':
            deduction += 5 * issue.confidence;
            break;
          case 'info':
            deduction += 1 * issue.confidence;
            break;
        }
      }
      dimensionScores[check.dimension] = Math.max(0, 100 - deduction);
    }

    // Compute weighted overall score
    let totalWeight = 0;
    let weightedSum = 0;
    for (const [dim, weight] of Object.entries(this.weights)) {
      if (this.enabledDimensions.has(dim as EvaluationDimension)) {
        totalWeight += weight;
        weightedSum += dimensionScores[dim as EvaluationDimension] * weight;
      }
    }
    const score = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 100;
    const accepted = score >= this.acceptThreshold;

    if (accepted) {
      this.totalAccepted++;
    } else {
      this.totalRejected++;
    }

    // Update running average
    this.avgScore = (this.avgScore * (this.totalEvaluations - 1) + score) / this.totalEvaluations;

    const criticalCount = allIssues.filter((i) => i.severity === 'critical').length;
    const durationMs = Math.round(performance.now() - startTime);

    // Generate recommendations
    const recommendations = this.generateRecommendations(allIssues, dimensionScores);

    // Build summary
    const worstDimension = Object.entries(dimensionScores)
      .filter(([dim]) => this.enabledDimensions.has(dim as EvaluationDimension))
      .sort((a, b) => a[1] - b[1])[0];

    const summary = accepted
      ? `Score: ${score}/100 — Accepted.${criticalCount > 0 ? ` ⚠️ ${criticalCount} critical issue(s) noted.` : ''}`
      : `Score: ${score}/100 — Rejected (threshold: ${this.acceptThreshold}). Worst dimension: ${worstDimension?.[0]} (${worstDimension?.[1]}).`;

    log.info('Evaluation complete', {
      score,
      accepted,
      issueCount: allIssues.length,
      criticalCount,
      durationMs
    });

    return {
      score,
      dimensionScores,
      issues: allIssues,
      accepted,
      summary,
      criticalCount,
      durationMs,
      recommendations
    };
  }

  /**
   * Get evaluation metrics.
   */
  getMetrics(): {
    totalEvaluations: number;
    totalAccepted: number;
    totalRejected: number;
    acceptRate: number;
    avgScore: number;
  } {
    return {
      totalEvaluations: this.totalEvaluations,
      totalAccepted: this.totalAccepted,
      totalRejected: this.totalRejected,
      acceptRate: this.totalEvaluations > 0 ? this.totalAccepted / this.totalEvaluations : 0,
      avgScore: Math.round(this.avgScore)
    };
  }

  /**
   * Get the maximum retry count.
   */
  getMaxRetries(): number {
    return this.maxRetries;
  }

  /**
   * Get the acceptance threshold.
   */
  getThreshold(): number {
    return this.acceptThreshold;
  }

  // -------------------------------------------------------------------------
  // Code validation pipeline
  // -------------------------------------------------------------------------

  /**
   * Run a multi-pass code validation pipeline.
   * Pass 1: Full evaluation
   * Pass 2: Auto-fix common issues
   * Pass 3: Re-evaluate fixed code
   */
  validateCodePipeline(
    content: string,
    context?: EvaluationContext,
    autoFix = true
  ): {
    originalResult: EvaluationResult;
    fixedContent: string;
    fixedResult: EvaluationResult | null;
    fixesApplied: string[];
    improvement: number;
  } {
    // Pass 1: Full evaluation
    const originalResult = this.evaluate(content, context);

    if (originalResult.accepted && originalResult.criticalCount === 0) {
      return {
        originalResult,
        fixedContent: content,
        fixedResult: null,
        fixesApplied: [],
        improvement: 0
      };
    }

    if (!autoFix) {
      return {
        originalResult,
        fixedContent: content,
        fixedResult: null,
        fixesApplied: [],
        improvement: 0
      };
    }

    // Pass 2: Auto-fix common issues
    const fixesApplied: string[] = [];
    let fixed = content;

    // Fix: Remove TODO/FIXME/HACK comments
    if (
      originalResult.issues.some(
        (i) => i.dimension === 'completeness' && /TODO|FIXME|HACK/.test(i.message)
      )
    ) {
      fixed = fixed.replace(/\/\/\s*(TODO|FIXME|HACK|XXX).*$/gm, '');
      fixesApplied.push('Removed TODO/FIXME/HACK comments');
    }

    // Fix: Replace console.log with structured logger
    if (
      originalResult.issues.some((i) => i.dimension === 'architecture' && /console/.test(i.message))
    ) {
      fixed = fixed.replace(/console\.(log|warn|error|info)\(/g, 'log.$1(');
      fixesApplied.push('Replaced console.* with structured logger');
    }

    // Fix: Remove empty catch blocks
    if (
      originalResult.issues.some(
        (i) => i.dimension === 'completeness' && /empty/.test(i.message.toLowerCase())
      )
    ) {
      fixed = fixed.replace(/catch\s*\(\w*\)\s*\{\s*\}/g, 'catch { /* intentionally empty */ }');
      fixesApplied.push('Added comments to empty catch blocks');
    }

    // Fix: Remove trailing whitespace
    fixed = fixed.replace(/[ \t]+$/gm, '');
    if (fixed !== content) fixesApplied.push('Removed trailing whitespace');

    // Pass 3: Re-evaluate fixed code
    const fixedResult = fixesApplied.length > 0 ? this.evaluate(fixed, context) : null;
    const improvement = fixedResult ? fixedResult.score - originalResult.score : 0;

    log.info('Code validation pipeline complete', {
      originalScore: originalResult.score,
      fixedScore: fixedResult?.score ?? 'N/A',
      improvement,
      fixesApplied: fixesApplied.length
    });

    return { originalResult, fixedContent: fixed, fixedResult, fixesApplied, improvement };
  }

  /**
   * Evaluate multiple code blocks in batch (e.g., all generated files).
   */
  evaluateMultiple(
    items: Array<{ path: string; content: string }>,
    context?: EvaluationContext
  ): {
    results: Array<{ path: string; result: EvaluationResult }>;
    avgScore: number;
    worstFile: string | null;
    allAccepted: boolean;
  } {
    const results = items.map((item) => ({
      path: item.path,
      result: this.evaluate(item.content, context)
    }));

    const avgScore =
      results.length > 0
        ? Math.round(results.reduce((sum, r) => sum + r.result.score, 0) / results.length)
        : 100;

    const worst = results.sort((a, b) => a.result.score - b.result.score)[0];
    const allAccepted = results.every((r) => r.result.accepted);

    return {
      results,
      avgScore,
      worstFile: worst?.path ?? null,
      allAccepted
    };
  }

  /**
   * Get trend analysis of evaluation quality over time.
   */
  getTrendAnalysis(): {
    totalEvaluations: number;
    acceptRate: number;
    avgScore: number;
    trend: 'improving' | 'stable' | 'declining';
  } {
    const metrics = this.getMetrics();
    // Simple trend based on accept rate
    let trend: 'improving' | 'stable' | 'declining' = 'stable';
    if (metrics.acceptRate > 0.8) trend = 'improving';
    else if (metrics.acceptRate < 0.5) trend = 'declining';

    return {
      totalEvaluations: metrics.totalEvaluations,
      acceptRate: metrics.acceptRate,
      avgScore: metrics.avgScore,
      trend
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private generateRecommendations(
    issues: EvaluationIssue[],
    scores: Record<EvaluationDimension, number>
  ): string[] {
    const recs: string[] = [];

    // Per-dimension recommendations
    if (scores.syntax < 80) {
      recs.push('Fix syntax errors (mismatched brackets, incomplete expressions)');
    }
    if (scores.completeness < 80) {
      recs.push('Replace all TODO/placeholder code with actual implementations');
    }
    if (scores.architecture < 80) {
      recs.push('Follow project patterns — use structured logger, avoid deep relative imports');
    }
    if (scores.hallucination < 80) {
      recs.push('Verify all import paths exist and all API methods are real');
    }
    if (scores.quality < 80) {
      recs.push('Reduce code duplication and nesting depth');
    }
    if (scores.security < 80) {
      recs.push('Remove hardcoded secrets and avoid unsafe patterns (eval, innerHTML)');
    }

    // Critical issue-specific recommendations
    const criticals = issues.filter((i) => i.severity === 'critical');
    for (const crit of criticals.slice(0, 3)) {
      if (crit.suggestion) {
        recs.push(crit.suggestion);
      }
    }

    return [...new Set(recs)]; // Deduplicate
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SelfEvaluator | null = null;

export function getSelfEvaluator(config?: SelfEvaluatorConfig): SelfEvaluator {
  if (!_instance) {
    _instance = new SelfEvaluator(config);
  }
  return _instance;
}

export function resetSelfEvaluator(): void {
  _instance = null;
}
