/**
 * Task sessions + productivity event storage (local-first runtime state).
 *
 * A Task Session is a lightweight, persistent record that connects "work in
 * progress" to ContextOS primitives:
 * - the task text and retrieval strategy,
 * - linked goal ids and packaged context ids,
 * - checkpoint history (including suggestion ids),
 * - closing metadata (success, decisions made, context created/updated).
 *
 * Storage model:
 * - Sessions are JSON files under `.cad/task-sessions/` (one file per session).
 * - Productivity events are append-only JSONL under `.cad/analytics/events.jsonl`
 *   (optional; can be disabled by callers).
 *
 * Design goals:
 * - deterministic IDs and stable ordering for reproducible analytics,
 * - atomic writes (see `src/shared/atomicWrite.ts`) to avoid store corruption.
 *
 * Where it is used:
 * - `cad task ...` commands (see `src/cli/taskCommands.ts`),
 * - adoption snapshot generation (see `src/analytics/adoptionSnapshot.ts`).
 *
 * Edge cases:
 * - Callers can override paths or disable analytics in restricted environments.
 * - Cross-process writes use file locks (best-effort stale-lock recovery).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';
import type { RetrievalStrategy } from '../context-engine/retrieval.js';

const DEFAULT_TASK_SESSION_DIR = '.cad/task-sessions';
const DEFAULT_ANALYTICS_FILE = '.cad/analytics/events.jsonl';

const IsoDateTime = z.string().datetime({ offset: true });
const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const TaskSessionId = z
  .string()
  .regex(/^TSK-[A-Z0-9]{8}(?:-\d+)?$/, 'Expected TSK-XXXXXXXX or TSK-XXXXXXXX-N');
const ProductivityEventId = z
  .string()
  .regex(/^PEV-[A-Z0-9]{8}(?:-\d+)?$/, 'Expected PEV-XXXXXXXX or PEV-XXXXXXXX-N');
const GoalId = z.string().regex(/^GOAL-\d{3}$/);
const DecisionId = z.string().regex(/^DEC-\d{3}$/);
const ContextId = z.string().regex(/^CTX-\d{3,}$/);
const IterationId = z.string().regex(/^ITER-\d{3}$/);
const SuggestionId = z.string().regex(/^SUG-[A-Z0-9]{8}(?:-\d+)?$/);
const StrategySchema = z.enum(['legacy', 'hybrid-v2', 'adaptive-v1', 'adaptive-v2']);

export const TaskSessionStatusSchema = z.enum(['in_progress', 'completed', 'abandoned']);
export type TaskSessionStatus = z.infer<typeof TaskSessionStatusSchema>;

const TaskSessionCheckpointSchema = z
  .object({
    at: IsoDateTime,
    suggestion_ids: z.array(SuggestionId),
    note: z.string().min(1).optional()
  })
  .strict();

export type TaskSessionCheckpoint = z.infer<typeof TaskSessionCheckpointSchema>;

export const ProtocolEventTypeSchema = z.enum([
  'invariants_checked',
  'success_criteria_defined',
  'changes_executed',
  'tests_run',
  'docs_updated',
  'context_recorded',
  'session_closed'
]);
export type ProtocolEventType = z.infer<typeof ProtocolEventTypeSchema>;

const TaskSessionProtocolEventSchema = z
  .object({
    type: ProtocolEventTypeSchema,
    at: IsoDateTime,
    metadata: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
      .optional()
  })
  .strict();

export type TaskSessionProtocolEvent = z.infer<typeof TaskSessionProtocolEventSchema>;

const TaskSessionPlanSummarySchema = z
  .object({
    family: z.string().min(1),
    pre_steps: z.number().int().nonnegative(),
    action_steps: z.number().int().nonnegative(),
    post_steps: z.number().int().nonnegative(),
    checklist_items: z.number().int().nonnegative(),
    evidence_hooks: z.number().int().nonnegative()
  })
  .strict();

export type TaskSessionPlanSummary = z.infer<typeof TaskSessionPlanSummarySchema>;

export const TaskSessionSchema = z
  .object({
    id: TaskSessionId,
    status: TaskSessionStatusSchema,
    task: z.string().min(1),
    strategy: StrategySchema,
    created_at: IsoDateTime,
    updated_at: IsoDateTime,
    started_on: DateString,
    completed_on: DateString.optional(),
    outcome_success: z.boolean().optional(),
    iteration_id: IterationId.optional(),
    active_goal_ids: z.array(GoalId),
    context_package_ids: z.array(ContextId),
    checkpoint_history: z.array(TaskSessionCheckpointSchema),
    decision_ids: z.array(DecisionId),
    context_ids: z.array(ContextId),
    plan_summary: TaskSessionPlanSummarySchema.optional(),
    protocol_events: z.array(TaskSessionProtocolEventSchema).optional(),
    notes: z.string().min(1).optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status === 'completed' && !value.completed_on) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'completed sessions require completed_on'
      });
    }
  });

export type TaskSession = z.infer<typeof TaskSessionSchema>;

const StartTaskSessionInputSchema = z
  .object({
    task: z.string().min(1),
    strategy: StrategySchema,
    iteration_id: IterationId.optional(),
    active_goal_ids: z.array(GoalId).optional(),
    context_package_ids: z.array(ContextId).optional(),
    plan_summary: TaskSessionPlanSummarySchema.optional(),
    protocol_events: z.array(ProtocolEventTypeSchema).optional(),
    notes: z.string().min(1).optional()
  })
  .strict();

export type StartTaskSessionInput = z.infer<typeof StartTaskSessionInputSchema>;

const CheckpointTaskSessionInputSchema = z
  .object({
    id: TaskSessionId,
    suggestion_ids: z.array(SuggestionId),
    protocol_events: z.array(ProtocolEventTypeSchema).optional(),
    note: z.string().min(1).optional()
  })
  .strict();

export type CheckpointTaskSessionInput = z.infer<typeof CheckpointTaskSessionInputSchema>;

const CloseTaskSessionInputSchema = z
  .object({
    id: TaskSessionId,
    success: z.boolean(),
    decision_ids: z.array(DecisionId).optional(),
    context_ids: z.array(ContextId).optional(),
    protocol_events: z.array(ProtocolEventTypeSchema).optional(),
    notes: z.string().min(1).optional()
  })
  .strict();

export type CloseTaskSessionInput = z.infer<typeof CloseTaskSessionInputSchema>;

export const ProductivityEventSchema = z
  .object({
    id: ProductivityEventId,
    recorded_at: IsoDateTime,
    type: z.enum(['task_start', 'task_checkpoint', 'task_close']),
    session_id: TaskSessionId,
    task: z.string().min(1),
    command_count: z.number().int().positive().optional(),
    metadata: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
      .optional()
  })
  .strict();

export type ProductivityEvent = z.infer<typeof ProductivityEventSchema>;

export type TaskSessionStoreOptions = {
  projectRoot?: string;
  sessionsDir?: string;
};

export type ProductivityStoreOptions = {
  projectRoot?: string;
  filePath?: string;
  enabled?: boolean;
};

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function nowIso(): string {
  return new Date().toISOString();
}

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex8(text: string): string {
  return fnv1a32(text).toString(16).toUpperCase().padStart(8, '0');
}

function dedupeSorted<T extends string>(values: T[] | undefined): T[] {
  if (!values) return [];
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function buildProtocolEvents(
  eventTypes: ProtocolEventType[] | undefined
): TaskSessionProtocolEvent[] {
  if (!eventTypes || eventTypes.length === 0) return [];
  return dedupeSorted(eventTypes).map((type) => ({
    type,
    at: nowIso()
  }));
}

function mergeProtocolEvents(
  existing: TaskSessionProtocolEvent[] | undefined,
  additions: TaskSessionProtocolEvent[]
): TaskSessionProtocolEvent[] {
  return [...(existing ?? []), ...additions].sort(
    (left, right) => left.at.localeCompare(right.at) || left.type.localeCompare(right.type)
  );
}

function resolveProjectRoot(provided?: string): string {
  return path.resolve(provided ?? process.cwd());
}

function resolveSessionsDir(projectRoot: string, override?: string): string {
  return path.resolve(projectRoot, override ?? DEFAULT_TASK_SESSION_DIR);
}

function resolveAnalyticsFile(projectRoot: string, override?: string): string {
  return path.resolve(projectRoot, override ?? DEFAULT_ANALYTICS_FILE);
}

function sessionsLockPath(sessionsDir: string): string {
  return path.join(sessionsDir, '.sessions.lock');
}

function sessionFileLockPath(filePath: string): string {
  return `${filePath}.lock`;
}

function analyticsLockPath(filePath: string): string {
  return `${filePath}.lock`;
}

async function listSessionFiles(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
      .map((entry) => path.join(dir, entry.name))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

async function readTaskSessionFile(filePath: string): Promise<TaskSession> {
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  return TaskSessionSchema.parse(parsed);
}

async function writeTaskSessionFile(filePath: string, session: TaskSession): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await atomicWriteFile(filePath, `${JSON.stringify(session, null, 2)}\n`, { encoding: 'utf8' });
}

function nextSessionId(seed: string, existingIds: Set<string>): string {
  const base = `TSK-${hashHex8(seed)}`;
  if (!existingIds.has(base)) return base;
  let n = 2;
  while (existingIds.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

function nextEventId(seed: string, existingIds: Set<string>): string {
  const base = `PEV-${hashHex8(seed)}`;
  if (!existingIds.has(base)) return base;
  let n = 2;
  while (existingIds.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

async function requireTaskSessionById(options: {
  projectRoot: string;
  id: string;
  sessionsDir?: string;
}): Promise<{ session: TaskSession; filePath: string }> {
  const dir = resolveSessionsDir(options.projectRoot, options.sessionsDir);
  const filePath = path.join(dir, `${options.id}.json`);
  const session = await readTaskSessionFile(filePath);
  return { session, filePath };
}

export async function listTaskSessions(options?: TaskSessionStoreOptions): Promise<TaskSession[]> {
  const projectRoot = resolveProjectRoot(options?.projectRoot);
  const dir = resolveSessionsDir(projectRoot, options?.sessionsDir);
  const files = await listSessionFiles(dir);
  const sessions: TaskSession[] = [];
  for (const file of files) {
    sessions.push(await readTaskSessionFile(file));
  }
  return sessions.sort(
    (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
  );
}

export async function getTaskSession(options: {
  id: string;
  projectRoot?: string;
  sessionsDir?: string;
}): Promise<TaskSession | undefined> {
  const projectRoot = resolveProjectRoot(options.projectRoot);
  try {
    const { session } = await requireTaskSessionById({
      projectRoot,
      id: options.id,
      ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
    });
    return session;
  } catch {
    return undefined;
  }
}

export async function startTaskSession(
  input: StartTaskSessionInput,
  options?: TaskSessionStoreOptions
): Promise<TaskSession> {
  const parsedInput = StartTaskSessionInputSchema.parse(input);
  const projectRoot = resolveProjectRoot(options?.projectRoot);
  const sessionsDir = resolveSessionsDir(projectRoot, options?.sessionsDir);
  await fs.mkdir(sessionsDir, { recursive: true });
  return withFileLock(
    sessionsDir,
    async () => {
      const existing = await listTaskSessions({ projectRoot, sessionsDir });
      const existingIds = new Set(existing.map((session) => session.id));

      const now = nowIso();
      const protocolEvents = buildProtocolEvents(parsedInput.protocol_events);
      const session: TaskSession = TaskSessionSchema.parse({
        id: nextSessionId(`${parsedInput.task}\n${parsedInput.strategy}\n${now}`, existingIds),
        status: 'in_progress',
        task: parsedInput.task,
        strategy: parsedInput.strategy,
        created_at: now,
        updated_at: now,
        started_on: todayDateString(),
        ...(parsedInput.iteration_id ? { iteration_id: parsedInput.iteration_id } : {}),
        active_goal_ids: dedupeSorted(parsedInput.active_goal_ids),
        context_package_ids: dedupeSorted(parsedInput.context_package_ids),
        checkpoint_history: [],
        decision_ids: [],
        context_ids: [],
        ...(parsedInput.plan_summary ? { plan_summary: parsedInput.plan_summary } : {}),
        ...(protocolEvents.length > 0 ? { protocol_events: protocolEvents } : {}),
        ...(parsedInput.notes ? { notes: parsedInput.notes } : {})
      });

      await writeTaskSessionFile(path.join(sessionsDir, `${session.id}.json`), session);
      return session;
    },
    { lockPath: sessionsLockPath(sessionsDir) }
  );
}

export async function checkpointTaskSession(
  input: CheckpointTaskSessionInput,
  options?: TaskSessionStoreOptions
): Promise<TaskSession> {
  const parsedInput = CheckpointTaskSessionInputSchema.parse(input);
  const projectRoot = resolveProjectRoot(options?.projectRoot);
  const { filePath } = await requireTaskSessionById({
    projectRoot,
    id: parsedInput.id,
    ...(options?.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
  });
  return withFileLock(
    filePath,
    async () => {
      const { session } = await requireTaskSessionById({
        projectRoot,
        id: parsedInput.id,
        ...(options?.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
      });
      if (session.status !== 'in_progress') {
        throw new Error(`Task session ${session.id} is already ${session.status}`);
      }
      const protocolEvents = mergeProtocolEvents(
        session.protocol_events,
        buildProtocolEvents(parsedInput.protocol_events)
      );

      const next: TaskSession = TaskSessionSchema.parse({
        ...session,
        updated_at: nowIso(),
        checkpoint_history: [
          ...session.checkpoint_history,
          {
            at: nowIso(),
            suggestion_ids: dedupeSorted(parsedInput.suggestion_ids),
            ...(parsedInput.note ? { note: parsedInput.note } : {})
          }
        ],
        ...(protocolEvents.length > 0 ? { protocol_events: protocolEvents } : {})
      });

      await writeTaskSessionFile(filePath, next);
      return next;
    },
    { lockPath: sessionFileLockPath(filePath) }
  );
}

export async function closeTaskSession(
  input: CloseTaskSessionInput,
  options?: TaskSessionStoreOptions
): Promise<TaskSession> {
  const parsedInput = CloseTaskSessionInputSchema.parse(input);
  const projectRoot = resolveProjectRoot(options?.projectRoot);
  const { filePath } = await requireTaskSessionById({
    projectRoot,
    id: parsedInput.id,
    ...(options?.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
  });
  return withFileLock(
    filePath,
    async () => {
      const { session } = await requireTaskSessionById({
        projectRoot,
        id: parsedInput.id,
        ...(options?.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
      });

      if (session.status !== 'in_progress') {
        throw new Error(`Task session ${session.id} is already ${session.status}`);
      }
      const protocolEvents = mergeProtocolEvents(
        session.protocol_events,
        buildProtocolEvents(['session_closed', ...(parsedInput.protocol_events ?? [])])
      );

      const next: TaskSession = TaskSessionSchema.parse({
        ...session,
        status: 'completed',
        updated_at: nowIso(),
        completed_on: todayDateString(),
        outcome_success: parsedInput.success,
        decision_ids: dedupeSorted([...session.decision_ids, ...(parsedInput.decision_ids ?? [])]),
        context_ids: dedupeSorted([...session.context_ids, ...(parsedInput.context_ids ?? [])]),
        ...(protocolEvents.length > 0 ? { protocol_events: protocolEvents } : {}),
        notes: parsedInput.notes ?? session.notes
      });

      await writeTaskSessionFile(filePath, next);
      return next;
    },
    { lockPath: sessionFileLockPath(filePath) }
  );
}

export async function readProductivityEvents(
  options?: ProductivityStoreOptions
): Promise<ProductivityEvent[]> {
  const projectRoot = resolveProjectRoot(options?.projectRoot);
  const filePath = resolveAnalyticsFile(projectRoot, options?.filePath);
  let raw = '';
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch {
    return [];
  }

  const events: ProductivityEvent[] = [];
  for (const line of raw
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)) {
    const parsed: unknown = JSON.parse(line);
    events.push(ProductivityEventSchema.parse(parsed));
  }
  return events.sort(
    (a, b) => a.recorded_at.localeCompare(b.recorded_at) || a.id.localeCompare(b.id)
  );
}

export async function recordProductivityEvent(
  input: Omit<ProductivityEvent, 'id' | 'recorded_at'>,
  options?: ProductivityStoreOptions
): Promise<ProductivityEvent | undefined> {
  if (!(options?.enabled ?? false)) return undefined;

  const projectRoot = resolveProjectRoot(options?.projectRoot);
  const filePath = resolveAnalyticsFile(projectRoot, options?.filePath);
  return withFileLock(
    filePath,
    async () => {
      const existing = await readProductivityEvents({ projectRoot, filePath });
      const existingIds = new Set(existing.map((event) => event.id));
      const recordedAt = nowIso();
      const event: ProductivityEvent = ProductivityEventSchema.parse({
        ...input,
        id: nextEventId(
          `${input.type}\n${input.session_id}\n${input.task}\n${recordedAt}\n${existing.length}`,
          existingIds
        ),
        recorded_at: recordedAt
      });

      const lines = [...existing.map((item) => JSON.stringify(item)), JSON.stringify(event)];
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await atomicWriteFile(filePath, `${lines.join('\n')}\n`, { encoding: 'utf8' });
      return event;
    },
    { lockPath: analyticsLockPath(filePath) }
  );
}

export function toTaskSessionStrategy(value: RetrievalStrategy | undefined): RetrievalStrategy {
  return value ?? 'adaptive-v1';
}
