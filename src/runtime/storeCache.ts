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
 * - relative path
 * - file size
 * - mtimeMs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Dirent } from 'node:fs';
import { createHash } from 'node:crypto';
import { ContextStore } from '../context-engine/contextStore.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import type { GoalEntry } from '../goal-tracker/goalSchema.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import type { DecisionEntry } from '../decision-recorder/decisionSchema.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import type { InvariantEntry } from '../invariant-guardian/invariantSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import type { ComponentEntry } from '../component-registry/componentSchema.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import type { IterationRecord } from '../iteration-memory/iterationSchema.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';

const CACHE_VERSION = 1;
const DEFAULT_CACHE_PATH = '.cad/cache/store-snapshot.json';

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

export type StoreSnapshot = {
  version: number;
  generated_at: string;
  fingerprints: FileFingerprint[];
  payload: StoreSnapshotPayload;
};

export type LoadStoreSnapshotOptions = {
  projectRoot?: string;
  cachePath?: string;
  forceRefresh?: boolean;
};

export type LoadStoreSnapshotResult = {
  cacheHit: boolean;
  snapshot: StoreSnapshot;
};

const FIXED_TRACKED_FILES = [
  'agent-cognition-research/registries/goals_registry.md',
  'agent-cognition-research/registries/decision_history.md',
  'agent-cognition-research/registries/invariants_registry.md',
  'agent-cognition-research/registries/component_registry.md'
] as const;

function toPosixPath(input: string): string {
  return input.split(path.sep).join('/');
}

function equalFingerprints(a: FileFingerprint[], b: FileFingerprint[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return false;
    if (x.path !== y.path || x.size !== y.size || x.mtime_ms !== y.mtime_ms) return false;
  }
  return true;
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

async function computeStoreFingerprints(projectRoot: string): Promise<FileFingerprint[]> {
  const files = new Set<string>();

  for (const rel of FIXED_TRACKED_FILES) {
    files.add(path.resolve(projectRoot, rel));
  }

  const contextRoot = path.resolve(projectRoot, 'Context');
  if (await pathExists(contextRoot)) {
    const contextFiles = await collectMdFiles(contextRoot, {
      excludeNames: new Set(['index.md', 'README.md'])
    });
    for (const file of contextFiles) files.add(file);
  }

  const iterationsRoot = path.resolve(projectRoot, 'Iterations');
  for (const file of await listIterationFiles(iterationsRoot)) {
    files.add(file);
  }

  const fingerprints = await Promise.all(
    [...files].sort().map((filePath) => fingerprintFile(projectRoot, filePath))
  );
  return fingerprints.sort((a, b) => a.path.localeCompare(b.path));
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

function isStoreSnapshot(value: unknown): value is StoreSnapshot {
  if (!value || typeof value !== 'object') return false;
  const asObj = value as Partial<StoreSnapshot>;
  if (asObj.version !== CACHE_VERSION) return false;
  if (!Array.isArray(asObj.fingerprints)) return false;
  if (!asObj.payload || typeof asObj.payload !== 'object') return false;
  return true;
}

async function loadFreshPayload(projectRoot: string): Promise<StoreSnapshotPayload> {
  const contextRoot = path.resolve(projectRoot, 'Context');
  const iterationsRoot = path.resolve(projectRoot, 'Iterations');
  const goalPath = path.resolve(
    projectRoot,
    'agent-cognition-research/registries/goals_registry.md'
  );
  const decisionPath = path.resolve(
    projectRoot,
    'agent-cognition-research/registries/decision_history.md'
  );
  const invariantPath = path.resolve(
    projectRoot,
    'agent-cognition-research/registries/invariants_registry.md'
  );
  const componentPath = path.resolve(
    projectRoot,
    'agent-cognition-research/registries/component_registry.md'
  );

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
  await atomicWriteFile(cachePath, `${JSON.stringify(snapshot, null, 2)}\n`, { encoding: 'utf8' });
}

export async function loadStoreSnapshot(
  options?: LoadStoreSnapshotOptions
): Promise<LoadStoreSnapshotResult> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const cachePath = defaultCachePath(projectRoot, options?.cachePath);
  const fingerprints = await computeStoreFingerprints(projectRoot);

  if (!options?.forceRefresh) {
    const existing = await tryReadSnapshot(cachePath);
    if (existing && equalFingerprints(existing.fingerprints, fingerprints)) {
      return { cacheHit: true, snapshot: existing };
    }
  }

  const payload = await loadFreshPayload(projectRoot);
  const snapshot: StoreSnapshot = {
    version: CACHE_VERSION,
    generated_at: new Date().toISOString(),
    fingerprints,
    payload
  };

  try {
    await writeSnapshot(cachePath, snapshot);
  } catch {
    // Cache write failures are non-fatal. Commands continue with fresh payload.
  }
  return { cacheHit: false, snapshot };
}
