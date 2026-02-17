/**
 * Proactive context suggestion engine and local suggestion store.
 *
 * Suggestions are generated from deterministic change signals and persisted as
 * JSON files under `.cad/suggestions/`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  collectChangeSignals,
  type CollectChangeSignalsOptions,
  type ChangeSignalSnapshot
} from './changeSignals.js';
import { ContextStore } from './contextStore.js';
import { renderContextIndexMarkdown } from './indexRenderer.js';
import {
  ContextSuggestionBatchSchema,
  ContextSuggestionSchema,
  type ContextSuggestion,
  type ContextSuggestionBatch,
  type ContextSuggestionReason,
  type ContextSuggestionStatus
} from './contextSuggestionSchema.js';
import type { ContextUnitDraft } from './contextUnitSchema.js';
import type { ParsedContextUnit } from './io.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';

const DEFAULT_SUGGESTIONS_DIR = '.cad/suggestions';
const DEFAULT_RELATED_LIMIT = 5;

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex8(text: string): string {
  return fnv1a32(text).toString(16).toUpperCase().padStart(8, '0');
}

function normalizePosix(input: string): string {
  return input.replaceAll('\\', '/');
}

function isJsonFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.json');
}

function resolveSuggestionsDir(projectRoot: string, override?: string): string {
  return path.resolve(projectRoot, override ?? DEFAULT_SUGGESTIONS_DIR);
}

function suggestionsLockPath(suggestionsDir: string): string {
  return path.join(suggestionsDir, '.suggestions.lock');
}

function stableFingerprint(seed: {
  reason: ContextSuggestionReason;
  title: string;
  componentId?: string;
  references: string[];
  changedFiles: string[];
}): string {
  return hashHex8(
    JSON.stringify({
      reason: seed.reason,
      title: seed.title.trim(),
      componentId: seed.componentId ?? null,
      references: seed.references,
      changedFiles: seed.changedFiles
    })
  );
}

function suggestionIdFromFingerprint(
  fingerprint: string,
  existingIds: Set<string>,
  existingFingerprintById: Map<string, string>
): string {
  const base = `SUG-${fingerprint}`;
  const sameId = existingFingerprintById.get(base);
  if (!sameId || sameId === fingerprint) return base;

  let n = 2;
  while (true) {
    const candidate = `${base}-${n}`;
    const present = existingIds.has(candidate);
    if (!present) return candidate;
    const mapped = existingFingerprintById.get(candidate);
    if (!mapped || mapped === fingerprint) return candidate;
    n += 1;
  }
}

function dedupeStable(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const value = raw.trim();
    if (value.length === 0) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function resolveRelatedLimit(value?: number): number {
  const fallback = DEFAULT_RELATED_LIMIT;
  const limit = value ?? fallback;
  if (!Number.isFinite(limit) || limit <= 0) return fallback;
  return Math.floor(limit);
}

async function listSuggestionFiles(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && isJsonFileName(entry.name))
      .map((entry) => path.join(dir, entry.name))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

async function readSuggestionFile(filePath: string): Promise<ContextSuggestion> {
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  const result = ContextSuggestionSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `Invalid suggestion file ${path.relative(process.cwd(), filePath)}: ${result.error}`
    );
  }
  return result.data;
}

async function writeSuggestionFile(filePath: string, suggestion: ContextSuggestion): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await atomicWriteFile(filePath, `${JSON.stringify(suggestion, null, 2)}\n`, { encoding: 'utf8' });
}

function defaultDraftFromSignals(
  reason: ContextSuggestionReason,
  title: string,
  rationale: string,
  signal: ChangeSignalSnapshot,
  options?: { componentId?: string; references?: string[]; related?: string[] }
): ContextUnitDraft {
  const today = todayDateString();
  const componentId = options?.componentId;
  const references = options?.references?.slice(0, 8) ?? [];
  const fallbackComponents = signal.touched_components.slice(0, 3);
  const components =
    componentId !== undefined
      ? [componentId]
      : fallbackComponents.length > 0
        ? fallbackComponents
        : ['project'];
  return {
    type: 'decision',
    scope: {
      level: componentId ? 'component' : 'system',
      components,
      applies_to: ['context_retrieval', 'change_tracking'],
      temporal: 'always'
    },
    statement: title,
    rationale,
    source: {
      origin: 'repository',
      references:
        references.length > 0
          ? references
          : ['agent-cognition-research/registries/decision_history.md']
    },
    evidence: {
      kind: 'paraphrase',
      details: `Auto-generated from change signals (${signal.mode}) on ${today}.`
    },
    validity: {
      state: 'needs_confirmation',
      reviewed: today,
      review_interval_days: 30
    },
    confidence: 'medium',
    tags: [
      'auto-suggested',
      'change-signals',
      reason,
      ...(componentId ? [componentId.toLowerCase()] : [])
    ],
    related: dedupeStable(options?.related ?? []),
    last_reviewed: today
  };
}

function buildSuggestionsFromSignal(signal: ChangeSignalSnapshot): Array<{
  reason: ContextSuggestionReason;
  title: string;
  rationale: string;
  componentId?: string;
  references: string[];
}> {
  const out: Array<{
    reason: ContextSuggestionReason;
    title: string;
    rationale: string;
    componentId?: string;
    references: string[];
  }> = [];

  const changedRefs = signal.changed_files.slice(0, 8);
  for (const componentId of signal.touched_components) {
    out.push({
      reason: 'changed_component',
      title: `Capture recent changes for ${componentId}`,
      rationale: `Detected code changes touching ${componentId}. Capture durable intent, constraints, and retrieval anchors for future runs.`,
      componentId,
      references: changedRefs
    });
  }

  if (signal.registry_changes.length > 0) {
    out.push({
      reason: 'registry_update',
      title: 'Capture implications of registry updates',
      rationale:
        'One or more core registries changed. Add or update context explaining downstream impact on retrieval, checks, or workflows.',
      references: signal.registry_changes
    });
  }

  const touchedSrc = signal.changed_files.some((file) => file.startsWith('src/'));
  const touchedContext = signal.changed_files.some((file) => file.startsWith('Context/'));
  if (touchedSrc && touchedContext) {
    out.push({
      reason: 'cross_store_alignment',
      title: 'Capture cross-store alignment after code and context changes',
      rationale:
        'Code and Context stores changed together. Capture why updates were paired to preserve traceability.',
      references: changedRefs
    });
  }

  if (signal.changed_files.length > 0) {
    out.push({
      reason: 'working_tree_summary',
      title: 'Summarize current working-tree change set',
      rationale:
        'The working tree has substantive changes. Add a compact context unit summarizing what changed and why now.',
      references: changedRefs
    });
  }

  return out;
}

async function loadExistingSuggestionsMap(suggestionsDir: string): Promise<{
  byId: Map<string, ContextSuggestion>;
  byFingerprintOpen: Map<string, ContextSuggestion>;
  fingerprintById: Map<string, string>;
}> {
  const byId = new Map<string, ContextSuggestion>();
  const byFingerprintOpen = new Map<string, ContextSuggestion>();
  const fingerprintById = new Map<string, string>();
  const files = await listSuggestionFiles(suggestionsDir);
  for (const file of files) {
    const suggestion = await readSuggestionFile(file);
    byId.set(suggestion.id, suggestion);
    fingerprintById.set(suggestion.id, suggestion.metadata.fingerprint);
    if (suggestion.status === 'open') {
      byFingerprintOpen.set(suggestion.metadata.fingerprint, suggestion);
    }
  }
  return { byId, byFingerprintOpen, fingerprintById };
}

type SuggestionDraftContext = {
  contextUnits: ParsedContextUnit[];
  activeGoalRelatedContext: string[];
};

function sortUnitsForRelatedContext(units: ParsedContextUnit[]): ParsedContextUnit[] {
  return units
    .slice()
    .sort(
      (left, right) =>
        right.last_reviewed.localeCompare(left.last_reviewed) || left.id.localeCompare(right.id)
    );
}

function computeDraftRelatedContext(options: {
  reason: ContextSuggestionReason;
  componentId?: string;
  context: SuggestionDraftContext;
  relatedLimit: number;
}): string[] {
  if (options.reason === 'changed_component' && options.componentId) {
    const matching = sortUnitsForRelatedContext(
      options.context.contextUnits.filter((unit) =>
        unit.scope.components.some((component) => component === options.componentId)
      )
    )
      .map((unit) => unit.id)
      .slice(0, options.relatedLimit);
    return dedupeStable(matching);
  }

  if (options.reason === 'registry_update' || options.reason === 'working_tree_summary') {
    return dedupeStable(options.context.activeGoalRelatedContext).slice(0, options.relatedLimit);
  }

  return [];
}

async function loadSuggestionDraftContext(options: {
  projectRoot: string;
  contextRoot?: string;
  activeGoalRelatedContext?: string[];
}): Promise<SuggestionDraftContext> {
  const contextRoot = path.resolve(options.projectRoot, options.contextRoot ?? 'Context');
  const [contextUnits] = await Promise.all([
    new ContextStore({ rootDir: contextRoot }).list().catch(() => [])
  ]);
  const activeGoalRelatedContext = dedupeStable(options.activeGoalRelatedContext ?? []);

  return {
    contextUnits,
    activeGoalRelatedContext
  };
}

function sortSuggestions(items: ContextSuggestion[]): ContextSuggestion[] {
  return items
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

export type GenerateContextSuggestionOptions = CollectChangeSignalsOptions & {
  projectRoot?: string;
  suggestionsDir?: string;
  contextRoot?: string;
  activeGoalRelatedContext?: string[];
  relatedLimit?: number;
  persist?: boolean;
};

export async function generateContextSuggestionBatch(
  options?: GenerateContextSuggestionOptions
): Promise<ContextSuggestionBatch> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const suggestionsDir = resolveSuggestionsDir(projectRoot, options?.suggestionsDir);
  await fs.mkdir(suggestionsDir, { recursive: true });
  return withFileLock(
    suggestionsDir,
    async () => {
      const signal = await collectChangeSignals(options);
      const now = new Date().toISOString();
      const existing = await loadExistingSuggestionsMap(suggestionsDir);
      const items = buildSuggestionsFromSignal(signal);
      const relatedLimit = resolveRelatedLimit(options?.relatedLimit);
      const draftContext = await loadSuggestionDraftContext({
        projectRoot,
        ...(options?.contextRoot ? { contextRoot: options.contextRoot } : {}),
        ...(options?.activeGoalRelatedContext
          ? { activeGoalRelatedContext: options.activeGoalRelatedContext }
          : {})
      });
      const created: ContextSuggestion[] = [];

      for (const seed of items) {
        const references = seed.references.map((ref) => normalizePosix(ref)).sort();
        const fingerprint = stableFingerprint({
          reason: seed.reason,
          title: seed.title,
          ...(seed.componentId ? { componentId: seed.componentId } : {}),
          references,
          changedFiles: signal.changed_files
        });
        const duplicate = existing.byFingerprintOpen.get(fingerprint);
        if (duplicate) {
          created.push(duplicate);
          continue;
        }

        const suggestionId = suggestionIdFromFingerprint(
          fingerprint,
          new Set(existing.byId.keys()),
          existing.fingerprintById
        );
        const suggestion: ContextSuggestion = {
          id: suggestionId,
          status: 'open',
          created_at: now,
          updated_at: now,
          created_on: todayDateString(),
          title: seed.title,
          rationale: seed.rationale,
          reason: seed.reason,
          signal,
          draft: defaultDraftFromSignals(seed.reason, seed.title, seed.rationale, signal, {
            ...(seed.componentId ? { componentId: seed.componentId } : {}),
            references,
            related: computeDraftRelatedContext({
              reason: seed.reason,
              ...(seed.componentId ? { componentId: seed.componentId } : {}),
              context: draftContext,
              relatedLimit
            })
          }),
          metadata: {
            source: 'change_signals',
            fingerprint,
            ...(seed.componentId ? { component_id: seed.componentId } : {})
          }
        };
        const parsed = ContextSuggestionSchema.parse(suggestion);
        created.push(parsed);
        existing.byId.set(parsed.id, parsed);
        existing.byFingerprintOpen.set(parsed.metadata.fingerprint, parsed);
        existing.fingerprintById.set(parsed.id, parsed.metadata.fingerprint);
        if (options?.persist ?? true) {
          await writeSuggestionFile(path.join(suggestionsDir, `${parsed.id}.json`), parsed);
        }
      }

      const batch = ContextSuggestionBatchSchema.parse({
        generated_at: now,
        signal,
        suggestions: sortSuggestions(created)
      });
      return batch;
    },
    { lockPath: suggestionsLockPath(suggestionsDir) }
  );
}

export async function listContextSuggestions(options?: {
  projectRoot?: string;
  suggestionsDir?: string;
  status?: ContextSuggestionStatus;
}): Promise<ContextSuggestion[]> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const dir = resolveSuggestionsDir(projectRoot, options?.suggestionsDir);
  const files = await listSuggestionFiles(dir);
  const loaded: ContextSuggestion[] = [];
  for (const file of files) {
    loaded.push(await readSuggestionFile(file));
  }
  const filtered = options?.status
    ? loaded.filter((item) => item.status === options.status)
    : loaded;
  return sortSuggestions(filtered);
}

async function requireSuggestionById(options: {
  projectRoot: string;
  suggestionsDir?: string;
  id: string;
}): Promise<{ suggestion: ContextSuggestion; filePath: string }> {
  const dir = resolveSuggestionsDir(options.projectRoot, options.suggestionsDir);
  const filePath = path.join(dir, `${options.id}.json`);
  const suggestion = await readSuggestionFile(filePath);
  return { suggestion, filePath };
}

async function writeContextIndex(contextRoot: string): Promise<void> {
  const store = new ContextStore({ rootDir: contextRoot });
  const units = await store.list();
  const markdown = renderContextIndexMarkdown(units, { rootDir: contextRoot });
  await store.writeFile(path.join(contextRoot, 'index.md'), markdown);
}

export async function applyContextSuggestion(options: {
  id: string;
  projectRoot?: string;
  suggestionsDir?: string;
  contextRoot?: string;
  writeIndex?: boolean;
}): Promise<{ suggestion: ContextSuggestion; applied: ParsedContextUnit }> {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const suggestionsDir = resolveSuggestionsDir(projectRoot, options.suggestionsDir);
  await fs.mkdir(suggestionsDir, { recursive: true });
  return withFileLock(
    suggestionsDir,
    async () => {
      const { suggestion, filePath } = await requireSuggestionById({
        projectRoot,
        id: options.id,
        ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
      });
      if (suggestion.status !== 'open') {
        throw new Error(`Suggestion ${suggestion.id} is already ${suggestion.status}`);
      }

      const contextRoot = path.resolve(projectRoot, options.contextRoot ?? 'Context');
      const store = new ContextStore({ rootDir: contextRoot });
      const applied = await store.add(suggestion.draft);

      const now = new Date().toISOString();
      const next: ContextSuggestion = {
        ...suggestion,
        status: 'applied',
        updated_at: now,
        resolution: {
          resolved_at: now,
          applied_context_id: applied.id
        }
      };
      const parsedNext = ContextSuggestionSchema.parse(next);
      await writeSuggestionFile(filePath, parsedNext);

      if (options.writeIndex ?? true) {
        await writeContextIndex(contextRoot);
      }

      return { suggestion: parsedNext, applied };
    },
    { lockPath: suggestionsLockPath(suggestionsDir) }
  );
}

export async function dismissContextSuggestion(options: {
  id: string;
  reason?: string;
  projectRoot?: string;
  suggestionsDir?: string;
}): Promise<ContextSuggestion> {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const suggestionsDir = resolveSuggestionsDir(projectRoot, options.suggestionsDir);
  await fs.mkdir(suggestionsDir, { recursive: true });
  return withFileLock(
    suggestionsDir,
    async () => {
      const { suggestion, filePath } = await requireSuggestionById({
        projectRoot,
        id: options.id,
        ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
      });
      if (suggestion.status !== 'open') {
        throw new Error(`Suggestion ${suggestion.id} is already ${suggestion.status}`);
      }

      const now = new Date().toISOString();
      const next: ContextSuggestion = {
        ...suggestion,
        status: 'dismissed',
        updated_at: now,
        resolution: {
          resolved_at: now,
          dismissed_reason: options.reason?.trim() || 'dismissed_by_user'
        }
      };
      const parsedNext = ContextSuggestionSchema.parse(next);
      await writeSuggestionFile(filePath, parsedNext);
      return parsedNext;
    },
    { lockPath: suggestionsLockPath(suggestionsDir) }
  );
}
