import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { contextUnitToEmbeddingText } from '../../context-engine/embeddings/contextText.js';
import { warmEmbeddingCache } from '../../context-engine/embeddings/cache.js';
import { l2NormalizeToFloat32 } from '../../context-engine/embeddings/math.js';
import {
  resolveEmbeddingProvider,
  type EmbeddingProviderId
} from '../../context-engine/embeddings/providers/registry.js';
import { resolveCachePolicy } from '../../runtime/cachePolicy.js';
import { resolveProjectLayout } from '../../runtime/projectLayout.js';
import { writeJson } from '../cloudV2Common.js';
import { loadContextRuntimeWithLayout, resolveStoreRoot } from './common.js';

function toPosixPath(p: string): string {
  return p.replaceAll('\\', '/');
}

export function registerContextEmbedCommands(cmd: Command): void {
  const embed = cmd.command('embed').description('Optional embedding cache workflows');

  embed
    .command('warm')
    .description('Warm embedding cache for context units (opt-in)')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--provider <id>', 'Embedding provider: openai|ollama|mock', 'openai')
    .option('--model <name>', 'Embedding model name (provider-specific)')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { root?: string; provider?: string; model?: string; cachePolicy?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const cachePolicy = resolveCachePolicy(options.cachePolicy);

      const providerRaw = (options.provider ?? 'openai').trim().toLowerCase();
      if (!['openai', 'ollama', 'mock'].includes(providerRaw)) {
        throw new Error('Invalid --provider, expected openai|ollama|mock');
      }
      const provider = resolveEmbeddingProvider({
        provider: providerRaw as EmbeddingProviderId,
        ...(options.model ? { model: options.model.trim() } : {})
      });

      const runtime = await loadContextRuntimeWithLayout(layout, storeRoot, { cachePolicy });
      const fingerprint = runtime.cacheKey;
      const units = runtime.units.slice().sort((a, b) => a.id.localeCompare(b.id));

      const texts = units.map((unit) => contextUnitToEmbeddingText(unit));
      const vectorsRaw = await provider.embed(texts);
      if (vectorsRaw.length !== units.length) {
        throw new Error(`Embedding provider returned ${vectorsRaw.length} vectors for ${units.length} units`);
      }

      const vectors = new Map<string, Float32Array>();
      for (let i = 0; i < units.length; i += 1) {
        const unit = units[i];
        const vec = vectorsRaw[i];
        if (!unit || !vec) continue;
        vectors.set(unit.id, l2NormalizeToFloat32(vec));
      }

      const warmed = await warmEmbeddingCache({
        fingerprint,
        provider: provider.id,
        model: provider.model,
        vectors,
        projectRoot: layout.projectRoot,
        cachePolicy
      });

      const sizeBytes = await fs
        .stat(warmed.cachePath)
        .then((s) => s.size)
        .catch(() => 0);

      const payload = {
        ok: true,
        fingerprint,
        provider: warmed.provider,
        model: warmed.model,
        dims: warmed.dims,
        units_count: warmed.units_count,
        cache_path: toPosixPath(path.relative(layout.projectRoot, warmed.cachePath)),
        size_bytes: sizeBytes
      };

      if (options.json) {
        writeJson(payload);
        return;
      }

      process.stdout.write(
        `Wrote embedding cache: ${payload.cache_path}\nprovider: ${payload.provider}\nmodel: ${payload.model}\ndims: ${payload.dims}\nunits: ${payload.units_count}\nsize_bytes: ${payload.size_bytes}\n`
      );
    });
}

