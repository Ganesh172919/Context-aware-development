/**
 * Container Orchestration — Multi-stage Docker + Helm chart management.
 *
 * Provides container lifecycle management:
 *   - Multi-stage Docker build config generation
 *   - Helm chart value management
 *   - Container health check definitions
 *   - Resource limits and scaling policies
 *   - Image registry management
 *   - Rolling deployment strategies
 *
 * Usage:
 *   const orch = getContainerOrchestrator();
 *   const dockerConfig = orch.generateDockerConfig({ target: 'production' });
 *   const helmValues = orch.generateHelmValues('staging');
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('container-orchestrator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DeploymentStrategy = 'rolling' | 'blue-green' | 'canary';

export interface DockerConfig {
  baseImage: string;
  nodeVersion: string;
  stages: DockerStage[];
  healthCheck: HealthCheckConfig;
  labels: Record<string, string>;
  exposedPorts: number[];
}

export interface DockerStage {
  name: string;
  from: string;
  commands: string[];
  copyFrom?: string;
}

export interface HealthCheckConfig {
  endpoint: string;
  intervalSeconds: number;
  timeoutSeconds: number;
  retries: number;
  startPeriodSeconds: number;
}

export interface ResourceLimits {
  cpuRequest: string;
  cpuLimit: string;
  memoryRequest: string;
  memoryLimit: string;
}

export interface ScalingPolicy {
  minReplicas: number;
  maxReplicas: number;
  targetCPUPercent: number;
  targetMemoryPercent: number;
  scaleDownStabilizationSeconds: number;
}

export interface HelmValues {
  replicaCount: number;
  image: { repository: string; tag: string; pullPolicy: string };
  service: { type: string; port: number };
  resources: ResourceLimits;
  autoscaling: ScalingPolicy;
  healthCheck: HealthCheckConfig;
  env: Record<string, string>;
  secrets: string[];
  ingress: { enabled: boolean; host: string; tls: boolean };
  strategy: DeploymentStrategy;
}

// ---------------------------------------------------------------------------
// Default configurations per environment
// ---------------------------------------------------------------------------

const ENV_DEFAULTS: Record<string, Partial<HelmValues>> = {
  development: {
    replicaCount: 1,
    resources: { cpuRequest: '100m', cpuLimit: '500m', memoryRequest: '128Mi', memoryLimit: '512Mi' },
    autoscaling: { minReplicas: 1, maxReplicas: 2, targetCPUPercent: 80, targetMemoryPercent: 80, scaleDownStabilizationSeconds: 60 },
  },
  staging: {
    replicaCount: 2,
    resources: { cpuRequest: '250m', cpuLimit: '1000m', memoryRequest: '256Mi', memoryLimit: '1Gi' },
    autoscaling: { minReplicas: 2, maxReplicas: 5, targetCPUPercent: 70, targetMemoryPercent: 75, scaleDownStabilizationSeconds: 120 },
  },
  production: {
    replicaCount: 3,
    resources: { cpuRequest: '500m', cpuLimit: '2000m', memoryRequest: '512Mi', memoryLimit: '2Gi' },
    autoscaling: { minReplicas: 3, maxReplicas: 20, targetCPUPercent: 60, targetMemoryPercent: 70, scaleDownStabilizationSeconds: 300 },
  },
};

// ---------------------------------------------------------------------------
// Container Orchestrator
// ---------------------------------------------------------------------------

export class ContainerOrchestrator {
  private helmOverrides = new Map<string, Partial<HelmValues>>();
  private registryUrl = 'ghcr.io/contextos';

  /**
   * Generate multi-stage Dockerfile configuration.
   */
  generateDockerConfig(options?: { target?: string; nodeVersion?: string }): DockerConfig {
    const nodeVersion = options?.nodeVersion ?? '20-alpine';

    return {
      baseImage: `node:${nodeVersion}`,
      nodeVersion,
      stages: [
        {
          name: 'deps',
          from: `node:${nodeVersion}`,
          commands: [
            'WORKDIR /app',
            'COPY package.json package-lock.json ./',
            'RUN npm ci --only=production',
            'COPY package.json package-lock.json /tmp/',
            'RUN cd /tmp && npm ci',
          ],
        },
        {
          name: 'build',
          from: `node:${nodeVersion}`,
          commands: [
            'WORKDIR /app',
            'COPY --from=deps /tmp/node_modules ./node_modules',
            'COPY . .',
            'RUN npm run build',
            'RUN npm prune --production',
          ],
        },
        {
          name: 'runtime',
          from: `node:${nodeVersion}`,
          commands: [
            'WORKDIR /app',
            'RUN addgroup -g 1001 -S nodejs && adduser -S contextos -u 1001',
            'COPY --from=build /app/dist ./dist',
            'COPY --from=build /app/node_modules ./node_modules',
            'COPY --from=build /app/package.json ./',
            'USER contextos',
            'EXPOSE 3000',
            'ENV NODE_ENV=production',
            'CMD ["node", "dist/server/index.js"]',
          ],
        },
      ],
      healthCheck: {
        endpoint: '/api/health',
        intervalSeconds: 30,
        timeoutSeconds: 5,
        retries: 3,
        startPeriodSeconds: 30,
      },
      labels: {
        'org.opencontainers.image.source': 'https://github.com/contextos/contextos',
        'org.opencontainers.image.description': 'ContextOS AI Platform',
      },
      exposedPorts: [3000],
    };
  }

  /**
   * Generate Helm chart values for an environment.
   */
  generateHelmValues(environment: string, imageTag?: string): HelmValues {
    const defaults = ENV_DEFAULTS[environment] ?? ENV_DEFAULTS['development']!;
    const overrides = this.helmOverrides.get(environment) ?? {};

    const values: HelmValues = {
      replicaCount: overrides.replicaCount ?? defaults.replicaCount ?? 1,
      image: {
        repository: `${this.registryUrl}/contextos`,
        tag: imageTag ?? 'latest',
        pullPolicy: environment === 'production' ? 'IfNotPresent' : 'Always',
      },
      service: { type: 'ClusterIP', port: 3000 },
      resources: overrides.resources ?? defaults.resources ?? {
        cpuRequest: '100m', cpuLimit: '500m', memoryRequest: '128Mi', memoryLimit: '512Mi',
      },
      autoscaling: overrides.autoscaling ?? defaults.autoscaling ?? {
        minReplicas: 1, maxReplicas: 3, targetCPUPercent: 70, targetMemoryPercent: 80, scaleDownStabilizationSeconds: 120,
      },
      healthCheck: {
        endpoint: '/api/health',
        intervalSeconds: 30, timeoutSeconds: 5, retries: 3, startPeriodSeconds: 30,
      },
      env: {
        NODE_ENV: environment === 'production' ? 'production' : 'development',
        LOG_LEVEL: environment === 'production' ? 'info' : 'debug',
      },
      secrets: ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'STRIPE_SECRET_KEY'],
      ingress: {
        enabled: environment !== 'development',
        host: environment === 'production' ? 'api.contextos.dev' : `${environment}.contextos.dev`,
        tls: true,
      },
      strategy: environment === 'production' ? 'blue-green' : 'rolling',
    };

    return values;
  }

  /**
   * Set custom Helm value overrides for an environment.
   */
  setHelmOverrides(environment: string, overrides: Partial<HelmValues>): void {
    this.helmOverrides.set(environment, overrides);
  }

  /**
   * Set the container registry URL.
   */
  setRegistryUrl(url: string): void {
    this.registryUrl = url;
  }

  /**
   * Generate a Dockerfile string from config.
   */
  toDockerfile(config: DockerConfig): string {
    const lines: string[] = [];

    for (const stage of config.stages) {
      lines.push(`# Stage: ${stage.name}`);
      lines.push(`FROM ${stage.from} AS ${stage.name}`);
      for (const cmd of stage.commands) {
        lines.push(cmd);
      }
      lines.push('');
    }

    lines.push(`HEALTHCHECK --interval=${config.healthCheck.intervalSeconds}s --timeout=${config.healthCheck.timeoutSeconds}s --retries=${config.healthCheck.retries} --start-period=${config.healthCheck.startPeriodSeconds}s \\`);
    lines.push(`  CMD wget -qO- http://localhost:${config.exposedPorts[0]}${config.healthCheck.endpoint} || exit 1`);

    return lines.join('\n');
  }

  /**
   * Clear all overrides.
   */
  clear(): void {
    this.helmOverrides.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ContainerOrchestrator | null = null;

export function getContainerOrchestrator(): ContainerOrchestrator {
  if (!_instance) {
    _instance = new ContainerOrchestrator();
  }
  return _instance;
}

export function resetContainerOrchestrator(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
