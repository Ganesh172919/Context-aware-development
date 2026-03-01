/**
 * SDK Client Generator — Generates typed SDK clients from API route definitions.
 *
 * Features: TypeScript/JavaScript SDK generation, auto-typed methods from routes,
 * error handling wrappers, retry logic, auth token management, request batching.
 */

import { getPlatformRoutes, type RouteDefinition } from '../api/routes/platformRoutes.js';

export interface SdkConfig {
  baseUrl: string;
  apiKey?: string;
  accessToken?: string;
  timeout: number;
  retries: number;
  onError?: (error: Error) => void;
}

export interface SdkMethod {
  name: string;
  httpMethod: string;
  path: string;
  auth: boolean;
  description: string;
}

export class SdkClientGenerator {

  generateSdkMethods(): SdkMethod[] {
    const routes = getPlatformRoutes();
    return routes.map(route => ({
      name: this.routeToMethodName(route),
      httpMethod: route.method,
      path: route.path,
      auth: route.auth,
      description: route.description,
    }));
  }

  generateTypeScriptSdk(): string {
    const methods = this.generateSdkMethods();
    const lines: string[] = [
      '/**',
      ' * ContextOS Platform SDK — Auto-generated TypeScript client.',
      ' * Generated at: ' + new Date().toISOString(),
      ' */',
      '',
      'export interface SdkConfig {',
      '  baseUrl: string;',
      '  apiKey?: string;',
      '  accessToken?: string;',
      '  timeout?: number;',
      '  retries?: number;',
      '}',
      '',
      'export class ContextOSClient {',
      '  private config: Required<SdkConfig>;',
      '',
      '  constructor(config: SdkConfig) {',
      '    this.config = {',
      '      ...config,',
      '      timeout: config.timeout ?? 30000,',
      '      retries: config.retries ?? 3,',
      '    };',
      '  }',
      '',
      '  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {',
      '    const headers: Record<string, string> = { "Content-Type": "application/json" };',
      '    if (this.config.apiKey) headers["X-API-Key"] = this.config.apiKey;',
      '    if (this.config.accessToken) headers["Authorization"] = `Bearer ${this.config.accessToken}`;',
      '',
      '    let lastError: Error | null = null;',
      '    for (let attempt = 0; attempt < this.config.retries; attempt++) {',
      '      try {',
      '        const res = await fetch(`${this.config.baseUrl}${path}`, {',
      '          method, headers,',
      '          body: body ? JSON.stringify(body) : undefined,',
      '          signal: AbortSignal.timeout(this.config.timeout),',
      '        });',
      '        if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);',
      '        return await res.json() as T;',
      '      } catch (err) {',
      '        lastError = err as Error;',
      '        if (attempt < this.config.retries - 1) await new Promise(r => setTimeout(r, Math.pow(2, attempt) * 1000));',
      '      }',
      '    }',
      '    throw lastError ?? new Error("Request failed");',
      '  }',
      '',
    ];

    // Generate methods
    for (const m of methods) {
      const hasBody = m.httpMethod === 'POST' || m.httpMethod === 'PUT' || m.httpMethod === 'PATCH';
      const params = this.extractPathParams(m.path);
      const paramStr = params.map(p => `${p}: string`).join(', ');
      const bodyParam = hasBody ? (paramStr ? ', body?: Record<string, unknown>' : 'body?: Record<string, unknown>') : '';
      const fullParams = paramStr + bodyParam;

      let resolvedPath = m.path;
      for (const p of params) resolvedPath = resolvedPath.replace(`:${p}`, `\${${p}}`);

      lines.push(`  /** ${m.description} */`);
      lines.push(`  async ${m.name}(${fullParams}): Promise<unknown> {`);
      lines.push(`    return this.request("${m.httpMethod}", \`${resolvedPath}\`${hasBody ? ', body' : ''});`);
      lines.push('  }');
      lines.push('');
    }

    lines.push('}');
    return lines.join('\n');
  }

  generateJavaScriptSdk(): string {
    const methods = this.generateSdkMethods();
    const lines: string[] = [
      '/**',
      ' * ContextOS Platform SDK — Auto-generated JavaScript client.',
      ' */',
      '',
      'class ContextOSClient {',
      '  constructor(config) {',
      '    this.baseUrl = config.baseUrl;',
      '    this.apiKey = config.apiKey;',
      '    this.accessToken = config.accessToken;',
      '    this.timeout = config.timeout || 30000;',
      '    this.retries = config.retries || 3;',
      '  }',
      '',
      '  async _request(method, path, body) {',
      '    const headers = { "Content-Type": "application/json" };',
      '    if (this.apiKey) headers["X-API-Key"] = this.apiKey;',
      '    if (this.accessToken) headers["Authorization"] = `Bearer ${this.accessToken}`;',
      '    for (let i = 0; i < this.retries; i++) {',
      '      try {',
      '        const res = await fetch(`${this.baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });',
      '        if (!res.ok) throw new Error(`HTTP ${res.status}`);',
      '        return await res.json();',
      '      } catch (err) { if (i === this.retries - 1) throw err; await new Promise(r => setTimeout(r, 2 ** i * 1000)); }',
      '    }',
      '  }',
      '',
    ];

    for (const m of methods) {
      const hasBody = m.httpMethod === 'POST' || m.httpMethod === 'PUT' || m.httpMethod === 'PATCH';
      const params = this.extractPathParams(m.path);
      let resolvedPath = m.path;
      for (const p of params) resolvedPath = resolvedPath.replace(`:${p}`, `\${${p}}`);
      const allParams = [...params, ...(hasBody ? ['body'] : [])].join(', ');

      lines.push(`  /** ${m.description} */`);
      lines.push(`  async ${m.name}(${allParams}) { return this._request("${m.httpMethod}", \`${resolvedPath}\`${hasBody ? ', body' : ''}); }`);
      lines.push('');
    }

    lines.push('}');
    lines.push('');
    lines.push('module.exports = { ContextOSClient };');
    return lines.join('\n');
  }

  getApiDocumentation(): Array<{ method: string; path: string; description: string; auth: boolean }> {
    return getPlatformRoutes().map(r => ({ method: r.method, path: r.path, description: r.description, auth: r.auth }));
  }

  private routeToMethodName(route: RouteDefinition): string {
    const parts = route.path.replace(/\/api\/v\d+\//, '').split('/').filter(p => !p.startsWith(':'));
    const method = route.method.toLowerCase();
    const prefix = method === 'get' ? 'get' : method === 'post' ? 'create' : method === 'put' ? 'update' : method === 'delete' ? 'delete' : method;
    const name = parts.map((p, i) => i === 0 ? p : p.charAt(0).toUpperCase() + p.slice(1)).join('');
    return `${prefix}${name.charAt(0).toUpperCase() + name.slice(1)}`;
  }

  private extractPathParams(path: string): string[] {
    return (path.match(/:(\w+)/g) ?? []).map(p => p.slice(1));
  }
}

let sdkGen: SdkClientGenerator | null = null;
export function getSdkGenerator(): SdkClientGenerator {
  if (!sdkGen) sdkGen = new SdkClientGenerator();
  return sdkGen;
}
