import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import fs from 'node:fs/promises';
import {
  buildCognitionGraph,
  computeGraphMetrics,
  queryGraphNeighbors,
  type BuildCognitionGraphInput
} from '../cognition/graph.js';
import { listContextSuggestions } from '../context-engine/contextSuggestion.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
import { loadStoreSnapshot } from '../runtime/storeCache.js';
import { listTaskSessions } from '../runtime/taskSession.js';

function parsePositiveInt(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} ${raw}; expected a positive integer`);
  }
  return value;
}

async function buildGraphInput(options: {
  includeRuntime: boolean;
  projectRoot: string;
  storeRoots?: { context?: string; iterations?: string; registries?: string };
}): Promise<BuildCognitionGraphInput> {
  const snapshot = await loadStoreSnapshot({
    projectRoot: options.projectRoot,
    ...(options.storeRoots ? { storeRoots: options.storeRoots } : {})
  });
  const payload = snapshot.snapshot.payload;
  const base: BuildCognitionGraphInput = {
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
    }))
  };
  if (!options.includeRuntime) return base;

  const [sessions, feedbackEvents, suggestions] = await Promise.all([
    listTaskSessions({ projectRoot: options.projectRoot }).catch(() => []),
    readRetrievalFeedbackEvents({ projectRoot: options.projectRoot }).catch(() => []),
    listContextSuggestions({ projectRoot: options.projectRoot }).catch(() => [])
  ]);

  return {
    ...base,
    runtime: {
      task_sessions: sessions.map((session) => ({
        id: session.id,
        status: session.status,
        context_package_ids: session.context_package_ids,
        context_ids: session.context_ids
      })),
      feedback_events: feedbackEvents.map((event) => ({
        id: event.id,
        accepted_ids: event.accepted_ids,
        rejected_ids: event.rejected_ids
      })),
      suggestions: suggestions.map((suggestion) => ({
        id: suggestion.id,
        status: suggestion.status,
        draft_related: suggestion.draft.related,
        ...(suggestion.resolution?.applied_context_id
          ? { applied_context_id: suggestion.resolution.applied_context_id }
          : {})
      }))
    }
  };
}

export function createGraphCommands(): Command {
  const cmd = new Command('graph').description('Typed cognition graph tools');

  cmd
    .command('build')
    .description('Build typed cognition graph from stores')
    .option('--out <path>', 'Write graph JSON to file')
    .option('--no-runtime', 'Exclude task sessions, feedback, and suggestions')
    .option('--json', 'Output graph as JSON')
    .action(async (options: { out?: string; runtime?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const input = await buildGraphInput({
        includeRuntime: options.runtime !== false,
        projectRoot: layout.projectRoot,
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      const graph = buildCognitionGraph(input);

      if (options.out) {
        const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, `${JSON.stringify(graph, null, 2)}\n`, 'utf8');
      }

      if (options.json) {
        process.stdout.write(`${JSON.stringify(graph, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `Graph built: nodes=${graph.nodes.length}, edges=${graph.edges.length}${options.out ? `, out=${options.out}` : ''}\n`
      );
    });

  cmd
    .command('stats')
    .description('Compute cognition graph metrics')
    .option('--no-runtime', 'Exclude task sessions, feedback, and suggestions')
    .option('--json', 'Output as JSON')
    .action(async (options: { runtime?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const input = await buildGraphInput({
        includeRuntime: options.runtime !== false,
        projectRoot: layout.projectRoot,
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      const graph = buildCognitionGraph(input);
      const metrics = computeGraphMetrics(graph);

      if (options.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              graph: { nodes: graph.nodes.length, edges: graph.edges.length },
              metrics
            },
            null,
            2
          )}\n`
        );
        return;
      }
      process.stdout.write(
        `Graph stats: nodes=${graph.nodes.length}, edges=${graph.edges.length}, orphan_ctx=${metrics.orphan_context_ids.length}\n`
      );
    });

  cmd
    .command('neighbors')
    .description('Query graph neighbors around a node')
    .argument('<id>', 'Node id (e.g., CTX-001)')
    .option('--depth <n>', 'Traversal depth', '1')
    .option('--no-runtime', 'Exclude task sessions, feedback, and suggestions')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { depth: string; runtime?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const depth = parsePositiveInt(options.depth, '--depth');
      const input = await buildGraphInput({
        includeRuntime: options.runtime !== false,
        projectRoot: layout.projectRoot,
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      const graph = buildCognitionGraph(input);
      const result = queryGraphNeighbors(graph, id, depth);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `Neighbors: id=${result.start_id}, depth=${result.depth}, nodes=${result.nodes.length}, edges=${result.edges.length}\n`
      );
    });

  return cmd;
}
