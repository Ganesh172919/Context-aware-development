import { randomUUID } from 'crypto';

export type SpanStatus = 'unset' | 'ok' | 'error';

export type Span = {
  traceId: string;
  spanId: string;
  name: string;
  startedAtMs: number;
  attributes: Record<string, unknown>;
  status: SpanStatus;
  setAttributes(attributes: Record<string, unknown>): void;
  setAttribute(key: string, value: unknown): void;
  setStatus(status: SpanStatus): void;
};

export type Tracer = {
  startSpan(name: string): Span;
  endSpan(span: Span): void;
  activeCount: number;
};

function newId(): string {
  return randomUUID().replace(/-/g, '');
}

class InMemoryTracer implements Tracer {
  private active = 0;

  get activeCount(): number {
    return this.active;
  }

  startSpan(name: string): Span {
    this.active += 1;
    const traceId = newId();
    const spanId = newId().slice(0, 16);
    const span: Span = {
      traceId,
      spanId,
      name,
      startedAtMs: Date.now(),
      attributes: {},
      status: 'unset',
      setAttributes: (attributes: Record<string, unknown>) => {
        for (const [key, value] of Object.entries(attributes)) {
          span.attributes[key] = value;
        }
      },
      setAttribute: (key: string, value: unknown) => {
        span.attributes[key] = value;
      },
      setStatus: (status: SpanStatus) => {
        span.status = status;
      }
    };
    return span;
  }

  endSpan(_span: Span): void {
    this.active = Math.max(0, this.active - 1);
  }
}

let _tracer: Tracer | null = null;

export function getTracer(): Tracer {
  if (_tracer) return _tracer;
  _tracer = new InMemoryTracer();
  return _tracer;
}
