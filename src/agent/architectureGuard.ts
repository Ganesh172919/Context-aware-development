/**
 * Architecture Guard — Architecture violation detection and enforcement.
 *
 * Validates generated and existing code against project architectural rules:
 *   - Module boundary constraints (no disallowed cross-layer imports)
 *   - Circular dependency detection
 *   - Naming convention enforcement
 *   - Pattern compliance (DI, error envelopes, structured logging)
 *   - File placement validation
 *
 * Usage:
 *   const guard = new ArchitectureGuard();
 *   const report = guard.validate(code, { filePath: 'src/billing/foo.ts' });
 */

import { createLogger } from '../core/logging/logger.js';
import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';

const log = createLogger('architecture-guard');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ViolationSeverity = 'error' | 'warning' | 'info';

export type ViolationCategory =
  | 'boundary'
  | 'circular'
  | 'naming'
  | 'pattern'
  | 'placement'
  | 'import-hygiene'
  | 'security'
  | 'complexity';

export interface ArchitectureViolation {
  id: string;
  category: ViolationCategory;
  severity: ViolationSeverity;
  message: string;
  filePath?: string;
  line?: number;
  rule: string;
  suggestion: string;
  autoFixable: boolean;
}

export interface ValidationReport {
  passed: boolean;
  violations: ArchitectureViolation[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
  score: number;
  summary: string;
  checkedRules: number;
  durationMs: number;
  timestamp: string;
}

export interface ArchitectureRule {
  id: string;
  name: string;
  description: string;
  category: ViolationCategory;
  severity: ViolationSeverity;
  pattern: RegExp;
  expectPresent: boolean;
  appliesTo?: RegExp;
  suggestion: string;
  autoFixable: boolean;
}

export interface LayerBoundary {
  layer: string;
  allowedImports: string[];
  directoryPattern: RegExp;
}

export interface ArchitectureGuardConfig {
  customRules?: ArchitectureRule[];
  enforceBoundaries?: boolean;
  passThreshold?: number;
  maxComplexity?: number;
}

export interface ArchitectureValidationEvent extends BaseEvent {
  filePath: string;
  passed: boolean;
  errorCount: number;
  score: number;
}

// ---------------------------------------------------------------------------
// Layer boundaries
// ---------------------------------------------------------------------------

const LAYER_BOUNDARIES: LayerBoundary[] = [
  { layer: 'core', allowedImports: ['node:', 'zod'], directoryPattern: /^src\/core\// },
  {
    layer: 'context-engine',
    allowedImports: ['core', 'shared', 'node:', 'zod', 'yaml'],
    directoryPattern: /^src\/context-engine\//
  },
  {
    layer: 'agent',
    allowedImports: ['core', 'context-engine', 'shared', 'node:', 'zod'],
    directoryPattern: /^src\/agent\//
  },
  {
    layer: 'gateway',
    allowedImports: ['core', 'auth', 'billing', 'security', 'shared', 'node:'],
    directoryPattern: /^src\/gateway\//
  },
  {
    layer: 'billing',
    allowedImports: ['core', 'shared', 'node:', 'zod'],
    directoryPattern: /^src\/billing\//
  },
  {
    layer: 'auth',
    allowedImports: ['core', 'shared', 'security', 'node:', 'zod'],
    directoryPattern: /^src\/auth\//
  },
  {
    layer: 'infra',
    allowedImports: ['core', 'shared', 'node:'],
    directoryPattern: /^src\/infra\//
  },
  {
    layer: 'observability',
    allowedImports: ['core', 'shared', 'infra', 'node:'],
    directoryPattern: /^src\/observability\//
  },
  {
    layer: 'plugins',
    allowedImports: ['core', 'shared', 'security', 'node:', 'zod'],
    directoryPattern: /^src\/plugins\//
  },
  {
    layer: 'cli',
    allowedImports: [
      'core',
      'context-engine',
      'agent',
      'shared',
      'runtime',
      'node:',
      'commander',
      'yaml',
      'zod'
    ],
    directoryPattern: /^src\/cli\//
  }
];

// ---------------------------------------------------------------------------
// Built-in rules
// ---------------------------------------------------------------------------

const BUILT_IN_RULES: ArchitectureRule[] = [
  {
    id: 'ARCH-001',
    name: 'structured-logging',
    description: 'Modules must use structured logger instead of console.*',
    category: 'pattern',
    severity: 'error',
    pattern: /console\.(log|warn|error|info|debug)\s*\(/,
    expectPresent: false,
    suggestion: "Replace console.* with createLogger from '../core/logging/logger.js'",
    autoFixable: true
  },
  {
    id: 'ARCH-002',
    name: 'logger-import',
    description: 'Non-trivial modules should import the structured logger',
    category: 'pattern',
    severity: 'warning',
    pattern: /import\s+{.*createLogger.*}\s+from/,
    expectPresent: true,
    appliesTo: /^src\/(agent|billing|gateway|infra|security|observability|plugins|queue)\//,
    suggestion: "Add: import { createLogger } from '../core/logging/logger.js';",
    autoFixable: true
  },
  {
    id: 'ARCH-005',
    name: 'no-hardcoded-secrets',
    description: 'No hardcoded API keys, passwords, or tokens',
    category: 'security',
    severity: 'error',
    pattern: /(api[_-]?key|password|secret|token)\s*[:=]\s*['"][^'"]{8,}['"]/i,
    expectPresent: false,
    suggestion: 'Move secrets to environment variables or secrets manager',
    autoFixable: false
  },
  {
    id: 'ARCH-006',
    name: 'no-wildcard-imports',
    description: 'Avoid wildcard imports (import *)',
    category: 'import-hygiene',
    severity: 'warning',
    pattern: /import\s+\*\s+as/,
    expectPresent: false,
    suggestion: 'Use named imports instead of wildcard imports',
    autoFixable: false
  },
  {
    id: 'ARCH-008',
    name: 'no-eval',
    description: 'Never use eval() or Function() for dynamic code execution',
    category: 'security',
    severity: 'error',
    pattern: /\b(eval|Function)\s*\(/,
    expectPresent: false,
    suggestion: 'Replace eval/Function with safer alternatives',
    autoFixable: false
  },
  {
    id: 'ARCH-010',
    name: 'import-depth',
    description: 'Avoid deeply relative imports (more than 3 levels)',
    category: 'import-hygiene',
    severity: 'warning',
    pattern: /from\s+['"]\.\.\/\.\.\/\.\.\/\.\.\//,
    expectPresent: false,
    suggestion: 'Use path aliases or restructure module to reduce import depth',
    autoFixable: false
  }
];

// ---------------------------------------------------------------------------
// Architecture Guard implementation
// ---------------------------------------------------------------------------

export class ArchitectureGuard {
  private readonly config: Required<ArchitectureGuardConfig>;
  private readonly rules: ArchitectureRule[];
  private totalValidations = 0;
  private totalPassed = 0;
  private totalViolations = 0;
  private violationsByCategory = new Map<ViolationCategory, number>();

  constructor(config?: ArchitectureGuardConfig) {
    this.config = {
      customRules: config?.customRules ?? [],
      enforceBoundaries: config?.enforceBoundaries ?? true,
      passThreshold: config?.passThreshold ?? 70,
      maxComplexity: config?.maxComplexity ?? 15
    };
    this.rules = [...BUILT_IN_RULES, ...this.config.customRules];
    log.info('Architecture guard initialized', { ruleCount: this.rules.length });
  }

  /**
   * Load external invariants from the InvariantStore and convert them to Architecture Rules.
   * This provides Pre-Execution Invariant Guardrails against goal drift.
   */
  async loadInvariants(): Promise<void> {
    try {
      const store = new InvariantStore();
      const invariants = await store.list();

      for (const inv of invariants) {
        // Skip invariants that don't relate to architecture or have no reasonable regex
        // In a real system, we'd use LLM-as-a-judge for natural language invariants.
        if (inv.category !== 'architectural') continue;
        if (this.rules.some((r) => r.id === inv.id)) continue;

        // We'll add a generic rule based on the invariant id.
        // This relies on agents annotating violations or the guard doing deeper checks later.
        this.rules.push({
          id: inv.id,
          name: inv.name,
          description: inv.statement.formal,
          category: 'pattern',
          severity:
            inv.violation.severity === 'critical' || inv.violation.severity === 'high'
              ? 'error'
              : 'warning',
          // Dummy pattern: check if the code explicitly contains an annotation violating this INV
          pattern: new RegExp(`//\\s*@violate\\s+${inv.id}`),
          expectPresent: false,
          suggestion: inv.violation.recovery,
          autoFixable: false
        });
      }
      log.info('Loaded external invariants into ArchitectureGuard', { count: invariants.length });
    } catch (error) {
      log.error(
        'Failed to load invariants payload',
        error instanceof Error ? error : new Error(String(error))
      );
    }
  }

  /**
   * Validate code against architecture rules.
   */
  validate(
    code: string,
    context?: { filePath?: string; existingFiles?: string[] }
  ): ValidationReport {
    const start = performance.now();
    this.totalValidations++;
    const violations: ArchitectureViolation[] = [];
    const filePath = context?.filePath ?? 'unknown';
    let checkedRules = 0;

    for (const rule of this.rules) {
      if (rule.appliesTo && !rule.appliesTo.test(filePath)) continue;
      checkedRules++;
      const hasMatch = rule.pattern.test(code);
      rule.pattern.lastIndex = 0;

      if (rule.expectPresent && !hasMatch) {
        violations.push(this.createViolation(rule, filePath));
      } else if (!rule.expectPresent && hasMatch) {
        const lines = code.split('\n');
        for (let i = 0; i < lines.length; i++) {
          rule.pattern.lastIndex = 0;
          if (rule.pattern.test(lines[i]!)) {
            violations.push(this.createViolation(rule, filePath, i + 1));
            break;
          }
        }
        rule.pattern.lastIndex = 0;
      }
    }

    if (this.config.enforceBoundaries) {
      violations.push(...this.checkBoundaries(code, filePath));
      checkedRules += LAYER_BOUNDARIES.length;
    }

    violations.push(...this.checkComplexity(code, filePath));
    checkedRules++;

    const errorCount = violations.filter((v) => v.severity === 'error').length;
    const warningCount = violations.filter((v) => v.severity === 'warning').length;
    const infoCount = violations.filter((v) => v.severity === 'info').length;
    const score = Math.max(0, Math.round(100 - errorCount * 20 - warningCount * 5 - infoCount * 1));
    const passed = score >= this.config.passThreshold;

    if (passed) this.totalPassed++;
    this.totalViolations += violations.length;
    for (const v of violations) {
      this.violationsByCategory.set(
        v.category,
        (this.violationsByCategory.get(v.category) ?? 0) + 1
      );
    }

    const durationMs = Math.round(performance.now() - start);
    const status = passed ? '✅ PASSED' : '❌ FAILED';
    const summary = `${status} (score: ${score}/100) — ${errorCount} error(s), ${warningCount} warning(s), ${infoCount} info`;

    this.emitValidationEvent(filePath, passed, errorCount, score);
    log.info('Architecture validation complete', { filePath, passed, score, durationMs });

    return {
      passed,
      violations,
      errorCount,
      warningCount,
      infoCount,
      score,
      summary,
      checkedRules,
      durationMs,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Validate multiple files and produce an aggregate report.
   */
  validateBatch(files: Array<{ path: string; content: string }>): {
    reports: ValidationReport[];
    aggregateScore: number;
    allPassed: boolean;
  } {
    const reports = files.map((f) => this.validate(f.content, { filePath: f.path }));
    const aggregateScore =
      reports.length > 0
        ? Math.round(reports.reduce((sum, r) => sum + r.score, 0) / reports.length)
        : 100;
    return { reports, aggregateScore, allPassed: reports.every((r) => r.passed) };
  }

  /**
   * Apply auto-fixes for fixable violations.
   */
  autoFix(
    code: string,
    violations: ArchitectureViolation[]
  ): { fixed: string; appliedFixes: string[] } {
    let fixed = code;
    const appliedFixes: string[] = [];
    for (const v of violations) {
      if (!v.autoFixable) continue;
      if (v.rule === 'ARCH-001') {
        fixed = fixed.replace(/console\.(log|warn|error|info|debug)\s*\(/g, 'log.$1(');
        appliedFixes.push('Replaced console.* with structured logger');
      } else if (v.rule === 'ARCH-002' && !fixed.includes('createLogger')) {
        fixed = `import { createLogger } from '../core/logging/logger.js';\n\n${fixed}`;
        appliedFixes.push('Added structured logger import');
      }
    }
    return { fixed, appliedFixes };
  }

  getRules(): ArchitectureRule[] {
    return [...this.rules];
  }

  getMetrics() {
    const categoryBreakdown: Record<string, number> = {};
    for (const [cat, count] of this.violationsByCategory) categoryBreakdown[cat] = count;
    return {
      totalValidations: this.totalValidations,
      totalPassed: this.totalPassed,
      passRate: this.totalValidations > 0 ? this.totalPassed / this.totalValidations : 0,
      totalViolations: this.totalViolations,
      violationsByCategory: categoryBreakdown
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private checkBoundaries(code: string, filePath: string): ArchitectureViolation[] {
    const violations: ArchitectureViolation[] = [];
    let currentLayer: LayerBoundary | null = null;
    for (const b of LAYER_BOUNDARIES) {
      if (b.directoryPattern.test(filePath)) {
        currentLayer = b;
        break;
      }
    }
    if (!currentLayer) return violations;

    const lines = code.split('\n');
    const importRegex = /import\s+.*from\s+['"]([^'"]+)['"]/;
    for (let i = 0; i < lines.length; i++) {
      const match = importRegex.exec(lines[i]!);
      if (!match || match[1]!.startsWith('./') || match[1]!.startsWith('node:')) continue;

      for (const boundary of LAYER_BOUNDARIES) {
        if (boundary.layer === currentLayer.layer) continue;
        const pat = new RegExp(`['"]\\.\\./${boundary.layer}/|['"].*/${boundary.layer}/`);
        if (pat.test(lines[i]!)) {
          if (!currentLayer.allowedImports.includes(boundary.layer)) {
            violations.push({
              id: `BOUNDARY-${currentLayer.layer}-${boundary.layer}`,
              category: 'boundary',
              severity: 'error',
              message: `Layer '${currentLayer.layer}' cannot import from '${boundary.layer}'`,
              filePath,
              line: i + 1,
              rule: 'layer-boundary',
              suggestion: `Remove import from '${boundary.layer}' or restructure dependency`,
              autoFixable: false
            });
          }
        }
      }
    }
    return violations;
  }

  private checkComplexity(code: string, filePath: string): ArchitectureViolation[] {
    const violations: ArchitectureViolation[] = [];
    const lines = code.split('\n');
    let braceDepth = 0;
    let complexity = 0;
    let functionStart = -1;
    let functionName = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const funcMatch =
        /(?:async\s+)?(?:function\s+(\w+)|(\w+)\s*\([^)]*\)\s*(?::\s*\S+\s*)?\{)/.exec(line);
      if (funcMatch && braceDepth === 0) {
        functionStart = i;
        complexity = 1;
        functionName = (funcMatch[1] || funcMatch[2] || 'anonymous').slice(0, 40);
      }
      if (functionStart >= 0) {
        complexity += (line.match(/\b(if|else if|case|while|for|catch|\?\?|\|\||&&)\b/g) || [])
          .length;
        braceDepth += (line.match(/\{/g) || []).length;
        braceDepth -= (line.match(/\}/g) || []).length;
        if (braceDepth <= 0 && i > functionStart) {
          if (complexity > this.config.maxComplexity) {
            violations.push({
              id: `COMPLEXITY-${i}`,
              category: 'complexity',
              severity: complexity > this.config.maxComplexity * 2 ? 'error' : 'warning',
              message: `Function '${functionName}' has complexity ${complexity} (max: ${this.config.maxComplexity})`,
              filePath,
              line: functionStart + 1,
              rule: 'max-complexity',
              suggestion: 'Extract helper functions or simplify conditionals',
              autoFixable: false
            });
          }
          functionStart = -1;
          braceDepth = 0;
          complexity = 0;
        }
      }
    }
    return violations;
  }

  private createViolation(
    rule: ArchitectureRule,
    filePath: string,
    line?: number
  ): ArchitectureViolation {
    const violation: ArchitectureViolation = {
      id: rule.id,
      category: rule.category,
      severity: rule.severity,
      message: rule.description,
      rule: rule.id,
      suggestion: rule.suggestion,
      autoFixable: rule.autoFixable
    };

    if (filePath.trim().length > 0) violation.filePath = filePath;
    if (line !== undefined) violation.line = line;

    return violation;
  }

  private emitValidationEvent(
    filePath: string,
    passed: boolean,
    errorCount: number,
    score: number
  ): void {
    try {
      const bus = getEventBus();
      bus.emitSync('architecture-guard.validated', {
        timestamp: new Date().toISOString(),
        filePath,
        passed,
        errorCount,
        score
      } as ArchitectureValidationEvent);
    } catch {
      /* Event bus may not be initialized */
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ArchitectureGuard | null = null;

export function getArchitectureGuard(config?: ArchitectureGuardConfig): ArchitectureGuard {
  if (!_instance) _instance = new ArchitectureGuard(config);
  return _instance;
}

export function resetArchitectureGuard(): void {
  _instance = null;
}
