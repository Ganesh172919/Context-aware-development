/**
 * Intelligent Task Planner — Advanced AI-powered task planning and scheduling.
 *
 * Takes high-level user requirements and produces optimal execution plans
 * with resource estimation, risk assessment, and parallelism optimization.
 *
 * Features:
 *   - Requirement analysis and disambiguation
 *   - Multi-strategy plan generation (conservative, balanced, aggressive)
 *   - Dependency graph with critical path analysis
 *   - Resource estimation (tokens, time, API calls)
 *   - Risk scoring and mitigation suggestions
 *   - Parallelism optimization for independent tasks
 *   - Plan revision based on execution feedback
 *   - Historical learning from past executions
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('intelligent-planner');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PlanStrategy = 'conservative' | 'balanced' | 'aggressive';
export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';
export type TaskComplexity = 'trivial' | 'simple' | 'moderate' | 'complex' | 'very_complex';
export type RiskLevel = 'minimal' | 'low' | 'medium' | 'high' | 'critical';

export interface PlanRequest {
  requirement: string;
  strategy?: PlanStrategy;
  constraints?: PlanConstraints;
  context?: PlanContext;
}

export interface PlanConstraints {
  maxTokenBudget?: number;
  maxTimeBudgetMs?: number;
  maxIterations?: number;
  requiredQualityScore?: number;
  allowedToolCategories?: string[];
  blockedTools?: string[];
  targetLanguage?: string;
  targetFramework?: string;
}

export interface PlanContext {
  existingFiles?: string[];
  projectLanguage?: string;
  projectFramework?: string;
  patterns?: string[];
  previousPlans?: PlanSummary[];
  userPreferences?: Record<string, string>;
}

export interface ExecutionPlan {
  id: string;
  requirement: string;
  strategy: PlanStrategy;
  phases: PlanPhase[];
  criticalPath: string[];
  estimatedResources: ResourceEstimate;
  riskAssessment: RiskAssessment;
  parallelizableGroups: string[][];
  metadata: PlanMetadata;
  createdAt: string;
  revisedAt?: string;
  revisionCount: number;
}

export interface PlanPhase {
  id: string;
  name: string;
  description: string;
  tasks: PlanTask[];
  gateCondition?: string;
  estimatedDurationMs: number;
  order: number;
}

export interface PlanTask {
  id: string;
  title: string;
  description: string;
  type: 'analysis' | 'design' | 'implementation' | 'testing' | 'validation' | 'documentation' | 'deployment';
  priority: TaskPriority;
  complexity: TaskComplexity;
  dependencies: string[];
  estimatedTokens: number;
  estimatedDurationMs: number;
  requiredTools: string[];
  affectedFiles: string[];
  acceptanceCriteria: string[];
  rollbackStrategy?: string;
  riskFactors: string[];
}

export interface ResourceEstimate {
  totalTokens: number;
  totalDurationMs: number;
  totalApiCalls: number;
  totalFiles: number;
  totalLinesOfCode: number;
  estimatedCostCents: number;
  confidencePercent: number;
}

export interface RiskAssessment {
  overallLevel: RiskLevel;
  factors: RiskFactor[];
  mitigations: string[];
  contingencyPlan: string;
}

export interface RiskFactor {
  category: string;
  description: string;
  level: RiskLevel;
  impact: string;
  probability: number;
  mitigation: string;
}

export interface PlanMetadata {
  analysisDepth: number;
  taskCount: number;
  phaseCount: number;
  maxParallelism: number;
  criticalPathLength: number;
  averageComplexity: number;
}

export interface PlanSummary {
  id: string;
  requirement: string;
  strategy: PlanStrategy;
  taskCount: number;
  successRate: number;
  estimatedDurationMs: number;
  actualDurationMs: number;
  estimatedTokens: number;
  actualTokens: number;
}

export interface PlanRevision {
  planId: string;
  reason: string;
  changes: string[];
  previousTaskCount: number;
  newTaskCount: number;
  timestamp: string;
}

// ---------------------------------------------------------------------------
// Complexity estimation
// ---------------------------------------------------------------------------

const COMPLEXITY_TOKEN_MULTIPLIERS: Record<TaskComplexity, number> = {
  trivial: 500, simple: 1500, moderate: 4000, complex: 10000, very_complex: 25000,
};

const COMPLEXITY_DURATION_MS: Record<TaskComplexity, number> = {
  trivial: 2000, simple: 5000, moderate: 15000, complex: 45000, very_complex: 120000,
};

// ---------------------------------------------------------------------------
// Task classification patterns
// ---------------------------------------------------------------------------

const TASK_PATTERNS: Array<{ pattern: RegExp; type: PlanTask['type']; complexity: TaskComplexity; tools: string[] }> = [
  { pattern: /\b(create|add|implement|build|develop)\b.*\b(api|endpoint|route)\b/i, type: 'implementation', complexity: 'moderate', tools: ['file_write', 'file_read'] },
  { pattern: /\b(create|add|implement|build)\b.*\b(component|module|class|service)\b/i, type: 'implementation', complexity: 'moderate', tools: ['file_write', 'file_read', 'search'] },
  { pattern: /\b(test|spec|verify)\b/i, type: 'testing', complexity: 'simple', tools: ['test_runner', 'file_write'] },
  { pattern: /\b(fix|debug|resolve|patch)\b/i, type: 'implementation', complexity: 'complex', tools: ['file_read', 'search', 'file_write'] },
  { pattern: /\b(refactor|restructure|reorganize)\b/i, type: 'implementation', complexity: 'complex', tools: ['file_read', 'search', 'file_write'] },
  { pattern: /\b(analyze|review|audit|assess)\b/i, type: 'analysis', complexity: 'simple', tools: ['file_read', 'search'] },
  { pattern: /\b(document|readme|jsdoc|comment)\b/i, type: 'documentation', complexity: 'simple', tools: ['file_write'] },
  { pattern: /\b(deploy|release|publish)\b/i, type: 'deployment', complexity: 'moderate', tools: ['file_write'] },
  { pattern: /\b(design|architect|plan|blueprint)\b/i, type: 'design', complexity: 'moderate', tools: ['file_read', 'search'] },
  { pattern: /\b(validate|check|lint|format)\b/i, type: 'validation', complexity: 'trivial', tools: ['test_runner'] },
  { pattern: /\b(database|schema|migration|model)\b/i, type: 'implementation', complexity: 'complex', tools: ['file_write', 'file_read'] },
  { pattern: /\b(auth|security|rbac|permission)\b/i, type: 'implementation', complexity: 'complex', tools: ['file_write', 'file_read', 'search'] },
  { pattern: /\b(ui|frontend|dashboard|page|view)\b/i, type: 'implementation', complexity: 'moderate', tools: ['file_write', 'file_read'] },
  { pattern: /\b(integration|connect|webhook|api)\b/i, type: 'implementation', complexity: 'moderate', tools: ['file_write', 'file_read'] },
];

// ---------------------------------------------------------------------------
// Intelligent Task Planner
// ---------------------------------------------------------------------------

export class IntelligentTaskPlanner {
  private readonly planHistory: PlanSummary[] = [];
  private readonly revisions: PlanRevision[] = [];

  // -----------------------------------------------------------------------
  // Plan generation
  // -----------------------------------------------------------------------

  generatePlan(request: PlanRequest): ExecutionPlan {
    const strategy = request.strategy ?? 'balanced';
    const planId = randomUUID();

    log.info('Generating execution plan', {
      planId,
      strategy,
      requirement: request.requirement.slice(0, 100),
    });

    // Step 1: Analyze and decompose requirement
    const rawTasks = this.decomposeRequirement(request.requirement, request.context);

    // Step 2: Classify and estimate each task
    const classifiedTasks = rawTasks.map((t) => this.classifyTask(t, strategy));

    // Step 3: Resolve dependencies between tasks
    this.resolveDependencies(classifiedTasks);

    // Step 4: Apply constraints
    if (request.constraints) {
      this.applyConstraints(classifiedTasks, request.constraints);
    }

    // Step 5: Group into phases
    const phases = this.groupIntoPhases(classifiedTasks);

    // Step 6: Find critical path
    const criticalPath = this.findCriticalPath(classifiedTasks);

    // Step 7: Identify parallelizable groups
    const parallelGroups = this.findParallelizableGroups(classifiedTasks);

    // Step 8: Estimate total resources
    const resources = this.estimateResources(classifiedTasks, strategy);

    // Step 9: Assess risks
    const riskAssessment = this.assessRisks(classifiedTasks, request);

    // Step 10: Build metadata
    const complexities = classifiedTasks.map((t) =>
      Object.keys(COMPLEXITY_TOKEN_MULTIPLIERS).indexOf(t.complexity));
    const avgComplexity = complexities.length > 0
      ? complexities.reduce((a, b) => a + b, 0) / complexities.length : 2;

    const plan: ExecutionPlan = {
      id: planId,
      requirement: request.requirement,
      strategy,
      phases,
      criticalPath,
      estimatedResources: resources,
      riskAssessment,
      parallelizableGroups: parallelGroups,
      metadata: {
        analysisDepth: Math.min(10, rawTasks.length),
        taskCount: classifiedTasks.length,
        phaseCount: phases.length,
        maxParallelism: Math.max(1, ...parallelGroups.map((g) => g.length)),
        criticalPathLength: criticalPath.length,
        averageComplexity: Math.round(avgComplexity * 100) / 100,
      },
      createdAt: new Date().toISOString(),
      revisionCount: 0,
    };

    log.info('Execution plan generated', {
      planId,
      tasks: classifiedTasks.length,
      phases: phases.length,
      estimatedTokens: resources.totalTokens,
      riskLevel: riskAssessment.overallLevel,
    });

    return plan;
  }

  // -----------------------------------------------------------------------
  // Requirement decomposition
  // -----------------------------------------------------------------------

  private decomposeRequirement(requirement: string, context?: PlanContext): Array<{
    title: string;
    description: string;
    affectedFiles: string[];
  }> {
    const tasks: Array<{ title: string; description: string; affectedFiles: string[] }> = [];

    // Split by sentences, bullets, or numbered items
    const segments = requirement
      .split(/(?:\n[-•*]\s*|\n\d+\.\s*|[.;]\s+)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10);

    if (segments.length === 0) {
      segments.push(requirement);
    }

    // For each segment, create a task
    for (const segment of segments) {
      const files = this.inferAffectedFiles(segment, context);

      tasks.push({
        title: this.generateTaskTitle(segment),
        description: segment,
        affectedFiles: files,
      });
    }

    // Always add validation and testing tasks
    if (tasks.length > 0 && !tasks.some((t) => /test|verify/i.test(t.title))) {
      tasks.push({
        title: 'Run validation and tests',
        description: 'Validate all changes against project standards and run test suite',
        affectedFiles: [],
      });
    }

    return tasks;
  }

  private generateTaskTitle(segment: string): string {
    // Extract first meaningful phrase (up to 60 chars)
    const cleaned = segment.replace(/\s+/g, ' ').trim();
    if (cleaned.length <= 60) return cleaned;
    return cleaned.slice(0, 57) + '...';
  }

  private inferAffectedFiles(segment: string, context?: PlanContext): string[] {
    const files: string[] = [];

    // Look for file path patterns in the segment
    const filePatterns = segment.match(/[\w/.-]+\.(ts|js|py|json|yaml|yml|tsx|jsx|css|html)/gi);
    if (filePatterns) files.push(...filePatterns);

    // Match against existing files
    if (context?.existingFiles) {
      const keywords = segment.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
      for (const file of context.existingFiles) {
        const fileLower = file.toLowerCase();
        if (keywords.some((k) => fileLower.includes(k))) {
          files.push(file);
        }
      }
    }

    return [...new Set(files)].slice(0, 10);
  }

  // -----------------------------------------------------------------------
  // Task classification
  // -----------------------------------------------------------------------

  private classifyTask(raw: { title: string; description: string; affectedFiles: string[] }, strategy: PlanStrategy): PlanTask {
    const combined = `${raw.title} ${raw.description}`.toLowerCase();

    let type: PlanTask['type'] = 'implementation';
    let complexity: TaskComplexity = 'moderate';
    let tools: string[] = ['file_read', 'file_write'];

    for (const pattern of TASK_PATTERNS) {
      if (pattern.pattern.test(combined)) {
        type = pattern.type;
        complexity = pattern.complexity;
        tools = pattern.tools;
        break;
      }
    }

    // Adjust complexity based on strategy
    if (strategy === 'conservative' && complexity === 'very_complex') complexity = 'complex';
    if (strategy === 'aggressive' && complexity === 'trivial') complexity = 'simple';

    const priority = this.inferPriority(combined, type);

    return {
      id: randomUUID(),
      title: raw.title,
      description: raw.description,
      type,
      priority,
      complexity,
      dependencies: [],
      estimatedTokens: COMPLEXITY_TOKEN_MULTIPLIERS[complexity],
      estimatedDurationMs: COMPLEXITY_DURATION_MS[complexity],
      requiredTools: tools,
      affectedFiles: raw.affectedFiles,
      acceptanceCriteria: this.generateAcceptanceCriteria(type, raw.description),
      riskFactors: this.identifyRiskFactors(type, complexity, raw.description),
    };
  }

  private inferPriority(text: string, type: PlanTask['type']): TaskPriority {
    if (/critical|urgent|security|vulnerability/i.test(text)) return 'critical';
    if (/important|required|must|blocking/i.test(text)) return 'high';
    if (type === 'testing' || type === 'documentation') return 'medium';
    return 'medium';
  }

  private generateAcceptanceCriteria(type: PlanTask['type'], description: string): string[] {
    const criteria: string[] = [];

    switch (type) {
      case 'implementation':
        criteria.push('Code compiles without errors');
        criteria.push('Follows project coding standards');
        criteria.push('No regression in existing tests');
        break;
      case 'testing':
        criteria.push('All new tests pass');
        criteria.push('Coverage does not decrease');
        break;
      case 'validation':
        criteria.push('All validation checks pass');
        break;
      case 'documentation':
        criteria.push('Documentation is accurate and complete');
        break;
      case 'deployment':
        criteria.push('Deployment completes successfully');
        criteria.push('Health checks pass post-deployment');
        break;
      default:
        criteria.push('Task objective met');
    }

    // Add description-specific criteria
    if (/api|endpoint/i.test(description)) criteria.push('API returns correct response codes');
    if (/auth/i.test(description)) criteria.push('Authentication/authorization working correctly');
    if (/database/i.test(description)) criteria.push('Data integrity maintained');

    return criteria;
  }

  private identifyRiskFactors(type: PlanTask['type'], complexity: TaskComplexity, description: string): string[] {
    const risks: string[] = [];

    if (complexity === 'very_complex' || complexity === 'complex') {
      risks.push('High complexity may require multiple iterations');
    }
    if (/database|migration/i.test(description)) {
      risks.push('Data migration risks — potential data loss');
    }
    if (/auth|security/i.test(description)) {
      risks.push('Security-sensitive changes require extra validation');
    }
    if (/breaking|backward/i.test(description)) {
      risks.push('Potential breaking changes for existing users');
    }
    if (type === 'deployment') {
      risks.push('Deployment failure may cause downtime');
    }

    return risks;
  }

  // -----------------------------------------------------------------------
  // Dependency resolution
  // -----------------------------------------------------------------------

  private resolveDependencies(tasks: PlanTask[]): void {
    const taskIndex = new Map(tasks.map((t) => [t.id, t]));

    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i]!;

      // Design before implementation
      if (task.type === 'implementation') {
        const designTask = tasks.find((t, j) => j < i && t.type === 'design');
        if (designTask) task.dependencies.push(designTask.id);
      }

      // Implementation before testing
      if (task.type === 'testing') {
        const implTasks = tasks.filter((t) => t.type === 'implementation');
        for (const impl of implTasks) {
          task.dependencies.push(impl.id);
        }
      }

      // Testing before deployment
      if (task.type === 'deployment') {
        const testTasks = tasks.filter((t) => t.type === 'testing' || t.type === 'validation');
        for (const test of testTasks) {
          task.dependencies.push(test.id);
        }
      }

      // File-based dependencies
      for (let j = 0; j < i; j++) {
        const earlier = tasks[j]!;
        if (earlier.id === task.id) continue;

        const sharedFiles = task.affectedFiles.filter((f) => earlier.affectedFiles.includes(f));
        if (sharedFiles.length > 0 && !task.dependencies.includes(earlier.id)) {
          task.dependencies.push(earlier.id);
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // Phase grouping
  // -----------------------------------------------------------------------

  private groupIntoPhases(tasks: PlanTask[]): PlanPhase[] {
    const phases: PlanPhase[] = [];
    const phaseMap: Record<string, PlanTask[]> = {
      'Analysis & Design': [],
      'Core Implementation': [],
      'Testing & Validation': [],
      'Documentation & Deployment': [],
    };

    for (const task of tasks) {
      switch (task.type) {
        case 'analysis': case 'design':
          phaseMap['Analysis & Design']!.push(task); break;
        case 'implementation':
          phaseMap['Core Implementation']!.push(task); break;
        case 'testing': case 'validation':
          phaseMap['Testing & Validation']!.push(task); break;
        case 'documentation': case 'deployment':
          phaseMap['Documentation & Deployment']!.push(task); break;
      }
    }

    let order = 0;
    for (const [name, phaseTasks] of Object.entries(phaseMap)) {
      if (phaseTasks.length === 0) continue;

      phases.push({
        id: randomUUID(),
        name,
        description: `Phase ${order + 1}: ${name}`,
        tasks: phaseTasks,
        estimatedDurationMs: phaseTasks.reduce((s, t) => s + t.estimatedDurationMs, 0),
        order: order++,
      });
    }

    return phases;
  }

  // -----------------------------------------------------------------------
  // Critical path analysis
  // -----------------------------------------------------------------------

  private findCriticalPath(tasks: PlanTask[]): string[] {
    // Simple critical path: longest dependency chain
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const memo = new Map<string, number>();

    function longestPath(taskId: string): number {
      if (memo.has(taskId)) return memo.get(taskId)!;
      const task = taskMap.get(taskId);
      if (!task) return 0;

      let maxDep = 0;
      for (const depId of task.dependencies) {
        maxDep = Math.max(maxDep, longestPath(depId));
      }

      const total = task.estimatedDurationMs + maxDep;
      memo.set(taskId, total);
      return total;
    }

    // Find the task with longest path
    let maxPath = 0;
    let maxTaskId = '';
    for (const task of tasks) {
      const pathLen = longestPath(task.id);
      if (pathLen > maxPath) {
        maxPath = pathLen;
        maxTaskId = task.id;
      }
    }

    // Trace back the critical path
    const path: string[] = [];
    let current = maxTaskId;
    while (current) {
      path.unshift(current);
      const task = taskMap.get(current);
      if (!task || task.dependencies.length === 0) break;

      let maxDep = '';
      let maxDepLen = 0;
      for (const depId of task.dependencies) {
        const len = memo.get(depId) ?? 0;
        if (len > maxDepLen) {
          maxDepLen = len;
          maxDep = depId;
        }
      }
      current = maxDep;
    }

    return path;
  }

  // -----------------------------------------------------------------------
  // Parallelism detection
  // -----------------------------------------------------------------------

  private findParallelizableGroups(tasks: PlanTask[]): string[][] {
    const groups: string[][] = [];
    const taskSet = new Set(tasks.map((t) => t.id));
    const processed = new Set<string>();

    for (const task of tasks) {
      if (processed.has(task.id)) continue;

      const group = [task.id];
      processed.add(task.id);

      for (const other of tasks) {
        if (processed.has(other.id)) continue;
        if (other.id === task.id) continue;

        // Two tasks are parallelizable if neither depends on the other
        const taskDeps = new Set(task.dependencies);
        const otherDeps = new Set(other.dependencies);

        if (!taskDeps.has(other.id) && !otherDeps.has(task.id)) {
          // Also check no shared affected files
          const shared = task.affectedFiles.filter((f) => other.affectedFiles.includes(f));
          if (shared.length === 0) {
            group.push(other.id);
            processed.add(other.id);
          }
        }
      }

      if (group.length > 1) groups.push(group);
    }

    return groups;
  }

  // -----------------------------------------------------------------------
  // Resource estimation
  // -----------------------------------------------------------------------

  private estimateResources(tasks: PlanTask[], strategy: PlanStrategy): ResourceEstimate {
    const strategyMultipliers: Record<PlanStrategy, number> = {
      conservative: 1.5, balanced: 1.0, aggressive: 0.7,
    };
    const mult = strategyMultipliers[strategy];

    const totalTokens = Math.round(tasks.reduce((s, t) => s + t.estimatedTokens, 0) * mult);
    const totalDurationMs = Math.round(tasks.reduce((s, t) => s + t.estimatedDurationMs, 0) * mult);
    const totalApiCalls = tasks.reduce((s, t) => s + t.requiredTools.length, 0);
    const totalFiles = new Set(tasks.flatMap((t) => t.affectedFiles)).size;

    // Rough LOC estimate based on complexity
    const locPerComplexity: Record<TaskComplexity, number> = {
      trivial: 10, simple: 50, moderate: 150, complex: 400, very_complex: 1000,
    };
    const totalLoc = tasks.reduce((s, t) => s + (locPerComplexity[t.complexity] ?? 100), 0);

    // Cost estimate: ~$0.01 per 1000 tokens
    const estimatedCostCents = Math.round(totalTokens / 100);

    // Confidence based on historical accuracy
    const confidence = Math.min(90, 50 + this.planHistory.length * 5);

    return { totalTokens, totalDurationMs, totalApiCalls, totalFiles, totalLinesOfCode: totalLoc, estimatedCostCents, confidencePercent: confidence };
  }

  // -----------------------------------------------------------------------
  // Risk assessment
  // -----------------------------------------------------------------------

  private assessRisks(tasks: PlanTask[], request: PlanRequest): RiskAssessment {
    const factors: RiskFactor[] = [];

    // Complexity risk
    const complexTasks = tasks.filter((t) => t.complexity === 'complex' || t.complexity === 'very_complex');
    if (complexTasks.length > tasks.length * 0.3) {
      factors.push({
        category: 'complexity', description: `${complexTasks.length} of ${tasks.length} tasks are complex`,
        level: 'high', impact: 'May exceed time/token budget', probability: 0.6,
        mitigation: 'Break complex tasks into smaller subtasks',
      });
    }

    // Dependency risk
    const maxDeps = Math.max(...tasks.map((t) => t.dependencies.length));
    if (maxDeps > 3) {
      factors.push({
        category: 'dependencies', description: `Deep dependency chains (max depth: ${maxDeps})`,
        level: 'medium', impact: 'Single task failure may cascade', probability: 0.4,
        mitigation: 'Add fallback/retry logic for dependent tasks',
      });
    }

    // Security risk
    const securityTasks = tasks.filter((t) => t.riskFactors.some((r) => /security/i.test(r)));
    if (securityTasks.length > 0) {
      factors.push({
        category: 'security', description: `${securityTasks.length} tasks involve security-sensitive changes`,
        level: 'high', impact: 'Potential security vulnerabilities', probability: 0.3,
        mitigation: 'Apply extra code review and security validation',
      });
    }

    // Budget risk
    if (request.constraints?.maxTokenBudget) {
      const estimated = tasks.reduce((s, t) => s + t.estimatedTokens, 0);
      if (estimated > request.constraints.maxTokenBudget * 0.8) {
        factors.push({
          category: 'budget', description: 'Estimated token usage close to budget limit',
          level: 'medium', impact: 'May need to reduce scope', probability: 0.5,
          mitigation: 'Prioritize critical tasks; defer non-essential work',
        });
      }
    }

    const levels: Record<RiskLevel, number> = { minimal: 0, low: 1, medium: 2, high: 3, critical: 4 };
    const maxLevel = factors.reduce((max, f) => Math.max(max, levels[f.level] ?? 0), 0);
    const overallLevel = (Object.entries(levels).find(([, v]) => v === maxLevel)?.[0] ?? 'minimal') as RiskLevel;

    return {
      overallLevel,
      factors,
      mitigations: factors.map((f) => f.mitigation),
      contingencyPlan: factors.length > 0
        ? 'Roll back to last known good state; reduce scope to critical tasks only'
        : 'No contingency needed — low risk plan',
    };
  }

  // -----------------------------------------------------------------------
  // Constraints
  // -----------------------------------------------------------------------

  private applyConstraints(tasks: PlanTask[], constraints: PlanConstraints): void {
    // Filter tools
    if (constraints.blockedTools) {
      for (const task of tasks) {
        task.requiredTools = task.requiredTools.filter((t) => !constraints.blockedTools!.includes(t));
      }
    }

    // Cap token estimates
    if (constraints.maxTokenBudget) {
      const total = tasks.reduce((s, t) => s + t.estimatedTokens, 0);
      if (total > constraints.maxTokenBudget) {
        const scale = constraints.maxTokenBudget / total;
        for (const task of tasks) {
          task.estimatedTokens = Math.round(task.estimatedTokens * scale);
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // Plan revision
  // -----------------------------------------------------------------------

  revisePlan(plan: ExecutionPlan, feedback: { failedTasks: string[]; recommendations: string[] }): ExecutionPlan {
    const revision: PlanRevision = {
      planId: plan.id,
      reason: `${feedback.failedTasks.length} tasks failed`,
      changes: feedback.recommendations,
      previousTaskCount: plan.metadata.taskCount,
      newTaskCount: plan.metadata.taskCount,
      timestamp: new Date().toISOString(),
    };

    // Re-estimate failed tasks with increased complexity
    for (const phase of plan.phases) {
      for (const task of phase.tasks) {
        if (feedback.failedTasks.includes(task.id)) {
          const complexityOrder: TaskComplexity[] = ['trivial', 'simple', 'moderate', 'complex', 'very_complex'];
          const idx = complexityOrder.indexOf(task.complexity);
          if (idx < complexityOrder.length - 1) {
            task.complexity = complexityOrder[idx + 1]!;
            task.estimatedTokens = COMPLEXITY_TOKEN_MULTIPLIERS[task.complexity];
            task.estimatedDurationMs = COMPLEXITY_DURATION_MS[task.complexity];
          }
        }
      }
    }

    plan.revisedAt = new Date().toISOString();
    plan.revisionCount++;
    this.revisions.push(revision);

    log.info('Plan revised', { planId: plan.id, revision: plan.revisionCount });
    return plan;
  }

  // -----------------------------------------------------------------------
  // Historical learning
  // -----------------------------------------------------------------------

  recordPlanOutcome(summary: PlanSummary): void {
    this.planHistory.push(summary);
    if (this.planHistory.length > 100) this.planHistory.shift();
  }

  getHistoricalAccuracy(): {
    totalPlans: number;
    avgSuccessRate: number;
    avgTokenAccuracy: number;
    avgDurationAccuracy: number;
  } {
    if (this.planHistory.length === 0) {
      return { totalPlans: 0, avgSuccessRate: 0, avgTokenAccuracy: 0, avgDurationAccuracy: 0 };
    }

    const avgSuccess =
      this.planHistory.reduce((s, p) => s + p.successRate, 0) / this.planHistory.length;

    const clampPct = (value: number): number => Math.max(0, Math.min(100, value));
    const computeAccuracyPct = (estimated: number, actual: number): number => {
      const e = Number(estimated);
      const a = Number(actual);
      if (!Number.isFinite(e) || !Number.isFinite(a) || e <= 0) return 0;
      const diff = Math.abs(a - e);
      return clampPct(100 - (diff / e) * 100);
    };

    const tokenAcc = this.planHistory
      .filter((p) => Number(p.estimatedTokens ?? 0) > 0)
      .map((p) => computeAccuracyPct(p.estimatedTokens, p.actualTokens));
    const durationAcc = this.planHistory
      .filter((p) => Number(p.estimatedDurationMs ?? 0) > 0)
      .map((p) => computeAccuracyPct(p.estimatedDurationMs, p.actualDurationMs));

    const avgTokenAcc =
      tokenAcc.length > 0 ? tokenAcc.reduce((s, v) => s + v, 0) / tokenAcc.length : 0;
    const avgDurationAcc =
      durationAcc.length > 0 ? durationAcc.reduce((s, v) => s + v, 0) / durationAcc.length : 0;

    return {
      totalPlans: this.planHistory.length,
      avgSuccessRate: Math.round(avgSuccess * 100) / 100,
      avgTokenAccuracy: Math.round(avgTokenAcc * 100) / 100,
      avgDurationAccuracy: Math.round(avgDurationAcc * 100) / 100
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _planner: IntelligentTaskPlanner | null = null;

export function getIntelligentPlanner(): IntelligentTaskPlanner {
  if (!_planner) _planner = new IntelligentTaskPlanner();
  return _planner;
}

export function resetIntelligentPlanner(): void { _planner = null; }
