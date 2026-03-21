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
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { writeProjectManifestIfMissing } from '../runtime/projectManifest.js';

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

async function writeIndexes(layout: {
  contextRoot: string;
  iterationsRoot: string;
}): Promise<void> {
  const contextStore = new ContextStore({ rootDir: layout.contextRoot });
  const contextUnits = await contextStore.list();
  const contextIndex = renderContextIndexMarkdown(contextUnits, { rootDir: layout.contextRoot });
  await contextStore.writeFile(path.join(layout.contextRoot, 'index.md'), contextIndex);

  const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });
  await iterationStore.writeIndex();
}

function toManifestStorePath(projectRoot: string, storeRoot: string): string {
  const relative = path.relative(projectRoot, storeRoot) || '.';
  return relative.replaceAll('\\', '/');
}

export async function initializeScaffolding(
  layout: {
    projectRoot: string;
    contextRoot: string;
    iterationsRoot: string;
    registriesRoot: string;
  },
  options?: { noIndex?: boolean }
) {
  const date = today();

  const projectRoot = layout.projectRoot;
  const contextRoot = layout.contextRoot;
  const iterationsRoot = layout.iterationsRoot;
  const registriesRoot = layout.registriesRoot;

  await writeProjectManifestIfMissing({
    projectRoot,
    manifest: {
      schema_version: 1,
      stores: {
        context: toManifestStorePath(projectRoot, contextRoot),
        iterations: toManifestStorePath(projectRoot, iterationsRoot),
        registries: toManifestStorePath(projectRoot, registriesRoot)
      }
    }
  });

  const cadDir = path.join(projectRoot, '.cad');
  const directories = [
    cadDir,
    contextRoot,
    path.join(contextRoot, 'units'),
    iterationsRoot,
    path.join(iterationsRoot, 'units'),
    path.dirname(registriesRoot),
    registriesRoot
  ];
  await Promise.all(directories.map((dir) => fs.mkdir(dir, { recursive: true })));

  const files: FileSeed[] = [
    {
      path: path.join(cadDir, 'config.yaml'),
      content: [
        '# ContextOS project configuration',
        '# Env vars (CAD_*) override these values. See docs/CLI_REFERENCE.md for details.',
        '',
        'llm:',
        '  provider: gemini',
        '  model: gemini-2.5-flash',
        '',
        '# daemon:',
        '#   port: 7483',
        '#   host: 127.0.0.1',
        '',
        '# budgets:',
        '#   maxTokens: 16000',
        '#   maxUnits: 50',
        ''
      ].join('\n')
    },
    {
      path: path.join(cadDir, 'secrets.example.json'),
      content:
        JSON.stringify(
          {
            _comment:
              'Copy this file to secrets.json and fill in your API keys. Never commit secrets.json.',
            OPENAI_API_KEY: '',
            ANTHROPIC_API_KEY: '',
            GEMINI_API_KEY: ''
          },
          null,
          2
        ) + '\n'
    },
    { path: path.join(contextRoot, 'seed_context.md'), content: renderSeedContext(date) },
    { path: path.join(contextRoot, 'README.md'), content: renderContextReadme() },
    { path: path.join(iterationsRoot, 'README.md'), content: renderIterationsReadme() },
    {
      path: path.join(registriesRoot, 'goals_registry.md'),
      content: renderGoalsRegistry(date)
    },
    {
      path: path.join(registriesRoot, 'decision_history.md'),
      content: renderDecisionHistoryRegistry()
    },
    {
      path: path.join(registriesRoot, 'invariants_registry.md'),
      content: renderInvariantsRegistry()
    },
    {
      path: path.join(registriesRoot, 'component_registry.md'),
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
    await writeIndexes({ contextRoot, iterationsRoot });
    indexesGenerated = true;
  }

  return { created, skipped, indexesGenerated };
}

export function createInitCommands(): Command {
  const cmd = new Command('init').description('Bootstrap ContextOS scaffolding for a repository');

  cmd
    .option('--no-index', 'Do not generate Context/index.md and Iterations/index.md')
    .action(async (options: { index?: boolean }) => {
      const layout = await resolveProjectLayout();
      await writeProjectManifestIfMissing({ projectRoot: layout.projectRoot });

      const result = await initializeScaffolding(layout, {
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
