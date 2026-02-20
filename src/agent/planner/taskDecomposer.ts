/**
 * Task Decomposer
 *
 * Breaks high-level user requirements into atomic, ordered subtasks.
 *
 * Decomposition strategy:
 *   1. Parse the requirement statement
 *   2. Identify affected components (files, modules, tests)
 *   3. Generate subtask DAG with dependency edges
 *   4. Topological-sort into execution order
 *   5. Estimate effort and risk for each subtask
 *
 * This enables the agent to tackle complex requirements incrementally,
 * validate after each step, and recover from failures at subtask granularity.
 */
import { z } from 'zod';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('task-decomposer');

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export const SubtaskStatusSchema = z.enum([
  'pending',
  'in_progress',
  'completed',
  'failed',
  'skipped',
  'blocked',
]);
export type SubtaskStatus = z.infer<typeof SubtaskStatusSchema>;

export const SubtaskTypeSchema = z.enum([
  'research',       // Gather context, read files
  'design',         // Plan approach / architecture
  'implement',      // Write / modify code
  'test',           // Write / run tests
  'refactor',       // Improve existing code
  'validate',       // Run checks, linting, type-checking
  'document',       // Update docs / comments
  'configure',      // Update config / env
]);
export type SubtaskType = z.infer<typeof SubtaskTypeSchema>;

export const SubtaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  type: SubtaskTypeSchema,
  status: SubtaskStatusSchema.default('pending'),
  /** IDs of subtasks this depends on. */
  dependsOn: z.array(z.string()).default([]),
  /** Estimated effort: 1 (trivial) – 5 (complex). */
  effort: z.number().int().min(1).max(5).default(2),
  /** Risk assessment: 1 (safe) – 5 (may break things). */
  risk: z.number().int().min(1).max(5).default(1),
  /** Files likely affected. */
  affectedFiles: z.array(z.string()).default([]),
  /** Validation commands to run after this subtask. */
  validationCommands: z.array(z.string()).default([]),
  /** Result / output of completed subtask. */
  result: z.string().optional(),
  /** Error message if failed. */
  error: z.string().optional(),
  /** Start timestamp. */
  startedAt: z.string().datetime().optional(),
  /** Completion timestamp. */
  completedAt: z.string().datetime().optional(),
});
export type Subtask = z.infer<typeof SubtaskSchema>;

export const DecompositionPlanSchema = z.object({
  id: z.string(),
  requirement: z.string(),
  summary: z.string(),
  subtasks: z.array(SubtaskSchema),
  createdAt: z.string().datetime(),
  totalEffort: z.number().int().min(0),
  maxRisk: z.number().int().min(0),
});
export type DecompositionPlan = z.infer<typeof DecompositionPlanSchema>;

// ---------------------------------------------------------------------------
// Decomposition engine
// ---------------------------------------------------------------------------

let _planCounter = 0;
let _subtaskCounter = 0;

function nextPlanId(): string {
  return `plan_${Date.now()}_${++_planCounter}`;
}

function nextSubtaskId(): string {
  return `st_${++_subtaskCounter}`;
}

/**
 * Decompose a high-level requirement into ordered subtasks.
 *
 * The decomposition uses a heuristic approach:
 *   - Always start with a research/context-gathering step
 *   - Design step if the requirement is complex
 *   - Implementation steps for each affected module
 *   - Test step after implementation
 *   - Validation step at the end
 */
export function decomposeRequirement(options: {
  requirement: string;
  projectContext?: {
    existingFiles?: string[];
    language?: string;
    hasTests?: boolean;
    hasLinter?: boolean;
  };
}): DecompositionPlan {
  const { requirement, projectContext } = options;

  log.info('Decomposing requirement', { requirement: requirement.slice(0, 100) });

  const subtasks: Subtask[] = [];

  // Step 1: Research / context gathering
  const researchTask = createSubtask({
    title: 'Gather context and understand requirements',
    description: `Read relevant files and context to understand the current state before making changes. Requirement: ${requirement}`,
    type: 'research',
    effort: 1,
    risk: 1,
    validationCommands: [],
  });
  subtasks.push(researchTask);

  // Step 2: Design (for non-trivial requirements)
  const isComplex = requirement.length > 100 || requirement.includes('refactor') || requirement.includes('architecture');
  if (isComplex) {
    const designTask = createSubtask({
      title: 'Design implementation approach',
      description: 'Outline the approach, identify affected files, and plan the changes.',
      type: 'design',
      effort: 2,
      risk: 1,
      dependsOn: [researchTask.id],
    });
    subtasks.push(designTask);
  }

  // Step 3: Implementation
  const implTask = createSubtask({
    title: 'Implement changes',
    description: `Implement the required changes: ${requirement}`,
    type: 'implement',
    effort: 3,
    risk: 3,
    dependsOn: [subtasks[subtasks.length - 1]!.id],
  });
  subtasks.push(implTask);

  // Step 4: Write tests (if project has tests)
  if (projectContext?.hasTests !== false) {
    const testTask = createSubtask({
      title: 'Write or update tests',
      description: 'Add/update test cases to cover the new/changed functionality.',
      type: 'test',
      effort: 2,
      risk: 1,
      dependsOn: [implTask.id],
    });
    subtasks.push(testTask);
  }

  // Step 5: Validate
  const validateTask = createSubtask({
    title: 'Validate changes',
    description: 'Run type-checks, linting, and tests to ensure nothing is broken.',
    type: 'validate',
    effort: 1,
    risk: 1,
    dependsOn: [subtasks[subtasks.length - 1]!.id],
    validationCommands: buildValidationCommands(projectContext),
  });
  subtasks.push(validateTask);

  const plan: DecompositionPlan = {
    id: nextPlanId(),
    requirement,
    summary: `Decomposed into ${subtasks.length} subtasks`,
    subtasks,
    createdAt: new Date().toISOString(),
    totalEffort: subtasks.reduce((sum, t) => sum + t.effort, 0),
    maxRisk: Math.max(...subtasks.map((t) => t.risk)),
  };

  log.info('Decomposition complete', {
    planId: plan.id,
    subtaskCount: subtasks.length,
    totalEffort: plan.totalEffort,
  });

  return plan;
}

/**
 * Create a subtask with defaults applied.
 */
function createSubtask(input: {
  title: string;
  description: string;
  type: SubtaskType;
  effort?: number;
  risk?: number;
  dependsOn?: string[];
  affectedFiles?: string[];
  validationCommands?: string[];
}): Subtask {
  return SubtaskSchema.parse({
    id: nextSubtaskId(),
    ...input,
  });
}

/**
 * Build default validation commands based on project context.
 */
function buildValidationCommands(
  ctx?: { language?: string; hasTests?: boolean; hasLinter?: boolean },
): string[] {
  const commands: string[] = [];

  if (ctx?.language === 'typescript' || !ctx?.language) {
    commands.push('npx tsc --noEmit');
  }

  if (ctx?.hasLinter !== false) {
    commands.push('npm run lint');
  }

  if (ctx?.hasTests !== false) {
    commands.push('npm test');
  }

  return commands;
}

// ---------------------------------------------------------------------------
// Plan execution helpers
// ---------------------------------------------------------------------------

/**
 * Get the next executable subtask (all dependencies completed).
 */
export function getNextExecutableSubtask(plan: DecompositionPlan): Subtask | null {
  for (const subtask of plan.subtasks) {
    if (subtask.status !== 'pending') continue;

    const depsCompleted = subtask.dependsOn.every((depId) => {
      const dep = plan.subtasks.find((t) => t.id === depId);
      return dep?.status === 'completed' || dep?.status === 'skipped';
    });

    if (depsCompleted) return subtask;
  }
  return null;
}

/**
 * Get all subtasks that can be executed in parallel (no mutual dependencies).
 */
export function getParallelExecutableSubtasks(plan: DecompositionPlan): Subtask[] {
  const executable: Subtask[] = [];
  for (const subtask of plan.subtasks) {
    if (subtask.status !== 'pending') continue;

    const depsCompleted = subtask.dependsOn.every((depId) => {
      const dep = plan.subtasks.find((t) => t.id === depId);
      return dep?.status === 'completed' || dep?.status === 'skipped';
    });

    if (depsCompleted) executable.push(subtask);
  }
  return executable;
}

/**
 * Mark a subtask as started.
 */
export function startSubtask(plan: DecompositionPlan, subtaskId: string): void {
  const subtask = plan.subtasks.find((t) => t.id === subtaskId);
  if (subtask) {
    subtask.status = 'in_progress';
    subtask.startedAt = new Date().toISOString();
  }
}

/**
 * Mark a subtask as completed.
 */
export function completeSubtask(
  plan: DecompositionPlan,
  subtaskId: string,
  result?: string,
): void {
  const subtask = plan.subtasks.find((t) => t.id === subtaskId);
  if (subtask) {
    subtask.status = 'completed';
    subtask.completedAt = new Date().toISOString();
    subtask.result = result;
  }
}

/**
 * Mark a subtask as failed.
 */
export function failSubtask(
  plan: DecompositionPlan,
  subtaskId: string,
  error: string,
): void {
  const subtask = plan.subtasks.find((t) => t.id === subtaskId);
  if (subtask) {
    subtask.status = 'failed';
    subtask.completedAt = new Date().toISOString();
    subtask.error = error;
  }
}

/**
 * Check if the plan is fully complete (all tasks done or skipped).
 */
export function isPlanComplete(plan: DecompositionPlan): boolean {
  return plan.subtasks.every(
    (t) => t.status === 'completed' || t.status === 'skipped',
  );
}

/**
 * Check if the plan has any failures.
 */
export function hasPlanFailures(plan: DecompositionPlan): boolean {
  return plan.subtasks.some((t) => t.status === 'failed');
}

/**
 * Get progress summary.
 */
export function getPlanProgress(plan: DecompositionPlan): {
  total: number;
  completed: number;
  failed: number;
  pending: number;
  inProgress: number;
  percentComplete: number;
} {
  const total = plan.subtasks.length;
  const completed = plan.subtasks.filter((t) => t.status === 'completed' || t.status === 'skipped').length;
  const failed = plan.subtasks.filter((t) => t.status === 'failed').length;
  const inProgress = plan.subtasks.filter((t) => t.status === 'in_progress').length;
  const pending = plan.subtasks.filter((t) => t.status === 'pending' || t.status === 'blocked').length;

  return {
    total,
    completed,
    failed,
    pending,
    inProgress,
    percentComplete: total > 0 ? Math.round((completed / total) * 100) : 0,
  };
}
