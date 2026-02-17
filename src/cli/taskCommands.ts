/**
 * `cad task` commands (task-session workflow automation).
 *
 * This CLI surface ties together multiple ContextOS primitives into a workflow
 * that is convenient during day-to-day development:
 * - build a context package for the task (retrieval),
 * - run invariant checks (`cad check`) and include a summary,
 * - start/checkpoint/close a task session stored in `.cad/task-sessions/`,
 * - create and maintain a paired iteration record in `Iterations/`,
 * - optionally append productivity events to `.cad/analytics/events.jsonl`.
 *
 * Why it exists:
 * - Make "doing the right thing" (capturing goals, packages, rationale) cheap.
 * - Produce structured traces that can be used for tuning and adoption checks.
 *
 * Edge cases:
 * - Only one in-progress iteration is allowed; this module enforces that before
 *   starting a new session/iteration pair.
 * - Git-derived signals degrade gracefully when git metadata is unavailable.
 *
 * Primary dependency:
 * - `src/runtime/taskSession.ts` (on-disk task session + productivity schemas).
 */
import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import {
  buildCognitionState,
  toAcceptanceFeedbackEvents,
  toAcceptanceModelUnits
} from '../cognition/kernel.js';
import {
  buildContextPackage,
  type ContextPackageGoal,
  type RetrievalStrategy
} from '../context-engine/retrieval.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import {
  computeFeedbackFileFingerprint,
  getOrCreateAcceptanceModelCache,
  resolveAcceptanceModelCacheKey
} from '../runtime/acceptanceModelCache.js';
import { loadGraphCache, warmGraphCache } from '../runtime/graphCache.js';
import { planTask } from '../planning/htnPlanner.js';
import { collectInvariantCheckResults } from './invariantCommands.js';
import { IterationDraftSchema, type IterationRecord } from '../iteration-memory/iterationSchema.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { tryGetGitHead, tryGetGitStatusPorcelain } from '../shared/git.js';
import { generateContextSuggestionBatch } from '../context-engine/contextSuggestion.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { loadStoreSnapshot } from '../runtime/storeCache.js';
import {
  ProtocolEventTypeSchema,
  type ProtocolEventType,
  TaskSessionStatusSchema,
  checkpointTaskSession,
  closeTaskSession,
  getTaskSession,
  listTaskSessions,
  recordProductivityEvent,
  startTaskSession,
  toTaskSessionStrategy
} from '../runtime/taskSession.js';
import { acquireLease, releaseLeaseByResource } from '../runtime/leases.js';

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function parsePositiveIntOrThrow(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} ${raw}; expected a positive integer`);
  }
  return value;
}

function parseRetrievalStrategyOrThrow(raw: string): RetrievalStrategy {
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'legacy' ||
    normalized === 'hybrid-v2' ||
    normalized === 'adaptive-v1' ||
    normalized === 'adaptive-v2'
  ) {
    return normalized;
  }
  throw new Error(`Invalid --strategy ${raw}; expected legacy|hybrid-v2|adaptive-v1|adaptive-v2`);
}

function parseBooleanString(raw: string, flag: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`Invalid ${flag} ${raw}; expected true|false`);
}

function parseProtocolEvents(raw: string[] | undefined): Array<ProtocolEventType> {
  const values = raw ?? [];
  return values.map((value) => ProtocolEventTypeSchema.parse(value.trim().toLowerCase()));
}

function parsePlanFamily(
  raw: string | undefined
): 'setup' | 'refactor' | 'debugging' | 'release' | 'extension' | 'general' | undefined {
  if (!raw) return undefined;
  const value = raw.trim().toLowerCase();
  if (
    value === 'setup' ||
    value === 'refactor' ||
    value === 'debugging' ||
    value === 'release' ||
    value === 'extension' ||
    value === 'general'
  ) {
    return value;
  }
  throw new Error(
    `Invalid --family ${raw}; expected setup|refactor|debugging|release|extension|general`
  );
}

function dedupeSorted(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function dedupeProtocolEvents(values: ProtocolEventType[]): ProtocolEventType[] {
  return dedupeSorted(values) as ProtocolEventType[];
}

function filesFromPorcelain(porcelain: string[]): string[] {
  const files: string[] = [];
  for (const line of porcelain) {
    const file = line.slice(3).trim();
    if (file) files.push(file);
  }
  return dedupeSorted(files);
}

function resolveGoals(
  allGoals: Array<{
    id: string;
    status: string;
    statement: string;
    related_context: string[];
  }>,
  goalIds: string[]
): ContextPackageGoal[] {
  const goalById = new Map(allGoals.map((goal) => [goal.id, goal]));
  if (goalIds.length > 0) {
    const selected: ContextPackageGoal[] = [];
    for (const id of goalIds) {
      const goal = goalById.get(id);
      if (!goal) throw new Error(`Goal not found: ${id}`);
      selected.push({
        id: goal.id,
        statement: goal.statement,
        related_context: goal.related_context
      });
    }
    return selected;
  }

  return allGoals
    .filter((goal) => goal.status === 'active')
    .map((goal) => ({
      id: goal.id,
      statement: goal.statement,
      related_context: goal.related_context
    }));
}

async function resolveSessionOrThrow(projectRoot: string, id?: string): Promise<{ id: string }> {
  if (id && id.trim().length > 0) {
    const session = await getTaskSession({ id: id.trim(), projectRoot });
    if (!session) throw new Error(`Task session not found: ${id}`);
    return { id: session.id };
  }

  const sessions = await listTaskSessions({ projectRoot });
  const active = sessions.filter((session) => session.status === 'in_progress');
  if (active.length === 0) {
    throw new Error(
      'No in-progress task session found. Start one with `cad task start --task "..."`.'
    );
  }
  if (active.length > 1) {
    throw new Error(
      `Multiple in-progress task sessions found: ${active.map((session) => session.id).join(', ')}. Pass an explicit id.`
    );
  }

  const first = active[0];
  if (!first) throw new Error('No in-progress task session found.');
  return { id: first.id };
}

async function ensureNoInProgressIteration(store: IterationStore): Promise<void> {
  const all = await store.list();
  const active = all.find((iteration) => iteration.status === 'in_progress');
  if (active) {
    throw new Error(
      `Cannot start task session: iteration ${active.id} is already in_progress. Close it first.`
    );
  }
}

function mergeIterationUpdates(
  existing: IterationRecord,
  updates: { decision: string[]; context: string[] }
) {
  return {
    decisions_created: dedupeSorted([...existing.decisions_created, ...updates.decision]),
    context_updated: dedupeSorted([...existing.context_updated, ...updates.context])
  };
}

export function createTaskCommands(): Command {
  const cmd = new Command('task').description('Task-session workflow automation for productivity');

  cmd
    .command('start')
    .description('Start a task session with package, invariant summary, and iteration capture')
    .requiredOption('--task <text>', 'Task description')
    .option(
      '--strategy <name>',
      'Retrieval strategy: legacy|hybrid-v2|adaptive-v1|adaptive-v2',
      'adaptive-v1'
    )
    .option(
      '--family <name>',
      'Plan family override: setup|refactor|debugging|release|extension|general'
    )
    .option('--goal <id...>', 'Goal ids to anchor retrieval', [])
    .option('--component <id...>', 'Component ids to anchor retrieval', [])
    .option('--layer <n>', 'Retrieval depth (1-4)', '4')
    .option('--budget <chars>', 'Character budget', '4000')
    .option('--max-units <n>', 'Maximum context units', '20')
    .option('--protocol-event <type...>', 'Protocol events to record', [])
    .option('--notes <text>', 'Optional task notes')
    .option('--analytics', 'Record a productivity event in .cad/analytics/events.jsonl')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        task: string;
        strategy: string;
        family?: string;
        goal: string[];
        component: string[];
        layer: string;
        budget: string;
        maxUnits: string;
        protocolEvent: string[];
        notes?: string;
        analytics?: boolean;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const projectRoot = layout.projectRoot;
        const storeSnapshotResult = await loadStoreSnapshot({
          projectRoot,
          ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
        });
        const snapshot = storeSnapshotResult.snapshot;
        const storePayload = snapshot.payload;

        const task = options.task.trim();
        if (task.length === 0) throw new Error('Task must not be empty');
        const family = parsePlanFamily(options.family);
        const requestedProtocolEvents = parseProtocolEvents(options.protocolEvent);

        const strategy = parseRetrievalStrategyOrThrow(options.strategy);
        const layer = parsePositiveIntOrThrow(options.layer, '--layer');
        if (layer < 1 || layer > 4)
          throw new Error(`Invalid --layer ${options.layer}; expected 1..4`);
        const budgetChars = parsePositiveIntOrThrow(options.budget, '--budget');
        const maxUnits = parsePositiveIntOrThrow(options.maxUnits, '--max-units');

        const goals = resolveGoals(storePayload.goals, options.goal);
        const units = storePayload.context_units;
        let acceptanceModel:
          | Awaited<ReturnType<typeof getOrCreateAcceptanceModelCache>>['model']
          | undefined;
        if (strategy === 'adaptive-v2') {
          const feedbackEvents = await readRetrievalFeedbackEvents({ projectRoot }).catch(() => []);
          const feedbackMinEvents = 10;
          if (feedbackEvents.length >= feedbackMinEvents) {
            const feedbackFingerprint = await computeFeedbackFileFingerprint({ projectRoot });
            const acceptanceModelKey = resolveAcceptanceModelCacheKey({
              store_fingerprint_key: snapshot.fingerprint_key,
              feedback_fingerprint: feedbackFingerprint,
              feedback_min_events: feedbackMinEvents
            });
            const resolvedModel = await getOrCreateAcceptanceModelCache({
              key: acceptanceModelKey,
              events: toAcceptanceFeedbackEvents(feedbackEvents),
              units: toAcceptanceModelUnits(units),
              projectRoot
            });
            acceptanceModel = resolvedModel.model;
          }
        }
        const pkg = buildContextPackage({
          units,
          task,
          goals,
          components: options.component,
          layer,
          budgetChars,
          maxUnits,
          strategy,
          ...(acceptanceModel ? { acceptanceModel } : {}),
          diagnostics: true,
          explain: true
        });

        const invariants = await collectInvariantCheckResults();
        const failingChecks = invariants.results.filter((result) => !result.ok).length;
        let graphMetrics: ReturnType<typeof buildCognitionState>['metrics'];
        const loadedGraph = await loadGraphCache({
          key: snapshot.fingerprint_key,
          projectRoot
        });
        if (loadedGraph.cacheHit) {
          graphMetrics = loadedGraph.metrics;
        } else {
          const cognitionState = buildCognitionState({
            snapshot: {
              fingerprint_key: snapshot.fingerprint_key,
              payload: storePayload
            },
            options: { includeRuntimeInGraph: false }
          });
          graphMetrics = cognitionState.metrics;
          await warmGraphCache({
            key: snapshot.fingerprint_key,
            graph: cognitionState.graph,
            metrics: cognitionState.metrics,
            projectRoot
          }).catch(() => undefined);
        }
        const plan = planTask({
          task,
          ...(family ? { family } : {}),
          goals: goals.map((goal) => ({
            id: goal.id,
            statement: goal.statement
          })),
          invariants: storePayload.invariants.map((invariant) => ({
            id: invariant.id,
            category: invariant.category,
            severity: invariant.violation.severity,
            statement: invariant.statement.informal
          })),
          components: storePayload.components.map((component) => ({
            id: component.id,
            status: component.status,
            dependencies: component.relationships.dependencies
          })),
          graphMetrics: {
            orphan_context_ids: graphMetrics.orphan_context_ids,
            hotspots: graphMetrics.hotspots.map((hotspot) => ({
              id: hotspot.id,
              total_degree: hotspot.total_degree
            }))
          }
        });
        const startProtocolEvents = dedupeProtocolEvents([
          'invariants_checked',
          'success_criteria_defined',
          ...requestedProtocolEvents
        ]);

        const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });
        await ensureNoInProgressIteration(iterationStore);

        const head = await tryGetGitHead(projectRoot);
        const status = await tryGetGitStatusPorcelain(projectRoot);
        const touchedComponents = dedupeSorted(
          pkg.units
            .flatMap((entry) => entry.unit.scope.components)
            .filter((item) => item.startsWith('COMP-'))
        );

        const draft = IterationDraftSchema.parse({
          objective: task,
          status: 'in_progress',
          goals_served: goals.map((goal) => goal.id),
          decisions_created: [],
          components_touched: touchedComponents,
          context_updated: [],
          start_state:
            head || status
              ? { git: { head: head ?? 'unknown', status_porcelain: status ?? [] } }
              : { git: undefined },
          changes: { files: status ? filesFromPorcelain(status) : [] },
          timestamps: { started: todayDateString() },
          notes: options.notes,
          tags: ['task-session']
        });

        const iteration = await iterationStore.add(draft);
        await iterationStore.writeIndex();

        const session = await startTaskSession(
          {
            task,
            strategy: toTaskSessionStrategy(strategy),
            iteration_id: iteration.id,
            active_goal_ids: goals.map((goal) => goal.id),
            context_package_ids: pkg.units.map((entry) => entry.unit.id),
            plan_summary: plan.summary,
            protocol_events: startProtocolEvents,
            ...(options.notes ? { notes: options.notes } : {})
          },
          { projectRoot }
        );
        const leaseOwner =
          process.env.CAD_AGENT_ID?.trim() || process.env.USERNAME?.trim() || 'cad-agent';
        await acquireLease(
          {
            resource_type: 'iteration',
            resource_id: iteration.id,
            owner: leaseOwner,
            note: `task:${task}`
          },
          { projectRoot }
        );
        await acquireLease(
          {
            resource_type: 'task_session',
            resource_id: session.id,
            owner: leaseOwner,
            note: `task:${task}`
          },
          { projectRoot }
        );

        await recordProductivityEvent(
          {
            type: 'task_start',
            session_id: session.id,
            task,
            command_count: 1,
            metadata: {
              strategy,
              package_units: pkg.units.length,
              invariant_ok: invariants.ok,
              failing_checks: failingChecks
            }
          },
          { enabled: options.analytics ?? false, projectRoot }
        );

        const payload = {
          session,
          iteration_id: iteration.id,
          package: {
            strategy: pkg.strategy,
            unit_ids: pkg.units.map((entry) => entry.unit.id),
            explanation: pkg.explanation
          },
          invariant_check: {
            ok: invariants.ok,
            failing_checks: failingChecks,
            cache_hit: invariants.cache_hit
          },
          active_goals: goals.map((goal) => goal.id),
          plan_summary: plan.summary,
          cache: {
            store_snapshot_cache_hit: storeSnapshotResult.cacheHit
          }
        };

        if (options.json) {
          process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
          return;
        }

        process.stdout.write(`Started task session ${session.id} (iteration ${iteration.id})\n`);
        process.stdout.write(`Strategy: ${pkg.strategy}, package units: ${pkg.units.length}\n`);
        process.stdout.write(
          `Plan: family=${plan.summary.family}, steps=${plan.summary.pre_steps + plan.summary.action_steps + plan.summary.post_steps}\n`
        );
        process.stdout.write(
          `Invariant checks: ${invariants.ok ? 'OK' : `FAIL (${failingChecks})`}\n`
        );
        process.stdout.write(`Checkpoint command: cad task checkpoint ${session.id}\n`);
        process.stdout.write(`Close command: cad task close ${session.id} --success true\n`);
      }
    );

  cmd
    .command('checkpoint')
    .description('Checkpoint a task session and capture proactive context suggestions')
    .argument('[id]', 'Task session id (defaults to current in-progress session)')
    .option('--from-diff', 'Use git diff (staged + unstaged) for suggestions')
    .option('--since <ref>', 'Use git diff from ref..HEAD')
    .option('--component <id...>', 'Restrict suggestions to components', [])
    .option('--protocol-event <type...>', 'Protocol events to record', [])
    .option('--note <text>', 'Optional checkpoint note')
    .option('--analytics', 'Record a productivity event in .cad/analytics/events.jsonl')
    .option('--json', 'Output as JSON')
    .action(
      async (
        id: string | undefined,
        options: {
          fromDiff?: boolean;
          since?: string;
          component: string[];
          protocolEvent: string[];
          note?: string;
          analytics?: boolean;
          json?: boolean;
        }
      ) => {
        const layout = await resolveProjectLayout();
        const projectRoot = layout.projectRoot;
        let storeSnapshotCacheHit: boolean | undefined;
        let componentLocations: Array<{ id: string; path: string }> = [];
        try {
          const storeSnapshotResult = await loadStoreSnapshot({
            projectRoot,
            ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
          });
          storeSnapshotCacheHit = storeSnapshotResult.cacheHit;
          componentLocations = storeSnapshotResult.snapshot.payload.components.map((component) => ({
            id: component.id,
            path: component.location.path
          }));
        } catch {
          storeSnapshotCacheHit = undefined;
          componentLocations = [];
        }

        const resolved = await resolveSessionOrThrow(projectRoot, id);
        const session = await getTaskSession({ id: resolved.id, projectRoot });
        if (!session) throw new Error(`Task session not found: ${resolved.id}`);
        if (session.status !== 'in_progress') {
          throw new Error(`Task session ${session.id} is already ${session.status}`);
        }
        const activeGoalRelatedContext = await new GoalStore({
          registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
        })
          .list()
          .then((goals) =>
            [
              ...new Set(
                goals
                  .filter((goal) => goal.status === 'active')
                  .flatMap((goal) => goal.related_context)
              )
            ]
              .filter((contextId) => contextId.trim().length > 0)
              .sort((left, right) => left.localeCompare(right))
          )
          .catch(() => []);

        const batch = await generateContextSuggestionBatch({
          projectRoot,
          fromDiff: options.fromDiff ?? true,
          ...(options.since ? { since: options.since } : {}),
          ...(options.component.length > 0 ? { components: options.component } : {}),
          ...(componentLocations.length > 0 ? { componentLocations } : {}),
          activeGoalRelatedContext
        });

        const nextSession = await checkpointTaskSession(
          {
            id: session.id,
            suggestion_ids: batch.suggestions.map((item) => item.id),
            protocol_events: parseProtocolEvents(options.protocolEvent),
            ...(options.note ? { note: options.note } : {})
          },
          { projectRoot }
        );

        await recordProductivityEvent(
          {
            type: 'task_checkpoint',
            session_id: nextSession.id,
            task: nextSession.task,
            command_count: 1,
            metadata: {
              suggestion_count: batch.suggestions.length,
              checkpoint_count: nextSession.checkpoint_history.length
            }
          },
          { enabled: options.analytics ?? false, projectRoot }
        );

        const payload = {
          session_id: nextSession.id,
          suggestion_count: batch.suggestions.length,
          suggestions: batch.suggestions.map((item) => ({
            id: item.id,
            reason: item.reason,
            title: item.title
          }))
        };

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                ...payload,
                cache: {
                  store_snapshot_cache_hit: storeSnapshotCacheHit ?? null
                }
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(
          `Checkpointed ${nextSession.id}: generated ${batch.suggestions.length} suggestion(s)\n`
        );
        for (const item of batch.suggestions) {
          process.stdout.write(`- ${item.id}\t${item.reason}\t${item.title}\n`);
          process.stdout.write(`  apply: cad ctx suggest apply ${item.id}\n`);
        }
      }
    );

  cmd
    .command('close')
    .description('Close a task session and finalize the linked iteration')
    .argument('[id]', 'Task session id (defaults to current in-progress session)')
    .requiredOption('--success <true|false>', 'Whether the task session succeeded')
    .option('--decision <id...>', 'Decision ids created', [])
    .option('--context <id...>', 'Context ids updated', [])
    .option('--protocol-event <type...>', 'Protocol events to record', [])
    .option('--notes <text>', 'Optional close notes')
    .option('--analytics', 'Record a productivity event in .cad/analytics/events.jsonl')
    .option('--json', 'Output as JSON')
    .action(
      async (
        id: string | undefined,
        options: {
          success: string;
          decision: string[];
          context: string[];
          protocolEvent: string[];
          notes?: string;
          analytics?: boolean;
          json?: boolean;
        }
      ) => {
        const layout = await resolveProjectLayout();
        const projectRoot = layout.projectRoot;
        const resolved = await resolveSessionOrThrow(projectRoot, id);
        const session = await getTaskSession({ id: resolved.id, projectRoot });
        if (!session) throw new Error(`Task session not found: ${resolved.id}`);
        if (session.status !== 'in_progress') {
          throw new Error(`Task session ${session.id} is already ${session.status}`);
        }
        if (!session.iteration_id) {
          throw new Error(`Task session ${session.id} has no linked iteration_id`);
        }

        const success = parseBooleanString(options.success, '--success');
        const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });
        const existingIteration = await iterationStore.get(session.iteration_id);
        if (!existingIteration) {
          throw new Error(`Linked iteration not found: ${session.iteration_id}`);
        }
        if (existingIteration.status !== 'in_progress') {
          throw new Error(
            `Linked iteration ${existingIteration.id} is ${existingIteration.status}`
          );
        }

        const head = await tryGetGitHead(projectRoot);
        const status = await tryGetGitStatusPorcelain(projectRoot);
        const merged = mergeIterationUpdates(existingIteration, {
          decision: options.decision,
          context: options.context
        });

        const nextIterationDraft = IterationDraftSchema.parse({
          ...existingIteration,
          status: 'completed',
          decisions_created: merged.decisions_created,
          context_updated: merged.context_updated,
          changes: { files: status ? filesFromPorcelain(status) : existingIteration.changes.files },
          end_state:
            head || status
              ? { git: { head: head ?? 'unknown', status_porcelain: status ?? [] } }
              : undefined,
          outcome: {
            success,
            unexpected_results: existingIteration.outcome?.unexpected_results ?? []
          },
          timestamps: {
            ...existingIteration.timestamps,
            completed: todayDateString()
          },
          notes: options.notes ?? existingIteration.notes
        });

        await iterationStore.update(existingIteration.id, nextIterationDraft);
        await iterationStore.writeIndex();

        const nextSession = await closeTaskSession(
          {
            id: session.id,
            success,
            decision_ids: options.decision,
            context_ids: options.context,
            protocol_events: dedupeProtocolEvents(
              options.decision.length > 0 || options.context.length > 0
                ? [...parseProtocolEvents(options.protocolEvent), 'context_recorded']
                : parseProtocolEvents(options.protocolEvent)
            ),
            ...(options.notes ? { notes: options.notes } : {})
          },
          { projectRoot }
        );
        await releaseLeaseByResource(
          { resource_type: 'task_session', resource_id: nextSession.id },
          { projectRoot }
        ).catch(() => false);
        await releaseLeaseByResource(
          { resource_type: 'iteration', resource_id: existingIteration.id },
          { projectRoot }
        ).catch(() => false);

        await recordProductivityEvent(
          {
            type: 'task_close',
            session_id: nextSession.id,
            task: nextSession.task,
            command_count: 1,
            metadata: {
              success,
              decisions: nextSession.decision_ids.length,
              context_updates: nextSession.context_ids.length
            }
          },
          { enabled: options.analytics ?? false, projectRoot }
        );

        const payload = {
          session: nextSession,
          iteration_id: existingIteration.id,
          success
        };

        if (options.json) {
          process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
          return;
        }

        process.stdout.write(
          `Closed task session ${nextSession.id} (success=${String(success)})\n`
        );
        process.stdout.write(`Linked iteration completed: ${existingIteration.id}\n`);
      }
    );

  cmd
    .command('status')
    .description('Show one task session or list task sessions')
    .argument('[id]', 'Task session id')
    .option('--state <status>', 'Filter status: in_progress|completed|abandoned')
    .option('--json', 'Output as JSON')
    .action(async (id: string | undefined, options: { state?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const projectRoot = layout.projectRoot;
      const state = options.state
        ? TaskSessionStatusSchema.parse(options.state.trim().toLowerCase())
        : undefined;

      if (id && id.trim().length > 0) {
        const session = await getTaskSession({ id: id.trim(), projectRoot });
        if (!session) {
          process.stderr.write(`Not found: ${id}\n`);
          process.exitCode = 1;
          return;
        }
        if (options.json) {
          process.stdout.write(`${JSON.stringify(session, null, 2)}\n`);
          return;
        }
        process.stdout.write(
          `${session.id}\t${session.status}\t${session.started_on}\t${session.completed_on ?? ''}\t${session.task}\n`
        );
        return;
      }

      const sessions = (await listTaskSessions({ projectRoot })).filter((session) =>
        state ? session.status === state : true
      );
      if (options.json) {
        process.stdout.write(`${JSON.stringify(sessions, null, 2)}\n`);
        return;
      }
      for (const session of sessions) {
        process.stdout.write(
          `${session.id}\t${session.status}\t${session.started_on}\t${session.completed_on ?? ''}\t${session.task}\n`
        );
      }
    });

  return cmd;
}
