/**
 * Change-signal collection for proactive context suggestions.
 *
 * Signals are deterministic snapshots derived from:
 * - git status / diff,
 * - changed file paths,
 * - touched component locations,
 * - registry changes.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ChangeSignalMode = 'status' | 'diff' | 'since';

export type ChangeSignalSnapshot = {
  generated_at: string;
  mode: ChangeSignalMode;
  since?: string;
  changed_files: string[];
  touched_components: string[];
  registry_changes: string[];
  has_uncommitted_changes: boolean;
};

export type CollectChangeSignalsOptions = {
  projectRoot?: string;
  since?: string;
  fromDiff?: boolean;
  components?: string[];
  componentLocations?: Array<{ id: string; path: string }>;
};

function toPosix(input: string): string {
  return input.split(path.sep).join('/');
}

function normalizeComponentLocationPath(raw: string): string {
  const normalized = raw.replaceAll('\\', '/');
  const withoutLeading = normalized.startsWith('/') ? normalized.slice(1) : normalized;
  return withoutLeading.endsWith('/') ? withoutLeading : `${withoutLeading}/`;
}

function parseStatusPath(line: string): string | undefined {
  // porcelain format: XY <path> or XY <old> -> <new>
  if (line.length < 4) return undefined;
  const payload = line.slice(3).trim();
  if (!payload) return undefined;
  const renameParts = payload.split(' -> ');
  const candidate = renameParts[renameParts.length - 1] ?? payload;
  return candidate.trim() || undefined;
}

async function runGitLines(cwd: string, args: string[]): Promise<string[] | undefined> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return undefined;
  }
}

function dedupeSorted(items: string[]): string[] {
  return [...new Set(items)].sort((a, b) => a.localeCompare(b));
}

async function collectChangedFiles(
  projectRoot: string,
  mode: ChangeSignalMode,
  since?: string
): Promise<{ changed: string[]; hasUncommittedChanges: boolean }> {
  if (mode === 'since') {
    const diff = await runGitLines(projectRoot, [
      'diff',
      '--name-only',
      '--relative',
      `${since}..HEAD`
    ]);
    return { changed: dedupeSorted(diff ?? []), hasUncommittedChanges: false };
  }

  if (mode === 'diff') {
    const unstaged = await runGitLines(projectRoot, ['diff', '--name-only', '--relative']);
    const staged = await runGitLines(projectRoot, [
      'diff',
      '--name-only',
      '--relative',
      '--cached'
    ]);
    const combined = dedupeSorted([...(unstaged ?? []), ...(staged ?? [])]);
    return { changed: combined, hasUncommittedChanges: combined.length > 0 };
  }

  const porcelain = await runGitLines(projectRoot, ['status', '--porcelain']);
  if (!porcelain) {
    return { changed: [], hasUncommittedChanges: false };
  }
  const changed = dedupeSorted(
    porcelain
      .map((line) => parseStatusPath(line))
      .filter((entry): entry is string => Boolean(entry))
  );
  return { changed, hasUncommittedChanges: changed.length > 0 };
}

function collectTouchedComponents(options: {
  changedFiles: string[];
  componentLocations?: Array<{ id: string; path: string }>;
  componentFilter?: Set<string>;
}): string[] {
  if (options.changedFiles.length === 0) return [];
  const components = options.componentLocations ?? [];
  const touched: string[] = [];
  for (const comp of components) {
    const loc = normalizeComponentLocationPath(comp.path);
    const match = options.changedFiles.some((file) => {
      const normalized = file.replaceAll('\\', '/');
      return normalized.startsWith(loc) || normalized === loc.slice(0, -1);
    });
    if (!match) continue;
    if (options.componentFilter && !options.componentFilter.has(comp.id)) continue;
    touched.push(comp.id);
  }
  return dedupeSorted(touched);
}

export async function collectChangeSignals(
  options?: CollectChangeSignalsOptions
): Promise<ChangeSignalSnapshot> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const mode: ChangeSignalMode = options?.since ? 'since' : options?.fromDiff ? 'diff' : 'status';

  const { changed, hasUncommittedChanges } = await collectChangedFiles(
    projectRoot,
    mode,
    options?.since
  );
  const changedFiles = dedupeSorted(changed.map((entry) => toPosix(entry)));
  const componentFilter =
    options?.components && options.components.length > 0
      ? new Set(options.components.map((entry) => entry.trim()).filter(Boolean))
      : undefined;
  const touchedComponents = collectTouchedComponents({
    changedFiles,
    ...(options?.componentLocations ? { componentLocations: options.componentLocations } : {}),
    ...(componentFilter ? { componentFilter } : {})
  });
  const registryChanges = changedFiles.filter(
    (file) =>
      file.startsWith('agent-cognition-research/registries/') && file.toLowerCase().endsWith('.md')
  );

  return {
    generated_at: new Date().toISOString(),
    mode,
    ...(options?.since ? { since: options.since } : {}),
    changed_files: changedFiles,
    touched_components: touchedComponents,
    registry_changes: registryChanges,
    has_uncommitted_changes: hasUncommittedChanges
  };
}
