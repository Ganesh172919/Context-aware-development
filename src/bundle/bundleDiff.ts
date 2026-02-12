/**
 * Bundle conflict diff helpers.
 *
 * Produces deterministic field-level diffs for conflicting bundle entries so
 * imports can be reviewed/automated safely.
 */
export type BundleStoreName =
  | 'context_units'
  | 'goals'
  | 'invariants'
  | 'decisions'
  | 'components'
  | 'iterations';

export type BundleConflictStrategy = 'fail' | 'keep-local' | 'keep-incoming';

export type BundleFieldDiff = {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  local?: unknown;
  incoming?: unknown;
};

export type BundleConflictEntry = {
  store: BundleStoreName;
  id: string;
  local_normalized: unknown;
  incoming_normalized: unknown;
  diff: BundleFieldDiff[];
};

export type BundleConflictReport = {
  generated_at: string;
  source_bundle?: string;
  conflict_count: number;
  counts_by_store: Record<BundleStoreName, number>;
  conflicts: BundleConflictEntry[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeBundleValue(value: unknown): unknown {
  if (value === null) return null;
  if (Array.isArray(value)) {
    return value.map((item) => normalizeBundleValue(item));
  }
  if (!isPlainObject(value)) return value;

  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort((a, b) => a.localeCompare(b))) {
    const next = value[key];
    if (next === undefined) continue;
    out[key] = normalizeBundleValue(next);
  }
  return out;
}

function diffNormalizedValues(
  localValue: unknown,
  incomingValue: unknown,
  currentPath: string,
  out: BundleFieldDiff[]
): void {
  if (Object.is(localValue, incomingValue)) return;

  if (Array.isArray(localValue) && Array.isArray(incomingValue)) {
    const local = localValue as unknown[];
    const incoming = incomingValue as unknown[];
    const max = Math.max(local.length, incoming.length);
    for (let i = 0; i < max; i += 1) {
      const localItem = local[i];
      const incomingItem = incoming[i];
      const nextPath = `${currentPath}[${i}]`;
      if (i >= local.length) {
        out.push({ path: nextPath, kind: 'added', incoming: incomingItem });
        continue;
      }
      if (i >= incoming.length) {
        out.push({ path: nextPath, kind: 'removed', local: localItem });
        continue;
      }
      diffNormalizedValues(localItem, incomingItem, nextPath, out);
    }
    return;
  }

  if (isPlainObject(localValue) && isPlainObject(incomingValue)) {
    const keys = new Set([...Object.keys(localValue), ...Object.keys(incomingValue)]);
    for (const key of [...keys].sort((a, b) => a.localeCompare(b))) {
      const hasLocal = Object.prototype.hasOwnProperty.call(localValue, key);
      const hasIncoming = Object.prototype.hasOwnProperty.call(incomingValue, key);
      const nextPath = currentPath === '$' ? `$.${key}` : `${currentPath}.${key}`;
      if (!hasLocal && hasIncoming) {
        out.push({ path: nextPath, kind: 'added', incoming: incomingValue[key] });
        continue;
      }
      if (hasLocal && !hasIncoming) {
        out.push({ path: nextPath, kind: 'removed', local: localValue[key] });
        continue;
      }
      diffNormalizedValues(localValue[key], incomingValue[key], nextPath, out);
    }
    return;
  }

  out.push({
    path: currentPath,
    kind: 'changed',
    local: localValue,
    incoming: incomingValue
  });
}

export function buildBundleConflictEntry(options: {
  store: BundleStoreName;
  id: string;
  local: unknown;
  incoming: unknown;
}): BundleConflictEntry {
  const localNormalized = normalizeBundleValue(options.local);
  const incomingNormalized = normalizeBundleValue(options.incoming);
  const diff: BundleFieldDiff[] = [];
  diffNormalizedValues(localNormalized, incomingNormalized, '$', diff);
  return {
    store: options.store,
    id: options.id,
    local_normalized: localNormalized,
    incoming_normalized: incomingNormalized,
    diff: diff.sort((a, b) => {
      const byPath = a.path.localeCompare(b.path);
      if (byPath !== 0) return byPath;
      return a.kind.localeCompare(b.kind);
    })
  };
}

export function sortBundleConflictEntries(
  conflicts: BundleConflictEntry[]
): BundleConflictEntry[] {
  return conflicts
    .slice()
    .sort((a, b) => a.store.localeCompare(b.store) || a.id.localeCompare(b.id));
}

function emptyCounts(): Record<BundleStoreName, number> {
  return {
    context_units: 0,
    goals: 0,
    invariants: 0,
    decisions: 0,
    components: 0,
    iterations: 0
  };
}

export function buildBundleConflictReport(options: {
  conflicts: BundleConflictEntry[];
  sourceBundle?: string;
}): BundleConflictReport {
  const countsByStore = emptyCounts();
  const sorted = sortBundleConflictEntries(options.conflicts);
  for (const conflict of sorted) {
    countsByStore[conflict.store] += 1;
  }
  return {
    generated_at: new Date().toISOString(),
    ...(options.sourceBundle ? { source_bundle: options.sourceBundle } : {}),
    conflict_count: sorted.length,
    counts_by_store: countsByStore,
    conflicts: sorted
  };
}
