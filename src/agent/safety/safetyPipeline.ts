/**
 * Safety Pipeline — Unified pre/post-execution safety orchestrator for the
 * ContextOS agent runtime.
 *
 * Chains together the existing safety modules:
 *   1. Pre-execution:  GuardrailPipeline validates planned actions
 *   2. Post-execution: HallucinationDetector checks for fabricated references
 *   3. Output:         NoSecretsGuardrail scans for leaked credentials
 *
 * This module is designed to be imported by `localAgent.ts` and
 * `autonomousAgent.ts` — it should be the single entry point for all
 * safety checks in the agent pipeline.
 */

import {
  createDefaultGuardrailPipeline,
  type GuardrailContext,
  type PipelineResult,
} from './guardrails.js';
import {
  HallucinationDetector,
  type HallucinationReport,
  type ValidationContext,
} from './hallucinationDetector.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SafetyCheckInput {
  /** The raw LLM output / generated code to validate. */
  output: string;

  /** Information about the execution context for guardrails. */
  guardrailContext: Partial<GuardrailContext>;

  /** Known files, symbols, and APIs for hallucination detection. */
  validationContext?: ValidationContext;

  /** Which checks to run. Defaults to all. */
  checks?: {
    guardrails?: boolean;
    hallucination?: boolean;
  };
}

export interface SafetyCheckResult {
  /** Overall pass/fail — true means safe to proceed. */
  safe: boolean;

  /** Guardrail pipeline result (if run). */
  guardrails?: PipelineResult;

  /** Hallucination detection report (if run). */
  hallucination?: HallucinationReport;

  /** Human-readable summary of all issues found. */
  summary: string;

  /** Total time spent on safety checks (ms). */
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Default guardrail context (fills in missing fields with safe defaults)
// ---------------------------------------------------------------------------

function fillGuardrailContext(partial: Partial<GuardrailContext>): GuardrailContext {
  return {
    projectRoot: partial.projectRoot ?? process.cwd(),
    requirement: partial.requirement ?? '',
    iteration: partial.iteration ?? 0,
    totalTokensUsed: partial.totalTokensUsed ?? 0,
    tokenBudget: partial.tokenBudget ?? 0,
    elapsedMs: partial.elapsedMs ?? 0,
    timeBudgetMs: partial.timeBudgetMs ?? 0,
    filesModified: partial.filesModified ?? [],
    linesAdded: partial.linesAdded ?? 0,
    linesRemoved: partial.linesRemoved ?? 0,
    agentTier: partial.agentTier ?? 'free',
  };
}

// ---------------------------------------------------------------------------
// SafetyPipeline class
// ---------------------------------------------------------------------------

export class SafetyPipeline {
  private readonly guardrailPipeline = createDefaultGuardrailPipeline();
  private readonly hallucinationDetector = new HallucinationDetector({
    threshold: 0.7,
    checkImports: true,
    checkSymbols: true,
    checkApiConsistency: true,
    checkPatterns: true,
  });

  /**
   * Run all safety checks on agent output.
   *
   * Returns a unified result with a single `safe` boolean.
   * If any guardrail returns `block` or hallucination detection fails,
   * `safe` will be false.
   */
  async check(input: SafetyCheckInput): Promise<SafetyCheckResult> {
    const start = Date.now();
    const runGuardrails = input.checks?.guardrails !== false;
    const runHallucination = input.checks?.hallucination !== false;

    let guardrailResult: PipelineResult | undefined;
    let hallucinationResult: HallucinationReport | undefined;
    const issues: string[] = [];

    // 1. Guardrail checks
    if (runGuardrails) {
      const ctx = fillGuardrailContext(input.guardrailContext);
      guardrailResult = await this.guardrailPipeline.evaluate(input.output, ctx);
      if (guardrailResult.blocked) {
        for (const blocker of guardrailResult.blockers) {
          issues.push(`[BLOCKED] ${blocker.name}: ${blocker.message}`);
        }
      }
      for (const warning of guardrailResult.warnings) {
        issues.push(`[WARN] ${warning.name}: ${warning.message}`);
      }
    }

    // 2. Hallucination detection
    if (runHallucination && input.output.length > 0) {
      hallucinationResult = await this.hallucinationDetector.validate(
        input.output,
        input.validationContext ?? {},
      );
      if (!hallucinationResult.passed) {
        for (const violation of hallucinationResult.violations) {
          const tag = violation.severity === 'critical' || violation.severity === 'high'
            ? '[BLOCKED]'
            : '[WARN]';
          issues.push(`${tag} hallucination/${violation.type}: ${violation.message}`);
        }
      }
    }

    const durationMs = Date.now() - start;
    const blocked = guardrailResult?.blocked === true;
    const hallucinationFailed =
      hallucinationResult !== undefined && !hallucinationResult.passed &&
      hallucinationResult.violations.some(
        (v) => v.severity === 'critical' || v.severity === 'high',
      );

    const safe = !blocked && !hallucinationFailed;

    return {
      safe,
      ...(guardrailResult !== undefined ? { guardrails: guardrailResult } : {}),
      ...(hallucinationResult !== undefined ? { hallucination: hallucinationResult } : {}),
      summary: issues.length > 0
        ? issues.join('\n')
        : 'All safety checks passed.',
      durationMs,
    };
  }

  /**
   * Quick pre-flight check (guardrails only, no hallucination — faster).
   */
  async preFlightCheck(
    guardrailContext: Partial<GuardrailContext>,
  ): Promise<{ safe: boolean; summary: string }> {
    const ctx = fillGuardrailContext(guardrailContext);
    const result = await this.guardrailPipeline.evaluate('', ctx);
    if (result.blocked) {
      const msgs = result.blockers.map((b) => `${b.name}: ${b.message}`);
      return { safe: false, summary: msgs.join('; ') };
    }
    return { safe: true, summary: 'Pre-flight OK' };
  }
}

// ---------------------------------------------------------------------------
// Singleton for easy import
// ---------------------------------------------------------------------------

let _pipeline: SafetyPipeline | null = null;

export function getSafetyPipeline(): SafetyPipeline {
  if (!_pipeline) _pipeline = new SafetyPipeline();
  return _pipeline;
}

export function resetSafetyPipeline(): void {
  _pipeline = null;
}
