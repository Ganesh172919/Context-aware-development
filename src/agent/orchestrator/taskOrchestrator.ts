/**
 * Agent Task Orchestrator — Manages complex multi-step AI agent task execution.
 *
 * Features: task decomposition, sub-task scheduling, dependency DAG,
 * parallel execution, progress tracking, rollback, and resource budgeting.
 */

export type AgentTaskStatus = 'pending' | 'decomposing' | 'running' | 'completed' | 'failed' | 'cancelled' | 'rolled_back';

export interface AgentTask {
  id: string;
  parentId?: string;
  title: string;
  description: string;
  status: AgentTaskStatus;
  subtasks: string[];
  dependencies: string[];
  priority: number;
  estimatedTokens: number;
  actualTokens: number;
  result?: unknown;
  error?: string;
  progress: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  metadata: Record<string, unknown>;
}

export interface TaskBudget {
  maxTokens: number;
  usedTokens: number;
  maxTimeMs: number;
  elapsedMs: number;
  maxSubtasks: number;
  createdSubtasks: number;
}

export type TaskExecutor = (task: AgentTask, ctx: { reportProgress: (pct: number) => void; addTokens: (n: number) => void }) => Promise<unknown>;

let taskSeq = 0;

export class AgentTaskOrchestrator {
  private tasks = new Map<string, AgentTask>();
  private executors = new Map<string, TaskExecutor>();
  private budgets = new Map<string, TaskBudget>();
  private rollbackHandlers = new Map<string, () => Promise<void>>();

  registerExecutor(type: string, executor: TaskExecutor): void { this.executors.set(type, executor); }

  createTask(input: { title: string; description: string; priority?: number; estimatedTokens?: number; parentId?: string; dependencies?: string[]; metadata?: Record<string, unknown> }): AgentTask {
    const task: AgentTask = {
      id: `task_${(++taskSeq).toString(36)}_${Date.now().toString(36)}`,
      ...(input.parentId ? { parentId: input.parentId } : {}),
      title: input.title,
      description: input.description, status: 'pending',
      subtasks: [], dependencies: input.dependencies ?? [],
      priority: input.priority ?? 5,
      estimatedTokens: input.estimatedTokens ?? 10_000,
      actualTokens: 0, progress: 0,
      createdAt: new Date().toISOString(),
      metadata: input.metadata ?? {},
    };
    this.tasks.set(task.id, task);
    if (input.parentId) {
      const parent = this.tasks.get(input.parentId);
      if (parent) parent.subtasks.push(task.id);
    }
    return task;
  }

  decompose(taskId: string, subtaskDefs: Array<{ title: string; description: string; estimatedTokens?: number; dependencies?: string[] }>): AgentTask[] {
    const parent = this.tasks.get(taskId);
    if (!parent) throw new Error(`Task "${taskId}" not found`);
    parent.status = 'decomposing';

    return subtaskDefs.map(def => this.createTask({
      ...def, parentId: taskId, priority: parent.priority,
    }));
  }

  setBudget(taskId: string, budget: Partial<TaskBudget>): void {
    this.budgets.set(taskId, {
      maxTokens: budget.maxTokens ?? 100_000,
      usedTokens: 0,
      maxTimeMs: budget.maxTimeMs ?? 300_000,
      elapsedMs: 0,
      maxSubtasks: budget.maxSubtasks ?? 20,
      createdSubtasks: 0,
    });
  }

  setRollback(taskId: string, handler: () => Promise<void>): void {
    this.rollbackHandlers.set(taskId, handler);
  }

  async execute(taskId: string, executorType: string): Promise<AgentTask> {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error(`Task "${taskId}" not found`);

    // Check dependencies
    for (const depId of task.dependencies) {
      const dep = this.tasks.get(depId);
      if (!dep || dep.status !== 'completed') throw new Error(`Dependency "${depId}" not completed`);
    }

    const executor = this.executors.get(executorType);
    if (!executor) throw new Error(`Executor "${executorType}" not found`);

    task.status = 'running';
    task.startedAt = new Date().toISOString();
    const start = Date.now();

    try {
      const budget = this.budgets.get(taskId);
      task.result = await executor(task, {
        reportProgress: (pct) => { task.progress = Math.min(100, Math.max(0, pct)); },
        addTokens: (n) => { task.actualTokens += n; if (budget) { budget.usedTokens += n; if (budget.usedTokens > budget.maxTokens) throw new Error('Token budget exceeded'); } },
      });
      task.status = 'completed';
      task.progress = 100;
    } catch (err) {
      task.status = 'failed';
      task.error = (err as Error).message;
    }

    task.completedAt = new Date().toISOString();
    const budget = this.budgets.get(taskId);
    if (budget) budget.elapsedMs = Date.now() - start;

    // Update parent progress
    if (task.parentId) this.updateParentProgress(task.parentId);
    return task;
  }

  async executeAll(rootTaskId: string, executorType: string): Promise<AgentTask[]> {
    const root = this.tasks.get(rootTaskId);
    if (!root) throw new Error(`Task "${rootTaskId}" not found`);

    const results: AgentTask[] = [];
    if (root.subtasks.length === 0) {
      results.push(await this.execute(rootTaskId, executorType));
      return results;
    }

    // Execute subtasks in dependency order
    const completed = new Set<string>();
    let progress = true;

    while (progress) {
      progress = false;
      const ready = root.subtasks.filter(id => {
        if (completed.has(id)) return false;
        const t = this.tasks.get(id);
        if (!t || t.status === 'completed' || t.status === 'failed') { completed.add(id); return false; }
        return t.dependencies.every(d => completed.has(d));
      });

      if (ready.length === 0) break;

      const batch = await Promise.allSettled(ready.map(id => this.execute(id, executorType)));
      for (const r of batch) {
        if (r.status === 'fulfilled') { results.push(r.value); completed.add(r.value.id); progress = true; }
      }
    }

    root.status = root.subtasks.every(id => this.tasks.get(id)?.status === 'completed') ? 'completed' : 'failed';
    root.completedAt = new Date().toISOString();
    return results;
  }

  async rollback(taskId: string): Promise<void> {
    const handler = this.rollbackHandlers.get(taskId);
    if (handler) {
      await handler();
      const task = this.tasks.get(taskId);
      if (task) task.status = 'rolled_back';
    }
  }

  cancel(taskId: string): void {
    const task = this.tasks.get(taskId);
    if (task && (task.status === 'pending' || task.status === 'decomposing')) {
      task.status = 'cancelled';
      for (const subId of task.subtasks) this.cancel(subId);
    }
  }

  getTask(id: string): AgentTask | undefined { return this.tasks.get(id); }
  getSubtasks(parentId: string): AgentTask[] {
    const parent = this.tasks.get(parentId);
    if (!parent) return [];
    return parent.subtasks.map(id => this.tasks.get(id)).filter((t): t is AgentTask => !!t);
  }

  getBudget(taskId: string): TaskBudget | undefined { return this.budgets.get(taskId); }

  getMetrics(): { total: number; completed: number; failed: number; running: number; totalTokens: number; avgTokensPerTask: number } {
    const all = [...this.tasks.values()];
    const completed = all.filter(t => t.status === 'completed');
    const totalTokens = all.reduce((s, t) => s + t.actualTokens, 0);
    return {
      total: all.length, completed: completed.length,
      failed: all.filter(t => t.status === 'failed').length,
      running: all.filter(t => t.status === 'running').length,
      totalTokens,
      avgTokensPerTask: completed.length > 0 ? Math.round(totalTokens / completed.length) : 0,
    };
  }

  private updateParentProgress(parentId: string): void {
    const parent = this.tasks.get(parentId);
    if (!parent) return;
    const subtasks = parent.subtasks.map(id => this.tasks.get(id)).filter((t): t is AgentTask => !!t);
    const totalProgress = subtasks.reduce((s, t) => s + t.progress, 0);
    parent.progress = subtasks.length > 0 ? Math.round(totalProgress / subtasks.length) : 0;
  }
}

let orchestrator: AgentTaskOrchestrator | null = null;
export function getTaskOrchestrator(): AgentTaskOrchestrator {
  if (!orchestrator) orchestrator = new AgentTaskOrchestrator();
  return orchestrator;
}
