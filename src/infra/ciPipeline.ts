/**
 * CI/CD Pipeline Configuration — GitHub Actions workflow definitions.
 *
 * Generates and manages CI/CD pipeline configurations:
 *   - Multi-stage pipeline (lint → test → build → deploy)
 *   - Environment-specific deployments (staging → production)
 *   - Automated quality gates (coverage thresholds, security scans)
 *   - Parallel execution for speed
 *   - Caching strategies for Node.js
 *   - Release automation with semantic versioning
 *
 * Usage:
 *   const ci = getCIPipelineManager();
 *   const config = ci.generateWorkflow('full');
 *   ci.validateConfig(config);
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('ci-pipeline');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PipelineStage = 'lint' | 'test' | 'build' | 'security' | 'deploy' | 'notify';
export type DeployTarget = 'staging' | 'production' | 'preview';

export interface PipelineStep {
  name: string;
  stage: PipelineStage;
  command: string;
  /** Continue even if this step fails. */
  continueOnError?: boolean;
  /** Environment variables for this step. */
  env?: Record<string, string>;
  /** Only run if condition is met. */
  condition?: string;
  /** Timeout in minutes. */
  timeoutMinutes?: number;
  /** Required secrets. */
  secrets?: string[];
}

export interface PipelineConfig {
  name: string;
  triggers: PipelineTrigger[];
  stages: PipelineStep[];
  /** Node.js version. */
  nodeVersion: string;
  /** Enable dependency caching. */
  cache: boolean;
  /** Artifacts to collect. */
  artifacts: string[];
  /** Environment variables. */
  env: Record<string, string>;
}

export interface PipelineTrigger {
  event: 'push' | 'pull_request' | 'schedule' | 'workflow_dispatch';
  branches?: string[];
  cron?: string;
}

export interface QualityGate {
  name: string;
  metric: string;
  threshold: number;
  operator: 'gte' | 'lte' | 'eq';
}

export interface PipelineRun {
  id: string;
  pipelineName: string;
  status: 'pending' | 'running' | 'passed' | 'failed' | 'cancelled';
  stages: Array<{
    step: PipelineStep;
    status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
    startedAt: string | null;
    completedAt: string | null;
    output?: string;
  }>;
  startedAt: string;
  completedAt: string | null;
  trigger: string;
}

// ---------------------------------------------------------------------------
// Pre-defined pipeline templates
// ---------------------------------------------------------------------------

export function createCIPipelineSteps(): PipelineStep[] {
  return [
    {
      name: 'Install Dependencies',
      stage: 'lint',
      command: 'npm ci',
      timeoutMinutes: 5,
    },
    {
      name: 'TypeScript Check',
      stage: 'lint',
      command: 'npx tsc --noEmit',
      timeoutMinutes: 5,
    },
    {
      name: 'Lint',
      stage: 'lint',
      command: 'npm run lint',
      continueOnError: true,
      timeoutMinutes: 5,
    },
    {
      name: 'Unit Tests',
      stage: 'test',
      command: 'npm run test -- --coverage --ci',
      timeoutMinutes: 10,
      env: { CI: 'true', NODE_ENV: 'test' },
    },
    {
      name: 'Integration Tests',
      stage: 'test',
      command: 'npm run test:integration',
      continueOnError: true,
      timeoutMinutes: 15,
    },
    {
      name: 'Security Audit',
      stage: 'security',
      command: 'npm audit --audit-level=high',
      continueOnError: true,
      timeoutMinutes: 5,
    },
    {
      name: 'Build',
      stage: 'build',
      command: 'npm run build',
      timeoutMinutes: 10,
    },
    {
      name: 'Build Docker Image',
      stage: 'build',
      command: 'docker build -t contextos:${{ github.sha }} .',
      timeoutMinutes: 15,
      condition: "github.ref == 'refs/heads/main'",
    },
  ];
}

export function createDeploySteps(target: DeployTarget): PipelineStep[] {
  const steps: PipelineStep[] = [];

  if (target === 'staging') {
    steps.push({
      name: 'Deploy to Staging',
      stage: 'deploy',
      command: 'npm run deploy:staging',
      timeoutMinutes: 10,
      secrets: ['STAGING_DEPLOY_KEY', 'STAGING_DB_URL'],
      condition: "github.ref == 'refs/heads/develop'",
    });
  }

  if (target === 'production') {
    steps.push({
      name: 'Deploy to Production',
      stage: 'deploy',
      command: 'npm run deploy:production',
      timeoutMinutes: 15,
      secrets: ['PROD_DEPLOY_KEY', 'PROD_DB_URL'],
      condition: "github.ref == 'refs/heads/main'",
    });
  }

  steps.push({
    name: 'Notify Success',
    stage: 'notify',
    command: 'echo "Deployment to ${TARGET} complete"',
    env: { TARGET: target },
    continueOnError: true,
  });

  return steps;
}

// ---------------------------------------------------------------------------
// Quality gates
// ---------------------------------------------------------------------------

export const DEFAULT_QUALITY_GATES: QualityGate[] = [
  { name: 'Code Coverage', metric: 'coverage.percentage', threshold: 80, operator: 'gte' },
  { name: 'Critical Vulnerabilities', metric: 'security.critical', threshold: 0, operator: 'eq' },
  { name: 'Build Size', metric: 'build.sizeKb', threshold: 50_000, operator: 'lte' },
  { name: 'TypeScript Errors', metric: 'lint.tsErrors', threshold: 0, operator: 'eq' },
  { name: 'Test Pass Rate', metric: 'test.passRate', threshold: 100, operator: 'eq' },
];

// ---------------------------------------------------------------------------
// CI Pipeline Manager
// ---------------------------------------------------------------------------

export class CIPipelineManager {
  private pipelines = new Map<string, PipelineConfig>();
  private runs: PipelineRun[] = [];
  private qualityGates: QualityGate[] = [...DEFAULT_QUALITY_GATES];

  /**
   * Register a pipeline configuration.
   */
  registerPipeline(config: PipelineConfig): void {
    this.pipelines.set(config.name, config);
    log.info('Pipeline registered', { name: config.name, stages: config.stages.length });
  }

  /**
   * Generate a full CI/CD workflow configuration.
   */
  generateWorkflow(type: 'ci' | 'cd' | 'full'): PipelineConfig {
    const steps: PipelineStep[] = [];

    if (type === 'ci' || type === 'full') {
      steps.push(...createCIPipelineSteps());
    }

    if (type === 'cd' || type === 'full') {
      steps.push(...createDeploySteps('staging'));
      steps.push(...createDeploySteps('production'));
    }

    const config: PipelineConfig = {
      name: `contextos-${type}`,
      triggers: [
        { event: 'push', branches: ['main', 'develop'] },
        { event: 'pull_request', branches: ['main'] },
      ],
      stages: steps,
      nodeVersion: '20',
      cache: true,
      artifacts: ['coverage/', 'dist/'],
      env: { NODE_ENV: 'production' },
    };

    this.registerPipeline(config);
    return config;
  }

  /**
   * Validate a pipeline configuration.
   */
  validateConfig(config: PipelineConfig): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!config.name) errors.push('Pipeline name is required');
    if (config.stages.length === 0) errors.push('At least one stage is required');
    if (config.triggers.length === 0) errors.push('At least one trigger is required');

    // Check for missing secrets in deploy steps
    for (const step of config.stages) {
      if (step.stage === 'deploy' && (!step.secrets || step.secrets.length === 0)) {
        errors.push(`Deploy step '${step.name}' should have secrets configured`);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * Check quality gates against metrics.
   */
  checkQualityGates(metrics: Record<string, number>): Array<{ gate: QualityGate; passed: boolean; actual: number }> {
    return this.qualityGates.map((gate) => {
      const actual = metrics[gate.metric] ?? 0;
      let passed: boolean;

      switch (gate.operator) {
        case 'gte': passed = actual >= gate.threshold; break;
        case 'lte': passed = actual <= gate.threshold; break;
        case 'eq': passed = actual === gate.threshold; break;
        default: passed = false;
      }

      return { gate, passed, actual };
    });
  }

  /**
   * Get all registered pipelines.
   */
  listPipelines(): string[] {
    return [...this.pipelines.keys()];
  }

  /**
   * Get run history.
   */
  getHistory(limit?: number): PipelineRun[] {
    return this.runs.slice(-(limit ?? 20));
  }

  /**
   * Clear all data.
   */
  clear(): void {
    this.pipelines.clear();
    this.runs = [];
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: CIPipelineManager | null = null;

export function getCIPipelineManager(): CIPipelineManager {
  if (!_instance) {
    _instance = new CIPipelineManager();
  }
  return _instance;
}

export function resetCIPipelineManager(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
