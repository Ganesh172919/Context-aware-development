/**
 * Product metrics snapshot schema + builder.
 *
 * This snapshot is a privacy-safe, deterministic artifact intended for:
 * - activation/retention tracking in local-first mode
 * - support bundle evidence handoff
 * - future cloud-side metric ingestion
 *
 * No source code content is exported. The payload contains counts, IDs, and hashes only.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { ContextSuggestion } from '../context-engine/contextSuggestionSchema.js';
import { computeContextReview } from '../context-engine/contextReview.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import {
  canonicalizeRetrievalText,
  precomputeRetrievalHaystacks
} from '../context-engine/retrieval.js';
import type { RetrievalFeedbackEvent } from '../runtime/feedbackStore.js';
import type { ProductivityEvent, TaskSession } from '../runtime/taskSession.js';

const IsoDateTime = z.string().datetime({ offset: true });
const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const ProductMetricsSnapshotSchema = z
  .object({
    schema: z.literal('cad.product_metrics_snapshot'),
    schema_version: z.literal(1),
    snapshot_id: z.string().regex(/^PMS-[A-Z0-9]{8}$/),
    captured_at: IsoDateTime,
    source: z
      .object({
        project_root: z.string().min(1),
        context_root: z.string().min(1),
        iterations_root: z.string().min(1),
        registries_root: z.string().min(1),
        has_project_manifest: z.boolean(),
        fingerprint_key: z.string().min(1),
        source_fingerprint_sha256: z.string().regex(/^[0-9a-f]{64}$/)
      })
      .strict(),
    activation: z
      .object({
        window_days: z.number().int().positive(),
        has_init_manifest: z.boolean(),
        invariant_check_signals: z.number().int().nonnegative(),
        context_package_signals: z.number().int().nonnegative(),
        cad_commands_7d: z.number().int().nonnegative(),
        task_sessions_7d: z.number().int().nonnegative(),
        activated: z.boolean()
      })
      .strict(),
    retention: z
      .object({
        window_days: z.number().int().positive(),
        cad_commands_7d: z.number().int().nonnegative(),
        task_sessions_7d: z.number().int().nonnegative(),
        weekly_active_repository: z.boolean()
      })
      .strict(),
    retrieval: z
      .object({
        feedback_events: z.number().int().nonnegative(),
        accepted_total: z.number().int().nonnegative(),
        rejected_total: z.number().int().nonnegative(),
        acceptance_rate: z.number().min(0).max(1),
        package_requests_7d: z.number().int().nonnegative(),
        semsearch_requests_7d: z.number().int().nonnegative(),
        by_strategy: z.record(z.string(), z.number().int().nonnegative())
      })
      .strict(),
    suggestions: z
      .object({
        window_days: z.number().int().positive(),
        created_30d: z.number().int().nonnegative(),
        applied_30d: z.number().int().nonnegative(),
        dismissed_30d: z.number().int().nonnegative(),
        acceptance_rate_30d: z.number().min(0).max(1)
      })
      .strict(),
    quality: z
      .object({
        review_today: DateString,
        reviewable_context_units: z.number().int().nonnegative(),
        overdue_review_count: z.number().int().nonnegative(),
        due_soon_review_count: z.number().int().nonnegative(),
        overdue_review_rate: z.number().min(0).max(1),
        duplicate_cluster_count: z.number().int().nonnegative(),
        units_in_duplicate_clusters: z.number().int().nonnegative(),
        max_duplicate_cluster_size: z.number().int().nonnegative(),
        duplicate_cluster_rate: z.number().min(0).max(1)
      })
      .strict()
  })
  .strict();

export type ProductMetricsSnapshot = z.infer<typeof ProductMetricsSnapshotSchema>;

export type BuildProductMetricsSnapshotOptions = {
  projectRoot: string;
  today: string;
  storePaths: {
    contextRoot: string;
    iterationsRoot: string;
    registriesRoot: string;
    hasProjectManifest: boolean;
    fingerprintKey: string;
  };
  contextUnits: ParsedContextUnit[];
  feedbackEvents: RetrievalFeedbackEvent[];
  taskSessions: TaskSession[];
  productivityEvents: ProductivityEvent[];
  suggestions: ContextSuggestion[];
  includeDeprecatedContext?: boolean;
};

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex8(text: string): string {
  return fnv1a32(text).toString(16).toUpperCase().padStart(8, '0');
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function normalizeRelative(root: string, target: string): string {
  return path.relative(root, target).replaceAll('\\', '/');
}

function toIsoMidnight(date: string | undefined): string | undefined {
  if (!date) return undefined;
  return `${date}T00:00:00.000Z`;
}

function toMsOrZero(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isWithinWindow(iso: string | undefined, anchorMs: number, days: number): boolean {
  if (!iso) return false;
  const ms = toMsOrZero(iso);
  if (ms <= 0) return false;
  const windowMs = days * 24 * 60 * 60 * 1000;
  return ms >= anchorMs - windowMs && ms <= anchorMs;
}

function latestIsoStamp(options: BuildProductMetricsSnapshotOptions): string {
  const seen: string[] = [];
  for (const event of options.feedbackEvents) seen.push(event.recorded_at);
  for (const event of options.productivityEvents) seen.push(event.recorded_at);
  for (const session of options.taskSessions) seen.push(session.updated_at);
  for (const suggestion of options.suggestions) seen.push(suggestion.updated_at);
  for (const unit of options.contextUnits) {
    const reviewed = toIsoMidnight(unit.last_reviewed);
    if (reviewed) seen.push(reviewed);
  }
  if (seen.length === 0) return '1970-01-01T00:00:00.000Z';
  return seen.sort((a, b) => a.localeCompare(b)).at(-1) ?? '1970-01-01T00:00:00.000Z';
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function computeDuplicateClusterSummary(units: ParsedContextUnit[]): {
  clusterCount: number;
  unitsInClusters: number;
  maxClusterSize: number;
} {
  if (units.length <= 1) {
    return {
      clusterCount: 0,
      unitsInClusters: 0,
      maxClusterSize: 0
    };
  }

  const haystacks = precomputeRetrievalHaystacks(units);
  const groups = new Map<string, number>();

  for (const unit of units) {
    const haystack = haystacks.get(unit.id) ?? '';
    const canonical = canonicalizeRetrievalText(haystack);
    const hash = hashSha256(canonical);
    groups.set(hash, (groups.get(hash) ?? 0) + 1);
  }

  let clusterCount = 0;
  let unitsInClusters = 0;
  let maxClusterSize = 0;
  for (const count of groups.values()) {
    if (count <= 1) continue;
    clusterCount += 1;
    unitsInClusters += count;
    if (count > maxClusterSize) maxClusterSize = count;
  }

  return {
    clusterCount,
    unitsInClusters,
    maxClusterSize
  };
}

export function buildProductMetricsSnapshot(
  options: BuildProductMetricsSnapshotOptions
): ProductMetricsSnapshot {
  const includeDeprecatedContext = options.includeDeprecatedContext ?? false;
  const contextUnits = includeDeprecatedContext
    ? options.contextUnits
    : options.contextUnits.filter((unit) => unit.validity.state !== 'deprecated');

  const review = computeContextReview(contextUnits, {
    today: options.today,
    includeDeprecated: true
  });
  const duplicates = computeDuplicateClusterSummary(contextUnits);

  const acceptedTotal = options.feedbackEvents.reduce(
    (sum, event) => sum + event.accepted_ids.length,
    0
  );
  const rejectedTotal = options.feedbackEvents.reduce(
    (sum, event) => sum + event.rejected_ids.length,
    0
  );
  const feedbackDenominator = acceptedTotal + rejectedTotal;
  const acceptanceRate = feedbackDenominator === 0 ? 0 : acceptedTotal / feedbackDenominator;

  const capturedAt = latestIsoStamp(options);
  const capturedAtMs = toMsOrZero(capturedAt);

  const commands7d = options.productivityEvents.reduce((sum, event) => {
    if (!isWithinWindow(event.recorded_at, capturedAtMs, 7)) return sum;
    return sum + (event.command_count ?? 1);
  }, 0);

  const sessions7d = options.taskSessions.filter((session) =>
    isWithinWindow(session.updated_at, capturedAtMs, 7)
  );
  const taskSessions7d = sessions7d.length;
  const invariantCheckSignals = sessions7d.reduce((sum, session) => {
    const protocolEvents = session.protocol_events ?? [];
    return sum + protocolEvents.filter((event) => event.type === 'invariants_checked').length;
  }, 0);
  const packageRequests7d = sessions7d.reduce(
    (sum, session) => sum + session.context_package_ids.length,
    0
  );
  const semsearchRequests7d = options.feedbackEvents.filter(
    (event) =>
      isWithinWindow(event.recorded_at, capturedAtMs, 7) &&
      (event.profile?.toLowerCase().includes('semsearch') ?? false)
  ).length;

  const weeklyActiveRepository = commands7d >= 5 || taskSessions7d >= 2;
  const activated =
    options.storePaths.hasProjectManifest && invariantCheckSignals > 0 && packageRequests7d > 0;

  const suggestionsCreated30d = options.suggestions.filter((suggestion) =>
    isWithinWindow(suggestion.created_at, capturedAtMs, 30)
  ).length;
  const suggestionsApplied30d = options.suggestions.filter(
    (suggestion) =>
      suggestion.status === 'applied' &&
      isWithinWindow(suggestion.resolution?.resolved_at, capturedAtMs, 30)
  ).length;
  const suggestionsDismissed30d = options.suggestions.filter(
    (suggestion) =>
      suggestion.status === 'dismissed' &&
      isWithinWindow(suggestion.resolution?.resolved_at, capturedAtMs, 30)
  ).length;
  const suggestionsResolved30d = suggestionsApplied30d + suggestionsDismissed30d;
  const suggestionAcceptanceRate30d =
    suggestionsResolved30d === 0 ? 0 : suggestionsApplied30d / suggestionsResolved30d;

  const byStrategy: Record<string, number> = {};
  for (const event of options.feedbackEvents) {
    const strategy = event.strategy ?? 'legacy';
    byStrategy[strategy] = (byStrategy[strategy] ?? 0) + 1;
  }

  const sourceFingerprintInput = {
    fingerprint_key: options.storePaths.fingerprintKey,
    context_units: contextUnits.map((unit) => ({
      id: unit.id,
      validity_state: unit.validity.state,
      reviewed: unit.validity.reviewed,
      review_interval_days: unit.validity.review_interval_days,
      last_reviewed: unit.last_reviewed
    })),
    feedback_events: options.feedbackEvents.map((event) => ({
      id: event.id,
      recorded_at: event.recorded_at,
      accepted_count: event.accepted_ids.length,
      rejected_count: event.rejected_ids.length,
      strategy: event.strategy ?? 'legacy',
      profile: event.profile?.trim() || 'unprofiled'
    })),
    task_sessions: options.taskSessions.map((session) => ({
      id: session.id,
      status: session.status,
      updated_at: session.updated_at,
      context_package_count: session.context_package_ids.length,
      protocol_event_count: (session.protocol_events ?? []).length
    })),
    productivity_events: options.productivityEvents.map((event) => ({
      id: event.id,
      recorded_at: event.recorded_at,
      type: event.type,
      command_count: event.command_count ?? 1
    })),
    suggestions: options.suggestions.map((suggestion) => ({
      id: suggestion.id,
      status: suggestion.status,
      created_at: suggestion.created_at,
      updated_at: suggestion.updated_at
    }))
  };
  const sourceFingerprintSha256 = hashSha256(stableStringify(sourceFingerprintInput));

  const snapshotSeed = stableStringify({
    captured_at: capturedAt,
    source_fingerprint_sha256: sourceFingerprintSha256,
    activation: {
      activated,
      invariant_check_signals: invariantCheckSignals,
      context_package_signals: packageRequests7d
    },
    retention: {
      weekly_active_repository: weeklyActiveRepository,
      cad_commands_7d: commands7d,
      task_sessions_7d: taskSessions7d
    },
    quality: {
      overdue_review_count: review.summary.overdue,
      duplicate_cluster_count: duplicates.clusterCount
    }
  });

  const snapshot: ProductMetricsSnapshot = {
    schema: 'cad.product_metrics_snapshot',
    schema_version: 1,
    snapshot_id: `PMS-${hashHex8(snapshotSeed)}`,
    captured_at: capturedAt,
    source: {
      project_root: '.',
      context_root: normalizeRelative(options.projectRoot, options.storePaths.contextRoot),
      iterations_root: normalizeRelative(options.projectRoot, options.storePaths.iterationsRoot),
      registries_root: normalizeRelative(options.projectRoot, options.storePaths.registriesRoot),
      has_project_manifest: options.storePaths.hasProjectManifest,
      fingerprint_key: options.storePaths.fingerprintKey,
      source_fingerprint_sha256: sourceFingerprintSha256
    },
    activation: {
      window_days: 7,
      has_init_manifest: options.storePaths.hasProjectManifest,
      invariant_check_signals: invariantCheckSignals,
      context_package_signals: packageRequests7d,
      cad_commands_7d: commands7d,
      task_sessions_7d: taskSessions7d,
      activated
    },
    retention: {
      window_days: 7,
      cad_commands_7d: commands7d,
      task_sessions_7d: taskSessions7d,
      weekly_active_repository: weeklyActiveRepository
    },
    retrieval: {
      feedback_events: options.feedbackEvents.length,
      accepted_total: acceptedTotal,
      rejected_total: rejectedTotal,
      acceptance_rate: Number(acceptanceRate.toFixed(6)),
      package_requests_7d: packageRequests7d,
      semsearch_requests_7d: semsearchRequests7d,
      by_strategy: byStrategy
    },
    suggestions: {
      window_days: 30,
      created_30d: suggestionsCreated30d,
      applied_30d: suggestionsApplied30d,
      dismissed_30d: suggestionsDismissed30d,
      acceptance_rate_30d: Number(suggestionAcceptanceRate30d.toFixed(6))
    },
    quality: {
      review_today: review.today,
      reviewable_context_units: review.summary.total,
      overdue_review_count: review.summary.overdue,
      due_soon_review_count: review.summary.due_soon,
      overdue_review_rate:
        review.summary.total === 0
          ? 0
          : Number((review.summary.overdue / review.summary.total).toFixed(6)),
      duplicate_cluster_count: duplicates.clusterCount,
      units_in_duplicate_clusters: duplicates.unitsInClusters,
      max_duplicate_cluster_size: duplicates.maxClusterSize,
      duplicate_cluster_rate:
        contextUnits.length === 0
          ? 0
          : Number((duplicates.unitsInClusters / contextUnits.length).toFixed(6))
    }
  };

  return ProductMetricsSnapshotSchema.parse(snapshot);
}
