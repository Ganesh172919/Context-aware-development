import { tokenizeOrdered } from '../shared/tokenization.js';

export type PlannerTaskFamily =
  | 'setup'
  | 'refactor'
  | 'debugging'
  | 'release'
  | 'extension'
  | 'general';

export type PlannerGoalInput = {
  id: string;
  statement: string;
};

export type PlannerInvariantInput = {
  id: string;
  category: string;
  severity: string;
  statement?: string;
};

export type PlannerComponentInput = {
  id: string;
  status: string;
  dependencies: string[];
};

export type PlannerGraphMetricsInput = {
  orphan_context_ids: string[];
  hotspots: Array<{ id: string; total_degree: number }>;
};

export type PlanTaskInput = {
  task: string;
  family?: PlannerTaskFamily;
  goals?: PlannerGoalInput[];
  invariants?: PlannerInvariantInput[];
  components?: PlannerComponentInput[];
  graphMetrics?: PlannerGraphMetricsInput;
  generatedAt?: string;
};

export type TaskPlanStep = {
  id: string;
  phase: 'pre' | 'action' | 'post';
  title: string;
  checklist: string[];
  protocol_event?: string;
  evidence_hooks: string[];
};

export type TaskPlanSummary = {
  family: PlannerTaskFamily;
  pre_steps: number;
  action_steps: number;
  post_steps: number;
  checklist_items: number;
  evidence_hooks: number;
};

export type TaskPlan = {
  version: 'task-plan.v1';
  generated_at: string;
  task: string;
  family: PlannerTaskFamily;
  goal_ids: string[];
  invariant_ids: string[];
  steps: TaskPlanStep[];
  summary: TaskPlanSummary;
};

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex8(text: string): string {
  return fnv1a32(text).toString(16).toUpperCase().padStart(8, '0');
}

function inferTaskFamily(task: string): PlannerTaskFamily {
  const tokens = new Set(tokenizeOrdered(task));
  const has = (...values: string[]): boolean => values.some((value) => tokens.has(value));
  if (has('debug', 'debugging', 'error', 'failure', 'fix')) return 'debugging';
  if (has('refactor', 'rewrite', 'rename', 'cleanup')) return 'refactor';
  if (has('release', 'publish', 'version', 'tag')) return 'release';
  if (has('extension', 'plugin', 'vscode', 'editor')) return 'extension';
  if (has('setup', 'bootstrap', 'init', 'onboarding')) return 'setup';
  return 'general';
}

function stableSorted<T extends { id: string }>(items: T[]): T[] {
  return items.slice().sort((left, right) => left.id.localeCompare(right.id));
}

function stepId(seed: string): string {
  return `PLN-${hashHex8(seed)}`;
}

function createStep(options: {
  task: string;
  family: PlannerTaskFamily;
  phase: 'pre' | 'action' | 'post';
  index: number;
  title: string;
  checklist: string[];
  protocolEvent?: string;
  evidenceHooks?: string[];
}): TaskPlanStep {
  return {
    id: stepId(
      `${options.task}\n${options.family}\n${options.phase}\n${options.index}\n${options.title}`
    ),
    phase: options.phase,
    title: options.title,
    checklist: options.checklist,
    ...(options.protocolEvent ? { protocol_event: options.protocolEvent } : {}),
    evidence_hooks: options.evidenceHooks ?? []
  };
}

function actionChecklistForFamily(family: PlannerTaskFamily): string[] {
  switch (family) {
    case 'setup':
      return [
        'Create minimal deterministic scaffolding for the target workflow.',
        'Connect stores/schemas before adding new behavior.',
        'Verify command and SDK entrypoints are wired.'
      ];
    case 'refactor':
      return [
        'Isolate behavior-preserving changes from behavior changes.',
        'Update dependent modules in topological order.',
        'Preserve deterministic outputs and schema compatibility.'
      ];
    case 'debugging':
      return [
        'Reproduce failure with deterministic inputs.',
        'Constrain root cause to one subsystem before patching.',
        'Add targeted regression checks.'
      ];
    case 'release':
      return [
        'Finalize changelog-facing behavior changes.',
        'Refresh evidence and benchmark artifacts.',
        'Gate on regression checks before publish.'
      ];
    case 'extension':
      return [
        'Map CLI/SDK capabilities into extension commands.',
        'Preserve thin-wrapper behavior (no duplicate business logic).',
        'Validate UX flows with deterministic command outputs.'
      ];
    case 'general':
    default:
      return [
        'Implement the smallest correct change first.',
        'Preserve schema invariants and deterministic ordering.',
        'Leave explicit evidence for verification.'
      ];
  }
}

export function planTask(input: PlanTaskInput): TaskPlan {
  const task = input.task.trim();
  if (!task) throw new Error('task must not be empty');
  const family = input.family ?? inferTaskFamily(task);
  const goals = stableSorted(input.goals ?? []);
  const invariants = stableSorted(input.invariants ?? []);
  const components = stableSorted(input.components ?? []);
  const graphMetrics = input.graphMetrics;

  const preSteps: TaskPlanStep[] = [];
  preSteps.push(
    createStep({
      task,
      family,
      phase: 'pre',
      index: 1,
      title: 'Build context package and anchors',
      checklist: [
        `Use active goals (${goals.length}) and explicit components (${components.length}) for anchors.`,
        'Confirm retrieval strategy, budget, and expected context package shape.',
        'Capture baseline assumptions for deterministic comparison.'
      ],
      evidenceHooks: ['cad ctx package --explain --json']
    })
  );
  preSteps.push(
    createStep({
      task,
      family,
      phase: 'pre',
      index: 2,
      title: 'Validate invariants before changes',
      checklist: [
        `Check hard constraints from invariants (${invariants.length}).`,
        'Resolve blocking invariant violations before implementation.',
        'Record compliance marker for invariant validation.'
      ],
      protocolEvent: 'invariants_checked',
      evidenceHooks: ['cad check --json']
    })
  );
  preSteps.push(
    createStep({
      task,
      family,
      phase: 'pre',
      index: 3,
      title: 'Define success criteria and exit gates',
      checklist: [
        'Define objective pass/fail outcomes.',
        'Enumerate required tests, docs, and evidence artifacts.',
        'Set explicit completion criteria before coding.'
      ],
      protocolEvent: 'success_criteria_defined'
    })
  );

  const actionSteps: TaskPlanStep[] = [];
  actionSteps.push(
    createStep({
      task,
      family,
      phase: 'action',
      index: 1,
      title: `Execute ${family} work package`,
      checklist: actionChecklistForFamily(family),
      protocolEvent: 'changes_executed'
    })
  );
  if ((graphMetrics?.orphan_context_ids.length ?? 0) > 0) {
    actionSteps.push(
      createStep({
        task,
        family,
        phase: 'action',
        index: 2,
        title: 'Address graph orphan/coverage risks',
        checklist: [
          `Review orphan context units (${graphMetrics?.orphan_context_ids.length ?? 0}).`,
          'Link high-value orphan nodes to active goals/components or deprecate.',
          'Validate graph coverage metrics after updates.'
        ],
        evidenceHooks: ['cad graph stats --json']
      })
    );
  }

  const postSteps: TaskPlanStep[] = [];
  postSteps.push(
    createStep({
      task,
      family,
      phase: 'post',
      index: 1,
      title: 'Run validations and tests',
      checklist: [
        'Run targeted tests for changed modules first.',
        'Run broader suites required by release gates.',
        'Capture final pass/fail evidence.'
      ],
      protocolEvent: 'tests_run',
      evidenceHooks: ['npm test']
    })
  );
  postSteps.push(
    createStep({
      task,
      family,
      phase: 'post',
      index: 2,
      title: 'Update docs and traceability',
      checklist: [
        'Update docs for behavior and schema changes.',
        'Refresh evaluation baselines when metrics intentionally change.',
        'Record rationale in traceability/evidence artifacts.'
      ],
      protocolEvent: 'docs_updated'
    })
  );
  postSteps.push(
    createStep({
      task,
      family,
      phase: 'post',
      index: 3,
      title: 'Record context and close session',
      checklist: [
        'Record decision/context updates in task session outputs.',
        'Close iteration/session with success markers.',
        'Persist evidence manifest references when applicable.'
      ],
      protocolEvent: 'session_closed',
      evidenceHooks: ['cad task close --success true']
    })
  );

  const steps = [...preSteps, ...actionSteps, ...postSteps];
  const checklistItems = steps.reduce((sum, step) => sum + step.checklist.length, 0);
  const evidenceHooks = steps.reduce((sum, step) => sum + step.evidence_hooks.length, 0);
  return {
    version: 'task-plan.v1',
    generated_at: input.generatedAt ?? new Date().toISOString(),
    task,
    family,
    goal_ids: goals.map((goal) => goal.id),
    invariant_ids: invariants.map((invariant) => invariant.id),
    steps,
    summary: {
      family,
      pre_steps: preSteps.length,
      action_steps: actionSteps.length,
      post_steps: postSteps.length,
      checklist_items: checklistItems,
      evidence_hooks: evidenceHooks
    }
  };
}

export function renderTaskPlanMarkdown(plan: TaskPlan): string {
  const lines: string[] = [];
  lines.push('# Task Plan');
  lines.push('');
  lines.push(`- Task: ${plan.task}`);
  lines.push(`- Family: ${plan.family}`);
  lines.push(`- Goals: ${plan.goal_ids.length > 0 ? plan.goal_ids.join(', ') : 'none'}`);
  lines.push(
    `- Invariants: ${plan.invariant_ids.length > 0 ? plan.invariant_ids.join(', ') : 'none'}`
  );
  lines.push(
    `- Summary: pre=${plan.summary.pre_steps}, action=${plan.summary.action_steps}, post=${plan.summary.post_steps}, checklist_items=${plan.summary.checklist_items}`
  );
  lines.push('');

  for (const phase of ['pre', 'action', 'post'] as const) {
    lines.push(`## ${phase.toUpperCase()}`);
    lines.push('');
    for (const step of plan.steps.filter((item) => item.phase === phase)) {
      lines.push(`### ${step.id} - ${step.title}`);
      lines.push('');
      if (step.protocol_event) {
        lines.push(`- Protocol Event: \`${step.protocol_event}\``);
      }
      for (const item of step.checklist) {
        lines.push(`- [ ] ${item}`);
      }
      if (step.evidence_hooks.length > 0) {
        lines.push(
          `- Evidence Hooks: ${step.evidence_hooks.map((hook) => `\`${hook}\``).join(', ')}`
        );
      }
      lines.push('');
    }
  }
  return `${lines.join('\n')}\n`;
}
