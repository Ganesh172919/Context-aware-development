/**
 * Core module boundary check (architecture invariant).
 *
 * ContextOS treats the "core modules" under `src/<module>/` as intentionally decoupled.
 * This check scans TypeScript source files and flags relative imports that cross
 * core-module boundaries (or reach into `src/cli` / `src/cad-sdk`), which helps:
 *
 * - keep dependency direction clear,
 * - avoid accidental tight coupling,
 * - make future extraction / packaging easier.
 *
 * Where it is used:
 * - `cad inv check` / `cad check` (see `src/cli/invariantCommands.ts`).
 *
 * Implementation note:
 * - Import detection is regex-based (fast, deterministic). It can technically
 *   false-positive on strings/comments, but it is sufficient as a repo guardrail.
 */
import fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';

const CORE_MODULES = new Set([
  'context-engine',
  'goal-tracker',
  'decision-recorder',
  'invariant-guardian',
  'component-registry',
  'iteration-memory'
]);

type CoreModule =
  | 'context-engine'
  | 'goal-tracker'
  | 'decision-recorder'
  | 'invariant-guardian'
  | 'component-registry'
  | 'iteration-memory';

export type ModuleBoundaryViolation = {
  file: string;
  specifier: string;
  reason: string;
};

export type ModuleBoundaryCheckResult = {
  ok: boolean;
  violations: ModuleBoundaryViolation[];
};

const IMPORT_RE = /\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const EXPORT_FROM_RE = /\bexport\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

export async function checkCoreModuleBoundaries(options?: {
  repoRoot?: string;
}): Promise<ModuleBoundaryCheckResult> {
  const repoRoot = path.resolve(process.cwd(), options?.repoRoot ?? '.');
  const srcRoot = path.join(repoRoot, 'src');
  const files = await listCoreSourceFiles(srcRoot);

  const violations: ModuleBoundaryViolation[] = [];
  for (const file of files) {
    const owner = getCoreOwnerModule(srcRoot, file);
    if (!owner) continue;

    const text = await fs.readFile(file, 'utf8');
    const specifiers = extractSpecifiers(text);
    for (const specifier of specifiers) {
      if (!specifier.startsWith('.')) continue;

      const targetModule = resolveTargetModule(srcRoot, file, specifier);
      if (!targetModule) continue;

      if (CORE_MODULES.has(targetModule) && targetModule !== owner) {
        violations.push({
          file: path.relative(repoRoot, file).replaceAll('\\', '/'),
          specifier,
          reason: `${owner} must not import ${targetModule} directly`
        });
        continue;
      }

      if (targetModule === 'cli' || targetModule === 'cad-sdk') {
        violations.push({
          file: path.relative(repoRoot, file).replaceAll('\\', '/'),
          specifier,
          reason: `${owner} must not depend on ${targetModule}`
        });
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

async function listCoreSourceFiles(srcRoot: string): Promise<string[]> {
  const files: string[] = [];
  for (const moduleName of CORE_MODULES) {
    const moduleRoot = path.join(srcRoot, moduleName);
    await collectTsFiles(moduleRoot, files);
  }
  return files.sort();
}

async function collectTsFiles(dir: string, out: string[]): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectTsFiles(full, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.ts')) continue;
    if (entry.name.endsWith('.d.ts')) continue;
    out.push(full);
  }
}

function extractSpecifiers(text: string): string[] {
  const out = new Set<string>();
  for (const re of [IMPORT_RE, EXPORT_FROM_RE, DYNAMIC_IMPORT_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const specifier = m[1];
      if (specifier) out.add(specifier);
    }
  }
  return [...out];
}

function getCoreOwnerModule(srcRoot: string, filePath: string): CoreModule | undefined {
  const rel = path.relative(srcRoot, filePath);
  if (rel.startsWith('..')) return undefined;
  const first = rel.split(path.sep)[0];
  if (!first) return undefined;
  if (!CORE_MODULES.has(first)) return undefined;
  return first as CoreModule;
}

function resolveTargetModule(
  srcRoot: string,
  fromFile: string,
  specifier: string
): string | undefined {
  const targetBase = path.resolve(path.dirname(fromFile), specifier);
  const normalizedBase = normalizeJsToTs(targetBase);

  const rel = path.relative(srcRoot, normalizedBase);
  if (rel.startsWith('..')) return undefined;
  const first = rel.split(path.sep)[0];
  if (!first) return undefined;

  if (first === 'cli' || first === 'cli.ts') return 'cli';
  if (first === 'cad-sdk') return 'cad-sdk';
  if (CORE_MODULES.has(first)) return first;
  return undefined;
}

function normalizeJsToTs(p: string): string {
  return p.replace(/\.(?:mjs|cjs|js)$/i, '.ts');
}
