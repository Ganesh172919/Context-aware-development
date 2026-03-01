/**
 * OpenAPI Doc Generator — Auto-generate OpenAPI 3.1 specs from route definitions.
 *
 * Scans registered route handlers and produces:
 *   - Complete OpenAPI 3.1 specification
 *   - Parameter schemas from Zod definitions
 *   - Response schemas
 *   - Authentication requirement annotations
 *   - Rate limit documentation
 *
 * Usage:
 *   const docGen = new OpenApiDocGen({ title: 'ContextOS API', version: '1.0.0' });
 *   docGen.addRoute({ method: 'GET', path: '/api/v1/context', ... });
 *   const spec = docGen.generate();
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('openapi-docgen');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RouteDefinition {
  method: HttpMethod;
  path: string;
  summary: string;
  description?: string;
  tags?: string[];
  operationId?: string;
  parameters?: ParameterDefinition[];
  requestBody?: SchemaDefinition;
  responses?: Record<string, ResponseDefinition>;
  requiresAuth?: boolean;
  rateLimit?: { requests: number; windowMs: number };
  deprecated?: boolean;
}

export interface ParameterDefinition {
  name: string;
  in: 'path' | 'query' | 'header';
  required?: boolean;
  description?: string;
  schema: { type: string; format?: string; enum?: string[] };
}

export interface SchemaDefinition {
  contentType?: string;
  description?: string;
  schema: Record<string, unknown>;
}

export interface ResponseDefinition {
  description: string;
  schema?: Record<string, unknown>;
}

export interface OpenApiSpec {
  openapi: string;
  info: { title: string; version: string; description?: string; contact?: Record<string, string> };
  servers: Array<{ url: string; description?: string }>;
  paths: Record<string, Record<string, unknown>>;
  components: {
    securitySchemes?: Record<string, unknown>;
    schemas?: Record<string, unknown>;
  };
  security?: Array<Record<string, string[]>>;
  tags: Array<{ name: string; description?: string }>;
}

export interface OpenApiDocGenConfig {
  title?: string;
  version?: string;
  description?: string;
  serverUrl?: string;
  contactEmail?: string;
}

// ---------------------------------------------------------------------------
// OpenAPI Doc Generator implementation
// ---------------------------------------------------------------------------

export class OpenApiDocGen {
  private readonly config: Required<OpenApiDocGenConfig>;
  private readonly routes: RouteDefinition[] = [];
  private readonly tagSet = new Set<string>();

  constructor(config?: OpenApiDocGenConfig) {
    this.config = {
      title: config?.title ?? 'ContextOS API',
      version: config?.version ?? '1.0.0',
      description: config?.description ?? 'Context-Aware Development Platform API',
      serverUrl: config?.serverUrl ?? 'http://localhost:3000',
      contactEmail: config?.contactEmail ?? '',
    };
    log.info('OpenAPI doc generator initialized', { title: this.config.title });
  }

  /**
   * Register a route definition.
   */
  addRoute(route: RouteDefinition): void {
    this.routes.push(route);
    if (route.tags) {
      for (const tag of route.tags) this.tagSet.add(tag);
    }
  }

  /**
   * Register multiple routes at once.
   */
  addRoutes(routes: RouteDefinition[]): void {
    for (const route of routes) this.addRoute(route);
  }

  /**
   * Generate the OpenAPI 3.1 specification.
   */
  generate(): OpenApiSpec {
    const paths: Record<string, Record<string, unknown>> = {};

    for (const route of this.routes) {
      const apiPath = route.path.replace(/:(\w+)/g, '{$1}');
      if (!paths[apiPath]) paths[apiPath] = {};

      const operation: Record<string, unknown> = {
        summary: route.summary,
        operationId: route.operationId ?? this.generateOperationId(route),
      };

      if (route.description) operation['description'] = route.description;
      if (route.tags?.length) operation['tags'] = route.tags;
      if (route.deprecated) operation['deprecated'] = true;

      // Parameters
      if (route.parameters?.length) {
        operation['parameters'] = route.parameters.map((p) => ({
          name: p.name,
          in: p.in,
          required: p.required ?? false,
          description: p.description ?? '',
          schema: p.schema,
        }));
      }

      // Request body
      if (route.requestBody) {
        operation['requestBody'] = {
          required: true,
          description: route.requestBody.description ?? '',
          content: {
            [route.requestBody.contentType ?? 'application/json']: {
              schema: route.requestBody.schema,
            },
          },
        };
      }

      // Responses
      if (route.responses) {
        const responsesSpec: Record<string, unknown> = {};
        for (const [status, response] of Object.entries(route.responses)) {
          const responseSpec: Record<string, unknown> = { description: response.description };
          if (response.schema) {
            responseSpec['content'] = {
              'application/json': { schema: response.schema },
            };
          }
          responsesSpec[status] = responseSpec;
        }
        operation['responses'] = responsesSpec;
      } else {
        operation['responses'] = {
          '200': { description: 'Successful response' },
          '400': { description: 'Bad request' },
          '500': { description: 'Internal server error' },
        };
      }

      // Security
      if (route.requiresAuth) {
        operation['security'] = [{ bearerAuth: [] }, { apiKeyAuth: [] }];
      }

      // Rate limit extension
      if (route.rateLimit) {
        operation['x-rate-limit'] = route.rateLimit;
      }

      paths[apiPath]![route.method.toLowerCase()] = operation;
    }

    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: {
        title: this.config.title,
        version: this.config.version,
        description: this.config.description,
      },
      servers: [{ url: this.config.serverUrl, description: 'Primary server' }],
      paths,
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        },
      },
      security: [{ bearerAuth: [] }],
      tags: [...this.tagSet].map((name) => ({ name })),
    };

    if (this.config.contactEmail) {
      spec.info.contact = { email: this.config.contactEmail };
    }

    log.info('OpenAPI spec generated', { routeCount: this.routes.length, pathCount: Object.keys(paths).length });
    return spec;
  }

  /**
   * Generate spec as JSON string.
   */
  toJSON(indent = 2): string {
    return JSON.stringify(this.generate(), null, indent);
  }

  /**
   * Get registered route count.
   */
  getRouteCount(): number {
    return this.routes.length;
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  private generateOperationId(route: RouteDefinition): string {
    const method = route.method.toLowerCase();
    const parts = route.path.split('/').filter((p) => p && !p.startsWith(':'));
    return `${method}${parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('')}`;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: OpenApiDocGen | null = null;

export function getOpenApiDocGen(config?: OpenApiDocGenConfig): OpenApiDocGen {
  if (!_instance) _instance = new OpenApiDocGen(config);
  return _instance;
}

export function resetOpenApiDocGen(): void { _instance = null; }
