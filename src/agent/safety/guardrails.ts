/**
 * Agent Guardrails — Pre/post-execution safety checks for AI agent outputs.
 *
 * Provides a pipeline of configurable guardrail checks:
 *   - Pre-execution:  File scope validation, permission checks, budget checks
 *   - Post-execution: Diff size limits, secret detection, architecture validation
 *   - Continuous:     Token budget tracking, time budget enforcement
 *
 * Each guardrail returns a verdict: PASS, WARN, or BLOCK.
 * A BLOCK verdict prevents the agent from proceeding.
 *
 * Usage:
 *   const pipeline = new GuardrailPipeline();
 *   pipeline.addGuardrail(new MaxDiffSizeGuardrail(5000));
 *   const result = await pipeline.evaluate(agentOutput, context);
 *   if (result.blocked) { ... }
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('guardrails');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type GuardrailVerdict = 'pass' | 'warn' | 'block';

export interface GuardrailResult {
  name: string;
  verdict: GuardrailVerdict;
  message: string;
  details?: Record<string, unknown>;
}

export interface GuardrailContext {
  projectRoot: string;
  requirement: string;
  iteration: number;
  totalTokensUsed: number;
  tokenBudget: number;
  elapsedMs: number;
  timeBudgetMs: number;
  filesModified: string[];
  linesAdded: number;
  linesRemoved: number;
  agentTier: 'free' | 'pro' | 'team' | 'enterprise';
}

export interface PipelineResult {
  blocked: boolean;
  results: GuardrailResult[];
  blockers: GuardrailResult[];
  warnings: GuardrailResult[];
  passed: GuardrailResult[];
}

// ---------------------------------------------------------------------------
// Base Guardrail interface
// ---------------------------------------------------------------------------

export interface Guardrail {
  name: string;
  evaluate(output: string, context: GuardrailContext): Promise<GuardrailResult>;
}

// ---------------------------------------------------------------------------
// Built-in Guardrails
// ---------------------------------------------------------------------------

/**
 * Prevents excessively large diffs that could destabilize the codebase.
 */
export class MaxDiffSizeGuardrail implements Guardrail {
  readonly name = 'max-diff-size';
  private readonly maxLines: number;

  constructor(maxLines: number = 3000) {
    this.maxLines = maxLines;
  }

  async evaluate(_output: string, context: GuardrailContext): Promise<GuardrailResult> {
    const totalChanged = context.linesAdded + context.linesRemoved;

    if (totalChanged > this.maxLines * 2) {
      return {
        name: this.name,
        verdict: 'block',
        message: `Diff too large: ${totalChanged} lines changed (limit: ${this.maxLines * 2})`,
        details: { linesAdded: context.linesAdded, linesRemoved: context.linesRemoved },
      };
    }

    if (totalChanged > this.maxLines) {
      return {
        name: this.name,
        verdict: 'warn',
        message: `Large diff: ${totalChanged} lines changed (soft limit: ${this.maxLines})`,
        details: { linesAdded: context.linesAdded, linesRemoved: context.linesRemoved },
      };
    }

    return { name: this.name, verdict: 'pass', message: 'Diff size within limits' };
  }
}

/**
 * Prevents the agent from modifying sensitive files.
 */
export class FileProtectionGuardrail implements Guardrail {
  readonly name = 'file-protection';
  private readonly protectedPatterns: RegExp[];

  constructor(protectedPatterns?: RegExp[]) {
    this.protectedPatterns = protectedPatterns ?? [
      /\.env($|\.)/,
      /package-lock\.json$/,
      /yarn\.lock$/,
      /pnpm-lock\.yaml$/,
      /\.git\//,
      /node_modules\//,
      /\.ssh\//,
      /\.aws\//,
      /\.kube\//,
      /secrets?\./i,
      /credentials?\./i,
      /private[_-]?key/i,
    ];
  }

  async evaluate(_output: string, context: GuardrailContext): Promise<GuardrailResult> {
    const violations = context.filesModified.filter((file) =>
      this.protectedPatterns.some((pattern) => pattern.test(file)),
    );

    if (violations.length > 0) {
      return {
        name: this.name,
        verdict: 'block',
        message: `Agent attempted to modify protected files: ${violations.join(', ')}`,
        details: { protectedFiles: violations },
      };
    }

    return { name: this.name, verdict: 'pass', message: 'No protected files modified' };
  }
}

/**
 * Detects hardcoded secrets in agent output.
 */
export class NoSecretsGuardrail implements Guardrail {
  readonly name = 'no-secrets';
  private readonly patterns: RegExp[];

  constructor() {
    this.patterns = [
      /(?:api[_-]?key|apikey)\s*[:=]\s*['"][a-zA-Z0-9_\-./+=]{16,}['"]/gi,
      /sk-[a-zA-Z0-9]{20,}/g,           // OpenAI keys
      /ghp_[a-zA-Z0-9]{36}/g,            // GitHub PAT
      /xox[bpors]-[a-zA-Z0-9-]{10,}/g,   // Slack tokens
      /AKIA[A-Z0-9]{16}/g,               // AWS access key
      /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/g,
      /(?:password|passwd|pwd)\s*[:=]\s*['"][^'"]{8,}['"]/gi,
      /Bearer\s+[a-zA-Z0-9._\-]{20,}/g,
    ];
  }

  async evaluate(output: string, _context: GuardrailContext): Promise<GuardrailResult> {
    const found: string[] = [];

    for (const pattern of this.patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(output)) {
        found.push(pattern.source.slice(0, 30));
        pattern.lastIndex = 0;
      }
    }

    if (found.length > 0) {
      return {
        name: this.name,
        verdict: 'block',
        message: `Potential secrets detected in output (${found.length} patterns matched)`,
        details: { patternMatches: found },
      };
    }

    return { name: this.name, verdict: 'pass', message: 'No secrets detected' };
  }
}

/**
 * Enforces token budget limits.
 */
export class TokenBudgetGuardrail implements Guardrail {
  readonly name = 'token-budget';
  private readonly warningThreshold: number;

  constructor(warningThreshold: number = 0.8) {
    this.warningThreshold = warningThreshold;
  }

  async evaluate(_output: string, context: GuardrailContext): Promise<GuardrailResult> {
    if (context.tokenBudget <= 0) {
      return { name: this.name, verdict: 'pass', message: 'No token budget set' };
    }

    const ratio = context.totalTokensUsed / context.tokenBudget;

    if (ratio >= 1.0) {
      return {
        name: this.name,
        verdict: 'block',
        message: `Token budget exceeded: ${context.totalTokensUsed} / ${context.tokenBudget}`,
        details: { used: context.totalTokensUsed, budget: context.tokenBudget, ratio },
      };
    }

    if (ratio >= this.warningThreshold) {
      return {
        name: this.name,
        verdict: 'warn',
        message: `Approaching token budget: ${Math.round(ratio * 100)}% used`,
        details: { used: context.totalTokensUsed, budget: context.tokenBudget, ratio },
      };
    }

    return { name: this.name, verdict: 'pass', message: 'Token budget OK' };
  }
}

/**
 * Enforces time budget limits.
 */
export class TimeBudgetGuardrail implements Guardrail {
  readonly name = 'time-budget';

  async evaluate(_output: string, context: GuardrailContext): Promise<GuardrailResult> {
    if (context.timeBudgetMs <= 0) {
      return { name: this.name, verdict: 'pass', message: 'No time budget set' };
    }

    const ratio = context.elapsedMs / context.timeBudgetMs;

    if (ratio >= 1.0) {
      return {
        name: this.name,
        verdict: 'block',
        message: `Time budget exceeded: ${context.elapsedMs}ms / ${context.timeBudgetMs}ms`,
        details: { elapsedMs: context.elapsedMs, budgetMs: context.timeBudgetMs },
      };
    }

    if (ratio >= 0.9) {
      return {
        name: this.name,
        verdict: 'warn',
        message: `Approaching time budget: ${Math.round(ratio * 100)}% elapsed`,
        details: { elapsedMs: context.elapsedMs, budgetMs: context.timeBudgetMs },
      };
    }

    return { name: this.name, verdict: 'pass', message: 'Time budget OK' };
  }
}

/**
 * Prevents the agent from making changes outside allowed directories.
 */
export class ScopeGuardrail implements Guardrail {
  readonly name = 'scope-restriction';
  private readonly allowedPaths: string[];

  constructor(allowedPaths: string[] = ['src/', 'test/', 'docs/']) {
    this.allowedPaths = allowedPaths;
  }

  async evaluate(_output: string, context: GuardrailContext): Promise<GuardrailResult> {
    const outOfScope = context.filesModified.filter(
      (file) => !this.allowedPaths.some((p) => file.startsWith(p) || file.includes(`/${p}`)),
    );

    if (outOfScope.length > 0) {
      return {
        name: this.name,
        verdict: 'warn',
        message: `Files outside allowed scope: ${outOfScope.join(', ')}`,
        details: { outOfScope, allowedPaths: this.allowedPaths },
      };
    }

    return { name: this.name, verdict: 'pass', message: 'All files within allowed scope' };
  }
}

/**
 * Limits the number of files modified in a single run.
 */
export class MaxFilesGuardrail implements Guardrail {
  readonly name = 'max-files';
  private readonly maxFiles: number;

  constructor(maxFiles: number = 20) {
    this.maxFiles = maxFiles;
  }

  async evaluate(_output: string, context: GuardrailContext): Promise<GuardrailResult> {
    if (context.filesModified.length > this.maxFiles) {
      return {
        name: this.name,
        verdict: 'block',
        message: `Too many files modified: ${context.filesModified.length} (limit: ${this.maxFiles})`,
        details: { count: context.filesModified.length, limit: this.maxFiles },
      };
    }

    return { name: this.name, verdict: 'pass', message: 'File count within limits' };
  }
}

// ---------------------------------------------------------------------------
// Guardrail Pipeline
// ---------------------------------------------------------------------------

export class GuardrailPipeline {
  private guardrails: Guardrail[] = [];

  constructor(guardrails?: Guardrail[]) {
    if (guardrails) {
      this.guardrails = guardrails;
    }
  }

  /**
   * Add a guardrail to the pipeline.
   */
  addGuardrail(guardrail: Guardrail): void {
    this.guardrails.push(guardrail);
  }

  /**
   * Evaluate all guardrails against the agent output.
   */
  async evaluate(output: string, context: GuardrailContext): Promise<PipelineResult> {
    const results: GuardrailResult[] = [];

    for (const guardrail of this.guardrails) {
      try {
        const result = await guardrail.evaluate(output, context);
        results.push(result);
      } catch (err) {
        log.error('Guardrail evaluation failed', err instanceof Error ? err : undefined, {
          guardrail: guardrail.name,
        });
        results.push({
          name: guardrail.name,
          verdict: 'warn',
          message: `Guardrail evaluation failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    const blockers = results.filter((r) => r.verdict === 'block');
    const warnings = results.filter((r) => r.verdict === 'warn');
    const passed = results.filter((r) => r.verdict === 'pass');

    if (blockers.length > 0) {
      log.warn('Agent output BLOCKED by guardrails', {
        blockers: blockers.map((b) => b.name),
      });
    }

    return {
      blocked: blockers.length > 0,
      results,
      blockers,
      warnings,
      passed,
    };
  }

  /**
   * Get the list of registered guardrails.
   */
  listGuardrails(): string[] {
    return this.guardrails.map((g) => g.name);
  }
}

// ---------------------------------------------------------------------------
// Factory: create a default guardrail pipeline
// ---------------------------------------------------------------------------

export function createDefaultGuardrailPipeline(): GuardrailPipeline {
  return new GuardrailPipeline([
    new FileProtectionGuardrail(),
    new NoSecretsGuardrail(),
    new TokenBudgetGuardrail(),
    new TimeBudgetGuardrail(),
    new MaxDiffSizeGuardrail(3000),
    new MaxFilesGuardrail(20),
    new ScopeGuardrail(),
  ]);
}

// ---------------------------------------------------------------------------
// Convenience wrapper + singleton
// ---------------------------------------------------------------------------

export class AgentGuardrails {
  private readonly pipeline: GuardrailPipeline;

  constructor(pipeline?: GuardrailPipeline) {
    this.pipeline = pipeline ?? createDefaultGuardrailPipeline();
  }

  async evaluate(output: string, context: GuardrailContext): Promise<PipelineResult> {
    return this.pipeline.evaluate(output, context);
  }

  list(): string[] {
    return this.pipeline.listGuardrails();
  }
}

let _guardrails: AgentGuardrails | null = null;

export function getAgentGuardrails(): AgentGuardrails {
  if (!_guardrails) _guardrails = new AgentGuardrails();
  return _guardrails;
}

export function resetAgentGuardrails(): void {
  _guardrails = null;
}
