/**
 * Task Decomposer — Intelligent requirement-to-subtask decomposition engine.
 *
 * Breaks high-level user requirements into executable subtask DAGs:
 *   - Dependency-ordered task graphs
 *   - Priority scoring based on complexity and dependencies
 *   - Cycle detection and validation
 *   - Recursive decomposition for complex tasks
 *   - Task estimation (effort, tokens, risk)
 *
 * This is a core component of the autonomous agent pipeline:
 *   User Requirement → TaskDecomposer → SubTask DAG → Orchestrator
 *
 * Usage:
 *   const decomposer = new TaskDecomposer();
 *   const dag = decomposer.decompose('Add JWT authentication to the API');
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('task-decomposer');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TaskType =
  | 'analysis'
  | 'design'
  | 'implementation'
  | 'test'
  | 'refactor'
  | 'documentation'
  | 'review'
  | 'configuration'
  | 'integration';

export type TaskComplexity = 'trivial' | 'simple' | 'moderate' | 'complex' | 'epic';

export type TaskStatus =
  | 'pending'
  | 'ready'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'blocked';

export interface SubTask {
  id: string;
  title: string;
  description: string;
  type: TaskType;
  complexity: TaskComplexity;
  priority: number; // 1 (highest) to 10 (lowest)
  dependencies: string[]; // IDs of tasks that must complete first
  status: TaskStatus;
  estimatedTokens: number; // Estimated LLM tokens needed
  estimatedDurationMs: number;
  riskLevel: number; // 0.0 to 1.0
  tags: string[];
  /** Files this task will likely modify/create. */
  affectedFiles: string[];
  /** Tools needed for this task. */
  requiredTools: string[];
  /** Output from execution (populated after completion). */
  result?: string;
  error?: string;
  actualDurationMs?: number;
  actualTokensUsed?: number;
  startedAt?: string;
  completedAt?: string;
  /** Subtasks (for recursive decomposition). */
  children?: SubTask[];
}

export interface TaskDAG {
  id: string;
  requirement: string;
  tasks: SubTask[];
  createdAt: string;
  totalEstimatedTokens: number;
  totalEstimatedDurationMs: number;
  maxParallelism: number;
  criticalPathLength: number;
  phases: TaskPhase[];
}

export interface TaskPhase {
  name: string;
  description: string;
  tasks: string[]; // Task IDs in this phase
  order: number;
}

export interface DecompositionContext {
  /** Existing files in the project for context. */
  existingFiles?: string[];
  /** Current project language/framework. */
  language?: string;
  /** Architecture patterns to follow. */
  patterns?: string[];
  /** Maximum subtask depth. */
  maxDepth?: number;
  /** Maximum total tasks. */
  maxTasks?: number;
}

export interface DecomposerConfig {
  /** Maximum number of subtasks per decomposition. Default: 20. */
  maxTasks?: number;
  /** Maximum decomposition depth. Default: 3. */
  maxDepth?: number;
  /** Minimum complexity to trigger recursive decomposition. Default: 'complex'. */
  recursionThreshold?: TaskComplexity;
  /** Default token estimate per task. Default: 2000. */
  defaultTokenEstimate?: number;
}

// ---------------------------------------------------------------------------
// Complexity scoring
// ---------------------------------------------------------------------------

const COMPLEXITY_WEIGHTS: Record<TaskComplexity, number> = {
  trivial: 1,
  simple: 2,
  moderate: 4,
  complex: 8,
  epic: 16
};

const COMPLEXITY_TOKEN_ESTIMATES: Record<TaskComplexity, number> = {
  trivial: 500,
  simple: 1_000,
  moderate: 2_500,
  complex: 5_000,
  epic: 10_000
};

const COMPLEXITY_DURATION_ESTIMATES: Record<TaskComplexity, number> = {
  trivial: 5_000, // 5s
  simple: 15_000, // 15s
  moderate: 45_000, // 45s
  complex: 120_000, // 2min
  epic: 300_000 // 5min
};

// ---------------------------------------------------------------------------
// Keyword-based classification patterns
// ---------------------------------------------------------------------------

interface ClassificationPattern {
  keywords: string[];
  type: TaskType;
  complexity: TaskComplexity;
  riskLevel: number;
}

const CLASSIFICATION_PATTERNS: ClassificationPattern[] = [
  {
    keywords: ['analyze', 'investigate', 'research', 'understand', 'study'],
    type: 'analysis',
    complexity: 'simple',
    riskLevel: 0.1
  },
  {
    keywords: ['design', 'architect', 'plan', 'blueprint', 'schema'],
    type: 'design',
    complexity: 'moderate',
    riskLevel: 0.2
  },
  {
    keywords: ['implement', 'build', 'create', 'add', 'develop', 'write'],
    type: 'implementation',
    complexity: 'moderate',
    riskLevel: 0.3
  },
  {
    keywords: ['test', 'verify', 'validate', 'assert', 'check'],
    type: 'test',
    complexity: 'simple',
    riskLevel: 0.1
  },
  {
    keywords: ['refactor', 'restructure', 'optimize', 'improve', 'clean'],
    type: 'refactor',
    complexity: 'moderate',
    riskLevel: 0.4
  },
  {
    keywords: ['document', 'readme', 'jsdoc', 'comment', 'explain'],
    type: 'documentation',
    complexity: 'trivial',
    riskLevel: 0.05
  },
  {
    keywords: ['review', 'audit', 'inspect', 'evaluate'],
    type: 'review',
    complexity: 'simple',
    riskLevel: 0.1
  },
  {
    keywords: ['configure', 'setup', 'install', 'config', 'env'],
    type: 'configuration',
    complexity: 'simple',
    riskLevel: 0.2
  },
  {
    keywords: ['integrate', 'connect', 'wire', 'hook', 'link'],
    type: 'integration',
    complexity: 'complex',
    riskLevel: 0.5
  }
];

// ---------------------------------------------------------------------------
// Task Decomposer implementation
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<DecomposerConfig> = {
  maxTasks: 20,
  maxDepth: 3,
  recursionThreshold: 'complex',
  defaultTokenEstimate: 2_000
};

export class TaskDecomposer {
  private readonly config: Required<DecomposerConfig>;
  private totalDecompositions = 0;
  private totalTasksGenerated = 0;

  constructor(config?: DecomposerConfig) {
    this.config = {
      maxTasks: config?.maxTasks ?? DEFAULT_CONFIG.maxTasks,
      maxDepth: config?.maxDepth ?? DEFAULT_CONFIG.maxDepth,
      recursionThreshold: config?.recursionThreshold ?? DEFAULT_CONFIG.recursionThreshold,
      defaultTokenEstimate: config?.defaultTokenEstimate ?? DEFAULT_CONFIG.defaultTokenEstimate
    };

    log.info('Task decomposer initialized', { config: this.config });
  }

  // -------------------------------------------------------------------------
  // Core decomposition
  // -------------------------------------------------------------------------

  /**
   * Decompose a high-level requirement into a task DAG.
   */
  decompose(requirement: string, context?: DecompositionContext): TaskDAG {
    this.totalDecompositions++;
    const startTime = performance.now();

    log.info('Decomposing requirement', {
      requirement: requirement.slice(0, 100),
      context: context?.language
    });

    // Step 1: Extract key components from requirement
    const components = this.extractComponents(requirement);

    // Step 2: Generate subtasks for each component
    const tasks: SubTask[] = [];
    const maxTasks = context?.maxTasks ?? this.config.maxTasks;

    // Phase 1: Analysis tasks (always first)
    const analysisTask = this.createTask({
      title: `Analyze requirements: ${requirement.slice(0, 60)}`,
      description: `Understand the scope and requirements of: ${requirement}`,
      type: 'analysis',
      complexity: 'simple',
      priority: 1
    });
    tasks.push(analysisTask);

    // Phase 2: Design tasks
    if (components.needsDesign) {
      const designTask = this.createTask({
        title: `Design architecture for: ${components.primaryAction}`,
        description: `Design the technical approach, interfaces, and data structures`,
        type: 'design',
        complexity: components.overallComplexity === 'epic' ? 'complex' : 'moderate',
        priority: 2,
        dependencies: [analysisTask.id]
      });
      tasks.push(designTask);
    }

    // Phase 3: Implementation tasks (core work)
    for (const component of components.parts) {
      if (tasks.length >= maxTasks) break;

      const implTask = this.createTask({
        title: component.title,
        description: component.description,
        type: component.type,
        complexity: component.complexity,
        priority: component.priority,
        dependencies: tasks.length > 1 ? [tasks[1]?.id ?? tasks[0]!.id] : [analysisTask.id],
        affectedFiles: component.affectedFiles,
        requiredTools: component.requiredTools,
        tags: component.tags
      });
      tasks.push(implTask);
    }

    // Phase 4: Test tasks
    const testableImpl = tasks.filter((t) => t.type === 'implementation');
    if (testableImpl.length > 0) {
      const testTask = this.createTask({
        title: 'Write tests for implemented changes',
        description: `Create unit and integration tests for all new/modified code`,
        type: 'test',
        complexity: 'moderate',
        priority: 8,
        dependencies: testableImpl.map((t) => t.id),
        requiredTools: ['test_runner']
      });
      tasks.push(testTask);
    }

    // Phase 5: Review task
    const reviewTask = this.createTask({
      title: 'Review and validate all changes',
      description: 'Verify code quality, architecture compliance, and test coverage',
      type: 'review',
      complexity: 'simple',
      priority: 9,
      dependencies: tasks.filter((t) => t.type !== 'analysis').map((t) => t.id)
    });
    tasks.push(reviewTask);

    // Step 3: Build phases
    const phases = this.buildPhases(tasks);

    // Step 4: Compute DAG metrics
    const totalEstimatedTokens = tasks.reduce((sum, t) => sum + t.estimatedTokens, 0);
    const totalEstimatedDurationMs = tasks.reduce((sum, t) => sum + t.estimatedDurationMs, 0);
    const maxParallelism = this.computeMaxParallelism(tasks);
    const criticalPathLength = this.computeCriticalPath(tasks);

    this.totalTasksGenerated += tasks.length;

    const durationMs = Math.round(performance.now() - startTime);
    log.info('Decomposition complete', {
      taskCount: tasks.length,
      totalEstimatedTokens,
      phases: phases.length,
      durationMs
    });

    return {
      id: randomUUID(),
      requirement,
      tasks,
      createdAt: new Date().toISOString(),
      totalEstimatedTokens,
      totalEstimatedDurationMs,
      maxParallelism,
      criticalPathLength,
      phases
    };
  }

  /**
   * Validate the DAG for cycles and missing dependencies.
   */
  validate(dag: TaskDAG): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    const taskIds = new Set(dag.tasks.map((t) => t.id));

    // Check for missing dependencies
    for (const task of dag.tasks) {
      for (const dep of task.dependencies) {
        if (!taskIds.has(dep)) {
          errors.push(`Task "${task.title}" depends on non-existent task ${dep}`);
        }
      }
    }

    // Check for cycles using DFS
    const visited = new Set<string>();
    const inStack = new Set<string>();
    const taskMap = new Map(dag.tasks.map((t) => [t.id, t]));

    const hasCycle = (id: string): boolean => {
      if (inStack.has(id)) return true;
      if (visited.has(id)) return false;

      visited.add(id);
      inStack.add(id);

      const task = taskMap.get(id);
      if (task) {
        for (const dep of task.dependencies) {
          if (hasCycle(dep)) {
            errors.push(`Circular dependency detected involving task "${task.title}"`);
            return true;
          }
        }
      }

      inStack.delete(id);
      return false;
    };

    for (const task of dag.tasks) {
      if (!visited.has(task.id)) {
        hasCycle(task.id);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * Get execution-ready tasks (all dependencies satisfied).
   */
  getReadyTasks(dag: TaskDAG): SubTask[] {
    const completedIds = new Set(
      dag.tasks.filter((t) => t.status === 'completed' || t.status === 'skipped').map((t) => t.id)
    );

    return dag.tasks.filter(
      (t) => t.status === 'pending' && t.dependencies.every((dep) => completedIds.has(dep))
    );
  }

  /**
   * Get topological sort of tasks (execution order).
   */
  topologicalSort(tasks: SubTask[]): SubTask[] {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const visited = new Set<string>();
    const sorted: SubTask[] = [];

    const visit = (id: string) => {
      if (visited.has(id)) return;
      visited.add(id);

      const task = taskMap.get(id);
      if (task) {
        for (const dep of task.dependencies) {
          visit(dep);
        }
        sorted.push(task);
      }
    };

    for (const task of tasks) {
      visit(task.id);
    }

    return sorted;
  }

  /**
   * Get decomposer metrics.
   */
  getMetrics(): {
    totalDecompositions: number;
    totalTasksGenerated: number;
    avgTasksPerDecomposition: number;
  } {
    return {
      totalDecompositions: this.totalDecompositions,
      totalTasksGenerated: this.totalTasksGenerated,
      avgTasksPerDecomposition:
        this.totalDecompositions > 0
          ? Math.round(this.totalTasksGenerated / this.totalDecompositions)
          : 0
    };
  }

  // -------------------------------------------------------------------------
  // Dependency graph analysis
  // -------------------------------------------------------------------------

  /**
   * Group tasks into parallel execution sets.
   * Tasks in the same group have all dependencies satisfied and can run concurrently.
   */
  getParallelGroups(dag: TaskDAG): SubTask[][] {
    const groups: SubTask[][] = [];
    const completed = new Set<string>();
    const remaining = new Set(dag.tasks.map((t) => t.id));
    const taskMap = new Map(dag.tasks.map((t) => [t.id, t]));

    while (remaining.size > 0) {
      const ready: SubTask[] = [];
      for (const id of remaining) {
        const task = taskMap.get(id)!;
        if (task.dependencies.every((dep) => completed.has(dep))) {
          ready.push(task);
        }
      }

      if (ready.length === 0) {
        // Remaining tasks have unsolvable dependencies (cycle or missing)
        log.warn('Could not resolve all dependencies', { remaining: remaining.size });
        break;
      }

      groups.push(ready);
      for (const task of ready) {
        completed.add(task.id);
        remaining.delete(task.id);
      }
    }

    return groups;
  }

  /**
   * Find bottleneck tasks — those that block the most downstream tasks.
   */
  getBottlenecks(
    dag: TaskDAG
  ): Array<{ task: SubTask; blockedCount: number; impactScore: number }> {
    const taskMap = new Map(dag.tasks.map((t) => [t.id, t]));

    // Build reverse dependency map (task → all transitive dependents)
    const getDependents = (id: string, visited = new Set<string>()): Set<string> => {
      const dependents = new Set<string>();
      for (const task of dag.tasks) {
        if (task.dependencies.includes(id) && !visited.has(task.id)) {
          dependents.add(task.id);
          visited.add(task.id);
          const transitive = getDependents(task.id, visited);
          for (const d of transitive) dependents.add(d);
        }
      }
      return dependents;
    };

    const results = dag.tasks.map((task) => {
      const dependents = getDependents(task.id);
      const blockedTokens = [...dependents]
        .map((id) => taskMap.get(id)?.estimatedTokens ?? 0)
        .reduce((sum, t) => sum + t, 0);
      return {
        task,
        blockedCount: dependents.size,
        impactScore: dependents.size * COMPLEXITY_WEIGHTS[task.complexity] + blockedTokens / 1000
      };
    });

    return results.filter((r) => r.blockedCount > 0).sort((a, b) => b.impactScore - a.impactScore);
  }

  /**
   * Analyze the impact of a task — what happens if it fails?
   */
  analyzeImpact(
    dag: TaskDAG,
    taskId: string
  ): {
    directDependents: SubTask[];
    transitiveDependents: SubTask[];
    blockedTokens: number;
    blockedDuration: number;
    riskLevel: 'low' | 'medium' | 'high' | 'critical';
  } {
    const taskMap = new Map(dag.tasks.map((t) => [t.id, t]));

    const directDependents = dag.tasks.filter((t) => t.dependencies.includes(taskId));

    const transitiveDependents: SubTask[] = [];
    const visited = new Set<string>();
    const traverse = (id: string) => {
      for (const task of dag.tasks) {
        if (task.dependencies.includes(id) && !visited.has(task.id)) {
          visited.add(task.id);
          transitiveDependents.push(task);
          traverse(task.id);
        }
      }
    };
    traverse(taskId);

    const blockedTokens = transitiveDependents.reduce((sum, t) => sum + t.estimatedTokens, 0);
    const blockedDuration = transitiveDependents.reduce((sum, t) => sum + t.estimatedDurationMs, 0);

    // Categorize risk
    const blockedRatio = transitiveDependents.length / dag.tasks.length;
    let riskLevel: 'low' | 'medium' | 'high' | 'critical' = 'low';
    if (blockedRatio > 0.5) riskLevel = 'critical';
    else if (blockedRatio > 0.3) riskLevel = 'high';
    else if (blockedRatio > 0.1) riskLevel = 'medium';

    return { directDependents, transitiveDependents, blockedTokens, blockedDuration, riskLevel };
  }

  /**
   * Infer implicit dependencies between tasks based on file overlap.
   * Returns the DAG with additional dependencies added.
   */
  inferDependencies(dag: TaskDAG): TaskDAG {
    const tasks = dag.tasks.map((t) => ({ ...t, dependencies: [...t.dependencies] }));
    const existingDeps = new Set(tasks.flatMap((t) => t.dependencies.map((d) => `${d}->${t.id}`)));

    // Tasks that write/create files should run before tasks that read the same files
    const writersByFile = new Map<string, string>();

    for (const task of tasks) {
      if (task.type === 'implementation' || task.type === 'configuration') {
        for (const file of task.affectedFiles) {
          writersByFile.set(file, task.id);
        }
      }
    }

    for (const task of tasks) {
      if (task.type === 'test' || task.type === 'review' || task.type === 'integration') {
        for (const file of task.affectedFiles) {
          const writerId = writersByFile.get(file);
          if (writerId && writerId !== task.id) {
            const depKey = `${writerId}->${task.id}`;
            if (!existingDeps.has(depKey) && !task.dependencies.includes(writerId)) {
              task.dependencies.push(writerId);
              existingDeps.add(depKey);
              log.info('Inferred file dependency', { from: writerId, to: task.id, file });
            }
          }
        }
      }
    }

    return {
      ...dag,
      tasks,
      maxParallelism: this.computeMaxParallelism(tasks),
      criticalPathLength: this.computeCriticalPath(tasks)
    };
  }

  /**
   * Get the longest dependency chain in the DAG (the critical path).
   */
  getCriticalPathTasks(dag: TaskDAG): SubTask[] {
    const taskMap = new Map(dag.tasks.map((t) => [t.id, t]));
    const memo = new Map<string, { duration: number; path: string[] }>();

    const longest = (id: string): { duration: number; path: string[] } => {
      if (memo.has(id)) return memo.get(id)!;
      const task = taskMap.get(id);
      if (!task) return { duration: 0, path: [] };

      let bestDep = { duration: 0, path: [] as string[] };
      for (const dep of task.dependencies) {
        const depResult = longest(dep);
        if (depResult.duration > bestDep.duration) {
          bestDep = depResult;
        }
      }

      const result = {
        duration: bestDep.duration + task.estimatedDurationMs,
        path: [...bestDep.path, id]
      };
      memo.set(id, result);
      return result;
    };

    let criticalPath = { duration: 0, path: [] as string[] };
    for (const task of dag.tasks) {
      const result = longest(task.id);
      if (result.duration > criticalPath.duration) {
        criticalPath = result;
      }
    }

    return criticalPath.path
      .map((id) => taskMap.get(id))
      .filter((t): t is SubTask => t !== undefined);
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private extractComponents(requirement: string): {
    primaryAction: string;
    parts: Array<{
      title: string;
      description: string;
      type: TaskType;
      complexity: TaskComplexity;
      priority: number;
      affectedFiles: string[];
      requiredTools: string[];
      tags: string[];
    }>;
    needsDesign: boolean;
    overallComplexity: TaskComplexity;
  } {
    const lower = requirement.toLowerCase();
    const parts: Array<{
      title: string;
      description: string;
      type: TaskType;
      complexity: TaskComplexity;
      priority: number;
      affectedFiles: string[];
      requiredTools: string[];
      tags: string[];
    }> = [];

    // Determine overall complexity based on keywords
    let overallComplexity: TaskComplexity = 'moderate';
    if (lower.includes('system') || lower.includes('architecture') || lower.includes('module')) {
      overallComplexity = 'complex';
    }
    if (lower.includes('refactor') && lower.includes('all')) {
      overallComplexity = 'epic';
    }

    // Split requirement into actionable parts using punctuation
    const sentences = requirement
      .split(/[.;,\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10);

    const primaryAction = sentences[0] ?? requirement.slice(0, 60);

    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i]!;
      const classification = this.classify(sentence);

      parts.push({
        title: `${classification.type}: ${sentence.slice(0, 80)}`,
        description: sentence,
        type: classification.type,
        complexity: classification.complexity,
        priority: 3 + i,
        affectedFiles: this.inferAffectedFiles(sentence),
        requiredTools: this.inferTools(classification.type),
        tags: [classification.type]
      });
    }

    // If no parts extracted, create a default implementation task
    if (parts.length === 0) {
      parts.push({
        title: `Implement: ${primaryAction}`,
        description: requirement,
        type: 'implementation',
        complexity: 'moderate',
        priority: 3,
        affectedFiles: [],
        requiredTools: ['file_write', 'file_read'],
        tags: ['implementation']
      });
    }

    const needsDesign =
      overallComplexity === 'complex' || overallComplexity === 'epic' || parts.length > 3;

    return { primaryAction, parts, needsDesign, overallComplexity };
  }

  private classify(text: string): {
    type: TaskType;
    complexity: TaskComplexity;
    riskLevel: number;
  } {
    const lower = text.toLowerCase();

    for (const pattern of CLASSIFICATION_PATTERNS) {
      if (pattern.keywords.some((kw) => lower.includes(kw))) {
        return {
          type: pattern.type,
          complexity: pattern.complexity,
          riskLevel: pattern.riskLevel
        };
      }
    }

    return { type: 'implementation', complexity: 'moderate', riskLevel: 0.3 };
  }

  private inferAffectedFiles(text: string): string[] {
    const files: string[] = [];
    // Extract file-like patterns
    const filePattern = /\b[\w/-]+\.(ts|js|py|json|yaml|yml|md|css|html)\b/g;
    let match;
    while ((match = filePattern.exec(text)) !== null) {
      files.push(match[0]);
    }
    return files;
  }

  private inferTools(type: TaskType): string[] {
    const toolMap: Record<TaskType, string[]> = {
      analysis: ['file_read', 'search'],
      design: ['file_read', 'file_write'],
      implementation: ['file_write', 'file_read', 'search'],
      test: ['file_write', 'test_runner'],
      refactor: ['file_read', 'file_write', 'search'],
      documentation: ['file_write'],
      review: ['file_read', 'search'],
      configuration: ['file_write', 'file_read'],
      integration: ['file_write', 'file_read', 'test_runner']
    };
    return toolMap[type] ?? ['file_read'];
  }

  private createTask(params: {
    title: string;
    description: string;
    type: TaskType;
    complexity: TaskComplexity;
    priority: number;
    dependencies?: string[];
    affectedFiles?: string[];
    requiredTools?: string[];
    tags?: string[];
  }): SubTask {
    return {
      id: randomUUID(),
      title: params.title,
      description: params.description,
      type: params.type,
      complexity: params.complexity,
      priority: params.priority,
      dependencies: params.dependencies ?? [],
      status: 'pending',
      estimatedTokens: COMPLEXITY_TOKEN_ESTIMATES[params.complexity],
      estimatedDurationMs: COMPLEXITY_DURATION_ESTIMATES[params.complexity],
      riskLevel: CLASSIFICATION_PATTERNS.find((p) => p.type === params.type)?.riskLevel ?? 0.3,
      tags: params.tags ?? [params.type],
      affectedFiles: params.affectedFiles ?? [],
      requiredTools: params.requiredTools ?? []
    };
  }

  private buildPhases(tasks: SubTask[]): TaskPhase[] {
    const phases: TaskPhase[] = [];
    const typeOrder: TaskType[] = ['analysis', 'design', 'implementation', 'test', 'review'];
    const phaseNames = ['Analysis', 'Design', 'Implementation', 'Testing', 'Review'];

    for (let i = 0; i < typeOrder.length; i++) {
      const phaseTasks = tasks.filter((t) => t.type === typeOrder[i]);
      if (phaseTasks.length > 0) {
        phases.push({
          name: phaseNames[i]!,
          description: `${phaseNames[i]} phase tasks`,
          tasks: phaseTasks.map((t) => t.id),
          order: i + 1
        });
      }
    }

    // Catch-all for other types
    const coveredTypes = new Set(typeOrder);
    const otherTasks = tasks.filter((t) => !coveredTypes.has(t.type));
    if (otherTasks.length > 0) {
      phases.push({
        name: 'Other',
        description: 'Additional tasks',
        tasks: otherTasks.map((t) => t.id),
        order: phases.length + 1
      });
    }

    return phases;
  }

  private computeMaxParallelism(tasks: SubTask[]): number {
    // Tasks with same dependencies can run in parallel
    const depSignatures = new Map<string, number>();
    for (const task of tasks) {
      const sig = [...task.dependencies].sort().join(',');
      depSignatures.set(sig, (depSignatures.get(sig) ?? 0) + 1);
    }
    return Math.max(1, ...depSignatures.values());
  }

  private computeCriticalPath(tasks: SubTask[]): number {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const memo = new Map<string, number>();

    const depth = (id: string): number => {
      if (memo.has(id)) return memo.get(id)!;
      const task = taskMap.get(id);
      if (!task) return 0;

      const maxDepDuration =
        task.dependencies.length > 0 ? Math.max(...task.dependencies.map((d) => depth(d))) : 0;

      const total = maxDepDuration + task.estimatedDurationMs;
      memo.set(id, total);
      return total;
    };

    return Math.max(0, ...tasks.map((t) => depth(t.id)));
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: TaskDecomposer | null = null;

export function getTaskDecomposer(config?: DecomposerConfig): TaskDecomposer {
  if (!_instance) {
    _instance = new TaskDecomposer(config);
  }
  return _instance;
}

export function resetTaskDecomposer(): void {
  _instance = null;
}
