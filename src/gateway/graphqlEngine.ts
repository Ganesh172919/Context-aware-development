/**
 * GraphQL Engine — Schema-first GraphQL API with query complexity analysis.
 *
 * Provides schema definition, resolver registration, query parsing,
 * complexity scoring, depth limiting, and subscription support.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface GraphQLFieldDef {
  readonly name: string;
  readonly type: string;
  readonly args?: Record<string, string>;
  readonly description?: string;
  readonly complexityCost?: number;
  readonly requiresAuth?: boolean;
  readonly deprecatedReason?: string;
}

export interface GraphQLTypeDef {
  readonly name: string;
  readonly fields: ReadonlyArray<GraphQLFieldDef>;
  readonly description?: string;
  readonly kind: 'type' | 'input' | 'enum' | 'interface' | 'union';
}

export type ResolverFn = (parent: unknown, args: Record<string, unknown>, context: GraphQLContext) => unknown | Promise<unknown>;

export interface GraphQLContext {
  readonly tenantId: string;
  readonly userId: string;
  readonly roles: string[];
  readonly requestId: string;
  readonly timestamp: number;
}

export interface QueryAnalysis {
  readonly complexity: number;
  readonly depth: number;
  readonly fieldCount: number;
  readonly estimatedCost: number;
  readonly allowed: boolean;
  readonly reason?: string;
}

export interface GraphQLRequest {
  readonly query: string;
  readonly variables?: Record<string, unknown>;
  readonly operationName?: string;
}

export interface GraphQLResponse {
  readonly data: unknown;
  readonly errors?: ReadonlyArray<GraphQLError>;
  readonly extensions?: Record<string, unknown>;
}

export interface GraphQLError {
  readonly message: string;
  readonly path?: string[];
  readonly extensions?: Record<string, unknown>;
}

export interface SubscriptionHandler {
  readonly event: string;
  readonly filter?: (payload: unknown, variables: Record<string, unknown>) => boolean;
  readonly resolve: (payload: unknown) => unknown;
}

export interface GraphQLEngineConfig {
  readonly maxDepth: number;
  readonly maxComplexity: number;
  readonly maxFieldCount: number;
  readonly introspectionEnabled: boolean;
  readonly subscriptionsEnabled: boolean;
  readonly costPerField: number;
  readonly costPerConnection: number;
}

// ── Default Config ─────────────────────────────────────────────────────────

const DEFAULT_CONFIG: GraphQLEngineConfig = {
  maxDepth: 10,
  maxComplexity: 1000,
  maxFieldCount: 100,
  introspectionEnabled: true,
  subscriptionsEnabled: true,
  costPerField: 1,
  costPerConnection: 5,
};

// ── GraphQL Engine ─────────────────────────────────────────────────────────

export class GraphQLEngine {
  private readonly typeDefinitions: Map<string, GraphQLTypeDef> = new Map();
  private readonly resolvers: Map<string, Map<string, ResolverFn>> = new Map();
  private readonly subscriptions: Map<string, SubscriptionHandler> = new Map();
  private readonly subscribers: Map<string, Set<((data: unknown) => void)>> = new Map();
  private readonly config: GraphQLEngineConfig;
  private queryCount = 0;
  private errorCount = 0;

  constructor(config: Partial<GraphQLEngineConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /** Register a type definition. */
  registerType(typeDef: GraphQLTypeDef): void {
    this.typeDefinitions.set(typeDef.name, typeDef);
  }

  /** Register a resolver for a type field. */
  registerResolver(typeName: string, fieldName: string, resolver: ResolverFn): void {
    if (!this.resolvers.has(typeName)) {
      this.resolvers.set(typeName, new Map());
    }
    this.resolvers.get(typeName)!.set(fieldName, resolver);
  }

  /** Register a subscription handler. */
  registerSubscription(name: string, handler: SubscriptionHandler): void {
    if (!this.config.subscriptionsEnabled) {
      throw new Error('Subscriptions are not enabled in this GraphQL engine configuration.');
    }
    this.subscriptions.set(name, handler);
  }

  /** Subscribe to a named subscription. */
  subscribe(name: string, callback: (data: unknown) => void): () => void {
    if (!this.subscribers.has(name)) {
      this.subscribers.set(name, new Set());
    }
    this.subscribers.get(name)!.add(callback);

    // Return unsubscribe function
    return () => {
      this.subscribers.get(name)?.delete(callback);
    };
  }

  /** Publish data to subscription subscribers. */
  publish(event: string, payload: unknown): void {
    const handler = this.subscriptions.get(event);
    if (!handler) return;

    const resolved = handler.resolve(payload);
    const subs = this.subscribers.get(event);
    if (subs) {
      for (const callback of subs) {
        try {
          callback(resolved);
        } catch {
          // Subscriber error should not propagate
        }
      }
    }
  }

  /** Analyze query complexity, depth, and cost. */
  analyzeQuery(query: string): QueryAnalysis {
    // Simple analysis based on field counting and nesting
    const depth = this.estimateDepth(query);
    const fieldCount = this.countFields(query);
    const complexity = this.estimateComplexity(query);
    const estimatedCost = fieldCount * this.config.costPerField;

    let allowed = true;
    let reason: string | undefined;

    if (depth > this.config.maxDepth) {
      allowed = false;
      reason = `Query depth ${depth} exceeds maximum ${this.config.maxDepth}`;
    } else if (complexity > this.config.maxComplexity) {
      allowed = false;
      reason = `Query complexity ${complexity} exceeds maximum ${this.config.maxComplexity}`;
    } else if (fieldCount > this.config.maxFieldCount) {
      allowed = false;
      reason = `Field count ${fieldCount} exceeds maximum ${this.config.maxFieldCount}`;
    }

    const analysis: QueryAnalysis = {
      complexity,
      depth,
      fieldCount,
      estimatedCost,
      allowed,
      ...(reason !== undefined ? { reason } : {}),
    };

    return analysis;
  }

  /** Execute a GraphQL request. */
  async execute(request: GraphQLRequest, context: GraphQLContext): Promise<GraphQLResponse> {
    this.queryCount++;

    // Analyze query
    const analysis = this.analyzeQuery(request.query);
    if (!analysis.allowed) {
      this.errorCount++;
      return {
        data: null,
        errors: [{ message: analysis.reason! }],
        extensions: { complexity: analysis.complexity, depth: analysis.depth },
      };
    }

    // Check introspection
    if (!this.config.introspectionEnabled && request.query.includes('__schema')) {
      return {
        data: null,
        errors: [{ message: 'Introspection is disabled.' }],
      };
    }

    try {
      // Parse operation type
      const operationType = this.getOperationType(request.query);
      const fields = this.extractTopLevelFields(request.query);

      if (operationType === 'subscription') {
        return { data: null, errors: [{ message: 'Use subscribe() for subscriptions.' }] };
      }

      // Resolve fields
      const resolverMap = this.resolvers.get(operationType === 'mutation' ? 'Mutation' : 'Query');
      if (!resolverMap) {
        return { data: null, errors: [{ message: `No resolvers registered for ${operationType}.` }] };
      }

      const data: Record<string, unknown> = {};
      const errors: GraphQLError[] = [];

      for (const field of fields) {
        const resolver = resolverMap.get(field);
        if (!resolver) {
          errors.push({ message: `No resolver for field '${field}'.`, path: [field] });
          continue;
        }

        // Check auth for fields that require it
        const typeDef = this.findFieldDef(operationType === 'mutation' ? 'Mutation' : 'Query', field);
        if (typeDef?.requiresAuth && !context.userId) {
          errors.push({ message: `Authentication required for field '${field}'.`, path: [field] });
          continue;
        }

        try {
          data[field] = await resolver(null, request.variables ?? {}, context);
        } catch (err) {
          this.errorCount++;
          errors.push({
            message: err instanceof Error ? err.message : String(err),
            path: [field],
          });
        }
      }

      return {
        data: Object.keys(data).length > 0 ? data : null,
        ...(errors.length > 0 ? { errors } : {}),
        extensions: { complexity: analysis.complexity, depth: analysis.depth, cost: analysis.estimatedCost },
      };
    } catch (err) {
      this.errorCount++;
      return {
        data: null,
        errors: [{ message: err instanceof Error ? err.message : String(err) }],
      };
    }
  }

  /** Get the schema as a string representation. */
  getSchema(): string {
    const lines: string[] = [];

    for (const [, typeDef] of this.typeDefinitions) {
      if (typeDef.description) {
        lines.push(`"""${typeDef.description}"""`);
      }
      lines.push(`${typeDef.kind} ${typeDef.name} {`);

      for (const field of typeDef.fields) {
        const args = field.args
          ? `(${Object.entries(field.args).map(([k, v]) => `${k}: ${v}`).join(', ')})`
          : '';
        const deprecated = field.deprecatedReason ? ` @deprecated(reason: "${field.deprecatedReason}")` : '';
        lines.push(`  ${field.name}${args}: ${field.type}${deprecated}`);
      }

      lines.push('}');
      lines.push('');
    }

    return lines.join('\n');
  }

  /** Get registered type names. */
  getTypes(): string[] {
    return Array.from(this.typeDefinitions.keys());
  }

  /** Get engine statistics. */
  getStats(): { queryCount: number; errorCount: number; errorRate: number; typeCount: number; resolverCount: number } {
    let resolverCount = 0;
    for (const [, map] of this.resolvers) {
      resolverCount += map.size;
    }

    return {
      queryCount: this.queryCount,
      errorCount: this.errorCount,
      errorRate: this.queryCount > 0 ? this.errorCount / this.queryCount : 0,
      typeCount: this.typeDefinitions.size,
      resolverCount,
    };
  }

  // ── Private Helpers ────────────────────────────────────────────────────────

  private estimateDepth(query: string): number {
    let maxDepth = 0;
    let currentDepth = 0;
    for (const char of query) {
      if (char === '{') {
        currentDepth++;
        maxDepth = Math.max(maxDepth, currentDepth);
      } else if (char === '}') {
        currentDepth--;
      }
    }
    return maxDepth;
  }

  private countFields(query: string): number {
    // Count word-like tokens that are likely field names
    const stripped = query.replace(/[{}()\[\]:,!@"']/g, ' ');
    const tokens = stripped.split(/\s+/).filter((t) => t.length > 0 && !/^(query|mutation|subscription|on|fragment)$/i.test(t));
    return tokens.length;
  }

  private estimateComplexity(query: string): number {
    const depth = this.estimateDepth(query);
    const fields = this.countFields(query);
    return depth * fields;
  }

  private getOperationType(query: string): 'query' | 'mutation' | 'subscription' {
    const trimmed = query.trim().toLowerCase();
    if (trimmed.startsWith('mutation')) return 'mutation';
    if (trimmed.startsWith('subscription')) return 'subscription';
    return 'query';
  }

  private extractTopLevelFields(query: string): string[] {
    // Extract fields at the first nesting level
    const firstBrace = query.indexOf('{');
    if (firstBrace === -1) return [];
    const afterBrace = query.slice(firstBrace + 1);
    const secondBrace = afterBrace.indexOf('{');
    const section = secondBrace !== -1 ? afterBrace.slice(0, secondBrace) : afterBrace;

    return section
      .split(/[\s,{}()]+/)
      .filter((t) => t.length > 0 && !t.includes(':') && !t.includes('$') && !/^(query|mutation|subscription)$/i.test(t));
  }

  private findFieldDef(typeName: string, fieldName: string): GraphQLFieldDef | undefined {
    const typeDef = this.typeDefinitions.get(typeName);
    return typeDef?.fields.find((f) => f.name === fieldName);
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: GraphQLEngine | null = null;

export function getGraphQLEngine(config?: Partial<GraphQLEngineConfig>): GraphQLEngine {
  if (!instance) {
    instance = new GraphQLEngine(config);
  }
  return instance;
}
