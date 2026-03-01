/**
 * Task Plan — Accepts optional decomposed tasks from runner assignment
 * payloads and maps them to phases for evidence and progress reporting.
 *
 * Used by the local agent when receiving tasks from Cloud orchestration
 * (workflow dispatches or user-initiated runs with pre-decomposed tasks).
 */

export interface TaskPlanItem {
  order: number;
  phase: string;
  title: string;
  description?: string;
}

export interface TaskPlan {
  schemaVersion: number;
  tasks: TaskPlanItem[];
  totalPhases: number;
  phases: string[];
}

/**
 * Build a task plan from assignment payload tasks (if provided),
 * or from a single requirement.
 */
export function buildTaskPlan(
  requirement: string,
  assignmentTasks?: Array<{
    order?: number;
    phase?: string;
    title?: string;
    description?: string;
  }>
): TaskPlan {
  if (assignmentTasks && assignmentTasks.length > 0) {
    const tasks: TaskPlanItem[] = assignmentTasks.map((t, i) => {
      const item: TaskPlanItem = {
        order: t.order ?? i + 1,
        phase: t.phase ?? 'implement',
        title: t.title ?? `Task ${i + 1}`,
      };
      if (t.description !== undefined) item.description = t.description;
      return item;
    });

    const phases = [...new Set(tasks.map((t) => t.phase))];

    return {
      schemaVersion: 1,
      tasks,
      totalPhases: phases.length,
      phases
    };
  }

  // Single-task plan for simple requirements
  return {
    schemaVersion: 1,
    tasks: [
      {
        order: 1,
        phase: 'implement',
        title: requirement.length > 80 ? requirement.slice(0, 77) + '...' : requirement
      }
    ],
    totalPhases: 1,
    phases: ['implement']
  };
}

/**
 * Get progress percentage based on completed task count.
 */
export function calculateTaskProgress(
  plan: TaskPlan,
  completedTaskOrders: number[]
): { pct: number; phase: string; message: string } {
  if (plan.tasks.length === 0) {
    return { pct: 100, phase: 'done', message: 'No tasks' };
  }

  const completed = completedTaskOrders.length;
  const total = plan.tasks.length;
  const pct = Math.round((completed / total) * 100);

  // Determine current phase
  const nextTask = plan.tasks.find(
    (t) => !completedTaskOrders.includes(t.order)
  );
  const phase = nextTask?.phase ?? 'done';
  const message = nextTask
    ? `Working on: ${nextTask.title} (${completed}/${total})`
    : `All ${total} tasks completed`;

  return { pct, phase, message };
}

/**
 * Convert task plan to evidence format for run artifacts.
 */
export function taskPlanToEvidence(
  plan: TaskPlan,
  completedTaskOrders: number[],
  taskOutputs: Map<number, Record<string, unknown>>
): Record<string, unknown> {
  return {
    schema_version: plan.schemaVersion,
    total_tasks: plan.tasks.length,
    completed_tasks: completedTaskOrders.length,
    phases: plan.phases,
    tasks: plan.tasks.map((t) => ({
      order: t.order,
      phase: t.phase,
      title: t.title,
      completed: completedTaskOrders.includes(t.order),
      output: taskOutputs.get(t.order) ?? null
    }))
  };
}
