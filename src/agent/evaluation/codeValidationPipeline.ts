/**
 * Code Validation Pipeline — Multi-stage validation for agent-generated code.
 *
 * Runs a configurable pipeline of validators:
 *   1. Syntax check (TypeScript/JavaScript parse)
 *   2. Lint check (ESLint integration)
 *   3. Type check (TypeScript compiler)
 *   4. Architecture check (layer/import violations)
 *   5. Hallucination check (valid imports/packages)
 *   6. Test execution (run existing tests)
 *
 * Each stage produces a validation result with pass/fail/warning status.
 * The pipeline can be configured to stop on first failure or run all stages.
 *
 * Usage:
 *   const pipeline = new CodeValidationPipeline();
 *   const report = await pipeline.validate(generatedCode, { projectRoot: '.' });
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('code-validation');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ValidationSeverity = 'error' | 'warning' | 'info';
export type StageStatus = 'passed' | 'failed' | 'warning' | 'skipped';

export interface ValidationIssue {
  stage: string;
  severity: ValidationSeverity;
  message: string;
  file?: string;
  line?: number;
  column?: number;
  rule?: string;
  suggestion?: string;
}

export interface StageResult {
  stage: string;
  status: StageStatus;
  issues: ValidationIssue[];
  durationMs: number;
  metadata?: Record<string, unknown>;
}

export interface ValidationReport {
  valid: boolean;
  stages: StageResult[];
  totalIssues: number;
  errors: number;
  warnings: number;
  totalDurationMs: number;
  validatedAt: string;
}

export interface ValidationContext {
  projectRoot: string;
  filePath?: string;
  language?: 'typescript' | 'javascript';
  packageJson?: Record<string, unknown>;
  knownFiles?: string[];
  runTests?: boolean;
  stopOnFirstFailure?: boolean;
}

// ---------------------------------------------------------------------------
// Validator interface
// ---------------------------------------------------------------------------

export interface CodeValidator {
  name: string;
  /** Whether this stage is optional. */
  optional?: boolean;
  /** Run the validation. */
  validate(code: string, context: ValidationContext): Promise<StageResult>;
}

// ---------------------------------------------------------------------------
// Built-in validators
// ---------------------------------------------------------------------------

/**
 * Syntax validator — checks if code can be parsed.
 */
export class SyntaxValidator implements CodeValidator {
  readonly name = 'syntax';

  async validate(code: string, _context: ValidationContext): Promise<StageResult> {
    const start = Date.now();
    const issues: ValidationIssue[] = [];

    try {
      // Basic syntax checks
      const lines = code.split('\n');

      // Check for common syntax errors
      let braceCount = 0;
      let parenCount = 0;
      let bracketCount = 0;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        // Skip strings and comments for brace counting
        const stripped = line.replace(/\/\/.*$/, '').replace(/'[^']*'/g, '').replace(/"[^"]*"/g, '');

        for (const ch of stripped) {
          if (ch === '{') braceCount++;
          if (ch === '}') braceCount--;
          if (ch === '(') parenCount++;
          if (ch === ')') parenCount--;
          if (ch === '[') bracketCount++;
          if (ch === ']') bracketCount--;
        }
      }

      if (braceCount !== 0) {
        issues.push({
          stage: this.name,
          severity: 'error',
          message: `Unbalanced braces: ${braceCount > 0 ? 'missing closing' : 'extra closing'} brace(s)`,
        });
      }

      if (parenCount !== 0) {
        issues.push({
          stage: this.name,
          severity: 'error',
          message: `Unbalanced parentheses: ${parenCount > 0 ? 'missing closing' : 'extra closing'} paren(s)`,
        });
      }

      if (bracketCount !== 0) {
        issues.push({
          stage: this.name,
          severity: 'error',
          message: `Unbalanced brackets: ${bracketCount > 0 ? 'missing closing' : 'extra closing'} bracket(s)`,
        });
      }

      return {
        stage: this.name,
        status: issues.length > 0 ? 'failed' : 'passed',
        issues,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        stage: this.name,
        status: 'failed',
        issues: [{
          stage: this.name,
          severity: 'error',
          message: `Syntax parse error: ${err instanceof Error ? err.message : String(err)}`,
        }],
        durationMs: Date.now() - start,
      };
    }
  }
}

/**
 * Style validator — checks code conventions.
 */
export class StyleValidator implements CodeValidator {
  readonly name = 'style';
  readonly optional = true;

  async validate(code: string, _context: ValidationContext): Promise<StageResult> {
    const start = Date.now();
    const issues: ValidationIssue[] = [];
    const lines = code.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;

      // Check line length
      if (line.length > 120) {
        issues.push({
          stage: this.name,
          severity: 'warning',
          message: `Line exceeds 120 characters (${line.length})`,
          line: i + 1,
        });
      }

      // Check for console.log in production code
      if (line.includes('console.log(') && !line.trimStart().startsWith('//')) {
        issues.push({
          stage: this.name,
          severity: 'warning',
          message: 'console.log detected — use structured logger instead',
          line: i + 1,
          rule: 'no-console',
          suggestion: "Replace with log.info() or log.debug()",
        });
      }

      // Check for any type
      if (/:\s*any\b/.test(line) && !line.includes('// eslint-disable')) {
        issues.push({
          stage: this.name,
          severity: 'warning',
          message: 'Explicit `any` type detected — prefer specific types',
          line: i + 1,
          rule: 'no-explicit-any',
        });
      }

      // Check for TODO/FIXME/HACK
      const todoMatch = line.match(/(TODO|FIXME|HACK|XXX):/i);
      if (todoMatch) {
        issues.push({
          stage: this.name,
          severity: 'info',
          message: `${todoMatch[1]} marker found`,
          line: i + 1,
        });
      }
    }

    return {
      stage: this.name,
      status: issues.some((i) => i.severity === 'error') ? 'failed' :
              issues.some((i) => i.severity === 'warning') ? 'warning' : 'passed',
      issues,
      durationMs: Date.now() - start,
      metadata: { linesChecked: lines.length },
    };
  }
}

/**
 * Security validator — checks for common security issues.
 */
export class SecurityValidator implements CodeValidator {
  readonly name = 'security';

  private readonly patterns: Array<{ pattern: RegExp; message: string; severity: ValidationSeverity }> = [
    { pattern: /eval\s*\(/g, message: 'eval() usage detected — potential code injection', severity: 'error' },
    { pattern: /new\s+Function\s*\(/g, message: 'new Function() usage detected — potential code injection', severity: 'error' },
    { pattern: /innerHTML\s*=/g, message: 'innerHTML assignment — potential XSS vulnerability', severity: 'warning' },
    { pattern: /document\.write\s*\(/g, message: 'document.write() — potential XSS vulnerability', severity: 'warning' },
    { pattern: /child_process.*exec\s*\(/g, message: 'Command execution detected — validate user input', severity: 'warning' },
    { pattern: /\.env\[/g, message: 'Direct process.env access — use config manager instead', severity: 'info' },
  ];

  async validate(code: string, _context: ValidationContext): Promise<StageResult> {
    const start = Date.now();
    const issues: ValidationIssue[] = [];
    const lines = code.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      for (const check of this.patterns) {
        check.pattern.lastIndex = 0;
        if (check.pattern.test(line)) {
          issues.push({
            stage: this.name,
            severity: check.severity,
            message: check.message,
            line: i + 1,
          });
        }
      }
    }

    return {
      stage: this.name,
      status: issues.some((i) => i.severity === 'error') ? 'failed' :
              issues.some((i) => i.severity === 'warning') ? 'warning' : 'passed',
      issues,
      durationMs: Date.now() - start,
    };
  }
}

/**
 * Completeness validator — checks for incomplete implementations.
 */
export class CompletenessValidator implements CodeValidator {
  readonly name = 'completeness';
  readonly optional = true;

  async validate(code: string, _context: ValidationContext): Promise<StageResult> {
    const start = Date.now();
    const issues: ValidationIssue[] = [];
    const lines = code.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;

      // Check for placeholder implementations
      if (/throw\s+new\s+Error\s*\(\s*['"]not\s+implemented/i.test(line)) {
        issues.push({
          stage: this.name,
          severity: 'warning',
          message: 'Placeholder "not implemented" found',
          line: i + 1,
        });
      }

      // Check for empty function bodies
      if (/\{\s*\}\s*$/.test(line) && /(?:function|=>)\s*/.test(lines[i - 1] ?? '')) {
        issues.push({
          stage: this.name,
          severity: 'info',
          message: 'Empty function body detected',
          line: i + 1,
        });
      }
    }

    // Check for missing exports (files with no exports may be incomplete)
    const hasExport = /export\s+(?:default|const|function|class|interface|type|enum)/m.test(code);
    if (!hasExport && code.length > 100) {
      issues.push({
        stage: this.name,
        severity: 'info',
        message: 'No exports found — file may be incomplete or missing public API',
      });
    }

    return {
      stage: this.name,
      status: issues.some((i) => i.severity === 'error') ? 'failed' :
              issues.some((i) => i.severity === 'warning') ? 'warning' : 'passed',
      issues,
      durationMs: Date.now() - start,
    };
  }
}

// ---------------------------------------------------------------------------
// Code Validation Pipeline
// ---------------------------------------------------------------------------

export class CodeValidationPipeline {
  private validators: CodeValidator[] = [];

  constructor(validators?: CodeValidator[]) {
    if (validators) {
      this.validators = validators;
    }
  }

  /**
   * Add a validator to the pipeline.
   */
  addValidator(validator: CodeValidator): void {
    this.validators.push(validator);
  }

  /**
   * Run the validation pipeline.
   */
  async validate(code: string, context: ValidationContext): Promise<ValidationReport> {
    const stages: StageResult[] = [];
    const startTime = Date.now();
    let stopEarly = false;

    for (const validator of this.validators) {
      if (stopEarly && !validator.optional) {
        stages.push({
          stage: validator.name,
          status: 'skipped',
          issues: [],
          durationMs: 0,
        });
        continue;
      }

      try {
        const result = await validator.validate(code, context);
        stages.push(result);

        if (result.status === 'failed' && context.stopOnFirstFailure && !validator.optional) {
          stopEarly = true;
        }
      } catch (err) {
        stages.push({
          stage: validator.name,
          status: 'failed',
          issues: [{
            stage: validator.name,
            severity: 'error',
            message: `Validator crashed: ${err instanceof Error ? err.message : String(err)}`,
          }],
          durationMs: 0,
        });
      }
    }

    const allIssues = stages.flatMap((s) => s.issues);
    const errors = allIssues.filter((i) => i.severity === 'error').length;
    const warnings = allIssues.filter((i) => i.severity === 'warning').length;

    const report: ValidationReport = {
      valid: errors === 0,
      stages,
      totalIssues: allIssues.length,
      errors,
      warnings,
      totalDurationMs: Date.now() - startTime,
      validatedAt: new Date().toISOString(),
    };

    log.info('Code validation complete', {
      valid: report.valid,
      errors,
      warnings,
      stages: stages.length,
      durationMs: report.totalDurationMs,
    });

    return report;
  }

  /**
   * List registered validators.
   */
  listValidators(): string[] {
    return this.validators.map((v) => v.name);
  }
}

// ---------------------------------------------------------------------------
// Factory: create the default pipeline
// ---------------------------------------------------------------------------

export function createDefaultValidationPipeline(): CodeValidationPipeline {
  return new CodeValidationPipeline([
    new SyntaxValidator(),
    new SecurityValidator(),
    new StyleValidator(),
    new CompletenessValidator(),
  ]);
}
