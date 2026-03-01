/**
 * Architecture Checker
 *
 * Detects architecture violations in generated code:
 *  - Import cycle detection (circular dependencies)
 *  - Layer violation checks (e.g., core importing from agent)
 *  - Forbidden dependency rules
 *  - Module boundary enforcement
 *
 * Uses static analysis of import statements to build a dependency graph.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('architecture-checker');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ArchitectureViolation {
  type: 'circular_dependency' | 'layer_violation' | 'forbidden_import' | 'boundary_violation';
  sourceFile: string;
  targetFile?: string;
  message: string;
  severity: 'error' | 'warning';
  cycle?: string[];
}

export interface ArchitectureReport {
  valid: boolean;
  violations: ArchitectureViolation[];
  dependencyGraph: Map<string, string[]>;
  stats: {
    filesAnalyzed: number;
    totalImports: number;
    cyclesFound: number;
    layerViolations: number;
  };
}

// ---------------------------------------------------------------------------
// Layer definitions (higher number = higher layer)
// ---------------------------------------------------------------------------

const LAYER_ORDER: Record<string, number> = {
  'core': 0,         // Foundation: config, logging, errors, validation
  'security': 1,     // Security: audit, secrets, input validation
  'auth': 1,         // Auth: RBAC, API keys, rate limiter
  'billing': 2,      // Billing: feature gate, subscriptions, token tracking
  'observability': 1, // Observability: health, metrics, tracing
  'queue': 2,        // Queue: job queue, scheduler, workers
  'plugins': 3,      // Plugin system
  'agent': 3,        // AI agent: planner, tools, memory, evaluation, safety
  'testing': 4,      // Testing: fixtures, benchmarks (can import anything)
  'context-engine': 3, // Context engine
  'cli': 4,          // CLI layer
  'sdk': 4,          // SDK layer
};

// Rules: a module at layer N should not import from layer > N
// Exception: testing can import from anywhere

const FORBIDDEN_IMPORTS: Array<{ from: string; to: string; reason: string }> = [
  { from: 'core', to: 'auth', reason: 'Core should not depend on auth' },
  { from: 'core', to: 'billing', reason: 'Core should not depend on billing' },
  { from: 'core', to: 'agent', reason: 'Core should not depend on agent' },
  { from: 'core', to: 'queue', reason: 'Core should not depend on queue' },
  { from: 'core', to: 'plugins', reason: 'Core should not depend on plugins' },
  { from: 'auth', to: 'agent', reason: 'Auth should not depend on agent' },
  { from: 'auth', to: 'billing', reason: 'Auth should not depend on billing' },
  { from: 'security', to: 'agent', reason: 'Security should not depend on agent' },
  { from: 'security', to: 'billing', reason: 'Security should not depend on billing' },
];

// ---------------------------------------------------------------------------
// Import extraction
// ---------------------------------------------------------------------------

function extractImports(code: string): string[] {
  const imports: string[] = [];
  const lines = code.split('\n');

  for (const line of lines) {
    const match = line.match(/(?:from|import)\s+['"]([^'"]+)['"]/);
    if (match && match[1]!.startsWith('.')) {
      imports.push(match[1]!);
    }
  }

  return imports;
}

function getModuleName(filePath: string, srcRoot: string): string | null {
  const relative = path.relative(srcRoot, filePath).replace(/\\/g, '/');
  const parts = relative.split('/');
  return parts[0] ?? null;
}

// ---------------------------------------------------------------------------
// Cycle detection (DFS)
// ---------------------------------------------------------------------------

function findCycles(graph: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const inStack = new Set<string>();
  const path: string[] = [];

  function dfs(node: string): void {
    if (inStack.has(node)) {
      // Found a cycle
      const cycleStart = path.indexOf(node);
      if (cycleStart >= 0) {
        cycles.push([...path.slice(cycleStart), node]);
      }
      return;
    }

    if (visited.has(node)) return;

    visited.add(node);
    inStack.add(node);
    path.push(node);

    const neighbors = graph.get(node) ?? [];
    for (const neighbor of neighbors) {
      dfs(neighbor);
    }

    path.pop();
    inStack.delete(node);
  }

  for (const node of graph.keys()) {
    dfs(node);
  }

  return cycles;
}

// ---------------------------------------------------------------------------
// Architecture checker
// ---------------------------------------------------------------------------

/**
 * Check architecture of source files under a given root.
 */
export async function checkArchitecture(
  srcRoot: string,
  options?: {
    extensions?: string[];
    ignorePatterns?: string[];
  },
): Promise<ArchitectureReport> {
  const extensions = options?.extensions ?? ['.ts', '.js'];
  const ignorePatterns = options?.ignorePatterns ?? ['node_modules', 'dist', '.test.', '.spec.'];

  const violations: ArchitectureViolation[] = [];
  const dependencyGraph = new Map<string, string[]>();
  let filesAnalyzed = 0;
  let totalImports = 0;

  // Collect all source files
  const files = await collectFiles(srcRoot, extensions, ignorePatterns);

  // Build dependency graph
  for (const filePath of files) {
    const code = await fs.readFile(filePath, 'utf8');
    const imports = extractImports(code);
    const resolved: string[] = [];

    for (const imp of imports) {
      const absImport = path.resolve(path.dirname(filePath), imp);
      resolved.push(absImport);
      totalImports++;
    }

    dependencyGraph.set(filePath, resolved);
    filesAnalyzed++;

    // Check layer violations
    const sourceModule = getModuleName(filePath, srcRoot);
    if (!sourceModule) continue;

    const sourceLayer = LAYER_ORDER[sourceModule];
    if (sourceLayer === undefined) continue;

    for (const imp of imports) {
      const absImport = path.resolve(path.dirname(filePath), imp);
      const targetModule = getModuleName(absImport, srcRoot);
      if (!targetModule || targetModule === sourceModule) continue;

      const targetLayer = LAYER_ORDER[targetModule];
      if (targetLayer === undefined) continue;

      // Check forbidden imports
      const forbidden = FORBIDDEN_IMPORTS.find(
        (f) => f.from === sourceModule && f.to === targetModule,
      );
      if (forbidden) {
        violations.push({
          type: 'forbidden_import',
          sourceFile: filePath,
          targetFile: absImport,
          message: forbidden.reason,
          severity: 'error',
        });
      }

      // Layer violation: lower layer importing from higher layer
      if (sourceLayer < targetLayer && sourceModule !== 'testing') {
        violations.push({
          type: 'layer_violation',
          sourceFile: filePath,
          targetFile: absImport,
          message: `Layer violation: '${sourceModule}' (L${sourceLayer}) imports from '${targetModule}' (L${targetLayer})`,
          severity: 'warning',
        });
      }
    }
  }

  // Detect cycles
  const cycles = findCycles(dependencyGraph);
  for (const cycle of cycles) {
    violations.push({
      type: 'circular_dependency',
      sourceFile: cycle[0]!,
      message: `Circular dependency: ${cycle.map((f) => path.basename(f)).join(' → ')}`,
      severity: 'error',
      cycle: cycle.map((f) => path.relative(srcRoot, f)),
    });
  }

  return {
    valid: violations.filter((v) => v.severity === 'error').length === 0,
    violations,
    dependencyGraph,
    stats: {
      filesAnalyzed,
      totalImports,
      cyclesFound: cycles.length,
      layerViolations: violations.filter((v) => v.type === 'layer_violation').length,
    },
  };
}

// ---------------------------------------------------------------------------
// File collection helper
// ---------------------------------------------------------------------------

async function collectFiles(
  dir: string,
  extensions: string[],
  ignorePatterns: string[],
): Promise<string[]> {
  const results: string[] = [];

  async function walk(current: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);

      if (ignorePatterns.some((p) => fullPath.includes(p))) continue;

      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
        results.push(fullPath);
      }
    }
  }

  await walk(dir);
  return results;
}
