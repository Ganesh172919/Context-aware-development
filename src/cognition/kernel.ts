import { createHash } from 'node:crypto';
import type { ParsedContextUnit } from '../context-engine/io.js';
import type { ComponentEntry } from '../component-registry/componentSchema.js';
import type { DecisionEntry } from '../decision-recorder/decisionSchema.js';
import type { GoalEntry } from '../goal-tracker/goalSchema.js';
import type { InvariantEntry } from '../invariant-guardian/invariantSchema.js';
import type { IterationRecord } from '../iteration-memory/iterationSchema.js';
import {
  fitAcceptanceModel,
  type AcceptanceFeedbackEvent,
  type AcceptanceModel,
  type AcceptanceModelUnit,
  type FitAcceptanceModelOptions
} from './acceptanceModel.js';
import {
  buildCognitionGraph,
  computeGraphMetrics,
  type BuildCognitionGraphInput,
  type CognitionGraph,
  type CognitionGraphMetrics,
  type GraphFeedbackInput,
  type GraphSuggestionInput,
  type GraphTaskSessionInput
} from './graph.js';

export type CognitionSnapshotPayload = {
  context_units: ParsedContextUnit[];
  goals: GoalEntry[];
  decisions: DecisionEntry[];
  invariants: InvariantEntry[];
  components: ComponentEntry[];
  iterations: IterationRecord[];
};

export type CognitionSnapshot = {
  fingerprint_key: string;
  payload: CognitionSnapshotPayload;
};

export type CognitionRuntimeSignals = {
  task_sessions?: GraphTaskSessionInput[];
  feedback_events?: GraphFeedbackInput[];
  suggestions?: GraphSuggestionInput[];
};

export type BuildCognitionStateInput = {
  snapshot: CognitionSnapshot;
  runtime?: CognitionRuntimeSignals;
  options?: {
    includeRuntimeInGraph?: boolean;
    includeAcceptanceModel?: boolean;
    graphGeneratedAt?: string;
    acceptanceModelOptions?: FitAcceptanceModelOptions;
  };
};

export type CognitionState = {
  version: 'cognition-state.v1';
  key: string;
  store_fingerprint_key: string;
  graph: CognitionGraph;
  metrics: CognitionGraphMetrics;
  acceptance_model?: AcceptanceModel;
};

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function normalizeFeatureValues(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b)
  );
}

function normalizeContextIds(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
}

function runtimeKeyPayload(runtime?: CognitionRuntimeSignals): {
  task_sessions: Array<{ id: string }>;
  feedback_events: Array<{ id: string; accepted: number; rejected: number }>;
  suggestions: Array<{ id: string; status: string }>;
} {
  return {
    task_sessions: (runtime?.task_sessions ?? [])
      .map((session) => ({ id: session.id }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    feedback_events: (runtime?.feedback_events ?? [])
      .map((event) => ({
        id: event.id,
        accepted: event.accepted_ids.length,
        rejected: event.rejected_ids.length
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    suggestions: (runtime?.suggestions ?? [])
      .map((suggestion) => ({ id: suggestion.id, status: suggestion.status }))
      .sort((a, b) => a.id.localeCompare(b.id))
  };
}

export function toAcceptanceFeedbackEvents(
  events: Array<{ id: string; accepted_ids: string[]; rejected_ids: string[] }>
): AcceptanceFeedbackEvent[] {
  return events
    .map((event) => ({
      id: event.id,
      accepted_ids: normalizeContextIds(event.accepted_ids),
      rejected_ids: normalizeContextIds(event.rejected_ids)
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function toAcceptanceModelUnits(units: ParsedContextUnit[]): AcceptanceModelUnit[] {
  return units
    .map((unit) => ({
      id: unit.id,
      type: unit.type,
      components: normalizeFeatureValues(unit.scope.components),
      tags: normalizeFeatureValues(unit.tags)
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function buildGraphInputFromSnapshot(options: {
  snapshot: CognitionSnapshot;
  runtime?: CognitionRuntimeSignals;
  includeRuntime?: boolean;
  generatedAt?: string;
}): BuildCognitionGraphInput {
  const payload = options.snapshot.payload;
  return {
    context_units: payload.context_units.map((unit) => ({
      id: unit.id,
      type: unit.type,
      related: unit.related,
      scope_components: unit.scope.components
    })),
    goals: payload.goals.map((goal) => ({
      id: goal.id,
      status: goal.status,
      related_context: goal.related_context
    })),
    decisions: payload.decisions.map((decision) => ({
      id: decision.id,
      status: decision.status,
      type: decision.type
    })),
    invariants: payload.invariants.map((invariant) => ({
      id: invariant.id,
      category: invariant.category,
      severity: invariant.violation.severity
    })),
    components: payload.components.map((component) => ({
      id: component.id,
      status: component.status,
      dependencies: component.relationships.dependencies,
      related: component.relationships.related
    })),
    iterations: payload.iterations.map((iteration) => ({
      id: iteration.id,
      status: iteration.status,
      goals_served: iteration.goals_served,
      decisions_created: iteration.decisions_created,
      components_touched: iteration.components_touched,
      context_updated: iteration.context_updated
    })),
    ...(options.includeRuntime && options.runtime
      ? {
          runtime: {
            task_sessions: options.runtime.task_sessions ?? [],
            feedback_events: options.runtime.feedback_events ?? [],
            suggestions: options.runtime.suggestions ?? []
          }
        }
      : {}),
    ...(options.generatedAt ? { generatedAt: options.generatedAt } : {})
  };
}

export function buildCognitionState(input: BuildCognitionStateInput): CognitionState {
  const includeRuntimeInGraph = input.options?.includeRuntimeInGraph ?? false;
  const includeAcceptanceModel = input.options?.includeAcceptanceModel ?? false;
  const graphInput = buildGraphInputFromSnapshot({
    snapshot: input.snapshot,
    ...(input.runtime ? { runtime: input.runtime } : {}),
    includeRuntime: includeRuntimeInGraph,
    ...(input.options?.graphGeneratedAt ? { generatedAt: input.options.graphGeneratedAt } : {})
  });
  const graph = buildCognitionGraph(graphInput);
  const metrics = computeGraphMetrics(graph);

  let acceptanceModel: AcceptanceModel | undefined;
  if (includeAcceptanceModel) {
    const feedbackEvents = toAcceptanceFeedbackEvents(input.runtime?.feedback_events ?? []);
    if (feedbackEvents.length > 0) {
      acceptanceModel = fitAcceptanceModel(
        feedbackEvents,
        toAcceptanceModelUnits(input.snapshot.payload.context_units),
        input.options?.acceptanceModelOptions
      );
    }
  }

  const key = hashSha256(
    stableStringify({
      store_fingerprint_key: input.snapshot.fingerprint_key,
      include_runtime_in_graph: includeRuntimeInGraph,
      include_acceptance_model: includeAcceptanceModel,
      runtime: runtimeKeyPayload(input.runtime),
      acceptance_model_options: input.options?.acceptanceModelOptions ?? {}
    })
  );

  return {
    version: 'cognition-state.v1',
    key,
    store_fingerprint_key: input.snapshot.fingerprint_key,
    graph,
    metrics,
    ...(acceptanceModel ? { acceptance_model: acceptanceModel } : {})
  };
}
