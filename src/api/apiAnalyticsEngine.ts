/**
 * API Analytics Engine — Deep request/response analytics and insights.
 *
 * Endpoint performance tracking, error rate monitoring, latency percentiles,
 * client-level analytics, trending endpoint detection, and SLA compliance.
 */

export interface EndpointMetrics {
  readonly endpoint: string;
  readonly method: string;
  totalRequests: number;
  successCount: number;
  errorCount: number;
  totalLatencyMs: number;
  latencies: number[];
  statusCodes: Record<number, number>;
  lastRequestAt: string;
  bytesIn: number;
  bytesOut: number;
}

export interface ClientMetrics {
  readonly clientId: string;
  readonly tenantId: string;
  totalRequests: number;
  errorCount: number;
  totalLatencyMs: number;
  topEndpoints: Record<string, number>;
  lastRequestAt: string;
  userAgent?: string;
}

export interface ApiRequest {
  readonly endpoint: string;
  readonly method: string;
  readonly statusCode: number;
  readonly latencyMs: number;
  readonly clientId: string;
  readonly tenantId: string;
  readonly timestamp: string;
  readonly bytesIn?: number;
  readonly bytesOut?: number;
  readonly userAgent?: string;
  readonly error?: string;
}

export interface LatencyPercentiles {
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
}

export interface SLACompliance {
  readonly endpoint: string;
  readonly slaTarget: number; // ms
  readonly complianceRate: number; // 0-1
  readonly violationCount: number;
  readonly totalRequests: number;
}

export interface ApiAnalyticsSummary {
  totalRequests: number;
  totalErrors: number;
  errorRate: number;
  avgLatencyMs: number;
  latencyPercentiles: LatencyPercentiles;
  topEndpoints: Array<{ endpoint: string; requests: number; avgLatency: number; errorRate: number }>;
  topClients: Array<{ clientId: string; requests: number }>;
  trendingEndpoints: Array<{ endpoint: string; growthRate: number }>;
  slaCompliance: SLACompliance[];
  requestsPerMinute: number;
}

export class ApiAnalyticsEngine {
  private readonly endpointMetrics: Map<string, EndpointMetrics> = new Map();
  private readonly clientMetrics: Map<string, ClientMetrics> = new Map();
  private readonly recentTimestamps: number[] = [];
  private readonly slaTargets: Map<string, number> = new Map();
  private readonly windowedRequests: Map<string, Array<{ timestamp: number; count: number }>> = new Map();

  record(request: ApiRequest): void {
    const key = `${request.method}:${request.endpoint}`;
    this.recordEndpoint(key, request);
    this.recordClient(request);
    this.recentTimestamps.push(Date.now());
    // Keep only last 5 minutes
    const cutoff = Date.now() - 300_000;
    while (this.recentTimestamps.length > 0 && this.recentTimestamps[0]! < cutoff) {
      this.recentTimestamps.shift();
    }

    // Track trending data
    const minuteKey = request.timestamp.slice(0, 16); // YYYY-MM-DDTHH:MM
    const windowed = this.windowedRequests.get(key) ?? [];
    const lastEntry = windowed[windowed.length - 1];
    if (lastEntry && lastEntry.timestamp === Date.parse(minuteKey)) {
      lastEntry.count++;
    } else {
      windowed.push({ timestamp: Date.parse(minuteKey), count: 1 });
      if (windowed.length > 60) windowed.shift(); // Keep last 60 minutes
    }
    this.windowedRequests.set(key, windowed);
  }

  setSLATarget(endpoint: string, targetMs: number): void {
    this.slaTargets.set(endpoint, targetMs);
  }

  getEndpointMetrics(endpoint: string, method = 'GET'): EndpointMetrics | undefined {
    return this.endpointMetrics.get(`${method}:${endpoint}`);
  }

  getClientMetrics(clientId: string): ClientMetrics | undefined {
    return this.clientMetrics.get(clientId);
  }

  getLatencyPercentiles(endpoint: string, method = 'GET'): LatencyPercentiles {
    const metrics = this.endpointMetrics.get(`${method}:${endpoint}`);
    if (!metrics || metrics.latencies.length === 0) {
      return { p50: 0, p75: 0, p90: 0, p95: 0, p99: 0, max: 0 };
    }
    const sorted = [...metrics.latencies].sort((a, b) => a - b);
    return {
      p50: this.percentile(sorted, 0.5),
      p75: this.percentile(sorted, 0.75),
      p90: this.percentile(sorted, 0.90),
      p95: this.percentile(sorted, 0.95),
      p99: this.percentile(sorted, 0.99),
      max: sorted[sorted.length - 1] ?? 0,
    };
  }

  getSLACompliance(): SLACompliance[] {
    const results: SLACompliance[] = [];
    for (const [endpoint, target] of this.slaTargets) {
      for (const [key, metrics] of this.endpointMetrics) {
        if (key.endsWith(`:${endpoint}`) || key.includes(endpoint)) {
          const violations = metrics.latencies.filter((l) => l > target).length;
          results.push({
            endpoint: key,
            slaTarget: target,
            complianceRate: metrics.totalRequests > 0 ? 1 - (violations / metrics.totalRequests) : 1,
            violationCount: violations,
            totalRequests: metrics.totalRequests,
          });
        }
      }
    }
    return results;
  }

  getTrendingEndpoints(limit = 10): Array<{ endpoint: string; growthRate: number }> {
    const trends: Array<{ endpoint: string; growthRate: number }> = [];

    for (const [key, windowed] of this.windowedRequests) {
      if (windowed.length < 10) continue;
      const firstHalf = windowed.slice(0, Math.floor(windowed.length / 2));
      const secondHalf = windowed.slice(Math.floor(windowed.length / 2));
      const firstAvg = firstHalf.reduce((s, w) => s + w.count, 0) / Math.max(firstHalf.length, 1);
      const secondAvg = secondHalf.reduce((s, w) => s + w.count, 0) / Math.max(secondHalf.length, 1);
      const growthRate = firstAvg > 0 ? (secondAvg - firstAvg) / firstAvg : 0;
      trends.push({ endpoint: key, growthRate });
    }

    return trends.sort((a, b) => Math.abs(b.growthRate) - Math.abs(a.growthRate)).slice(0, limit);
  }

  getSummary(): ApiAnalyticsSummary {
    const allMetrics = [...this.endpointMetrics.values()];
    const totalRequests = allMetrics.reduce((s, m) => s + m.totalRequests, 0);
    const totalErrors = allMetrics.reduce((s, m) => s + m.errorCount, 0);
    const allLatencies = allMetrics.flatMap((m) => m.latencies);

    const topEndpoints = allMetrics
      .sort((a, b) => b.totalRequests - a.totalRequests)
      .slice(0, 10)
      .map((m) => ({
        endpoint: `${m.method}:${m.endpoint}`,
        requests: m.totalRequests,
        avgLatency: m.totalRequests > 0 ? m.totalLatencyMs / m.totalRequests : 0,
        errorRate: m.totalRequests > 0 ? m.errorCount / m.totalRequests : 0,
      }));

    const topClients = [...this.clientMetrics.values()]
      .sort((a, b) => b.totalRequests - a.totalRequests)
      .slice(0, 10)
      .map((c) => ({ clientId: c.clientId, requests: c.totalRequests }));

    return {
      totalRequests,
      totalErrors,
      errorRate: totalRequests > 0 ? totalErrors / totalRequests : 0,
      avgLatencyMs: totalRequests > 0
        ? allMetrics.reduce((s, m) => s + m.totalLatencyMs, 0) / totalRequests : 0,
      latencyPercentiles: allLatencies.length > 0
        ? (() => {
            const sorted = [...allLatencies].sort((a, b) => a - b);
            return {
              p50: this.percentile(sorted, 0.5), p75: this.percentile(sorted, 0.75),
              p90: this.percentile(sorted, 0.90), p95: this.percentile(sorted, 0.95),
              p99: this.percentile(sorted, 0.99), max: sorted[sorted.length - 1] ?? 0,
            };
          })()
        : { p50: 0, p75: 0, p90: 0, p95: 0, p99: 0, max: 0 },
      topEndpoints,
      topClients,
      trendingEndpoints: this.getTrendingEndpoints(5),
      slaCompliance: this.getSLACompliance(),
      requestsPerMinute: this.recentTimestamps.length / 5,
    };
  }

  private recordEndpoint(key: string, req: ApiRequest): void {
    let metrics = this.endpointMetrics.get(key);
    if (!metrics) {
      metrics = {
        endpoint: req.endpoint, method: req.method, totalRequests: 0,
        successCount: 0, errorCount: 0, totalLatencyMs: 0, latencies: [],
        statusCodes: {}, lastRequestAt: '', bytesIn: 0, bytesOut: 0,
      };
      this.endpointMetrics.set(key, metrics);
    }
    metrics.totalRequests++;
    metrics.totalLatencyMs += req.latencyMs;
    metrics.latencies.push(req.latencyMs);
    if (metrics.latencies.length > 10000) metrics.latencies = metrics.latencies.slice(-5000);
    metrics.lastRequestAt = req.timestamp;
    metrics.bytesIn += req.bytesIn ?? 0;
    metrics.bytesOut += req.bytesOut ?? 0;
    metrics.statusCodes[req.statusCode] = (metrics.statusCodes[req.statusCode] ?? 0) + 1;
    if (req.statusCode >= 400) metrics.errorCount++;
    else metrics.successCount++;
  }

  private recordClient(req: ApiRequest): void {
    let metrics = this.clientMetrics.get(req.clientId);
    if (!metrics) {
      const next: ClientMetrics = {
        clientId: req.clientId,
        tenantId: req.tenantId,
        totalRequests: 0,
        errorCount: 0,
        totalLatencyMs: 0,
        topEndpoints: {},
        lastRequestAt: '',
      };
      if (req.userAgent !== undefined) next.userAgent = req.userAgent;
      metrics = next;
      this.clientMetrics.set(req.clientId, metrics);
    }
    metrics.totalRequests++;
    metrics.totalLatencyMs += req.latencyMs;
    metrics.lastRequestAt = req.timestamp;
    if (req.statusCode >= 400) metrics.errorCount++;
    metrics.topEndpoints[req.endpoint] = (metrics.topEndpoints[req.endpoint] ?? 0) + 1;
  }

  private percentile(sorted: number[], p: number): number {
    const idx = Math.ceil(sorted.length * p) - 1;
    return sorted[Math.max(0, idx)] ?? 0;
  }
}

let _engine: ApiAnalyticsEngine | null = null;
export function getApiAnalyticsEngine(): ApiAnalyticsEngine {
  if (!_engine) _engine = new ApiAnalyticsEngine();
  return _engine;
}
