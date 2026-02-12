import type { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../../context-engine/contextStore.js';
import { ContextUnitDraftSchema } from '../../context-engine/contextUnitSchema.js';
import type { ParsedContextUnit } from '../../context-engine/io.js';
import { formatContextUnitAsYaml } from '../../context-engine/serialize.js';
import { loadContextIndexCache, getContextIndexCacheStatus } from '../../runtime/contextIndexCache.js';
import { resolveProjectLayout } from '../../runtime/projectLayout.js';
import { readYamlDocumentFile } from '../../shared/yamlFile.js';
import { parseContextLoadMode, type ContextLoadMode } from '../loadMode.js';
import {
  computeContextCacheFingerprintKey,
  loadContextRuntimeWithLayout,
  resolveStoreRoot,
  toParsedUnitFromCompiledIndex,
  writeIndex
} from './common.js';

export function registerContextUnitCommands(cmd: Command): void {
  cmd
    .command('list')
    .description('List all context units')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--load-mode <mode>', 'Context load mode: full|index|auto', 'auto')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option('--json', 'Output as JSON')
    .action(
      async (options: { root?: string; loadMode: string; cache?: boolean; json?: boolean }) => {
        const requestedLoadMode = parseContextLoadMode(options.loadMode);
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const cacheEnabled = options.cache !== false;
        const includeDeprecated = true;

        let effectiveLoadMode: Exclude<ContextLoadMode, 'auto'>;
        let contextIndexCacheHit: boolean | null = null;
        let storeSnapshotCacheHit: boolean | null = null;
        let units: ParsedContextUnit[];
        let cacheKey: string | undefined;

        if (requestedLoadMode === 'index') {
          if (!cacheEnabled) {
            throw new Error(
              'Index load mode requires cache usage. Remove --no-cache or use --load-mode full.'
            );
          }
          effectiveLoadMode = 'index';
        } else if (requestedLoadMode === 'full') {
          effectiveLoadMode = 'full';
        } else if (!cacheEnabled) {
          effectiveLoadMode = 'full';
        } else {
          const fingerprinted = await computeContextCacheFingerprintKey(layout, storeRoot);
          cacheKey = fingerprinted.key;
          const status = await getContextIndexCacheStatus({
            key: fingerprinted.key,
            includeDeprecated,
            projectRoot: layout.projectRoot
          });
          if (status.exists) {
            effectiveLoadMode = 'index';
          } else {
            effectiveLoadMode = 'full';
          }
        }

        if (effectiveLoadMode === 'index') {
          const fingerprinted = await computeContextCacheFingerprintKey(layout, storeRoot);
          cacheKey = fingerprinted.key;
          const loaded = await loadContextIndexCache({
            key: fingerprinted.key,
            includeDeprecated,
            projectRoot: layout.projectRoot
          });
          if (!loaded.cacheHit) {
            throw new Error(
              `Context index cache miss for key ${fingerprinted.key}. Rebuild with "cad ctx cache warm --index --include-deprecated".`
            );
          }
          contextIndexCacheHit = true;
          units = loaded.units.map((entry) => toParsedUnitFromCompiledIndex(entry));
        } else {
          const runtime = await loadContextRuntimeWithLayout(layout, storeRoot);
          cacheKey = runtime.cacheKey;
          storeSnapshotCacheHit = runtime.storeSnapshotCacheHit ?? null;
          units = runtime.units;
        }
        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                load_mode: effectiveLoadMode,
                ...(cacheKey
                  ? {
                      cache: {
                        key: cacheKey,
                        enabled: cacheEnabled,
                        store_snapshot_cache_hit: storeSnapshotCacheHit,
                        context_index_cache_hit: contextIndexCacheHit,
                        retrieval_corpus_cache_hit: null,
                        semsearch_embedding_cache_hit: null
                      }
                    }
                  : {}),
                units
              },
              null,
              2
            )}\n`
          );
          return;
        }
        for (const unit of units) {
          process.stdout.write(
            `${unit.id}\t${unit.type}\t${unit.scope.level}\t${unit.validity.state}\t${unit.__meta.file}\n`
          );
        }
      }
    );

  cmd
    .command('get')
    .description('Get a context unit by id')
    .argument('<id>', 'Context unit id (e.g., CTX-001)')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { root?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const store = new ContextStore({ rootDir: resolveStoreRoot(layout, options.root) });
      const unit = await store.get(id);
      if (!unit) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(unit, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${formatContextUnitAsYaml(unit)}\n`);
    });

  cmd
    .command('validate')
    .description('Validate all context units against the schema')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .action(async (options: { root?: string }) => {
      const layout = await resolveProjectLayout();
      const store = new ContextStore({ rootDir: resolveStoreRoot(layout, options.root) });
      const { ok, errors } = await store.validate();
      if (ok) {
        process.stdout.write('OK\n');
        return;
      }
      process.stderr.write(`Validation failed (${errors.length} issues)\n`);
      for (const err of errors) {
        process.stderr.write(`- ${err}\n`);
      }
      process.exitCode = 1;
    });

  cmd
    .command('add')
    .description('Add a new context unit from a YAML file')
    .requiredOption('--from <file>', 'Path to YAML file containing the context unit')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--id <id>', 'Override id (otherwise auto-assign next CTX-XXX)')
    .option('--out <file>', 'Write to a specific output file (default: Context/units/<id>.md)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(
      async (options: {
        from: string;
        root?: string;
        id?: string;
        out?: string;
        index?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const unit = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
        const parsed = ContextUnitDraftSchema.safeParse(unit);
        if (!parsed.success) {
          process.stderr.write(`${parsed.error}\n`);
          process.exitCode = 1;
          return;
        }
        const addOptions: { idOverride?: string; outFile?: string } = {};
        if (options.id) addOptions.idOverride = options.id;
        if (options.out) addOptions.outFile = path.resolve(process.cwd(), options.out);

        const stored = await new ContextStore({ rootDir: storeRoot }).add(parsed.data, addOptions);
        process.stdout.write(`Added ${stored.id}\n`);
        if (options.index !== false) {
          await writeIndex(storeRoot);
        }
      }
    );

  cmd
    .command('update')
    .description('Replace an existing context unit from a YAML file')
    .argument('<id>', 'Context unit id (e.g., CTX-007)')
    .requiredOption('--from <file>', 'Path to YAML file containing the updated context unit')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(async (id: string, options: { from: string; root?: string; index?: boolean }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const unit = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = ContextUnitDraftSchema.safeParse(unit);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      await new ContextStore({ rootDir: storeRoot }).update(id, parsed.data);
      process.stdout.write(`Updated ${id}\n`);
      if (options.index !== false) {
        await writeIndex(storeRoot);
      }
    });

  cmd
    .command('deprecate')
    .description('Mark a context unit as deprecated')
    .argument('<id>', 'Context unit id (e.g., CTX-007)')
    .requiredOption('--reviewed <date>', 'YYYY-MM-DD (validity.reviewed)')
    .requiredOption('--last-reviewed <date>', 'YYYY-MM-DD (last_reviewed)')
    .option('--reason <text>', 'Append deprecation reason to rationale')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(
      async (
        id: string,
        options: {
          reviewed: string;
          lastReviewed: string;
          reason?: string;
          root?: string;
          index?: boolean;
        }
      ) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const deprecateOptions: { reviewed: string; lastReviewed: string; reason?: string } = {
          reviewed: options.reviewed,
          lastReviewed: options.lastReviewed
        };
        if (options.reason) deprecateOptions.reason = options.reason;

        await new ContextStore({ rootDir: storeRoot }).deprecate(id, deprecateOptions);
        process.stdout.write(`Deprecated ${id}\n`);
        if (options.index !== false) {
          await writeIndex(storeRoot);
        }
      }
    );
}
