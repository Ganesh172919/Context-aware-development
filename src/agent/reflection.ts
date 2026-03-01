/**
 * Agent Reflection Engine — Post-execution self-evaluation with quality
 * gates, pattern learning, and automatic retry with refined prompts.
 *
 * Features:
 *   - Multi-dimensional quality assessment (correctness, style, performance)
 *   - Configurable quality thresholds per dimension
 *   - Reflection report generation
 *   - Refined prompt generation for retries
 *   - Success/failure pattern tracking
 *   - Improvement suggestions
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('agent-reflection');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ReflectionDimension {
  name: string;
  score: number; // 0.0 to 1.0
  weight: number; // relative importance
  feedback: string;
  suggestions: string[];
}

export interface ReflectionResult {
  passed: boolean;
  overallScore: number;
  dimensions: ReflectionDimension[];
  summary: string;
  refinedPrompt: string | null; // null if passed, new prompt if failed
  shouldRetry: boolean;
  attempt: number;
  maxAttempts: number;
  patternsDetected: string[];
  timestamp: string;
}

export interface ReflectionConfig {
  /** Minimum overall score to pass. Default: 0.7. */
  overallThreshold?: number;
  /** Per-dimension minimum scores. */
  dimensionThresholds?: Record<string, number>;
  /** Max attempts before giving up. Default: 3. */
  maxAttempts?: number;
  /** Dimensions to evaluate. Default: all standard dimensions. */
  dimensions?: string[];
}

export interface CodeAnalysisInput {
  /** Original requirement. */
  requirement: string;
  /** Generated code (or diff). */
  generatedCode: string;
  /** Validation results (test output, lint, etc.). */
  validationOutput: string;
  /** Files modified. */
  filesModified: string[];
  /** Previous reflection results (for learning). */
  previousReflections?: ReflectionResult[];
  /** Attempt number. */
  attempt: number;
}

/** Known anti-patterns to detect. */
interface AntiPattern {
  name: string;
  pattern: RegExp;
  severity: 'low' | 'medium' | 'high';
  suggestion: string;
}

// ---------------------------------------------------------------------------
// Anti-pattern library
// ---------------------------------------------------------------------------

const ANTI_PATTERNS: AntiPattern[] = [
  {
    name: 'console-log',
    pattern: /console\.(log|warn|error)\(/g,
    severity: 'low',
    suggestion: 'Replace console.* with structured logger calls',
  },
  {
    name: 'any-type',
    pattern: /:\s*any\b/g,
    severity: 'medium',
    suggestion: 'Replace `any` with proper types for type safety',
  },
  {
    name: 'hardcoded-secret',
    pattern: /(password|secret|api_key|token)\s*[:=]\s*['"][^'"]+['"]/gi,
    severity: 'high',
    suggestion: 'Move secrets to environment variables or secrets manager',
  },
  {
    name: 'sync-file-op',
    pattern: /\b(readFileSync|writeFileSync|appendFileSync)\b/g,
    severity: 'medium',
    suggestion: 'Use async file operations to avoid blocking the event loop',
  },
  {
    name: 'empty-catch',
    pattern: /catch\s*\([^)]*\)\s*\{\s*\}/g,
    severity: 'medium',
    suggestion: 'Handle or log errors instead of silently swallowing them',
  },
  {
    name: 'todo-fixme',
    pattern: /\b(TODO|FIXME|HACK|XXX)\b/g,
    severity: 'low',
    suggestion: 'Resolve TODO/FIXME items before committing',
  },
  {
    name: 'magic-number',
    pattern: /(?<!\w)(1000|3600|86400|60000|30000)\b/g,
    severity: 'low',
    suggestion: 'Extract magic numbers into named constants',
  },
  {
    name: 'nested-callbacks',
    pattern: /\)\s*=>\s*\{[^}]*\)\s*=>\s*\{[^}]*\)\s*=>\s*\{/g,
    severity: 'medium',
    suggestion: 'Flatten deeply nested callbacks using async/await',
  },
];

// ---------------------------------------------------------------------------
// Reflection Engine
// ---------------------------------------------------------------------------

export class ReflectionEngine {
  private config: Required<ReflectionConfig>;
  private history: ReflectionResult[] = [];

  constructor(config?: ReflectionConfig) {
    this.config = {
      overallThreshold: config?.overallThreshold ?? 0.7,
      dimensionThresholds: config?.dimensionThresholds ?? {},
      maxAttempts: config?.maxAttempts ?? 3,
      dimensions: config?.dimensions ?? [
        'correctness',
        'code_quality',
        'architecture',
        'performance',
        'security',
      ],
    };
  }

  /**
   * Perform a reflection analysis on generated code.
   */
  analyze(input: CodeAnalysisInput): ReflectionResult {
    const dimensions: ReflectionDimension[] = [];

    // Evaluate each dimension
    for (const dimName of this.config.dimensions) {
      const evaluation = this.evaluateDimension(dimName, input);
      dimensions.push(evaluation);
    }

    // Calculate weighted overall score
    const totalWeight = dimensions.reduce((sum, d) => sum + d.weight, 0);
    const overallScore =
      totalWeight > 0
        ? dimensions.reduce((sum, d) => sum + d.score * d.weight, 0) / totalWeight
        : 0;

    // Detect anti-patterns
    const patternsDetected = this.detectAntiPatterns(input.generatedCode);

    // Apply anti-pattern penalty
    const patternPenalty =
      patternsDetected.filter((p) => p.includes('high')).length * 0.1 +
      patternsDetected.filter((p) => p.includes('medium')).length * 0.05;
    const adjustedScore = Math.max(0, overallScore - patternPenalty);

    // Check thresholds
    const passed =
      adjustedScore >= this.config.overallThreshold &&
      dimensions.every((d) => {
        const threshold = this.config.dimensionThresholds[d.name];
        return threshold === undefined || d.score >= threshold;
      });

    const shouldRetry = !passed && input.attempt < this.config.maxAttempts;

    // Generate refined prompt if retry is needed
    const refinedPrompt = shouldRetry
      ? this.generateRefinedPrompt(input, dimensions, patternsDetected)
      : null;

    // Build summary
    const summary = this.buildSummary(adjustedScore, dimensions, patternsDetected, passed);

    const result: ReflectionResult = {
      passed,
      overallScore: adjustedScore,
      dimensions,
      summary,
      refinedPrompt,
      shouldRetry,
      attempt: input.attempt,
      maxAttempts: this.config.maxAttempts,
      patternsDetected,
      timestamp: new Date().toISOString(),
    };

    this.history.push(result);
    log.info('Reflection analysis complete', {
      passed,
      score: adjustedScore.toFixed(2),
      attempt: input.attempt,
      shouldRetry,
    });

    return result;
  }

  /**
   * Get reflection history for learning.
   */
  getHistory(): ReflectionResult[] {
    return [...this.history];
  }

  /**
   * Get success rate from historical data.
   */
  getSuccessRate(): number {
    if (this.history.length === 0) return 0;
    const passed = this.history.filter((r) => r.passed).length;
    return passed / this.history.length;
  }

  /**
   * Get commonly detected patterns for reporting.
   */
  getCommonPatterns(): { pattern: string; frequency: number }[] {
    const counts = new Map<string, number>();
    for (const result of this.history) {
      for (const p of result.patternsDetected) {
        counts.set(p, (counts.get(p) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([pattern, frequency]) => ({ pattern, frequency }))
      .sort((a, b) => b.frequency - a.frequency);
  }

  // -------------------------------------------------------------------------
  // Dimension evaluators
  // -------------------------------------------------------------------------

  private evaluateDimension(
    dimension: string,
    input: CodeAnalysisInput,
  ): ReflectionDimension {
    switch (dimension) {
      case 'correctness':
        return this.evaluateCorrectness(input);
      case 'code_quality':
        return this.evaluateCodeQuality(input);
      case 'architecture':
        return this.evaluateArchitecture(input);
      case 'performance':
        return this.evaluatePerformance(input);
      case 'security':
        return this.evaluateSecurity(input);
      default:
        return {
          name: dimension,
          score: 0.5,
          weight: 1,
          feedback: `Unknown dimension: ${dimension}`,
          suggestions: [],
        };
    }
  }

  private evaluateCorrectness(input: CodeAnalysisInput): ReflectionDimension {
    const suggestions: string[] = [];
    let score = 1.0;

    // Check validation output for errors
    if (input.validationOutput.includes('error') || input.validationOutput.includes('Error')) {
      score -= 0.3;
      suggestions.push('Fix compilation/runtime errors in validation output');
    }
    if (input.validationOutput.includes('FAIL') || input.validationOutput.includes('fail')) {
      score -= 0.3;
      suggestions.push('Fix failing tests');
    }
    if (!input.generatedCode || input.generatedCode.trim().length === 0) {
      score = 0;
      suggestions.push('No code was generated');
    }

    // Check for syntax issues
    const unmatchedBraces =
      (input.generatedCode.match(/\{/g) ?? []).length -
      (input.generatedCode.match(/\}/g) ?? []).length;
    if (Math.abs(unmatchedBraces) > 0) {
      score -= 0.2;
      suggestions.push('Fix unmatched braces');
    }

    return {
      name: 'correctness',
      score: Math.max(0, score),
      weight: 3,
      feedback: score >= 0.8 ? 'Code appears correct' : 'Correctness issues detected',
      suggestions,
    };
  }

  private evaluateCodeQuality(input: CodeAnalysisInput): ReflectionDimension {
    const suggestions: string[] = [];
    let score = 1.0;

    const code = input.generatedCode;
    const lines = code.split('\n');

    // Check for excessively long lines
    const longLines = lines.filter((l) => l.length > 120).length;
    if (longLines > lines.length * 0.1) {
      score -= 0.1;
      suggestions.push('Reduce line length (>120 chars)');
    }

    // Check for excessive function length
    const functionMatches = code.match(/function\s+\w+/g) ?? [];
    if (functionMatches.length > 0 && lines.length / functionMatches.length > 50) {
      score -= 0.1;
      suggestions.push('Break large functions into smaller, focused units');
    }

    // Check for JSDoc/comments
    const hasDocComments = (code.match(/\/\*\*/g) ?? []).length > 0;
    if (!hasDocComments && lines.length > 20) {
      score -= 0.1;
      suggestions.push('Add documentation comments to exported functions');
    }

    // Check for type annotations
    const hasTypes =
      code.includes(': string') ||
      code.includes(': number') ||
      code.includes(': boolean') ||
      code.includes('interface ') ||
      code.includes('type ');
    if (!hasTypes && lines.length > 10) {
      score -= 0.15;
      suggestions.push('Add TypeScript type annotations');
    }

    return {
      name: 'code_quality',
      score: Math.max(0, score),
      weight: 2,
      feedback: score >= 0.8 ? 'Good code quality' : 'Code quality can be improved',
      suggestions,
    };
  }

  private evaluateArchitecture(input: CodeAnalysisInput): ReflectionDimension {
    const suggestions: string[] = [];
    let score = 1.0;

    const code = input.generatedCode;

    // Check for circular imports (simplified heuristic)
    const imports = code.match(/import .+ from ['"](.+)['"]/g) ?? [];
    if (imports.length > 15) {
      score -= 0.1;
      suggestions.push('Too many imports — consider splitting into smaller modules');
    }

    // Check for god-class pattern
    const classMatches = code.match(/class \w+/g) ?? [];
    for (const _cls of classMatches) {
      const methodCount = (code.match(/\b(async\s+)?\w+\s*\([^)]*\)\s*[:{]/g) ?? []).length;
      if (methodCount > 20) {
        score -= 0.15;
        suggestions.push('Class has too many methods — consider decomposition');
      }
    }

    // Check for proper error handling
    const tryBlocks = (code.match(/\btry\s*\{/g) ?? []).length;
    const throwStatements = (code.match(/\bthrow\s+/g) ?? []).length;
    if (throwStatements > 0 && tryBlocks === 0) {
      score -= 0.1;
      suggestions.push('Add error handling around code that throws');
    }

    return {
      name: 'architecture',
      score: Math.max(0, score),
      weight: 2,
      feedback: score >= 0.8 ? 'Architecture looks solid' : 'Architecture concerns detected',
      suggestions,
    };
  }

  private evaluatePerformance(input: CodeAnalysisInput): ReflectionDimension {
    const suggestions: string[] = [];
    let score = 1.0;

    const code = input.generatedCode;

    // Check for N+1 patterns (simplified)
    if (code.match(/for\s*\(.*\)\s*\{[^}]*await\s+/g)) {
      score -= 0.2;
      suggestions.push('Avoid await inside loops — use Promise.all() for parallel execution');
    }

    // Check for unbounded array operations
    if (code.match(/\.filter\(.*\)\.map\(.*\)\.filter\(/g)) {
      score -= 0.1;
      suggestions.push('Chain of filter/map/filter — consider single reduce for efficiency');
    }

    // Check for string concatenation in loops
    if (code.match(/for\s*\(.*\)\s*\{[^}]*\+=/g)) {
      score -= 0.05;
      suggestions.push('Use array.join() instead of string concatenation in loops');
    }

    return {
      name: 'performance',
      score: Math.max(0, score),
      weight: 1,
      feedback: score >= 0.8 ? 'Performance looks acceptable' : 'Performance concerns detected',
      suggestions,
    };
  }

  private evaluateSecurity(input: CodeAnalysisInput): ReflectionDimension {
    const suggestions: string[] = [];
    let score = 1.0;

    const code = input.generatedCode;

    // Check for eval usage
    if (/\beval\s*\(/g.test(code)) {
      score -= 0.4;
      suggestions.push('Remove eval() — use safer alternatives');
    }

    // Check for SQL injection patterns
    if (/`[^`]*\$\{[^}]+\}[^`]*`/.test(code) && /(?:SELECT|INSERT|UPDATE|DELETE)/i.test(code)) {
      score -= 0.3;
      suggestions.push('Use parameterized queries instead of string interpolation in SQL');
    }

    // Check for hardcoded credentials
    if (/(?:password|secret|api.?key)\s*[:=]\s*['"][^'"]{3,}['"]/gi.test(code)) {
      score -= 0.4;
      suggestions.push('Move credentials to environment variables');
    }

    return {
      name: 'security',
      score: Math.max(0, score),
      weight: 2,
      feedback: score >= 0.8 ? 'No security issues detected' : 'Security concerns found',
      suggestions,
    };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private detectAntiPatterns(code: string): string[] {
    const detected: string[] = [];

    for (const ap of ANTI_PATTERNS) {
      const matches = code.match(ap.pattern);
      if (matches && matches.length > 0) {
        detected.push(`${ap.name} (${ap.severity}): ${ap.suggestion} [${matches.length} occurrences]`);
      }
    }

    return detected;
  }

  private generateRefinedPrompt(
    input: CodeAnalysisInput,
    dimensions: ReflectionDimension[],
    patterns: string[],
  ): string {
    const failedDimensions = dimensions.filter(
      (d) => d.score < (this.config.dimensionThresholds[d.name] ?? this.config.overallThreshold),
    );

    const sections = [
      `## Retry Attempt ${input.attempt + 1}/${this.config.maxAttempts}`,
      '',
      '### Issues Found in Previous Attempt:',
      ...failedDimensions.map(
        (d) => `- **${d.name}** (score: ${d.score.toFixed(2)}): ${d.suggestions.join(', ')}`,
      ),
    ];

    if (patterns.length > 0) {
      sections.push('', '### Anti-Patterns Detected:', ...patterns.map((p) => `- ${p}`));
    }

    sections.push(
      '',
      '### Requirements (same as before):',
      input.requirement,
      '',
      '### Instructions:',
      'Fix the issues listed above while preserving correct functionality.',
      'Pay close attention to the quality dimensions that failed.',
    );

    return sections.join('\n');
  }

  private buildSummary(
    score: number,
    dimensions: ReflectionDimension[],
    patterns: string[],
    passed: boolean,
  ): string {
    const dimSummary = dimensions
      .map((d) => `${d.name}: ${d.score.toFixed(2)}`)
      .join(', ');

    const status = passed ? 'PASSED' : 'FAILED';
    return `[${status}] Overall: ${score.toFixed(2)} | ${dimSummary} | Anti-patterns: ${patterns.length}`;
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createReflectionEngine(config?: ReflectionConfig): ReflectionEngine {
  return new ReflectionEngine(config);
}
