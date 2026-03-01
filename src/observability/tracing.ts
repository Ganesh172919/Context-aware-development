import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('tracing');

export interface Span {
  traceId: string;
  spanId: string;
  name: string;
  startedAtMs: number;
  attributes: Record<string, unknown>;
  status?: 'unset' | 'ok' | 'error';
  setAttribute: (key: string, value: unknown) => void;
  setAttributes: (attrs: Record<string, unknown>) => void;
  setStatus: (status: 'unset' | 'ok' | 'error') => void;
}

class SpanImpl implements Span {
  traceId: string;
  spanId: string;
  name: string;
  startedAtMs: number;
  attributes: Record<string, unknown>;
  status?: 'unset' | 'ok' | 'error';

  constructor(name: string, traceId?: string) {
    this.traceId = traceId ?? randomUUID();
    this.spanId = randomUUID();
    this.name = name;
    this.startedAtMs = performance.now();
    this.attributes = {};
  }

  setAttribute(key: string, value: unknown): void {
    this.attributes[key] = value;
  }

  setAttributes(attrs: Record<string, unknown>): void {
    for (const [k, v] of Object.entries(attrs)) this.attributes[k] = v;
  }

  setStatus(status: 'unset' | 'ok' | 'error'): void {
    this.status = status;
    this.attributes['status'] = status;
  }
}

export class Tracer {
  private readonly spans = new Map<string, SpanImpl>();

  get activeCount(): number {
    return this.spans.size;
  }

  startSpan(name: string, traceId?: string): Span {
    const span = new SpanImpl(name, traceId);
    this.spans.set(span.spanId, span);
    return span;
  }

  endSpan(span: Span): void {
    const spanId = span.spanId;
    const impl = this.spans.get(spanId);
    const startedAtMs = impl?.startedAtMs ?? span.startedAtMs;
    const durationMs = Math.round(performance.now() - startedAtMs);

    log.debug('span.end', {
      traceId: span.traceId,
      spanId: span.spanId,
      name: span.name,
      durationMs,
      status: span.status ?? impl?.status ?? 'unset',
      attributes: span.attributes,
    });

    this.spans.delete(spanId);
  }

  async trace<T>(name: string, fn: (span: Span) => Promise<T> | T): Promise<T> {
    const span = this.startSpan(name);

    try {
      const result = await fn(span);
      return result;
    } catch (err) {
      span.setAttribute('error', true);
      span.setAttribute('error.message', err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      this.endSpan(span);
    }
  }
}

let _tracer: Tracer | null = null;

export function getTracer(_serviceName?: string): Tracer {
  if (!_tracer) _tracer = new Tracer();
  return _tracer;
}

export function resetTracer(): void {
  _tracer = null;
}
