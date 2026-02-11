/**
 * `cad init` command (bootstrap scaffolding).
 *
 * This command seeds a repository with a minimal, schema-valid ContextOS setup:
 * - `Context/` store skeleton + a seed context unit,
 * - `Iterations/` store skeleton,
 * - registry files under `agent-cognition-research/registries/`,
 * - optional generated indexes (`Context/index.md`, `Iterations/index.md`).
 *
 * Safety / intent:
 * - Never overwrites existing files: it only writes missing paths.
 * - Index generation is deterministic and can be skipped via `--no-index`.
 *
 * Learning path:
 * - Run `cad init`, then `cad check`, then open the generated/seeded files and
 *   compare them with the schemas and docs referenced by `cad check`.
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../context-engine/contextStore.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';

type FileSeed = { path: string; content: string };

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function renderGoalsRegistry(date: string): string {
  return `# Goals Registry

## Current Goals

<!-- CAD:BEGIN goals-current -->
\`\`\`yaml
- id: GOAL-001
  statement: Establish a minimal ContextOS baseline for this repository.
  level: primary
  parent_goal: null
  status: active
  priority: 10
  success_criteria:
    - cad check passes on a clean checkout.
  failure_modes:
    - Registry files drift out of sync with generated indexes.
  non_goals: []
  related_context:
    - CTX-001
  metadata:
    created: ${date}
    updated: ${date}
    owner: project
    tags: [bootstrap, contextos]
\`\`\`
<!-- CAD:END goals-current -->
`;
}

function renderDecisionHistoryRegistry(): string {
  return `# Decision History

## Current Decision History

<!-- CAD:BEGIN decisions-current -->
\`\`\`yaml
[]
\`\`\`
<!-- CAD:END decisions-current -->
`;
}

function renderInvariantsRegistry(): string {
  return `# Invariants Registry

## Current Invariants

<!-- CAD:BEGIN invariants-current -->
\`\`\`yaml
[]
\`\`\`
<!-- CAD:END invariants-current -->
`;
}

function renderComponentRegistry(date: string): string {
  return `# Component Registry

### Active Components

<!-- CAD:BEGIN components-active -->
\`\`\`yaml
- id: COMP-001
  name: ContextOS Bootstrap Baseline
  type: infrastructure/core
  status: active
  stability: alpha
  location:
    path: /Context/
    module: contextos
  purpose:
    description: Maintain a valid local-first baseline for ContextOS stores and checks.
    intent: Ensure cad init produces a deterministic repository state that passes cad check.
  interfaces:
    provides:
      - baseline scaffolding
      - deterministic local validation
    requires: []
  relationships:
    dependencies: []
    dependents: []
    related: []
  history:
    created: ${date}
    created_by: DEC-000
    last_modified: ${date}
    modification_count: 1
  metadata:
    tags: [bootstrap, contextos, scaffolding]
    owner: project
    notes: Seeded by cad init.
\`\`\`
<!-- CAD:END components-active -->

### Proposed Components

<!-- CAD:BEGIN components-proposed -->
\`\`\`yaml
[]
\`\`\`
<!-- CAD:END components-proposed -->

### Deprecated Components

<!-- CAD:BEGIN components-deprecated -->
\`\`\`yaml
[]
\`\`\`
<!-- CAD:END components-deprecated -->
`;
}

function renderSeedContext(date: string): string {
  return `---
id: CTX-001
type: purpose
scope:
  level: system
  components: [COMP-001]
  applies_to: [bootstrap, governance]
  temporal: always
statement: Maintain a local-first, deterministic ContextOS baseline.
rationale: A minimal validated baseline enables reliable context workflows and repository checks.
source:
  origin: repository
  references:
    - README.md
evidence:
  kind: paraphrase
  details: Initial context unit scaffold created by cad init.
validity:
  state: confirmed
  reviewed: ${date}
  review_interval_days: 30
confidence: high
tags: [bootstrap, context]
related: []
last_reviewed: ${date}
`;
}

function renderContextReadme(): string {
  return `# Context Store

Context units live under \`Context/units/\`.

- Add or update units with \`cad ctx add\` / \`cad ctx update\`.
- Regenerate the index with \`cad ctx index\`.
- Validate all units with \`cad ctx validate\`.
`;
}

function renderIterationsReadme(): string {
  return `# Iterations Store

Iteration records live under \`Iterations/units/\`.

- Start and end iterations with \`cad iter start\` / \`cad iter end\`.
- Regenerate the index with \`cad iter index\`.
- Validate records with \`cad iter validate\`.
`;
}

async function writeIfMissing(filePath: string, content: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return false;
  } catch {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content, 'utf8');
    return true;
  }
}

async function writeIndexes(projectRoot: string): Promise<void> {
  const contextRoot = path.join(projectRoot, 'Context');
  const contextStore = new ContextStore({ rootDir: contextRoot });
  const contextUnits = await contextStore.list();
  const contextIndex = renderContextIndexMarkdown(contextUnits, { rootDir: contextRoot });
  await contextStore.writeFile(path.join(contextRoot, 'index.md'), contextIndex);

  const iterationStore = new IterationStore({ rootDir: path.join(projectRoot, 'Iterations') });
  await iterationStore.writeIndex();
}

async function initializeScaffolding(projectRoot: string, options?: { noIndex?: boolean }) {
  const date = today();

  const directories = [
    path.join(projectRoot, 'Context'),
    path.join(projectRoot, 'Context', 'units'),
    path.join(projectRoot, 'Iterations'),
    path.join(projectRoot, 'Iterations', 'units'),
    path.join(projectRoot, 'agent-cognition-research'),
    path.join(projectRoot, 'agent-cognition-research', 'registries')
  ];
  await Promise.all(directories.map((dir) => fs.mkdir(dir, { recursive: true })));

  const files: FileSeed[] = [
    { path: path.join(projectRoot, 'Context', 'seed_context.md'), content: renderSeedContext(date) },
    { path: path.join(projectRoot, 'Context', 'README.md'), content: renderContextReadme() },
    { path: path.join(projectRoot, 'Iterations', 'README.md'), content: renderIterationsReadme() },
    {
      path: path.join(projectRoot, 'agent-cognition-research', 'registries', 'goals_registry.md'),
      content: renderGoalsRegistry(date)
    },
    {
      path: path.join(
        projectRoot,
        'agent-cognition-research',
        'registries',
        'decision_history.md'
      ),
      content: renderDecisionHistoryRegistry()
    },
    {
      path: path.join(
        projectRoot,
        'agent-cognition-research',
        'registries',
        'invariants_registry.md'
      ),
      content: renderInvariantsRegistry()
    },
    {
      path: path.join(
        projectRoot,
        'agent-cognition-research',
        'registries',
        'component_registry.md'
      ),
      content: renderComponentRegistry(date)
    }
  ];

  const created: string[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const wasCreated = await writeIfMissing(file.path, file.content);
    const rel = path.relative(projectRoot, file.path);
    if (wasCreated) created.push(rel);
    else skipped.push(rel);
  }

  let indexesGenerated = false;
  if (!options?.noIndex) {
    await writeIndexes(projectRoot);
    indexesGenerated = true;
  }

  return { created, skipped, indexesGenerated };
}

export function createInitCommands(): Command {
  const cmd = new Command('init').description('Bootstrap ContextOS scaffolding for a repository');

  cmd
    .option('--no-index', 'Do not generate Context/index.md and Iterations/index.md')
    .action(async (options: { index?: boolean }) => {
      const projectRoot = process.cwd();
      const result = await initializeScaffolding(projectRoot, {
        noIndex: options.index === false
      });

      process.stdout.write('Initialized ContextOS scaffold.\n');
      process.stdout.write(`Created files: ${result.created.length}\n`);
      for (const file of result.created) {
        process.stdout.write(`- ${file}\n`);
      }
      if (result.skipped.length > 0) {
        process.stdout.write(`Skipped existing files: ${result.skipped.length}\n`);
      }
      process.stdout.write(
        result.indexesGenerated
          ? 'Generated Context/index.md and Iterations/index.md.\n'
          : 'Skipped index generation (--no-index).\n'
      );
    });

  return cmd;
}
