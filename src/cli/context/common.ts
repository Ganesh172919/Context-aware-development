import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../../context-engine/contextStore.js';
import type { ParsedContextUnit } from '../../context-engine/io.js';
import type { ContextCompiledIndexUnit } from '../../context-engine/indexRenderer.js';
import {
  renderContextIndexJson,
  renderContextIndexMarkdown
} from '../../context-engine/indexRenderer.js';
import type { RetrievalStrategy } from '../../context-engine/retrieval.js';
import {
  findRetrievalProfile,
  RetrievalProfilesDocumentSchema,
  type RetrievalProfile,
  type RetrievalProfilesDocument
} from '../../context-engine/retrievalProfileSchema.js';
import {
  RetrievalEvalSuiteSchema,
  type RetrievalEvalSuite
} from '../../context-engine/evalSchema.js';
import { ContextSuggestionStatusSchema } from '../../context-engine/contextSuggestionSchema.js';
import { loadContextIndexCache } from '../../runtime/contextIndexCache.js';
import { resolveContextCacheKey } from '../../runtime/contextCache.js';
import {
  computeStoreFingerprints,
  loadStoreSnapshot,
  type FileFingerprint,
  type StoreSnapshot
} from '../../runtime/storeCache.js';
import {
  resolvePathFromProjectRoot,
  type ProjectLayout
} from '../../runtime/projectLayout.js';
import type { CachePolicy } from '../../runtime/cachePolicy.js';
import { readYamlDocumentFile } from '../../shared/yamlFile.js';

export function resolveStoreRoot(layout: ProjectLayout, providedRoot?: string): string {
  if (providedRoot) return resolvePathFromProjectRoot(layout.projectRoot, providedRoot);
  return layout.contextRoot;
}

export function defaultProfileFilePath(layout: ProjectLayout, provided?: string): string {
  return resolvePathFromProjectRoot(
    layout.projectRoot,
    provided ?? 'docs/eval/profiles/retrieval-profiles.yml'
  );
}

export function wasFlagProvided(flag: string): boolean {
  return process.argv.includes(flag);
}

export function parsePositiveIntOrThrow(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} ${raw}; expected a positive integer`);
  }
  return value;
}

export function parseFloatOrThrow(raw: string, flag: string): number {
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid ${flag} ${raw}; expected a finite number`);
  }
  return value;
}

export function parseYyyyMmDdOrThrow(raw: string, flag: string): string {
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid ${flag} ${raw}; expected YYYY-MM-DD`);
  }
  return value;
}

export function todayYyyyMmDd(): string {
  return new Date().toISOString().slice(0, 10);
}

export function collapseWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

export function summarize(text: string, maxLen: number): string {
  const line = collapseWhitespace(text);
  if (line.length <= maxLen) return line;
  return `${line.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

export function parseRetrievalStrategyOrThrow(raw: string): RetrievalStrategy {
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'legacy' ||
    normalized === 'hybrid-v2' ||
    normalized === 'adaptive-v1' ||
    normalized === 'adaptive-v2'
  ) {
    return normalized;
  }
  throw new Error(`Invalid --strategy ${raw}; expected legacy|hybrid-v2|adaptive-v1|adaptive-v2`);
}

export function parseSuggestionStatusOrThrow(raw: string): 'open' | 'applied' | 'dismissed' {
  const parsed = ContextSuggestionStatusSchema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) {
    throw new Error(`Invalid --status ${raw}; expected open|applied|dismissed`);
  }
  return parsed.data;
}

export async function loadEvalSuiteFromPath(
  layout: ProjectLayout,
  suitePathLike: string
): Promise<{
  suitePath: string;
  suite: RetrievalEvalSuite;
}> {
  const suitePath = resolvePathFromProjectRoot(layout.projectRoot, suitePathLike);
  const suiteRaw = await readYamlDocumentFile(suitePath);
  const parsedSuite = RetrievalEvalSuiteSchema.safeParse(suiteRaw);
  if (!parsedSuite.success) {
    throw new Error(parsedSuite.error.message);
  }
  return { suitePath, suite: parsedSuite.data };
}

export async function loadRetrievalProfilesDocument(
  layout: ProjectLayout,
  profileFile?: string
): Promise<RetrievalProfilesDocument> {
  const filePath = defaultProfileFilePath(layout, profileFile);
  const raw = await readYamlDocumentFile(filePath);
  const parsed = RetrievalProfilesDocumentSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid retrieval profile file ${path.relative(layout.projectRoot, filePath)}: ${parsed.error.message}`
    );
  }
  return parsed.data;
}

export async function requireRetrievalProfile(
  layout: ProjectLayout,
  name: string,
  profileFile?: string
): Promise<RetrievalProfile> {
  const document = await loadRetrievalProfilesDocument(layout, profileFile);
  const profile = findRetrievalProfile(document, name);
  if (!profile) {
    throw new Error(`Retrieval profile not found: ${name}`);
  }
  return profile;
}

export type ContextIndexMode = 'markdown' | 'json' | 'both';

export function parseContextIndexMode(raw: string): ContextIndexMode {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'markdown' || normalized === 'json' || normalized === 'both') {
    return normalized;
  }
  throw new Error(`Invalid --mode ${raw}; expected markdown|json|both`);
}

export function toParsedUnitFromCompiledIndex(entry: ContextCompiledIndexUnit): ParsedContextUnit {
  return {
    id: entry.id,
    type: entry.type,
    scope: {
      level: entry.scope.level as ParsedContextUnit['scope']['level'],
      components: [...entry.scope.components],
      applies_to: [...entry.scope.applies_to],
      temporal: entry.scope.temporal as ParsedContextUnit['scope']['temporal']
    },
    statement: entry.statement,
    rationale: entry.rationale,
    source: { origin: 'repository', references: [] },
    evidence: { kind: 'paraphrase', details: '' },
    validity: {
      state: entry.validity.state as ParsedContextUnit['validity']['state'],
      reviewed: entry.derived.reviewed,
      review_interval_days: entry.derived.review_interval_days
    },
    confidence: 'medium',
    tags: [...entry.tags],
    related: [...entry.related],
    last_reviewed: entry.derived.last_reviewed,
    __meta: {
      file: entry.meta.file,
      docIndex: entry.meta.docIndex
    }
  };
}

export async function computeContextCacheFingerprintKey(
  layout: ProjectLayout,
  contextRootOverride?: string
): Promise<{
  fingerprints: FileFingerprint[];
  key: string;
}> {
  const storeRoots: { context?: string; iterations?: string; registries?: string } = layout.manifest
    ?.stores
    ? { ...layout.manifest.stores }
    : {};
  if (contextRootOverride) {
    const resolvedOverride = path.resolve(layout.projectRoot, contextRootOverride);
    storeRoots.context = path.relative(layout.projectRoot, resolvedOverride);
  }
  const fingerprints = await computeStoreFingerprints(layout.projectRoot, storeRoots);
  const key = resolveContextCacheKey(fingerprints);
  return { fingerprints, key };
}

export async function loadContextIndexEntriesOrThrow(options: {
  layout: ProjectLayout;
  contextRoot: string;
  includeDeprecated: boolean;
}): Promise<{
  key: string;
  fingerprints: FileFingerprint[];
  units: ContextCompiledIndexUnit[];
}> {
  const fingerprinted = await computeContextCacheFingerprintKey(options.layout, options.contextRoot);
  const loaded = await loadContextIndexCache({
    key: fingerprinted.key,
    includeDeprecated: options.includeDeprecated,
    projectRoot: options.layout.projectRoot
  });
  if (!loaded.cacheHit) {
    throw new Error(
      `Context index cache miss for key ${fingerprinted.key}. Rebuild with "cad ctx cache warm --index".`
    );
  }
  return {
    key: fingerprinted.key,
    fingerprints: fingerprinted.fingerprints,
    units: loaded.units
  };
}

function isDefaultContextRoot(layout: ProjectLayout, storeRoot: string): boolean {
  return path.resolve(storeRoot) === path.resolve(layout.contextRoot);
}

export type LoadedContextRuntime = {
  units: ParsedContextUnit[];
  snapshot?: StoreSnapshot;
  storeSnapshotCacheHit?: boolean;
  fingerprints: FileFingerprint[];
  cacheKey: string;
  projectRoot: string;
};

export async function loadContextRuntimeWithLayout(
  layout: ProjectLayout,
  storeRoot: string,
  options?: { cachePolicy?: CachePolicy }
): Promise<LoadedContextRuntime> {
  const projectRoot = layout.projectRoot;
  if (isDefaultContextRoot(layout, storeRoot)) {
    try {
      const snapshotResult = await loadStoreSnapshot({
        projectRoot,
        ...(options?.cachePolicy ? { cachePolicy: options.cachePolicy } : {}),
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      const key = snapshotResult.snapshot.fingerprint_key;
      return {
        units: snapshotResult.snapshot.payload.context_units,
        snapshot: snapshotResult.snapshot,
        storeSnapshotCacheHit: snapshotResult.cacheHit,
        fingerprints: snapshotResult.snapshot.fingerprints,
        cacheKey: key,
        projectRoot
      };
    } catch {
      // Fall back to direct context-store load.
    }
  }

  const store = new ContextStore({ rootDir: storeRoot });
  const fingerprinted = await computeContextCacheFingerprintKey(layout, storeRoot);
  return {
    units: await store.list(),
    fingerprints: fingerprinted.fingerprints,
    cacheKey: fingerprinted.key,
    projectRoot
  };
}

export async function writeIndex(
  storeRoot: string,
  options?: { mode?: ContextIndexMode }
): Promise<{ markdownPath?: string; jsonPath?: string }> {
  const mode = options?.mode ?? 'markdown';
  const store = new ContextStore({ rootDir: storeRoot });
  const units = await store.list();
  let markdownPath: string | undefined;
  let jsonPath: string | undefined;

  if (mode === 'markdown' || mode === 'both') {
    markdownPath = path.join(storeRoot, 'index.md');
    const markdown = renderContextIndexMarkdown(units, { rootDir: storeRoot });
    await store.writeFile(markdownPath, markdown);
  }

  if (mode === 'json' || mode === 'both') {
    jsonPath = path.join(storeRoot, 'context-index.v1.json');
    const payload = renderContextIndexJson(units, { rootDir: storeRoot });
    await store.writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`);
  }

  return {
    ...(markdownPath ? { markdownPath } : {}),
    ...(jsonPath ? { jsonPath } : {})
  };
}
