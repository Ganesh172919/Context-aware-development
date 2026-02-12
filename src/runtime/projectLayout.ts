/**
 * Project root + store layout resolver.
 *
 * Goal: make `cad ...` work consistently from nested directories while
 * remaining configuration-light and deterministic.
 *
 * Resolution order for project root:
 * 1) `--project-root <path>` CLI flag (parsed from argv)
 * 2) `CAD_PROJECT_ROOT` env var
 * 3) walk up from cwd to find `.cad/project.json`
 * 4) fallback: cwd
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  defaultProjectManifest,
  readProjectManifest,
  resolveProjectManifestPath,
  type ProjectManifestV1
} from './projectManifest.js';

export type ProjectRootSource = 'cli' | 'env' | 'manifest' | 'cwd';

export type ProjectLayout = {
  projectRoot: string;
  projectRootSource: ProjectRootSource;
  manifestPath: string;
  manifest?: ProjectManifestV1;
  cadRuntimeRoot: string;
  contextRoot: string;
  iterationsRoot: string;
  registriesRoot: string;
};

function parseProjectRootFlag(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === '--project-root') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) {
        throw new Error('Missing value for --project-root <path>.');
      }
      return value;
    }
    if (token.startsWith('--project-root=')) {
      const value = token.slice('--project-root='.length);
      if (value.trim().length === 0) {
        throw new Error('Missing value for --project-root=<path>.');
      }
      return value;
    }
  }
  return undefined;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findProjectRootByManifest(startDir: string): Promise<string | undefined> {
  let current = path.resolve(startDir);
  while (true) {
    const manifestPath = resolveProjectManifestPath(current);
    if (await exists(manifestPath)) return current;

    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

export async function resolveProjectRoot(options?: {
  cwd?: string;
  argv?: string[];
  env?: NodeJS.ProcessEnv;
}): Promise<{ projectRoot: string; source: ProjectRootSource; manifestPath: string }> {
  const cwd = path.resolve(options?.cwd ?? process.cwd());
  const argv = options?.argv ?? process.argv;
  const env = options?.env ?? process.env;

  const cliOverride = parseProjectRootFlag(argv);
  if (cliOverride) {
    const projectRoot = path.resolve(cwd, cliOverride);
    return {
      projectRoot,
      source: 'cli',
      manifestPath: resolveProjectManifestPath(projectRoot)
    };
  }

  const envOverride = env.CAD_PROJECT_ROOT?.trim();
  if (envOverride) {
    const projectRoot = path.resolve(cwd, envOverride);
    return {
      projectRoot,
      source: 'env',
      manifestPath: resolveProjectManifestPath(projectRoot)
    };
  }

  const manifestRoot = await findProjectRootByManifest(cwd);
  if (manifestRoot) {
    return {
      projectRoot: manifestRoot,
      source: 'manifest',
      manifestPath: resolveProjectManifestPath(manifestRoot)
    };
  }

  return {
    projectRoot: cwd,
    source: 'cwd',
    manifestPath: resolveProjectManifestPath(cwd)
  };
}

export function resolvePathFromProjectRoot(projectRoot: string, value: string): string {
  if (path.isAbsolute(value)) return value;
  return path.resolve(projectRoot, value);
}

export async function resolveProjectLayout(options?: {
  cwd?: string;
  argv?: string[];
  env?: NodeJS.ProcessEnv;
}): Promise<ProjectLayout> {
  const root = await resolveProjectRoot(options);

  let manifest: ProjectManifestV1 | undefined;
  try {
    manifest = await readProjectManifest({ projectRoot: root.projectRoot });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to load project manifest: ${message}`);
  }

  const effective = manifest ?? defaultProjectManifest();
  const contextRoot = resolvePathFromProjectRoot(root.projectRoot, effective.stores.context);
  const iterationsRoot = resolvePathFromProjectRoot(root.projectRoot, effective.stores.iterations);
  const registriesRoot = resolvePathFromProjectRoot(root.projectRoot, effective.stores.registries);

  return {
    projectRoot: root.projectRoot,
    projectRootSource: root.source,
    manifestPath: root.manifestPath,
    ...(manifest ? { manifest } : {}),
    cadRuntimeRoot: path.resolve(root.projectRoot, '.cad'),
    contextRoot,
    iterationsRoot,
    registriesRoot
  };
}

