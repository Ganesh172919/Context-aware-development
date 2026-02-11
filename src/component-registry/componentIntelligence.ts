/**
 * Component intelligence helpers.
 *
 * The Component Registry is the repository's "living architecture map". This file
 * adds a small amount of automation around it:
 *
 * - `auditComponentCoverage()` detects likely component candidates in the repo
 *   and checks whether registry `location.path` entries cover them.
 * - `buildComponentDependencyGraph()` constructs a dependency graph from
 *   `relationships.dependencies`.
 * - `renderComponentDependencyMermaid()` emits a Mermaid diagram for docs and
 *   visualization workflows.
 *
 * Where it is used:
 * - `cad comp audit` and `cad comp graph` (see `src/cli/componentCommands.ts`).
 * - `cad check` includes coverage as a guardrail (see `src/cli/invariantCommands.ts`).
 *
 * Edge cases / design notes:
 * - Candidate detection is intentionally heuristic (directory-based); treat it as
 *   a "smoke detector", not a formal proof.
 * - Registry paths are normalized to avoid duplicates like `src/cli.ts` vs `src/cli/`.
 */
import fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import type { ComponentEntry } from './componentSchema.js';

export type ComponentCoverageAudit = {
  ok: boolean;
  detected_modules: string[];
  registered_locations: string[];
  unregistered_modules: string[];
  missing_locations: string[];
  duplicate_locations: string[];
};

export type ComponentDependencyGraphNode = {
  id: string;
  name: string;
  status: string;
  stability: string;
};

export type ComponentDependencyGraphEdge = {
  from: string;
  to: string;
};

export type ComponentDependencyGraph = {
  nodes: ComponentDependencyGraphNode[];
  edges: ComponentDependencyGraphEdge[];
};

export async function auditComponentCoverage(
  components: ComponentEntry[],
  options?: { repoRoot?: string }
): Promise<ComponentCoverageAudit> {
  const repoRoot = path.resolve(process.cwd(), options?.repoRoot ?? '.');
  const detected = await detectComponentCandidates(repoRoot);

  const normalizedLocations = components
    .map((c) => normalizeRegistryPath(c.location.path))
    .filter((p) => p.length > 0)
    .sort();
  const uniqueLocations = [...new Set(normalizedLocations)];

  const unregistered = detected.filter(
    (candidate) => !uniqueLocations.some((loc) => pathsOverlap(candidate, loc))
  );

  const missing: string[] = [];
  for (const loc of uniqueLocations) {
    if (!(await locationExists(repoRoot, loc))) missing.push(loc);
  }

  const duplicateLocations = findDuplicateLocations(
    components.map((c) => ({ id: c.id, location: normalizeRegistryPath(c.location.path) }))
  );

  return {
    ok: unregistered.length === 0 && missing.length === 0 && duplicateLocations.length === 0,
    detected_modules: detected,
    registered_locations: uniqueLocations,
    unregistered_modules: unregistered,
    missing_locations: missing.sort(),
    duplicate_locations: duplicateLocations
  };
}

export function buildComponentDependencyGraph(
  components: ComponentEntry[]
): ComponentDependencyGraph {
  const byId = new Map<string, ComponentDependencyGraphNode>(
    components.map((c) => [
      c.id,
      { id: c.id, name: c.name, status: c.status, stability: c.stability }
    ])
  );

  const edgeSet = new Set<string>();
  for (const component of components) {
    for (const dep of component.relationships.dependencies) {
      edgeSet.add(`${component.id}=>${dep}`);
      if (!byId.has(dep)) {
        byId.set(dep, { id: dep, name: '(missing)', status: 'unknown', stability: 'unknown' });
      }
    }
  }

  const nodes = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const edges = [...edgeSet]
    .map((raw) => {
      const [from, to] = raw.split('=>');
      return { from: from ?? '', to: to ?? '' };
    })
    .sort((a, b) => {
      const byFrom = a.from.localeCompare(b.from);
      if (byFrom !== 0) return byFrom;
      return a.to.localeCompare(b.to);
    });

  return { nodes, edges };
}

export function renderComponentDependencyMermaid(graph: ComponentDependencyGraph): string {
  const lines = ['graph TD'];
  for (const node of graph.nodes) {
    lines.push(`  ${toMermaidNodeId(node.id)}["${escapeMermaidLabel(`${node.id} ${node.name}`)}"]`);
  }
  for (const edge of graph.edges) {
    lines.push(`  ${toMermaidNodeId(edge.from)} --> ${toMermaidNodeId(edge.to)}`);
  }
  return `${lines.join('\n')}\n`;
}

async function detectComponentCandidates(repoRoot: string): Promise<string[]> {
  const candidates: string[] = [];
  const srcRoot = path.join(repoRoot, 'src');
  let srcEntries: Dirent[];
  try {
    srcEntries = await fs.readdir(srcRoot, { withFileTypes: true });
  } catch {
    return candidates;
  }

  for (const entry of srcEntries) {
    if (entry.isDirectory()) {
      if (entry.name === 'shared') continue;
      if (entry.name === 'cli') continue;
      candidates.push(`src/${entry.name}`);
      continue;
    }
    if (entry.isFile() && entry.name === 'cli.ts') {
      candidates.push('src/cli.ts');
    }
  }

  const vscodePath = path.join(repoRoot, 'context-ide', 'vscode');
  if (await pathExists(vscodePath)) candidates.push('context-ide/vscode');

  return [...new Set(candidates.map(canonicalizePath))].sort();
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function locationExists(repoRoot: string, location: string): Promise<boolean> {
  if (location === 'src/cli') {
    if (await pathExists(path.join(repoRoot, 'src', 'cli.ts'))) return true;
    if (await pathExists(path.join(repoRoot, 'src', 'cli'))) return true;
    return false;
  }
  return await pathExists(path.resolve(repoRoot, location));
}

function normalizeRegistryPath(input: string): string {
  const clean = input
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\.?\//, '')
    .replace(/\/+$/, '');
  return canonicalizePath(clean);
}

function canonicalizePath(input: string): string {
  if (input === 'src/cli.ts' || input === 'src/cli') return 'src/cli';
  return input;
}

function pathsOverlap(a: string, b: string): boolean {
  const x = canonicalizePath(a);
  const y = canonicalizePath(b);
  if (x === y) return true;
  if (x.startsWith(`${y}/`)) return true;
  if (y.startsWith(`${x}/`)) return true;
  return false;
}

function findDuplicateLocations(entries: Array<{ id: string; location: string }>): string[] {
  const byLocation = new Map<string, string[]>();
  for (const e of entries) {
    if (!e.location) continue;
    const list = byLocation.get(e.location) ?? [];
    list.push(e.id);
    byLocation.set(e.location, list);
  }

  const duplicates: string[] = [];
  for (const [loc, ids] of byLocation.entries()) {
    if (ids.length <= 1) continue;
    duplicates.push(`${loc}: ${ids.sort().join(', ')}`);
  }
  return duplicates.sort();
}

function toMermaidNodeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_]/g, '_');
}

function escapeMermaidLabel(label: string): string {
  return label.replaceAll('"', "'");
}
