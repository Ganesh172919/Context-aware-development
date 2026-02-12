import { createHash } from 'node:crypto';
import { tryGetGitStatusPorcelain, tryGetGitTreeHash } from '../shared/git.js';

export type GitTreeFingerprintRoots = {
  context_root: string;
  iterations_root: string;
  registries_root: string;
};

type GitTreeEntry = {
  path: string;
  tree: string;
};

export type GitTreeFingerprintResult = {
  fingerprints: Array<{ path: string; size: number; mtime_ms: number }>;
  roots: Record<string, string>;
};

function normalizeRootPath(input: string): string {
  const posix = input
    .replaceAll('\\', '/')
    .trim()
    .replace(/^\.\/+/, '')
    .replace(/\/+$/, '');
  return posix.length > 0 ? posix : '.';
}

function hashToNumericPair(input: string): { size: number; mtime_ms: number } {
  const digest = createHash('sha256').update(input).digest('hex');
  return {
    size: Number.parseInt(digest.slice(0, 12), 16),
    mtime_ms: Number.parseInt(digest.slice(12, 24), 16)
  };
}

function toFingerprintPath(rootPath: string): string {
  return `@git-tree/${rootPath}`;
}

export async function tryComputeGitTreeFingerprints(options: {
  projectRoot: string;
  roots: GitTreeFingerprintRoots;
}): Promise<GitTreeFingerprintResult | undefined> {
  const porcelain = await tryGetGitStatusPorcelain(options.projectRoot);
  if (!porcelain || porcelain.length > 0) {
    return undefined;
  }

  const entries: GitTreeEntry[] = [];
  for (const rootPath of [
    options.roots.context_root,
    options.roots.iterations_root,
    options.roots.registries_root
  ]) {
    const normalizedPath = normalizeRootPath(rootPath);
    const tree = (await tryGetGitTreeHash(options.projectRoot, normalizedPath)) ?? 'MISSING';
    entries.push({ path: normalizedPath, tree });
  }

  const sortedEntries = entries.slice().sort((a, b) => a.path.localeCompare(b.path));
  const roots = Object.fromEntries(sortedEntries.map((entry) => [entry.path, entry.tree]));
  return {
    roots,
    fingerprints: sortedEntries.map((entry) => {
      const numeric = hashToNumericPair(entry.tree);
      return {
        path: toFingerprintPath(entry.path),
        size: numeric.size,
        mtime_ms: numeric.mtime_ms
      };
    })
  };
}
