/**
 * `cad comp|component` — Component Registry commands.
 *
 * Components are stored in a machine-parsed registry:
 * - `agent-cognition-research/registries/component_registry.md`
 * - three YAML sections (Active/Proposed/Deprecated) anchored by headings
 *
 * Responsibilities:
 * - list/get/search/add/update components via YAML draft files
 * - validate dependency/dependent consistency and stability constraints
 *
 * References:
 * - Component schema: `src/component-registry/componentSchema.ts`
 * - Registry pitfalls: `docs/EDGE_CASES.md`
 */
import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { ComponentDraftSchema } from '../component-registry/componentSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import {
  auditComponentCoverage,
  buildComponentDependencyGraph,
  renderComponentDependencyMermaid
} from '../component-registry/componentIntelligence.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { readYamlDocumentFile, stringifyYaml } from '../shared/yamlFile.js';
import {
  resolveProjectLayout,
  resolvePathFromProjectRoot
} from '../runtime/projectLayout.js';

export function createComponentCommands(): Command {
  const cmd = new Command('comp').alias('component').description('Manage component registry');

  cmd
    .command('list')
    .description('List components')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { file?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      const components = await store.list();
      if (options.json) {
        process.stdout.write(`${JSON.stringify(components, null, 2)}\n`);
        return;
      }
      for (const c of components) {
        process.stdout.write(`${c.id}\t${c.status}\t${c.stability}\t${c.type}\t${c.name}\n`);
      }
    });

  cmd
    .command('get')
    .description('Get a component by id')
    .argument('<id>', 'Component id (e.g., COMP-003)')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { file?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      const component = await store.get(id);
      if (!component) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(component, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${stringifyYaml(component)}\n`);
    });

  cmd
    .command('search')
    .description('Search components (simple full-text)')
    .argument('<query>', 'Search query')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (query: string, options: { file?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      const results = await store.search(query);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
        return;
      }
      for (const c of results) {
        process.stdout.write(`${c.id}\t${c.status}\t${c.stability}\t${c.type}\t${c.name}\n`);
      }
    });

  cmd
    .command('validate')
    .description('Validate component registry schema + dependency consistency')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .action(async (options: { file?: string }) => {
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      const { ok, errors } = await store.validate();
      if (ok) {
        process.stdout.write('OK\n');
        return;
      }
      process.stderr.write(`Validation failed (${errors.length} issues)\n`);
      for (const err of errors) process.stderr.write(`- ${err}\n`);
      process.exitCode = 1;
    });

  cmd
    .command('audit')
    .description('Audit component registry coverage against repo modules (INV-003)')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .option('--repo-root <path>', 'Repository root to scan (default: .)', '.')
    .option('--json', 'Output as JSON')
    .action(async (options: { file?: string; repoRoot?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      const components = await store.list();
      const repoRoot = resolvePathFromProjectRoot(layout.projectRoot, options.repoRoot ?? '.');
      const report = await auditComponentCoverage(
        components,
        repoRoot ? { repoRoot } : undefined
      );

      if (options.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        if (!report.ok) process.exitCode = 1;
        return;
      }

      process.stdout.write(`Detected modules: ${report.detected_modules.length}\n`);
      process.stdout.write(`Registered locations: ${report.registered_locations.length}\n`);
      if (report.unregistered_modules.length > 0) {
        process.stdout.write(`Unregistered modules (${report.unregistered_modules.length}):\n`);
        for (const p of report.unregistered_modules) process.stdout.write(`- ${p}\n`);
      } else {
        process.stdout.write('Unregistered modules: 0\n');
      }

      if (report.missing_locations.length > 0) {
        process.stdout.write(`Missing registry locations (${report.missing_locations.length}):\n`);
        for (const p of report.missing_locations) process.stdout.write(`- ${p}\n`);
      } else {
        process.stdout.write('Missing registry locations: 0\n');
      }

      if (report.duplicate_locations.length > 0) {
        process.stdout.write(
          `Duplicate registry locations (${report.duplicate_locations.length}):\n`
        );
        for (const p of report.duplicate_locations) process.stdout.write(`- ${p}\n`);
      } else {
        process.stdout.write('Duplicate registry locations: 0\n');
      }

      if (!report.ok) process.exitCode = 1;
    });

  cmd
    .command('graph')
    .description('Render component dependency graph')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .option('--format <format>', 'Output format: mermaid|json', 'mermaid')
    .option('--out <file>', 'Write output to file instead of stdout')
    .action(async (options: { file?: string; format?: string; out?: string }) => {
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      const components = await store.list();
      const graph = buildComponentDependencyGraph(components);

      let content: string;
      if (options.format === 'mermaid') {
        content = renderComponentDependencyMermaid(graph);
      } else if (options.format === 'json') {
        content = `${JSON.stringify(graph, null, 2)}\n`;
      } else {
        process.stderr.write('Unsupported format. Use mermaid or json.\n');
        process.exitCode = 1;
        return;
      }

      if (options.out) {
        const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
        await atomicWriteFile(outPath, content, { encoding: 'utf8' });
        process.stdout.write(`Wrote graph to ${path.relative(layout.projectRoot, outPath)}\n`);
        return;
      }

      process.stdout.write(content);
    });

  cmd
    .command('add')
    .description('Add a component from a YAML file')
    .requiredOption('--from <file>', 'Path to YAML file containing the component entry')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .option('--id <id>', 'Override id (otherwise auto-assign next COMP-XXX)')
    .action(async (options: { from: string; file?: string; id?: string }) => {
      const raw = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = ComponentDraftSchema.safeParse(raw);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      const addOptions: { idOverride?: string } = {};
      if (options.id) addOptions.idOverride = options.id;
      const component = await store.add(parsed.data, addOptions);
      process.stdout.write(`Added ${component.id}\n`);
    });

  cmd
    .command('update')
    .description('Replace an existing component from a YAML file')
    .argument('<id>', 'Component id (e.g., COMP-003)')
    .requiredOption('--from <file>', 'Path to YAML file containing the updated component entry')
    .option(
      '--file <path>',
      'Component registry path (default: agent-cognition-research/registries/component_registry.md)'
    )
    .action(async (id: string, options: { from: string; file?: string }) => {
      const raw = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = ComponentDraftSchema.safeParse(raw);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'component_registry.md');
      const store = new ComponentStore({ registryPath });
      await store.update(id, parsed.data);
      process.stdout.write(`Updated ${id}\n`);
    });

  return cmd;
}
