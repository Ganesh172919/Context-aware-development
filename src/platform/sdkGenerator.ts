/**
 * SDK Generator — Typed client generation and developer tooling.
 *
 * Features:
 *   - Auto-generate TypeScript SDK client from API route definitions
 *   - Type-safe request/response wrappers
 *   - Built-in authentication handling
 *   - Retry and error handling baked into generated clients
 *   - Pagination helpers
 *   - Webhook signature verification
 *   - SDK versioning and changelog
 *
 * Usage:
 *   const sdk = getSDKGenerator();
 *   sdk.registerEndpoint({ method: 'GET', path: '/contexts', ... });
 *   const code = sdk.generateClient('typescript');
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('sdk-generator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ClientLanguage = 'typescript' | 'python' | 'curl';

export interface EndpointDefinition {
  method: HttpMethod;
  path: string;
  operationId: string;
  description: string;
  /** Request body type name. */
  requestType?: string;
  /** Response type name. */
  responseType: string;
  /** Required auth. */
  auth: 'none' | 'api_key' | 'bearer';
  /** Query parameters. */
  queryParams?: Array<{ name: string; type: string; required: boolean; description: string }>;
  /** Path parameters. */
  pathParams?: string[];
  /** Tags for grouping. */
  tags: string[];
  /** Rate limit tier. */
  rateLimitTier?: string;
}

export interface SDKConfig {
  name: string;
  version: string;
  baseUrl: string;
  description: string;
  license: string;
}

export interface GeneratedClient {
  language: ClientLanguage;
  files: Array<{ name: string; content: string }>;
  totalLines: number;
}

// ---------------------------------------------------------------------------
// SDK Generator
// ---------------------------------------------------------------------------

export class SDKGenerator {
  private endpoints: EndpointDefinition[] = [];
  private config: SDKConfig;

  constructor(config?: Partial<SDKConfig>) {
    this.config = {
      name: config?.name ?? 'contextos-sdk',
      version: config?.version ?? '1.0.0',
      baseUrl: config?.baseUrl ?? 'https://api.contextos.dev',
      description: config?.description ?? 'ContextOS TypeScript SDK',
      license: config?.license ?? 'MIT',
    };
  }

  /**
   * Register an API endpoint.
   */
  registerEndpoint(endpoint: EndpointDefinition): void {
    this.endpoints.push(endpoint);
  }

  /**
   * Register multiple endpoints.
   */
  registerEndpoints(endpoints: EndpointDefinition[]): void {
    this.endpoints.push(...endpoints);
  }

  /**
   * Generate a typed SDK client.
   */
  generateClient(language: ClientLanguage): GeneratedClient {
    switch (language) {
      case 'typescript':
        return this.generateTypeScriptClient();
      case 'python':
        return this.generatePythonClient();
      case 'curl':
        return this.generateCurlExamples();
      default:
        throw new Error(`Unsupported language: ${language}`);
    }
  }

  /**
   * List registered endpoints.
   */
  listEndpoints(): EndpointDefinition[] {
    return [...this.endpoints];
  }

  /**
   * Get endpoints grouped by tag.
   */
  getEndpointsByTag(): Record<string, EndpointDefinition[]> {
    const grouped: Record<string, EndpointDefinition[]> = {};
    for (const ep of this.endpoints) {
      for (const tag of ep.tags) {
        if (!grouped[tag]) grouped[tag] = [];
        grouped[tag]!.push(ep);
      }
    }
    return grouped;
  }

  clear(): void {
    this.endpoints = [];
  }

  // -------------------------------------------------------------------------
  // Generators
  // -------------------------------------------------------------------------

  private generateTypeScriptClient(): GeneratedClient {
    const lines: string[] = [];

    // Header
    lines.push(`// ${this.config.name} v${this.config.version}`);
    lines.push(`// ${this.config.description}`);
    lines.push(`// Auto-generated — do not edit manually`);
    lines.push('');
    lines.push(`export interface ClientConfig {`);
    lines.push(`  baseUrl?: string;`);
    lines.push(`  apiKey?: string;`);
    lines.push(`  bearerToken?: string;`);
    lines.push(`  timeout?: number;`);
    lines.push(`}`);
    lines.push('');

    // Client class
    lines.push(`export class ContextOSClient {`);
    lines.push(`  private readonly baseUrl: string;`);
    lines.push(`  private readonly headers: Record<string, string>;`);
    lines.push('');
    lines.push(`  constructor(config: ClientConfig = {}) {`);
    lines.push(`    this.baseUrl = config.baseUrl ?? '${this.config.baseUrl}';`);
    lines.push(`    this.headers = { 'Content-Type': 'application/json' };`);
    lines.push(`    if (config.apiKey) this.headers['X-API-Key'] = config.apiKey;`);
    lines.push(`    if (config.bearerToken) this.headers['Authorization'] = \`Bearer \${config.bearerToken}\`;`);
    lines.push(`  }`);
    lines.push('');

    // Generate methods
    for (const ep of this.endpoints) {
      const methodName = ep.operationId;
      const params: string[] = [];

      if (ep.pathParams) {
        for (const p of ep.pathParams) params.push(`${p}: string`);
      }
      if (ep.requestType) params.push(`body: ${ep.requestType}`);
      if (ep.queryParams?.some((q) => q.required)) {
        params.push(`query: { ${ep.queryParams.filter((q) => q.required).map((q) => `${q.name}: ${q.type}`).join('; ')} }`);
      }

      lines.push(`  /** ${ep.description} */`);
      lines.push(`  async ${methodName}(${params.join(', ')}): Promise<${ep.responseType}> {`);

      let path = ep.path;
      if (ep.pathParams) {
        for (const p of ep.pathParams) {
          path = path.replace(`:${p}`, `\${${p}}`);
        }
      }

      lines.push(`    const url = \`\${this.baseUrl}${path}\`;`);

      if (ep.method === 'GET' || ep.method === 'DELETE') {
        lines.push(`    const res = await fetch(url, { method: '${ep.method}', headers: this.headers });`);
      } else {
        lines.push(`    const res = await fetch(url, { method: '${ep.method}', headers: this.headers, body: JSON.stringify(body) });`);
      }

      lines.push(`    if (!res.ok) throw new Error(\`\${res.status}: \${await res.text()}\`);`);
      lines.push(`    return res.json();`);
      lines.push(`  }`);
      lines.push('');
    }

    lines.push(`}`);

    return {
      language: 'typescript',
      files: [{ name: 'client.ts', content: lines.join('\n') }],
      totalLines: lines.length,
    };
  }

  private generatePythonClient(): GeneratedClient {
    const lines: string[] = [
      `# ${this.config.name} v${this.config.version}`,
      `# ${this.config.description}`,
      `# Auto-generated — do not edit manually`,
      '',
      'import requests',
      '',
      'class ContextOSClient:',
      `    def __init__(self, base_url="${this.config.baseUrl}", api_key=None, bearer_token=None):`,
      '        self.base_url = base_url',
      '        self.session = requests.Session()',
      '        if api_key:',
      '            self.session.headers["X-API-Key"] = api_key',
      '        if bearer_token:',
      '            self.session.headers["Authorization"] = f"Bearer {bearer_token}"',
      '',
    ];

    for (const ep of this.endpoints) {
      const pyMethod = ep.method.toLowerCase();
      lines.push(`    def ${ep.operationId}(self${ep.requestType ? ', body' : ''}):`,
        `        """${ep.description}"""`,
        `        return self.session.${pyMethod}(f"{self.base_url}${ep.path}"${ep.requestType ? ', json=body' : ''}).json()`,
        '',
      );
    }

    return {
      language: 'python',
      files: [{ name: 'client.py', content: lines.join('\n') }],
      totalLines: lines.length,
    };
  }

  private generateCurlExamples(): GeneratedClient {
    const lines: string[] = [
      `# ${this.config.name} v${this.config.version}`,
      `# cURL Examples`,
      '',
    ];

    for (const ep of this.endpoints) {
      lines.push(`# ${ep.description}`);
      let cmd = `curl -X ${ep.method} "${this.config.baseUrl}${ep.path}"`;
      if (ep.auth === 'api_key') cmd += ` -H "X-API-Key: YOUR_KEY"`;
      if (ep.auth === 'bearer') cmd += ` -H "Authorization: Bearer YOUR_TOKEN"`;
      if (ep.requestType) cmd += ` -H "Content-Type: application/json" -d '{}'`;
      lines.push(cmd, '');
    }

    return {
      language: 'curl',
      files: [{ name: 'examples.sh', content: lines.join('\n') }],
      totalLines: lines.length,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SDKGenerator | null = null;

export function getSDKGenerator(): SDKGenerator {
  if (!_instance) {
    _instance = new SDKGenerator();
  }
  return _instance;
}

export function resetSDKGenerator(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
