/**
 * DAG Planner
 *
 * Directed Acyclic Graph-based task planning and execution orchestration.
 * Represents tasks as nodes in a DAG with dependency edges, enabling:
 *   - Automatic topological sort for execution ordering
 *   - Parallel branch identification for concurrent execution
 *   - Critical path analysis for time estimation
 *   - Dynamic replanning when tasks fail or new dependencies emerge
 *
 * Features:
 *   - Create task DAGs from high-level requirements
 *   - Auto-detect parallelizable task groups
 *   - Cost/time estimation per task node
 *   - Execution state tracking (pending, running, complete, failed)
 *   - Dependency resolution with cycle detection
 *   - Progress percentage calculation
 *   - Subgraph extraction for partial execution
 *
 * Usage:
 *   const planner = new DAGPlanner();
 *   const dag = planner.createDAG('Build auth module');
 *   planner.addTask(dag, { id: 'schema', name: 'Create schema' });
 *   planner.addTask(dag, { id: 'handler', name: 'Create handler', deps: ['schema'] });
 *   const order = planner.getExecutionOrder(dag);
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('dag-planner');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TaskStatus = 'pending' | 'ready' | 'running' | 'completed' | 'failed' | 'skipped';

export interface TaskNode {
  /** Unique task identifier. */
  id: string;
  /** Human-readable task name. */
  name: string;
  /** Task description. */
  description?: string;
  /** IDs of tasks this task depends on. */
  dependencies: string[];
  /** Estimated effort (arbitrary units, e.g., story points or minutes). */
  estimatedEffort?: number;
  /** Estimated token cost for AI execution. */
  estimatedTokens?: number;
  /** Task category/tag. */
  category?: string;
  /** Task priority (higher = more important). */
  priority?: number;
  /** Current execution status. */
  status: TaskStatus;
  /** ISO timestamp of when status last changed. */
  statusChangedAt: string;
  /** Task output/result (set on completion). */
  output?: unknown;
  /** Error message (set on failure). */
  error?: string;
  /** Actual execution duration in ms. */
  actualDurationMs?: number;
  /** Actual token usage. */
  actualTokens?: number;
}

export interface TaskDAG {
  /** Unique DAG identifier. */
  id: string;
  /** DAG name (high-level requirement). */
  name: string;
  /** All tasks in the DAG. */
  tasks: Map<string, TaskNode>;
  /** ISO timestamp of creation. */
  createdAt: string;
  /** Overall DAG status. */
  status: 'planning' | 'executing' | 'completed' | 'failed';
}

export interface ExecutionBatch {
  /** Batch number (0-indexed). */
  batch: number;
  /** Task IDs that can be executed in parallel. */
  taskIds: string[];
  /** Tasks in this batch. */
  tasks: TaskNode[];
}

export interface CriticalPath {
  /** Ordered list of task IDs on the critical path. */
  taskIds: string[];
  /** Total estimated effort on the critical path. */
  totalEffort: number;
  /** Total estimated tokens. */
  totalTokens: number;
}

export interface DAGDiagnostics {
  totalTasks: number;
  completed: number;
  failed: number;
  pending: number;
  running: number;
  parallelBatches: number;
  criticalPathLength: number;
  progressPercent: number;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class DAGPlanner {
  private dags = new Map<string, TaskDAG>();
  private dagCounter = 0;

  /**
   * Create a new task DAG.
   */
  createDAG(name: string): TaskDAG {
    const id = `dag_${++this.dagCounter}_${Date.now()}`;
    const dag: TaskDAG = {
      id,
      name,
      tasks: new Map(),
      createdAt: new Date().toISOString(),
      status: 'planning',
    };
    this.dags.set(id, dag);
    log.debug('DAG created', { id, name });
    return dag;
  }

  /**
   * Add a task node to a DAG.
   */
  addTask(
    dag: TaskDAG,
    task: {
      id: string;
      name: string;
      description?: string;
      deps?: string[];
      estimatedEffort?: number;
      estimatedTokens?: number;
      category?: string;
      priority?: number;
    },
  ): TaskNode {
    // Validate dependencies exist
    const deps = task.deps ?? [];
    for (const dep of deps) {
      if (!dag.tasks.has(dep)) {
        log.warn('Dependency not found in DAG, will be resolved later', {
          task: task.id,
          dep,
        });
      }
    }

    const node: TaskNode = {
      id: task.id,
      name: task.name,
      dependencies: deps,
      priority: task.priority ?? 0,
      status: 'pending',
      statusChangedAt: new Date().toISOString(),
    };
    if (task.description !== undefined) node.description = task.description;
    if (task.estimatedEffort !== undefined) node.estimatedEffort = task.estimatedEffort;
    if (task.estimatedTokens !== undefined) node.estimatedTokens = task.estimatedTokens;
    if (task.category !== undefined) node.category = task.category;

    dag.tasks.set(task.id, node);
    return node;
  }

  /**
   * Remove a task from a DAG.
   */
  removeTask(dag: TaskDAG, taskId: string): boolean {
    const removed = dag.tasks.delete(taskId);

    // Remove this task from other tasks' dependencies
    if (removed) {
      for (const task of dag.tasks.values()) {
        task.dependencies = task.dependencies.filter((d) => d !== taskId);
      }
    }

    return removed;
  }

  /**
   * Add a dependency between two existing tasks.
   */
  addDependency(dag: TaskDAG, fromId: string, toId: string): boolean {
    const fromTask = dag.tasks.get(fromId);
    if (!fromTask) return false;

    if (!fromTask.dependencies.includes(toId)) {
      fromTask.dependencies.push(toId);
    }

    // Check for cycles
    if (this.hasCycle(dag)) {
      fromTask.dependencies = fromTask.dependencies.filter((d) => d !== toId);
      log.warn('Dependency would create cycle, rejected', { from: fromId, to: toId });
      return false;
    }

    return true;
  }

  /**
   * Get topological execution order (respecting dependencies).
   */
  getExecutionOrder(dag: TaskDAG): string[] {
    const visited = new Set<string>();
    const order: string[] = [];
    const visiting = new Set<string>();

    const visit = (taskId: string): boolean => {
      if (visited.has(taskId)) return true;
      if (visiting.has(taskId)) {
        log.error('Cycle detected in DAG', { taskId });
        return false;
      }

      visiting.add(taskId);
      const task = dag.tasks.get(taskId);
      if (!task) return true;

      for (const dep of task.dependencies) {
        if (!visit(dep)) return false;
      }

      visiting.delete(taskId);
      visited.add(taskId);
      order.push(taskId);
      return true;
    };

    for (const taskId of dag.tasks.keys()) {
      if (!visit(taskId)) break;
    }

    return order;
  }

  /**
   * Get execution batches — groups of tasks that can run in parallel.
   */
  getExecutionBatches(dag: TaskDAG): ExecutionBatch[] {
    const batches: ExecutionBatch[] = [];
    const completed = new Set<string>();
    const remaining = new Set(dag.tasks.keys());

    let batchNum = 0;
    while (remaining.size > 0) {
      const batch: string[] = [];

      for (const taskId of remaining) {
        const task = dag.tasks.get(taskId)!;
        const depsReady = task.dependencies.every((d) => completed.has(d));
        if (depsReady) {
          batch.push(taskId);
        }
      }

      if (batch.length === 0) {
        // Remaining tasks have unresolvable dependencies (cycle or missing)
        log.warn('Unresolvable tasks remain', {
          remaining: [...remaining],
        });
        break;
      }

      batches.push({
        batch: batchNum++,
        taskIds: batch,
        tasks: batch.map((id) => dag.tasks.get(id)!),
      });

      for (const id of batch) {
        remaining.delete(id);
        completed.add(id);
      }
    }

    return batches;
  }

  /**
   * Find the critical path (longest path by effort through the DAG).
   */
  getCriticalPath(dag: TaskDAG): CriticalPath {
    const order = this.getExecutionOrder(dag);
    const dist = new Map<string, number>();
    const prev = new Map<string, string | null>();

    // Initialize
    for (const taskId of order) {
      dist.set(taskId, 0);
      prev.set(taskId, null);
    }

    // Relaxation (longest path)
    for (const taskId of order) {
      const task = dag.tasks.get(taskId)!;
      const effort = task.estimatedEffort ?? 1;

      for (const depId of task.dependencies) {
        const depDist = dist.get(depId) ?? 0;
        const newDist = depDist + effort;
        if (newDist > (dist.get(taskId) ?? 0)) {
          dist.set(taskId, newDist);
          prev.set(taskId, depId);
        }
      }
    }

    // Find the end of the critical path (max distance)
    let maxDist = 0;
    let endTask = order[0] ?? '';
    for (const [taskId, d] of dist) {
      if (d >= maxDist) {
        maxDist = d;
        endTask = taskId;
      }
    }

    // Trace back the critical path
    const path: string[] = [];
    let current: string | null | undefined = endTask;
    while (current) {
      path.unshift(current);
      current = prev.get(current);
    }

    return {
      taskIds: path,
      totalEffort: path.reduce(
        (sum, id) => sum + (dag.tasks.get(id)?.estimatedEffort ?? 1),
        0,
      ),
      totalTokens: path.reduce(
        (sum, id) => sum + (dag.tasks.get(id)?.estimatedTokens ?? 0),
        0,
      ),
    };
  }

  /**
   * Get ready-to-execute tasks (pending with all deps completed).
   */
  getReadyTasks(dag: TaskDAG): TaskNode[] {
    const ready: TaskNode[] = [];
    for (const task of dag.tasks.values()) {
      if (task.status !== 'pending') continue;

      const depsReady = task.dependencies.every((depId) => {
        const dep = dag.tasks.get(depId);
        return dep?.status === 'completed';
      });

      if (depsReady) {
        ready.push(task);
      }
    }

    // Sort by priority (descending)
    ready.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    return ready;
  }

  /**
   * Update task status.
   */
  updateTaskStatus(
    dag: TaskDAG,
    taskId: string,
    status: TaskStatus,
    options?: { output?: unknown; error?: string; durationMs?: number; tokens?: number },
  ): void {
    const task = dag.tasks.get(taskId);
    if (!task) return;

    task.status = status;
    task.statusChangedAt = new Date().toISOString();

    if (options?.output) task.output = options.output;
    if (options?.error) task.error = options.error;
    if (options?.durationMs) task.actualDurationMs = options.durationMs;
    if (options?.tokens) task.actualTokens = options.tokens;

    // If a task fails, optionally skip dependents
    if (status === 'failed') {
      this.skipDependents(dag, taskId);
    }

    // Update overall DAG status
    this.updateDAGStatus(dag);
  }

  /**
   * Calculate progress percentage.
   */
  getProgress(dag: TaskDAG): number {
    if (dag.tasks.size === 0) return 100;
    const completed = [...dag.tasks.values()].filter(
      (t) => t.status === 'completed' || t.status === 'skipped',
    ).length;
    return Math.round((completed / dag.tasks.size) * 100);
  }

  /**
   * Get diagnostics for a DAG.
   */
  getDiagnostics(dag: TaskDAG): DAGDiagnostics {
    const tasks = [...dag.tasks.values()];
    const batches = this.getExecutionBatches(dag);
    const criticalPath = this.getCriticalPath(dag);

    return {
      totalTasks: tasks.length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      failed: tasks.filter((t) => t.status === 'failed').length,
      pending: tasks.filter((t) => t.status === 'pending').length,
      running: tasks.filter((t) => t.status === 'running').length,
      parallelBatches: batches.length,
      criticalPathLength: criticalPath.taskIds.length,
      progressPercent: this.getProgress(dag),
    };
  }

  /**
   * Get a DAG by ID.
   */
  getDAG(dagId: string): TaskDAG | undefined {
    return this.dags.get(dagId);
  }

  /**
   * Check for cycles in the DAG.
   */
  hasCycle(dag: TaskDAG): boolean {
    const visiting = new Set<string>();
    const visited = new Set<string>();

    const dfs = (taskId: string): boolean => {
      if (visiting.has(taskId)) return true;
      if (visited.has(taskId)) return false;

      visiting.add(taskId);
      const task = dag.tasks.get(taskId);
      if (task) {
        for (const dep of task.dependencies) {
          if (dfs(dep)) return true;
        }
      }
      visiting.delete(taskId);
      visited.add(taskId);
      return false;
    };

    for (const taskId of dag.tasks.keys()) {
      if (dfs(taskId)) return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private skipDependents(dag: TaskDAG, failedTaskId: string): void {
    for (const task of dag.tasks.values()) {
      if (task.dependencies.includes(failedTaskId) && task.status === 'pending') {
        task.status = 'skipped';
        task.statusChangedAt = new Date().toISOString();
        task.error = `Skipped due to dependency '${failedTaskId}' failure`;
        // Recursively skip dependents
        this.skipDependents(dag, task.id);
      }
    }
  }

  private updateDAGStatus(dag: TaskDAG): void {
    const tasks = [...dag.tasks.values()];
    const allDone = tasks.every(
      (t) => t.status === 'completed' || t.status === 'skipped' || t.status === 'failed',
    );

    if (allDone) {
      const anyFailed = tasks.some((t) => t.status === 'failed');
      dag.status = anyFailed ? 'failed' : 'completed';
    } else if (tasks.some((t) => t.status === 'running')) {
      dag.status = 'executing';
    }
  }
}
