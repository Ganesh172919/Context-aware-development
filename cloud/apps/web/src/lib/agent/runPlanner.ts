import { createHash } from 'node:crypto';

export type AgentTaskPhase = 'analysis' | 'design' | 'implementation' | 'validation' | 'hardening';

export type PlannedAgentTask = {
  id: string;
  order: number;
  phase: AgentTaskPhase;
  title: string;
  details: Record<string, unknown>;
};

export type PlannedAgentRun = {
  family: 'setup' | 'refactor' | 'debugging' | 'release' | 'general';
  summary: string;
  acceptanceCriteria: string[];
  riskProfile: 'low' | 'medium' | 'high';
  tasks: PlannedAgentTask[];
};

function hash12(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 12);
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/g)
      .map((token) => token.trim())
      .filter(Boolean)
  );
}

function inferFamily(requirement: string): PlannedAgentRun['family'] {
  const tokens = tokenize(requirement);
  const has = (...values: string[]) => values.some((value) => tokens.has(value));
  if (has('refactor', 'rewrite', 'cleanup', 'modularize')) return 'refactor';
  if (has('debug', 'fix', 'incident', 'bug', 'failure')) return 'debugging';
  if (has('release', 'deploy', 'publish', 'launch')) return 'release';
  if (has('bootstrap', 'onboard', 'setup', 'initialize')) return 'setup';
  return 'general';
}

function riskFromRequirement(requirement: string): PlannedAgentRun['riskProfile'] {
  const tokens = tokenize(requirement);
  const has = (...values: string[]) => values.some((value) => tokens.has(value));
  if (has('migration', 'breaking', 'security', 'multi-region', 'enterprise')) return 'high';
  if (has('billing', 'performance', 'scalability', 'auth', 'api')) return 'medium';
  return 'low';
}

function baseAcceptanceCriteria(): string[] {
  return [
    'All generated artifacts must pass static checks and schema validation.',
    'Changes must preserve backward compatibility for existing v1 API consumers.',
    'All new behaviors must emit audit-ready and traceable metadata.',
    'No unsafe or destructive mutations may execute without explicit approval controls.'
  ];
}

function phaseTemplateForFamily(family: PlannedAgentRun['family']): Array<{
  phase: AgentTaskPhase;
  title: string;
}> {
  const common: Array<{ phase: AgentTaskPhase; title: string }> = [
    { phase: 'analysis', title: 'Parse requirement and constraints' },
    { phase: 'design', title: 'Generate execution plan and interfaces' },
    { phase: 'implementation', title: 'Produce code and migration artifacts' },
    { phase: 'validation', title: 'Run validation and quality gates' },
    { phase: 'hardening', title: 'Apply safety, cost, and reliability checks' }
  ];
  if (family === 'debugging') {
    return [
      { phase: 'analysis', title: 'Reproduce issue and isolate root cause' },
      { phase: 'design', title: 'Design minimal-risk fix strategy' },
      { phase: 'implementation', title: 'Apply patch with regression safeguards' },
      { phase: 'validation', title: 'Execute targeted regression suite' },
      { phase: 'hardening', title: 'Confirm no architecture or policy regressions' }
    ];
  }
  if (family === 'release') {
    return [
      { phase: 'analysis', title: 'Assess release readiness and blockers' },
      { phase: 'design', title: 'Assemble release implementation plan' },
      { phase: 'implementation', title: 'Execute release preparation tasks' },
      { phase: 'validation', title: 'Run full release verification gates' },
      { phase: 'hardening', title: 'Capture evidence and rollback paths' }
    ];
  }
  return common;
}

export function buildAgentRunPlan(input: { requirement: string }): PlannedAgentRun {
  const requirement = input.requirement.trim();
  if (requirement.length === 0) throw new Error('requirement must not be empty');

  const family = inferFamily(requirement);
  const riskProfile = riskFromRequirement(requirement);
  const phases = phaseTemplateForFamily(family);
  const base = hash12(`${family}\n${requirement}`);

  const tasks = phases.map((phase, index) => {
    const order = index + 1;
    const id = `agt_${base}_${String(order).padStart(2, '0')}`;
    return {
      id,
      order,
      phase: phase.phase,
      title: phase.title,
      details: {
        requirement,
        family,
        risk_profile: riskProfile,
        expected_output: phase.phase === 'implementation' ? 'code_artifacts' : 'run_metadata'
      }
    } satisfies PlannedAgentTask;
  });

  return {
    family,
    summary: `Autonomous ${family} plan with ${tasks.length} phases.`,
    acceptanceCriteria: baseAcceptanceCriteria(),
    riskProfile,
    tasks
  };
}
