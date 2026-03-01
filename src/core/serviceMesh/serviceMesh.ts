/**
 * Service Mesh — Production-grade inter-service communication layer.
 *
 * Provides:
 *   - Service discovery and registration
 *   - Load balancing (round-robin, weighted, least-connections)
 *   - Circuit breaking per service endpoint
 *   - Automatic retries with exponential backoff
 *   - Request tracing and correlation
 *   - Health check probing
 *   - Traffic shaping and rate limiting per service
 *   - Sidecar proxy pattern support
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type LoadBalanceStrategy = 'round-robin' | 'weighted' | 'least-connections' | 'random';

export interface ServiceEndpoint {
  id: string;
  host: string;
  port: number;
  weight: number;
  healthy: boolean;
  activeConnections: number;
  lastHealthCheck: number;
  metadata: Record<string, string>;
  region?: string;
  zone?: string;
}

export interface ServiceDefinition {
  name: string;
  version: string;
  endpoints: ServiceEndpoint[];
  loadBalanceStrategy: LoadBalanceStrategy;
  circuitBreaker: CircuitBreakerConfig;
  retryPolicy: RetryPolicyConfig;
  timeout: number;
  healthCheckInterval: number;
  tags: string[];
}

export interface CircuitBreakerConfig {
  failureThreshold: number;
  successThreshold: number;
  timeout: number;
  halfOpenRequests: number;
}

export interface RetryPolicyConfig {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryableErrors: string[];
  backoffMultiplier: number;
}

export type CircuitState = 'closed' | 'open' | 'half-open';

interface CircuitBreakerState {
  state: CircuitState;
  failures: number;
  successes: number;
  lastFailure: number;
  lastSuccess: number;
  nextAttempt: number;
}

export interface MeshRequest {
  service: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: unknown;
  timeout?: number;
  correlationId?: string;
  retryOverride?: Partial<RetryPolicyConfig>;
}

export interface MeshResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  endpoint: string;
  latencyMs: number;
  retries: number;
  correlationId: string;
}

export interface MeshMetrics {
  totalRequests: number;
  totalErrors: number;
  totalRetries: number;
  avgLatencyMs: number;
  p99LatencyMs: number;
  activeCircuitBreakers: number;
  openCircuits: string[];
  serviceHealth: Record<string, { healthy: number; unhealthy: number; total: number }>;
}

export interface TrafficRule {
  service: string;
  maxRps: number;
  burstSize: number;
  priority: number;
  headerMatch?: Record<string, string>;
  retryBudgetPercent: number;
}

// ---------------------------------------------------------------------------
// Circuit Breaker per endpoint
// ---------------------------------------------------------------------------

class EndpointCircuitBreaker {
  private state: CircuitBreakerState;
  private readonly config: CircuitBreakerConfig;

  constructor(config: CircuitBreakerConfig) {
    this.config = config;
    this.state = {
      state: 'closed',
      failures: 0,
      successes: 0,
      lastFailure: 0,
      lastSuccess: 0,
      nextAttempt: 0
    };
  }

  canExecute(): boolean {
    const now = Date.now();
    switch (this.state.state) {
      case 'closed':
        return true;
      case 'open':
        if (now >= this.state.nextAttempt) {
          this.state.state = 'half-open';
          this.state.successes = 0;
          return true;
        }
        return false;
      case 'half-open':
        return this.state.successes < this.config.halfOpenRequests;
    }
  }

  recordSuccess(): void {
    this.state.lastSuccess = Date.now();
    this.state.failures = 0;
    if (this.state.state === 'half-open') {
      this.state.successes++;
      if (this.state.successes >= this.config.successThreshold) {
        this.state.state = 'closed';
        this.state.successes = 0;
      }
    }
  }

  recordFailure(): void {
    this.state.lastFailure = Date.now();
    this.state.failures++;
    if (this.state.failures >= this.config.failureThreshold) {
      this.state.state = 'open';
      this.state.nextAttempt = Date.now() + this.config.timeout;
    }
  }

  getState(): CircuitState {
    return this.state.state;
  }

  reset(): void {
    this.state = {
      state: 'closed',
      failures: 0,
      successes: 0,
      lastFailure: 0,
      lastSuccess: 0,
      nextAttempt: 0
    };
  }
}

// ---------------------------------------------------------------------------
// Load Balancer
// ---------------------------------------------------------------------------

class LoadBalancer {
  private roundRobinIndex = 0;

  selectEndpoint(
    endpoints: ServiceEndpoint[],
    strategy: LoadBalanceStrategy
  ): ServiceEndpoint | null {
    const healthy = endpoints.filter((e) => e.healthy);
    if (healthy.length === 0) return null;

    switch (strategy) {
      case 'round-robin':
        return this.roundRobin(healthy);
      case 'weighted':
        return this.weighted(healthy);
      case 'least-connections':
        return this.leastConnections(healthy);
      case 'random':
        return healthy[Math.floor(Math.random() * healthy.length)]!;
      default:
        return healthy[0]!;
    }
  }

  private roundRobin(endpoints: ServiceEndpoint[]): ServiceEndpoint {
    const endpoint = endpoints[this.roundRobinIndex % endpoints.length]!;
    this.roundRobinIndex++;
    return endpoint;
  }

  private weighted(endpoints: ServiceEndpoint[]): ServiceEndpoint {
    const totalWeight = endpoints.reduce((sum, e) => sum + e.weight, 0);
    let random = Math.random() * totalWeight;
    for (const endpoint of endpoints) {
      random -= endpoint.weight;
      if (random <= 0) return endpoint;
    }
    return endpoints[endpoints.length - 1]!;
  }

  private leastConnections(endpoints: ServiceEndpoint[]): ServiceEndpoint {
    return endpoints.reduce(
      (min, e) => (e.activeConnections < min.activeConnections ? e : min),
      endpoints[0]!
    );
  }
}

// ---------------------------------------------------------------------------
// Traffic Shaper
// ---------------------------------------------------------------------------

class TrafficShaper {
  private readonly buckets = new Map<string, { tokens: number; lastRefill: number }>();
  private readonly rules = new Map<string, TrafficRule>();

  addRule(rule: TrafficRule): void {
    this.rules.set(rule.service, rule);
    this.buckets.set(rule.service, { tokens: rule.burstSize, lastRefill: Date.now() });
  }

  removeRule(service: string): void {
    this.rules.delete(service);
    this.buckets.delete(service);
  }

  canProceed(service: string): boolean {
    const rule = this.rules.get(service);
    if (!rule) return true;

    const bucket = this.buckets.get(service)!;
    const now = Date.now();
    const elapsed = (now - bucket.lastRefill) / 1000;
    bucket.tokens = Math.min(rule.burstSize, bucket.tokens + elapsed * rule.maxRps);
    bucket.lastRefill = now;

    if (bucket.tokens >= 1) {
      bucket.tokens--;
      return true;
    }
    return false;
  }

  getRule(service: string): TrafficRule | undefined {
    return this.rules.get(service);
  }

  getAllRules(): TrafficRule[] {
    return Array.from(this.rules.values());
  }
}

// ---------------------------------------------------------------------------
// Service Mesh implementation
// ---------------------------------------------------------------------------

export class ServiceMesh {
  private readonly services = new Map<string, ServiceDefinition>();
  private readonly circuitBreakers = new Map<string, EndpointCircuitBreaker>();
  private readonly loadBalancer = new LoadBalancer();
  private readonly trafficShaper = new TrafficShaper();
  private readonly latencyHistory: number[] = [];
  private healthCheckTimers = new Map<string, ReturnType<typeof setInterval>>();

  // Metrics
  private totalRequests = 0;
  private totalErrors = 0;
  private totalRetries = 0;

  // ── Service Registration ──

  registerService(service: ServiceDefinition): void {
    this.services.set(service.name, { ...service });
    // Initialize circuit breakers for each endpoint
    for (const endpoint of service.endpoints) {
      const key = `${service.name}:${endpoint.id}`;
      this.circuitBreakers.set(key, new EndpointCircuitBreaker(service.circuitBreaker));
    }
    // Start health check loop
    this.startHealthChecks(service.name);
  }

  deregisterService(name: string): void {
    const service = this.services.get(name);
    if (service) {
      for (const endpoint of service.endpoints) {
        this.circuitBreakers.delete(`${name}:${endpoint.id}`);
      }
    }
    this.stopHealthChecks(name);
    this.services.delete(name);
  }

  addEndpoint(serviceName: string, endpoint: ServiceEndpoint): void {
    const service = this.services.get(serviceName);
    if (!service) throw new Error(`Service '${serviceName}' not found`);
    service.endpoints.push(endpoint);
    const key = `${serviceName}:${endpoint.id}`;
    this.circuitBreakers.set(key, new EndpointCircuitBreaker(service.circuitBreaker));
  }

  removeEndpoint(serviceName: string, endpointId: string): void {
    const service = this.services.get(serviceName);
    if (!service) return;
    service.endpoints = service.endpoints.filter((e) => e.id !== endpointId);
    this.circuitBreakers.delete(`${serviceName}:${endpointId}`);
  }

  // ── Traffic Rules ──

  addTrafficRule(rule: TrafficRule): void {
    this.trafficShaper.addRule(rule);
  }

  removeTrafficRule(service: string): void {
    this.trafficShaper.removeRule(service);
  }

  // ── Request Execution ──

  async sendRequest(request: MeshRequest): Promise<MeshResponse> {
    const correlationId = request.correlationId || this.generateCorrelationId();
    const service = this.services.get(request.service);
    if (!service) {
      throw new Error(`Service '${request.service}' not registered in mesh`);
    }

    // Traffic shaping check
    if (!this.trafficShaper.canProceed(request.service)) {
      this.totalErrors++;
      return {
        status: 429,
        headers: { 'x-correlation-id': correlationId, 'retry-after': '1' },
        body: { error: 'Rate limit exceeded for service', service: request.service },
        endpoint: '',
        latencyMs: 0,
        retries: 0,
        correlationId
      };
    }

    const retryPolicy = { ...service.retryPolicy, ...(request.retryOverride || {}) };
    let lastError: Error | null = null;
    let retries = 0;

    for (let attempt = 0; attempt <= retryPolicy.maxRetries; attempt++) {
      // Select endpoint via load balancer
      const availableEndpoints = service.endpoints.filter((ep) => {
        const cb = this.circuitBreakers.get(`${service.name}:${ep.id}`);
        return cb ? cb.canExecute() : true;
      });

      const endpoint = this.loadBalancer.selectEndpoint(
        availableEndpoints,
        service.loadBalanceStrategy
      );
      if (!endpoint) {
        lastError = new Error(`No healthy endpoints for service '${request.service}'`);
        if (attempt < retryPolicy.maxRetries) {
          retries++;
          this.totalRetries++;
          await this.delay(this.calculateBackoff(attempt, retryPolicy));
          continue;
        }
        break;
      }

      const cbKey = `${service.name}:${endpoint.id}`;
      const cb = this.circuitBreakers.get(cbKey)!;

      try {
        endpoint.activeConnections++;
        this.totalRequests++;
        const startTime = Date.now();
        const timeout = request.timeout || service.timeout;

        // Simulate service call (in production, this would be actual HTTP/gRPC)
        const response = await this.executeServiceCall(endpoint, request, timeout);
        const latencyMs = Date.now() - startTime;

        endpoint.activeConnections = Math.max(0, endpoint.activeConnections - 1);
        this.latencyHistory.push(latencyMs);
        if (this.latencyHistory.length > 10000) this.latencyHistory.shift();

        cb.recordSuccess();

        return {
          status: response.status,
          headers: {
            ...response.headers,
            'x-correlation-id': correlationId,
            'x-mesh-endpoint': endpoint.id
          },
          body: response.body,
          endpoint: endpoint.id,
          latencyMs,
          retries,
          correlationId
        };
      } catch (err) {
        endpoint.activeConnections = Math.max(0, endpoint.activeConnections - 1);
        cb.recordFailure();
        lastError = err instanceof Error ? err : new Error(String(err));

        const isRetryable = retryPolicy.retryableErrors.some(
          (re) => lastError!.message.includes(re) || re === '*'
        );

        if (isRetryable && attempt < retryPolicy.maxRetries) {
          retries++;
          this.totalRetries++;
          await this.delay(this.calculateBackoff(attempt, retryPolicy));
          continue;
        }
        break;
      }
    }

    this.totalErrors++;
    return {
      status: 503,
      headers: { 'x-correlation-id': correlationId },
      body: { error: lastError?.message || 'Service unavailable', service: request.service },
      endpoint: '',
      latencyMs: 0,
      retries,
      correlationId
    };
  }

  // ── Health Checks ──

  private startHealthChecks(serviceName: string): void {
    const service = this.services.get(serviceName);
    if (!service) return;

    const timer = setInterval(async () => {
      for (const endpoint of service.endpoints) {
        try {
          const healthy = await this.probeHealth(endpoint);
          endpoint.healthy = healthy;
          endpoint.lastHealthCheck = Date.now();
          if (healthy) {
            const cb = this.circuitBreakers.get(`${serviceName}:${endpoint.id}`);
            if (cb && cb.getState() === 'open') {
              cb.reset();
            }
          }
        } catch {
          endpoint.healthy = false;
          endpoint.lastHealthCheck = Date.now();
        }
      }
    }, service.healthCheckInterval);

    this.healthCheckTimers.set(serviceName, timer);
  }

  private stopHealthChecks(serviceName: string): void {
    const timer = this.healthCheckTimers.get(serviceName);
    if (timer) {
      clearInterval(timer);
      this.healthCheckTimers.delete(serviceName);
    }
  }

  private async probeHealth(endpoint: ServiceEndpoint): Promise<boolean> {
    // Simulate health check — in production, do actual HTTP GET /health
    return endpoint.healthy;
  }

  // ── Metrics ──

  getMetrics(): MeshMetrics {
    const serviceHealth: MeshMetrics['serviceHealth'] = {};
    const openCircuits: string[] = [];

    for (const [name, service] of this.services) {
      const healthy = service.endpoints.filter((e) => e.healthy).length;
      const unhealthy = service.endpoints.length - healthy;
      serviceHealth[name] = { healthy, unhealthy, total: service.endpoints.length };

      for (const endpoint of service.endpoints) {
        const cb = this.circuitBreakers.get(`${name}:${endpoint.id}`);
        if (cb && cb.getState() === 'open') {
          openCircuits.push(`${name}:${endpoint.id}`);
        }
      }
    }

    const sorted = [...this.latencyHistory].sort((a, b) => a - b);
    const p99Index = Math.floor(sorted.length * 0.99);

    return {
      totalRequests: this.totalRequests,
      totalErrors: this.totalErrors,
      totalRetries: this.totalRetries,
      avgLatencyMs: sorted.length > 0 ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0,
      p99LatencyMs: sorted.length > 0 ? (sorted[p99Index] ?? sorted[sorted.length - 1]!) : 0,
      activeCircuitBreakers: this.circuitBreakers.size,
      openCircuits,
      serviceHealth
    };
  }

  getServiceInfo(name: string): ServiceDefinition | undefined {
    return this.services.get(name);
  }

  listServices(): string[] {
    return Array.from(this.services.keys());
  }

  getEndpointCircuitState(serviceName: string, endpointId: string): CircuitState | undefined {
    return this.circuitBreakers.get(`${serviceName}:${endpointId}`)?.getState();
  }

  // ── Internals ──

  private async executeServiceCall(
    endpoint: ServiceEndpoint,
    request: MeshRequest,
    _timeout: number
  ): Promise<{ status: number; headers: Record<string, string>; body: unknown }> {
    // In production, this would make actual HTTP/gRPC calls.
    // Here we provide a stub that can be overridden for testing.
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: {
        service: request.service,
        method: request.method,
        path: request.path,
        endpoint: `${endpoint.host}:${endpoint.port}`,
        timestamp: new Date().toISOString()
      }
    };
  }

  private calculateBackoff(attempt: number, policy: RetryPolicyConfig): number {
    const delay = Math.min(
      policy.baseDelayMs * Math.pow(policy.backoffMultiplier, attempt),
      policy.maxDelayMs
    );
    // Add jitter ±25%
    const jitter = delay * 0.25 * (Math.random() * 2 - 1);
    return Math.max(0, delay + jitter);
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private generateCorrelationId(): string {
    return `mesh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  // ── Cleanup ──

  shutdown(): void {
    for (const [name] of this.healthCheckTimers) {
      this.stopHealthChecks(name);
    }
    this.services.clear();
    this.circuitBreakers.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _mesh: ServiceMesh | null = null;

export function getServiceMesh(): ServiceMesh {
  if (!_mesh) _mesh = new ServiceMesh();
  return _mesh;
}

export function resetServiceMesh(): void {
  _mesh?.shutdown();
  _mesh = null;
}
