import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  buildCognitionGraph,
  computeGraphMetrics
} from '../cognition/graph.js';
import {
  planTask,
  renderTaskPlanMarkdown,
  type PlannerTaskFamily
} from '../planning/htnPlanner.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
import { loadStoreSnapshot } from '../runtime/storeCache.js';

function parseFamily(raw: string): PlannerTaskFamily {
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
  throw new Error(`Invalid --family ${raw}; expected setup|refactor|debugging|release|extension|general`);
}

function parseFormat(raw: string): 'markdown' | 'json' {
  const value = raw.trim().toLowerCase();
  if (value === 'markdown' || value === 'json') return value;
  throw new Error(`Invalid --format ${raw}; expected markdown|json`);
}

export function createPlanCommands(): Command {
  const cmd = new Command('plan').description('Deterministic task planning tools');

  cmd
    .command('task')
    .description('Generate a deterministic HTN task plan')
    .requiredOption('--task <text>', 'Task description')
    .option('--family <name>', 'Task family override: setup|refactor|debugging|release|extension|general')
    .option('--goal <id...>', 'Goal ids to anchor planning', [])
    .option('--component <id...>', 'Component ids to prioritize', [])
    .option('--format <fmt>', 'Output format: markdown|json', 'markdown')
    .option('--out <path>', 'Write plan output to file')
    .option('--json', 'Print plan as JSON')
    .action(
      async (options: {
        task: string;
        family?: string;
        goal: string[];
        component: string[];
        format: string;
        out?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const snapshot = await loadStoreSnapshot({
          projectRoot: layout.projectRoot,
          ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
        });
        const payload = snapshot.snapshot.payload;
        const family = options.family ? parseFamily(options.family) : undefined;

        const goalSet = new Set(options.goal.map((goal) => goal.trim()).filter(Boolean));
        const selectedGoals = payload.goals
          .filter((goal) => (goalSet.size > 0 ? goalSet.has(goal.id) : goal.status === 'active'))
          .map((goal) => ({ id: goal.id, statement: goal.statement }));

        const componentSet = new Set(
          options.component.map((component) => component.trim()).filter(Boolean)
        );
        const selectedComponents = payload.components
          .filter((component) => (componentSet.size > 0 ? componentSet.has(component.id) : true))
          .map((component) => ({
            id: component.id,
            status: component.status,
            dependencies: component.relationships.dependencies
          }));

        const graph = buildCognitionGraph({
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
        });
        const graphMetrics = computeGraphMetrics(graph);

        const plan = planTask({
          task: options.task,
          ...(family ? { family } : {}),
          goals: selectedGoals,
          invariants: payload.invariants.map((invariant) => ({
            id: invariant.id,
            category: invariant.category,
            severity: invariant.violation.severity,
            statement: invariant.statement.informal
          })),
          components: selectedComponents,
          graphMetrics: {
            orphan_context_ids: graphMetrics.orphan_context_ids,
            hotspots: graphMetrics.hotspots.map((hotspot) => ({
              id: hotspot.id,
              total_degree: hotspot.total_degree
            }))
          }
        });

        const requestedFormat = parseFormat(options.format);
        const outputAsJson = options.json || requestedFormat === 'json';
        const content = outputAsJson
          ? `${JSON.stringify(plan, null, 2)}\n`
          : renderTaskPlanMarkdown(plan);

        if (options.out) {
          const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, content, 'utf8');
        }

        if (outputAsJson) {
          process.stdout.write(content);
        } else {
          process.stdout.write(content);
        }
      }
    );

  return cmd;
}
