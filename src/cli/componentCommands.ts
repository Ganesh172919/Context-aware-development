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
import { readYamlDocumentFile, stringifyYaml } from '../shared/yamlFile.js';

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
      const store = new ComponentStore(options.file ? { registryPath: options.file } : undefined);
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
      const store = new ComponentStore(options.file ? { registryPath: options.file } : undefined);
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
      const store = new ComponentStore(options.file ? { registryPath: options.file } : undefined);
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
      const store = new ComponentStore(options.file ? { registryPath: options.file } : undefined);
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
      const store = new ComponentStore(options.file ? { registryPath: options.file } : undefined);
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
      const store = new ComponentStore(options.file ? { registryPath: options.file } : undefined);
      await store.update(id, parsed.data);
      process.stdout.write(`Updated ${id}\n`);
    });

  return cmd;
}
