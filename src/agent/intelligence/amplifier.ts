/**
 * Agent Intelligence Amplifier — Meta-cognitive layer that enhances agent capabilities.
 *
 * Features:
 *   - Pattern recognition across past executions
 *   - Strategy selection based on task characteristics
 *   - Confidence calibration
 *   - Error pattern detection
 *   - Architecture convention enforcement
 *   - Performance prediction
 *   - Token optimization
 *   - Quality score prediction
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TaskComplexity = 'trivial' | 'simple' | 'moderate' | 'complex' | 'extreme';
export type GenerationStrategy = 'scaffold' | 'incremental' | 'refactor' | 'test_driven' | 'full_module';

export interface TaskAnalysis {
  requirement: string;
  complexity: TaskComplexity;
  estimatedTokens: number;
  estimatedTimeMs: number;
  suggestedStrategy: GenerationStrategy;
  riskFactors: RiskFactor[];
  requiredCapabilities: string[];
  similarPastTasks: PastTaskReference[];
  confidenceScore: number;
  recommendations: string[];
}

export interface RiskFactor {
  category: string;
  description: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  mitigation: string;
}

export interface PastTaskReference {
  taskId: string;
  requirement: string;
  outcome: 'success' | 'partial' | 'failure';
  qualityScore: number;
  tokensUsed: number;
  similarity: number;
}

export interface IntelligenceMetrics {
  totalAnalyses: number;
  avgAccuracy: number;
  strategyDistribution: Record<GenerationStrategy, number>;
  complexityDistribution: Record<TaskComplexity, number>;
  avgConfidenceScore: number;
  patternLibrarySize: number;
  tokenSavingsPercent: number;
}

export interface PatternEntry {
  id: string;
  pattern: string;
  category: string;
  frequency: number;
  lastSeenAt: string;
  successRate: number;
  avgTokensUsed: number;
  context: Record<string, unknown>;
}

export interface ConventionViolation {
  rule: string;
  description: string;
  severity: 'warning' | 'error';
  location?: string;
  suggestion: string;
}

export interface TokenOptimizationPlan {
  originalEstimate: number;
  optimizedEstimate: number;
  savingsPercent: number;
  techniques: TokenSavingTechnique[];
}

export interface TokenSavingTechnique {
  name: string;
  description: string;
  savingsPercent: number;
  applicable: boolean;
}

// ---------------------------------------------------------------------------
// Intelligence Amplifier
// ---------------------------------------------------------------------------

let patternIdCounter = 0;

export class AgentIntelligenceAmplifier {
  private patterns = new Map<string, PatternEntry>();
  private pastTasks: PastTaskReference[] = [];
  private conventionRules: Array<{
    name: string;
    check: (code: string) => ConventionViolation[];
  }> = [];
  private totalAnalyses = 0;
  private accuracyScores: number[] = [];

  constructor() {
    this.registerDefaultConventions();
  }

  // -------------------------------------------------------------------------
  // Task analysis
  // -------------------------------------------------------------------------

  analyzeTask(requirement: string, context?: {
    language?: string;
    existingFiles?: string[];
    projectSize?: number;
  }): TaskAnalysis {
    this.totalAnalyses++;

    const complexity = this.assessComplexity(requirement, context);
    const strategy = this.selectStrategy(requirement, complexity, context);
    const risks = this.identifyRisks(requirement, complexity);
    const capabilities = this.identifyRequiredCapabilities(requirement);
    const similar = this.findSimilarPastTasks(requirement);
    const tokenEstimate = this.estimateTokens(requirement, complexity);
    const timeEstimate = this.estimateTime(complexity, tokenEstimate);
    const confidence = this.calibrateConfidence(complexity, similar);

    const recommendations = this.generateRecommendations(
      requirement,
      complexity,
      strategy,
      risks,
      similar,
    );

    return {
      requirement,
      complexity,
      estimatedTokens: tokenEstimate,
      estimatedTimeMs: timeEstimate,
      suggestedStrategy: strategy,
      riskFactors: risks,
      requiredCapabilities: capabilities,
      similarPastTasks: similar.slice(0, 5),
      confidenceScore: confidence,
      recommendations,
    };
  }

  // -------------------------------------------------------------------------
  // Complexity assessment
  // -------------------------------------------------------------------------

  private assessComplexity(
    requirement: string,
    context?: { language?: string; existingFiles?: string[]; projectSize?: number },
  ): TaskComplexity {
    let score = 0;
    const words = requirement.toLowerCase().split(/\s+/);
    const wordCount = words.length;

    // Length-based scoring
    if (wordCount < 10) score += 1;
    else if (wordCount < 30) score += 2;
    else if (wordCount < 60) score += 3;
    else if (wordCount < 100) score += 4;
    else score += 5;

    // Keyword complexity signals
    const complexKeywords = [
      'database', 'migration', 'authentication', 'authorization',
      'encryption', 'real-time', 'websocket', 'microservice',
      'distributed', 'concurrent', 'transaction', 'rollback',
      'streaming', 'multi-tenant', 'sharding', 'replication',
    ];
    const simpleKeywords = [
      'add', 'create', 'simple', 'basic', 'update', 'fix', 'rename',
    ];

    for (const kw of complexKeywords) {
      if (words.includes(kw)) score += 1;
    }
    for (const kw of simpleKeywords) {
      if (words.includes(kw)) score -= 0.5;
    }

    // Context scoring
    if (context?.existingFiles && context.existingFiles.length > 50) score += 1;
    if (context?.projectSize && context.projectSize > 100_000) score += 1;

    // Multiple file signals
    if (/and\s/.test(requirement)) score += 0.5;
    if (/integration|connect|wire/.test(requirement)) score += 1;

    if (score <= 1) return 'trivial';
    if (score <= 3) return 'simple';
    if (score <= 5) return 'moderate';
    if (score <= 8) return 'complex';
    return 'extreme';
  }

  // -------------------------------------------------------------------------
  // Strategy selection
  // -------------------------------------------------------------------------

  private selectStrategy(
    requirement: string,
    complexity: TaskComplexity,
    context?: { existingFiles?: string[] },
  ): GenerationStrategy {
    const lower = requirement.toLowerCase();

    // Test-driven for test requests
    if (/test|spec|assert|expect/.test(lower)) return 'test_driven';

    // Refactor for existing code modifications
    if (/refactor|restructure|reorganize|simplify|optimize/.test(lower)) return 'refactor';

    // Scaffold for new projects/modules
    if (/new\s+(project|module|service|app)|scaffold|bootstrap/.test(lower)) return 'scaffold';

    // Full module for complex, self-contained features
    if (complexity === 'complex' || complexity === 'extreme') return 'full_module';

    // Incremental for additions to existing code
    if (context?.existingFiles && context.existingFiles.length > 0) return 'incremental';

    return 'scaffold';
  }

  // -------------------------------------------------------------------------
  // Risk identification
  // -------------------------------------------------------------------------

  private identifyRisks(
    requirement: string,
    complexity: TaskComplexity,
  ): RiskFactor[] {
    const risks: RiskFactor[] = [];
    const lower = requirement.toLowerCase();

    if (complexity === 'extreme') {
      risks.push({
        category: 'complexity',
        description: 'Task complexity is extreme — may need decomposition',
        severity: 'high',
        mitigation: 'Break into smaller, independent subtasks',
      });
    }

    if (/database|sql|migration/.test(lower)) {
      risks.push({
        category: 'data_integrity',
        description: 'Database changes risk data corruption',
        severity: 'high',
        mitigation: 'Use transactions and write migration rollback scripts',
      });
    }

    if (/auth|password|token|secret/.test(lower)) {
      risks.push({
        category: 'security',
        description: 'Security-sensitive code requires extra review',
        severity: 'critical',
        mitigation: 'Follow OWASP guidelines, use established libraries',
      });
    }

    if (/performance|optimize|scale/.test(lower)) {
      risks.push({
        category: 'performance',
        description: 'Performance optimization may have unintended side effects',
        severity: 'medium',
        mitigation: 'Benchmark before and after, add regression tests',
      });
    }

    if (/delete|remove|drop|destroy/.test(lower)) {
      risks.push({
        category: 'destructive',
        description: 'Destructive operation detected',
        severity: 'high',
        mitigation: 'Add confirmation steps and soft-delete patterns',
      });
    }

    if (/concurrent|parallel|async|thread/.test(lower)) {
      risks.push({
        category: 'concurrency',
        description: 'Concurrency issues like race conditions possible',
        severity: 'medium',
        mitigation: 'Use proper synchronization primitives and locks',
      });
    }

    return risks;
  }

  // -------------------------------------------------------------------------
  // Capability identification
  // -------------------------------------------------------------------------

  private identifyRequiredCapabilities(requirement: string): string[] {
    const caps: string[] = [];
    const lower = requirement.toLowerCase();

    const capMap: Record<string, string[]> = {
      'file_system': ['file', 'read', 'write', 'directory', 'path'],
      'network': ['http', 'api', 'request', 'fetch', 'endpoint'],
      'database': ['database', 'sql', 'query', 'table', 'migration'],
      'authentication': ['auth', 'login', 'password', 'jwt', 'session'],
      'code_generation': ['generate', 'template', 'scaffold', 'create module'],
      'testing': ['test', 'assert', 'mock', 'fixture', 'coverage'],
      'code_analysis': ['analyze', 'lint', 'validate', 'check', 'review'],
      'refactoring': ['refactor', 'restructure', 'rename', 'extract'],
    };

    for (const [cap, keywords] of Object.entries(capMap)) {
      if (keywords.some((kw) => lower.includes(kw))) {
        caps.push(cap);
      }
    }

    return caps;
  }

  // -------------------------------------------------------------------------
  // Pattern matching (past tasks)
  // -------------------------------------------------------------------------

  recordTaskOutcome(task: PastTaskReference): void {
    this.pastTasks.push(task);
    // Keep only the last 1000 tasks
    if (this.pastTasks.length > 1000) {
      this.pastTasks.splice(0, this.pastTasks.length - 1000);
    }
  }

  private findSimilarPastTasks(requirement: string): PastTaskReference[] {
    const reqWords = new Set(requirement.toLowerCase().split(/\s+/));

    return this.pastTasks
      .map((task) => {
        const taskWords = new Set(task.requirement.toLowerCase().split(/\s+/));
        const intersection = [...reqWords].filter((w) => taskWords.has(w));
        const union = new Set([...reqWords, ...taskWords]);
        const similarity =
          union.size > 0 ? intersection.length / union.size : 0;
        return { ...task, similarity };
      })
      .filter((t) => t.similarity > 0.15)
      .sort((a, b) => b.similarity - a.similarity);
  }

  // -------------------------------------------------------------------------
  // Token optimization
  // -------------------------------------------------------------------------

  optimizeTokenUsage(
    requirement: string,
    complexity: TaskComplexity,
  ): TokenOptimizationPlan {
    const originalEstimate = this.estimateTokens(requirement, complexity);

    const techniques: TokenSavingTechnique[] = [
      {
        name: 'context_pruning',
        description: 'Remove irrelevant context from prompts',
        savingsPercent: 15,
        applicable: requirement.length > 200,
      },
      {
        name: 'template_reuse',
        description: 'Reuse boilerplate from templates instead of generating',
        savingsPercent: 20,
        applicable: complexity !== 'extreme',
      },
      {
        name: 'incremental_generation',
        description: 'Generate in small chunks instead of all at once',
        savingsPercent: 10,
        applicable: complexity === 'complex' || complexity === 'extreme',
      },
      {
        name: 'cached_responses',
        description: 'Use cached fragments from similar past tasks',
        savingsPercent: 25,
        applicable: this.findSimilarPastTasks(requirement).length > 0,
      },
      {
        name: 'compressed_context',
        description: 'Summarize file context instead of including full content',
        savingsPercent: 30,
        applicable: true,
      },
    ];

    const applicableTechniques = techniques.filter((t) => t.applicable);
    const totalSavings = Math.min(
      60,
      applicableTechniques.reduce((s, t) => s + t.savingsPercent, 0),
    );
    const optimizedEstimate = Math.round(
      originalEstimate * (1 - totalSavings / 100),
    );

    return {
      originalEstimate,
      optimizedEstimate,
      savingsPercent: totalSavings,
      techniques,
    };
  }

  private estimateTokens(requirement: string, complexity: TaskComplexity): number {
    const baseTokens: Record<TaskComplexity, number> = {
      trivial: 1_000,
      simple: 5_000,
      moderate: 15_000,
      complex: 40_000,
      extreme: 80_000,
    };
    const base = baseTokens[complexity];
    const lengthFactor = 1 + (requirement.length / 1000) * 0.1;
    return Math.round(base * lengthFactor);
  }

  private estimateTime(complexity: TaskComplexity, tokens: number): number {
    const baseMs: Record<TaskComplexity, number> = {
      trivial: 2_000,
      simple: 10_000,
      moderate: 30_000,
      complex: 90_000,
      extreme: 180_000,
    };
    return baseMs[complexity] + Math.round(tokens * 0.5);
  }

  // -------------------------------------------------------------------------
  // Confidence calibration
  // -------------------------------------------------------------------------

  private calibrateConfidence(
    complexity: TaskComplexity,
    similar: PastTaskReference[],
  ): number {
    // Base confidence by complexity
    const baseConfidence: Record<TaskComplexity, number> = {
      trivial: 95,
      simple: 85,
      moderate: 70,
      complex: 55,
      extreme: 35,
    };

    let confidence = baseConfidence[complexity];

    // Boost from similar successful tasks
    const successfulSimilar = similar.filter(
      (t) => t.outcome === 'success' && t.similarity > 0.3,
    );
    confidence += Math.min(15, successfulSimilar.length * 3);

    // Reduce from similar failed tasks
    const failedSimilar = similar.filter(
      (t) => t.outcome === 'failure' && t.similarity > 0.3,
    );
    confidence -= failedSimilar.length * 5;

    return Math.max(5, Math.min(99, Math.round(confidence)));
  }

  // -------------------------------------------------------------------------
  // Convention enforcement
  // -------------------------------------------------------------------------

  checkConventions(code: string): ConventionViolation[] {
    const violations: ConventionViolation[] = [];
    for (const rule of this.conventionRules) {
      violations.push(...rule.check(code));
    }
    return violations;
  }

  addConventionRule(
    name: string,
    check: (code: string) => ConventionViolation[],
  ): void {
    this.conventionRules.push({ name, check });
  }

  private registerDefaultConventions(): void {
    // No console.log in production code
    this.conventionRules.push({
      name: 'no-console-log',
      check: (code) => {
        const violations: ConventionViolation[] = [];
        const lines = code.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? '';
          if (/console\.log\(/.test(line) && !/\/\//.test(line)) {
            violations.push({
              rule: 'no-console-log',
              description: 'Use structured logger instead of console.log',
              severity: 'warning',
              location: `line ${i + 1}`,
              suggestion: 'Replace with log.info() or log.debug()',
            });
          }
        }
        return violations;
      },
    });

    // Require JSDoc for exported functions
    this.conventionRules.push({
      name: 'require-jsdoc-exports',
      check: (code) => {
        const violations: ConventionViolation[] = [];
        const lines = code.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? '';
          if (/^export\s+(function|class|const)\s+/.test(line.trim())) {
            const prevLine = i > 0 ? (lines[i - 1] ?? '').trim() : '';
            if (!prevLine.endsWith('*/') && !prevLine.startsWith('//')) {
              violations.push({
                rule: 'require-jsdoc-exports',
                description: 'Exported symbols should have JSDoc comments',
                severity: 'warning',
                location: `line ${i + 1}`,
                suggestion: 'Add /** ... */ comment above the export',
              });
            }
          }
        }
        return violations;
      },
    });

    // No any types
    this.conventionRules.push({
      name: 'no-any-type',
      check: (code) => {
        const violations: ConventionViolation[] = [];
        const lines = code.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? '';
          if (/:\s*any[\s;,)>]/.test(line) && !/eslint-disable/.test(line)) {
            violations.push({
              rule: 'no-any-type',
              description: 'Avoid using `any` type',
              severity: 'error',
              location: `line ${i + 1}`,
              suggestion: 'Use `unknown` or a proper type definition',
            });
          }
        }
        return violations;
      },
    });

    // Error handling pattern
    this.conventionRules.push({
      name: 'proper-error-handling',
      check: (code) => {
        const violations: ConventionViolation[] = [];
        const lines = code.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? '';
          if (/catch\s*\(\s*\w*\s*\)\s*\{/.test(line)) {
            // Check if catch block is empty
            const nextLine = i + 1 < lines.length ? (lines[i + 1] ?? '').trim() : '';
            if (nextLine === '}') {
              violations.push({
                rule: 'proper-error-handling',
                description: 'Empty catch block swallows errors silently',
                severity: 'error',
                location: `line ${i + 1}`,
                suggestion: 'Log the error or re-throw after handling',
              });
            }
          }
        }
        return violations;
      },
    });
  }

  // -------------------------------------------------------------------------
  // Recommendations
  // -------------------------------------------------------------------------

  private generateRecommendations(
    _requirement: string,
    complexity: TaskComplexity,
    strategy: GenerationStrategy,
    risks: RiskFactor[],
    similar: PastTaskReference[],
  ): string[] {
    const recs: string[] = [];

    if (complexity === 'extreme') {
      recs.push('Consider breaking this into 3-5 smaller, independent tasks');
    }

    if (strategy === 'test_driven') {
      recs.push('Write tests first, then implement — ensures high coverage');
    }

    if (risks.some((r) => r.severity === 'critical')) {
      recs.push('Critical risks detected — requires manual review before merging');
    }

    if (similar.length > 0) {
      const bestSimilar = similar[0];
      if (bestSimilar && bestSimilar.outcome === 'success') {
        recs.push(
          `Similar task succeeded with ${bestSimilar.tokensUsed} tokens — use as reference`,
        );
      } else if (bestSimilar && bestSimilar.outcome === 'failure') {
        recs.push(
          'Similar past task failed — review failure patterns before proceeding',
        );
      }
    }

    if (complexity === 'complex' || complexity === 'extreme') {
      recs.push('Enable incremental generation with checkpoints');
      recs.push('Set up architecture guard to validate structure after generation');
    }

    return recs;
  }

  // -------------------------------------------------------------------------
  // Pattern library
  // -------------------------------------------------------------------------

  addPattern(pattern: Omit<PatternEntry, 'id' | 'frequency' | 'lastSeenAt'>): string {
    const id = `pat_${(++patternIdCounter).toString(36)}`;
    this.patterns.set(id, {
      ...pattern,
      id,
      frequency: 1,
      lastSeenAt: new Date().toISOString(),
    });
    return id;
  }

  recordPatternUsage(patternId: string): void {
    const pattern = this.patterns.get(patternId);
    if (pattern) {
      pattern.frequency++;
      pattern.lastSeenAt = new Date().toISOString();
    }
  }

  getTopPatterns(limit = 20): PatternEntry[] {
    return [...this.patterns.values()]
      .sort((a, b) => b.frequency - a.frequency)
      .slice(0, limit);
  }

  // -------------------------------------------------------------------------
  // Metrics
  // -------------------------------------------------------------------------

  recordAccuracy(actual: number, predicted: number): void {
    const accuracy =
      predicted > 0 ? 1 - Math.abs(actual - predicted) / predicted : 0;
    this.accuracyScores.push(accuracy);
  }

  getMetrics(): IntelligenceMetrics {
    const strategyDist: Record<GenerationStrategy, number> = {
      scaffold: 0,
      incremental: 0,
      refactor: 0,
      test_driven: 0,
      full_module: 0,
    };

    const complexityDist: Record<TaskComplexity, number> = {
      trivial: 0,
      simple: 0,
      moderate: 0,
      complex: 0,
      extreme: 0,
    };

    // Count from past tasks (simplified)
    for (const task of this.pastTasks) {
      const analysis = this.analyzeTask(task.requirement);
      strategyDist[analysis.suggestedStrategy]++;
      complexityDist[analysis.complexity]++;
    }

    const avgAccuracy =
      this.accuracyScores.length > 0
        ? this.accuracyScores.reduce((a, b) => a + b, 0) /
          this.accuracyScores.length
        : 0;

    const avgConfidence =
      this.pastTasks.length > 0
        ? this.pastTasks.reduce((s, t) => s + t.qualityScore, 0) /
          this.pastTasks.length
        : 0;

    return {
      totalAnalyses: this.totalAnalyses,
      avgAccuracy: Math.round(avgAccuracy * 100) / 100,
      strategyDistribution: strategyDist,
      complexityDistribution: complexityDist,
      avgConfidenceScore: Math.round(avgConfidence * 100) / 100,
      patternLibrarySize: this.patterns.size,
      tokenSavingsPercent: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let amplifier: AgentIntelligenceAmplifier | null = null;

export function getIntelligenceAmplifier(): AgentIntelligenceAmplifier {
  if (!amplifier) {
    amplifier = new AgentIntelligenceAmplifier();
  }
  return amplifier;
}
