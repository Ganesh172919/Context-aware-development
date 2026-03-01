import { createLogger } from '../core/logging/logger.js';

const log = createLogger('enterprise-onboarding');

export type OnboardingStepStatus = 'pending' | 'in_progress' | 'completed';
export type OnboardingPlanStatus = 'active' | 'completed' | 'canceled';

export interface OnboardingStep {
  id: string;
  title: string;
  status: OnboardingStepStatus;
  startedAt?: string;
  completedAt?: string;
}

export interface OnboardingPlan {
  id: string;
  tenantId: string;
  orgName: string;
  templateId: string;
  status: OnboardingPlanStatus;
  createdAt: string;
  updatedAt: string;
  steps: OnboardingStep[];
  metadata: Record<string, unknown>;
}

export interface OnboardingMetrics {
  totalPlans: number;
  activePlans: number;
  completedPlans: number;
  completionRate: number;
  avgCompletionMinutes: number;
  templates: Record<string, { plans: number; completed: number }>;
}

function templateSteps(templateId: string): Array<{ id: string; title: string }> {
  switch (templateId) {
    case 'enterprise-sso':
      return [
        { id: 'verify-domain', title: 'Verify domain ownership' },
        { id: 'configure-sso', title: 'Configure SSO provider' },
        { id: 'enable-scim', title: 'Enable SCIM provisioning' },
        { id: 'policy-pack', title: 'Apply policy pack' },
      ];
    case 'enterprise-basic':
    default:
      return [
        { id: 'kickoff', title: 'Kickoff call' },
        { id: 'runner-setup', title: 'Install and register runner' },
        { id: 'rbac', title: 'Configure RBAC' },
        { id: 'billing', title: 'Verify billing + limits' },
      ];
  }
}

export class EnterpriseOnboardingEngine {
  private plans = new Map<string, OnboardingPlan>();

  createPlan(tenantId: string, orgName: string, templateId: string): OnboardingPlan {
    const id = `onb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const steps: OnboardingStep[] = templateSteps(templateId).map((s) => ({
      id: s.id,
      title: s.title,
      status: 'pending',
    }));

    const plan: OnboardingPlan = {
      id,
      tenantId,
      orgName,
      templateId,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      steps,
      metadata: {},
    };

    this.plans.set(id, plan);
    log.info('Onboarding plan created', { id, tenantId, templateId });
    return plan;
  }

  getPlan(id: string): OnboardingPlan | undefined {
    return this.plans.get(id);
  }

  listPlans(filter?: { tenantId?: string; status?: OnboardingPlanStatus }): OnboardingPlan[] {
    const plans = [...this.plans.values()];
    return plans.filter((p) => {
      if (filter?.tenantId && p.tenantId !== filter.tenantId) return false;
      if (filter?.status && p.status !== filter.status) return false;
      return true;
    });
  }

  startStep(planId: string, stepId: string): void {
    const plan = this.requirePlan(planId);
    const step = plan.steps.find((s) => s.id === stepId);
    if (!step) throw new Error(`Step "${stepId}" not found`);
    if (step.status === 'completed') return;
    step.status = 'in_progress';
    step.startedAt = new Date().toISOString();
    plan.updatedAt = new Date().toISOString();
  }

  completeStep(planId: string, stepId: string): void {
    const plan = this.requirePlan(planId);
    const step = plan.steps.find((s) => s.id === stepId);
    if (!step) throw new Error(`Step "${stepId}" not found`);
    if (step.status !== 'completed') {
      if (!step.startedAt) step.startedAt = new Date().toISOString();
      step.status = 'completed';
      step.completedAt = new Date().toISOString();
    }
    plan.updatedAt = new Date().toISOString();

    if (plan.steps.every((s) => s.status === 'completed')) {
      plan.status = 'completed';
      log.info('Onboarding plan completed', { planId: plan.id, tenantId: plan.tenantId });
    }
  }

  cancelPlan(planId: string): void {
    const plan = this.requirePlan(planId);
    plan.status = 'canceled';
    plan.updatedAt = new Date().toISOString();
  }

  getMetrics(): OnboardingMetrics {
    const all = [...this.plans.values()];
    const totalPlans = all.length;
    const activePlans = all.filter((p) => p.status === 'active').length;
    const completedPlans = all.filter((p) => p.status === 'completed').length;
    const completionRate = totalPlans > 0 ? completedPlans / totalPlans : 0;

    let completionMinutesTotal = 0;
    let completionMinutesCount = 0;

    const templates: Record<string, { plans: number; completed: number }> = {};
    for (const p of all) {
      templates[p.templateId] ??= { plans: 0, completed: 0 };
      templates[p.templateId]!.plans++;
      if (p.status === 'completed') templates[p.templateId]!.completed++;

      if (p.status === 'completed') {
        const startedAt = Date.parse(p.createdAt);
        const completedAt = Date.parse(p.updatedAt);
        if (Number.isFinite(startedAt) && Number.isFinite(completedAt) && completedAt >= startedAt) {
          completionMinutesTotal += (completedAt - startedAt) / 60000;
          completionMinutesCount++;
        }
      }
    }

    return {
      totalPlans,
      activePlans,
      completedPlans,
      completionRate,
      avgCompletionMinutes: completionMinutesCount > 0 ? completionMinutesTotal / completionMinutesCount : 0,
      templates,
    };
  }

  private requirePlan(id: string): OnboardingPlan {
    const plan = this.plans.get(id);
    if (!plan) throw new Error(`Onboarding plan "${id}" not found`);
    return plan;
  }
}

let _engine: EnterpriseOnboardingEngine | null = null;
export function getOnboardingEngine(): EnterpriseOnboardingEngine {
  if (!_engine) _engine = new EnterpriseOnboardingEngine();
  return _engine;
}

export function resetOnboardingEngine(): void {
  _engine = null;
}

