/**
 * Adoption snapshot schema + builder (privacy-preserving analytics).
 *
 * This module produces an "adoption snapshot" JSON document that summarizes
 * how ContextOS is being used in a repository (iterations, task sessions,
 * retrieval feedback, productivity events) without leaking raw IDs or paths.
 *
 * Where it is used:
 * - `cad metrics --snapshot ...` writes a snapshot for later comparison
 *   (see `src/cli/metricsCommands.ts`).
 * - `scripts/ops/check-adoption-signals.mjs` validates adoption signals against
 *   a baseline snapshot during ops/release workflows.
 *
 * Determinism + safety:
 * - IDs are anonymized to stable `ANON-XXXXXXXX` tokens via hashing.
 * - Inputs are explicitly sorted before hashing so identical repo state yields
 *   identical snapshot output.
 *
 * When editing:
 * - If you add fields to the underlying stores (task sessions, feedback, etc),
 *   update both the Zod schema and the fingerprint inputs so adoption checks
 *   remain meaningful and stable.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { IterationRecord } from '../iteration-memory/iterationSchema.js';
import type { RetrievalFeedbackEvent } from '../runtime/feedbackStore.js';
import type { ProductivityEvent, TaskSession } from '../runtime/taskSession.js';

const StrategySchema = z.enum(['legacy', 'hybrid-v2', 'adaptive-v1', 'adaptive-v2']);
const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const IsoDateTime = z.string().datetime({ offset: true });
const ProtocolEventTypeSchema = z.enum([
  'invariants_checked',
  'success_criteria_defined',
  'changes_executed',
  'tests_run',
  'docs_updated',
  'context_recorded',
  'session_closed'
]);

const AdoptionSnapshotSessionSchema = z
  .object({
    session_id: z.string().regex(/^ANON-[A-Z0-9]{8}$/),
    status: z.enum(['in_progress', 'completed', 'abandoned']),
    strategy: StrategySchema,
    started_on: DateString,
    completed_on: DateString.optional(),
    outcome_success: z.boolean().optional(),
    active_goal_count: z.number().int().nonnegative(),
    context_package_count: z.number().int().nonnegative(),
    checkpoint_count: z.number().int().nonnegative(),
    decision_count: z.number().int().nonnegative(),
    context_count: z.number().int().nonnegative(),
    plan_family: z.string().min(1).optional(),
    plan_steps_total: z.number().int().nonnegative().optional(),
    protocol_event_count: z.number().int().nonnegative().optional(),
    protocol_event_types: z.array(ProtocolEventTypeSchema).optional()
  })
  .strict();

const AdoptionSnapshotFeedbackEventSchema = z
  .object({
    feedback_id: z.string().regex(/^ANON-[A-Z0-9]{8}$/),
    recorded_at: IsoDateTime,
    strategy: StrategySchema,
    profile: z.string().min(1),
    accepted_count: z.number().int().nonnegative(),
    rejected_count: z.number().int().nonnegative(),
    top_k: z.number().int().positive().optional()
  })
  .strict();

const AdoptionSnapshotProductivityEventSchema = z
  .object({
    event_id: z.string().regex(/^ANON-[A-Z0-9]{8}$/),
    recorded_at: IsoDateTime,
    type: z.enum(['task_start', 'task_checkpoint', 'task_close']),
    session_id: z.string().regex(/^ANON-[A-Z0-9]{8}$/),
    command_count: z.number().int().positive().optional()
  })
  .strict();

export const AdoptionSnapshotSchema = z
  .object({
    schema: z.literal('cad.adoption_snapshot'),
    schema_version: z.literal(1),
    snapshot_id: z.string().regex(/^ADS-[A-Z0-9]{8}$/),
    captured_at: IsoDateTime,
    source: z
      .object({
        project_root: z.string().min(1),
        iterations_root: z.string().min(1),
        feedback_file: z.string().min(1),
        sessions_dir: z.string().min(1),
        analytics_file: z.string().min(1),
        source_fingerprint_sha256: z.string().regex(/^[0-9a-f]{64}$/)
      })
      .strict(),
    metrics: z
      .object({
        iterations_total: z.number().int().nonnegative(),
        completed_iterations: z.number().int().nonnegative(),
        retrieval_feedback_events: z.number().int().nonnegative(),
        task_sessions_total: z.number().int().nonnegative(),
        task_sessions_completed: z.number().int().nonnegative(),
        task_completion_rate: z.number().min(0).max(1),
        task_sessions_with_plan_summary: z.number().int().nonnegative().optional(),
        task_sessions_with_protocol_events: z.number().int().nonnegative().optional(),
        protocol_events_total: z.number().int().nonnegative().optional(),
        productivity_events: z.number().int().nonnegative()
      })
      .strict(),
    sessions: z.array(AdoptionSnapshotSessionSchema),
    retrieval_feedback_events: z.array(AdoptionSnapshotFeedbackEventSchema),
    productivity_events: z.array(AdoptionSnapshotProductivityEventSchema)
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.sessions.length !== value.metrics.task_sessions_total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sessions'],
        message: 'sessions length must equal metrics.task_sessions_total'
      });
    }
    if (value.retrieval_feedback_events.length !== value.metrics.retrieval_feedback_events) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retrieval_feedback_events'],
        message: 'retrieval_feedback_events length must equal metrics.retrieval_feedback_events'
      });
    }
    if (value.productivity_events.length !== value.metrics.productivity_events) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['productivity_events'],
        message: 'productivity_events length must equal metrics.productivity_events'
      });
    }
  });

export type AdoptionSnapshot = z.infer<typeof AdoptionSnapshotSchema>;

export type BuildAdoptionSnapshotOptions = {
  projectRoot: string;
  iterations: IterationRecord[];
  sessions: TaskSession[];
  feedbackEvents: RetrievalFeedbackEvent[];
  productivityEvents: ProductivityEvent[];
  paths: {
    iterationsRoot: string;
    feedbackFile: string;
    sessionsDir: string;
    analyticsFile: string;
  };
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

function anonymizeToken(namespace: string, value: string): string {
  return `ANON-${hashHex8(`${namespace}:${value}`)}`;
}

function toIsoMidnight(date: string | undefined): string | undefined {
  if (!date) return undefined;
  return `${date}T00:00:00.000Z`;
}

function latestIsoStamp(options: BuildAdoptionSnapshotOptions): string {
  const seen: string[] = [];
  for (const event of options.feedbackEvents) seen.push(event.recorded_at);
  for (const event of options.productivityEvents) seen.push(event.recorded_at);
  for (const session of options.sessions) seen.push(session.updated_at);
  for (const iteration of options.iterations) {
    if (iteration.timestamps.completed) {
      const iso = toIsoMidnight(iteration.timestamps.completed);
      if (iso) seen.push(iso);
    }
    if (iteration.timestamps.started) {
      const iso = toIsoMidnight(iteration.timestamps.started);
      if (iso) seen.push(iso);
    }
  }
  if (seen.length === 0) return '1970-01-01T00:00:00.000Z';
  return seen.sort((a, b) => a.localeCompare(b)).at(-1) ?? '1970-01-01T00:00:00.000Z';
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

export function buildAdoptionSnapshot(options: BuildAdoptionSnapshotOptions): AdoptionSnapshot {
  const sessionAliasById = new Map<string, string>();
  const aliasesForSessions = options.sessions
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((session) => {
      const alias = anonymizeToken('task-session', session.id);
      sessionAliasById.set(session.id, alias);
      return { session, alias };
    });

  const sessions = aliasesForSessions.map(({ session, alias }) => ({
    ...(session.plan_summary
      ? {
          plan_family: session.plan_summary.family,
          plan_steps_total:
            session.plan_summary.pre_steps +
            session.plan_summary.action_steps +
            session.plan_summary.post_steps
        }
      : {}),
    ...(session.protocol_events && session.protocol_events.length > 0
      ? {
          protocol_event_count: session.protocol_events.length,
          protocol_event_types: [
            ...new Set(session.protocol_events.map((event) => event.type))
          ].sort((a, b) => a.localeCompare(b))
        }
      : {}),
    session_id: alias,
    status: session.status,
    strategy: session.strategy,
    started_on: session.started_on,
    ...(session.completed_on ? { completed_on: session.completed_on } : {}),
    ...(session.outcome_success !== undefined ? { outcome_success: session.outcome_success } : {}),
    active_goal_count: session.active_goal_ids.length,
    context_package_count: session.context_package_ids.length,
    checkpoint_count: session.checkpoint_history.length,
    decision_count: session.decision_ids.length,
    context_count: session.context_ids.length
  }));

  const feedback = options.feedbackEvents
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((event) => ({
      feedback_id: anonymizeToken('retrieval-feedback', event.id),
      recorded_at: event.recorded_at,
      strategy: event.strategy ?? 'legacy',
      profile: event.profile?.trim() || 'unprofiled',
      accepted_count: event.accepted_ids.length,
      rejected_count: event.rejected_ids.length,
      ...(event.top_k !== undefined ? { top_k: event.top_k } : {})
    }));

  const productivity = options.productivityEvents
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((event) => ({
      event_id: anonymizeToken('productivity-event', event.id),
      recorded_at: event.recorded_at,
      type: event.type,
      session_id:
        sessionAliasById.get(event.session_id) ?? anonymizeToken('task-session', event.session_id),
      ...(event.command_count !== undefined ? { command_count: event.command_count } : {})
    }));

  const sourceFingerprintInput = {
    iterations: options.iterations.map((item) => ({
      id: item.id,
      status: item.status,
      started: item.timestamps.started,
      completed: item.timestamps.completed ?? null
    })),
    sessions: sessions.map((item) => ({
      session_id: item.session_id,
      status: item.status,
      strategy: item.strategy,
      started_on: item.started_on,
      completed_on: item.completed_on ?? null,
      plan_family: item.plan_family ?? null,
      plan_steps_total: item.plan_steps_total ?? null,
      protocol_event_count: item.protocol_event_count ?? null,
      protocol_event_types: item.protocol_event_types ?? []
    })),
    feedback: feedback.map((item) => ({
      feedback_id: item.feedback_id,
      recorded_at: item.recorded_at,
      strategy: item.strategy,
      profile: item.profile,
      accepted_count: item.accepted_count,
      rejected_count: item.rejected_count
    })),
    productivity: productivity.map((item) => ({
      event_id: item.event_id,
      recorded_at: item.recorded_at,
      type: item.type,
      session_id: item.session_id
    }))
  };
  const sourceFingerprintSha256 = createHash('sha256')
    .update(stableStringify(sourceFingerprintInput))
    .digest('hex');

  const completedIterations = options.iterations.filter(
    (item) => item.status === 'completed'
  ).length;
  const completedSessions = options.sessions.filter((item) => item.status === 'completed').length;
  const taskSessionsWithPlanSummary = sessions.filter(
    (item) => item.plan_steps_total !== undefined
  ).length;
  const taskSessionsWithProtocolEvents = sessions.filter(
    (item) => (item.protocol_event_count ?? 0) > 0
  ).length;
  const protocolEventsTotal = sessions.reduce(
    (sum, item) => sum + (item.protocol_event_count ?? 0),
    0
  );
  const completionRate =
    options.sessions.length === 0 ? 0 : completedSessions / options.sessions.length;
  const capturedAt = latestIsoStamp(options);

  const snapshotSeed = stableStringify({
    captured_at: capturedAt,
    metrics: {
      iterations_total: options.iterations.length,
      completed_iterations: completedIterations,
      retrieval_feedback_events: feedback.length,
      task_sessions_total: sessions.length,
      task_sessions_completed: completedSessions,
      task_completion_rate: Number(completionRate.toFixed(6)),
      task_sessions_with_plan_summary: taskSessionsWithPlanSummary,
      task_sessions_with_protocol_events: taskSessionsWithProtocolEvents,
      protocol_events_total: protocolEventsTotal,
      productivity_events: productivity.length
    },
    source_fingerprint_sha256: sourceFingerprintSha256
  });

  const snapshot: AdoptionSnapshot = {
    schema: 'cad.adoption_snapshot',
    schema_version: 1,
    snapshot_id: `ADS-${hashHex8(snapshotSeed)}`,
    captured_at: capturedAt,
    source: {
      project_root: '.',
      iterations_root: normalizeRelative(options.projectRoot, options.paths.iterationsRoot),
      feedback_file: normalizeRelative(options.projectRoot, options.paths.feedbackFile),
      sessions_dir: normalizeRelative(options.projectRoot, options.paths.sessionsDir),
      analytics_file: normalizeRelative(options.projectRoot, options.paths.analyticsFile),
      source_fingerprint_sha256: sourceFingerprintSha256
    },
    metrics: {
      iterations_total: options.iterations.length,
      completed_iterations: completedIterations,
      retrieval_feedback_events: feedback.length,
      task_sessions_total: sessions.length,
      task_sessions_completed: completedSessions,
      task_completion_rate: Number(completionRate.toFixed(6)),
      task_sessions_with_plan_summary: taskSessionsWithPlanSummary,
      task_sessions_with_protocol_events: taskSessionsWithProtocolEvents,
      protocol_events_total: protocolEventsTotal,
      productivity_events: productivity.length
    },
    sessions,
    retrieval_feedback_events: feedback,
    productivity_events: productivity
  };

  return AdoptionSnapshotSchema.parse(snapshot);
}
