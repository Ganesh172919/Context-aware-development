import type { ContextUnitDraft } from './contextUnitSchema.js';
import type { ParsedContextUnit } from './io.js';

export type ContextReviewBucket = 'overdue' | 'due_soon' | 'ok';

export type ContextReviewEntry = {
  id: string;
  type: ParsedContextUnit['type'];
  scope_level: ParsedContextUnit['scope']['level'];
  validity_state: ParsedContextUnit['validity']['state'];
  reviewed: string;
  review_interval_days: number;
  due_on: string;
  days_until_due: number;
  days_overdue: number;
  bucket: ContextReviewBucket;
  statement: string;
  file?: string;
  doc_index?: number;
};

export type ContextReviewSummary = {
  total: number;
  overdue: number;
  due_soon: number;
  ok: number;
  by_type: Record<string, number>;
  by_scope_level: Record<string, number>;
};

export type ContextReviewReport = {
  today: string;
  due_soon_window_days: number;
  entries: ContextReviewEntry[];
  due: ContextReviewEntry[];
  summary: ContextReviewSummary;
};

export type ComputeContextReviewOptions = {
  today: string;
  includeDeprecated?: boolean;
  dueSoonWindowDays?: number;
};

export type ApplyContextReviewMarkOptions = {
  state?: ParsedContextUnit['validity']['state'];
  reviewIntervalDays?: number;
};

function parseYyyyMmDdToUtcDay(dateString: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) throw new Error(`Invalid date: ${dateString}; expected YYYY-MM-DD`);
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    throw new Error(`Invalid date: ${dateString}; expected YYYY-MM-DD`);
  }
  const utcMs = Date.UTC(year, month - 1, day);
  return Math.floor(utcMs / 86_400_000);
}

function utcDayToYyyyMmDd(utcDay: number): string {
  return new Date(utcDay * 86_400_000).toISOString().slice(0, 10);
}

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function toDebugString(value: unknown): string {
  if (value === null) return 'null';
  const primitiveType = typeof value;
  if (primitiveType === 'string') return value as string;
  if (primitiveType === 'number') return Number(value).toString();
  if (primitiveType === 'boolean') return value === true ? 'true' : 'false';
  if (primitiveType === 'bigint') return (value as bigint).toString();
  if (primitiveType === 'undefined') return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return '[unserializable]';
  }
}

function compareEntries(a: ContextReviewEntry, b: ContextReviewEntry): number {
  return (
    b.days_overdue - a.days_overdue ||
    a.days_until_due - b.days_until_due ||
    a.id.localeCompare(b.id)
  );
}

function resolveBucket(daysUntilDue: number, dueSoonWindowDays: number): ContextReviewBucket {
  if (daysUntilDue < 0) return 'overdue';
  if (daysUntilDue <= dueSoonWindowDays) return 'due_soon';
  return 'ok';
}

export function computeContextReview(
  units: ParsedContextUnit[],
  options: ComputeContextReviewOptions
): ContextReviewReport {
  const todayDay = parseYyyyMmDdToUtcDay(options.today);
  const dueSoonWindowDays = options.dueSoonWindowDays ?? 7;
  if (!Number.isFinite(dueSoonWindowDays) || dueSoonWindowDays < 0) {
    throw new Error(
      `Invalid dueSoonWindowDays ${String(dueSoonWindowDays)}; expected a non-negative number`
    );
  }

  const eligible = options.includeDeprecated
    ? units
    : units.filter((unit) => unit.validity.state !== 'deprecated');

  const entries = eligible
    .map((unit): ContextReviewEntry => {
      const reviewedDay = parseYyyyMmDdToUtcDay(unit.validity.reviewed);
      const dueDay = reviewedDay + unit.validity.review_interval_days;
      const daysUntilDue = dueDay - todayDay;
      const daysOverdue = Math.max(0, todayDay - dueDay);
      return {
        id: unit.id,
        type: unit.type,
        scope_level: unit.scope.level,
        validity_state: unit.validity.state,
        reviewed: unit.validity.reviewed,
        review_interval_days: unit.validity.review_interval_days,
        due_on: utcDayToYyyyMmDd(dueDay),
        days_until_due: daysUntilDue,
        days_overdue: daysOverdue,
        bucket: resolveBucket(daysUntilDue, dueSoonWindowDays),
        statement: unit.statement,
        file: unit.__meta.file,
        doc_index: unit.__meta.docIndex
      };
    })
    .sort(compareEntries);

  const due = entries.filter((entry) => entry.days_until_due <= 0).sort(compareEntries);

  const byType: Record<string, number> = {};
  const byScopeLevel: Record<string, number> = {};
  let overdue = 0;
  let dueSoon = 0;
  let ok = 0;
  for (const entry of entries) {
    increment(byType, entry.type);
    increment(byScopeLevel, entry.scope_level);
    if (entry.bucket === 'overdue') overdue += 1;
    else if (entry.bucket === 'due_soon') dueSoon += 1;
    else ok += 1;
  }

  return {
    today: options.today,
    due_soon_window_days: dueSoonWindowDays,
    entries,
    due,
    summary: {
      total: entries.length,
      overdue,
      due_soon: dueSoon,
      ok,
      by_type: byType,
      by_scope_level: byScopeLevel
    }
  };
}

function normalizeReviewState(
  state: ApplyContextReviewMarkOptions['state']
): ParsedContextUnit['validity']['state'] | undefined {
  if (state === undefined) return undefined;
  if (state === 'confirmed' || state === 'needs_confirmation' || state === 'deprecated') {
    return state;
  }
  throw new Error(
    `Invalid review state ${String(state)}; expected confirmed|needs_confirmation|deprecated`
  );
}

function normalizeReviewIntervalDays(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid review interval ${toDebugString(value)}; expected a positive integer`);
  }
  return Math.floor(value);
}

export function applyContextReviewMark(
  unit: ParsedContextUnit,
  today: string,
  options?: ApplyContextReviewMarkOptions
): ContextUnitDraft {
  parseYyyyMmDdToUtcDay(today);
  const nextState = normalizeReviewState(options?.state);
  const nextInterval = normalizeReviewIntervalDays(options?.reviewIntervalDays);
  const { __meta: _meta, ...core } = unit;
  const updated: ContextUnitDraft = {
    ...core,
    validity: {
      ...unit.validity,
      reviewed: today,
      ...(nextState !== undefined ? { state: nextState } : {}),
      ...(nextInterval !== undefined ? { review_interval_days: nextInterval } : {})
    },
    last_reviewed: today
  };
  return updated;
}
