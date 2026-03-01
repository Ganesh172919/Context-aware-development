export type MetricLabels = Record<string, string>;

export const METRICS = {
  HTTP_REQUESTS_TOTAL: 'cad_http_requests_total',
  HTTP_REQUEST_DURATION_MS: 'cad_http_request_duration_ms'
} as const;

type CounterSeries = {
  name: string;
  labels: MetricLabels;
  value: number;
};

type HistogramSeries = {
  name: string;
  labels: MetricLabels;
  buckets: number[];
  bucketCounts: number[];
  sum: number;
  count: number;
};

export type MetricsSnapshot = {
  counters: CounterSeries[];
  histograms: Array<{
    name: string;
    labels: MetricLabels;
    buckets: number[];
    bucketCounts: number[];
    sum: number;
    count: number;
  }>;
};

export interface MetricsCollector {
  incCounter(name: string, labels: MetricLabels, increment?: number): void;
  observeHistogram(name: string, value: number, labels: MetricLabels): void;
  toJSON(): MetricsSnapshot;
  toPrometheusText(): string;
}

function stableLabelKey(labels: MetricLabels): string {
  const keys = Object.keys(labels).sort();
  return keys.map((key) => `${key}=${labels[key]}`).join(',');
}

function renderLabels(labels: MetricLabels): string {
  const keys = Object.keys(labels).sort();
  if (keys.length === 0) return '';
  const pairs = keys.map((key) => `${key}=${JSON.stringify(labels[key])}`);
  return `{${pairs.join(',')}}`;
}

function escapeHelp(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

function ensureFinite(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value;
}

class InMemoryMetricsCollector implements MetricsCollector {
  private readonly counters = new Map<string, CounterSeries>();
  private readonly histograms = new Map<string, HistogramSeries>();

  incCounter(name: string, labels: MetricLabels, increment = 1): void {
    const key = `${name}|${stableLabelKey(labels)}`;
    const existing = this.counters.get(key);
    if (existing) {
      existing.value += ensureFinite(increment);
      return;
    }
    this.counters.set(key, {
      name,
      labels: { ...labels },
      value: ensureFinite(increment)
    });
  }

  observeHistogram(name: string, value: number, labels: MetricLabels): void {
    const safeValue = Math.max(0, ensureFinite(value));
    const key = `${name}|${stableLabelKey(labels)}`;

    const defaultBuckets = [50, 100, 200, 500, 1000, 2000, 5000];
    const series =
      this.histograms.get(key) ??
      (() => {
        const created: HistogramSeries = {
          name,
          labels: { ...labels },
          buckets: defaultBuckets,
          bucketCounts: new Array(defaultBuckets.length + 1).fill(0),
          sum: 0,
          count: 0
        };
        this.histograms.set(key, created);
        return created;
      })();

    series.sum += safeValue;
    series.count += 1;

    let placed = false;
    for (let i = 0; i < series.buckets.length; i += 1) {
      if (safeValue <= series.buckets[i]!) {
        series.bucketCounts[i] += 1;
        placed = true;
        break;
      }
    }
    if (!placed) series.bucketCounts[series.bucketCounts.length - 1] += 1; // overflow
  }

  toJSON(): MetricsSnapshot {
    return {
      counters: Array.from(this.counters.values()).map((series) => ({
        name: series.name,
        labels: { ...series.labels },
        value: series.value
      })),
      histograms: Array.from(this.histograms.values()).map((series) => ({
        name: series.name,
        labels: { ...series.labels },
        buckets: [...series.buckets],
        bucketCounts: [...series.bucketCounts],
        sum: series.sum,
        count: series.count
      }))
    };
  }

  toPrometheusText(): string {
    const lines: string[] = [];

    const counterSeries = Array.from(this.counters.values());
    const histogramSeries = Array.from(this.histograms.values());

    const counterNames = Array.from(new Set(counterSeries.map((c) => c.name))).sort();
    const histogramNames = Array.from(new Set(histogramSeries.map((h) => h.name))).sort();

    for (const name of counterNames) {
      lines.push(`# HELP ${name} ${escapeHelp(name)}`);
      lines.push(`# TYPE ${name} counter`);
      const series = counterSeries.filter((c) => c.name === name);
      for (const item of series) {
        lines.push(`${item.name}${renderLabels(item.labels)} ${item.value}`);
      }
      lines.push('');
    }

    for (const name of histogramNames) {
      lines.push(`# HELP ${name} ${escapeHelp(name)}`);
      lines.push(`# TYPE ${name} histogram`);
      const series = histogramSeries.filter((h) => h.name === name);
      for (const item of series) {
        let cumulative = 0;
        for (let i = 0; i < item.buckets.length; i += 1) {
          cumulative += item.bucketCounts[i] ?? 0;
          lines.push(
            `${item.name}_bucket${renderLabels({ ...item.labels, le: String(item.buckets[i]!) })} ${cumulative}`
          );
        }

        cumulative += item.bucketCounts[item.bucketCounts.length - 1] ?? 0;
        lines.push(
          `${item.name}_bucket${renderLabels({ ...item.labels, le: '+Inf' })} ${cumulative}`
        );
        lines.push(`${item.name}_sum${renderLabels(item.labels)} ${item.sum}`);
        lines.push(`${item.name}_count${renderLabels(item.labels)} ${item.count}`);
      }
      lines.push('');
    }

    return lines.join('\n');
  }
}

let _collector: MetricsCollector | null = null;

export function getMetricsCollector(): MetricsCollector {
  if (_collector) return _collector;
  _collector = new InMemoryMetricsCollector();
  return _collector;
}
