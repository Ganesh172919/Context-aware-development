/**
 * AI Task Planning & Decomposition Engine — Advanced hierarchical task orchestration.
 *
 * Features:
 *   - Hierarchical task tree with DAG dependencies
 *   - Resource estimation per task
 *   - Critical path analysis
 *   - Parallel execution scheduling
 *   - Dependency resolution with cycle detection
 *   - Task priority scoring (urgency × impact × complexity)
 *   - Rollback planning for each task
 *   - Token budget allocation across tasks
 *   - Task progress tracking with ETA
 *   - Learning from past task execution data
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'ready' | 'running' | 'completed' | 'failed' | 'skipped' | 'blocked';
export type TaskType = 'analysis' | 'generation' | 'validation' | 'refactoring' | 'testing' | 'documentation' | 'deployment' | 'research';

export interface PlanTask {
  id: string;
  name: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  status: TaskStatus;
  dependencies: string[];
  dependents: string[];
  subtasks: string[];
  parentId?: string;
  estimatedTokens: number;
  estimatedTimeMs: number;
  actualTokens?: number;
  actualTimeMs?: number;
  assignedTools: string[];
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  rollbackPlan?: string;
  constraints: TaskConstraints;
  metadata: Record<string, unknown>;
  startedAt?: string;
  completedAt?: string;
  errors: string[];
  retries: number;
  maxRetries: number;
}

export interface TaskConstraints {
  maxTokens: number;
  maxTimeMs: number;
  requiredFiles?: string[];
  forbiddenPatterns?: string[];
  qualityThreshold?: number;
  testCoverage?: number;
}

export interface ExecutionPlan {
  id: string;
  name: string;
  description: string;
  tasks: PlanTask[];
  totalEstimatedTokens: number;
  totalEstimatedTimeMs: number;
  criticalPath: string[];
  parallelGroups: string[][];
  phases: PlanPhase[];
  createdAt: string;
  status: 'draft' | 'approved' | 'executing' | 'completed' | 'failed' | 'cancelled';
  progress: number; // 0-100
}

export interface PlanPhase {
  name: string;
  taskIds: string[];
  parallelizable: boolean;
  estimatedTimeMs: number;
  order: number;
}

export interface TaskEstimation {
  taskId: string;
  estimatedTokens: number;
  estimatedTimeMs: number;
  confidence: number;
  factors: string[];
}

export interface TaskExecutionHistory {
  taskType: TaskType;
  avgTokens: number;
  avgTimeMs: number;
  successRate: number;
  sampleSize: number;
}

export interface PlanMetrics {
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  blockedTasks: number;
  totalTokensUsed: number;
  totalTimeMs: number;
  estimationAccuracy: number;
  parallelismFactor: number;
}

// ---------------------------------------------------------------------------
// Task Planning Engine
// ---------------------------------------------------------------------------

export class TaskPlanningEngine {
  private readonly plans = new Map<string, ExecutionPlan>();
  private readonly taskHistory: Array<{
    type: TaskType;
    tokens: number;
    timeMs: number;
    success: boolean;
    timestamp: string;
  }> = [];
  private readonly executionHistory = new Map<TaskType, TaskExecutionHistory>();

  constructor() {
    this.initializeHistory();
  }

  // ── Plan Creation ──

  createPlan(
    name: string,
    description: string,
    requirement: string,
  ): ExecutionPlan {
    const planId = `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    // Decompose requirement into tasks
    const tasks = this.decomposeRequirement(requirement);

    // Resolve dependencies and build DAG
    this.resolveDependencies(tasks);

    // Estimate resources
    for (const task of tasks) {
      const estimation = this.estimateTask(task);
      task.estimatedTokens = estimation.estimatedTokens;
      task.estimatedTimeMs = estimation.estimatedTimeMs;
    }

    // Compute critical path
    const criticalPath = this.computeCriticalPath(tasks);

    // Build parallel groups
    const parallelGroups = this.buildParallelGroups(tasks);

    // Build phases
    const phases = this.buildPhases(tasks, parallelGroups);

    const plan: ExecutionPlan = {
      id: planId,
      name,
      description,
      tasks,
      totalEstimatedTokens: tasks.reduce((sum, t) => sum + t.estimatedTokens, 0),
      totalEstimatedTimeMs: this.computeTotalTime(tasks, parallelGroups),
      criticalPath,
      parallelGroups,
      phases,
      createdAt: new Date().toISOString(),
      status: 'draft',
      progress: 0,
    };

    this.plans.set(planId, plan);
    return plan;
  }

  // ── Requirement Decomposition ──

  private decomposeRequirement(requirement: string): PlanTask[] {
    const tasks: PlanTask[] = [];
    const words = requirement.toLowerCase();

    // Analysis phase
    tasks.push(this.createTask('analysis', 'Analyze Requirements', `Analyze: ${requirement}`, 'analysis', 'high', []));

    // Architecture phase
    if (words.includes('architect') || words.includes('design') || words.includes('system') || words.length > 100) {
      tasks.push(this.createTask('architecture', 'Design Architecture', 'Design system architecture based on requirements', 'analysis', 'high', ['analysis']));
    }

    // Generation phase
    tasks.push(this.createTask('generation', 'Generate Code', 'Generate implementation code', 'generation', 'critical', [tasks.length > 1 ? 'architecture' : 'analysis']));

    // Validation
    tasks.push(this.createTask('validation', 'Validate Code', 'Validate generated code for correctness', 'validation', 'high', ['generation']));

    // Testing
    if (words.includes('test') || words.includes('quality') || words.length > 50) {
      tasks.push(this.createTask('testing', 'Generate Tests', 'Generate unit and integration tests', 'testing', 'medium', ['generation']));
    }

    // Documentation
    if (words.includes('document') || words.includes('readme') || words.includes('api')) {
      tasks.push(this.createTask('documentation', 'Generate Documentation', 'Generate API documentation', 'documentation', 'low', ['validation']));
    }

    // Optimization
    if (words.includes('optim') || words.includes('performance') || words.includes('fast')) {
      tasks.push(this.createTask('optimization', 'Optimize Performance', 'Optimize code for performance', 'refactoring', 'medium', ['validation']));
    }

    return tasks;
  }

  private createTask(
    id: string,
    name: string,
    description: string,
    type: TaskType,
    priority: TaskPriority,
    dependencies: string[],
  ): PlanTask {
    return {
      id,
      name,
      description,
      type,
      priority,
      status: 'pending',
      dependencies,
      dependents: [],
      subtasks: [],
      estimatedTokens: 0,
      estimatedTimeMs: 0,
      assignedTools: [],
      input: {},
      constraints: { maxTokens: 50000, maxTimeMs: 60000 },
      metadata: {},
      errors: [],
      retries: 0,
      maxRetries: 2,
    };
  }

  // ── Dependency Resolution ──

  private resolveDependencies(tasks: PlanTask[]): void {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    // Build dependents (reverse edges)
    for (const task of tasks) {
      for (const depId of task.dependencies) {
        const dep = taskMap.get(depId);
        if (dep && !dep.dependents.includes(task.id)) {
          dep.dependents.push(task.id);
        }
      }
    }

    // Cycle detection using DFS
    this.detectCycles(tasks);

    // Update status: tasks with no pending dependencies are 'ready'
    for (const task of tasks) {
      if (task.dependencies.length === 0) {
        task.status = 'ready';
      }
    }
  }

  private detectCycles(tasks: PlanTask[]): void {
    const visited = new Set<string>();
    const recursionStack = new Set<string>();
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    const dfs = (taskId: string): boolean => {
      visited.add(taskId);
      recursionStack.add(taskId);

      const task = taskMap.get(taskId);
      if (!task) return false;

      for (const depId of task.dependents) {
        if (!visited.has(depId)) {
          if (dfs(depId)) return true;
        } else if (recursionStack.has(depId)) {
          throw new Error(`Dependency cycle detected involving task '${depId}'`);
        }
      }

      recursionStack.delete(taskId);
      return false;
    };

    for (const task of tasks) {
      if (!visited.has(task.id)) {
        dfs(task.id);
      }
    }
  }

  // ── Resource Estimation ──

  private estimateTask(task: PlanTask): TaskEstimation {
    const history = this.executionHistory.get(task.type);
    const factors: string[] = [];

    let estimatedTokens: number;
    let estimatedTimeMs: number;
    let confidence: number;

    if (history && history.sampleSize > 5) {
      estimatedTokens = Math.round(history.avgTokens);
      estimatedTimeMs = Math.round(history.avgTimeMs);
      confidence = Math.min(0.9, 0.5 + history.sampleSize * 0.02);
      factors.push(`Based on ${history.sampleSize} historical executions`);
    } else {
      // Baseline estimates by task type
      const baselines: Record<TaskType, { tokens: number; timeMs: number }> = {
        analysis: { tokens: 5000, timeMs: 5000 },
        generation: { tokens: 20000, timeMs: 15000 },
        validation: { tokens: 8000, timeMs: 8000 },
        refactoring: { tokens: 15000, timeMs: 12000 },
        testing: { tokens: 12000, timeMs: 10000 },
        documentation: { tokens: 10000, timeMs: 8000 },
        deployment: { tokens: 3000, timeMs: 5000 },
        research: { tokens: 8000, timeMs: 10000 },
      };

      const baseline = baselines[task.type] || baselines.generation;
      estimatedTokens = baseline.tokens;
      estimatedTimeMs = baseline.timeMs;
      confidence = 0.4;
      factors.push('Using baseline estimate (no history)');
    }

    // Adjust by priority
    if (task.priority === 'critical') {
      estimatedTokens = Math.round(estimatedTokens * 1.3);
      factors.push('Critical priority: +30% token budget');
    }

    // Adjust by description length (proxy for complexity)
    if (task.description.length > 200) {
      estimatedTokens = Math.round(estimatedTokens * 1.5);
      estimatedTimeMs = Math.round(estimatedTimeMs * 1.3);
      factors.push('Complex description: +50% tokens, +30% time');
    }

    return { taskId: task.id, estimatedTokens, estimatedTimeMs, confidence, factors };
  }

  // ── Critical Path Analysis ──

  private computeCriticalPath(tasks: PlanTask[]): string[] {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const longestPath = new Map<string, { length: number; path: string[] }>();

    const computePathLength = (taskId: string): { length: number; path: string[] } => {
      if (longestPath.has(taskId)) return longestPath.get(taskId)!;

      const task = taskMap.get(taskId);
      if (!task) return { length: 0, path: [] };

      if (task.dependents.length === 0) {
        const result = { length: task.estimatedTimeMs, path: [task.id] };
        longestPath.set(taskId, result);
        return result;
      }

      let maxDepLength = 0;
      let maxDepPath: string[] = [];

      for (const depId of task.dependents) {
        const depResult = computePathLength(depId);
        if (depResult.length > maxDepLength) {
          maxDepLength = depResult.length;
          maxDepPath = depResult.path;
        }
      }

      const result = { length: task.estimatedTimeMs + maxDepLength, path: [task.id, ...maxDepPath] };
      longestPath.set(taskId, result);
      return result;
    };

    // Find the start nodes (no dependencies)
    const startNodes = tasks.filter((t) => t.dependencies.length === 0);
    let criticalPath: string[] = [];
    let maxLength = 0;

    for (const startNode of startNodes) {
      const result = computePathLength(startNode.id);
      if (result.length > maxLength) {
        maxLength = result.length;
        criticalPath = result.path;
      }
    }

    return criticalPath;
  }

  // ── Parallel Group Building ──

  private buildParallelGroups(tasks: PlanTask[]): string[][] {
    const groups: string[][] = [];
    const completed = new Set<string>();
    const remaining = new Set(tasks.map((t) => t.id));
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    while (remaining.size > 0) {
      const readyGroup: string[] = [];

      for (const taskId of remaining) {
        const task = taskMap.get(taskId)!;
        const depsComplete = task.dependencies.every((d) => completed.has(d));
        if (depsComplete) {
          readyGroup.push(taskId);
        }
      }

      if (readyGroup.length === 0) {
        // Deadlock — remaining tasks have circular deps that shouldn't exist
        break;
      }

      groups.push(readyGroup);
      for (const id of readyGroup) {
        completed.add(id);
        remaining.delete(id);
      }
    }

    return groups;
  }

  // ── Phase Building ──

  private buildPhases(tasks: PlanTask[], parallelGroups: string[][]): PlanPhase[] {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    return parallelGroups.map((group, index) => ({
      name: `Phase ${index + 1}`,
      taskIds: group,
      parallelizable: group.length > 1,
      estimatedTimeMs: Math.max(...group.map((id) => taskMap.get(id)?.estimatedTimeMs || 0)),
      order: index,
    }));
  }

  private computeTotalTime(tasks: PlanTask[], parallelGroups: string[][]): number {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    let totalTime = 0;

    for (const group of parallelGroups) {
      // In a parallel group, total time is the max
      const groupMaxTime = Math.max(...group.map((id) => taskMap.get(id)?.estimatedTimeMs || 0));
      totalTime += groupMaxTime;
    }

    return totalTime;
  }

  // ── Execution Control ──

  startPlan(planId: string): ExecutionPlan {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error(`Plan '${planId}' not found`);
    plan.status = 'executing';
    return plan;
  }

  completeTask(planId: string, taskId: string, output: Record<string, unknown>, tokensUsed: number, timeMs: number): void {
    const plan = this.plans.get(planId);
    if (!plan) return;

    const task = plan.tasks.find((t) => t.id === taskId);
    if (!task) return;

    task.status = 'completed';
    task.output = output;
    task.actualTokens = tokensUsed;
    task.actualTimeMs = timeMs;
    task.completedAt = new Date().toISOString();

    // Update dependents
    const taskMap = new Map(plan.tasks.map((t) => [t.id, t]));
    for (const depId of task.dependents) {
      const dep = taskMap.get(depId);
      if (dep && dep.status === 'pending') {
        const allDepsComplete = dep.dependencies.every((d) => taskMap.get(d)?.status === 'completed');
        if (allDepsComplete) dep.status = 'ready';
      }
    }

    // Record history
    this.taskHistory.push({
      type: task.type,
      tokens: tokensUsed,
      timeMs,
      success: true,
      timestamp: new Date().toISOString(),
    });
    this.updateExecutionHistory(task.type);

    // Update progress
    const completedCount = plan.tasks.filter((t) => t.status === 'completed').length;
    plan.progress = Math.round((completedCount / plan.tasks.length) * 100);

    if (completedCount === plan.tasks.length) {
      plan.status = 'completed';
    }
  }

  failTask(planId: string, taskId: string, error: string): void {
    const plan = this.plans.get(planId);
    if (!plan) return;

    const task = plan.tasks.find((t) => t.id === taskId);
    if (!task) return;

    task.errors.push(error);
    task.retries++;

    if (task.retries > task.maxRetries) {
      task.status = 'failed';
      this.taskHistory.push({
        type: task.type,
        tokens: task.actualTokens || 0,
        timeMs: task.actualTimeMs || 0,
        success: false,
        timestamp: new Date().toISOString(),
      });
      this.updateExecutionHistory(task.type);

      // Block dependents
      this.blockDependents(plan, task.id);
    } else {
      task.status = 'ready'; // Allow retry
    }
  }

  private blockDependents(plan: ExecutionPlan, taskId: string): void {
    const taskMap = new Map(plan.tasks.map((t) => [t.id, t]));
    const task = taskMap.get(taskId);
    if (!task) return;

    for (const depId of task.dependents) {
      const dep = taskMap.get(depId);
      if (dep && dep.status !== 'completed') {
        dep.status = 'blocked';
        this.blockDependents(plan, depId);
      }
    }
  }

  // ── History & Learning ──

  private updateExecutionHistory(type: TaskType): void {
    const entries = this.taskHistory.filter((h) => h.type === type);
    const successful = entries.filter((e) => e.success);

    this.executionHistory.set(type, {
      taskType: type,
      avgTokens: successful.length > 0 ? successful.reduce((s, e) => s + e.tokens, 0) / successful.length : 0,
      avgTimeMs: successful.length > 0 ? successful.reduce((s, e) => s + e.timeMs, 0) / successful.length : 0,
      successRate: entries.length > 0 ? successful.length / entries.length : 0,
      sampleSize: entries.length,
    });
  }

  private initializeHistory(): void {
    const types: TaskType[] = ['analysis', 'generation', 'validation', 'refactoring', 'testing', 'documentation', 'deployment', 'research'];
    for (const type of types) {
      this.executionHistory.set(type, { taskType: type, avgTokens: 0, avgTimeMs: 0, successRate: 0, sampleSize: 0 });
    }
  }

  // ── Queries ──

  getPlan(planId: string): ExecutionPlan | undefined {
    return this.plans.get(planId);
  }

  listPlans(): Array<{ id: string; name: string; status: string; progress: number }> {
    return Array.from(this.plans.values()).map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      progress: p.progress,
    }));
  }

  getReadyTasks(planId: string): PlanTask[] {
    const plan = this.plans.get(planId);
    if (!plan) return [];
    return plan.tasks.filter((t) => t.status === 'ready');
  }

  getMetrics(planId: string): PlanMetrics {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error(`Plan '${planId}' not found`);

    const completed = plan.tasks.filter((t) => t.status === 'completed');
    const failed = plan.tasks.filter((t) => t.status === 'failed');
    const blocked = plan.tasks.filter((t) => t.status === 'blocked');

    const totalTokensUsed = completed.reduce((s, t) => s + (t.actualTokens || 0), 0);
    const totalTimeMs = completed.reduce((s, t) => s + (t.actualTimeMs || 0), 0);

    // Estimation accuracy
    const estimationErrors = completed.map((t) => {
      if (!t.actualTokens || t.estimatedTokens === 0) return 1;
      return Math.abs(t.actualTokens - t.estimatedTokens) / t.estimatedTokens;
    });
    const estimationAccuracy = estimationErrors.length > 0
      ? 1 - (estimationErrors.reduce((a, b) => a + b, 0) / estimationErrors.length) : 0;

    const parallelismFactor = plan.parallelGroups.length > 0
      ? plan.tasks.length / plan.parallelGroups.length : 1;

    return {
      totalTasks: plan.tasks.length,
      completedTasks: completed.length,
      failedTasks: failed.length,
      blockedTasks: blocked.length,
      totalTokensUsed,
      totalTimeMs,
      estimationAccuracy: Math.max(0, estimationAccuracy),
      parallelismFactor,
    };
  }

  getExecutionHistory(): TaskExecutionHistory[] {
    return Array.from(this.executionHistory.values());
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _engine: TaskPlanningEngine | null = null;

export function getTaskPlanningEngine(): TaskPlanningEngine {
  if (!_engine) _engine = new TaskPlanningEngine();
  return _engine;
}

export function resetTaskPlanningEngine(): void {
  _engine = null;
}
