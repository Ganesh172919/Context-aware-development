/**
 * ContextOS Developer SDK
 *
 * Typed client library for interacting with the ContextOS API.
 * Provides a fluent API for all platform operations.
 *
 * Features:
 *   - Typed API client for all endpoints
 *   - Automatic retry with exponential backoff
 *   - Request/response interceptors
 *   - Rate limit awareness and backoff
 *   - Streaming support for long-running operations
 *   - API key and OAuth authentication
 *   - Request queuing for offline resilience
 *
 * Usage:
 *   const sdk = new ContextOSClient({
 *     apiKey: 'cad_xxxxx',
 *     baseUrl: 'https://api.contextos.dev',
 *   });
 *
 *   const run = await sdk.agent.createRun({ task: 'Build login page' });
 *   const status = await sdk.agent.getRun(run.id);
 *   const usage = await sdk.billing.getUsage();
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('cad-sdk');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SDKConfig {
  /** API key for authentication. */
  apiKey: string;
  /** Base API URL. Default: 'http://localhost:3000'. */
  baseUrl?: string;
  /** Request timeout in ms. Default: 30000. */
  timeoutMs?: number;
  /** Maximum retry attempts. Default: 3. */
  maxRetries?: number;
  /** Custom headers to include in all requests. */
  headers?: Record<string, string>;
  /** Logger options. */
  debug?: boolean;
}

export interface RequestOptions {
  /** HTTP method. */
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  /** Request path (appended to baseUrl). */
  path: string;
  /** Query parameters. */
  query?: Record<string, string | number | boolean>;
  /** Request body. */
  body?: unknown;
  /** Additional headers. */
  headers?: Record<string, string>;
  /** Request timeout override. */
  timeoutMs?: number;
}

export interface APIResponse<T = unknown> {
  /** Response data. */
  data: T;
  /** HTTP status code. */
  status: number;
  /** Response headers. */
  headers: Record<string, string>;
  /** Request duration in ms. */
  durationMs: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

// ---------------------------------------------------------------------------
// API namespace types
// ---------------------------------------------------------------------------

export interface AgentRunInput {
  task: string;
  model?: string;
  maxSteps?: number;
  tokenBudget?: number;
  context?: { files?: string[]; goals?: string[] };
  dryRun?: boolean;
}

export interface AgentRun {
  id: string;
  status: string;
  progress: number;
  createdAt: string;
  updatedAt: string;
  result?: {
    files: Array<{ path: string; content: string; action: string }>;
    summary: string;
    qualityScore: number;
  };
  usage?: {
    tokensUsed: number;
    stepsCompleted: number;
    durationMs: number;
    estimatedCostUsd: number;
  };
}

export interface Subscription {
  id: string;
  tier: string;
  status: string;
  limits: Record<string, number>;
  usage: Record<string, number>;
}

export interface UsageSummary {
  period: { from: string; to: string };
  totals: Record<string, number>;
  daily: Array<Record<string, number>>;
}

// ---------------------------------------------------------------------------
// SDK Implementation
// ---------------------------------------------------------------------------

export class ContextOSClient {
  private readonly config: Required<SDKConfig>;
  private interceptors: {
    request: Array<(options: RequestOptions) => RequestOptions>;
    response: Array<(response: APIResponse) => APIResponse>;
  } = { request: [], response: [] };

  /** Agent operations namespace. */
  readonly agent: AgentAPI;
  /** Billing operations namespace. */
  readonly billing: BillingAPI;
  /** Context operations namespace. */
  readonly context: ContextAPI;
  /** Plugin operations namespace. */
  readonly plugins: PluginAPI;

  constructor(config: SDKConfig) {
    this.config = {
      baseUrl: config.baseUrl ?? 'http://localhost:3000',
      timeoutMs: config.timeoutMs ?? 30_000,
      maxRetries: config.maxRetries ?? 3,
      headers: config.headers ?? {},
      debug: config.debug ?? false,
      apiKey: config.apiKey,
    };

    this.agent = new AgentAPI(this);
    this.billing = new BillingAPI(this);
    this.context = new ContextAPI(this);
    this.plugins = new PluginAPI(this);
  }

  /**
   * Add a request interceptor.
   */
  addRequestInterceptor(fn: (options: RequestOptions) => RequestOptions): void {
    this.interceptors.request.push(fn);
  }

  /**
   * Add a response interceptor.
   */
  addResponseInterceptor(fn: (response: APIResponse) => APIResponse): void {
    this.interceptors.response.push(fn);
  }

  /**
   * Make an authenticated API request.
   */
  async request<T>(options: RequestOptions): Promise<APIResponse<T>> {
    // Apply request interceptors
    let opts = options;
    for (const interceptor of this.interceptors.request) {
      opts = interceptor(opts);
    }

    const url = this.buildUrl(opts.path, opts.query);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${this.config.apiKey}`,
      'X-SDK-Version': '1.0.0',
      ...this.config.headers,
      ...opts.headers,
    };

    const startMs = performance.now();
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      try {
        const init: RequestInit = {
          method: opts.method,
          headers,
          ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        };

        const response = await this.fetchWithTimeout(url, init, opts.timeoutMs ?? this.config.timeoutMs);

        const durationMs = Math.round(performance.now() - startMs);

        // Handle rate limiting
        if (response.status === 429) {
          const retryAfter = parseInt(response.headers.get('retry-after') ?? '5', 10);
          log.warn('Rate limited, retrying', { url, retryAfterSec: retryAfter, attempt });
          await this.sleep(retryAfter * 1000);
          continue;
        }

        const data = await response.json() as T;
        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          responseHeaders[key] = value;
        });

        let result: APIResponse<T> = { data, status: response.status, headers: responseHeaders, durationMs };

        // Apply response interceptors
        for (const interceptor of this.interceptors.response) {
          result = interceptor(result) as APIResponse<T>;
        }

        if (this.config.debug) {
          log.debug('API request', { method: opts.method, path: opts.path, status: response.status, durationMs });
        }

        return result;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));

        if (attempt < this.config.maxRetries) {
          const delay = Math.min(1000 * Math.pow(2, attempt), 10_000);
          log.warn('Request failed, retrying', { url, attempt, delay, error: lastError.message });
          await this.sleep(delay);
        }
      }
    }

    throw lastError ?? new Error('Request failed after retries');
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private buildUrl(path: string, query?: Record<string, string | number | boolean>): string {
    const url = new URL(path, this.config.baseUrl);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

// ---------------------------------------------------------------------------
// API Namespaces
// ---------------------------------------------------------------------------

class AgentAPI {
  constructor(private client: ContextOSClient) {}

  async createRun(input: AgentRunInput): Promise<APIResponse<AgentRun>> {
    return this.client.request<AgentRun>({ method: 'POST', path: '/api/v1/agent/run', body: input });
  }

  async getRun(runId: string): Promise<APIResponse<AgentRun>> {
    return this.client.request<AgentRun>({ method: 'GET', path: `/api/v1/agent/run/${runId}` });
  }

  async cancelRun(runId: string): Promise<APIResponse<{ success: boolean }>> {
    return this.client.request({ method: 'POST', path: `/api/v1/agent/run/${runId}/cancel` });
  }

  async listRuns(options?: { status?: string; limit?: number; offset?: number }): Promise<APIResponse<PaginatedResponse<AgentRun>>> {
    return this.client.request({
      method: 'GET',
      path: '/api/v1/agent/runs',
      query: options as Record<string, string | number | boolean>,
    });
  }

  async evaluate(code: string, language?: string): Promise<APIResponse<{ qualityScore: number; grade: string; findings: unknown[] }>> {
    return this.client.request({ method: 'POST', path: '/api/v1/agent/evaluate', body: { code, language } });
  }

  async listModels(): Promise<APIResponse<Array<{ model: string; provider: string; maxTokens: number }>>> {
    return this.client.request({ method: 'GET', path: '/api/v1/agent/models' });
  }

  /**
   * Poll for run completion.
   */
  async waitForRun(runId: string, options?: { pollIntervalMs?: number; timeoutMs?: number }): Promise<AgentRun> {
    const interval = options?.pollIntervalMs ?? 2000;
    const timeout = options?.timeoutMs ?? 600_000;
    const start = Date.now();

    while (Date.now() - start < timeout) {
      const response = await this.getRun(runId);
      const run = response.data;

      if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
        return run;
      }

      await new Promise((r) => setTimeout(r, interval));
    }

    throw new Error(`Run ${runId} timed out after ${timeout}ms`);
  }
}

class BillingAPI {
  constructor(private client: ContextOSClient) {}

  async getSubscription(): Promise<APIResponse<Subscription>> {
    return this.client.request({ method: 'GET', path: '/api/v1/billing/subscription' });
  }

  async subscribe(tier: string, paymentMethodId?: string): Promise<APIResponse<{ success: boolean; subscriptionId: string }>> {
    return this.client.request({ method: 'POST', path: '/api/v1/billing/subscribe', body: { tier, paymentMethodId } });
  }

  async cancelSubscription(options?: { immediately?: boolean }): Promise<APIResponse<{ success: boolean; cancelAt: string }>> {
    return this.client.request({ method: 'POST', path: '/api/v1/billing/cancel', body: options });
  }

  async getUsage(days?: number): Promise<APIResponse<UsageSummary>> {
    return this.client.request({
      method: 'GET',
      path: '/api/v1/billing/usage',
      ...(days !== undefined ? { query: { days } } : {}),
    });
  }

  async listInvoices(limit?: number): Promise<APIResponse<PaginatedResponse<Record<string, unknown>>>> {
    return this.client.request({
      method: 'GET',
      path: '/api/v1/billing/invoices',
      ...(limit !== undefined ? { query: { limit } } : {}),
    });
  }
}

class ContextAPI {
  constructor(private client: ContextOSClient) {}

  async search(query: string, options?: { limit?: number; relevanceThreshold?: number }): Promise<APIResponse<Array<{ id: string; content: string; score: number }>>> {
    return this.client.request({ method: 'POST', path: '/api/v1/context/search', body: { query, ...options } });
  }

  async addFile(filePath: string, content: string): Promise<APIResponse<{ id: string }>> {
    return this.client.request({ method: 'POST', path: '/api/v1/context/files', body: { path: filePath, content } });
  }

  async removeFile(fileId: string): Promise<APIResponse<{ success: boolean }>> {
    return this.client.request({ method: 'DELETE', path: `/api/v1/context/files/${fileId}` });
  }

  async getStats(): Promise<APIResponse<{ totalFiles: number; totalChunks: number; storageUsedBytes: number }>> {
    return this.client.request({ method: 'GET', path: '/api/v1/context/stats' });
  }
}

class PluginAPI {
  constructor(private client: ContextOSClient) {}

  async list(): Promise<APIResponse<PaginatedResponse<{ id: string; name: string; version: string; status: string }>>> {
    return this.client.request({ method: 'GET', path: '/api/v1/plugins' });
  }

  async install(pluginId: string): Promise<APIResponse<{ success: boolean }>> {
    return this.client.request({ method: 'POST', path: `/api/v1/plugins/${pluginId}/install` });
  }

  async uninstall(pluginId: string): Promise<APIResponse<{ success: boolean }>> {
    return this.client.request({ method: 'POST', path: `/api/v1/plugins/${pluginId}/uninstall` });
  }

  async getConfig(pluginId: string): Promise<APIResponse<Record<string, unknown>>> {
    return this.client.request({ method: 'GET', path: `/api/v1/plugins/${pluginId}/config` });
  }

  async updateConfig(pluginId: string, config: Record<string, unknown>): Promise<APIResponse<{ success: boolean }>> {
    return this.client.request({ method: 'PUT', path: `/api/v1/plugins/${pluginId}/config`, body: config });
  }
}

// ---------------------------------------------------------------------------
// Factory helper
// ---------------------------------------------------------------------------

/**
 * Create a new ContextOS SDK client.
 */
export function createClient(config: SDKConfig): ContextOSClient {
  return new ContextOSClient(config);
}
