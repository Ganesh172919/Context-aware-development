import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { getMetricsCollector, METRICS } from './metricsCollector.js';

const log = createLogger('observability-engine');

export interface ObservabilitySpan {
  spanId: string;
  traceId: string;
  name: string;
  startTimeMs: number;
  tags: Record<string, unknown>;
}

export class ObservabilityEngine {
  private spans = new Map<string, ObservabilitySpan>();

  startSpan(
    name: string,
    options?: { traceId?: string; tags?: Record<string, unknown> },
  ): ObservabilitySpan {
    const traceId = options?.traceId ?? randomUUID();
    const spanId = randomUUID();
    const span: ObservabilitySpan = {
      spanId,
      traceId,
      name,
      startTimeMs: performance.now(),
      tags: { ...(options?.tags ?? {}) },
    };
    this.spans.set(spanId, span);
    return span;
  }

  endSpan(spanId: string, options?: { tags?: Record<string, unknown> }): void {
    const span = this.spans.get(spanId);
    if (!span) return;

    const durationMs = Math.round(performance.now() - span.startTimeMs);
    if (options?.tags) Object.assign(span.tags, options.tags);

    const metrics = getMetricsCollector();
    metrics.observeHistogram(METRICS.HTTP_REQUEST_DURATION_MS, durationMs, {
      operation: span.name,
    });

    log.debug('Span ended', {
      spanId: span.spanId,
      traceId: span.traceId,
      name: span.name,
      durationMs,
      tags: span.tags,
    });

    this.spans.delete(spanId);
  }

  error(message: string, error: Error, data?: Record<string, unknown>): void {
    const metrics = getMetricsCollector();
    metrics.incCounter(METRICS.ERRORS_TOTAL, { message });
    log.error(message, error, data);
  }

  event(name: string, data: Record<string, unknown>): void {
    log.event(name, data);
  }
}

let _engine: ObservabilityEngine | null = null;
export function getObservabilityEngine(): ObservabilityEngine {
  if (!_engine) _engine = new ObservabilityEngine();
  return _engine;
}

export function resetObservabilityEngine(): void {
  _engine = null;
}

