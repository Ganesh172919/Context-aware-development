/**
 * Self-Evaluator — Automatic quality scoring for AI agent output
 * with configurable thresholds and iterative improvement loop.
 *
 * Scoring dimensions:
 *   1. Completeness — Does the output fully address the requirement?
 *   2. Correctness — Are there syntax errors, type mismatches, or logic bugs?
 *   3. Style — Does the code follow project conventions?
 *   4. Safety — Are there security vulnerabilities or unsafe patterns?
 *   5. Architecture — Does the output respect architectural invariants?
 *
 * @module agent/evaluation/selfEvaluator
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('self-evaluator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AgentOutput {
  /** Raw generated content (code, text, etc.) */
  content: string;
  /** File modifications (path → new content) */
  fileChanges?: Map<string, string>;
  /** Original requirement */
  requirement: string;
  /** Sub-task this output addresses */
  subTaskId?: string;
  /** Number of generation attempts so far */
  attempt: number;
  /** LLM model used */
  model?: string;
  /** Token count used for this generation */
  tokensUsed?: number;
}

export interface ScoreDimension {
  name: string;
  score: number;       // 0–100
  weight: number;      // 0–1
  feedback: string;
  details?: string[];
}

export interface EvaluationResult {
  /** Overall weighted score (0–100) */
  overallScore: number;
  /** Individual dimension scores */
  dimensions: ScoreDimension[];
  /** Whether the output passes quality threshold */
  passes: boolean;
  /** Specific issues found */
  issues: EvaluationIssue[];
  /** Suggested improvements */
  improvements: string[];
  /** Whether a retry is recommended */
  shouldRetry: boolean;
  /** Evaluation metadata */
  metadata: {
    evaluationTimeMs: number;
    attempt: number;
    threshold: number;
  };
}

export interface EvaluationIssue {
  severity: 'error' | 'warning' | 'info';
  category: string;
  message: string;
  location?: { file?: string; line?: number };
}

export interface SelfEvaluatorConfig {
  /** Minimum score to pass (0–100, default: 70) */
  passThreshold?: number;
  /** Maximum retry attempts (default: 3) */
  maxRetries?: number;
  /** Dimension weights override */
  weights?: Partial<Record<string, number>>;
  /** Enable strict mode (all dimensions must pass individually) */
  strictMode?: boolean;
  /** Minimum per-dimension score in strict mode (default: 50) */
  strictDimensionThreshold?: number;
}

// ---------------------------------------------------------------------------
// Evaluation Checks
// ---------------------------------------------------------------------------

interface CheckContext {
  output: AgentOutput;
  issues: EvaluationIssue[];
}

function checkCompleteness(ctx: CheckContext): ScoreDimension {
  const { output, issues } = ctx;
  let score = 100;
  const details: string[] = [];

  // Check if output is empty
  if (!output.content.trim()) {
    score = 0;
    issues.push({ severity: 'error', category: 'completeness', message: 'Output is empty' });
    details.push('No content generated');
  }

  // Check if requirement keywords appear in output
  const requirementTokens = output.requirement
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 3);

  const contentLower = output.content.toLowerCase();
  const matchedTokens = requirementTokens.filter((t) => contentLower.includes(t));
  const coverage = requirementTokens.length > 0 ? matchedTokens.length / requirementTokens.length : 0;

  if (coverage < 0.3) {
    score -= 40;
    details.push(`Low requirement coverage: ${Math.round(coverage * 100)}%`);
    issues.push({
      severity: 'warning',
      category: 'completeness',
      message: `Only ${Math.round(coverage * 100)}% of requirement keywords found in output`,
    });
  } else if (coverage < 0.6) {
    score -= 15;
    details.push(`Moderate requirement coverage: ${Math.round(coverage * 100)}%`);
  }

  // Check for TODO/FIXME markers
  const todoCount = (output.content.match(/TODO|FIXME|HACK|XXX/gi) ?? []).length;
  if (todoCount > 0) {
    score -= Math.min(20, todoCount * 5);
    details.push(`Found ${todoCount} TODO/FIXME markers`);
    issues.push({
      severity: 'warning',
      category: 'completeness',
      message: `${todoCount} incomplete markers (TODO/FIXME) found`,
    });
  }

  return {
    name: 'completeness',
    score: Math.max(0, score),
    weight: 0.25,
    feedback: score >= 70 ? 'Output appears complete' : 'Output may be incomplete',
    details,
  };
}

function checkCorrectness(ctx: CheckContext): ScoreDimension {
  const { output, issues } = ctx;
  let score = 100;
  const details: string[] = [];

  // Check for common syntax patterns that indicate errors
  const syntaxPatterns = [
    { pattern: /\}\s*\{/g, msg: 'Potential missing semicolon or comma between blocks' },
    { pattern: /\b(undefined|null)\s*\./g, msg: 'Potential null reference access' },
    { pattern: /==[^=]/g, msg: 'Loose equality comparison (use ===)' },
    { pattern: /console\.(log|error|warn)\(/g, msg: 'Debug console statement' },
  ];

  for (const { pattern, msg } of syntaxPatterns) {
    const matches = output.content.match(pattern);
    if (matches && matches.length > 0) {
      score -= 5;
      details.push(`${msg} (${matches.length} occurrence(s))`);
      issues.push({
        severity: 'warning',
        category: 'correctness',
        message: `${msg}: ${matches.length} instance(s)`,
      });
    }
  }

  // Check for unbalanced brackets
  const brackets = { '{': 0, '(': 0, '[': 0 };
  for (const ch of output.content) {
    if (ch === '{') brackets['{']++;
    else if (ch === '}') brackets['{']--;
    else if (ch === '(') brackets['(']++;
    else if (ch === ')') brackets['(']--;
    else if (ch === '[') brackets['[']++;
    else if (ch === ']') brackets['[']--;
  }

  for (const [bracket, count] of Object.entries(brackets)) {
    if (count !== 0) {
      score -= 20;
      details.push(`Unbalanced '${bracket}': off by ${Math.abs(count)}`);
      issues.push({
        severity: 'error',
        category: 'correctness',
        message: `Unbalanced bracket '${bracket}' (off by ${Math.abs(count)})`,
      });
    }
  }

  return {
    name: 'correctness',
    score: Math.max(0, score),
    weight: 0.30,
    feedback: score >= 80 ? 'No major correctness issues detected' : 'Potential correctness issues found',
    details,
  };
}

function checkStyle(ctx: CheckContext): ScoreDimension {
  const { output, issues } = ctx;
  let score = 100;
  const details: string[] = [];

  const lines = output.content.split('\n');

  // Check line length
  const longLines = lines.filter((l) => l.length > 120);
  if (longLines.length > 5) {
    score -= 10;
    details.push(`${longLines.length} lines exceed 120 characters`);
  }

  // Check for JSDoc/comments
  const hasComments = /\/\*\*|\/\//g.test(output.content);
  if (!hasComments && lines.length > 20) {
    score -= 15;
    details.push('No comments or documentation found');
    issues.push({
      severity: 'info',
      category: 'style',
      message: 'Consider adding documentation comments',
    });
  }

  // Check for consistent indentation
  const indents = lines
    .filter((l) => l.trim().length > 0)
    .map((l) => l.match(/^(\s*)/)?.[1]?.length ?? 0);

  const useTabs = indents.some((i) => output.content.includes('\t'));
  const useSpaces = indents.some((i) => i > 0 && !output.content.includes('\t'));
  if (useTabs && useSpaces) {
    score -= 10;
    details.push('Mixed tabs and spaces detected');
    issues.push({
      severity: 'warning',
      category: 'style',
      message: 'Inconsistent indentation: mixed tabs and spaces',
    });
  }

  return {
    name: 'style',
    score: Math.max(0, score),
    weight: 0.15,
    feedback: score >= 80 ? 'Code style is acceptable' : 'Style improvements suggested',
    details,
  };
}

function checkSafety(ctx: CheckContext): ScoreDimension {
  const { output, issues } = ctx;
  let score = 100;
  const details: string[] = [];

  // Check for dangerous patterns
  const dangerousPatterns = [
    { pattern: /eval\s*\(/g, msg: 'Use of eval()' },
    { pattern: /new\s+Function\s*\(/g, msg: 'Dynamic function creation' },
    { pattern: /innerHTML\s*=/g, msg: 'Direct innerHTML assignment (XSS risk)' },
    { pattern: /child_process/g, msg: 'Shell command execution' },
    { pattern: /fs\.\s*(unlink|rmdir|rm)\s*\(/g, msg: 'File deletion operation' },
    { pattern: /password\s*[=:]\s*['"][^'"]+['"]/gi, msg: 'Hardcoded password' },
    { pattern: /api[_-]?key\s*[=:]\s*['"][^'"]+['"]/gi, msg: 'Hardcoded API key' },
    { pattern: /secret\s*[=:]\s*['"][^'"]+['"]/gi, msg: 'Hardcoded secret' },
  ];

  for (const { pattern, msg } of dangerousPatterns) {
    const matches = output.content.match(pattern);
    if (matches) {
      score -= 20;
      details.push(`${msg} (${matches.length} instance(s))`);
      issues.push({
        severity: 'error',
        category: 'safety',
        message: `Security concern: ${msg}`,
      });
    }
  }

  return {
    name: 'safety',
    score: Math.max(0, score),
    weight: 0.20,
    feedback: score >= 90 ? 'No safety concerns detected' : 'Safety issues found — review carefully',
    details,
  };
}

function checkArchitecture(ctx: CheckContext): ScoreDimension {
  const { output, issues } = ctx;
  let score = 100;
  const details: string[] = [];

  // Check for circular import patterns (simplified)
  const importLines = output.content.match(/import\s+.*from\s+['"]([^'"]+)['"]/g) ?? [];
  if (importLines.length > 30) {
    score -= 10;
    details.push(`High import count (${importLines.length}) — may indicate tight coupling`);
    issues.push({
      severity: 'info',
      category: 'architecture',
      message: 'Consider breaking into smaller modules',
    });
  }

  // Check for god functions (very long functions)
  const functionBodies = output.content.match(/(?:function|=>)\s*[^{]*\{[^}]{2000,}\}/g);
  if (functionBodies) {
    score -= 15;
    details.push(`${functionBodies.length} function(s) exceed 50+ lines — consider decomposing`);
    issues.push({
      severity: 'warning',
      category: 'architecture',
      message: 'Large functions detected — consider decomposition',
    });
  }

  // Check for export count (too many exports → unfocused module)
  const exportCount = (output.content.match(/\bexport\s+(function|class|const|interface|type|enum)\b/g) ?? []).length;
  if (exportCount > 15) {
    score -= 10;
    details.push(`High export count (${exportCount}) — module may have too many responsibilities`);
  }

  return {
    name: 'architecture',
    score: Math.max(0, score),
    weight: 0.10,
    feedback: score >= 80 ? 'Architecture patterns look sound' : 'Architecture improvements recommended',
    details,
  };
}

// ---------------------------------------------------------------------------
// Self-Evaluator
// ---------------------------------------------------------------------------

export class SelfEvaluator {
  private config: Required<SelfEvaluatorConfig>;
  private evaluationHistory: EvaluationResult[] = [];

  constructor(config?: SelfEvaluatorConfig) {
    this.config = {
      passThreshold: 70,
      maxRetries: 3,
      weights: {},
      strictMode: false,
      strictDimensionThreshold: 50,
      ...config,
    };
  }

  /** Evaluate the quality of agent output. */
  async evaluate(output: AgentOutput): Promise<EvaluationResult> {
    const start = Date.now();
    const issues: EvaluationIssue[] = [];
    const ctx: CheckContext = { output, issues };

    // Run all checks
    const dimensions = [
      checkCompleteness(ctx),
      checkCorrectness(ctx),
      checkStyle(ctx),
      checkSafety(ctx),
      checkArchitecture(ctx),
    ];

    // Apply weight overrides
    for (const dim of dimensions) {
      if (this.config.weights[dim.name] !== undefined) {
        dim.weight = this.config.weights[dim.name]!;
      }
    }

    // Normalize weights
    const totalWeight = dimensions.reduce((sum, d) => sum + d.weight, 0);
    for (const dim of dimensions) {
      dim.weight = dim.weight / totalWeight;
    }

    // Calculate overall score
    const overallScore = Math.round(
      dimensions.reduce((sum, d) => sum + d.score * d.weight, 0),
    );

    // Determine pass/fail
    let passes = overallScore >= this.config.passThreshold;

    // Strict mode: each dimension must also pass individually
    if (this.config.strictMode && passes) {
      const failedStrict = dimensions.filter(
        (d) => d.score < this.config.strictDimensionThreshold,
      );
      if (failedStrict.length > 0) {
        passes = false;
        issues.push({
          severity: 'warning',
          category: 'strict_mode',
          message: `Strict mode failure: ${failedStrict.map((d) => d.name).join(', ')} below ${this.config.strictDimensionThreshold}`,
        });
      }
    }

    // Generate improvement suggestions
    const improvements = this.generateImprovements(dimensions, issues);

    const shouldRetry = !passes && output.attempt < this.config.maxRetries;

    const result: EvaluationResult = {
      overallScore,
      dimensions,
      passes,
      issues,
      improvements,
      shouldRetry,
      metadata: {
        evaluationTimeMs: Date.now() - start,
        attempt: output.attempt,
        threshold: this.config.passThreshold,
      },
    };

    this.evaluationHistory.push(result);

    log.info('Self-evaluation complete', {
      score: overallScore,
      passes,
      shouldRetry,
      attempt: output.attempt,
      issues: issues.length,
    });

    return result;
  }

  /** Check if a retry should be attempted. */
  shouldRetry(result: EvaluationResult): boolean {
    return result.shouldRetry;
  }

  /** Generate improved feedback for the LLM to use in re-generation. */
  async generateFeedbackPrompt(output: AgentOutput, result: EvaluationResult): Promise<string> {
    const issuesList = result.issues
      .filter((i) => i.severity !== 'info')
      .map((i) => `- [${i.severity.toUpperCase()}] ${i.message}`)
      .join('\n');

    const improvementsList = result.improvements
      .map((i) => `- ${i}`)
      .join('\n');

    return [
      `## Self-Evaluation Feedback (Attempt ${output.attempt + 1})`,
      '',
      `Overall Score: ${result.overallScore}/100 (threshold: ${result.metadata.threshold})`,
      '',
      '### Issues Found:',
      issuesList || '- None',
      '',
      '### Improvements Needed:',
      improvementsList || '- None',
      '',
      '### Dimension Scores:',
      ...result.dimensions.map(
        (d) => `- ${d.name}: ${d.score}/100 (weight: ${Math.round(d.weight * 100)}%)`,
      ),
      '',
      'Please address the above issues and regenerate the output.',
    ].join('\n');
  }

  /** Get evaluation history for analysis. */
  getHistory(): EvaluationResult[] {
    return [...this.evaluationHistory];
  }

  /** Get average score across all evaluations. */
  getAverageScore(): number {
    if (this.evaluationHistory.length === 0) return 0;
    const sum = this.evaluationHistory.reduce((s, r) => s + r.overallScore, 0);
    return Math.round(sum / this.evaluationHistory.length);
  }

  // ---- Private ------------------------------------------------------------

  private generateImprovements(dims: ScoreDimension[], issues: EvaluationIssue[]): string[] {
    const improvements: string[] = [];

    for (const dim of dims) {
      if (dim.score < 70) {
        switch (dim.name) {
          case 'completeness':
            improvements.push('Ensure all aspects of the requirement are addressed');
            improvements.push('Remove TODO/FIXME markers by implementing the missing logic');
            break;
          case 'correctness':
            improvements.push('Fix syntax errors and unbalanced brackets');
            improvements.push('Use strict equality (===) instead of loose equality (==)');
            break;
          case 'style':
            improvements.push('Add JSDoc comments to exported functions and classes');
            improvements.push('Keep lines under 120 characters');
            break;
          case 'safety':
            improvements.push('Remove hardcoded credentials and use environment variables');
            improvements.push('Avoid eval() and dynamic function creation');
            break;
          case 'architecture':
            improvements.push('Break large functions into smaller, focused units');
            improvements.push('Reduce the number of exports per module');
            break;
        }
      }
    }

    // Add issue-specific improvements
    const errorIssues = issues.filter((i) => i.severity === 'error');
    for (const issue of errorIssues.slice(0, 3)) {
      improvements.push(`Fix: ${issue.message}`);
    }

    return [...new Set(improvements)]; // deduplicate
  }
}
