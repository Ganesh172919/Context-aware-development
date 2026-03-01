/**
 * Kubernetes Manifest Generator — Generate K8s deployment manifests for ContextOS.
 *
 * Produces:
 *   - Deployment with resource limits, health probes, and rolling updates
 *   - Service (ClusterIP / LoadBalancer)
 *   - Horizontal Pod Autoscaler (HPA)
 *   - ConfigMap for environment configuration
 *   - Ingress with TLS
 *   - Namespace
 *
 * Usage:
 *   const gen = new K8sManifestGen({ appName: 'contextos-api', namespace: 'production' });
 *   const manifests = gen.generateAll();
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('k8s-manifest-gen');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface K8sConfig {
  appName?: string;
  namespace?: string;
  image?: string;
  replicas?: number;
  port?: number;
  cpuRequest?: string;
  cpuLimit?: string;
  memoryRequest?: string;
  memoryLimit?: string;
  minReplicas?: number;
  maxReplicas?: number;
  targetCpuUtilization?: number;
  domain?: string;
  enableTls?: boolean;
  envVars?: Record<string, string>;
}

export interface K8sManifest {
  kind: string;
  name: string;
  yaml: string;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<K8sConfig> = {
  appName: 'contextos-api',
  namespace: 'contextos',
  image: 'ghcr.io/contextos/api:latest',
  replicas: 3,
  port: 3000,
  cpuRequest: '250m',
  cpuLimit: '1000m',
  memoryRequest: '256Mi',
  memoryLimit: '512Mi',
  minReplicas: 2,
  maxReplicas: 10,
  targetCpuUtilization: 70,
  domain: 'api.contextos.dev',
  enableTls: true,
  envVars: { NODE_ENV: 'production', LOG_LEVEL: 'info' },
};

// ---------------------------------------------------------------------------
// K8s Manifest Generator
// ---------------------------------------------------------------------------

export class K8sManifestGen {
  private readonly config: Required<K8sConfig>;

  constructor(config?: K8sConfig) {
    this.config = {
      appName: config?.appName ?? DEFAULT_CONFIG.appName,
      namespace: config?.namespace ?? DEFAULT_CONFIG.namespace,
      image: config?.image ?? DEFAULT_CONFIG.image,
      replicas: config?.replicas ?? DEFAULT_CONFIG.replicas,
      port: config?.port ?? DEFAULT_CONFIG.port,
      cpuRequest: config?.cpuRequest ?? DEFAULT_CONFIG.cpuRequest,
      cpuLimit: config?.cpuLimit ?? DEFAULT_CONFIG.cpuLimit,
      memoryRequest: config?.memoryRequest ?? DEFAULT_CONFIG.memoryRequest,
      memoryLimit: config?.memoryLimit ?? DEFAULT_CONFIG.memoryLimit,
      minReplicas: config?.minReplicas ?? DEFAULT_CONFIG.minReplicas,
      maxReplicas: config?.maxReplicas ?? DEFAULT_CONFIG.maxReplicas,
      targetCpuUtilization: config?.targetCpuUtilization ?? DEFAULT_CONFIG.targetCpuUtilization,
      domain: config?.domain ?? DEFAULT_CONFIG.domain,
      enableTls: config?.enableTls ?? DEFAULT_CONFIG.enableTls,
      envVars: config?.envVars ?? DEFAULT_CONFIG.envVars,
    };
    log.info('K8s manifest generator initialized', { appName: this.config.appName });
  }

  generateAll(): K8sManifest[] {
    return [
      this.generateNamespace(),
      this.generateConfigMap(),
      this.generateDeployment(),
      this.generateService(),
      this.generateHPA(),
      this.generateIngress(),
    ];
  }

  generateNamespace(): K8sManifest {
    const yaml = `apiVersion: v1
kind: Namespace
metadata:
  name: ${this.config.namespace}
  labels:
    app.kubernetes.io/name: ${this.config.appName}
    app.kubernetes.io/managed-by: contextos-iac`;
    return { kind: 'Namespace', name: this.config.namespace, yaml };
  }

  generateConfigMap(): K8sManifest {
    const envLines = Object.entries(this.config.envVars)
      .map(([k, v]) => `  ${k}: "${v}"`)
      .join('\n');

    const yaml = `apiVersion: v1
kind: ConfigMap
metadata:
  name: ${this.config.appName}-config
  namespace: ${this.config.namespace}
  labels:
    app.kubernetes.io/name: ${this.config.appName}
data:
${envLines}`;
    return { kind: 'ConfigMap', name: `${this.config.appName}-config`, yaml };
  }

  generateDeployment(): K8sManifest {
    const yaml = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${this.config.appName}
  namespace: ${this.config.namespace}
  labels:
    app.kubernetes.io/name: ${this.config.appName}
spec:
  replicas: ${this.config.replicas}
  selector:
    matchLabels:
      app: ${this.config.appName}
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0
  template:
    metadata:
      labels:
        app: ${this.config.appName}
    spec:
      containers:
        - name: ${this.config.appName}
          image: ${this.config.image}
          ports:
            - containerPort: ${this.config.port}
              protocol: TCP
          resources:
            requests:
              cpu: ${this.config.cpuRequest}
              memory: ${this.config.memoryRequest}
            limits:
              cpu: ${this.config.cpuLimit}
              memory: ${this.config.memoryLimit}
          envFrom:
            - configMapRef:
                name: ${this.config.appName}-config
          livenessProbe:
            httpGet:
              path: /health/live
              port: ${this.config.port}
            initialDelaySeconds: 15
            periodSeconds: 20
            timeoutSeconds: 5
          readinessProbe:
            httpGet:
              path: /health/ready
              port: ${this.config.port}
            initialDelaySeconds: 5
            periodSeconds: 10
            timeoutSeconds: 3
          startupProbe:
            httpGet:
              path: /health/live
              port: ${this.config.port}
            failureThreshold: 30
            periodSeconds: 10
      terminationGracePeriodSeconds: 30`;
    return { kind: 'Deployment', name: this.config.appName, yaml };
  }

  generateService(): K8sManifest {
    const yaml = `apiVersion: v1
kind: Service
metadata:
  name: ${this.config.appName}-svc
  namespace: ${this.config.namespace}
  labels:
    app.kubernetes.io/name: ${this.config.appName}
spec:
  type: ClusterIP
  selector:
    app: ${this.config.appName}
  ports:
    - port: 80
      targetPort: ${this.config.port}
      protocol: TCP
      name: http`;
    return { kind: 'Service', name: `${this.config.appName}-svc`, yaml };
  }

  generateHPA(): K8sManifest {
    const yaml = `apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: ${this.config.appName}-hpa
  namespace: ${this.config.namespace}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: ${this.config.appName}
  minReplicas: ${this.config.minReplicas}
  maxReplicas: ${this.config.maxReplicas}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: ${this.config.targetCpuUtilization}
    - type: Resource
      resource:
        name: memory
        target:
          type: Utilization
          averageUtilization: 80`;
    return { kind: 'HorizontalPodAutoscaler', name: `${this.config.appName}-hpa`, yaml };
  }

  generateIngress(): K8sManifest {
    const tlsBlock = this.config.enableTls ? `
  tls:
    - hosts:
        - ${this.config.domain}
      secretName: ${this.config.appName}-tls` : '';

    const yaml = `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: ${this.config.appName}-ingress
  namespace: ${this.config.namespace}
  annotations:
    nginx.ingress.kubernetes.io/ssl-redirect: "${this.config.enableTls}"
    nginx.ingress.kubernetes.io/rate-limit: "100"
    nginx.ingress.kubernetes.io/proxy-body-size: "10m"
spec:${tlsBlock}
  rules:
    - host: ${this.config.domain}
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: ${this.config.appName}-svc
                port:
                  number: 80`;
    return { kind: 'Ingress', name: `${this.config.appName}-ingress`, yaml };
  }

  /**
   * Generate all manifests as one combined YAML document.
   */
  toCombinedYaml(): string {
    return this.generateAll().map((m) => m.yaml).join('\n---\n');
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: K8sManifestGen | null = null;

export function getK8sManifestGen(config?: K8sConfig): K8sManifestGen {
  if (!_instance) _instance = new K8sManifestGen(config);
  return _instance;
}

export function resetK8sManifestGen(): void { _instance = null; }
