import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { buildCognitionState } from '../cognition/kernel.js';
import {
  planTask,
  renderTaskPlanMarkdown,
  type PlannerTaskFamily
} from '../planning/htnPlanner.js';
import { loadGraphCache, warmGraphCache } from '../runtime/graphCache.js';
import { resolveCachePolicy } from '../runtime/cachePolicy.js';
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
  throw new Error(
    `Invalid --family ${raw}; expected setup|refactor|debugging|release|extension|general`
  );
}

function parseFormat(raw: string): 'markdown' | 'json' {
  const value = raw.trim().toLowerCase();
  if (value === 'markdown' || value === 'json') return value;
  throw new Error(`Invalid --format ${raw}; expected markdown|json`);
}

export function createPlanCommands(): Command {
  const cmd = new Command('plan').description('[experimental] Deterministic task planning tools');

  cmd
    .command('task')
    .description('Generate a deterministic HTN task plan')
    .requiredOption('--task <text>', 'Task description')
    .option(
      '--family <name>',
      'Task family override: setup|refactor|debugging|release|extension|general'
    )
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
        const snapshotResult = await loadStoreSnapshot({
          projectRoot: layout.projectRoot,
          ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
        });
        const snapshot = snapshotResult.snapshot;
        const payload = snapshot.payload;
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

        let graphMetrics: ReturnType<typeof buildCognitionState>['metrics'];
        const graphCache = await loadGraphCache({
          key: snapshot.fingerprint_key,
          projectRoot: layout.projectRoot
        });
        if (graphCache.cacheHit) {
          graphMetrics = graphCache.metrics;
        } else {
          const state = buildCognitionState({
            snapshot: {
              fingerprint_key: snapshot.fingerprint_key,
              payload
            },
            options: { includeRuntimeInGraph: false }
          });
          graphMetrics = state.metrics;
          if (resolveCachePolicy() === 'read-write') {
            await warmGraphCache({
              key: snapshot.fingerprint_key,
              graph: state.graph,
              metrics: state.metrics,
              projectRoot: layout.projectRoot
            }).catch(() => undefined);
          }
        }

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
