import { createLogger } from '../core/logging/logger.js';

const log = createLogger('slo-monitor');

export type SLOKind = 'api_availability' | 'api_latency_p95';

export interface SLOTemplate {
  kind: SLOKind;
  windowDays: number;
  target: number; // e.g. 0.999 for availability, or ms threshold for latency
}

export const SLO_TEMPLATES: Record<string, SLOTemplate> = {
  apiAvailability: { kind: 'api_availability', windowDays: 30, target: 0.999 },
  apiLatencyP95: { kind: 'api_latency_p95', windowDays: 30, target: 750 },
};

export interface SLODefinition extends SLOTemplate {
  name: string;
}

export interface RequestSample {
  success: boolean;
  latencyMs: number;
  at?: Date;
}

export interface SLOComplianceReport {
  totalSLOs: number;
  compliantSLOs: number;
  nonCompliantSLOs: number;
  generatedAt: string;
  slos: Array<{
    id: string;
    name: string;
    compliant: boolean;
    kind: SLOKind;
    actual: number;
    target: number;
    windowDays: number;
  }>;
}

function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[idx] ?? 0;
}

export class SLOMonitor {
  private readonly slos = new Map<string, SLODefinition>();
  private readonly samples: Array<{ ts: number; success: boolean; latencyMs: number }> = [];
  private readonly maxSamples: number;

  constructor(options?: { maxSamples?: number }) {
    this.maxSamples = Math.max(1_000, Math.floor(options?.maxSamples ?? 50_000));
  }

  defineSLO(id: string, def: SLODefinition): void {
    this.slos.set(id, { ...def });
    log.info('slo.defined', { id, kind: def.kind, target: def.target, windowDays: def.windowDays });
  }

  recordRequest(sample: RequestSample): void {
    const ts = (sample.at ?? new Date()).getTime();
    this.samples.push({ ts, success: sample.success, latencyMs: sample.latencyMs });
    if (this.samples.length > this.maxSamples) {
      this.samples.splice(0, this.samples.length - this.maxSamples);
    }
  }

  getComplianceReport(now?: Date): SLOComplianceReport {
    const nowMs = (now ?? new Date()).getTime();
    const slos = [...this.slos.entries()];

    const results: SLOComplianceReport['slos'] = [];
    let compliant = 0;

    for (const [id, def] of slos) {
      const windowMs = def.windowDays * 24 * 60 * 60 * 1000;
      const cutoff = nowMs - windowMs;
      const windowSamples = this.samples.filter((s) => s.ts >= cutoff);

      let actual = 0;
      let isCompliant = true;

      if (def.kind === 'api_availability') {
        const total = windowSamples.length;
        const ok = windowSamples.filter((s) => s.success).length;
        actual = total > 0 ? ok / total : 1;
        isCompliant = actual >= def.target;
      } else if (def.kind === 'api_latency_p95') {
        const latencies = windowSamples.map((s) => s.latencyMs);
        actual = quantile(latencies, 0.95);
        isCompliant = actual <= def.target;
      }

      if (isCompliant) compliant++;
      results.push({
        id,
        name: def.name,
        compliant: isCompliant,
        kind: def.kind,
        actual,
        target: def.target,
        windowDays: def.windowDays,
      });
    }

    return {
      totalSLOs: results.length,
      compliantSLOs: compliant,
      nonCompliantSLOs: results.length - compliant,
      generatedAt: new Date().toISOString(),
      slos: results,
    };
  }
}

let _monitor: SLOMonitor | null = null;

export function getSLOMonitor(): SLOMonitor {
  if (!_monitor) _monitor = new SLOMonitor();
  return _monitor;
}

export function resetSLOMonitor(): void {
  _monitor = null;
}

