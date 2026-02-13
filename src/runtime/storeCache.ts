/**
 * Cross-process store snapshot cache.
 *
 * This cache speeds up read-heavy commands by storing parsed store payloads and
 * reusing them when the underlying files are unchanged.
 *
 * Cache file:
 * - `.cad/cache/store-snapshot.json`
 *
 * Fingerprint strategy:
 * - `auto` (default): git-tree key for clean repos, stat fallback otherwise.
 * - `git-tree`: prefer git tree hashes for configured store roots.
 * - `stat`: relative path + file size + mtimeMs.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import type { Dirent } from 'node:fs';
import { createHash } from 'node:crypto';
import { ContextStore } from '../context-engine/contextStore.js';
import { parseContextUnitsFromFile, type ParsedContextUnit } from '../context-engine/io.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import type { GoalEntry } from '../goal-tracker/goalSchema.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import type { DecisionEntry } from '../decision-recorder/decisionSchema.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import type { InvariantEntry } from '../invariant-guardian/invariantSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import type { ComponentEntry } from '../component-registry/componentSchema.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { IterationSchema, type IterationRecord } from '../iteration-memory/iterationSchema.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';
import {
  parseGitStatusPorcelainPaths,
  tryGetGitDiffNameOnly,
  tryGetGitHead,
  tryGetGitStatusPorcelain
} from '../shared/git.js';
import { readYamlDocumentFile } from '../shared/yamlFile.js';
import { resolveCachePolicy, type CachePolicy } from './cachePolicy.js';
import { tryComputeGitTreeFingerprints } from './gitTreeFingerprint.js';

const CACHE_VERSION = 4;
const DEFAULT_CACHE_PATH = '.cad/cache/store-snapshot.json';

export type FingerprintStrategy = 'auto' | 'git-tree' | 'stat';
export type ResolvedFingerprintStrategy = Exclude<FingerprintStrategy, 'auto'>;

export type StoreRoots = {
  context?: string;
  iterations?: string;
  registries?: string;
};

export type FileFingerprint = {
  path: string;
  size: number;
  mtime_ms: number;
};

export type StoreSnapshotPayload = {
  context_units: ParsedContextUnit[];
  goals: GoalEntry[];
  decisions: DecisionEntry[];
  invariants: InvariantEntry[];
  components: ComponentEntry[];
  iterations: IterationRecord[];
};

export type StoreSnapshotFileIndex = {
  context_unit_ids_by_file: Record<string, string[]>;
  iteration_ids_by_file: Record<string, string>;
};

export type StoreSnapshot = {
  version: number;
  generated_at: string;
  fingerprint_strategy: ResolvedFingerprintStrategy;
  fingerprint_key: string;
  git_head?: string;
  fingerprint_git_tree_roots?: Record<string, string>;
  fingerprints: FileFingerprint[];
  payload: StoreSnapshotPayload;
  file_index?: StoreSnapshotFileIndex;
};

export type LoadStoreSnapshotOptions = {
  projectRoot?: string;
  cachePath?: string;
  forceRefresh?: boolean;
  storeRoots?: StoreRoots;
  fingerprintStrategy?: FingerprintStrategy;
  cachePolicy?: CachePolicy;
};

export type LoadStoreSnapshotResult = {
  cacheHit: boolean;
  snapshot: StoreSnapshot;
};

const DEFAULT_STORE_ROOTS: Required<StoreRoots> = {
  context: 'Context',
  iterations: 'Iterations',
  registries: 'agent-cognition-research/registries'
};

type ResolvedStoreRoots = {
  context_root: string;
  iterations_root: string;
  registries_root: string;
  goals_registry: string;
  decisions_registry: string;
  invariants_registry: string;
  components_registry: string;
  context_prefix: string;
  iteration_units_prefix: string;
};

export type StoreFingerprintState = {
  strategy: ResolvedFingerprintStrategy;
  key: string;
  fingerprints: FileFingerprint[];
  git_tree_roots?: Record<string, string>;
};

function parseFingerprintStrategy(raw: string | undefined): FingerprintStrategy {
  const value = raw?.trim().toLowerCase();
  if (!value || value.length === 0) return 'auto';
  if (value === 'auto' || value === 'git-tree' || value === 'stat') {
    return value;
  }
  throw new Error(`Invalid CAD_FINGERPRINT_STRATEGY ${String(raw)}; expected auto|git-tree|stat`);
}

export function resolveFingerprintStrategy(
  explicit?: FingerprintStrategy,
  env: NodeJS.ProcessEnv = process.env
): FingerprintStrategy {
  if (explicit) return explicit;
  return parseFingerprintStrategy(env.CAD_FINGERPRINT_STRATEGY);
}

function normalizeRelativeDir(input: string): string {
  const posix = input.replaceAll('\\', '/').trim();
  const trimmed = posix.replace(/^\/+/, '').replace(/\/+$/, '');
  return trimmed;
}

function resolveStoreRoots(input?: StoreRoots): ResolvedStoreRoots {
  const contextRoot = normalizeRelativeDir(input?.context ?? DEFAULT_STORE_ROOTS.context);
  const iterationsRoot = normalizeRelativeDir(input?.iterations ?? DEFAULT_STORE_ROOTS.iterations);
  const registriesRoot = normalizeRelativeDir(input?.registries ?? DEFAULT_STORE_ROOTS.registries);

  const contextRel = contextRoot.length > 0 ? contextRoot : DEFAULT_STORE_ROOTS.context;
  const iterationsRel = iterationsRoot.length > 0 ? iterationsRoot : DEFAULT_STORE_ROOTS.iterations;
  const registriesRel = registriesRoot.length > 0 ? registriesRoot : DEFAULT_STORE_ROOTS.registries;

  const goalsRegistry = path.posix.join(registriesRel, 'goals_registry.md');
  const decisionsRegistry = path.posix.join(registriesRel, 'decision_history.md');
  const invariantsRegistry = path.posix.join(registriesRel, 'invariants_registry.md');
  const componentsRegistry = path.posix.join(registriesRel, 'component_registry.md');

  return {
    context_root: contextRel,
    iterations_root: iterationsRel,
    registries_root: registriesRel,
    goals_registry: goalsRegistry,
    decisions_registry: decisionsRegistry,
    invariants_registry: invariantsRegistry,
    components_registry: componentsRegistry,
    context_prefix: `${contextRel.replace(/\/+$/, '')}/`,
    iteration_units_prefix: `${path.posix.join(iterationsRel, 'units').replace(/\/+$/, '')}/`
  };
}

function toPosixPath(input: string): string {
  return input.split(path.sep).join('/');
}

function toAbsolutePathFromRelative(projectRoot: string, relativePath: string): string {
  return path.resolve(projectRoot, ...relativePath.split('/'));
}

function toRelativePathFromAbsolute(projectRoot: string, absolutePath: string): string {
  return toPosixPath(path.relative(projectRoot, absolutePath));
}

function isContextUnitPath(relativePath: string, contextPrefix: string): boolean {
  const normalized = relativePath.trim();
  if (!normalized.startsWith(contextPrefix)) return false;
  if (!normalized.toLowerCase().endsWith('.md')) return false;
  const base = path.posix.basename(normalized).toLowerCase();
  if (base === 'index.md' || base === 'readme.md') return false;
  return true;
}

function isIterationUnitPath(relativePath: string, iterationUnitsPrefix: string): boolean {
  const normalized = relativePath.trim();
  return normalized.startsWith(iterationUnitsPrefix) && normalized.toLowerCase().endsWith('.md');
}

function iterationIdFromRelativePath(
  relativePath: string,
  iterationUnitsPrefix: string
): string | undefined {
  if (!isIterationUnitPath(relativePath, iterationUnitsPrefix)) return undefined;
  const base = path.posix.basename(relativePath, '.md');
  return base.trim().length > 0 ? base.trim() : undefined;
}

function changedFingerprintPaths(previous: FileFingerprint[], next: FileFingerprint[]): string[] {
  const prevByPath = new Map(previous.map((entry) => [entry.path, entry]));
  const nextByPath = new Map(next.map((entry) => [entry.path, entry]));
  const changed = new Set<string>();
  for (const key of new Set([...prevByPath.keys(), ...nextByPath.keys()])) {
    const prev = prevByPath.get(key);
    const curr = nextByPath.get(key);
    if (!prev || !curr) {
      changed.add(key);
      continue;
    }
    if (prev.size !== curr.size || prev.mtime_ms !== curr.mtime_ms) {
      changed.add(key);
    }
  }
  return [...changed].sort((a, b) => a.localeCompare(b));
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function collectMdFiles(
  rootDir: string,
  options?: { excludeNames?: Set<string> }
): Promise<string[]> {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectMdFiles(full, options)));
      continue;
    }
    if (!entry.isFile()) continue;
    if (!entry.name.toLowerCase().endsWith('.md')) continue;
    if (options?.excludeNames?.has(entry.name)) continue;
    files.push(full);
  }
  return files;
}

async function listIterationFiles(rootDir: string): Promise<string[]> {
  const unitsDir = path.join(rootDir, 'units');
  let entries: Dirent[];
  try {
    entries = await fs.readdir(unitsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
    .map((entry) => path.join(unitsDir, entry.name));
}

async function fingerprintFile(
  projectRoot: string,
  absolutePath: string
): Promise<FileFingerprint> {
  const rel = toPosixPath(path.relative(projectRoot, absolutePath));
  try {
    const stat = await fs.stat(absolutePath);
    return { path: rel, size: stat.size, mtime_ms: Number(stat.mtimeMs.toFixed(3)) };
  } catch {
    return { path: rel, size: -1, mtime_ms: -1 };
  }
}

async function computeStoreFingerprintsResolved(
  projectRoot: string,
  roots: ResolvedStoreRoots
): Promise<FileFingerprint[]> {
  const files = new Set<string>();

  for (const rel of [
    roots.goals_registry,
    roots.decisions_registry,
    roots.invariants_registry,
    roots.components_registry
  ]) {
    files.add(toAbsolutePathFromRelative(projectRoot, rel));
  }

  const contextRoot = toAbsolutePathFromRelative(projectRoot, roots.context_root);
  if (await pathExists(contextRoot)) {
    const contextFiles = await collectMdFiles(contextRoot, {
      excludeNames: new Set(['index.md', 'README.md'])
    });
    for (const file of contextFiles) files.add(file);
  }

  const iterationsRoot = toAbsolutePathFromRelative(projectRoot, roots.iterations_root);
  for (const file of await listIterationFiles(iterationsRoot)) {
    files.add(file);
  }

  const fingerprints = await Promise.all(
    [...files].sort().map((filePath) => fingerprintFile(projectRoot, filePath))
  );
  return fingerprints.sort((a, b) => a.path.localeCompare(b.path));
}

async function computeStoreFingerprintStateResolved(
  projectRoot: string,
  roots: ResolvedStoreRoots,
  strategy: FingerprintStrategy
): Promise<StoreFingerprintState> {
  if (strategy !== 'stat') {
    const gitTree = await tryComputeGitTreeFingerprints({
      projectRoot,
      roots: {
        context_root: roots.context_root,
        iterations_root: roots.iterations_root,
        registries_root: roots.registries_root
      }
    });
    if (gitTree) {
      const fingerprints = gitTree.fingerprints.sort((a, b) => a.path.localeCompare(b.path));
      return {
        strategy: 'git-tree',
        key: hashStoreFingerprints(fingerprints),
        fingerprints,
        git_tree_roots: gitTree.roots
      };
    }
  }

  const fingerprints = await computeStoreFingerprintsResolved(projectRoot, roots);
  return {
    strategy: 'stat',
    key: hashStoreFingerprints(fingerprints),
    fingerprints
  };
}

export async function computeStoreFingerprintState(
  projectRoot: string,
  storeRoots?: StoreRoots,
  options?: { fingerprintStrategy?: FingerprintStrategy }
): Promise<StoreFingerprintState> {
  const resolvedProjectRoot = path.resolve(projectRoot);
  const roots = resolveStoreRoots(storeRoots);
  const strategy = resolveFingerprintStrategy(options?.fingerprintStrategy);
  return computeStoreFingerprintStateResolved(resolvedProjectRoot, roots, strategy);
}

export async function computeStoreFingerprints(
  projectRoot: string,
  storeRoots?: StoreRoots,
  options?: { fingerprintStrategy?: FingerprintStrategy }
): Promise<FileFingerprint[]> {
  const state = await computeStoreFingerprintState(projectRoot, storeRoots, options);
  return state.fingerprints;
}

export function hashStoreFingerprints(fingerprints: FileFingerprint[]): string {
  const hash = createHash('sha256');
  for (const entry of fingerprints) {
    hash.update(entry.path);
    hash.update('\0');
    hash.update(String(entry.size));
    hash.update('\0');
    hash.update(String(entry.mtime_ms));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function defaultCachePath(projectRoot: string, override?: string): string {
  return path.resolve(projectRoot, override ?? DEFAULT_CACHE_PATH);
}

function isStoreSnapshotFileIndex(value: unknown): value is StoreSnapshotFileIndex {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<StoreSnapshotFileIndex>;
  if (
    !record.context_unit_ids_by_file ||
    typeof record.context_unit_ids_by_file !== 'object' ||
    Array.isArray(record.context_unit_ids_by_file)
  ) {
    return false;
  }
  if (
    !record.iteration_ids_by_file ||
    typeof record.iteration_ids_by_file !== 'object' ||
    Array.isArray(record.iteration_ids_by_file)
  ) {
    return false;
  }

  for (const values of Object.values(record.context_unit_ids_by_file)) {
    if (!Array.isArray(values) || !values.every((entry) => typeof entry === 'string')) return false;
  }
  for (const valueEntry of Object.values(record.iteration_ids_by_file)) {
    if (typeof valueEntry !== 'string') return false;
  }
  return true;
}

function toSortedRecordStringArrayMap(map: Map<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(
    [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, values]) => [key, values.slice().sort((a, b) => a.localeCompare(b))])
  );
}

function toSortedRecordStringMap(map: Map<string, string>): Record<string, string> {
  return Object.fromEntries([...map.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

function buildStoreSnapshotFileIndex(
  projectRoot: string,
  payload: StoreSnapshotPayload,
  roots: ResolvedStoreRoots
): StoreSnapshotFileIndex {
  const contextUnitIdsByFile = new Map<string, string[]>();
  for (const unit of payload.context_units) {
    const relativePath = toRelativePathFromAbsolute(projectRoot, unit.__meta.file);
    const ids = contextUnitIdsByFile.get(relativePath) ?? [];
    ids.push(unit.id);
    contextUnitIdsByFile.set(relativePath, ids);
  }

  const iterationIdsByFile = new Map<string, string>();
  for (const iteration of payload.iterations) {
    iterationIdsByFile.set(`${roots.iteration_units_prefix}${iteration.id}.md`, iteration.id);
  }

  return {
    context_unit_ids_by_file: toSortedRecordStringArrayMap(contextUnitIdsByFile),
    iteration_ids_by_file: toSortedRecordStringMap(iterationIdsByFile)
  };
}

function resolveSnapshotFileIndex(
  projectRoot: string,
  snapshot: StoreSnapshot,
  roots: ResolvedStoreRoots
): StoreSnapshotFileIndex {
  if (isStoreSnapshotFileIndex(snapshot.file_index)) {
    return {
      context_unit_ids_by_file: Object.fromEntries(
        Object.entries(snapshot.file_index.context_unit_ids_by_file)
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([key, values]) => [key, values.slice().sort((a, b) => a.localeCompare(b))])
      ),
      iteration_ids_by_file: Object.fromEntries(
        Object.entries(snapshot.file_index.iteration_ids_by_file).sort((a, b) =>
          a[0].localeCompare(b[0])
        )
      )
    };
  }
  return buildStoreSnapshotFileIndex(projectRoot, snapshot.payload, roots);
}

function isRecordString(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every((entry) => typeof entry === 'string');
}

function isStoreSnapshot(value: unknown): value is StoreSnapshot {
  if (!value || typeof value !== 'object') return false;
  const asObj = value as Partial<StoreSnapshot>;
  if (asObj.version !== CACHE_VERSION) return false;
  if (asObj.fingerprint_strategy !== 'stat' && asObj.fingerprint_strategy !== 'git-tree') {
    return false;
  }
  if (typeof asObj.fingerprint_key !== 'string' || asObj.fingerprint_key.length === 0) return false;
  if (asObj.git_head !== undefined && typeof asObj.git_head !== 'string') return false;
  if (
    asObj.fingerprint_git_tree_roots !== undefined &&
    !isRecordString(asObj.fingerprint_git_tree_roots)
  ) {
    return false;
  }
  if (!Array.isArray(asObj.fingerprints)) return false;
  if (!asObj.payload || typeof asObj.payload !== 'object') return false;
  if (asObj.file_index !== undefined && !isStoreSnapshotFileIndex(asObj.file_index)) return false;
  return true;
}

async function loadFreshPayload(
  projectRoot: string,
  roots: ResolvedStoreRoots
): Promise<StoreSnapshotPayload> {
  const contextRoot = toAbsolutePathFromRelative(projectRoot, roots.context_root);
  const iterationsRoot = toAbsolutePathFromRelative(projectRoot, roots.iterations_root);
  const goalPath = toAbsolutePathFromRelative(projectRoot, roots.goals_registry);
  const decisionPath = toAbsolutePathFromRelative(projectRoot, roots.decisions_registry);
  const invariantPath = toAbsolutePathFromRelative(projectRoot, roots.invariants_registry);
  const componentPath = toAbsolutePathFromRelative(projectRoot, roots.components_registry);

  const contextStore = new ContextStore({ rootDir: contextRoot });
  const goalStore = new GoalStore({ registryPath: goalPath });
  const decisionStore = new DecisionHistoryStore({ historyPath: decisionPath });
  const invariantStore = new InvariantStore({ registryPath: invariantPath });
  const componentStore = new ComponentStore({ registryPath: componentPath });
  const iterationStore = new IterationStore({ rootDir: iterationsRoot });

  const [context_units, goals, decisions, invariants, components, iterations] = await Promise.all([
    contextStore.list(),
    goalStore.list(),
    decisionStore.list(),
    invariantStore.list(),
    componentStore.list(),
    iterationStore.list()
  ]);

  return { context_units, goals, decisions, invariants, components, iterations };
}

function ensureUniqueContextUnitIds(units: ParsedContextUnit[]): void {
  const byId = new Map<string, string>();
  for (const unit of units) {
    const existing = byId.get(unit.id);
    if (existing) {
      throw new Error(`Duplicate context id ${unit.id} in ${existing} and ${unit.__meta.file}`);
    }
    byId.set(unit.id, unit.__meta.file);
  }
}

function ensureUniqueIterationIds(iterations: IterationRecord[]): void {
  const ids = new Set<string>();
  for (const record of iterations) {
    if (ids.has(record.id)) {
      throw new Error(`Duplicate iteration id: ${record.id}`);
    }
    ids.add(record.id);
  }
}

function clonePayload(payload: StoreSnapshotPayload): StoreSnapshotPayload {
  return {
    context_units: payload.context_units.slice(),
    goals: payload.goals.slice(),
    decisions: payload.decisions.slice(),
    invariants: payload.invariants.slice(),
    components: payload.components.slice(),
    iterations: payload.iterations.slice()
  };
}

function filterStoreChangedPaths(changedPaths: string[], roots: ResolvedStoreRoots): string[] {
  const out = new Set<string>();
  for (const raw of changedPaths) {
    const normalized = normalizeRelativeDir(raw);
    if (!normalized) continue;
    if (
      normalized === roots.goals_registry ||
      normalized === roots.decisions_registry ||
      normalized === roots.invariants_registry ||
      normalized === roots.components_registry
    ) {
      out.add(normalized);
      continue;
    }
    if (isContextUnitPath(normalized, roots.context_prefix)) {
      out.add(normalized);
      continue;
    }
    if (isIterationUnitPath(normalized, roots.iteration_units_prefix)) {
      out.add(normalized);
      continue;
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

async function refreshPayloadFromChangedPaths(options: {
  projectRoot: string;
  previous: StoreSnapshot;
  changedPaths: string[];
  roots: ResolvedStoreRoots;
}): Promise<{ payload: StoreSnapshotPayload; fileIndex: StoreSnapshotFileIndex }> {
  const { projectRoot, previous, changedPaths, roots } = options;
  const storeChangedPaths = filterStoreChangedPaths(changedPaths, roots);
  const previousFileIndex = resolveSnapshotFileIndex(projectRoot, previous, roots);
  if (storeChangedPaths.length === 0) {
    return {
      payload: clonePayload(previous.payload),
      fileIndex: previousFileIndex
    };
  }

  const next = clonePayload(previous.payload);
  const changedSet = new Set(storeChangedPaths);
  const contextUnitIdsByFile = new Map<string, string[]>(
    Object.entries(previousFileIndex.context_unit_ids_by_file).map(([filePath, ids]) => [
      filePath,
      ids.slice().sort((a, b) => a.localeCompare(b))
    ])
  );
  const iterationIdsByFile = new Map<string, string>(
    Object.entries(previousFileIndex.iteration_ids_by_file).sort((a, b) => a[0].localeCompare(b[0]))
  );

  if (changedSet.has(roots.goals_registry)) {
    const goals = await new GoalStore({
      registryPath: toAbsolutePathFromRelative(projectRoot, roots.goals_registry)
    }).list();
    next.goals = goals;
  }
  if (changedSet.has(roots.decisions_registry)) {
    const decisions = await new DecisionHistoryStore({
      historyPath: toAbsolutePathFromRelative(projectRoot, roots.decisions_registry)
    }).list();
    next.decisions = decisions;
  }
  if (changedSet.has(roots.invariants_registry)) {
    const invariants = await new InvariantStore({
      registryPath: toAbsolutePathFromRelative(projectRoot, roots.invariants_registry)
    }).list();
    next.invariants = invariants;
  }
  if (changedSet.has(roots.components_registry)) {
    const components = await new ComponentStore({
      registryPath: toAbsolutePathFromRelative(projectRoot, roots.components_registry)
    }).list();
    next.components = components;
  }

  const changedContextPaths = storeChangedPaths.filter((relativePath) =>
    isContextUnitPath(relativePath, roots.context_prefix)
  );
  if (changedContextPaths.length > 0) {
    const contextByFile = new Map<string, ParsedContextUnit[]>();
    for (const unit of previous.payload.context_units) {
      const relFile = toRelativePathFromAbsolute(projectRoot, unit.__meta.file);
      const list = contextByFile.get(relFile) ?? [];
      list.push(unit);
      contextByFile.set(relFile, list);
    }

    for (const relativePath of changedContextPaths) {
      contextByFile.delete(relativePath);
      contextUnitIdsByFile.delete(relativePath);
      const absolutePath = toAbsolutePathFromRelative(projectRoot, relativePath);
      if (!(await pathExists(absolutePath))) continue;
      const parsedUnits = await parseContextUnitsFromFile(absolutePath);
      contextByFile.set(relativePath, parsedUnits);
      contextUnitIdsByFile.set(
        relativePath,
        parsedUnits.map((unit) => unit.id).sort((a, b) => a.localeCompare(b))
      );
    }

    const contextUnits = [...contextByFile.values()].flat();
    ensureUniqueContextUnitIds(contextUnits);
    next.context_units = contextUnits.sort((a, b) => a.id.localeCompare(b.id));
  }

  const changedIterationPaths = storeChangedPaths.filter((relativePath) =>
    isIterationUnitPath(relativePath, roots.iteration_units_prefix)
  );
  if (changedIterationPaths.length > 0) {
    const iterationById = new Map(next.iterations.map((record) => [record.id, record]));
    for (const relativePath of changedIterationPaths) {
      const previousId =
        iterationIdsByFile.get(relativePath) ??
        iterationIdFromRelativePath(relativePath, roots.iteration_units_prefix);
      if (previousId) iterationById.delete(previousId);
      iterationIdsByFile.delete(relativePath);

      const absolutePath = toAbsolutePathFromRelative(projectRoot, relativePath);
      if (!(await pathExists(absolutePath))) continue;
      const raw = await readYamlDocumentFile(absolutePath);
      const parsed = IterationSchema.parse(raw);
      const collided = iterationById.get(parsed.id);
      if (collided) {
        throw new Error(
          `Duplicate iteration id ${parsed.id} introduced by ${relativePath}; existing entry retained elsewhere`
        );
      }
      iterationById.set(parsed.id, parsed);
      iterationIdsByFile.set(relativePath, parsed.id);
    }
    const iterations = [...iterationById.values()].sort((a, b) => a.id.localeCompare(b.id));
    ensureUniqueIterationIds(iterations);
    next.iterations = iterations;
  }

  return {
    payload: next,
    fileIndex: {
      context_unit_ids_by_file: toSortedRecordStringArrayMap(contextUnitIdsByFile),
      iteration_ids_by_file: toSortedRecordStringMap(iterationIdsByFile)
    }
  };
}

async function refreshPayloadIncrementally(options: {
  projectRoot: string;
  previous: StoreSnapshot;
  nextFingerprints: FileFingerprint[];
  roots: ResolvedStoreRoots;
}): Promise<{ payload: StoreSnapshotPayload; fileIndex: StoreSnapshotFileIndex }> {
  const { projectRoot, previous, nextFingerprints, roots } = options;
  const nextByPath = new Map(nextFingerprints.map((entry) => [entry.path, entry]));
  const changedPaths = changedFingerprintPaths(previous.fingerprints, nextFingerprints);
  const previousFileIndex = resolveSnapshotFileIndex(projectRoot, previous, roots);
  if (changedPaths.length === 0) {
    return {
      payload: clonePayload(previous.payload),
      fileIndex: previousFileIndex
    };
  }

  const next = clonePayload(previous.payload);
  const changedSet = new Set(changedPaths);
  const contextUnitIdsByFile = new Map<string, string[]>(
    Object.entries(previousFileIndex.context_unit_ids_by_file).map(([filePath, ids]) => [
      filePath,
      ids.slice().sort((a, b) => a.localeCompare(b))
    ])
  );
  const iterationIdsByFile = new Map<string, string>(
    Object.entries(previousFileIndex.iteration_ids_by_file).sort((a, b) => a[0].localeCompare(b[0]))
  );

  if (changedSet.has(roots.goals_registry)) {
    const goals = await new GoalStore({
      registryPath: toAbsolutePathFromRelative(projectRoot, roots.goals_registry)
    }).list();
    next.goals = goals;
  }
  if (changedSet.has(roots.decisions_registry)) {
    const decisions = await new DecisionHistoryStore({
      historyPath: toAbsolutePathFromRelative(projectRoot, roots.decisions_registry)
    }).list();
    next.decisions = decisions;
  }
  if (changedSet.has(roots.invariants_registry)) {
    const invariants = await new InvariantStore({
      registryPath: toAbsolutePathFromRelative(projectRoot, roots.invariants_registry)
    }).list();
    next.invariants = invariants;
  }
  if (changedSet.has(roots.components_registry)) {
    const components = await new ComponentStore({
      registryPath: toAbsolutePathFromRelative(projectRoot, roots.components_registry)
    }).list();
    next.components = components;
  }

  const changedContextPaths = changedPaths.filter((relativePath) =>
    isContextUnitPath(relativePath, roots.context_prefix)
  );
  if (changedContextPaths.length > 0) {
    const contextByFile = new Map<string, ParsedContextUnit[]>();
    for (const unit of previous.payload.context_units) {
      const relFile = toRelativePathFromAbsolute(projectRoot, unit.__meta.file);
      const list = contextByFile.get(relFile) ?? [];
      list.push(unit);
      contextByFile.set(relFile, list);
    }

    for (const relativePath of changedContextPaths) {
      contextByFile.delete(relativePath);
      contextUnitIdsByFile.delete(relativePath);
      if (!nextByPath.has(relativePath)) continue;
      const absolutePath = toAbsolutePathFromRelative(projectRoot, relativePath);
      const parsedUnits = await parseContextUnitsFromFile(absolutePath);
      contextByFile.set(relativePath, parsedUnits);
      contextUnitIdsByFile.set(
        relativePath,
        parsedUnits.map((unit) => unit.id).sort((a, b) => a.localeCompare(b))
      );
    }

    const contextUnits = [...contextByFile.values()].flat();
    ensureUniqueContextUnitIds(contextUnits);
    next.context_units = contextUnits.sort((a, b) => a.id.localeCompare(b.id));
  }

  const changedIterationPaths = changedPaths.filter((relativePath) =>
    isIterationUnitPath(relativePath, roots.iteration_units_prefix)
  );
  if (changedIterationPaths.length > 0) {
    const iterationById = new Map(next.iterations.map((record) => [record.id, record]));
    for (const relativePath of changedIterationPaths) {
      const previousId =
        iterationIdsByFile.get(relativePath) ??
        iterationIdFromRelativePath(relativePath, roots.iteration_units_prefix);
      if (previousId) iterationById.delete(previousId);
      iterationIdsByFile.delete(relativePath);

      if (!nextByPath.has(relativePath)) continue;
      const absolutePath = toAbsolutePathFromRelative(projectRoot, relativePath);
      const raw = await readYamlDocumentFile(absolutePath);
      const parsed = IterationSchema.parse(raw);
      const collided = iterationById.get(parsed.id);
      if (collided) {
        throw new Error(
          `Duplicate iteration id ${parsed.id} introduced by ${relativePath}; existing entry retained elsewhere`
        );
      }
      iterationById.set(parsed.id, parsed);
      iterationIdsByFile.set(relativePath, parsed.id);
    }
    const iterations = [...iterationById.values()].sort((a, b) => a.id.localeCompare(b.id));
    ensureUniqueIterationIds(iterations);
    next.iterations = iterations;
  }

  return {
    payload: next,
    fileIndex: {
      context_unit_ids_by_file: toSortedRecordStringArrayMap(contextUnitIdsByFile),
      iteration_ids_by_file: toSortedRecordStringMap(iterationIdsByFile)
    }
  };
}

async function tryReadSnapshot(cachePath: string): Promise<StoreSnapshot | undefined> {
  try {
    const raw = await fs.readFile(cachePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!isStoreSnapshot(parsed)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

async function writeSnapshot(cachePath: string, snapshot: StoreSnapshot): Promise<void> {
  await withFileLock(
    cachePath,
    async () => {
      await atomicWriteFile(cachePath, `${JSON.stringify(snapshot, null, 2)}\n`, {
        encoding: 'utf8'
      });
    },
    { lockPath: `${cachePath}.lock` }
  );
}

export async function loadStoreSnapshot(
  options?: LoadStoreSnapshotOptions
): Promise<LoadStoreSnapshotResult> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const roots = resolveStoreRoots(options?.storeRoots);
  const cachePath = defaultCachePath(projectRoot, options?.cachePath);
  const cachePolicy = resolveCachePolicy(options?.cachePolicy);
  const fingerprintState = await computeStoreFingerprintStateResolved(
    projectRoot,
    roots,
    resolveFingerprintStrategy(options?.fingerprintStrategy)
  );
  const gitHead =
    fingerprintState.strategy === 'git-tree' ? await tryGetGitHead(projectRoot) : undefined;
  const existing = await tryReadSnapshot(cachePath);

  if (!options?.forceRefresh) {
    if (
      existing &&
      existing.fingerprint_strategy === fingerprintState.strategy &&
      existing.fingerprint_key === fingerprintState.key
    ) {
      if (existing.file_index && isStoreSnapshotFileIndex(existing.file_index)) {
        return { cacheHit: true, snapshot: existing };
      }
      const upgradedSnapshot: StoreSnapshot = {
        ...existing,
        file_index: buildStoreSnapshotFileIndex(projectRoot, existing.payload, roots)
      };
      if (cachePolicy === 'read-write') {
        try {
          await writeSnapshot(cachePath, upgradedSnapshot);
        } catch {
          // Non-fatal cache upgrade failure.
        }
      }
      return { cacheHit: true, snapshot: upgradedSnapshot };
    }
  }

  let payload: StoreSnapshotPayload | undefined;
  let fileIndex: StoreSnapshotFileIndex | undefined;
  if (existing && !options?.forceRefresh) {
    if (existing.fingerprint_strategy === 'stat' && fingerprintState.strategy === 'stat') {
      try {
        const refreshed = await refreshPayloadIncrementally({
          projectRoot,
          previous: existing,
          nextFingerprints: fingerprintState.fingerprints,
          roots
        });
        payload = refreshed.payload;
        fileIndex = refreshed.fileIndex;
      } catch {
        // Fall through to fresh load below.
      }
    } else if (
      existing.fingerprint_strategy === 'git-tree' &&
      fingerprintState.strategy === 'stat'
    ) {
      const porcelain = await tryGetGitStatusPorcelain(projectRoot);
      const changedPaths = porcelain ? parseGitStatusPorcelainPaths(porcelain) : undefined;
      if (changedPaths) {
        try {
          const refreshed = await refreshPayloadFromChangedPaths({
            projectRoot,
            previous: existing,
            changedPaths,
            roots
          });
          payload = refreshed.payload;
          fileIndex = refreshed.fileIndex;
        } catch {
          // Fall through to fresh load below.
        }
      }
    } else if (
      existing.fingerprint_strategy === 'git-tree' &&
      fingerprintState.strategy === 'git-tree' &&
      existing.fingerprint_key !== fingerprintState.key
    ) {
      if (existing.git_head && gitHead) {
        const diffPaths = await tryGetGitDiffNameOnly(projectRoot, existing.git_head, gitHead, [
          roots.context_root,
          roots.iterations_root,
          roots.registries_root
        ]);
        if (diffPaths && diffPaths.length > 0) {
          try {
            const refreshed = await refreshPayloadFromChangedPaths({
              projectRoot,
              previous: existing,
              changedPaths: diffPaths,
              roots
            });
            payload = refreshed.payload;
            fileIndex = refreshed.fileIndex;
          } catch {
            // Fall through to fresh load below.
          }
        }
      }
    }
  }

  if (!payload || !fileIndex) {
    payload = await loadFreshPayload(projectRoot, roots);
    fileIndex = buildStoreSnapshotFileIndex(projectRoot, payload, roots);
  }

  const snapshot: StoreSnapshot = {
    version: CACHE_VERSION,
    generated_at: new Date().toISOString(),
    fingerprint_strategy: fingerprintState.strategy,
    fingerprint_key: fingerprintState.key,
    ...(fingerprintState.strategy === 'git-tree' && gitHead ? { git_head: gitHead } : {}),
    ...(fingerprintState.git_tree_roots
      ? { fingerprint_git_tree_roots: fingerprintState.git_tree_roots }
      : {}),
    fingerprints: fingerprintState.fingerprints,
    payload,
    file_index: fileIndex
  };

  if (cachePolicy === 'read-write') {
    try {
      await writeSnapshot(cachePath, snapshot);
    } catch {
      // Cache write failures are non-fatal. Commands continue with fresh payload.
    }
  }
  return { cacheHit: false, snapshot };
}
