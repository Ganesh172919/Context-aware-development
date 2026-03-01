/**
 * Developer SDK Builder — SDK packaging and distribution utilities.
 *
 * Provides tools for building and distributing the ContextOS SDK:
 *   - Client library generation from API routes
 *   - TypeScript type definitions export
 *   - SDK versioning and changelog
 *   - Code examples generation
 *   - NPM package manifest creation
 *
 * Usage:
 *   const builder = new SdkBuilder({ version: '1.0.0', name: '@contextos/sdk' });
 *   const manifest = builder.generateManifest();
 *   const client = builder.generateApiClient(routes);
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('sdk-builder');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SdkRoute {
  method: string;
  path: string;
  description?: string;
  requestBody?: string;     // TypeScript type name
  responseBody?: string;    // TypeScript type name
  isPublic?: boolean;
  tags?: string[];
}

export interface SdkConfig {
  /** Package name. Default: @contextos/sdk */
  name?: string;
  /** SDK version. Default: 1.0.0 */
  version?: string;
  /** Base API URL. Default: https://api.contextos.dev */
  baseUrl?: string;
  /** API versions to generate for. Default: ['v1'] */
  apiVersions?: string[];
  /** Package description. */
  description?: string;
  /** Include TypeScript types. Default: true. */
  includeTypes?: boolean;
  /** Include code examples. Default: true. */
  includeExamples?: boolean;
}

export interface PackageManifest {
  name: string;
  version: string;
  description: string;
  main: string;
  types: string;
  exports: Record<string, unknown>;
  scripts: Record<string, string>;
  keywords: string[];
  license: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  engines: Record<string, string>;
}

export interface GeneratedClient {
  fileName: string;
  content: string;
  description: string;
}

// ---------------------------------------------------------------------------
// SDK Builder implementation
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<SdkConfig> = {
  name: '@contextos/sdk',
  version: '1.0.0',
  baseUrl: 'https://api.contextos.dev',
  apiVersions: ['v1'],
  description: 'Official ContextOS SDK for AI-powered context management',
  includeTypes: true,
  includeExamples: true,
};

export class SdkBuilder {
  private readonly config: Required<SdkConfig>;

  constructor(config?: SdkConfig) {
    this.config = {
      name: config?.name ?? DEFAULT_CONFIG.name,
      version: config?.version ?? DEFAULT_CONFIG.version,
      baseUrl: config?.baseUrl ?? DEFAULT_CONFIG.baseUrl,
      apiVersions: config?.apiVersions ?? DEFAULT_CONFIG.apiVersions,
      description: config?.description ?? DEFAULT_CONFIG.description,
      includeTypes: config?.includeTypes ?? DEFAULT_CONFIG.includeTypes,
      includeExamples: config?.includeExamples ?? DEFAULT_CONFIG.includeExamples,
    };

    log.info('SDK builder initialized', {
      name: this.config.name,
      version: this.config.version,
    });
  }

  // -------------------------------------------------------------------------
  // Package manifest
  // -------------------------------------------------------------------------

  /**
   * Generate the NPM package.json for the SDK.
   */
  generateManifest(): PackageManifest {
    return {
      name: this.config.name,
      version: this.config.version,
      description: this.config.description,
      main: 'dist/index.js',
      types: 'dist/index.d.ts',
      exports: {
        '.': {
          import: './dist/index.mjs',
          require: './dist/index.js',
          types: './dist/index.d.ts',
        },
        './agent': {
          import: './dist/agent.mjs',
          require: './dist/agent.js',
          types: './dist/agent.d.ts',
        },
        './context': {
          import: './dist/context.mjs',
          require: './dist/context.js',
          types: './dist/context.d.ts',
        },
      },
      scripts: {
        build: 'tsup src/index.ts src/agent.ts src/context.ts --format cjs,esm --dts',
        test: 'vitest run',
        lint: 'eslint src/',
        prepublishOnly: 'npm run build',
      },
      keywords: [
        'contextos',
        'ai',
        'agent',
        'context-management',
        'sdk',
        'developer-tools',
      ],
      license: 'MIT',
      dependencies: {},
      devDependencies: {
        tsup: '^8.0.0',
        typescript: '^5.3.0',
        vitest: '^1.0.0',
      },
      peerDependencies: {
        typescript: '>=5.0.0',
      },
      engines: {
        node: '>=18.0.0',
      },
    };
  }

  // -------------------------------------------------------------------------
  // API client generation
  // -------------------------------------------------------------------------

  /**
   * Generate TypeScript API client from route definitions.
   */
  generateApiClient(routes: SdkRoute[]): GeneratedClient {
    const lines: string[] = [
      '/**',
      ` * ${this.config.name} — Auto-generated API client`,
      ` * Version: ${this.config.version}`,
      ` * Generated: ${new Date().toISOString()}`,
      ' */',
      '',
      'export interface ContextOSClientConfig {',
      '  baseUrl?: string;',
      '  apiKey?: string;',
      '  timeout?: number;',
      '}',
      '',
      'export interface ApiResponse<T = unknown> {',
      '  success: boolean;',
      '  data?: T;',
      '  error?: {',
      '    code: string;',
      '    message: string;',
      '  };',
      '  meta: {',
      '    requestId: string;',
      '    timestamp: string;',
      '  };',
      '}',
      '',
      'export class ContextOSClient {',
      '  private readonly baseUrl: string;',
      '  private readonly apiKey: string;',
      '  private readonly timeout: number;',
      '',
      '  constructor(config: ContextOSClientConfig) {',
      `    this.baseUrl = config.baseUrl ?? '${this.config.baseUrl}';`,
      "    this.apiKey = config.apiKey ?? '';",
      '    this.timeout = config.timeout ?? 30_000;',
      '  }',
      '',
    ];

    // Generate method for each route
    for (const route of routes) {
      if (route.isPublic === false) continue;  // Skip internal routes

      const methodName = this.routeToMethodName(route);
      const hasBody = ['POST', 'PUT', 'PATCH'].includes(route.method);

      lines.push('  /**');
      lines.push(`   * ${route.method} ${route.path}`);
      if (route.description) lines.push(`   * ${route.description}`);
      lines.push('   */');

      if (hasBody) {
        lines.push(`  async ${methodName}(body: Record<string, unknown>): Promise<ApiResponse> {`);
        lines.push(`    return this.request('${route.method}', '${route.path}', body);`);
      } else {
        lines.push(`  async ${methodName}(params?: Record<string, string>): Promise<ApiResponse> {`);
        lines.push(`    const query = params ? '?' + new URLSearchParams(params).toString() : '';`);
        lines.push(`    return this.request('${route.method}', '${route.path}' + query);`);
      }
      lines.push('  }');
      lines.push('');
    }

    // Private request method
    lines.push('  private async request(');
    lines.push('    method: string,');
    lines.push('    path: string,');
    lines.push('    body?: unknown,');
    lines.push('  ): Promise<ApiResponse> {');
    lines.push('    const controller = new AbortController();');
    lines.push('    const timer = setTimeout(() => controller.abort(), this.timeout);');
    lines.push('');
    lines.push('    try {');
    lines.push('      const resp = await fetch(`${this.baseUrl}${path}`, {');
    lines.push('        method,');
    lines.push("        headers: {");
    lines.push("          'Content-Type': 'application/json',");
    lines.push("          'X-API-Key': this.apiKey,");
    lines.push("        },");
    lines.push('        body: body ? JSON.stringify(body) : undefined,');
    lines.push('        signal: controller.signal,');
    lines.push('      });');
    lines.push('      return await resp.json() as ApiResponse;');
    lines.push('    } finally {');
    lines.push('      clearTimeout(timer);');
    lines.push('    }');
    lines.push('  }');
    lines.push('}');

    return {
      fileName: 'client.ts',
      content: lines.join('\n'),
      description: 'Auto-generated API client with typed methods for all public endpoints',
    };
  }

  // -------------------------------------------------------------------------
  // Code examples
  // -------------------------------------------------------------------------

  /**
   * Generate usage examples for the SDK.
   */
  generateExamples(): GeneratedClient[] {
    const examples: GeneratedClient[] = [];

    // Quick start example
    examples.push({
      fileName: 'examples/quickstart.ts',
      content: [
        `import { ContextOSClient } from '${this.config.name}';`,
        '',
        '// Initialize the client',
        'const client = new ContextOSClient({',
        "  apiKey: process.env.CONTEXTOS_API_KEY ?? '',",
        '});',
        '',
        '// Check health',
        'const health = await client.getHealth();',
        "console.log('Status:', health.data);",
        '',
        '// List contexts',
        'const contexts = await client.getContexts();',
        "console.log('Contexts:', contexts.data);",
      ].join('\n'),
      description: 'Quick start example showing basic SDK usage',
    });

    // Agent streaming example
    examples.push({
      fileName: 'examples/agent-streaming.ts',
      content: [
        `import { ContextOSClient } from '${this.config.name}';`,
        '',
        'const client = new ContextOSClient({',
        "  apiKey: process.env.CONTEXTOS_API_KEY ?? '',",
        '});',
        '',
        '// Start an agent task with streaming',
        'const result = await client.postAgentRun({',
        "  requirement: 'Add input validation to the user registration form',",
        "  model: 'gpt-4o',",
        '  stream: true,',
        '});',
        '',
        "console.log('Agent result:', result.data);",
      ].join('\n'),
      description: 'Example of running an agent task with streaming output',
    });

    return examples;
  }

  // -------------------------------------------------------------------------
  // README generation
  // -------------------------------------------------------------------------

  /**
   * Generate SDK README.
   */
  generateReadme(): string {
    return [
      `# ${this.config.name}`,
      '',
      `> ${this.config.description}`,
      '',
      '## Installation',
      '',
      '```bash',
      `npm install ${this.config.name}`,
      '```',
      '',
      '## Quick Start',
      '',
      '```typescript',
      `import { ContextOSClient } from '${this.config.name}';`,
      '',
      'const client = new ContextOSClient({',
      "  apiKey: 'your-api-key',",
      '});',
      '',
      '// Run an AI agent',
      'const result = await client.postAgentRun({',
      "  requirement: 'Refactor the auth module',",
      '});',
      '',
      "console.log(result.data);",
      '```',
      '',
      '## Features',
      '',
      '- 🤖 AI Agent execution',
      '- 📝 Context management',
      '- 🔐 Authentication & API keys',
      '- 📊 Usage analytics',
      '- 🔌 Plugin integration',
      '- ⚡ Real-time streaming',
      '',
      '## Documentation',
      '',
      `Visit [docs.contextos.dev](https://docs.contextos.dev) for full documentation.`,
      '',
      '## License',
      '',
      'MIT',
    ].join('\n');
  }

  // -------------------------------------------------------------------------
  // File list for SDK package
  // -------------------------------------------------------------------------

  /**
   * Get the complete list of files that should be in the SDK package.
   */
  getFileList(routes: SdkRoute[]): GeneratedClient[] {
    const files: GeneratedClient[] = [];

    // Core client
    files.push(this.generateApiClient(routes));

    // Package manifest
    files.push({
      fileName: 'package.json',
      content: JSON.stringify(this.generateManifest(), null, 2),
      description: 'NPM package manifest',
    });

    // README
    files.push({
      fileName: 'README.md',
      content: this.generateReadme(),
      description: 'SDK documentation',
    });

    // Examples
    if (this.config.includeExamples) {
      files.push(...this.generateExamples());
    }

    return files;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private routeToMethodName(route: SdkRoute): string {
    // Convert `/api/v1/agent/run` + `POST` → `postAgentRun`
    const method = route.method.toLowerCase();
    const parts = route.path
      .replace(/^\/api\/v\d+\//, '')
      .split('/')
      .filter((p) => p && !p.startsWith(':'));

    const camelParts = parts.map((p, i) =>
      i === 0 ? p : p.charAt(0).toUpperCase() + p.slice(1),
    );

    return method + camelParts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SdkBuilder | null = null;

export function getSdkBuilder(config?: SdkConfig): SdkBuilder {
  if (!_instance) {
    _instance = new SdkBuilder(config);
  }
  return _instance;
}

export function resetSdkBuilder(): void {
  _instance = null;
}
