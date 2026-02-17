/**
 * `cad support` command surface for local support artifacts.
 */
import { Command } from 'commander';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { buildAdoptionSnapshot } from '../analytics/adoptionSnapshot.js';
import { buildProductMetricsSnapshot } from '../analytics/productMetricsSnapshot.js';
import { listContextSuggestions } from '../context-engine/contextSuggestion.js';
import { loadStoreSnapshot } from '../runtime/storeCache.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import { listTaskSessions, readProductivityEvents } from '../runtime/taskSession.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';

type ArtifactEntry = {
  path: string;
  size_bytes: number;
  sha256: string;
};

type SupportBundleManifest = {
  schema: 'cad.support_bundle';
  schema_version: 1;
  bundle_id: string;
  generated_at: string;
  source: {
    project_root: string;
    fingerprint_key: string;
  };
  artifacts: ArtifactEntry[];
};

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex8(text: string): string {
  return fnv1a32(text).toString(16).toUpperCase().padStart(8, '0');
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function toPosixPath(value: string): string {
  return value.replaceAll('\\', '/');
}

async function readFileDigest(filePath: string): Promise<{
  exists: boolean;
  size_bytes: number;
  line_count: number;
  sha256: string | null;
}> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return {
      exists: true,
      size_bytes: Buffer.byteLength(raw, 'utf8'),
      line_count: raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0).length,
      sha256: hashSha256(raw)
    };
  } catch {
    return {
      exists: false,
      size_bytes: 0,
      line_count: 0,
      sha256: null
    };
  }
}

async function readDirectoryDigest(dirPath: string): Promise<{
  exists: boolean;
  file_count: number;
  total_bytes: number;
  fingerprint_sha256: string | null;
}> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(dirPath, entry.name))
      .sort((a, b) => a.localeCompare(b));
    let totalBytes = 0;
    const digestSeed: Array<{ file: string; size: number; sha256: string }> = [];
    for (const filePath of files) {
      const raw = await fs.readFile(filePath, 'utf8');
      const size = Buffer.byteLength(raw, 'utf8');
      totalBytes += size;
      digestSeed.push({
        file: path.basename(filePath),
        size,
        sha256: hashSha256(raw)
      });
    }
    return {
      exists: true,
      file_count: files.length,
      total_bytes: totalBytes,
      fingerprint_sha256: hashSha256(JSON.stringify(digestSeed))
    };
  } catch {
    return {
      exists: false,
      file_count: 0,
      total_bytes: 0,
      fingerprint_sha256: null
    };
  }
}

async function artifactEntry(projectRoot: string, filePath: string): Promise<ArtifactEntry> {
  const raw = await fs.readFile(filePath, 'utf8');
  return {
    path: toPosixPath(path.relative(projectRoot, filePath)),
    size_bytes: Buffer.byteLength(raw, 'utf8'),
    sha256: hashSha256(raw)
  };
}

export function createSupportCommands(): Command {
  const cmd = new Command('support').description('Support artifact export (local-only)');

  cmd
    .command('bundle')
    .description('Write anonymized support artifacts (snapshot + logs digest + config)')
    .option('--out <dir>', 'Output directory (default: .cad/support/latest)', '.cad/support/latest')
    .option('--today <date>', 'Override review date (YYYY-MM-DD) for product metrics')
    .option('--sessions-dir <path>', 'Task session directory (default: .cad/task-sessions)')
    .option(
      '--analytics-file <path>',
      'Productivity events JSONL file (default: .cad/analytics/events.jsonl)'
    )
    .option(
      '--feedback-file <path>',
      'Retrieval feedback JSONL file (default: .cad/feedback/events.jsonl)'
    )
    .option('--suggestions-dir <path>', 'Context suggestion directory (default: .cad/suggestions)')
    .option(
      '--include-deprecated-context',
      'Include deprecated context units in product metric quality calculations'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        out: string;
        today?: string;
        sessionsDir?: string;
        analyticsFile?: string;
        feedbackFile?: string;
        suggestionsDir?: string;
        includeDeprecatedContext?: boolean;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const projectRoot = layout.projectRoot;
        const outputDir = path.resolve(projectRoot, options.out);
        await fs.mkdir(outputDir, { recursive: true });

        const storeSnapshot = await loadStoreSnapshot({
          projectRoot,
          ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
        });
        const payload = storeSnapshot.snapshot.payload;

        const [feedbackEvents, taskSessions, productivityEvents, suggestions] = await Promise.all([
          readRetrievalFeedbackEvents({
            projectRoot,
            ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
          }).catch(() => []),
          listTaskSessions({
            projectRoot,
            ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
          }).catch(() => []),
          readProductivityEvents({
            projectRoot,
            ...(options.analyticsFile ? { filePath: options.analyticsFile } : {})
          }).catch(() => []),
          listContextSuggestions({
            projectRoot,
            ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
          }).catch(() => [])
        ]);

        const today = options.today ?? new Date().toISOString().slice(0, 10);
        const adoptionSnapshot = buildAdoptionSnapshot({
          projectRoot,
          iterations: payload.iterations,
          sessions: taskSessions,
          feedbackEvents,
          productivityEvents,
          paths: {
            iterationsRoot: layout.iterationsRoot,
            feedbackFile: path.resolve(
              projectRoot,
              options.feedbackFile ?? '.cad/feedback/events.jsonl'
            ),
            sessionsDir: path.resolve(projectRoot, options.sessionsDir ?? '.cad/task-sessions'),
            analyticsFile: path.resolve(
              projectRoot,
              options.analyticsFile ?? '.cad/analytics/events.jsonl'
            )
          }
        });
        const productMetricsSnapshot = buildProductMetricsSnapshot({
          projectRoot,
          today,
          storePaths: {
            contextRoot: layout.contextRoot,
            iterationsRoot: layout.iterationsRoot,
            registriesRoot: layout.registriesRoot,
            hasProjectManifest: Boolean(layout.manifest),
            fingerprintKey: storeSnapshot.snapshot.fingerprint_key
          },
          contextUnits: payload.context_units,
          feedbackEvents,
          taskSessions,
          productivityEvents,
          suggestions,
          includeDeprecatedContext: options.includeDeprecatedContext ?? false
        });

        const analyticsPath = path.resolve(
          projectRoot,
          options.analyticsFile ?? '.cad/analytics/events.jsonl'
        );
        const feedbackPath = path.resolve(
          projectRoot,
          options.feedbackFile ?? '.cad/feedback/events.jsonl'
        );
        const sessionsPath = path.resolve(projectRoot, options.sessionsDir ?? '.cad/task-sessions');
        const suggestionsPath = path.resolve(
          projectRoot,
          options.suggestionsDir ?? '.cad/suggestions'
        );

        const [analyticsDigest, feedbackDigest, sessionsDigest, suggestionsDigest] =
          await Promise.all([
            readFileDigest(analyticsPath),
            readFileDigest(feedbackPath),
            readDirectoryDigest(sessionsPath),
            readDirectoryDigest(suggestionsPath)
          ]);

        const logsDigest = {
          schema: 'cad.support_logs_digest',
          schema_version: 1,
          generated_at: productMetricsSnapshot.captured_at,
          analytics: {
            path: toPosixPath(path.relative(projectRoot, analyticsPath)),
            ...analyticsDigest
          },
          feedback: {
            path: toPosixPath(path.relative(projectRoot, feedbackPath)),
            ...feedbackDigest
          },
          task_sessions: {
            path: toPosixPath(path.relative(projectRoot, sessionsPath)),
            ...sessionsDigest
          },
          suggestions: {
            path: toPosixPath(path.relative(projectRoot, suggestionsPath)),
            ...suggestionsDigest
          }
        };

        const configSnapshot = {
          schema: 'cad.support_config',
          schema_version: 1,
          generated_at: productMetricsSnapshot.captured_at,
          project_layout: {
            project_root: '.',
            project_root_source: layout.projectRootSource,
            manifest_path: toPosixPath(path.relative(projectRoot, layout.manifestPath)),
            context_root: toPosixPath(path.relative(projectRoot, layout.contextRoot)),
            iterations_root: toPosixPath(path.relative(projectRoot, layout.iterationsRoot)),
            registries_root: toPosixPath(path.relative(projectRoot, layout.registriesRoot))
          },
          manifest: layout.manifest ?? null,
          runtime: {
            node_version: process.version,
            platform: process.platform,
            arch: process.arch
          }
        };

        const adoptionSnapshotPath = path.join(outputDir, 'adoption-snapshot.v1.json');
        const productSnapshotPath = path.join(outputDir, 'product-metrics.v1.json');
        const logsDigestPath = path.join(outputDir, 'support-logs-digest.v1.json');
        const configPath = path.join(outputDir, 'support-config.v1.json');

        await Promise.all([
          fs.writeFile(
            adoptionSnapshotPath,
            `${JSON.stringify(adoptionSnapshot, null, 2)}\n`,
            'utf8'
          ),
          fs.writeFile(
            productSnapshotPath,
            `${JSON.stringify(productMetricsSnapshot, null, 2)}\n`,
            'utf8'
          ),
          fs.writeFile(logsDigestPath, `${JSON.stringify(logsDigest, null, 2)}\n`, 'utf8'),
          fs.writeFile(configPath, `${JSON.stringify(configSnapshot, null, 2)}\n`, 'utf8')
        ]);

        const artifacts = await Promise.all([
          artifactEntry(projectRoot, adoptionSnapshotPath),
          artifactEntry(projectRoot, productSnapshotPath),
          artifactEntry(projectRoot, logsDigestPath),
          artifactEntry(projectRoot, configPath)
        ]);

        const manifestSeed = JSON.stringify({
          generated_at: productMetricsSnapshot.captured_at,
          fingerprint_key: storeSnapshot.snapshot.fingerprint_key,
          artifacts
        });
        const manifest: SupportBundleManifest = {
          schema: 'cad.support_bundle',
          schema_version: 1,
          bundle_id: `SUP-${hashHex8(manifestSeed)}`,
          generated_at: productMetricsSnapshot.captured_at,
          source: {
            project_root: '.',
            fingerprint_key: storeSnapshot.snapshot.fingerprint_key
          },
          artifacts
        };
        const manifestPath = path.join(outputDir, 'support-bundle.v1.json');
        await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                ok: true,
                output_dir: toPosixPath(path.relative(projectRoot, outputDir) || '.'),
                bundle_manifest: toPosixPath(path.relative(projectRoot, manifestPath)),
                artifacts: [...artifacts, await artifactEntry(projectRoot, manifestPath)]
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(
          `Support bundle written: ${toPosixPath(path.relative(projectRoot, outputDir) || '.')}\n`
        );
        process.stdout.write(
          `- ${toPosixPath(path.relative(projectRoot, adoptionSnapshotPath))}\n`
        );
        process.stdout.write(`- ${toPosixPath(path.relative(projectRoot, productSnapshotPath))}\n`);
        process.stdout.write(`- ${toPosixPath(path.relative(projectRoot, logsDigestPath))}\n`);
        process.stdout.write(`- ${toPosixPath(path.relative(projectRoot, configPath))}\n`);
        process.stdout.write(`- ${toPosixPath(path.relative(projectRoot, manifestPath))}\n`);
      }
    );

  return cmd;
}
