export type UsageLedgerRow = Record<string, unknown>;

function asMetricName(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asFiniteQuantity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return value;
}

export function usageRowsToMetricMap(rows: ReadonlyArray<UsageLedgerRow>): Map<string, number> {
  const usageByMetric = new Map<string, number>();
  for (const row of rows) {
    const metric = asMetricName(row.metric);
    if (!metric) continue;
    const quantity = asFiniteQuantity(row.quantity);
    const existing = usageByMetric.get(metric) ?? 0;
    usageByMetric.set(metric, existing + quantity);
  }
  return usageByMetric;
}

export function resolveApiRequestUsage(usageByMetric: Map<string, number>): {
  metric: 'requests' | 'api_requests';
  quantity: number;
} {
  if (usageByMetric.has('requests')) {
    return {
      metric: 'requests',
      quantity: usageByMetric.get('requests') ?? 0
    };
  }
  return {
    metric: 'api_requests',
    quantity: usageByMetric.get('api_requests') ?? 0
  };
}
