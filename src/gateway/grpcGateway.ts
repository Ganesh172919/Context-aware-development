/**
 * gRPC Gateway — Service definitions for high-performance internal APIs with streaming.
 */
import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
const log = createLogger('grpc-gateway');

export type GrpcStatus = 'OK' | 'CANCELLED' | 'UNKNOWN' | 'INVALID_ARGUMENT' | 'DEADLINE_EXCEEDED'
  | 'NOT_FOUND' | 'ALREADY_EXISTS' | 'PERMISSION_DENIED' | 'RESOURCE_EXHAUSTED'
  | 'UNIMPLEMENTED' | 'INTERNAL' | 'UNAVAILABLE' | 'UNAUTHENTICATED';

export interface ServiceDefinition {
  name: string; methods: MethodDefinition[]; registeredAt: string;
}

export interface MethodDefinition {
  name: string; type: 'unary' | 'server_stream' | 'client_stream' | 'bidi_stream';
  inputType: string; outputType: string;
  handler: (request: unknown, context: CallContext) => Promise<unknown> | AsyncGenerator<unknown>;
}

export interface CallContext {
  callId: string; metadata: Record<string, string>;
  deadline?: string; peer?: string; tenantId?: string;
}

export interface GrpcCall {
  id: string; service: string; method: string; type: MethodDefinition['type'];
  status: GrpcStatus; startedAt: string; completedAt?: string; durationMs?: number;
  requestSize: number; responseSize: number; metadata: Record<string, string>;
}

export interface GatewayMetrics {
  totalCalls: number; activeCalls: number; callsByService: Record<string, number>;
  callsByStatus: Record<string, number>; avgLatencyMs: number; p99LatencyMs: number;
}

export class GrpcGateway {
  private readonly services = new Map<string, ServiceDefinition>();
  private readonly calls: GrpcCall[] = [];
  private readonly activeCalls = new Set<string>();
  private readonly latencies: number[] = [];

  registerService(name: string, methods: Omit<MethodDefinition, 'handler'>[]): ServiceDefinition {
    const definition: ServiceDefinition = {
      name, registeredAt: new Date().toISOString(),
      methods: methods.map(m => ({ ...m, handler: async () => ({ status: 'UNIMPLEMENTED' }) })),
    };
    this.services.set(name, definition);
    log.info('gRPC service registered', { service: name, methods: methods.length });
    return definition;
  }

  setMethodHandler(serviceName: string, methodName: string, handler: MethodDefinition['handler']): void {
    const svc = this.services.get(serviceName);
    if (!svc) throw new Error(`Service '${serviceName}' not found`);
    const method = svc.methods.find(m => m.name === methodName);
    if (!method) throw new Error(`Method '${methodName}' not found in service '${serviceName}'`);
    method.handler = handler;
  }

  async invokeUnary(serviceName: string, methodName: string, request: unknown, metadata?: Record<string, string>): Promise<{ status: GrpcStatus; data?: unknown; error?: string }> {
    const svc = this.services.get(serviceName);
    if (!svc) return { status: 'NOT_FOUND', error: `Service '${serviceName}' not found` };
    const method = svc.methods.find(m => m.name === methodName);
    if (!method) return { status: 'UNIMPLEMENTED', error: `Method '${methodName}' not found` };

    const callId = `call_${randomUUID().slice(0, 8)}`;
    const call: GrpcCall = {
      id: callId, service: serviceName, method: methodName, type: 'unary',
      status: 'OK', startedAt: new Date().toISOString(),
      requestSize: JSON.stringify(request).length, responseSize: 0,
      metadata: metadata ?? {},
    };
    this.calls.push(call);
    this.activeCalls.add(callId);

    try {
    const ctx: CallContext = { callId, metadata: metadata ?? {}, ...(metadata?.['x-tenant-id'] ? { tenantId: metadata['x-tenant-id'] } : {}) };
      const result = await method.handler(request, ctx);
      call.status = 'OK';
      call.responseSize = JSON.stringify(result).length;
      return { status: 'OK', data: result };
    } catch (err) {
      call.status = 'INTERNAL';
      return { status: 'INTERNAL', error: err instanceof Error ? err.message : String(err) };
    } finally {
      call.completedAt = new Date().toISOString();
      call.durationMs = Date.now() - new Date(call.startedAt).getTime();
      this.activeCalls.delete(callId);
      this.latencies.push(call.durationMs);
      if (this.latencies.length > 10_000) this.latencies.splice(0, this.latencies.length - 10_000);
      if (this.calls.length > 50_000) this.calls.splice(0, this.calls.length - 50_000);
    }
  }

  async *invokeServerStream(serviceName: string, methodName: string, request: unknown, metadata?: Record<string, string>): AsyncGenerator<unknown> {
    const svc = this.services.get(serviceName);
    if (!svc) throw new Error(`Service '${serviceName}' not found`);
    const method = svc.methods.find(m => m.name === methodName && m.type === 'server_stream');
    if (!method) throw new Error(`Streaming method '${methodName}' not found`);

    const ctx: CallContext = { callId: `call_${randomUUID().slice(0, 8)}`, metadata: metadata ?? {} };
    const gen = method.handler(request, ctx) as AsyncGenerator<unknown>;
    for await (const chunk of gen) yield chunk;
  }

  transcodeToHttp(serviceName: string, methodName: string, httpMethod: string, path: string): {
    route: string; method: string; handler: (body: unknown) => Promise<{ status: number; body: unknown }>;
  } {
    return {
      route: path, method: httpMethod,
      handler: async (body: unknown) => {
        const result = await this.invokeUnary(serviceName, methodName, body);
        const statusMap: Partial<Record<GrpcStatus, number>> = { OK: 200, NOT_FOUND: 404, INVALID_ARGUMENT: 400, PERMISSION_DENIED: 403, UNAUTHENTICATED: 401, INTERNAL: 500, UNAVAILABLE: 503 };
        return { status: statusMap[result.status] ?? 500, body: result.data ?? { error: result.error } };
      },
    };
  }

  getServices(): string[] { return [...this.services.keys()]; }

  getMetrics(): GatewayMetrics {
    const byService: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    for (const c of this.calls) { byService[c.service] = (byService[c.service] ?? 0) + 1; byStatus[c.status] = (byStatus[c.status] ?? 0) + 1; }
    const sorted = [...this.latencies].sort((a, b) => a - b);
    return {
      totalCalls: this.calls.length, activeCalls: this.activeCalls.size,
      callsByService: byService, callsByStatus: byStatus,
      avgLatencyMs: this.latencies.length > 0 ? Math.round(this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length) : 0,
      p99LatencyMs: sorted.length > 0 ? sorted[Math.floor(sorted.length * 0.99)]! : 0,
    };
  }
}

let _instance: GrpcGateway | null = null;
export function getGrpcGateway(): GrpcGateway { if (!_instance) _instance = new GrpcGateway(); return _instance; }
export function resetGrpcGateway(): void { _instance = null; }
